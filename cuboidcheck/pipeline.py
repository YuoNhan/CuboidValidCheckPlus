"""Package and raw-sequence validation pipeline.

Reads annotation JSON files into memory via the Bridge API (from either
package IDs or dropped raw sequence JSON metadata files) and runs checks
returning results in the web UI / ADO format. Sequences are processed one
at a time so memory stays bounded regardless of package size.
"""

import json
import re
import threading
import traceback
from pathlib import Path

from . import datastorage, seqfilter, settings
from .bridge import BridgeError, CheckCancelled, FileNotStored
from .checks import advisory, occlusion, ratio, same_object, tracking_attr, validation
from .checks.common import (
    error_row_sort_key,
    extract_object_list,
    filter_frame_images,
    find_calibration_entries,
    natural_sort_key,
    resolve_live_files_map,
    split_frame_files,
)
from .progress import JobScope, begin_overall, current_job, is_cancelled, overall_step, set_progress, set_sub

# Some packages contain thousands of missing files; truncate the response list.
MISSING_FILES_LIMIT = 200

_EGO_PTS = None
_CATEGORY_MAP = None
_RANGES = None
_ALIASES = None


def _frame_prefix(file_name: str):
    """Extract leading integer frame prefix (e.g. 0005 from 0005_Lidar_...) or None."""
    m = re.match(r"^(\d+)_", str(file_name or ""))
    return int(m.group(1)) if m else None


def _image_cam_token(file_name: str):
    """Identify camera channel token from an IMAGE filename."""
    fn = str(file_name or "")
    m = re.search(r"Camera(\d+)", fn, re.I)
    if m:
        return m.group(1)
    m2 = re.search(r"(?:^|[_\-\s])(front|rear|left|right)(?:[_\-\s.]|$)", fn, re.I)
    if m2:
        return m2.group(1).lower()
    # Strip leading frame prefix (e.g. `0000_cam.jpg` -> `cam.jpg`) so frames share channel tokens.
    stripped = re.sub(r"^\d+_", "", fn)
    return stripped or fn


def _build_sequence_frames(client, files, missing_files_out, read_errors_out, on_item=None):
    """Assemble ordered 1..N sequence frames preserving true indices across broken/missing slots.

    A frame slot is treated as broken (added to seq_missing_frames) ONLY when its data
    to draw is missing or unreadable: missing ANNOTATION entry, FileNotStored (404),
    corrupt/unreadable ANNOTATION JSON, missing PCD file, or missing 2D IMAGE file(s).
    Drawable empty_json frames (valid PCD + valid IMAGEs + empty object_list: []) are NOT missing.
    """
    raw_pcds, raw_anns = split_frame_files(files)
    annotations = sorted(
        raw_anns,
        key=lambda f: natural_sort_key(f.get("fileName", "")),
    )
    pcds = raw_pcds
    images = filter_frame_images(files)

    pcd_by_key = {}
    for entry in pcds:
        k = _frame_prefix(entry.get("fileName"))
        if k is not None and k not in pcd_by_key:
            pcd_by_key[k] = entry

    ann_by_key = {}
    for entry in annotations:
        k = _frame_prefix(entry.get("fileName"))
        if k is not None and k not in ann_by_key:
            ann_by_key[k] = entry

    img_cams_by_key = {}
    all_cam_tokens = set()
    for entry in images:
        fn = entry.get("fileName", "")
        k = _frame_prefix(fn)
        if k is not None:
            tok = _image_cam_token(fn)
            img_cams_by_key.setdefault(k, set()).add(tok)
            all_cam_tokens.add(tok)

    slot_keys = sorted(set(pcd_by_key) | set(ann_by_key) | set(img_cams_by_key))
    use_slots = bool(slot_keys) and (len(ann_by_key) == len(annotations))

    downloaded = client.read_json_files(
        annotations, on_item=on_item if annotations else None
    )

    frames = []
    seq_missing_frames = []
    json_read_count = 0

    if not use_slots:
        for set_num, (entry, data, error) in enumerate(downloaded, start=1):
            fname = entry.get("fileName", "")
            if isinstance(error, FileNotStored):
                missing_files_out.append(fname)
                seq_missing_frames.append(set_num)
                frames.append((fname, {"object_list": [], "_missing_frame": True}))
                continue
            if error is not None or not isinstance(data, dict):
                read_errors_out.append({"file": fname, "error": str(error or "Invalid JSON")})
                json_read_count += 1
                seq_missing_frames.append(set_num)
                frames.append((fname, {"object_list": [], "_missing_frame": True}))
                continue
            json_read_count += 1
            frames.append((fname, data))
        return frames, seq_missing_frames, len(frames), json_read_count

    dl_by_fid = {}
    for entry, data, error in downloaded:
        key_id = entry.get("fileId") or entry.get("fileName")
        dl_by_fid[key_id] = (entry, data, error)

    has_pcds = bool(pcd_by_key)
    expected_cam_count = len(all_cam_tokens) if img_cams_by_key else 0

    for set_num, k in enumerate(slot_keys, start=1):
        ann_entry = ann_by_key.get(k)
        pcd_entry = pcd_by_key.get(k)
        fallback_name = (
            ann_entry.get("fileName") if ann_entry
            else (pcd_entry.get("fileName") if pcd_entry else f"frame_{set_num:04d}")
        )

        slot_broken = False
        if has_pcds and k not in pcd_by_key:
            slot_broken = True
        if expected_cam_count > 0 and len(img_cams_by_key.get(k, ())) < expected_cam_count:
            slot_broken = True

        ann_data = None
        if ann_entry is None:
            missing_files_out.append(fallback_name)
            slot_broken = True
        else:
            fid_key = ann_entry.get("fileId") or ann_entry.get("fileName")
            entry, data, error = dl_by_fid.get(fid_key, (ann_entry, None, BridgeError("Missing download result")))
            fname = entry.get("fileName", fallback_name)
            if isinstance(error, FileNotStored):
                missing_files_out.append(fname)
                slot_broken = True
            elif error is not None or not isinstance(data, dict):
                read_errors_out.append({"file": fname, "error": str(error or "Invalid JSON")})
                json_read_count += 1
                slot_broken = True
            else:
                json_read_count += 1
                ann_data = data
                fallback_name = fname

        if slot_broken:
            seq_missing_frames.append(set_num)
            frames.append((fallback_name, {"object_list": [], "_missing_frame": True}))
        else:
            frames.append((fallback_name, ann_data))

    return frames, seq_missing_frames, len(slot_keys), json_read_count


_RES_LOCK = threading.Lock()


def load_resources():
    """Load validation reference assets once per process."""
    global _EGO_PTS, _CATEGORY_MAP, _RANGES, _ALIASES
    if _RANGES is None:
        with _RES_LOCK:
            if _RANGES is None:
                _EGO_PTS = validation.load_ego_mask(settings.EGO_MASK_DIR)
                _CATEGORY_MAP = validation.load_cuboid_config(settings.CUBOID_CONFIG_PATH)
                _RANGES, _ALIASES = ratio.load_ranges(settings.DIMENSION_RANGES_PATH)
    return _EGO_PTS, _CATEGORY_MAP, _RANGES, _ALIASES


class PackageNotReadable(BridgeError):
    """Raised when no inspectable annotations could be loaded."""


class SequenceReader:
    """Iterate sequences in a single package and collect read statistics."""

    def __init__(self, client, package_id, with_calibration, seqlist=None):
        self.client = client
        self.package_id = package_id
        self.with_calibration = with_calibration
        self.seqlist = seqlist          # If SequenceList mode is active, filter to listed sequences

        self.sequence_count = 0
        self.json_count = 0
        self.read_errors = []
        self.missing_files = []
        self.seq_errors = []
        self.sequence_names = []
        self.last_files = {}            # File listing by type for the latest sequence (e.g. PCD lookup)
        self._package_name = None
        self._sequences = None          # Cached sequence list so total progress can be computed upfront
        self._seq_details = []

    def sequences(self):
        if self._sequences is None:
            sequences = self.client.list_sequences(self.package_id)
            if not sequences:
                raise PackageNotReadable(f"No sequences found in package '{self.package_id}'.")
            if self.seqlist is not None:
                sequences = self._only_listed(sequences)
            self._sequences = sequences
        return self._sequences

    def package_name(self):
        if self._package_name is None:
            try:
                self._package_name = self.client.get_package(self.package_id).get("packageName") or ""
            except BridgeError:
                self._package_name = ""
        return self._package_name

    def __iter__(self):
        """Yield (index, total, sequence_name, frames, calib).

        frames is [(file_name, parsed_json), ...] sorted by file name so
        sequential checks compare adjacent frames in order.
        """
        sequences = self.sequences()

        total = len(sequences)
        for idx, sequence in enumerate(sequences, start=1):
            seq_name = sequence.get("sequenceName", "")
            self.sequence_count += 1
            if seq_name:
                self.sequence_names.append(seq_name)
            set_progress("reading", idx, total, seq_name)

            try:
                frames, calib = self._read_sequence(sequence)
            except BridgeError as e:
                self.seq_errors.append({"sequence": seq_name, "error": str(e)})
                continue

            set_progress("checking", idx, total, seq_name)
            yield idx, total, seq_name, frames, calib

    def _only_listed(self, sequences):
        """Filter sequences to the active CSV list and record any missing ones."""
        want = self.seqlist.sequences_for(self.package_id)
        if want is None:
            want = self.seqlist.sequences_for(self.package_id, self.package_name())
        if want is None:
            self.seq_errors.append({
                "sequence": "(%s)" % (self.package_name() or self.package_id),
                "error": "Package not in selected sequence list — inspected the entire package instead",
            })
            return sequences
        keep = [s for s in sequences if any(seqfilter.seq_matches(s.get("sequenceName"), k) for k in want)]
        for key, name in want.items():
            if not any(seqfilter.seq_matches(s.get("sequenceName"), key) for s in keep):
                self.seq_errors.append({
                    "sequence": name,
                    "error": "Listed in sequence CSV but not found in this package",
                })
        return keep

    def _read_sequence(self, sequence):
        files = self.client.list_files(sequence["sequenceId"])
        self.last_files = files

        def on_frame(cur, tot, entry):
            set_sub(int(cur * 0.85), max(1, tot))
            set_progress("reading", 0, tot, f"{sequence.get('sequenceName', '')} ({cur}/{tot} frames)")

        seq_missing_files = []
        seq_read_errs = []
        frames, seq_missing_frames, total_frames, json_read = _build_sequence_frames(
            self.client,
            files,
            seq_missing_files,
            seq_read_errs,
            on_item=on_frame,
        )
        self.missing_files.extend(seq_missing_files)
        self.read_errors.extend(seq_read_errs)
        self.json_count += json_read
        self._seq_details.append({
            "raw_file": "",
            "package_id": self.package_id,
            "package_name": self.package_name() or self.package_id,
            "project_name": "",
            "sequence_id": sequence.get("sequenceId", ""),
            "sequence_name": sequence.get("sequenceName", ""),
            "frame_count": total_frames,
            "missing_frames": seq_missing_frames,
        })

        calib = None
        if self.with_calibration:
            calib_files = find_calibration_entries(files)
            if calib_files:
                try:
                    calib = validation.build_calib(self.client.read_json(calib_files[0]["fileId"]))
                except (FileNotStored, KeyError, ValueError):
                    calib = None

        return frames, calib

    def summary(self):
        return {
            "delivery": self.package_id,
            "package_name": self.package_name(),
            "sequence_count": self.sequence_count,
            "sequence_names": list(self.sequence_names),
            "sequence_details": list(self._seq_details),
            "json_count": self.json_count,
            "read_errors": self.read_errors,
            "missing_count": len(self.missing_files),
            "missing_files": self.missing_files[:MISSING_FILES_LIMIT],
            "seq_errors": self.seq_errors,
        }


class MultiPackageReader:
    """Iterate one or more packages sequentially and merge summary metrics."""

    def __init__(self, client, package_ids, with_calibration, reader_cls=None, seqlists=None, tags=None):
        self.client = client
        self.reader_cls = reader_cls or SequenceReader
        self.package_ids = list(package_ids)
        self.with_calibration = with_calibration
        self.readers = []
        self.package_errors = []
        self.seqlist = seqfilter.load()
        self.seqlists = seqlists
        self.tags = tags
        self.count_units = True

    def __iter__(self):
        n_pkgs = len(self.package_ids)
        readers = [
            self.reader_cls(
                self.client,
                pid,
                self.with_calibration,
                self.seqlists[i] if self.seqlists is not None else self.seqlist,
            )
            for i, pid in enumerate(self.package_ids)
        ]
        for i, rd in enumerate(readers):
            rd.tag = self.tags[i] if self.tags is not None else ""
        total = 0
        for k, reader in enumerate(readers, 1):
            set_progress("reading", k, n_pkgs, "Loading sequence list")
            try:
                total += len(reader.sequences())
            except BridgeError:
                pass
        begin_overall(total)
        for pkg_idx, (package_id, reader) in enumerate(zip(self.package_ids, readers), start=1):
            self.readers.append(reader)
            prefix = f"({pkg_idx}/{n_pkgs}) {package_id}" if n_pkgs > 1 else package_id
            try:
                for idx, seq_total, seq_name, frames, calib in reader:
                    set_progress("checking", idx, seq_total, f"{prefix} · {seq_name}")
                    yield package_id, reader, seq_name, frames, calib
                    if self.count_units:
                        overall_step()
            except BridgeError as e:
                self.package_errors.append({"package": package_id, "error": str(e)})
                continue

        if self.readers and len(self.package_errors) == len(self.package_ids):
            raise PackageNotReadable(
                "Could not read any of the provided packages: "
                + "; ".join(f"{e['package']}: {e['error']}" for e in self.package_errors)
            )

    def summary(self):
        sequence_count = 0
        json_count = 0
        read_errors = []
        missing_files = []
        seq_errors = []
        sequence_names = []
        sequence_details = []
        package_names = []
        names_by_id = {}
        for reader in self.readers:
            sequence_count += reader.sequence_count
            json_count += reader.json_count
            read_errors.extend(reader.read_errors)
            missing_files.extend(reader.missing_files)
            seq_errors.extend(reader.seq_errors)
            sequence_names.extend(reader.sequence_names)
            sequence_details.extend(reader._seq_details)
            package_names.append(reader.package_name() or reader.package_id)
            if reader.package_name():
                names_by_id[reader.package_id] = reader.package_name()

        return {
            "source_mode": "package",
            "delivery": ", ".join(self.package_ids),
            "package_name": ", ".join(package_names),
            "package_names_by_id": names_by_id,
            "package_count": len(self.package_ids),
            "sequence_count": sequence_count,
            "sequence_names": sequence_names,
            "sequence_details": sequence_details,
            "json_count": json_count,
            "read_errors": read_errors,
            "missing_count": len(missing_files),
            "missing_files": missing_files[:MISSING_FILES_LIMIT],
            "seq_errors": seq_errors,
            "package_errors": self.package_errors,
        }


class SingleRawSequence:
    """Adapter matching SequenceReader's per-sequence attributes for raw JSON mode."""

    def __init__(self, package_id, pkg_name):
        self.package_id = package_id
        self._package_name = pkg_name
        self.sequence_count = 0
        self.json_count = 0
        self.read_errors = []
        self.missing_files = []
        self.seq_errors = []
        self.last_files = {}

    def package_name(self):
        return self._package_name


class RawSequenceReader:
    """Iterate dropped raw sequence JSON files directly without scanning whole packages.

    Supports two JSON shapes:
      1. Bridge sequence metadata JSON (wrapped {"code","payload":{...}} or unwrapped):
         uses payload.files (or client.list_files(sequenceId) if files is absent),
         resolves packageId/packageName via Bridge /sequences/{id} and /packages/{id},
         and downloads only this sequence's ANNOTATION (and CALIBRATION) files.
      2. Direct single-frame annotation JSON containing object_list/objects/annotations:
         runs local checks without needing Bridge metadata.
    """

    def __init__(self, client, raw_files, with_calibration):
        self.client = client
        self.raw_files = list(raw_files)
        self.with_calibration = with_calibration
        self.count_units = True

        self.sequence_count = 0
        self.sequence_names = []
        self.json_count = 0
        self.read_errors = []
        self.missing_files = []
        self.seq_errors = []
        self.package_errors = []
        self._package_ids = []
        self._names_by_id = {}
        self._project_by_pkg = {}
        self._seq_details = []
        self._seq_meta_cache = {}
        self._pkg_name_cache = {}
        self._reverse_uuid = None

    def _reverse_uuid_lookup(self, package_id):
        if self._reverse_uuid is None:
            rev = {}
            try:
                for name, uid in seqfilter._uuid_map().items():
                    nice = "Cuboid_" + name[7:].upper() if name.startswith("cuboid_") else name.upper()
                    rev[uid.lower()] = nice
            except Exception:  # noqa: BLE001
                pass
            self._reverse_uuid = rev
        key = str(package_id or "").lower()
        try:
            ds_name = datastorage.active_name_by_uuid().get(key)
            if ds_name:
                return ds_name
        except Exception:  # noqa: BLE001
            pass
        return self._reverse_uuid.get(key, "")

    def _resolve_package(self, payload, seq_name):
        seq_id = payload.get("sequenceId") or ""
        package_id = payload.get("packageId") or ""
        package_name = payload.get("packageName") or ""
        project_name = payload.get("projectName") or ""

        if seq_id and (not package_id or not seq_name or not project_name):
            info = self._seq_meta_cache.get(seq_id)
            if info is None:
                try:
                    info = self.client.get_sequence(seq_id) or {}
                except BridgeError:
                    info = {}
                self._seq_meta_cache[seq_id] = info
            if not package_id:
                package_id = info.get("packageId") or ""
            if not seq_name:
                seq_name = info.get("sequenceName") or ""
            if not project_name:
                project_name = info.get("projectName") or ""

        if not package_id:
            package_id = seq_id or seq_name or "raw"

        if not package_name:
            if package_id in self._pkg_name_cache:
                package_name = self._pkg_name_cache[package_id]
            else:
                if seqfilter.UUID_RE.match(package_id):
                    try:
                        package_name = self.client.get_package(package_id).get("packageName") or ""
                    except BridgeError:
                        package_name = ""
                if not package_name:
                    package_name = self._reverse_uuid_lookup(package_id)
                self._pkg_name_cache[package_id] = package_name

        return package_id, package_name, seq_name, project_name

    def _record_package(self, package_id, package_name, project_name=""):
        if package_id not in self._package_ids:
            self._package_ids.append(package_id)
        if package_name:
            self._names_by_id[package_id] = package_name
        if project_name and package_id not in self._project_by_pkg:
            self._project_by_pkg[package_id] = project_name

    def __iter__(self):
        if not self.raw_files:
            raise PackageNotReadable("No raw JSON files provided.")

        total = len(self.raw_files)
        begin_overall(total)
        yielded_any = False

        for idx, item in enumerate(self.raw_files, start=1):
            raw_name = (item.get("name") or f"sequence_{idx}.json") if isinstance(item, dict) else f"sequence_{idx}.json"
            raw_data = item.get("data") if isinstance(item, dict) else item
            if isinstance(raw_data, str):
                try:
                    raw_data = json.loads(raw_data)
                except ValueError as e:
                    self.seq_errors.append({"sequence": raw_name, "error": f"Invalid JSON: {e}"})
                    if self.count_units:
                        overall_step()
                    continue

            if not isinstance(raw_data, dict):
                self.seq_errors.append({"sequence": raw_name, "error": "JSON root must be an object"})
                if self.count_units:
                    overall_step()
                continue

            payload = raw_data.get("payload") if isinstance(raw_data.get("payload"), dict) else raw_data
            seq_id = payload.get("sequenceId") or ""
            files = payload.get("files") if isinstance(payload.get("files"), dict) else None
            stem = Path(raw_name).stem

            # Case 1: Bridge sequence metadata JSON
            if files is not None or seq_id:
                seq_name = payload.get("sequenceName") or stem
                set_progress("reading", idx, total, f"{seq_name} · resolving package")
                set_sub(5, 100)
                package_id, package_name, resolved_seq_name, project_name = self._resolve_package(payload, seq_name)
                seq_name = resolved_seq_name or stem
                self._record_package(package_id, package_name, project_name)

                seq_reader = SingleRawSequence(package_id, package_name)
                seq_reader.sequence_count = 1
                self.sequence_count += 1
                self.sequence_names.append(seq_name)

                label = f"{package_name or package_id} · {seq_name}"
                set_progress("reading", idx, total, label)

                try:
                    files = resolve_live_files_map(self.client, seq_id, files)
                    seq_reader.last_files = files

                    def on_frame(cur, tot, _entry):
                        set_sub(8 + int(77 * cur / max(1, tot)), 100)
                        set_progress("reading", idx, total, f"{label} ({cur}/{tot} frames)")

                    seq_missing_files = []
                    seq_read_errs = []
                    frames, seq_missing_frames, total_frames, json_read = _build_sequence_frames(
                        self.client,
                        files,
                        seq_missing_files,
                        seq_read_errs,
                        on_item=on_frame,
                    )
                    seq_reader.missing_files.extend(seq_missing_files)
                    self.missing_files.extend(seq_missing_files)
                    seq_reader.read_errors.extend(seq_read_errs)
                    self.read_errors.extend(seq_read_errs)
                    seq_reader.json_count += json_read
                    self.json_count += json_read

                    calib = None
                    if self.with_calibration:
                        calib_files = find_calibration_entries(files)
                        if calib_files:
                            try:
                                calib = validation.build_calib(self.client.read_json(calib_files[0]["fileId"]))
                            except (FileNotStored, KeyError, ValueError):
                                calib = None
                except BridgeError as e:
                    err = {"sequence": seq_name, "error": str(e)}
                    seq_reader.seq_errors.append(err)
                    self.seq_errors.append(err)
                    if self.count_units:
                        overall_step()
                    continue

                self._seq_details.append({
                    "raw_file": raw_name,
                    "package_id": package_id,
                    "package_name": package_name or package_id,
                    "project_name": project_name,
                    "sequence_id": seq_id,
                    "sequence_name": seq_name,
                    "frame_count": total_frames,
                    "missing_frames": seq_missing_frames,
                })
                set_sub(90, 100)
                set_progress("checking", idx, total, label)
                yielded_any = True
                yield package_id, seq_reader, seq_name, frames, calib
                if seq_reader.seq_errors:
                    self.seq_errors.extend(seq_reader.seq_errors)
                if self.count_units:
                    overall_step()
                continue

            # Case 2: Direct single-frame annotation JSON (object_list / objects / annotation)
            if any(k in payload for k in ("object_list", "objects", "annotation", "annotations")):
                seq_name = payload.get("sequenceName") or stem
                package_id = payload.get("packageId") or "local"
                package_name = payload.get("packageName") or "local"
                project_name = payload.get("projectName") or ""
                self._record_package(package_id, package_name, project_name)

                seq_reader = SingleRawSequence(package_id, package_name)
                seq_reader.sequence_count = 1
                seq_reader.json_count = 1
                self.sequence_count += 1
                self.sequence_names.append(seq_name)
                self.json_count += 1
                self._seq_details.append({
                    "raw_file": raw_name,
                    "package_id": package_id,
                    "package_name": package_name or package_id,
                    "project_name": project_name,
                    "sequence_id": "",
                    "sequence_name": seq_name,
                    "frame_count": 1,
                })

                set_sub(60, 100)
                set_progress("checking", idx, total, f"{package_name} · {seq_name}")
                yielded_any = True
                yield package_id, seq_reader, seq_name, [(raw_name, payload)], None
                if seq_reader.seq_errors:
                    self.seq_errors.extend(seq_reader.seq_errors)
                if self.count_units:
                    overall_step()
                continue

            # Case 3: Unsupported JSON schema
            self.seq_errors.append({
                "sequence": raw_name,
                "error": "Unsupported JSON format (expected Bridge sequence metadata with payload.files/sequenceId or frame object_list)",
            })
            if self.count_units:
                overall_step()

        if not yielded_any and self.seq_errors:
            raise PackageNotReadable(
                "Could not read any dropped raw JSON files: "
                + "; ".join(f"{e['sequence']}: {e['error']}" for e in self.seq_errors)
            )

    def summary(self):
        pkg_names = [self._names_by_id.get(pid, pid) for pid in self._package_ids]
        packages_info = []
        for pid in self._package_ids:
            seqs = [d for d in self._seq_details if d["package_id"] == pid]
            packages_info.append({
                "package_id": pid,
                "package_name": self._names_by_id.get(pid, pid),
                "project_name": self._project_by_pkg.get(pid, ""),
                "sequences": seqs,
            })
        return {
            "source_mode": "raw_json",
            "delivery": ", ".join(self._package_ids),
            "package_name": ", ".join(pkg_names),
            "package_names_by_id": dict(self._names_by_id),
            "package_count": len(self._package_ids),
            "sequence_count": self.sequence_count,
            "sequence_names": list(self.sequence_names),
            "sequence_details": list(self._seq_details),
            "packages_info": packages_info,
            "json_count": self.json_count,
            "read_errors": self.read_errors,
            "missing_count": len(self.missing_files),
            "missing_files": self.missing_files[:MISSING_FILES_LIMIT],
            "seq_errors": self.seq_errors,
            "package_errors": self.package_errors,
        }


def _get_reader(client, source, with_calibration=False):
    """Return RawSequenceReader for dropped raw JSON payloads, or MultiPackageReader for package IDs."""
    if isinstance(source, (list, tuple)) and source and isinstance(source[0], dict):
        return RawSequenceReader(client, source, with_calibration=with_calibration)
    return MultiPackageReader(client, source, with_calibration=with_calibration)


# ----------------------------------------------------------------------
# Cuboid Validation Check
# ----------------------------------------------------------------------
def _collect_frame_obj_classes(package_id, seq_name, numbered, out_map):
    """Index (package_id, sequence, set_num, tracking_id) -> (category, sub_class) from loaded frames."""
    for set_num, data in numbered:
        for obj in extract_object_list(data) or []:
            tid = obj.get("tracking_id")
            if tid is not None and str(tid) != "":
                out_map[(package_id, seq_name, set_num, str(tid))] = (
                    obj.get("category") or "",
                    obj.get("sub_class") or "",
                )


def run_valid_check(client, source):
    ego_pts, category_map, _, _ = load_resources()
    # Calibration is only needed for truncation checks; skip fetching it here.
    reader = _get_reader(client, source, with_calibration=False)

    all_rows = []
    obj_meta = {}
    for package_id, seq_reader, seq_name, frames, calib in reader:
        numbered = [
            (set_num, data) for set_num, (_, data) in enumerate(frames, start=1)
        ]
        _collect_frame_obj_classes(package_id, seq_name, numbered, obj_meta)
        try:
            all_rows.extend(
                validation.run_sequence_checks(
                    numbered, seq_name, package_id, calib, ego_pts, category_map
                )
            )
        except CheckCancelled:
            raise
        except Exception as e:
            # Keep results from valid sequences even if one sequence fails schema parsing.
            seq_reader.seq_errors.append({"sequence": seq_name, "error": str(e)})
            traceback.print_exc()

    all_rows.sort(key=lambda x: (x[0], x[1], x[2], x[5]))
    # Row fields: [delivery, sequence, set_num, channel, tracking_id, error_type].
    columns = ["delivery", "sequence", "set_num", "channel", "tracking_id", "error_type"]
    rows = []
    for row in all_rows:
        d = dict(zip(columns, row))
        cat, sub = obj_meta.get((d["delivery"], d["sequence"], d["set_num"], str(d["tracking_id"])), ("", ""))
        d["category"] = cat
        d["sub_class"] = sub
        rows.append(d)

    result = reader.summary()
    result.update(rows=rows, error_count=len(rows))
    return result


# ----------------------------------------------------------------------
# Ratio / Class Check
# ----------------------------------------------------------------------
def run_ratio_check(client, source):
    _, _, ranges, aliases = load_resources()
    reader = _get_reader(client, source, with_calibration=False)

    rows = []
    unknown_subclasses = set()
    for package_id, _, seq_name, frames, _ in reader:
        numbered = [(set_num, data) for set_num, (_, data) in enumerate(frames, start=1)]
        for set_num, data in numbered:
            frame_rows, unknown = ratio.check_frame(data, seq_name, set_num, ranges, aliases)
            for row in frame_rows:
                row["delivery"] = package_id
            rows.extend(frame_rows)
            unknown_subclasses |= unknown
        rows.extend(ratio.check_sequence_size_sync(numbered, seq_name, package_id, aliases))

    rows.sort(key=lambda r: (r["delivery"], r["sequence"], r["set_num"], r["out_of_range_dim"]))

    result = reader.summary()
    result.update(
        rows=rows,
        error_count=len(rows),
        unknown_subclasses=sorted(unknown_subclasses),
    )
    return result


# ----------------------------------------------------------------------
# Combined Cuboid + Ratio / Class Check (single Bridge read pass)
# ----------------------------------------------------------------------
def run_cuboid_ratio_check(client, source):
    """Run both Cuboid validation and Ratio/Class check in a single sequence read."""
    ego_pts, category_map, ranges, aliases = load_resources()
    reader = _get_reader(client, source, with_calibration=False)

    cuboid_raw = []
    ratio_rows = []
    unknown_subclasses = set()
    obj_meta = {}

    for package_id, seq_reader, seq_name, frames, calib in reader:
        numbered = [
            (set_num, data) for set_num, (_, data) in enumerate(frames, start=1)
        ]
        _collect_frame_obj_classes(package_id, seq_name, numbered, obj_meta)
        try:
            cuboid_raw.extend(
                validation.run_sequence_checks(
                    numbered, seq_name, package_id, calib, ego_pts, category_map
                )
            )
        except CheckCancelled:
            raise
        except Exception as e:
            seq_reader.seq_errors.append({"sequence": seq_name, "error": str(e)})
            traceback.print_exc()

        for set_num, data in numbered:
            frame_rows, unknown = ratio.check_frame(data, seq_name, set_num, ranges, aliases)
            for row in frame_rows:
                row["delivery"] = package_id
            ratio_rows.extend(frame_rows)
            unknown_subclasses |= unknown
        ratio_rows.extend(ratio.check_sequence_size_sync(numbered, seq_name, package_id, aliases))

    cuboid_raw.sort(key=lambda x: (x[0], x[1], x[2], x[5]))
    columns = ["delivery", "sequence", "set_num", "channel", "tracking_id", "error_type"]
    cuboid_rows = []
    for row in cuboid_raw:
        d = dict(zip(columns, row))
        cat, sub = obj_meta.get((d["delivery"], d["sequence"], d["set_num"], str(d["tracking_id"])), ("", ""))
        d["category"] = cat
        d["sub_class"] = sub
        cuboid_rows.append(d)

    ratio_rows.sort(key=lambda r: (r["delivery"], r["sequence"], r["set_num"], r["out_of_range_dim"]))

    result = reader.summary()
    result.update(
        cuboid={"rows": cuboid_rows, "error_count": len(cuboid_rows)},
        ratio={
            "rows": ratio_rows,
            "error_count": len(ratio_rows),
            "unknown_subclasses": sorted(unknown_subclasses),
        },
        error_count=len(cuboid_rows) + len(ratio_rows),
    )
    return result


# ----------------------------------------------------------------------
# All 4 Checks in a Single Pass (Cuboid + Ratio + PO Dim + Occlusion)
# ----------------------------------------------------------------------
def run_all_checks(client, source):
    """Run Cuboid, Ratio/Class, PO Dim, and Sure Occlusion checks in one Bridge read pass."""
    ego_pts, category_map, ranges, aliases = load_resources()
    masks = _occ_masks()
    reader = _get_reader(client, source, with_calibration=True)

    cuboid_raw = []
    ratio_rows = []
    unknown_subclasses = set()
    po_rows = []
    settled_count = 0
    occ_found = []
    occ_checked = 0
    outside_roi_rows = []
    tracking_attr_rows = []
    addition_rows = []
    advisory_rows = []
    package_names = {}
    obj_meta = {}

    for package_id, seq_reader, seq_name, frames, calib in reader:
        if is_cancelled():
            raise CheckCancelled("Validation stopped by user.")
        if package_id not in package_names:
            package_names[package_id] = seq_reader.package_name() or package_id
        package = package_names[package_id]

        # 1. Cuboid check (pass calib=None because truncation check is skipped)
        numbered = [
            (set_num, data) for set_num, (_, data) in enumerate(frames, start=1)
        ]
        _collect_frame_obj_classes(package_id, seq_name, numbered, obj_meta)
        try:
            cuboid_raw.extend(
                validation.run_sequence_checks(
                    numbered, seq_name, package_id, None, ego_pts, category_map
                )
            )
        except CheckCancelled:
            raise
        except Exception as e:
            seq_reader.seq_errors.append({"sequence": seq_name, "error": str(e)})
            traceback.print_exc()

        # 2. Ratio / Class check
        for set_num, data in numbered:
            frame_rows, unknown = ratio.check_frame(data, seq_name, set_num, ranges, aliases)
            for row in frame_rows:
                row["delivery"] = package_id
            ratio_rows.extend(frame_rows)
            unknown_subclasses |= unknown
        ratio_rows.extend(ratio.check_sequence_size_sync(numbered, seq_name, package_id, aliases))

        # 3. PO Dim check (reuse already-numbered frames)
        seq_rows, skipped = same_object.check_sequence(numbered, seq_name, aliases)
        settled_count += skipped
        for r in seq_rows:
            set_num = r["set_num"]
            gt = r["sub_class"]
            po_rows.append({
                "project": "RS4_OD_work",
                "package_id": package_id,
                "package": package,
                "sequence": seq_name,
                "frame": set_num,
                "tracking_id": r["tracking_id"],
                "camera": r.get("camera", ""),
                "report_id": "",
                "error_type": "po_dim",
                "message": f"[{gt}] {r['count']} distinct sizes ({r['dims']})",
                "scan_error": "po_dim",
                "gt_class": gt,
                "source_report": "po_dim_scan",
                "raw_capture": "",
                "raw_gt_frame": "",
            })

        # 4. Occlusion check (fast sure mode, GT overlap only, purely in-memory)
        cams = occlusion.cameras_from_calib(calib)
        if not cams:
            seq_reader.seq_errors.append({
                "sequence": seq_name,
                "error": "Missing calibration — skipped occlusion check",
            })
        else:
            try:
                c, rows = _occlusion_sequence(
                    package, seq_name, frames, cams, masks, occlusion.classify_sure
                )
                occ_checked += c
                occ_found.extend(rows)
            except CheckCancelled:
                raise
            except Exception as e:
                seq_reader.seq_errors.append({"sequence": seq_name, "error": str(e)})
                traceback.print_exc()
            finally:
                occlusion.clear_cache()

        # 5. Outside PJT64_Cuboid ROI & Tracking / Attribute checks
        outside_roi_rows.extend(
            tracking_attr.check_outside_roi(numbered, seq_name, package_id, package, aliases)
        )
        tracking_attr_rows.extend(
            tracking_attr.check_tracking_and_attributes(
                numbered, seq_name, package_id, package, aliases
            )
        )
        addition_rows.extend(
            tracking_attr.check_heading_errors(
                numbered, seq_name, package_id, package, aliases
            )
        )
        advisory_rows.extend(
            advisory.check_vehicle_size_advisory(
                numbered, seq_name, package_id, package, aliases
            )
        )

    cuboid_raw.sort(key=lambda x: (x[0], x[1], x[2], x[5]))
    columns = ["delivery", "sequence", "set_num", "channel", "tracking_id", "error_type"]
    cuboid_rows = []
    for row in cuboid_raw:
        d = dict(zip(columns, row))
        cat, sub = obj_meta.get((d["delivery"], d["sequence"], d["set_num"], str(d["tracking_id"])), ("", ""))
        d["category"] = cat
        d["sub_class"] = sub
        cuboid_rows.append(d)

    ratio_rows.sort(key=lambda r: (r["delivery"], r["sequence"], r["set_num"], r["out_of_range_dim"]))
    po_rows.sort(key=lambda r: (r["package"], r["sequence"], r["frame"], r["gt_class"], str(r["tracking_id"])))
    occ_found.sort(key=lambda r: (OCC_GRADE_ORDER[r["grade"]], r["ratio_over"] if r["grade"] == "over" else -r["ratio"]))
    occ_sure = _occlusion_sure_result(reader, occ_found, occ_checked)

    outside_roi_rows.sort(key=error_row_sort_key)
    tracking_attr_rows.sort(key=lambda r: error_row_sort_key(r, include_error_type=True))
    advisory_rows.sort(key=lambda r: error_row_sort_key(r, include_error_type=True))

    result = reader.summary()
    result.update(
        cuboid={"rows": cuboid_rows, "error_count": len(cuboid_rows)},
        ratio={
            "rows": ratio_rows,
            "error_count": len(ratio_rows),
            "unknown_subclasses": sorted(unknown_subclasses),
        },
        po_dim={
            "rows": po_rows,
            "error_count": len(po_rows),
            "error_sequence_count": len({(r["package"], r["sequence"]) for r in po_rows}),
            "error_frame_count": len({(r["package"], r["sequence"], r["frame"]) for r in po_rows}),
            "settled_count": settled_count,
        },
        occlusion={
            "rows": occ_sure["rows"],
            "error_count": occ_sure["error_count"],
            "checked_count": occ_sure["checked_count"],
            "error_sequence_count": occ_sure["error_sequence_count"],
        },
        outside_roi={
            "rows": outside_roi_rows,
            "error_count": len(outside_roi_rows),
        },
        tracking_attr={
            "rows": tracking_attr_rows,
            "error_count": len(tracking_attr_rows),
        },
        addition={
            "rows": addition_rows,
            "error_count": len(addition_rows),
        },
        advisory={
            "rows": advisory_rows,
            "warning_count": len(advisory_rows),
            "error_count": 0,
        },
        error_count=(
            len(cuboid_rows)
            + len(ratio_rows)
            + len(po_rows)
            + occ_sure["error_count"]
            + len(outside_roi_rows)
            + len(tracking_attr_rows)
            + len(addition_rows)
        ),
    )
    return result


# ----------------------------------------------------------------------
# Same Object Check (PO dim — inconsistent dimensions across frames)
# ----------------------------------------------------------------------
def run_same_object_check(client, source):
    """Return rows formatted for ADO / PO dim error reporting (1-based frame = SetNum)."""
    _, _, _, aliases = load_resources()
    reader = _get_reader(client, source, with_calibration=False)

    rows = []
    settled_count = 0
    package_names = {}
    for package_id, seq_reader, seq_name, frames, _ in reader:
        if package_id not in package_names:
            package_names[package_id] = seq_reader.package_name() or package_id
        package = package_names[package_id]
        # Evaluate per sequence — skip groups where dimensions already agree with another tid
        seq_rows, skipped = same_object.check_sequence(
            [(set_num, data) for set_num, (_, data) in enumerate(frames, start=1)], seq_name, aliases
        )
        settled_count += skipped
        for r in seq_rows:
            set_num = r["set_num"]
            gt = r["sub_class"]
            rows.append({
                "project": "RS4_OD_work",
                "package_id": package_id,
                "package": package,
                "sequence": seq_name,
                "frame": set_num,
                "tracking_id": r["tracking_id"],
                "camera": r.get("camera", ""),
                "report_id": "",
                "error_type": "po_dim",
                "message": f"[{gt}] {r['count']} distinct sizes ({r['dims']})",
                "scan_error": "po_dim",
                "gt_class": gt,
                "source_report": "po_dim_scan",
                "raw_capture": "",
                "raw_gt_frame": "",
            })

    rows.sort(key=lambda r: (r["package"], r["sequence"], r["frame"], r["gt_class"], str(r["tracking_id"])))

    result = reader.summary()
    result.update(
        rows=rows,
        error_count=len(rows),
        error_sequence_count=len({(r["package"], r["sequence"]) for r in rows}),
        error_frame_count=len({(r["package"], r["sequence"], r["frame"]) for r in rows}),
        settled_count=settled_count,
    )
    return result


# ----------------------------------------------------------------------
# Occlusion Check — Pure In-Memory GT Cuboid Overlap
# ----------------------------------------------------------------------
_OCC_MASKS = None
OCC_GRADE_ORDER = {"sure": 0, "critical": 0, "under": 1, "over": 2}


def _occ_masks():
    global _OCC_MASKS
    if _OCC_MASKS is None:
        with _RES_LOCK:
            if _OCC_MASKS is None:
                _OCC_MASKS = occlusion.load_masks(settings.OCC_MASK_DIR) or occlusion.load_masks(settings.EGO_MASK_DIR)
    return _OCC_MASKS


def _occ_message(row):
    """Format compact occlusion summary for row diagnostics."""
    pct = row["ratio_over"] if row["grade"] == "over" else row["ratio"]
    by = f"tid{row['top_tid']} {row['top_cls']}" if row["top_tid"] is not None else "-"
    return "oc_%s [%s] %s: %s→calc %d (%.0f%%, %s)" % (
        row["grade"], str(row["sub_class"]).upper(), row["camera"], row["label"],
        occlusion.tc_from_ratio(pct), 100 * pct, by,
    )


def run_occlusion_check(client, source, options=None):
    """Run in-memory GT-overlap occlusion check across packages or raw sequence JSON files."""
    sure = (options or {}).get("mode") == "sure"
    classify = occlusion.classify_sure if sure else occlusion.classify
    masks = _occ_masks()
    reader = _get_reader(client, source, with_calibration=True)

    found = []
    checked = 0
    package_names = {}
    for package_id, seq_reader, seq_name, frames, calib in (_read_ahead(reader) if sure else reader):
        if package_id not in package_names:
            package_names[package_id] = seq_reader.package_name() or package_id
        package = package_names[package_id]
        cams = occlusion.cameras_from_calib(calib)
        if not cams:
            seq_reader.seq_errors.append({
                "sequence": seq_name,
                "error": "Missing calibration — skipped occlusion check",
            })
            continue
        try:
            c, rows = _occlusion_sequence(
                package, seq_name, frames, cams, masks, classify
            )
            checked += c
            found.extend(rows)
        except CheckCancelled:
            raise
        except Exception as e:
            seq_reader.seq_errors.append({"sequence": seq_name, "error": str(e)})
            traceback.print_exc()
        finally:
            occlusion.clear_cache()

    found.sort(key=lambda r: (OCC_GRADE_ORDER[r["grade"]], r["ratio_over"] if r["grade"] == "over" else -r["ratio"]))
    if sure:
        return _occlusion_sure_result(reader, found, checked)
    rows = [{
        "project": "RS4_OD_work",
        "package": r["package"],
        "sequence": r["sequence"],
        "frame": r["frame"] + 1,
        "tracking_id": r["tid"],
        "report_id": "",
        "error_type": "oc",
        "message": _occ_message(r),
        "scan_error": "oc_" + r["grade"],
        "gt_class": str(r["sub_class"]).upper(),
        "source_report": "occlusion_scan_v2",
        "raw_capture": "",
        "raw_gt_frame": r["file"],
        "camera": r["camera"],
    } for r in found]

    result = reader.summary()
    result.update(
        rows=rows,
        error_count=len(rows),
        checked_count=checked,
        grade_counts={g: sum(1 for r in found if r["grade"] == g) for g in OCC_GRADE_ORDER},
        pcd_used=False,
        pcd_frame_count=0,
        pcd_cached_count=0,
        pcd_dropped_count=0,
        mask_cameras=sorted(masks),
        error_sequence_count=len({(r["package"], r["sequence"]) for r in rows}),
    )
    return result


def _occlusion_sure_result(reader, found, checked):
    """Aggregate sure under-occlusion rows per object (merging visible cameras)."""
    by = {}
    for r in found:
        k = (r["package"], r["sequence"], r["frame"], r["tid"])
        by.setdefault(k, []).append(r)
    rows = []
    for (package, seq, frame, tid), rs in by.items():
        rs.sort(key=lambda r: -r["ratio"])
        top = rs[0]
        rows.append({
            "project": "RS4_OD_work",
            "package": package,
            "sequence": seq,
            "frame": frame + 1,
            "tracking_id": tid,
            "report_id": "",
            "error_type": "occlusion error",
            "message": "",
            "camera": ",".join(r["camera"] for r in rs),
            "hint": "; ".join(
                "%s: label %s→%d%% by tid%s %s"
                % (r["camera"], r["label"], round(100 * r["ratio"]), r["top_tid"], str(r["top_cls"]).upper())
                for r in rs
            ),
            "gt_class": str(top["sub_class"]).upper(),
            "scan_error": "oc_sure",
            "source_report": "occlusion_gt_sure",
            "raw_gt_frame": top["file"],
        })
    rows.sort(key=lambda r: (r["package"], r["sequence"], r["frame"], str(r["tracking_id"])))
    result = reader.summary()
    result.update(
        rows=rows,
        error_count=len(rows),
        checked_count=checked,
        mode="sure",
        grade_counts={"sure": len(found), "critical": 0, "under": 0, "over": 0},
        camera_rows=len(found),
        pcd_used=False,
        pcd_frame_count=0,
        pcd_cached_count=0,
        pcd_dropped_count=0,
        mask_cameras=sorted(_occ_masks()),
        error_sequence_count=len({(r["package"], r["sequence"]) for r in rows}),
    )
    return result


def _read_ahead(iterable, depth=2):
    """Prefetch up to `depth` items from iterable in a background thread."""
    import queue

    if hasattr(iterable, "count_units"):
        iterable.count_units = False
    q = queue.Queue(maxsize=depth)
    stop_event = threading.Event()
    job_ctx = current_job()
    END = object()

    def _put_cancellable(msg):
        while not stop_event.is_set():
            if is_cancelled():
                return False
            try:
                q.put(msg, timeout=0.1)
                return True
            except queue.Full:
                continue
        return False

    def run():
        with JobScope(job_ctx):
            try:
                for x in iterable:
                    if stop_event.is_set() or is_cancelled() or not _put_cancellable(("item", x)):
                        return
            except BaseException as e:  # noqa: BLE001
                _put_cancellable(("error", e))
            finally:
                _put_cancellable(("end", END))

    t = threading.Thread(target=run, name="read-ahead", daemon=True)
    t.start()
    try:
        while True:
            kind, x = q.get()
            if kind == "item":
                yield x
                overall_step()
            elif kind == "error":
                raise x
            else:
                return
    finally:
        stop_event.set()
        t.join(timeout=1.0)


def _cam_visible(c):
    """Return True if camera has a bbox and is not forcibly hidden."""
    return c.get("bbox") is not None and not c.get("is_hidden_forcibly")


def _label_le(v, mx):
    try:
        return int(v) <= mx
    except (TypeError, ValueError):
        return False


def _occlusion_sequence(package, seq_name, frames, cams, masks, classify=None):
    """Evaluate in-memory GT cuboid overlap occlusion across one sequence."""
    checked = 0
    out = []
    for pos, (file_name, data) in enumerate(frames):
        if is_cancelled():
            raise CheckCancelled("Validation stopped by user.")
        set_sub(pos, len(frames))
        objs = extract_object_list(data) or []
        frame_no = pos
        sure = classify is occlusion.classify_sure
        if sure:
            targets = {}
            for idx, o in enumerate(objs):
                try:
                    if float(o.get("height") or 0) <= occlusion.LOW_OBJ_H:
                        continue
                except (TypeError, ValueError):
                    continue
                for c in o.get("cameras") or []:
                    if _cam_visible(c) and c.get("name") in cams and _label_le(c.get("occlusion"), occlusion.SURE_LABEL_MAX):
                        targets.setdefault(c.get("name"), set()).add(idx)
            pres = {cn: occlusion.precompute_sure(objs, cn, cams, idxs, masks) for cn, idxs in targets.items()}
        else:
            need = {
                c.get("name")
                for o in objs
                for c in (o.get("cameras") or [])
                if _cam_visible(c) and c.get("name") in cams
            }
            pres = {cn: occlusion.precompute_frame(objs, cn, cams, masks) for cn in need}
        for obj_idx, obj in enumerate(objs):
            for c in obj.get("cameras") or []:
                cn = c.get("name")
                if not _cam_visible(c) or cn not in pres:
                    continue
                if sure and obj_idx not in targets.get(cn, ()):
                    continue
                r = occlusion.occlusion_from_precomputed(obj_idx, pres[cn])
                if r is None:
                    continue
                checked += 1
                ex = c.get("occlusion")
                top = r["top_occluder"]
                row = {
                    "package": package,
                    "sequence": seq_name,
                    "frame": frame_no,
                    "file": file_name,
                    "tid": obj.get("tracking_id"),
                    "sub_class": obj.get("sub_class"),
                    "camera": cn,
                    "label": ex,
                    "ratio": r["ratio"],
                    "ratio_over": r["ratio_loose"],
                    "top_tid": top.get("tracking_id") if top else None,
                    "top_cls": top.get("sub_class") if top else None,
                    "grade": (classify or occlusion.classify)(ex, r, obj.get("sub_class")),
                }
                if row["grade"]:
                    out.append(row)
    return checked, out
