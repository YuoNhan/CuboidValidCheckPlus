"""Dimension (width/height/length) range validation and per-ID cross-frame size sync check.

Range definitions live in config/dimension_ranges.yaml.
"""

import yaml

from .common import (
    CAM_ORDER,
    extract_object_list,
    format_compact_float,
    is_visible,
    resolve_class,
    safe_float,
    visible_cameras_str,
)

SIZE_SYNC_TOL = 0.01  # meters (1cm); differences <= 0.01m are treated as synced
SIZE_SYNC_TARGET_CLASSES = {"Vehicle", "Cycle", "Mobility", "Cart", "Parking Obstacle"}
SIZE_SYNC_EXCLUDED_SUBS = {
    "open_bar",
    "close_bar",
    "moving_bar",
    "parking_gate",
    "barrier_gate",
}
SIZE_SYNC_EXCLUDED_NORM = {s.upper() for s in SIZE_SYNC_EXCLUDED_SUBS}


def load_ranges(path):
    """Load dimension ranges and class aliases from YAML."""
    with open(path, "r", encoding="utf-8") as f:
        config = yaml.safe_load(f) or {}
    return config.get("ranges") or {}, config.get("aliases") or {}


def normalize_sub_class(raw, aliases):
    sub_class = str(raw or "").strip().upper()
    return aliases.get(sub_class, sub_class)


def calc_out_of_range_percent(value: float, mn: float, mx: float) -> str:
    if value < mn:
        base = mn if mn != 0 else 1.0
        pct = -((mn - value) / base * 100.0)
        return f"{pct:.2f}"
    if value > mx:
        base = mx if mx != 0 else 1.0
        pct = (value - mx) / base * 100.0
        return f"{pct:.2f}"
    return "0.00"


def check_frame(gt_data, seq_name, set_num, ranges, aliases):
    """Check one frame and return (out_of_range_rows, unknown_subclasses)."""
    rows = []
    unknown = set()

    if isinstance(gt_data, dict) and gt_data.get("_missing_frame"):
        return rows, unknown

    obj_list = extract_object_list(gt_data)
    if not obj_list:
        return rows, unknown

    for obj in obj_list:
        sub_class = normalize_sub_class(obj.get("sub_class"), aliases)
        if sub_class not in ranges:
            if sub_class:
                unknown.add(sub_class)
            continue

        if not is_visible(obj):
            continue

        tracking_id = obj.get("tracking_id", "")

        for dim, (mn, mx) in ranges[sub_class].items():
            v = safe_float(obj.get(dim))
            if v is None:
                continue
            if not (mn <= v <= mx):
                rows.append({
                    "sequence": seq_name,
                    "set_num": set_num,
                    "tracking_id": tracking_id,
                    "sub_class": sub_class,
                    "out_of_range_dim": dim,
                    "value": v,
                    "out_of_range_percent": calc_out_of_range_percent(v, mn, mx),
                })

    return rows, unknown


def _fmt_dim_num(val: float) -> str:
    return format_compact_float(val, 2)


def _fmt_dims_triplet(dims) -> str:
    return f"{_fmt_dim_num(dims[0])}×{_fmt_dim_num(dims[1])}×{_fmt_dim_num(dims[2])}m"


def _format_compact_frames(frames) -> str:
    nums = sorted({int(f) for f in (frames or ())})
    if not nums:
        return ""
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


def check_sequence_size_sync(numbered_frames, seq_name, delivery, aliases):
    """Flag tracking_ids whose (length, width, height) vary by > 0.01m across frames.

    Excludes Person and gate bar subclasses (open_bar / close_bar / moving_bar).
    Emits one summary row per offending tracking_id in `Ratio / Class Check Errors`.
    """
    tracks = {}
    for set_num, gt_data in numbered_frames:
        if isinstance(gt_data, dict) and gt_data.get("_missing_frame"):
            continue
        seen_tids = set()
        for obj in extract_object_list(gt_data) or []:
            tid_raw = obj.get("tracking_id")
            if tid_raw is None:
                continue
            tid = str(tid_raw).strip()
            if not tid or tid == "-1" or tid in seen_tids:
                continue

            cat = obj.get("category") or ""
            sub_raw = str(obj.get("sub_class") or "").strip()
            sub_lower = sub_raw.lower()
            sub_norm = normalize_sub_class(sub_raw, aliases)
            obj_cls = resolve_class(cat, sub_lower)

            if obj_cls not in SIZE_SYNC_TARGET_CLASSES:
                continue
            if sub_lower in SIZE_SYNC_EXCLUDED_SUBS or sub_norm in SIZE_SYNC_EXCLUDED_NORM:
                continue

            length = safe_float(obj.get("length"))
            width = safe_float(obj.get("width"))
            height = safe_float(obj.get("height"))
            if None in (length, width, height):
                continue

            seen_tids.add(tid)
            tracks.setdefault(tid, []).append({
                "frame": int(set_num),
                "dims": (length, width, height),
                "category": cat,
                "class": obj_cls,
                "sub_lower": sub_lower,
                "sub_norm": sub_norm or obj_cls.upper(),
                "camera": visible_cameras_str(obj),
            })

    out = []
    for tid, recs in tracks.items():
        if len(recs) < 2:
            continue
        recs.sort(key=lambda r: r["frame"])
        ls = [r["dims"][0] for r in recs]
        ws = [r["dims"][1] for r in recs]
        hs = [r["dims"][2] for r in recs]

        tol = SIZE_SYNC_TOL + 1e-9
        diff_axes = []
        if max(ls) - min(ls) > tol:
            diff_axes.append("length")
        if max(ws) - min(ws) > tol:
            diff_axes.append("width")
        if max(hs) - min(hs) > tol:
            diff_axes.append("height")
        if not diff_axes:
            continue

        # Cluster frames into distinct size buckets within SIZE_SYNC_TOL on every axis
        buckets = []
        for rec in recs:
            d = rec["dims"]
            placed = False
            for b in buckets:
                if all(
                    abs(d[0] - md[0]) <= tol
                    and abs(d[1] - md[1]) <= tol
                    and abs(d[2] - md[2]) <= tol
                    for md in b["dims_list"]
                ):
                    b["dims_list"].append(d)
                    b["frames"].append(rec["frame"])
                    placed = True
                    break
            if not placed:
                buckets.append({
                    "rep": d,
                    "dims_list": [d],
                    "frames": [rec["frame"]],
                })

        if len(buckets) < 2:
            continue

        # Pick the most-used size bucket; on exact ties (e.g. 10 vs 10 frames), pick the earliest starting frames
        majority_idx = min(
            range(len(buckets)),
            key=lambda i: (-len(buckets[i]["frames"]), buckets[i]["frames"][0]),
        )
        outlier_buckets = [b for i, b in enumerate(buckets) if i != majority_idx]
        report_frame = min(b["frames"][0] for b in outlier_buckets) if outlier_buckets else buckets[1]["frames"][0]
        outlier_frames_list = sorted(
            f for b in (outlier_buckets if outlier_buckets else [buckets[1]]) for f in b["frames"]
        )
        outlier_frames_str = _format_compact_frames(outlier_frames_list)

        sub_label = recs[0]["sub_norm"]
        size_groups = []
        for b in buckets:
            dims_lbl = _fmt_dims_triplet(b["rep"])
            size_groups.append({
                "dims": dims_lbl,
                "frames": list(b["frames"]),
            })

        maj = buckets[majority_idx]
        maj_dims = _fmt_dims_triplet(maj["rep"])
        maj_frames = _format_compact_frames(maj["frames"])
        size_diff_body = f"size diff most used: {maj_dims} (Fr{maj_frames})"
        axes_str = ", ".join(diff_axes)
        msg = f"[{sub_label}] {size_diff_body}"

        cam_set = set()
        for r in recs:
            for c in str(r["camera"] or "").split(","):
                if c:
                    cam_set.add(c)
        ordered_cams = [c for c in CAM_ORDER if c in cam_set] + sorted(c for c in cam_set if c not in CAM_ORDER)

        out.append({
            "delivery": delivery,
            "sequence": seq_name,
            "set_num": report_frame,
            "tracking_id": tid,
            "category": recs[0]["category"],
            "class": recs[0]["class"],
            "sub_class": recs[0]["sub_lower"],
            "error_type": "size_sync",
            "out_of_range_dim": f"size_sync:{axes_str}",
            "message": msg,
            "size_diff_msg": size_diff_body,
            "camera": ",".join(ordered_cams),
            "size_groups": size_groups,
            "all_frames": [r["frame"] for r in recs],
            "outlier_frames": outlier_frames_str,
        })

    return out
