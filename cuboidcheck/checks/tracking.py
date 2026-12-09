"""Tracking continuity checks: class_change, id_missing, and abnormal id_drop."""

from .common import (
    CAM_ORDER,
    error_row_sort_key,
    extract_object_list,
    format_class_subclass,
    resolve_class,
    visible_cameras_str,
)
from .ratio import normalize_sub_class
from .roi import (
    ROI_DEFAULT_EDGE_MARGIN_M,
    ROI_DIAG_HINT_MARGIN_M,
    ROI_STRADDLE_TOL_M,
    _cuboid_roi_metrics,
    _project_step_clearance,
)

# Gate bar state transitions within Parking Obstacle are expected
BAR_SUBCLASSES = {"OPEN_BAR", "CLOSE_BAR", "MOVING_BAR"}



def _merge_cameras(cam_strs) -> str:
    seen = set()
    for s in cam_strs:
        for c in str(s or "").split(","):
            if c:
                seen.add(c)
    ordered = [c for c in CAM_ORDER if c in seen] + sorted(c for c in seen if c not in CAM_ORDER)
    return ",".join(ordered)



def _format_frames(frames) -> str:
    """Format integer frame numbers compactly, using '~' only for runs of 3+ frames (diff >= 2).

    Example: [1, 2, 4, 5, 6, 8, 9, 12] -> '1,2,4~6,8,9,12'.
    """
    nums = []
    seen = set()
    for f in frames or ():
        try:
            n = int(f)
        except (TypeError, ValueError):
            continue
        if n not in seen:
            seen.add(n)
            nums.append(n)
    if not nums:
        return ""
    nums.sort()
    parts = []
    start = prev = nums[0]
    for cur in nums[1:]:
        if cur == prev + 1:
            prev = cur
            continue
        if prev - start >= 2:
            parts.append(f"{start}~{prev}")
        else:
            for k in range(start, prev + 1):
                parts.append(str(k))
        start = prev = cur
    if prev - start >= 2:
        parts.append(f"{start}~{prev}")
    else:
        for k in range(start, prev + 1):
            parts.append(str(k))
    return ",".join(parts)



def _check_class_changes(tid, records):
    """Flag erratic class/subclass switches for the same tracking_id across frames."""
    segments = []
    for rec in records:
        cls_pair = (rec["class"], rec["sub"])
        prev = segments[-1] if segments else None
        if prev and prev["pair"] == cls_pair:
            prev["frames"].append(rec["frame"])
            prev["cams"].append(rec["camera"])
            continue
        # Allow gate bar open/close/moving state changes within the same gate bar track
        if prev and prev["sub"] in BAR_SUBCLASSES and rec["sub"] in BAR_SUBCLASSES:
            prev["frames"].append(rec["frame"])
            prev["cams"].append(rec["camera"])
            continue
        segments.append({
            "pair": cls_pair,
            "class": rec["class"],
            "sub": rec["sub"],
            "sub_lower": rec["sub_lower"],
            "category": rec["category"],
            "frames": [rec["frame"]],
            "cams": [rec["camera"]],
        })

    if len(segments) <= 1:
        return None

    lines = []
    transitions = []
    for i in range(len(segments) - 1):
        a = segments[i]
        b = segments[i + 1]
        a_label = a["sub"] or a["class"].upper()
        b_sub = b["sub"] or "UNSPECIFIED"
        lines.append(
            "[%s] Fr%s → %s/%s (Fr%s)"
            % (a_label, _format_frames(a["frames"]), b["class"], b_sub, _format_frames(b["frames"]))
        )
        transitions.append({
            "a_label": a_label,
            "a_frames": list(a["frames"]),
            "b_class": b["class"],
            "b_sub": b_sub,
            "b_frames": list(b["frames"]),
        })

    all_cams = _merge_cameras(c for seg in segments for c in seg["cams"])
    seg0 = segments[0]
    return {
        "frame": segments[1]["frames"][0],
        "tracking_id": str(tid),
        "class": seg0["class"],
        "sub_class": seg0["sub_lower"],
        "class_subclass": format_class_subclass(seg0["category"], seg0["sub_lower"]),
        "error_type": "class_change",
        "message": "\n".join(lines),
        "camera": all_cams,
        "class_transitions": transitions,
    }



def _check_id_missing(tid, records, broken_frames=None):
    """Flag erratic disappearances and reappearances of a tracking_id within a sequence.

    Suppresses gaps caused by objects straddling/crossing the LiDAR ROI boundary (partly inside
    and partly outside ROI) or naturally stepping across ROI walls/corners, and annotates remaining
    gaps with per-gap ROI boundary clearance.
    """
    broken_set = broken_frames or set()
    runs = []
    for rec in records:
        if not runs:
            runs.append([rec])
            continue
        prev_f = runs[-1][-1]["frame"]
        cur_f = rec["frame"]
        if cur_f == prev_f + 1 or all(f in broken_set for f in range(prev_f + 1, cur_f)):
            runs[-1].append(rec)
        else:
            runs.append([rec])

    if len(runs) <= 1:
        return None

    lines = []
    gap_infos = []
    gap_details = []
    first_adj_rec = None

    for i in range(len(runs) - 1):
        r_prev = runs[i]
        r_next = runs[i + 1]
        prev_frames = [r["frame"] for r in r_prev]
        next_frames = [r["frame"] for r in r_next]
        missing_frames = [f for f in range(prev_frames[-1] + 1, next_frames[0]) if f not in broken_set]
        if not missing_frames:
            continue
        sub_label = r_prev[-1]["sub"] or r_next[0]["sub"] or r_prev[-1]["class"].upper()

        before_roi = r_prev[-1].get("roi")
        after_roi = r_next[0].get("roi")
        gap_hint = ""
        hint_prefix = ""
        hint_ego = ""
        gap_edge_dist = None
        gap_crosses = False

        if before_roi is not None and after_roi is not None:
            b_cross = bool(before_roi["crosses_roi"])
            a_cross = bool(after_roi["crosses_roi"])

            # 1) Cuboid straddling ROI (partly inside & partly outside ROI) or outside ROI:
            #    skip directly as long as the other endpoint is not deep near ego.
            if (b_cross and a_cross) or (b_cross and after_roi["edge_dist"] <= 8.0) or (a_cross and before_roi["edge_dist"] <= 8.0):
                continue

            # 2) Extrapolate 1-frame outward/inward motion toward ROI walls (fast ROI exit/entry).
            prev_neighbor_roi = (
                r_prev[-2].get("roi")
                if len(r_prev) >= 2 and r_prev[-1]["frame"] == r_prev[-2]["frame"] + 1
                else None
            )
            next_neighbor_roi = (
                r_next[1].get("roi")
                if len(r_next) >= 2 and r_next[1]["frame"] == r_next[0]["frame"] + 1
                else None
            )
            eff_b_dist = _project_step_clearance(before_roi, prev_neighbor_roi)
            eff_a_dist = _project_step_clearance(after_roi, next_neighbor_roi)

            if (
                (eff_b_dist <= ROI_STRADDLE_TOL_M and eff_a_dist <= ROI_STRADDLE_TOL_M)
                or (eff_b_dist <= ROI_STRADDLE_TOL_M and after_roi["edge_dist"] <= 5.0)
                or (eff_a_dist <= ROI_STRADDLE_TOL_M and before_roi["edge_dist"] <= 5.0)
            ):
                continue

            # 3) Corner-safe clearance: allow exit on one wall (e.g. front) and re-entry on another (e.g. left).
            raw_gap_dist = max(eff_b_dist, eff_a_dist)
            if min(eff_b_dist, eff_a_dist) <= 0.8 and max(before_roi["edge_dist"], after_roi["edge_dist"]) <= 3.5:
                gap_edge_dist = round(min(raw_gap_dist, 1.8), 2)
            else:
                gap_edge_dist = round(raw_gap_dist, 2)

            dominant_edge = (
                before_roi["edge"]
                if before_roi["edge_dist"] <= after_roi["edge_dist"]
                else after_roi["edge"]
            )
            if before_roi["edge"] != after_roi["edge"] and max(before_roi["edge_dist"], after_roi["edge_dist"]) <= ROI_DIAG_HINT_MARGIN_M:
                edge_label = f"{before_roi['edge']}→{after_roi['edge']}"
            else:
                edge_label = dominant_edge

            gap_min_ego = min(before_roi["ego_dist"], after_roi["ego_dist"])
            gap_infos.append({
                "edge": dominant_edge,
                "edge_dist": gap_edge_dist,
                "crosses_roi": False,
                "ego_dist": gap_min_ego,
                "gap_len": len(missing_frames),
            })
            if gap_edge_dist <= ROI_DIAG_HINT_MARGIN_M:
                hint_ego = "%.1fm" % gap_min_ego
                hint_prefix = " [near ROI: %.1fm %s, " % (gap_edge_dist, edge_label)
                gap_hint = "%s%df, ego %s]" % (hint_prefix, len(missing_frames), hint_ego)
        else:
            gap_infos.append(None)

        if first_adj_rec is None:
            first_adj_rec = r_prev[-1]

        gap_details.append({
            "sub": sub_label,
            "prev_frames": prev_frames,
            "missing_frames": missing_frames,
            "next_frames": next_frames,
            "hint_prefix": hint_prefix,
            "hint_ego": hint_ego,
            "edge_dist": gap_edge_dist,
            "crosses_roi": gap_crosses,
        })

        lines.append(
            "[%s] Fr%s | miss Fr%s | seen Fr%s%s"
            % (
                sub_label,
                _format_frames(prev_frames),
                _format_frames(missing_frames),
                _format_frames(next_frames),
                gap_hint,
            )
        )

    if not gap_details:
        return None

    valid_gaps = [g for g in gap_infos if g is not None]
    all_gaps_have_roi = len(valid_gaps) == len(gap_infos) and len(valid_gaps) > 0
    if all_gaps_have_roi:
        worst_gap = max(valid_gaps, key=lambda g: g["edge_dist"])
        roi_edge_dist = round(worst_gap["edge_dist"], 2)
        roi_edge_side = worst_gap["edge"]
        crosses_roi = all(g["crosses_roi"] for g in valid_gaps)
        min_ego_dist = round(min(g["ego_dist"] for g in valid_gaps), 2)
        max_gap_frames = max(g["gap_len"] for g in valid_gaps)
    else:
        roi_edge_dist = None
        roi_edge_side = ""
        crosses_roi = False
        min_ego_dist = None
        max_gap_frames = max(len(g["missing_frames"]) for g in gap_details)

    adjacent_rec = first_adj_rec or runs[0][-1]
    all_cams = _merge_cameras(r["camera"] for r in records)
    return {
        "frame": adjacent_rec["frame"],
        "tracking_id": str(tid),
        "class": adjacent_rec["class"],
        "sub_class": adjacent_rec["sub_lower"],
        "class_subclass": format_class_subclass(adjacent_rec["category"], adjacent_rec["sub_lower"]),
        "error_type": "id_missing",
        "message": "\n".join(lines),
        "camera": all_cams,
        "roi_edge_dist": roi_edge_dist,
        "roi_edge_side": roi_edge_side,
        "crosses_roi": crosses_roi,
        "min_ego_dist": min_ego_dist,
        "max_gap_frames": max_gap_frames,
        "near_roi_edge": bool(roi_edge_dist is not None and roi_edge_dist <= ROI_DEFAULT_EDGE_MARGIN_M),
        "gap_details": gap_details,
    }



def check_tracking_and_attributes(frames, seq_name, package_id, package, aliases):
    """Run class_change, id_missing, and abnormal id_drop checks for one sequence."""
    rows = []
    tracks = {}

    broken_frames = set()
    for set_num, data in frames:
        if isinstance(data, dict) and data.get("_missing_frame"):
            broken_frames.add(set_num)
            continue
        per_frame_tids = {}
        for obj in extract_object_list(data) or []:
            tid = obj.get("tracking_id")
            tid_key = "" if tid is None else str(tid).strip()
            if tid is None or tid_key in ("", "-1"):
                continue
            cat = obj.get("category") or ""
            sub_raw = obj.get("sub_class") or ""
            sub_lower = str(sub_raw or "").strip().lower()
            sub_norm = normalize_sub_class(sub_raw, aliases)
            obj_cls = resolve_class(cat, sub_lower)
            cams = visible_cameras_str(obj)
            # Deduplicate same tid within one frame if present
            if tid_key not in per_frame_tids:
                rec = {
                    "frame": set_num,
                    "category": cat,
                    "class": obj_cls,
                    "sub": sub_norm,
                    "sub_lower": sub_lower,
                    "camera": cams,
                    "roi": _cuboid_roi_metrics(obj),
                }
                per_frame_tids[tid_key] = rec
                tracks.setdefault(tid_key, []).append(rec)

    for tid_key, records in tracks.items():
        records.sort(key=lambda r: r["frame"])
        cc = _check_class_changes(tid_key, records)
        if cc is not None:
            cc.update(package_id=package_id, package=package, sequence=seq_name)
            rows.append(cc)

        im = _check_id_missing(tid_key, records, broken_frames=broken_frames)
        if im is not None:
            im.update(package_id=package_id, package=package, sequence=seq_name)
            rows.append(im)

    rows.extend(_check_abnormal_id_drops(frames, seq_name, package_id, package, aliases))

    rows.sort(key=lambda r: error_row_sort_key(r, include_error_type=True))
    return rows


ADDITION_ROI_EXIT_BUFFER_M = 3.5


def _sort_tid_strings(tids):
    real = [t for t in tids if t and not str(t).startswith("__untracked_")]
    return sorted(real, key=lambda x: (0, int(x)) if str(x).isdigit() else (1, str(x)))


def _dominant_class_meta(obj_Entries):
    if not obj_Entries:
        return "Unspecified", "", "Unspecified"
    classes = [o["class"] for o in obj_Entries if o.get("class")]
    if not classes:
        return "Unspecified", "", "Unspecified"
    counts = {}
    for c in classes:
        counts[c] = counts.get(c, 0) + 1
    dom_cls = max(counts.items(), key=lambda item: item[1])[0]
    subs = {o["sub_lower"] for o in obj_Entries if o.get("class") == dom_cls and o.get("sub_lower")}
    if len(counts) == 1 and len(subs) == 1:
        only_sub = next(iter(subs))
        return dom_cls, only_sub, f"{dom_cls} {only_sub}"
    return dom_cls, "", dom_cls


def _is_abnormal_id_drop(n_high: int, n_low: int, core_missing_count: int, n_core_high: int) -> bool:
    raw_drop = n_high - n_low
    eff_drop = min(raw_drop, core_missing_count)
    if raw_drop <= 0 or n_core_high < 4 or eff_drop < 4:
        return False
    drop_ratio = eff_drop / float(n_core_high)
    return drop_ratio >= 0.40 or (eff_drop >= 8 and drop_ratio >= 0.30)


def _partition_anchor_objects(anchor_entry, neighbor_objs, exit_buf):
    """Split an anchor frame's objects into core interior vs near-ROI/straddling objects."""
    core_objs = {}
    roi_edge_objs = {}
    for k, o in anchor_entry["objs"].items():
        roi = o.get("roi")
        if roi is not None:
            neighbor_roi = neighbor_objs[k].get("roi") if (neighbor_objs and k in neighbor_objs) else None
            eff_dist = _project_step_clearance(roi, neighbor_roi)
            if roi["crosses_roi"] or eff_dist <= exit_buf:
                roi_edge_objs[k] = o
                continue
        core_objs[k] = o
    return core_objs, roi_edge_objs



def _check_abnormal_id_drops(frames, seq_name, package_id, package, aliases):
    """Detect frames with abnormal sudden tracking ID drops while excluding near-ROI exits.

    Partitions disappeared objects into:
      - Near-ROI / ROI-straddling objects (within ADDITION_ROI_EXIT_BUFFER_M or motion-projected
        across an ROI wall), which can legitimately leave the 20m boundary between frames.
      - Core interior ROI objects, which cannot physically vanish en masse in a single step.
    """
    rows = []
    valid_frames = []
    for set_num, data in frames:
        if isinstance(data, dict) and data.get("_missing_frame"):
            continue
        objs_by_key = {}
        untracked_idx = 0
        for obj in extract_object_list(data) or []:
            tid_raw = obj.get("tracking_id")
            tid_str = "" if tid_raw is None else str(tid_raw).strip()
            if not tid_str or tid_str == "-1":
                untracked_idx += 1
                key = f"__untracked_{set_num}_{untracked_idx}"
            else:
                key = tid_str
            if key in objs_by_key:
                continue
            cat = obj.get("category") or ""
            sub_raw = str(obj.get("sub_class") or "").strip()
            sub_lower = sub_raw.lower()
            sub_norm = normalize_sub_class(sub_raw, aliases)
            obj_cls = resolve_class(cat, sub_lower)
            objs_by_key[key] = {
                "key": key,
                "tid": "" if key.startswith("__untracked_") else key,
                "category": cat,
                "class": obj_cls,
                "sub_lower": sub_lower,
                "sub_norm": sub_norm,
                "camera": visible_cameras_str(obj),
                "roi": _cuboid_roi_metrics(obj),
            }
        valid_frames.append({
            "frame": int(set_num),
            "objs": objs_by_key,
        })

    if len(valid_frames) < 2:
        return rows

    flagged_frames = set()

    # Pass 1: Forward sudden drop & sustained low-ID plateau (healthy anchor_frame -> cur_frame)
    # Locking the last healthy frame as anchor ensures that when frame 15 -> 16 drops sharply
    # and frames 17..20 stay similarly low, ALL dropped frames (16..20) are flagged until
    # the track count recovers (while gradual near-ROI exits keep advancing the anchor).
    anchor_idx = 0
    active_anchor = None

    for i in range(1, len(valid_frames)):
        anchor_entry = valid_frames[anchor_idx]
        cur_entry = valid_frames[i]
        anchor_f = anchor_entry["frame"]
        cur_f = cur_entry["frame"]

        if active_anchor is None:
            frame_step = max(1, cur_f - anchor_f)
            exit_buf = min(8.0, ADDITION_ROI_EXIT_BUFFER_M * frame_step)
            anchor_prev_objs = (
                valid_frames[anchor_idx - 1]["objs"]
                if anchor_idx >= 1 and valid_frames[anchor_idx]["frame"] == valid_frames[anchor_idx - 1]["frame"] + 1
                else None
            )
            core_anchor, roi_edge_anchor = _partition_anchor_objects(anchor_entry, anchor_prev_objs, exit_buf)
        else:
            core_anchor, roi_edge_anchor = active_anchor

        vanished_core = [o for k, o in core_anchor.items() if k not in cur_entry["objs"]]
        vanished_roi = [o for k, o in roi_edge_anchor.items() if k not in cur_entry["objs"]]

        n_anchor = len(anchor_entry["objs"])
        n_cur = len(cur_entry["objs"])
        n_core = len(core_anchor)

        if not _is_abnormal_id_drop(n_anchor, n_cur, len(vanished_core), n_core):
            anchor_idx = i
            active_anchor = None
            continue

        if active_anchor is None:
            active_anchor = (core_anchor, roi_edge_anchor)

        flagged_frames.add(cur_f)
        sorted_tids = _sort_tid_strings([o["tid"] for o in vanished_core])
        roi_note = f", {len(vanished_roi)} near-ROI" if vanished_roi else ""
        dom_cls, dom_sub, dom_cls_sub = _dominant_class_meta(vanished_core)
        cams = _merge_cameras(o["camera"] for o in vanished_core)

        if i > anchor_idx + 1:
            msg = f"Fr{anchor_f}→Fr{cur_f}: {n_anchor}→{n_cur} IDs (-{len(vanished_core)} missing, sustained{roi_note})"
        else:
            msg = f"Fr{anchor_f}→Fr{cur_f}: {n_anchor}→{n_cur} IDs (-{len(vanished_core)} missing{roi_note})"
        rows.append({
            "package_id": package_id,
            "package": package,
            "sequence": seq_name,
            "frame": cur_f,
            "tracking_id": ",".join(sorted_tids),
            "class": dom_cls,
            "sub_class": dom_sub,
            "class_subclass": dom_cls_sub,
            "error_type": "id_drop",
            "message": msg,
            "camera": cams,
        })

    # Pass 2: Backward incomplete leading/preceding run (cur_frame vs healthy anchor_frame after it)
    # Catches consecutive low-ID leading frames (e.g. frames 1..5 all low before frame 6 jumps up).
    back_anchor_idx = None
    back_active_anchor = None

    for i in range(len(valid_frames) - 1, -1, -1):
        cur_entry = valid_frames[i]
        cur_f = cur_entry["frame"]
        if cur_f in flagged_frames:
            # Never anchor onto a dropped frame, and don't compare across a Pass-1 drop valley
            if back_active_anchor is None:
                back_anchor_idx = None
            continue
        if back_anchor_idx is None:
            back_anchor_idx = i
            back_active_anchor = None
            continue

        anchor_entry = valid_frames[back_anchor_idx]
        anchor_f = anchor_entry["frame"]

        if back_active_anchor is None:
            frame_step = max(1, anchor_f - cur_f)
            exit_buf = min(8.0, ADDITION_ROI_EXIT_BUFFER_M * frame_step)
            anchor_next_objs = (
                valid_frames[back_anchor_idx + 1]["objs"]
                if back_anchor_idx + 1 < len(valid_frames)
                and valid_frames[back_anchor_idx + 1]["frame"] == valid_frames[back_anchor_idx]["frame"] + 1
                else None
            )
            core_anchor, roi_edge_anchor = _partition_anchor_objects(anchor_entry, anchor_next_objs, exit_buf)
        else:
            core_anchor, roi_edge_anchor = back_active_anchor

        missing_core = [o for k, o in core_anchor.items() if k not in cur_entry["objs"]]
        missing_roi = [o for k, o in roi_edge_anchor.items() if k not in cur_entry["objs"]]

        n_anchor = len(anchor_entry["objs"])
        n_cur = len(cur_entry["objs"])
        n_core_anchor = len(core_anchor)

        if not _is_abnormal_id_drop(n_anchor, n_cur, len(missing_core), n_core_anchor):
            back_anchor_idx = i
            back_active_anchor = None
            continue

        if back_active_anchor is None:
            back_active_anchor = (core_anchor, roi_edge_anchor)

        flagged_frames.add(cur_f)
        sorted_tids = _sort_tid_strings([o["tid"] for o in missing_core])
        roi_note = f", {len(missing_roi)} near-ROI" if missing_roi else ""
        dom_cls, dom_sub, dom_cls_sub = _dominant_class_meta(missing_core)
        cams = _merge_cameras(o["camera"] for o in missing_core)

        sustained_note = ", sustained" if i < back_anchor_idx - 1 else ""
        msg = f"vs Fr{anchor_f}: {n_cur}/{n_anchor} IDs (-{len(missing_core)} missing{sustained_note}{roi_note})"
        rows.append({
            "package_id": package_id,
            "package": package,
            "sequence": seq_name,
            "frame": cur_f,
            "tracking_id": ",".join(sorted_tids),
            "class": dom_cls,
            "sub_class": dom_sub,
            "class_subclass": dom_cls_sub,
            "error_type": "id_drop",
            "message": msg,
            "camera": cams,
        })

    return rows
