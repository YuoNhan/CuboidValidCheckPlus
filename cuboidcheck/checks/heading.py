"""Parking Obstacle, Pillar Hybrid, and Vehicle Yaw-Flip heading validation rules.

Derived directly from ToolOrg (`index-web-tool.js`) and project QC heading standards.
"""

import math
import statistics

from .common import (
    euler_to_quat,
    extract_object_list,
    format_class_subclass,
    format_compact_float as _fn,
    qmul,
    qnorm,
    quat_to_euler,
    qz,
    resolve_class,
    safe_float,
    visible_cameras_str,
)
from .ratio import normalize_sub_class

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

# Parallel-to-ego heading consistency: rectangular obstacles / speedbumps / *square* / pillars
# pointing near ±90° (parallel to ego Y axis) must share one majority direction per family per frame.
PARALLEL_YAW_MIN_DEG = 75.0
PARALLEL_YAW_MAX_DEG = 105.0
DISCRETE_TILT_MARGIN_DEG = 3.0

# Vehicle sudden ~180° yaw flip detection (for Heading Rule Check Errors)
VEHICLE_FLIP_TOL_DEG = 25.0
VEHICLE_FLIP_MAX_FRAME_GAP = 2
VEHICLE_EGO_ROT_INLIER_TOL_DEG = 20.0


def parallel_heading_family(sub_key: str):
    """Return canonical parallel-consistency family key for rectangular Parking Obstacles, or None."""
    s = str(sub_key or "").strip().lower()
    if s in ("stopper", "stopper_long"):
        return "STOPPER"
    if s in ("speedbump", "speed_bump"):
        return "SPEED_BUMP"
    if s in PILLAR_HEADING_SUBS:
        return "PILLAR"
    if s == "bollard_square":
        return "BOLLARD_SQUARE"
    if s == "bollard_u":
        return "BOLLARD_U"
    if s in ("no_park_sign_square", "no_parking_sign_square"):
        return "NO_PARKING_SIGN_SQUARE"
    if s == "parking_gate_body":
        return "PARKING_GATE_BODY"
    if s in ("close_bar", "moving_bar", "open_bar"):
        return "GATE_BAR"
    if "square" in s:
        return s.upper()
    return None


def parallel_side_from_yaw(yaw_deg: float) -> int:
    """Return +1 for Left (+Y, 75..105 deg), -1 for Right (-Y, -105..-75 deg), or 0 otherwise."""
    if PARALLEL_YAW_MIN_DEG <= yaw_deg <= PARALLEL_YAW_MAX_DEG:
        return 1
    if -PARALLEL_YAW_MAX_DEG <= yaw_deg <= -PARALLEL_YAW_MIN_DEG:
        return -1
    return 0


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
        qx, qy, qz_val, qw = [safe_float(v) for v in lidar_ori[:4]]
        if None not in (qx, qy, qz_val, qw):
            return math.atan2(2.0 * (qw * qz_val + qx * qy), 1.0 - 2.0 * (qy * qy + qz_val * qz_val))

    return 0.0


def _extract_target_quat_and_order(obj):
    """Return `(target_quat, order)` from target Euler orientation or lidar quaternion."""
    target = obj.get("pose_in_lidar_target") or {}
    order = str(target.get("order") or "EXYZ")
    t_ori = target.get("orientation")
    if isinstance(t_ori, (list, tuple)) and len(t_ori) >= 3:
        vals = [safe_float(t_ori[0]), safe_float(t_ori[1]), safe_float(t_ori[2])]
        if None not in vals:
            return euler_to_quat(vals, order), order

    lidar_ori = (obj.get("pose_in_lidar") or {}).get("orientation")
    if isinstance(lidar_ori, (list, tuple)) and len(lidar_ori) >= 4:
        vals = [safe_float(v) for v in lidar_ori[:4]]
        if None not in vals:
            return qnorm(vals), "EXYZ"

    return None, order


def _is_already_optimal_discrete_yaw(
    obj,
    candidates_rad,
    yaw_tol_deg: float,
    max_margin_deg: float = DISCRETE_TILT_MARGIN_DEG,
) -> bool:
    """Return True when Alt+2/3 discrete rotations cannot improve a slightly tilted pose into tolerance."""
    cur_yaw = abs(_wrap_deg(math.degrees(_extract_yaw_rad(obj))))
    if cur_yaw <= yaw_tol_deg:
        return True
    if cur_yaw > yaw_tol_deg + max_margin_deg:
        return False

    q_target, order = _extract_target_quat_and_order(obj)
    if q_target is None:
        return False
    z_idx = _euler_z_index(order)
    if z_idx < 0:
        z_idx = 2

    cand_yaws = []
    for u in candidates_rad:
        q_rot = qmul(q_target, qz(u))
        cand_deg = abs(_wrap_deg(math.degrees(quat_to_euler(q_rot, order)[z_idx])))
        if abs(u) > 1e-6 and cand_deg <= yaw_tol_deg:
            return False
        cand_yaws.append(cand_deg)

    return bool(cand_yaws) and cur_yaw <= min(cand_yaws) + 0.25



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


def _check_heading_rule_obj(
    obj,
    set_num,
    aliases,
    force_hybrid_mode=None,
    exempt_parallel_yaw: bool = False,
):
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
    yaw_limit = PARALLEL_YAW_MAX_DEG if exempt_parallel_yaw else RECT_YAW_TOL_DEG
    issues = []

    if sub_key in CIRCLE_HEADING_SUBS:
        if abs(yaw_deg) > CIRCLE_YAW_TOL_DEG:
            issues.append(f"[{sub_norm}] yaw {yaw_deg:.1f}° ≠ 0° (Alt+1)")
        if abs(length - width) > DIM_EQUAL_TOL_M:
            issues.append(f"[{sub_norm}] L {_fn(length)}m ≠ W {_fn(width)}m (Alt+1)")
    elif sub_key in SQUARE_HEADING_SUBS:
        if abs(yaw_deg) > SQUARE_YAW_TOL_DEG and not _is_already_optimal_discrete_yaw(
            obj, (0.0, math.pi / 2.0, math.pi, -math.pi / 2.0), SQUARE_YAW_TOL_DEG
        ):
            issues.append(f"[{sub_norm}] yaw {yaw_deg:.1f}° (out of ±45°, Alt+2)")
        if abs(length - width) > DIM_EQUAL_TOL_M:
            issues.append(f"[{sub_norm}] L {_fn(length)}m ≠ W {_fn(width)}m (square)")
    elif sub_key in RECTANGLE_HEADING_SUBS:
        if sub_key in HYBRID_SQUARE_TRACKING_SUBS:
            is_near_sq = (
                (force_hybrid_mode == "pillar_square")
                if force_hybrid_mode is not None
                else _is_pillar_near_square(length, width)
            )
            if is_near_sq:
                if abs(yaw_deg) > SQUARE_YAW_TOL_DEG and not _is_already_optimal_discrete_yaw(
                    obj, (0.0, math.pi / 2.0, math.pi, -math.pi / 2.0), SQUARE_YAW_TOL_DEG
                ):
                    issues.append(
                        f"[{sub_norm}] near-sq {_fn(length)}×{_fn(width)}m: yaw {yaw_deg:.1f}° (out of ±45°, Alt+2)"
                    )
            elif sub_key == "bollard_square":
                axis_err = length < width - RECT_AXIS_TOL_M
                if axis_err:
                    issues.append(f"[{sub_norm}] L {_fn(length)}m < W {_fn(width)}m (long=L)")
                if abs(yaw_deg) > yaw_limit and (
                    axis_err
                    or exempt_parallel_yaw
                    or not _is_already_optimal_discrete_yaw(obj, (0.0, math.pi), RECT_YAW_TOL_DEG)
                ):
                    issues.append(f"[{sub_norm}] yaw {yaw_deg:.1f}° (out of ±90°, face +X)")
            else:
                axis_err = length > width + RECT_AXIS_TOL_M
                if axis_err:
                    issues.append(f"[{sub_norm}] L {_fn(length)}m > W {_fn(width)}m (Alt+3)")
                if abs(yaw_deg) > yaw_limit and (
                    axis_err
                    or exempt_parallel_yaw
                    or not _is_already_optimal_discrete_yaw(obj, (0.0, math.pi), RECT_YAW_TOL_DEG)
                ):
                    issues.append(f"[{sub_norm}] yaw {yaw_deg:.1f}° (out of ±90°, Alt+2/3)")
        else:
            axis_err = length > width + RECT_AXIS_TOL_M
            if axis_err:
                issues.append(f"[{sub_norm}] L {_fn(length)}m > W {_fn(width)}m (Alt+3)")
            if abs(yaw_deg) > yaw_limit and (
                axis_err
                or exempt_parallel_yaw
                or not _is_already_optimal_discrete_yaw(obj, (0.0, math.pi), RECT_YAW_TOL_DEG)
            ):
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


def _check_pillar_heading_obj(
    obj,
    set_num,
    aliases,
    force_pillar_mode=None,
    exempt_parallel_yaw: bool = False,
):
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
    yaw_limit = PARALLEL_YAW_MAX_DEG if exempt_parallel_yaw else RECT_YAW_TOL_DEG
    issues = []
    is_near_sq = (
        (force_pillar_mode == "pillar_square")
        if force_pillar_mode is not None
        else _is_pillar_near_square(length, width)
    )
    if is_near_sq:
        if abs(yaw_deg) > SQUARE_YAW_TOL_DEG and not _is_already_optimal_discrete_yaw(
            obj, (0.0, math.pi / 2.0, math.pi, -math.pi / 2.0), SQUARE_YAW_TOL_DEG
        ):
            issues.append(
                f"[{sub_norm}] near-sq {_fn(length)}×{_fn(width)}m: yaw {yaw_deg:.1f}° (out of ±45°, Alt+2)"
            )
    else:
        axis_err = length > width + RECT_AXIS_TOL_M
        if axis_err:
            issues.append(
                f"[{sub_norm}] L {_fn(length)}m > W {_fn(width)}m (swap L↔W ±90°)"
            )
        if abs(yaw_deg) > yaw_limit and (
            axis_err
            or exempt_parallel_yaw
            or not _is_already_optimal_discrete_yaw(obj, (0.0, math.pi), RECT_YAW_TOL_DEG)
        ):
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
                        f"[{rec_bad['sub_norm']}] ~180° flip vs Fr{rec_ref['frame']} "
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


def _has_forward_valid_item(items) -> bool:
    """Return True if at least one item faces forward within ±RECT_YAW_TOL_DEG."""
    return any(abs(it["yaw_deg"]) <= RECT_YAW_TOL_DEG for it in items)


def _pick_parallel_majority_side(left_items, right_items, seq_lr_counts):
    """Pick (+1 Left / -1 Right) majority side while verifying at least one forward-valid candidate."""
    if len(left_items) > len(right_items):
        maj_side = 1
    elif len(right_items) > len(left_items):
        maj_side = -1
    else:
        sl, sr = seq_lr_counts
        maj_side = 1 if sl >= sr else -1

    maj_items = left_items if maj_side > 0 else right_items
    opp_items = right_items if maj_side > 0 else left_items
    if not _has_forward_valid_item(maj_items) and _has_forward_valid_item(opp_items):
        maj_side = -maj_side
    return maj_side


def _build_parallel_consistency_plan(
    frames,
    aliases,
    hybrid_track_modes,
    pillar_track_modes,
    return_components: bool = False,
):
    """Analyze parallel-to-ego (±75°..105°) Parking Obstacles across connected spatiotemporal components.

    Grouping same-family observations across shared frames and continuous tracks ensures:
    - Slight ego yaw drift across frames does not break unanimous-side exemption when any peer
      in the connected component has a forward-valid orientation (|yaw| <= 90.5°).
    - Mixed splits decide ONE coherent majority side per connected spatiotemporal component.
    """
    seq_counts = {}
    frame_rigid_yaws = {}
    fam_items = {}

    for set_num, data in frames:
        if isinstance(data, dict) and data.get("_missing_frame"):
            continue
        f_num = int(set_num)
        rigid_map = frame_rigid_yaws.setdefault(f_num, {})
        for obj_idx, obj in enumerate(extract_object_list(data) or []):
            tid_raw = obj.get("tracking_id")
            tid_str = "" if tid_raw is None else str(tid_raw).strip()
            valid_tid = tid_str if (tid_str and tid_str != "-1") else None

            cat = obj.get("category") or ""
            sub_raw = str(obj.get("sub_class") or "").strip().lower()
            obj_cls = resolve_class(cat, sub_raw)
            sub_norm = normalize_sub_class(sub_raw, aliases)
            sub_key = sub_raw if sub_raw in ALL_HEADING_SUBS else sub_norm.lower()
            yaw_deg = _wrap_deg(math.degrees(_extract_yaw_rad(obj)))

            if valid_tid and obj_cls == "Vehicle":
                rigid_map[valid_tid] = yaw_deg

            if obj_cls != "Parking Obstacle":
                continue
            if sub_key in (CIRCLE_HEADING_SUBS | SQUARE_HEADING_SUBS):
                continue
            fam = parallel_heading_family(sub_key)
            if not fam:
                continue

            length = safe_float(obj.get("length"))
            width = safe_float(obj.get("width"))
            if length is None or width is None:
                continue

            if sub_key in HYBRID_SQUARE_TRACKING_SUBS or fam == "PILLAR":
                mode = (
                    (pillar_track_modes.get(valid_tid) if fam == "PILLAR" else hybrid_track_modes.get(valid_tid))
                    if valid_tid
                    else None
                )
                is_near_sq = (
                    (mode == "pillar_square")
                    if mode is not None
                    else _is_pillar_near_square(length, width)
                )
                if is_near_sq:
                    continue

            if sub_key == "bollard_square":
                if length < width - RECT_AXIS_TOL_M:
                    continue
            elif length > width + RECT_AXIS_TOL_M:
                continue

            if valid_tid and abs(yaw_deg) <= PARALLEL_YAW_MAX_DEG:
                rigid_map[valid_tid] = yaw_deg

            side = parallel_side_from_yaw(yaw_deg)
            if side == 0:
                continue

            item = {
                "frame": f_num,
                "obj_idx": obj_idx,
                "obj_key": (f_num, obj_idx),
                "tid": "" if tid_raw is None else str(tid_raw),
                "valid_tid": valid_tid,
                "class": obj_cls,
                "category": cat,
                "sub_raw": sub_raw,
                "sub_norm": sub_norm,
                "fam": fam,
                "yaw_deg": yaw_deg,
                "side": side,
                "camera": visible_cameras_str(obj),
                "err_type": "pillar_heading" if fam == "PILLAR" else "heading_rule",
            }
            fam_items.setdefault(fam, []).append(item)
            sc = seq_counts.setdefault(fam, [0, 0])
            sc[0 if side > 0 else 1] += 1

    exempt_keys = set()
    violations = []
    desired_signs = {}
    frame_fam_majority = {}
    components_out = []

    for fam, items in fam_items.items():
        n_items = len(items)
        parent = list(range(n_items))

        def find(x):
            while parent[x] != x:
                parent[x] = parent[parent[x]]
                x = parent[x]
            return x

        def union(a, b):
            ra, rb = find(a), find(b)
            if ra != rb:
                parent[rb] = ra

        by_frame = {}
        by_track = {}
        for idx, it in enumerate(items):
            by_frame.setdefault(it["frame"], []).append(idx)
            if it["valid_tid"]:
                by_track.setdefault(it["valid_tid"], []).append(idx)

        for idxs in by_frame.values():
            first = idxs[0]
            for j in idxs[1:]:
                union(first, j)

        for valid_tid, idxs in by_track.items():
            if len(idxs) < 2:
                continue
            idxs_sorted = sorted(idxs, key=lambda k: (items[k]["frame"], items[k]["obj_idx"]))
            for pos in range(1, len(idxs_sorted)):
                ia = idxs_sorted[pos - 1]
                ib = idxs_sorted[pos]
                fa = items[ia]["frame"]
                fb = items[ib]["frame"]
                frame_gap = fb - fa
                if 0 < frame_gap <= 3:
                    scene_dyaw = abs(_estimate_scene_dyaw(fa, fb, frame_rigid_yaws, valid_tid))
                    if scene_dyaw < 45.0:
                        union(ia, ib)

        comp_buckets = {}
        for idx in range(n_items):
            comp_buckets.setdefault(find(idx), []).append(items[idx])

        fam_seq_lr = tuple(seq_counts.get(fam, (0, 0)))
        for comp_items in comp_buckets.values():
            comp_items.sort(key=lambda it: (it["frame"], it["obj_idx"]))
            left_items = [it for it in comp_items if it["side"] > 0]
            right_items = [it for it in comp_items if it["side"] < 0]

            if left_items and right_items:
                maj_side = _pick_parallel_majority_side(left_items, right_items, fam_seq_lr)
                maj_items = left_items if maj_side > 0 else right_items
                min_items = right_items if maj_side > 0 else left_items
                maj_has_fwd = _has_forward_valid_item(maj_items)
                if maj_has_fwd:
                    target_side = maj_side
                elif _has_forward_valid_item(comp_items):
                    target_side = -maj_side
                else:
                    # Neither side has <=90.5°; flipping the majority produces the largest forward-valid group.
                    target_side = -maj_side

                for it in comp_items:
                    desired_signs[it["obj_key"]] = target_side
                    frame_fam_majority[(it["frame"], fam)] = target_side

                if maj_has_fwd:
                    for it in maj_items:
                        exempt_keys.add(it["obj_key"])

                frame_side_counts = {}
                for it in comp_items:
                    fc = frame_side_counts.setdefault(it["frame"], [0, 0])
                    fc[0 if it["side"] > 0 else 1] += 1

                maj_lbl = "Left (+Y)" if maj_side > 0 else "Right (-Y)"
                comp_maj_cnt = len(maj_items)
                comp_min_cnt = len(min_items)
                for it in min_items:
                    side_lbl = "Left" if it["side"] > 0 else "Right"
                    fl, fr = frame_side_counts[it["frame"]]
                    if fl > 0 and fr > 0:
                        f_maj = fl if maj_side > 0 else fr
                        f_min = fr if maj_side > 0 else fl
                        msg = (
                            f"[{it['sub_norm']}] parallel heading {it['yaw_deg']:.1f}° ({side_lbl}) "
                            f"≠ majority {maj_lbl} ({f_maj} vs {f_min})"
                        )
                    else:
                        msg = (
                            f"[{it['sub_norm']}] parallel heading {it['yaw_deg']:.1f}° ({side_lbl}) "
                            f"≠ track majority {maj_lbl} ({comp_maj_cnt} vs {comp_min_cnt} obs)"
                        )
                    violations.append({**it, "message": msg})

                components_out.append({
                    "fam": fam,
                    "seq_lr": fam_seq_lr,
                    "items": comp_items,
                    "target_side": target_side,
                })
            else:
                uni_side = comp_items[0]["side"]
                has_fwd = _has_forward_valid_item(comp_items)
                target_side = uni_side if has_fwd else -uni_side
                for it in comp_items:
                    if has_fwd:
                        exempt_keys.add(it["obj_key"])
                    desired_signs[it["obj_key"]] = target_side
                    frame_fam_majority[(it["frame"], fam)] = target_side
                components_out.append({
                    "fam": fam,
                    "seq_lr": fam_seq_lr,
                    "items": comp_items,
                    "target_side": target_side,
                })

    if return_components:
        return exempt_keys, violations, desired_signs, frame_fam_majority, components_out
    return exempt_keys, violations, desired_signs, frame_fam_majority


def compute_parallel_plan_with_components(frames, aliases, hybrid_track_modes=None, pillar_track_modes=None):
    """Return `(desired_signs, frame_fam_majority, components)` for multi-pass Auto-Fix planning."""
    if hybrid_track_modes is None:
        hybrid_track_modes = _compute_hybrid_track_modes(frames, aliases, HYBRID_SQUARE_TRACKING_SUBS)
    if pillar_track_modes is None:
        pillar_track_modes = _compute_hybrid_track_modes(frames, aliases, PILLAR_HEADING_SUBS)
    _exempt, _violations, desired_signs, frame_fam_majority, components = _build_parallel_consistency_plan(
        frames, aliases, hybrid_track_modes, pillar_track_modes, return_components=True
    )
    return desired_signs, frame_fam_majority, components


def compute_parallel_plan_for_autofix(frames, aliases, hybrid_track_modes=None, pillar_track_modes=None):
    """Return (desired_signs_by_obj, frame_family_majority) matching Rule A & Rule B majority sides."""
    if hybrid_track_modes is None:
        hybrid_track_modes = _compute_hybrid_track_modes(frames, aliases, HYBRID_SQUARE_TRACKING_SUBS)
    if pillar_track_modes is None:
        pillar_track_modes = _compute_hybrid_track_modes(frames, aliases, PILLAR_HEADING_SUBS)
    _exempt, _violations, desired_signs, frame_fam_majority = _build_parallel_consistency_plan(
        frames, aliases, hybrid_track_modes, pillar_track_modes
    )
    return desired_signs, frame_fam_majority


def compute_parallel_sign_by_obj(frames, aliases, hybrid_track_modes=None, pillar_track_modes=None):
    """Return {(frame_num, obj_idx): (+1 Left / -1 Right)} for parallel-consistent objects."""
    desired_signs, _frame_fam_majority = compute_parallel_plan_for_autofix(
        frames, aliases, hybrid_track_modes, pillar_track_modes
    )
    return desired_signs


def check_heading_errors(frames, seq_name, package_id, package, aliases):
    """Run all heading-rule checks (`heading_rule`, `pillar_heading`, and `vehicle_yaw_flip`).

    Consolidated under Heading Rule Check Errors:
    - Parking Obstacle base-shape rules (Alt+1/Alt+2/Alt+3 & Hybrid Smart Alt+2/Alt+3 for `*square*`)
    - Parallel-to-ego (±90°) same-direction consistency per object family per frame & per track
    - Pillar heading rules (`pillar`, `pillar_unknown`, `unknown_pillar`)
    - Vehicle sudden ~180° yaw flip anomaly (`vehicle_yaw_flip`)
    """
    hybrid_track_modes = _compute_hybrid_track_modes(frames, aliases, HYBRID_SQUARE_TRACKING_SUBS)
    pillar_track_modes = _compute_hybrid_track_modes(frames, aliases, PILLAR_HEADING_SUBS)
    exempt_parallel_keys, parallel_violations, _desired_signs, _frame_fam_majority = _build_parallel_consistency_plan(
        frames, aliases, hybrid_track_modes, pillar_track_modes
    )

    rows = []
    row_by_obj_type = {}
    for set_num, data in frames:
        if isinstance(data, dict) and data.get("_missing_frame"):
            continue
        f_num = int(set_num)
        for obj_idx, obj in enumerate(extract_object_list(data) or []):
            obj_key = (f_num, obj_idx)
            exempt_par = obj_key in exempt_parallel_keys
            tid_raw = obj.get("tracking_id")
            tid_str = "" if tid_raw is None else str(tid_raw).strip()
            valid_tid = tid_str if (tid_str and tid_str != "-1") else None

            h_row = _check_heading_rule_obj(
                obj,
                set_num,
                aliases,
                force_hybrid_mode=hybrid_track_modes.get(valid_tid) if valid_tid else None,
                exempt_parallel_yaw=exempt_par,
            )
            if h_row is not None:
                h_row.update(package_id=package_id, package=package, sequence=seq_name)
                rows.append(h_row)
                row_by_obj_type[(f_num, obj_idx, h_row["error_type"])] = h_row

            p_row = _check_pillar_heading_obj(
                obj,
                set_num,
                aliases,
                force_pillar_mode=pillar_track_modes.get(valid_tid) if valid_tid else None,
                exempt_parallel_yaw=exempt_par,
            )
            if p_row is not None:
                p_row.update(package_id=package_id, package=package, sequence=seq_name)
                rows.append(p_row)
                row_by_obj_type[(f_num, obj_idx, p_row["error_type"])] = p_row

    for pv in parallel_violations:
        rk = (pv["frame"], pv["obj_idx"], pv["err_type"])
        existing = row_by_obj_type.get(rk)
        if existing is not None:
            existing["message"] = f"{existing['message']} · {pv['message']}"
        else:
            new_row = {
                "package_id": package_id,
                "package": package,
                "sequence": seq_name,
                "frame": pv["frame"],
                "tracking_id": pv["tid"],
                "class": pv["class"],
                "sub_class": pv["sub_raw"],
                "class_subclass": format_class_subclass(pv["category"], pv["sub_raw"]),
                "error_type": pv["err_type"],
                "message": pv["message"],
                "camera": pv["camera"],
            }
            rows.append(new_row)
            row_by_obj_type[rk] = new_row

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
