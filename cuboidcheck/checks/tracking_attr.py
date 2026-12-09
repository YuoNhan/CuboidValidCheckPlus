"""ROI boundary, tracking continuity/class consistency, and Parking Obstacle heading checks.

Derived directly from ToolOrg (`index-web-tool.js`):
- PJT64_Cuboid boundary ROI (`Hoe`): front=+22m, rear=-23m, left=+22m, right=-22m
- Parking Obstacle base shape heading rules (`X7`, `B_`, `GP`, `Ik`/`Dk`/`Lk`/`Pk` for Alt+1/Alt+2/Alt+3)
"""

import math
import statistics

from .common import (
    CAM_ORDER,
    error_row_sort_key,
    extract_object_list,
    find_calibration_entries as _find_calibration_entries,
    format_class_subclass,
    qrot as _qrot,
    resolve_class,
    resolve_live_files_map,
    safe_float,
    visible_cameras_str,
)
from .ratio import normalize_sub_class

# Exact PJT64_Cuboid boundary ROI in LiDAR / Vehicle top-view frame (meters)
ROI_X_MIN = -23.0  # rear
ROI_X_MAX = 22.0   # front
ROI_Y_MIN = -22.0  # right
ROI_Y_MAX = 22.0   # left
ROI_EPS = 1e-6
ROI_STRADDLE_TOL_M = 0.05
ROI_DEFAULT_EDGE_MARGIN_M = 2.0
ROI_DIAG_HINT_MARGIN_M = 5.0

ROI_CORNERS = (
    (ROI_X_MIN, ROI_Y_MIN),
    (ROI_X_MIN, ROI_Y_MAX),
    (ROI_X_MAX, ROI_Y_MIN),
    (ROI_X_MAX, ROI_Y_MAX),
)

# Gate bar state transitions within Parking Obstacle are expected
BAR_SUBCLASSES = {"OPEN_BAR", "CLOSE_BAR", "MOVING_BAR"}

# ToolOrg X7 shape mapping for Parking Obstacle subclasses
# circle -> Alt+1 (0 deg to ego); square -> Alt+2 (-45..45 deg to ego +X);
# rectangle -> Alt+3 (long side on width/front except bollard_square) & Alt+2 (-90..90 deg)
CIRCLE_HEADING_SUBS = {"bollard", "bollard_circle", "pillar_circle"}
SQUARE_HEADING_SUBS = {"cone"}
RECTANGLE_HEADING_SUBS = {
    "bollard_square",
    "no_park_sign_square",
    "no_parking_sign_square",
    "stopper",
    "stopper_long",
    "speedbump",
    "speed_bump",
    "parking_gate_body",
    "close_bar",
    "moving_bar",
    "open_bar",
}
# Additional standard (not yet in ToolOrg X7): rectangular pillars must have
# their arrow perpendicular to the longest side (width >= length) and facing ego +X.
# `pillar_circle` stays in CIRCLE_HEADING_SUBS (Alt+1, 0 deg to ego).
PILLAR_HEADING_SUBS = {
    "pillar",
    "pillar_unknown",
    "unknown_pillar",
}
# Parking Obstacle subclasses containing "square" reuse the same Hybrid Smart Alt+2 / Alt+3
# rule (`|L - W| <= 0.05m` & `max/min <= 1.20` -> 4-way Alt+2 without L/W stretch)
# while staying in Tracking / Attribute Check Errors (`heading_rule`).
HYBRID_SQUARE_TRACKING_SUBS = {
    "bollard_square",
    "no_park_sign_square",
    "no_parking_sign_square",
}
TRACKING_HEADING_SUBS = CIRCLE_HEADING_SUBS | SQUARE_HEADING_SUBS | RECTANGLE_HEADING_SUBS
HYBRID_HEADING_SUBS = PILLAR_HEADING_SUBS | HYBRID_SQUARE_TRACKING_SUBS
ALL_HEADING_SUBS = TRACKING_HEADING_SUBS | PILLAR_HEADING_SUBS

CIRCLE_YAW_TOL_DEG = 1.0
SQUARE_YAW_TOL_DEG = 45.5
RECT_YAW_TOL_DEG = 90.5
DIM_EQUAL_TOL_M = 0.02
RECT_AXIS_TOL_M = 0.01

# Rectangular vs Near-Square Pillar classification (for `pillar`, `pillar_unknown`, `unknown_pillar` only).
# Human eye-fitting on square pillars often produces small (~0.05m) L/W difference; treating those as
# strict rectangles forces Alt+3 (2-way) to flip Y <-> -Y instead of snapping to ego +X (4-way Alt+2).
PILLAR_SQUARE_DIFF_M = 0.05
PILLAR_SQUARE_RATIO = 1.20
HEADING_SIZE_SYNC_TOL_M = 0.01

# Vehicle sudden ~180° yaw flip detection (for Heading Rule Check Errors)
VEHICLE_FLIP_TOL_DEG = 25.0
VEHICLE_FLIP_MAX_FRAME_GAP = 2
VEHICLE_EGO_ROT_INLIER_TOL_DEG = 20.0


def _is_pillar_near_square(length: float, width: float) -> bool:
    """Return True when a pillar's footprint is close enough to square to use 4-way Alt+2 alignment."""
    short_side = min(length, width)
    long_side = max(length, width)
    if short_side <= 1e-6:
        return False
    return (
        (long_side - short_side) <= PILLAR_SQUARE_DIFF_M + 1e-9
        and (long_side / short_side) <= PILLAR_SQUARE_RATIO + 1e-9
    )


def _wrap_deg(deg: float) -> float:
    return (deg + 180.0) % 360.0 - 180.0


def _merge_cameras(cam_strs) -> str:
    seen = set()
    for s in cam_strs:
        for c in str(s or "").split(","):
            if c:
                seen.add(c)
    ordered = [c for c in CAM_ORDER if c in seen] + sorted(c for c in seen if c not in CAM_ORDER)
    return ",".join(ordered)


def _euler_z_index(order: str) -> int:
    """Return index (0..2) of the Z axis inside an Euler order string like EXYZ / EZYX."""
    s = str(order or "EXYZ").upper()
    axes = s[1:] if len(s) >= 4 else s
    idx = axes.find("Z")
    return idx if 0 <= idx < 3 else -1


def _extract_yaw_rad(obj) -> float:
    """Return object yaw (radians) in top-view XY plane."""
    target = obj.get("pose_in_lidar_target") or {}
    t_ori = target.get("orientation")
    z_idx = _euler_z_index(target.get("order") or "EXYZ")
    if isinstance(t_ori, (list, tuple)) and z_idx >= 0 and len(t_ori) > z_idx:
        z = safe_float(t_ori[z_idx])
        if z is not None:
            return z

    lidar_ori = (obj.get("pose_in_lidar") or {}).get("orientation")
    if isinstance(lidar_ori, (list, tuple)) and len(lidar_ori) >= 4:
        qx, qy, qz, qw = [safe_float(v) for v in lidar_ori[:4]]
        if None not in (qx, qy, qz, qw):
            return math.atan2(2.0 * (qw * qz + qx * qy), 1.0 - 2.0 * (qy * qy + qz * qz))

    return 0.0


def _extract_lidar_footprint(obj):
    """Extract true 3D LiDAR cuboid center, bottom 2D corners, and all-corner XY bounds.

    Matches ToolOrg (`nk`/`ik` in `index-web-tool.js`): uses `pose_in_lidar` location +
    quaternion directly (never `pose_in_lidar_target`, which includes base/target rotations).
    """
    pose_lidar = obj.get("pose_in_lidar") or {}
    loc = pose_lidar.get("location")
    used_lidar = True
    if not (isinstance(loc, (list, tuple)) and len(loc) >= 2):
        loc = (obj.get("pose_in_vehicle") or {}).get("location")
        used_lidar = False
    if not (isinstance(loc, (list, tuple)) and len(loc) >= 2):
        return None

    cx, cy = safe_float(loc[0]), safe_float(loc[1])
    if cx is None or cy is None:
        return None
    cz = safe_float(loc[2]) if len(loc) >= 3 and safe_float(loc[2]) is not None else 0.0

    length = max(0.0, safe_float(obj.get("length")) or 0.0)
    width = max(0.0, safe_float(obj.get("width")) or 0.0)
    height = max(0.0, safe_float(obj.get("height")) or 0.0)
    half_l = length / 2.0
    half_w = width / 2.0

    ori_key = "pose_in_lidar" if used_lidar else "pose_in_vehicle"
    raw_ori = (obj.get(ori_key) or {}).get("orientation")
    quat = None
    if isinstance(raw_ori, (list, tuple)) and len(raw_ori) >= 4:
        qx, qy, qz, qw = [safe_float(v) for v in raw_ori[:4]]
        if None not in (qx, qy, qz, qw):
            n = math.hypot(qx, qy, qz, qw)
            if n > 1e-12:
                quat = [qx / n, qy / n, qz / n, qw / n]

    if quat is not None:
        bottom_corners = []
        all_xs = []
        all_ys = []
        for dx in (-half_l, half_l):
            for dy in (-half_w, half_w):
                p0 = _qrot(quat, [dx, dy, 0.0])
                bx, by = cx + p0[0], cy + p0[1]
                bottom_corners.append((bx, by))
                all_xs.append(bx)
                all_ys.append(by)
                if height > 0.0:
                    p1 = _qrot(quat, [dx, dy, height])
                    all_xs.append(cx + p1[0])
                    all_ys.append(cy + p1[1])
        ax_x = _qrot(quat, [1.0, 0.0, 0.0])
        yaw = math.atan2(ax_x[1], ax_x[0])
    else:
        yaw = 0.0
        c = 1.0
        s = 0.0
        bottom_corners = [
            (cx + dx * c - dy * s, cy + dx * s + dy * c)
            for dx in (-half_l, half_l)
            for dy in (-half_w, half_w)
        ]
        all_xs = [p[0] for p in bottom_corners]
        all_ys = [p[1] for p in bottom_corners]

    # Separating Axis Theorem (2D) between oriented cuboid footprint & axis-aligned ROI
    outside = False
    if max(all_xs) < ROI_X_MIN - ROI_EPS or min(all_xs) > ROI_X_MAX + ROI_EPS:
        outside = True
    elif max(all_ys) < ROI_Y_MIN - ROI_EPS or min(all_ys) > ROI_Y_MAX + ROI_EPS:
        outside = True
    else:
        c = math.cos(yaw)
        s = math.sin(yaw)
        rel = [(rx - cx, ry - cy) for rx, ry in ROI_CORNERS]
        proj_l = [dx * c + dy * s for dx, dy in rel]
        proj_w = [-dx * s + dy * c for dx, dy in rel]
        # Extent of 3D cuboid projected onto horizontal local axes (handles tilted boxes)
        box_rel = [(px - cx, py - cy) for px, py in zip(all_xs, all_ys)]
        ext_l = max((abs(dx * c + dy * s) for dx, dy in box_rel), default=half_l)
        ext_w = max((abs(-dx * s + dy * c) for dx, dy in box_rel), default=half_w)
        if max(proj_l) < -ext_l - ROI_EPS or min(proj_l) > ext_l + ROI_EPS:
            outside = True
        elif max(proj_w) < -ext_w - ROI_EPS or min(proj_w) > ext_w + ROI_EPS:
            outside = True

    return {
        "cx": cx,
        "cy": cy,
        "cz": cz,
        "xs": all_xs,
        "ys": all_ys,
        "outside": outside,
    }


def _cuboid_roi_metrics(obj):
    """Compute oriented LiDAR cuboid clearance to each ROI wall and straddle/outside status."""
    fp = _extract_lidar_footprint(obj)
    if fp is None:
        return None
    xs = fp["xs"]
    ys = fp["ys"]
    outside = fp["outside"]

    walls = {
        "rear": min(xs) - ROI_X_MIN,
        "front": ROI_X_MAX - max(xs),
        "right": min(ys) - ROI_Y_MIN,
        "left": ROI_Y_MAX - max(ys),
    }
    nearest_edge, raw_clearance = min(walls.items(), key=lambda item: item[1])
    straddles_roi = (not outside) and (raw_clearance <= ROI_STRADDLE_TOL_M)
    edge_dist = 0.0 if (outside or straddles_roi) else max(0.0, raw_clearance)
    return {
        "walls": walls,
        "edge": nearest_edge,
        "raw_clearance": raw_clearance,
        "edge_dist": edge_dist,
        "straddles_roi": straddles_roi,
        "outside_roi": outside,
        "crosses_roi": bool(outside or straddles_roi),
        "ego_dist": math.hypot(fp["cx"], fp["cy"]),
    }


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


def check_outside_roi(frames, seq_name, package_id, package, aliases):
    """Flag objects whose 2D LiDAR cuboid lies completely outside the PJT64_Cuboid ROI."""
    rows = []
    for set_num, data in frames:
        if isinstance(data, dict) and data.get("_missing_frame"):
            continue
        for obj in extract_object_list(data) or []:
            fp = _extract_lidar_footprint(obj)
            if fp is None or not fp["outside"]:
                continue

            tid_raw = obj.get("tracking_id")
            tid = "" if tid_raw is None else str(tid_raw)
            cat = obj.get("category") or ""
            sub_raw = obj.get("sub_class") or ""
            sub_norm = normalize_sub_class(sub_raw, aliases) or resolve_class(cat, sub_raw).upper()
            sub_lower = str(sub_raw or "").strip().lower()
            obj_cls = resolve_class(cat, sub_lower)
            cls_sub = format_class_subclass(cat, sub_lower)
            cams = visible_cameras_str(obj)
            msg = f"[{sub_norm}] outside ROI"
            rows.append({
                "package_id": package_id,
                "package": package,
                "sequence": seq_name,
                "frame": set_num,
                "tracking_id": tid,
                "class": obj_cls,
                "sub_class": sub_lower,
                "class_subclass": cls_sub,
                "error_type": "outside_roi",
                "message": msg,
                "camera": cams,
            })
    return rows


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
            "[%s] F%s → %s/%s (F%s)"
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


def _project_step_clearance(edge_roi, neighbor_roi):
    """Project 1-frame outward/inward step toward each ROI wall to detect natural ROI exits/entries."""
    base_dist = edge_roi["edge_dist"]
    if neighbor_roi is None:
        return base_dist
    best_proj = base_dist
    for w in ("front", "rear", "left", "right"):
        step_toward_wall = neighbor_roi["walls"][w] - edge_roi["walls"][w]
        if step_toward_wall > 0.0:
            proj = edge_roi["walls"][w] - step_toward_wall
            if proj < best_proj:
                best_proj = proj
    return max(0.0, best_proj)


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
            "[%s] F%s | miss F%s | seen F%s%s"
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


def _compute_hybrid_track_modes(frames, aliases, target_subs):
    """Classify each tracked object once by median (short, long) so Check matches Auto-Fix."""
    dim_samples = {}
    for _set_num, data in frames:
        if isinstance(data, dict) and data.get("_missing_frame"):
            continue
        for obj in extract_object_list(data) or []:
            tid_raw = obj.get("tracking_id")
            tid_str = "" if tid_raw is None else str(tid_raw).strip()
            if not tid_str or tid_str == "-1":
                continue
            cat = obj.get("category") or ""
            sub_raw = str(obj.get("sub_class") or "").strip().lower()
            if resolve_class(cat, sub_raw) != "Parking Obstacle":
                continue
            sub_norm = normalize_sub_class(sub_raw, aliases)
            sub_key = sub_raw if sub_raw in ALL_HEADING_SUBS else sub_norm.lower()
            if sub_key not in target_subs:
                continue
            length = safe_float(obj.get("length"))
            width = safe_float(obj.get("width"))
            if length is None or width is None:
                continue
            dim_samples.setdefault(tid_str, []).append((min(length, width), max(length, width)))

    modes = {}
    for tid_str, samples in dim_samples.items():
        med_short = statistics.median(s[0] for s in samples)
        med_long = statistics.median(s[1] for s in samples)
        modes[tid_str] = (
            "pillar_square" if _is_pillar_near_square(med_short, med_long) else "pillar_rect"
        )
    return modes


def _check_heading_rule_obj(obj, set_num, aliases, force_hybrid_mode=None):
    """Check Parking Obstacle orientation/axis convention matching ToolOrg Alt+1/Alt+2/Alt+3 (and Hybrid Square)."""
    cat = obj.get("category") or ""
    sub_raw = str(obj.get("sub_class") or "").strip().lower()
    obj_cls = resolve_class(cat, sub_raw)
    if obj_cls != "Parking Obstacle":
        return None

    sub_norm = normalize_sub_class(sub_raw, aliases)
    sub_key = sub_raw if sub_raw in TRACKING_HEADING_SUBS else sub_norm.lower()

    length = safe_float(obj.get("length"))
    width = safe_float(obj.get("width"))
    if length is None or width is None:
        return None

    yaw_deg = _wrap_deg(math.degrees(_extract_yaw_rad(obj)))
    issues = []

    if sub_key in CIRCLE_HEADING_SUBS:
        if abs(yaw_deg) > CIRCLE_YAW_TOL_DEG:
            issues.append(f"[{sub_norm}] yaw {yaw_deg:.1f}° ≠ 0° (Alt+1)")
        if abs(length - width) > DIM_EQUAL_TOL_M:
            issues.append(f"[{sub_norm}] L {length:.2f}m ≠ W {width:.2f}m (Alt+1)")
    elif sub_key in SQUARE_HEADING_SUBS:
        if abs(yaw_deg) > SQUARE_YAW_TOL_DEG:
            issues.append(f"[{sub_norm}] yaw {yaw_deg:.1f}° (out of ±45°, Alt+2)")
        if abs(length - width) > DIM_EQUAL_TOL_M:
            issues.append(f"[{sub_norm}] L {length:.2f}m ≠ W {width:.2f}m (square)")
    elif sub_key in RECTANGLE_HEADING_SUBS:
        if sub_key in HYBRID_SQUARE_TRACKING_SUBS:
            is_near_sq = (
                (force_hybrid_mode == "pillar_square")
                if force_hybrid_mode is not None
                else _is_pillar_near_square(length, width)
            )
            if is_near_sq:
                if abs(yaw_deg) > SQUARE_YAW_TOL_DEG:
                    issues.append(
                        f"[{sub_norm}] near-sq {length:.2f}×{width:.2f}m: yaw {yaw_deg:.1f}° (out of ±45°, Alt+2)"
                    )
            elif sub_key == "bollard_square":
                if length < width - RECT_AXIS_TOL_M:
                    issues.append(f"[{sub_norm}] L {length:.2f}m < W {width:.2f}m (long=L)")
                if abs(yaw_deg) > RECT_YAW_TOL_DEG:
                    issues.append(f"[{sub_norm}] yaw {yaw_deg:.1f}° (out of ±90°, face +X)")
            else:
                if length > width + RECT_AXIS_TOL_M:
                    issues.append(f"[{sub_norm}] L {length:.2f}m > W {width:.2f}m (Alt+3)")
                if abs(yaw_deg) > RECT_YAW_TOL_DEG:
                    issues.append(f"[{sub_norm}] yaw {yaw_deg:.1f}° (out of ±90°, Alt+2/3)")
        else:
            if length > width + RECT_AXIS_TOL_M:
                issues.append(f"[{sub_norm}] L {length:.2f}m > W {width:.2f}m (Alt+3)")
            if abs(yaw_deg) > RECT_YAW_TOL_DEG:
                issues.append(f"[{sub_norm}] yaw {yaw_deg:.1f}° (out of ±90°, Alt+2/3)")

    if not issues:
        return None

    tid_raw = obj.get("tracking_id")
    tid = "" if tid_raw is None else str(tid_raw)
    return {
        "frame": set_num,
        "tracking_id": tid,
        "class": obj_cls,
        "sub_class": sub_raw,
        "class_subclass": format_class_subclass(cat, sub_raw),
        "error_type": "heading_rule",
        "message": " · ".join(issues),
        "camera": visible_cameras_str(obj),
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


def _check_pillar_heading_obj(obj, set_num, aliases, force_pillar_mode=None):
    """Check pillar heading convention (Hybrid Alt+2 / Alt+3) for Addition Check Errors.

    Applies to `pillar`, `pillar_unknown`, `unknown_pillar` (`pillar_circle` remains governed
    by CIRCLE_HEADING_SUBS / Alt+1 0 deg in Tracking / Attribute):
    - Near-square pillars (`|L - W| <= 0.05m` AND `max/min <= 1.20`): use 4-way Alt+2
      (`|yaw| <= 45.5 deg`) without flagging `length > width`; Auto-Fix swaps `L <-> W`
      when rotating +/-90 deg so the 3D PCD & 2D camera footprint never shifts.
    - Clearly rectangular pillars: arrow (+X / length axis) must be perpendicular to the
      longest side (`width >= length`) and face ego +X (`|yaw| <= 90.5 deg`).
    """
    cat = obj.get("category") or ""
    sub_raw = str(obj.get("sub_class") or "").strip().lower()
    obj_cls = resolve_class(cat, sub_raw)
    if obj_cls != "Parking Obstacle":
        return None

    sub_norm = normalize_sub_class(sub_raw, aliases)
    sub_key = sub_raw if sub_raw in ALL_HEADING_SUBS else sub_norm.lower()
    if sub_key not in PILLAR_HEADING_SUBS:
        return None

    length = safe_float(obj.get("length"))
    width = safe_float(obj.get("width"))
    if length is None or width is None:
        return None

    yaw_deg = _wrap_deg(math.degrees(_extract_yaw_rad(obj)))
    issues = []
    is_near_sq = (
        (force_pillar_mode == "pillar_square")
        if force_pillar_mode is not None
        else _is_pillar_near_square(length, width)
    )
    if is_near_sq:
        if abs(yaw_deg) > SQUARE_YAW_TOL_DEG:
            issues.append(
                f"[{sub_norm}] near-sq {length:.2f}×{width:.2f}m: yaw {yaw_deg:.1f}° (out of ±45°, Alt+2)"
            )
    else:
        if length > width + RECT_AXIS_TOL_M:
            issues.append(
                f"[{sub_norm}] L {length:.2f}m > W {width:.2f}m (swap L↔W ±90°)"
            )
        if abs(yaw_deg) > RECT_YAW_TOL_DEG:
            issues.append(
                f"[{sub_norm}] yaw {yaw_deg:.1f}° (out of ±90°, face +X)"
            )

    if not issues:
        return None

    tid_raw = obj.get("tracking_id")
    tid = "" if tid_raw is None else str(tid_raw)
    return {
        "frame": set_num,
        "tracking_id": tid,
        "class": obj_cls,
        "sub_class": sub_raw,
        "class_subclass": format_class_subclass(cat, sub_raw),
        "error_type": "pillar_heading",
        "message": " · ".join(issues),
        "camera": visible_cameras_str(obj),
    }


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
            msg = f"F{anchor_f}→F{cur_f}: {n_anchor}→{n_cur} IDs (-{len(vanished_core)} missing, sustained{roi_note})"
        else:
            msg = f"F{anchor_f}→F{cur_f}: {n_anchor}→{n_cur} IDs (-{len(vanished_core)} missing{roi_note})"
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
        msg = f"vs F{anchor_f}: {n_cur}/{n_anchor} IDs (-{len(missing_core)} missing{sustained_note}{roi_note})"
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


def _estimate_scene_dyaw(prev_f, cur_f, frame_rigid_yaws, exclude_tid):
    """Estimate circular-median rigid scene yaw delta (deg) between two frames for ego-turn compensation."""
    prev_map = frame_rigid_yaws.get(prev_f) or {}
    cur_map = frame_rigid_yaws.get(cur_f) or {}
    diffs = [
        _wrap_deg(cur_map[tid] - prev_y)
        for tid, prev_y in prev_map.items()
        if tid != exclude_tid and tid in cur_map
    ]
    if len(diffs) < 3:
        return 0.0

    # Circular mean gives a safe unwrapping reference around ±180°, then take median + inlier check
    s_sin = sum(math.sin(math.radians(d)) for d in diffs)
    s_cos = sum(math.cos(math.radians(d)) for d in diffs)
    if abs(s_sin) < 1e-9 and abs(s_cos) < 1e-9:
        return 0.0
    ref_deg = math.degrees(math.atan2(s_sin, s_cos))
    shifted = [_wrap_deg(d - ref_deg) for d in diffs]
    med_deg = _wrap_deg(ref_deg + statistics.median(shifted))
    inliers = sum(1 for d in diffs if abs(_wrap_deg(d - med_deg)) <= VEHICLE_EGO_ROT_INLIER_TOL_DEG)
    if inliers >= 3 and inliers >= len(diffs) * 0.5:
        return med_deg
    return 0.0


def _check_vehicle_yaw_flips(frames, seq_name, package_id, package, aliases):
    """Detect Vehicle cuboids whose yaw suddenly flips ~180° between nearby frames."""
    frame_rigid_yaws = {}
    veh_tracks = {}

    for set_num, data in frames:
        if isinstance(data, dict) and data.get("_missing_frame"):
            continue
        f_num = int(set_num)
        rigid_map = frame_rigid_yaws.setdefault(f_num, {})
        seen_veh = set()
        for obj in extract_object_list(data) or []:
            tid_raw = obj.get("tracking_id")
            tid_str = "" if tid_raw is None else str(tid_raw).strip()
            if not tid_str or tid_str == "-1":
                continue

            cat = obj.get("category") or ""
            sub_raw = str(obj.get("sub_class") or "").strip().lower()
            obj_cls = resolve_class(cat, sub_raw)
            sub_norm = normalize_sub_class(sub_raw, aliases)
            sub_key = sub_raw if sub_raw in ALL_HEADING_SUBS else sub_norm.lower()
            yaw_deg = _wrap_deg(math.degrees(_extract_yaw_rad(obj)))

            if obj_cls == "Vehicle" or (obj_cls == "Parking Obstacle" and sub_key not in CIRCLE_HEADING_SUBS):
                rigid_map[tid_str] = yaw_deg

            if obj_cls == "Vehicle" and tid_str not in seen_veh:
                seen_veh.add(tid_str)
                veh_tracks.setdefault(tid_str, []).append({
                    "frame": f_num,
                    "yaw_deg": yaw_deg,
                    "category": cat,
                    "class": obj_cls,
                    "sub_lower": sub_raw,
                    "sub_norm": sub_norm or "VEHICLE",
                    "camera": visible_cameras_str(obj),
                })

    rows = []
    flip_threshold = 180.0 - VEHICLE_FLIP_TOL_DEG

    for tid_str, records in veh_tracks.items():
        records.sort(key=lambda r: r["frame"])
        if len(records) < 2:
            continue

        # Split into continuous frame runs so sparse disappearances (> max gap) don't false-flag
        runs = [[records[0]]]
        for rec in records[1:]:
            if rec["frame"] - runs[-1][-1]["frame"] <= VEHICLE_FLIP_MAX_FRAME_GAP:
                runs[-1].append(rec)
            else:
                runs.append([rec])

        for run in runs:
            if len(run) < 2:
                continue
            flips = []
            parity = [0]
            cur_p = 0
            for k in range(1, len(run)):
                prev_r, cur_r = run[k - 1], run[k]
                raw_dyaw = _wrap_deg(cur_r["yaw_deg"] - prev_r["yaw_deg"])
                scene_dyaw = _estimate_scene_dyaw(prev_r["frame"], cur_r["frame"], frame_rigid_yaws, tid_str)
                rel_dyaw = _wrap_deg(raw_dyaw - scene_dyaw)
                if abs(rel_dyaw) >= flip_threshold:
                    cur_p ^= 1
                    flips.append((k, rel_dyaw))
                parity.append(cur_p)

            if not flips:
                continue

            p0_idx = [idx for idx, p in enumerate(parity) if p == 0]
            p1_idx = [idx for idx, p in enumerate(parity) if p == 1]

            def _emit_flip_row(rec_bad, rec_ref, delta_val):
                rows.append({
                    "package_id": package_id,
                    "package": package,
                    "sequence": seq_name,
                    "frame": rec_bad["frame"],
                    "tracking_id": tid_str,
                    "class": rec_bad["class"],
                    "sub_class": rec_bad["sub_lower"],
                    "class_subclass": format_class_subclass(rec_bad["category"], rec_bad["sub_lower"]),
                    "error_type": "vehicle_yaw_flip",
                    "message": (
                        f"[{rec_bad['sub_norm']}] ~180° flip vs F{rec_ref['frame']} "
                        f"({rec_bad['yaw_deg']:.1f}° vs {rec_ref['yaw_deg']:.1f}°, Δ{delta_val:.1f}°)"
                    ),
                    "camera": rec_bad["camera"],
                })

            if len(flips) >= 2 and len(p0_idx) != len(p1_idx):
                maj_p = 0 if len(p0_idx) > len(p1_idx) else 1
                bad_indices = p1_idx if maj_p == 0 else p0_idx
                for idx in bad_indices:
                    if idx > 0 and parity[idx - 1] == maj_p:
                        ref_rec = run[idx - 1]
                    elif idx + 1 < len(run) and parity[idx + 1] == maj_p:
                        ref_rec = run[idx + 1]
                    else:
                        ref_rec = run[p0_idx[0] if maj_p == 0 else p1_idx[0]]
                    raw_d = _wrap_deg(run[idx]["yaw_deg"] - ref_rec["yaw_deg"])
                    sc_d = _estimate_scene_dyaw(ref_rec["frame"], run[idx]["frame"], frame_rigid_yaws, tid_str)
                    _emit_flip_row(run[idx], ref_rec, abs(_wrap_deg(raw_d - sc_d)))
            elif len(flips) == 1 and flips[0][0] == 1 and len(run) >= 3:
                _emit_flip_row(run[0], run[1], abs(flips[0][1]))
            else:
                for k, rel_d in flips:
                    _emit_flip_row(run[k], run[k - 1], abs(rel_d))

    return rows


def check_heading_errors(frames, seq_name, package_id, package, aliases):
    """Run all heading-rule checks (`heading_rule`, `pillar_heading`, and `vehicle_yaw_flip`).

    Consolidated under Heading Rule Check Errors:
    - Parking Obstacle base-shape rules (Alt+1/Alt+2/Alt+3 & Hybrid Smart Alt+2/Alt+3 for `*square*`)
    - Pillar heading rules (`pillar`, `pillar_unknown`, `unknown_pillar`)
    - Vehicle sudden ~180° yaw flip anomaly (`vehicle_yaw_flip`)
    """
    hybrid_track_modes = _compute_hybrid_track_modes(frames, aliases, HYBRID_SQUARE_TRACKING_SUBS)
    pillar_track_modes = _compute_hybrid_track_modes(frames, aliases, PILLAR_HEADING_SUBS)

    rows = []
    for set_num, data in frames:
        if isinstance(data, dict) and data.get("_missing_frame"):
            continue
        for obj in extract_object_list(data) or []:
            tid_raw = obj.get("tracking_id")
            tid_str = "" if tid_raw is None else str(tid_raw).strip()
            valid_tid = tid_str if (tid_str and tid_str != "-1") else None

            h_row = _check_heading_rule_obj(
                obj,
                set_num,
                aliases,
                force_hybrid_mode=hybrid_track_modes.get(valid_tid) if valid_tid else None,
            )
            if h_row is not None:
                h_row.update(package_id=package_id, package=package, sequence=seq_name)
                rows.append(h_row)

            p_row = _check_pillar_heading_obj(
                obj,
                set_num,
                aliases,
                force_pillar_mode=pillar_track_modes.get(valid_tid) if valid_tid else None,
            )
            if p_row is not None:
                p_row.update(package_id=package_id, package=package, sequence=seq_name)
                rows.append(p_row)

    rows.extend(_check_vehicle_yaw_flips(frames, seq_name, package_id, package, aliases))

    rows.sort(
        key=lambda r: (
            r["package"],
            r["sequence"],
            r["frame"],
            r["error_type"],
            int(r["tracking_id"]) if str(r["tracking_id"]).isdigit() else 10 ** 9,
            str(r["tracking_id"]),
        )
    )
    return rows


check_addition_errors = check_heading_errors


# Backward-compatible lazy wrappers delegating to `cuboidcheck.checks.autofix`.
def align_object_heading(*args, **kwargs):
    from .autofix import align_object_heading as _impl

    return _impl(*args, **kwargs)


def fix_heading_across_sequence(*args, **kwargs):
    from .autofix import fix_heading_across_sequence as _impl

    return _impl(*args, **kwargs)


def zero_object_null_truncation(*args, **kwargs):
    from .autofix import zero_object_null_truncation as _impl

    return _impl(*args, **kwargs)


def fix_tc_null_across_sequence(*args, **kwargs):
    from .autofix import fix_tc_null_across_sequence as _impl

    return _impl(*args, **kwargs)
