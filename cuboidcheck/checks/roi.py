"""PJT64_Cuboid 2D LiDAR ROI boundary & wall-clearance helpers."""

import math

from .common import (
    extract_object_list,
    format_class_subclass,
    qrot as _qrot,
    resolve_class,
    safe_float,
    visible_cameras_str,
)
from .heading import _extract_yaw_rad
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

