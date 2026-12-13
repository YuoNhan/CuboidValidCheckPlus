"""Persistent DataStorage manager for uploaded Package ID spreadsheets (.csv / .xlsx).

Supports both standard 2-column CSVs (`Task,PackageID`) and multi-column
vendor-paired sheets (such as `INS_PJT64_Cuboid_Outsource.xlsx` -> `PackID`
where each Vendor column is paired with a `PackageID` column immediately to
its right).

Only one uploaded file is marked active at a time: uploading a new file saves
it in `DataStorage/`, records it in upload history, and automatically sets it
as active while allowing users to switch back to older files from the UI.
"""

import csv
import io
import json
import re
import threading
import time
import uuid
import xml.etree.ElementTree as ET
import zipfile
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from pathlib import Path

from . import progress, settings
from .checks.common import UUID_RE, natural_sort_key as _natural_task_key

_PACK_HEADER_TOKENS = frozenset({"packageid", "package_id", "delivery_uuid", "packid", "pack_id"})
_GENERIC_TASK_HEADERS = frozenset({"task", "package", "package_name", "name", "delivery", "sequence"})
_XLSX_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
_XLSX_REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
_XLSX_MAX_MEMBER_BYTES = 25 * 1024 * 1024
_XLSX_MAX_TOTAL_BYTES = 50 * 1024 * 1024
_ENTRY_ID_RE = re.compile(r"^[A-Za-z0-9_-]+$")
_MAX_EDIT_LOGS = 500

_LOCK = threading.Lock()
_INDEX_MEM = {"sig": None, "data": {"active_id": None, "entries": []}}
_ACTIVE_UUID_CACHE = {"key": None, "map": {}}
_PARSED_TASKS_CACHE = {"key": None, "tasks": []}
_SEQ_INDEX_LOCK = threading.Lock()
_SEQ_INDEX_MEM = {"path": None, "sig": None, "packages": {}}
_INDEXER_LOCK = threading.Lock()
_INDEXER_STATE = {
    "running": False,
    "pending_resync": False,
    "run_id": 0,
    "done": 0,
    "total": 0,
    "errors": 0,
    "stop_event": None,
}


def _col_index_from_ref(ref: str) -> int:
    """Convert an Excel cell reference like 'AB12' into a 0-based column index."""
    n = 0
    for ch in ref:
        if ch.isalpha():
            n = n * 26 + (ord(ch.upper()) - ord("A") + 1)
        else:
            break
    return max(0, n - 1)


def _normalize_row(row):
    if isinstance(row, dict):
        return {int(k): str(v).strip() for k, v in row.items() if v is not None and str(v).strip() != ""}
    return {idx: str(v).strip() for idx, v in enumerate(row) if v is not None and str(v).strip() != ""}


def parse_rows_to_tasks(rows) -> list[dict]:
    """Extract deduplicated {task, package_id, vendor} mappings from tabular rows."""
    norm_rows = [_normalize_row(r) for r in rows]
    vendor_by_col = {}
    for r in norm_rows[:25]:
        found_pack_header = False
        candidate_vendors = {}
        for c_idx, val in r.items():
            tok = val.lower().replace(" ", "_")
            if tok in _PACK_HEADER_TOKENS and c_idx > 0:
                found_pack_header = True
                left_hdr = r.get(c_idx - 1, "").strip()
                if left_hdr and left_hdr.lower().replace(" ", "_") not in _GENERIC_TASK_HEADERS:
                    candidate_vendors[c_idx] = left_hdr
        if found_pack_header:
            vendor_by_col = candidate_vendors
            break

    by_task_low = {}
    for r in norm_rows:
        for c_idx, val in r.items():
            if not UUID_RE.match(val):
                continue
            task = r.get(c_idx - 1, "").strip() if c_idx > 0 else ""
            if not task:
                continue
            task_tok = task.lower().replace(" ", "_")
            if task_tok in _GENERIC_TASK_HEADERS or task_tok in _PACK_HEADER_TOKENS:
                continue
            by_task_low[task.lower()] = {
                "task": task,
                "package_id": val.lower(),
                "vendor": vendor_by_col.get(c_idx, ""),
            }

    tasks = list(by_task_low.values())
    tasks.sort(key=lambda item: _natural_task_key(item["task"]))
    return tasks


def _decode_csv_text(raw_bytes: bytes) -> str:
    for enc in ("utf-8-sig", "utf-8", "cp949", "euc-kr", "latin-1"):
        try:
            return raw_bytes.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw_bytes.decode("utf-8", errors="replace")


def parse_csv_bytes(raw_bytes: bytes) -> list[dict]:
    """Parse a CSV/TSV file containing Task -> PackageID mappings."""
    text = _decode_csv_text(raw_bytes)
    sample = "\n".join(line for line in text.splitlines()[:20] if line.strip())
    delimiter = ","
    if sample:
        if "\t" in sample and sample.count("\t") >= sample.count(","):
            delimiter = "\t"
        elif ";" in sample and "," not in sample:
            delimiter = ";"
    reader = csv.reader(io.StringIO(text), delimiter=delimiter)
    return parse_rows_to_tasks(reader)


def _read_xlsx_shared_strings(zf: zipfile.ZipFile) -> list[str]:
    if "xl/sharedStrings.xml" not in zf.namelist():
        return []
    sst = ET.fromstring(zf.read("xl/sharedStrings.xml"))
    t_tag = f"{{{_XLSX_NS}}}t"
    si_tag = f"{{{_XLSX_NS}}}si"
    return ["".join(t.text or "" for t in si.iter(t_tag)) for si in sst.findall(si_tag)]


def _parse_xlsx_sheet_rows(zf: zipfile.ZipFile, target_path: str, shared: list[str]) -> list[dict]:
    row_tag = f"{{{_XLSX_NS}}}row"
    v_tag = f"{{{_XLSX_NS}}}v"
    t_tag = f"{{{_XLSX_NS}}}t"
    rows = []
    with zf.open(target_path) as f:
        for _event, elem in ET.iterparse(f, events=("end",)):
            if elem.tag != row_tag:
                continue
            row_map = {}
            next_col = 0
            for cell in elem:
                ref = cell.attrib.get("r", "")
                col_idx = _col_index_from_ref(ref) if (ref and ref[0].isalpha()) else next_col
                next_col = col_idx + 1
                ctype = cell.attrib.get("t", "")
                if ctype == "inlineStr":
                    val = "".join(x.text or "" for x in cell.iter(t_tag))
                else:
                    v_el = cell.find(v_tag)
                    val = (v_el.text or "") if v_el is not None else ""
                    if ctype == "s" and val.isdigit():
                        idx = int(val)
                        val = shared[idx] if idx < len(shared) else ""
                val = val.strip()
                if val:
                    row_map[col_idx] = val
            if row_map:
                rows.append(row_map)
            elem.clear()
    return rows


def parse_xlsx_bytes(raw_bytes: bytes) -> list[dict]:
    """Parse an .xlsx workbook, preferring PackID/Package sheets and falling back across sheets."""
    try:
        zf = zipfile.ZipFile(io.BytesIO(raw_bytes))
    except zipfile.BadZipFile as exc:
        raise ValueError("Invalid .xlsx archive.") from exc

    with zf:
        total_uncompressed = 0
        for info in zf.infolist():
            if info.file_size > _XLSX_MAX_MEMBER_BYTES:
                raise ValueError("Unsupported .xlsx file (worksheet exceeds decompressed size limit).")
            total_uncompressed += max(0, int(info.file_size))
            if total_uncompressed > _XLSX_MAX_TOTAL_BYTES:
                raise ValueError("Unsupported .xlsx file (archive exceeds decompressed size limit).")
        if "xl/workbook.xml" not in zf.namelist() or "xl/_rels/workbook.xml.rels" not in zf.namelist():
            raise ValueError("Unsupported .xlsx structure (missing workbook metadata).")
        wb = ET.fromstring(zf.read("xl/workbook.xml"))
        rels = ET.fromstring(zf.read("xl/_rels/workbook.xml.rels"))
        rel_map = {el.attrib.get("Id"): el.attrib.get("Target", "") for el in rels}
        shared = _read_xlsx_shared_strings(zf)

        sheet_targets = []
        for sh in wb.findall(f".//{{{_XLSX_NS}}}sheet"):
            name = sh.attrib.get("name", "")
            rid = sh.attrib.get(f"{{{_XLSX_REL_NS}}}id", "")
            target = rel_map.get(rid, "").lstrip("/")
            if target and not target.startswith("xl/"):
                target = "xl/" + target
            if target and target in zf.namelist():
                priority = 0 if ("packid" in name.lower() or "package" in name.lower()) else 1
                sheet_targets.append((priority, len(sheet_targets), name, target))

        sheet_targets.sort()
        for _prio, _order, _name, target in sheet_targets:
            rows = _parse_xlsx_sheet_rows(zf, target, shared)
            tasks = parse_rows_to_tasks(rows)
            if tasks:
                return tasks
    return []


def parse_package_file(filename: str, raw_bytes: bytes) -> list[dict]:
    """Parse a .csv or .xlsx package list into [{task, package_id, vendor}, ...]."""
    if not raw_bytes:
        raise ValueError("Uploaded file is empty.")
    ext = Path(str(filename or "")).suffix.lower()
    if ext == ".xlsx" or (raw_bytes[:2] == b"PK" and ext != ".csv"):
        tasks = parse_xlsx_bytes(raw_bytes)
    elif ext in ("", ".csv", ".tsv", ".txt"):
        tasks = parse_csv_bytes(raw_bytes)
    else:
        raise ValueError(f"Unsupported file type '{ext}'. Please upload a .csv or .xlsx file.")

    if not tasks:
        raise ValueError(
            "No valid (Task -> PackageID UUID) pairs found in the uploaded file."
        )
    return tasks


# ----------------------------------------------------------------------
# Persistent Storage Helpers
# ----------------------------------------------------------------------
def _storage_paths():
    root = Path(settings.DATA_STORAGE_DIR)
    return root, root / "files", root / "parsed", root / "index.json"


def _assert_within_storage(path: Path, subdir: Path | None = None) -> Path:
    """Verify `path` (and optional `subdir`) resolve inside `settings.DATA_STORAGE_DIR` without symlinks."""
    root_resolved = Path(settings.DATA_STORAGE_DIR).resolve()
    raw_path = Path(path)
    if raw_path.is_symlink():
        raise ValueError("Symlinks are not permitted inside DataStorage.")
    target_resolved = raw_path.resolve()
    if not target_resolved.is_relative_to(root_resolved):
        raise ValueError("Path escapes DataStorage directory.")
    if subdir is not None:
        sub_resolved = Path(subdir).resolve()
        if not target_resolved.is_relative_to(sub_resolved):
            raise ValueError("Path escapes target DataStorage subdirectory.")
    return target_resolved


def _validate_entry_id(entry_id: str) -> str:
    eid = str(entry_id or "").strip()
    if not _ENTRY_ID_RE.match(eid):
        raise ValueError("Invalid DataStorage entry ID.")
    return eid


def _ensure_dirs():
    root, files_dir, parsed_dir, _ = _storage_paths()
    root.mkdir(parents=True, exist_ok=True)
    _assert_within_storage(files_dir).mkdir(parents=True, exist_ok=True)
    _assert_within_storage(parsed_dir).mkdir(parents=True, exist_ok=True)


def _read_index_unlocked() -> dict:
    _, _, _, index_path = _storage_paths()
    ip = _assert_within_storage(index_path)
    if not ip.exists():
        return {"active_id": None, "entries": []}
    try:
        st = ip.stat()
        sig = (str(ip), st.st_mtime_ns, st.st_size)
        if _INDEX_MEM["sig"] == sig:
            cached = _INDEX_MEM["data"]
            return {"active_id": cached.get("active_id"), "entries": [dict(e) for e in cached.get("entries") or []]}
        data = json.loads(ip.read_text(encoding="utf-8"))
        if isinstance(data, dict) and isinstance(data.get("entries"), list):
            clean = {"active_id": data.get("active_id"), "entries": data.get("entries")}
            _INDEX_MEM["sig"] = sig
            _INDEX_MEM["data"] = clean
            return {"active_id": clean["active_id"], "entries": [dict(e) for e in clean["entries"]]}
    except (OSError, ValueError):
        pass
    return {"active_id": None, "entries": []}


def _write_index_unlocked(index_data: dict):
    _ensure_dirs()
    _, _, _, index_path = _storage_paths()
    ip = _assert_within_storage(index_path)
    tmp = _assert_within_storage(index_path.with_suffix(".json.tmp"))
    tmp.write_text(json.dumps(index_data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(ip)
    _INDEX_MEM["sig"] = None
    _ACTIVE_UUID_CACHE["key"] = None
    _PARSED_TASKS_CACHE["key"] = None


def _load_parsed_tasks_unlocked(entry_id: str) -> list[dict]:
    if not entry_id:
        return []
    try:
        eid = _validate_entry_id(entry_id)
        _, _, parsed_dir, _ = _storage_paths()
        pfile = _assert_within_storage(parsed_dir / f"{eid}.json", subdir=parsed_dir)
    except ValueError:
        return []
    if not pfile.exists():
        return []
    try:
        st = pfile.stat()
        cache_key = (str(pfile), st.st_mtime_ns, st.st_size)
        if _PARSED_TASKS_CACHE["key"] == cache_key:
            return [dict(item) for item in _PARSED_TASKS_CACHE["tasks"]]
        data = json.loads(pfile.read_text(encoding="utf-8"))
        tasks = data if isinstance(data, list) else []
        _PARSED_TASKS_CACHE["key"] = cache_key
        _PARSED_TASKS_CACHE["tasks"] = tasks
        return [dict(item) for item in tasks]
    except (OSError, ValueError):
        return []


def _edit_log_path() -> Path:
    return _assert_within_storage(Path(settings.DATA_STORAGE_DIR) / "edit_log.json")


def _read_edit_logs_unlocked() -> list[dict]:
    lpath = _edit_log_path()
    if not lpath.exists():
        return []
    try:
        data = json.loads(lpath.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except (OSError, ValueError):
        return []


def _append_edit_log_unlocked(entry_id: str, filename: str, action: str, before, after) -> tuple[dict, list[dict]]:
    _ensure_dirs()
    lpath = _edit_log_path()
    rec = {
        "id": f"log_{time.strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}",
        "timestamp": time.strftime("%Y-%m-%d %H:%M:%S"),
        "entry_id": entry_id,
        "filename": filename,
        "action": action,
        "before": before,
        "after": after,
    }
    logs = ([rec] + _read_edit_logs_unlocked())[:_MAX_EDIT_LOGS]
    tmp = _assert_within_storage(lpath.with_suffix(".json.tmp"))
    tmp.write_text(json.dumps(logs, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(lpath)
    return rec, logs[:100]


def _refresh_entry_meta_unlocked(idx: dict, entry_id: str, tasks: list[dict]) -> dict:
    _ensure_dirs()
    eid = _validate_entry_id(entry_id)
    _, _, parsed_dir, _ = _storage_paths()
    pfile = _assert_within_storage(parsed_dir / f"{eid}.json", subdir=parsed_dir)
    tmp_pfile = _assert_within_storage(pfile.with_suffix(".json.tmp"), subdir=parsed_dir)
    tmp_pfile.write_text(
        json.dumps(tasks, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    tmp_pfile.replace(pfile)
    _PARSED_TASKS_CACHE["key"] = None

    vendors = []
    seen_v = set()
    for item in tasks:
        v = str(item.get("vendor") or "").strip()
        if v and v not in seen_v:
            seen_v.add(v)
            vendors.append(v)

    target_ent = None
    for ent in idx.get("entries") or []:
        if ent.get("id") == eid:
            ent["task_count"] = len(tasks)
            ent["vendors"] = vendors
            ent["updated_at"] = time.strftime("%Y-%m-%d %H:%M:%S")
            target_ent = ent
            break
    if target_ent is None:
        raise KeyError(f"DataStorage entry not found: {eid}")

    _write_index_unlocked(idx)
    return target_ent


def _build_state_unlocked(idx: dict) -> dict:
    entries = idx.get("entries") or []
    active_id = idx.get("active_id")
    active_entry = None
    for ent in entries:
        if ent.get("id") == active_id:
            active_entry = ent
            break
    if active_entry is None and entries:
        active_entry = entries[0]
        active_id = active_entry.get("id")
        idx["active_id"] = active_id
    tasks = _load_parsed_tasks_unlocked(active_id) if active_id else []
    return {
        "active_id": active_id,
        "active_entry": active_entry,
        "entries": entries,
        "tasks": tasks,
    }


def _safe_filename(name: str) -> str:
    base = Path(str(name or "upload.csv")).name
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", base).strip("._")
    return cleaned or "upload.csv"


def get_state() -> dict:
    """Return upload history, active entry metadata, and active Task -> PackageID list."""
    with _LOCK:
        return _build_state_unlocked(_read_index_unlocked())


def get_entry_tasks(entry_id: str) -> dict:
    """Return entry metadata and parsed Task list for any history entry."""
    eid = _validate_entry_id(entry_id)
    with _LOCK:
        idx = _read_index_unlocked()
        for ent in idx.get("entries") or []:
            if ent.get("id") == eid:
                return {"entry": ent, "tasks": _load_parsed_tasks_unlocked(eid)}
    raise KeyError(f"DataStorage entry not found: {eid}")


def save_upload(filename: str, raw_bytes: bytes) -> dict:
    """Parse, store on disk, prepend to history, and activate ONLY this newest file."""
    tasks = parse_package_file(filename, raw_bytes)
    entry_id = f"{time.strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
    safe_name = _safe_filename(filename)
    stored_rel = f"{entry_id}_{safe_name}"

    vendors = []
    seen_v = set()
    for item in tasks:
        v = item.get("vendor") or ""
        if v and v not in seen_v:
            seen_v.add(v)
            vendors.append(v)

    entry = {
        "id": entry_id,
        "filename": Path(str(filename or safe_name)).name,
        "stored_file": stored_rel,
        "uploaded_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        "size_bytes": len(raw_bytes),
        "task_count": len(tasks),
        "vendors": vendors,
    }

    with _LOCK:
        _ensure_dirs()
        _, files_dir, parsed_dir, _ = _storage_paths()
        raw_dest = _assert_within_storage(files_dir / stored_rel, subdir=files_dir)
        raw_tmp = _assert_within_storage(raw_dest.with_suffix(raw_dest.suffix + ".tmp"), subdir=files_dir)
        raw_tmp.write_bytes(raw_bytes)
        raw_tmp.replace(raw_dest)

        parsed_dest = _assert_within_storage(parsed_dir / f"{entry_id}.json", subdir=parsed_dir)
        parsed_tmp = _assert_within_storage(parsed_dest.with_suffix(".json.tmp"), subdir=parsed_dir)
        parsed_tmp.write_text(
            json.dumps(tasks, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        parsed_tmp.replace(parsed_dest)
        idx = _read_index_unlocked()
        idx["entries"] = [entry] + [e for e in (idx.get("entries") or []) if e.get("id") != entry_id]
        idx["active_id"] = entry_id
        _write_index_unlocked(idx)
        state = _build_state_unlocked(idx)
        state["entry"] = entry
        return state


def activate_entry(entry_id: str) -> dict:
    """Switch active DataStorage file to a specific historical upload."""
    eid = _validate_entry_id(entry_id)
    with _LOCK:
        idx = _read_index_unlocked()
        if not any(e.get("id") == eid for e in (idx.get("entries") or [])):
            raise KeyError(f"DataStorage entry not found: {eid}")
        idx["active_id"] = eid
        _write_index_unlocked(idx)
        return _build_state_unlocked(idx)


def delete_entry(entry_id: str) -> dict:
    """Delete an uploaded DataStorage entry and fall back to the newest remaining entry if needed."""
    eid = _validate_entry_id(entry_id)
    with _LOCK:
        idx = _read_index_unlocked()
        entries = idx.get("entries") or []
        target = next((e for e in entries if e.get("id") == eid), None)
        if target is None:
            raise KeyError(f"DataStorage entry not found: {eid}")

        remaining = [e for e in entries if e.get("id") != eid]
        idx["entries"] = remaining
        if idx.get("active_id") == eid:
            idx["active_id"] = remaining[0].get("id") if remaining else None

        _, files_dir, parsed_dir, _ = _storage_paths()
        stored_file = target.get("stored_file")
        if stored_file:
            target_raw = _assert_within_storage(files_dir / stored_file, subdir=files_dir)
            if target_raw.parent == files_dir.resolve():
                target_raw.unlink(missing_ok=True)
        _assert_within_storage(parsed_dir / f"{eid}.json", subdir=parsed_dir).unlink(missing_ok=True)

        _write_index_unlocked(idx)
        return _build_state_unlocked(idx)


def _validate_task_fields(task: str, package_id: str, vendor: str = "") -> tuple[str, str, str]:
    t = str(task or "").strip()
    if not t:
        raise ValueError("Task name cannot be empty.")
    p = str(package_id or "").strip().lower()
    if not UUID_RE.match(p):
        raise ValueError("Package ID must be a valid UUID (xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx).")
    v = str(vendor or "").strip()
    return t, p, v


def get_edit_logs(entry_id: str | None = None, limit: int = 100) -> list[dict]:
    """Return recent edit log entries (newest first), optionally filtered by `entry_id`."""
    cap = max(1, min(_MAX_EDIT_LOGS, int(limit or 100)))
    eid_filter = _validate_entry_id(entry_id) if entry_id else None
    with _LOCK:
        logs = _read_edit_logs_unlocked()
    if eid_filter:
        logs = [r for r in logs if r.get("entry_id") == eid_filter]
    return logs[:cap]


def add_entry_task(entry_id: str, task: str, package_id: str, vendor: str = "") -> dict:
    """Add a new Task -> PackageID mapping inside DataStorage and record an edit log entry."""
    eid = _validate_entry_id(entry_id)
    t, p, v = _validate_task_fields(task, package_id, vendor)
    with _LOCK:
        idx = _read_index_unlocked()
        ent = next((e for e in (idx.get("entries") or []) if e.get("id") == eid), None)
        if ent is None:
            raise KeyError(f"DataStorage entry not found: {eid}")

        tasks = _load_parsed_tasks_unlocked(eid)
        if any(str(row.get("task") or "").lower() == t.lower() for row in tasks):
            raise ValueError(f"Task '{t}' already exists in this file.")

        new_row = {"task": t, "package_id": p, "vendor": v}
        tasks.append(new_row)
        tasks.sort(key=lambda item: _natural_task_key(item.get("task") or ""))

        target_ent = _refresh_entry_meta_unlocked(idx, eid, tasks)
        log_rec, recent_logs = _append_edit_log_unlocked(eid, target_ent.get("filename") or eid, "add", None, new_row)
        return {
            "state": _build_state_unlocked(idx),
            "entry": target_ent,
            "tasks": tasks,
            "log_entry": log_rec,
            "logs": recent_logs,
        }


def update_entry_task(
    entry_id: str,
    original_task: str,
    task: str,
    package_id: str,
    vendor: str = "",
) -> dict:
    """Update an existing Task -> PackageID row inside DataStorage and record an edit log entry."""
    eid = _validate_entry_id(entry_id)
    orig = str(original_task or "").strip()
    if not orig:
        raise ValueError("Missing original task name.")
    t, p, v = _validate_task_fields(task, package_id, vendor)

    with _LOCK:
        idx = _read_index_unlocked()
        ent = next((e for e in (idx.get("entries") or []) if e.get("id") == eid), None)
        if ent is None:
            raise KeyError(f"DataStorage entry not found: {eid}")

        tasks = _load_parsed_tasks_unlocked(eid)
        match_idx = next(
            (i for i, row in enumerate(tasks) if str(row.get("task") or "").lower() == orig.lower()),
            None,
        )
        if match_idx is None:
            raise KeyError(f"Task '{orig}' not found in this file.")

        if t.lower() != orig.lower():
            if any(i != match_idx and str(row.get("task") or "").lower() == t.lower() for i, row in enumerate(tasks)):
                raise ValueError(f"Task '{t}' already exists in this file.")

        old_row = dict(tasks[match_idx])
        new_row = {"task": t, "package_id": p, "vendor": v}
        tasks[match_idx] = new_row
        tasks.sort(key=lambda item: _natural_task_key(item.get("task") or ""))

        target_ent = _refresh_entry_meta_unlocked(idx, eid, tasks)
        log_rec, recent_logs = _append_edit_log_unlocked(eid, target_ent.get("filename") or eid, "edit", old_row, new_row)
        return {
            "state": _build_state_unlocked(idx),
            "entry": target_ent,
            "tasks": tasks,
            "log_entry": log_rec,
            "logs": recent_logs,
        }


def delete_entry_task(entry_id: str, task_name: str) -> dict:
    """Delete a Task -> PackageID row inside DataStorage and record an edit log entry."""
    eid = _validate_entry_id(entry_id)
    target_name = str(task_name or "").strip()
    if not target_name:
        raise ValueError("Missing task name to delete.")

    with _LOCK:
        idx = _read_index_unlocked()
        ent = next((e for e in (idx.get("entries") or []) if e.get("id") == eid), None)
        if ent is None:
            raise KeyError(f"DataStorage entry not found: {eid}")

        tasks = _load_parsed_tasks_unlocked(eid)
        match_idx = next(
            (i for i, row in enumerate(tasks) if str(row.get("task") or "").lower() == target_name.lower()),
            None,
        )
        if match_idx is None:
            raise KeyError(f"Task '{target_name}' not found in this file.")

        old_row = dict(tasks.pop(match_idx))
        target_ent = _refresh_entry_meta_unlocked(idx, eid, tasks)
        log_rec, recent_logs = _append_edit_log_unlocked(eid, target_ent.get("filename") or eid, "delete", old_row, None)
        return {
            "state": _build_state_unlocked(idx),
            "entry": target_ent,
            "tasks": tasks,
            "log_entry": log_rec,
            "logs": recent_logs,
        }


def active_name_by_uuid() -> dict[str, str]:
    """Return {package_uuid_lower: task_name} for the currently active DataStorage file."""
    with _LOCK:
        idx = _read_index_unlocked()
        active_id = idx.get("active_id")
        if not active_id and idx.get("entries"):
            active_id = idx["entries"][0].get("id")
        _, _, _, index_path = _storage_paths()
        if index_path.exists():
            st = index_path.stat()
            sig = (st.st_mtime_ns, st.st_size)
        else:
            sig = None
        cache_key = (str(index_path), active_id, sig)
        if _ACTIVE_UUID_CACHE["key"] == cache_key:
            return dict(_ACTIVE_UUID_CACHE["map"])
        tasks = _load_parsed_tasks_unlocked(active_id) if active_id else []
        mapping = {
            str(t.get("package_id") or "").lower(): t.get("task", "")
            for t in tasks
            if t.get("package_id") and t.get("task")
        }
        _ACTIVE_UUID_CACHE["key"] = cache_key
        _ACTIVE_UUID_CACHE["map"] = mapping
        return dict(mapping)


def resolve_task_or_uuid(token: str) -> tuple[str, str]:
    """Resolve a Task name (e.g. Cuboid_D1206 or D1206) or Package UUID -> (package_id, task_name)."""
    from . import seqfilter

    raw = str(token or "").strip()
    if not raw:
        raise ValueError("Please enter a Task name or Package ID.")

    low = raw.lower()
    with _LOCK:
        state = _build_state_unlocked(_read_index_unlocked())
    tasks = state.get("tasks") or []

    if UUID_RE.match(raw):
        for t in tasks:
            if str(t.get("package_id") or "").lower() == low:
                return low, t.get("task") or ""
        return low, ""

    # 1. Exact case-insensitive task name match in active DataStorage
    for t in tasks:
        if str(t.get("task") or "").lower() == low:
            return t["package_id"], t["task"]

    # 2. Shorthand D1206 -> Cuboid_D1206
    short_norm = f"cuboid_{low}" if re.match(r"^d\d+$", low) else low
    for t in tasks:
        if str(t.get("task") or "").lower() == short_norm:
            return t["package_id"], t["task"]

    # 3. Fallback to static package_uuid_map.csv
    try:
        umap = seqfilter._uuid_map()
        if low in umap:
            nice = "Cuboid_" + low[7:].upper() if low.startswith("cuboid_") else raw
            return umap[low], nice
        if short_norm in umap:
            nice = "Cuboid_" + short_norm[7:].upper() if short_norm.startswith("cuboid_") else raw
            return umap[short_norm], nice
    except Exception:  # noqa: BLE001
        pass

    raise ValueError(f"Task '{raw}' not found in active Data Storage or package_uuid_map.csv.")


# ----------------------------------------------------------------------
# Persistent Bridge Sequence Index & Reverse Search (Sequence -> Task)
# ----------------------------------------------------------------------
def _seq_index_path() -> Path:
    return _assert_within_storage(Path(settings.DATA_STORAGE_DIR) / "seq_index.json")


def _normalize_seq_entries(sequences) -> list[dict]:
    out = []
    seen = set()
    for s in sequences or []:
        if not isinstance(s, dict):
            continue
        sid = str(s.get("sequenceId") or s.get("sequence_id") or "").strip()
        sname = str(s.get("sequenceName") or s.get("sequence_name") or "").strip()
        st = str(s.get("sequenceStatus") or s.get("status") or "").strip()
        key = (sid or sname).lower()
        if not key or key in seen:
            continue
        seen.add(key)
        out.append({
            "sequence_id": sid,
            "sequence_name": sname,
            "status": st,
        })
    return out


def _load_seq_index_unlocked(index_path: Path | None = None) -> dict:
    p = _assert_within_storage(index_path) if index_path is not None else _seq_index_path()
    p_str = str(p)
    if p.exists():
        st = p.stat()
        sig = (st.st_mtime_ns, st.st_size)
    else:
        sig = None
    if _SEQ_INDEX_MEM["path"] == p_str and _SEQ_INDEX_MEM["sig"] == sig:
        return _SEQ_INDEX_MEM["packages"]

    packages = {}
    if p.exists():
        try:
            raw = json.loads(p.read_text(encoding="utf-8"))
            if isinstance(raw, dict) and isinstance(raw.get("packages"), dict):
                packages = raw["packages"]
        except (OSError, ValueError):
            packages = {}

    _SEQ_INDEX_MEM["path"] = p_str
    _SEQ_INDEX_MEM["sig"] = sig
    _SEQ_INDEX_MEM["packages"] = packages
    return packages


def _save_seq_index_unlocked(packages: dict, index_path: Path | None = None):
    p = _assert_within_storage(index_path) if index_path is not None else _seq_index_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = _assert_within_storage(p.with_suffix(".json.tmp"))
    tmp.write_text(
        json.dumps({"packages": packages}, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    tmp.replace(p)
    st = p.stat() if p.exists() else None
    _SEQ_INDEX_MEM["path"] = str(p)
    _SEQ_INDEX_MEM["sig"] = (st.st_mtime_ns, st.st_size) if st else None
    _SEQ_INDEX_MEM["packages"] = packages


def upsert_package_sequences(package_id: str, sequences) -> None:
    """Record or refresh one package's sequence list in `seq_index.json`."""
    pid = str(package_id or "").strip().lower()
    if not pid:
        return
    norm = _normalize_seq_entries(sequences)
    with _SEQ_INDEX_LOCK:
        p = _seq_index_path()
        packages = _load_seq_index_unlocked(p)
        existing = packages.get(pid)
        if isinstance(existing, dict) and existing.get("sequences") == norm:
            return
        packages[pid] = {
            "updated_at": int(time.time()),
            "sequences": norm,
        }
        _save_seq_index_unlocked(packages, p)


def _sequence_index_status_for_tasks(tasks: list[dict]) -> dict:
    active_pids = []
    seen = set()
    for t in tasks or []:
        pid = str(t.get("package_id") or "").strip().lower()
        if pid and pid not in seen:
            seen.add(pid)
            active_pids.append(pid)

    with _SEQ_INDEX_LOCK:
        packages = _load_seq_index_unlocked()
        indexed_count = 0
        seq_count = 0
        for pid in active_pids:
            rec = packages.get(pid)
            if isinstance(rec, dict) and isinstance(rec.get("sequences"), list):
                indexed_count += 1
                seq_count += len(rec["sequences"])

    with _INDEXER_LOCK:
        running = bool(_INDEXER_STATE["running"])
        errors = int(_INDEXER_STATE["errors"])
        run_done = int(_INDEXER_STATE["done"])
        run_total = int(_INDEXER_STATE["total"])

    total_count = len(active_pids)
    return {
        "running": running,
        "total_count": total_count,
        "indexed_count": indexed_count,
        "sequence_count": seq_count,
        "errors": errors,
        "run_done": run_done,
        "run_total": run_total,
        "complete": total_count > 0 and indexed_count >= total_count,
    }


def get_sequence_index_status() -> dict:
    """Return sequence-index coverage stats scoped to the active DataStorage file."""
    state = get_state()
    return _sequence_index_status_for_tasks(state.get("tasks") or [])


def start_sequence_index_sync(client, force: bool = False) -> dict:
    """Start background parallel indexing of active packages via Bridge `list_sequences`."""
    if client is None:
        return get_sequence_index_status()

    state = get_state()
    tasks = state.get("tasks") or []
    active_pids = []
    seen = set()
    for t in tasks:
        pid = str(t.get("package_id") or "").strip().lower()
        if pid and pid not in seen:
            seen.add(pid)
            active_pids.append(pid)

    if not active_pids:
        return get_sequence_index_status()

    index_path = _seq_index_path()
    with _SEQ_INDEX_LOCK:
        packages = _load_seq_index_unlocked(index_path)
        if force:
            missing_pids = list(active_pids)
        else:
            missing_pids = [
                pid
                for pid in active_pids
                if not (isinstance(packages.get(pid), dict) and isinstance(packages[pid].get("sequences"), list))
            ]

    if not missing_pids:
        return get_sequence_index_status()

    with _INDEXER_LOCK:
        if _INDEXER_STATE["running"]:
            if not force:
                _INDEXER_STATE["pending_resync"] = True
                return _sequence_index_status_for_tasks(tasks)
            if _INDEXER_STATE["stop_event"] is not None:
                _INDEXER_STATE["stop_event"].set()

        run_id = _INDEXER_STATE["run_id"] + 1
        stop_event = threading.Event()
        _INDEXER_STATE.update({
            "running": True,
            "pending_resync": False,
            "run_id": run_id,
            "done": 0,
            "total": len(missing_pids),
            "errors": 0,
            "stop_event": stop_event,
        })

    def _fetch_one(pid: str):
        if stop_event.is_set():
            return pid, None, True
        isolated = progress._JobContext("__seq_index__")
        with progress.JobScope(isolated):
            seqs = client.list_sequences(pid)
        return pid, _normalize_seq_entries(seqs), False

    def _run():
        dirty = 0
        need_resync = False
        try:
            workers = min(12, max(4, len(missing_pids)))
            pool = ThreadPoolExecutor(max_workers=workers)
            aborted_early = False
            try:
                pending = {pool.submit(_fetch_one, pid): pid for pid in missing_pids}
                while pending:
                    if stop_event.is_set():
                        aborted_early = True
                        break
                    done_set, _ = wait(pending.keys(), timeout=0.5, return_when=FIRST_COMPLETED)
                    for fut in done_set:
                        pid = pending.pop(fut)
                        try:
                            _, norm, aborted = fut.result()
                            if aborted or norm is None:
                                continue
                            with _SEQ_INDEX_LOCK:
                                pkgs = _load_seq_index_unlocked(index_path)
                                pkgs[pid] = {
                                    "updated_at": int(time.time()),
                                    "sequences": norm,
                                }
                                dirty += 1
                                if dirty >= 40:
                                    _save_seq_index_unlocked(pkgs, index_path)
                                    dirty = 0
                        except Exception:  # noqa: BLE001
                            with _INDEXER_LOCK:
                                if _INDEXER_STATE["run_id"] == run_id:
                                    _INDEXER_STATE["errors"] += 1
                        finally:
                            with _INDEXER_LOCK:
                                if _INDEXER_STATE["run_id"] == run_id:
                                    _INDEXER_STATE["done"] += 1
            finally:
                pool.shutdown(wait=not aborted_early, cancel_futures=aborted_early)
        finally:
            if dirty > 0:
                with _SEQ_INDEX_LOCK:
                    pkgs = _load_seq_index_unlocked(index_path)
                    _save_seq_index_unlocked(pkgs, index_path)
            with _INDEXER_LOCK:
                if _INDEXER_STATE["run_id"] == run_id:
                    need_resync = bool(_INDEXER_STATE.get("pending_resync")) and not stop_event.is_set()
                    _INDEXER_STATE["running"] = False
                    _INDEXER_STATE["pending_resync"] = False
                    _INDEXER_STATE["stop_event"] = None
        if need_resync:
            start_sequence_index_sync(client, force=False)

    threading.Thread(target=_run, name="datastorage-seq-indexer", daemon=True).start()
    return get_sequence_index_status()


def search_sequences(query: str, limit: int = 80) -> dict:
    """Reverse search indexed sequences matching `query` across all active DataStorage Tasks."""
    raw_q = str(query or "").strip()
    tokens = [tok.lower() for tok in re.split(r"[\s,;\t\r\n]+", raw_q) if tok.strip()]
    state = get_state()
    tasks = state.get("tasks") or []
    index_status = _sequence_index_status_for_tasks(tasks)
    if not tokens:
        return {
            "query": raw_q,
            "matches": [],
            "total_matches": 0,
            "index_status": index_status,
        }

    tasks_by_pkg = {}
    for t in tasks:
        pid = str(t.get("package_id") or "").strip().lower()
        if pid:
            tasks_by_pkg.setdefault(pid, []).append(t)

    matches = []
    with _SEQ_INDEX_LOCK:
        packages = _load_seq_index_unlocked()
        for pid, task_entries in tasks_by_pkg.items():
            rec = packages.get(pid)
            if not isinstance(rec, dict):
                continue
            for seq in rec.get("sequences") or []:
                sname = str(seq.get("sequence_name") or "")
                slow = sname.lower()
                if not slow:
                    continue
                best_rank = None
                for tok in tokens:
                    if slow == tok:
                        rank = 0
                    elif slow.startswith(tok):
                        rank = 1
                    elif tok in slow:
                        rank = 2
                    else:
                        continue
                    if best_rank is None or rank < best_rank:
                        best_rank = rank
                if best_rank is None:
                    continue
                for tent in task_entries:
                    matches.append((
                        best_rank,
                        _natural_task_key(tent.get("task") or ""),
                        slow,
                        {
                            "task": tent.get("task") or "",
                            "vendor": tent.get("vendor") or "",
                            "package_id": pid,
                            "sequence_id": seq.get("sequence_id") or "",
                            "sequence_name": sname,
                            "status": seq.get("status") or "",
                        },
                    ))

    matches.sort(key=lambda item: (item[0], item[1], item[2]))
    cap = max(1, min(500, int(limit or 80)))
    return {
        "query": raw_q,
        "matches": [item[3] for item in matches[:cap]],
        "total_matches": len(matches),
        "index_status": index_status,
    }
