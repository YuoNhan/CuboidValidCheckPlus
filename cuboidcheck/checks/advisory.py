"""Advisory checks (non-error warnings for QC manual review).

Currently flags Vehicle subclass/size ambiguities — e.g., per project QC guidelines
heights <= 1.55m are typically SEDAN whereas > 1.55m are SUV, though real vehicles
vary — so reviewers can double-check subclass labels or box heights without inflating
actual validation error counts.
"""

import statistics

from .common import (
    error_row_sort_key,
    extract_object_list,
    format_class_subclass,
    format_compact_float,
    format_compact_frames,
    merge_cameras,
    resolve_class,
    safe_float,
    visible_cameras_str,
)
from .ratio import normalize_sub_class

SEDAN_SUV_HEIGHT_SPLIT_M = 1.55
VAN_MIN_HEIGHT_M = 1.60
COMPACT_MAX_LENGTH_M = 4.05
BUS_MIN_HEIGHT_M = 2.20

_ADVISORY_RULES = {
    "SEDAN": {
        "axis": "height",
        "op": ">",
        "thresh": SEDAN_SUV_HEIGHT_SPLIT_M,
        "error_type": "sedan_height_warn",
        "axis_lbl": "H",
        "hint": "verify SEDAN vs SUV or box height",
    },
    "SUV": {
        "axis": "height",
        "op": "<=",
        "thresh": SEDAN_SUV_HEIGHT_SPLIT_M,
        "error_type": "suv_height_warn",
        "axis_lbl": "H",
        "hint": "verify SUV vs SEDAN or box height",
    },
    "VAN": {
        "axis": "height",
        "op": "<=",
        "thresh": VAN_MIN_HEIGHT_M,
        "error_type": "van_height_warn",
        "axis_lbl": "H",
        "hint": "verify VAN vs SUV/SEDAN or box height",
    },
    "COMPACT": {
        "axis": "length",
        "op": ">=",
        "thresh": COMPACT_MAX_LENGTH_M,
        "error_type": "compact_size_warn",
        "axis_lbl": "L",
        "hint": "verify COMPACT vs SEDAN/SUV or box length",
    },
    "BUS": {
        "axis": "height",
        "op": "<",
        "thresh": BUS_MIN_HEIGHT_M,
        "error_type": "bus_height_warn",
        "axis_lbl": "H",
        "hint": "verify BUS vs VAN/TRUCK",
    },
}


def _matches_threshold(val: float, op: str, thresh: float) -> bool:
    if op == ">":
        return val > thresh + 1e-9
    if op == "<=":
        return val <= thresh + 1e-9
    if op == ">=":
        return val >= thresh - 1e-9
    if op == "<":
        return val < thresh - 1e-9
    return False


def _fmt_range(vals) -> str:
    lo = min(vals)
    hi = max(vals)
    if abs(hi - lo) <= 0.01:
        return format_compact_float(statistics.median(vals), 2)
    return f"{format_compact_float(lo, 2)}~{format_compact_float(hi, 2)}"


def check_vehicle_size_advisory(numbered_frames, seq_name, package_id, package, aliases):
    """Return grouped advisory warning rows for Vehicle height/length classification review."""
    grouped = {}
    ungrouped = []
    anon_seq = 0

    for set_num, gt_data in numbered_frames:
        if isinstance(gt_data, dict) and gt_data.get("_missing_frame"):
            continue
        f_num = int(set_num)
        seen_in_frame = set()

        for obj in extract_object_list(gt_data) or []:
            cat = obj.get("category") or ""
            sub_raw = str(obj.get("sub_class") or "").strip()
            sub_lower = sub_raw.lower()
            if resolve_class(cat, sub_lower) != "Vehicle":
                continue

            sub_norm = normalize_sub_class(sub_raw, aliases)
            rule = _ADVISORY_RULES.get(sub_norm)
            if rule is None:
                continue

            length = safe_float(obj.get("length"))
            width = safe_float(obj.get("width"))
            height = safe_float(obj.get("height"))
            if None in (length, width, height):
                continue

            dim_val = {"length": length, "width": width, "height": height}[rule["axis"]]
            if not _matches_threshold(dim_val, rule["op"], rule["thresh"]):
                continue

            tid_raw = obj.get("tracking_id")
            tid = "" if tid_raw is None else str(tid_raw).strip()
            has_valid_tid = bool(tid and tid != "-1")
            if has_valid_tid:
                frame_dedup = (tid, sub_norm, rule["error_type"])
                if frame_dedup in seen_in_frame:
                    continue
                seen_in_frame.add(frame_dedup)
                key = (tid, sub_norm, rule["error_type"])
                bucket = grouped.get(key)
            else:
                anon_seq += 1
                key = ("__anon__", anon_seq)
                bucket = None

            if bucket is None:
                bucket = {
                    "tid": tid,
                    "class": "Vehicle",
                    "sub_lower": sub_lower,
                    "class_subclass": format_class_subclass(cat, sub_lower),
                    "sub_norm": sub_norm,
                    "rule": rule,
                    "frames": [],
                    "vals": [],
                    "lengths": [],
                    "widths": [],
                    "heights": [],
                    "cameras": [],
                }
                if has_valid_tid:
                    grouped[key] = bucket
                else:
                    ungrouped.append(bucket)

            bucket["frames"].append(f_num)
            bucket["vals"].append(dim_val)
            bucket["lengths"].append(length)
            bucket["widths"].append(width)
            bucket["heights"].append(height)
            cam_s = visible_cameras_str(obj)
            if cam_s:
                bucket["cameras"].append(cam_s)

    rows = []
    for rec in list(grouped.values()) + ungrouped:
        frames_sorted = sorted(set(rec["frames"]))
        rule = rec["rule"]
        val_str = _fmt_range(rec["vals"])
        thresh_str = format_compact_float(rule["thresh"], 2)
        l_med = format_compact_float(statistics.median(rec["lengths"]), 2)
        w_med = format_compact_float(statistics.median(rec["widths"]), 2)
        h_med = format_compact_float(statistics.median(rec["heights"]), 2)
        fr_str = format_compact_frames(frames_sorted)
        op_sym = "\u2264" if rule["op"] == "<=" else ("\u2265" if rule["op"] == ">=" else rule["op"])

        rows.append({
            "package_id": package_id,
            "package": package,
            "sequence": seq_name,
            "frame": frames_sorted[0],
            "all_frames": frames_sorted,
            "tracking_id": rec["tid"],
            "class": rec["class"],
            "sub_class": rec["sub_lower"],
            "class_subclass": rec["class_subclass"],
            "error_type": rule["error_type"],
            "message": (
                f"[{rec['sub_norm']}] {rule['axis_lbl']} {val_str}m {op_sym} {thresh_str}m "
                f"(L:{l_med} W:{w_med} H:{h_med}) · Fr{fr_str} — {rule['hint']}"
            ),
            "camera": merge_cameras(rec["cameras"]),
        })

    rows.sort(key=lambda r: error_row_sort_key(r, include_error_type=True))
    return rows
