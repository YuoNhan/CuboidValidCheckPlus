"""Bridge Annotation Auto-Fix helpers (Heading alignment & tc_null remediation).

SAFETY INVARIANT:
This module is the ONLY place in `cuboid-valid-check-plus` authorized to upload
updated annotation JSON files back to Bridge (`client.write_json` /
`client.send_object_counts`), and ONLY executes when explicitly confirmed by
the user in the UI (`POST /api/fix_heading` or `POST /api/fix_tc_null`).
It strictly overwrites existing `ANNOTATION` frame objects in-place and never
creates folders, creates new files, or deletes any files on Bridge.
"""

import copy
import json
import math
import statistics

from .common import (
    CAM_TO_DIR,
    DIR_TO_CAM,
    extract_object_list,
    find_calibration_entries as _find_calibration_entries,
    natural_sort_key,
    qconj as _qconj,
    qmul as _qmul,
    qnorm as _qnorm,
    qrot as _qrot,
    quat_to_euler as _quat_to_euler,
    qz as _qz,
    resolve_live_files_map,
    safe_float,
    split_frame_files,
    wrap_rad as _wrap_rad,
)
from .ratio import normalize_sub_class
from .heading import (
    ALL_HEADING_SUBS,
    CIRCLE_HEADING_SUBS,
    HEADING_SIZE_SYNC_TOL_M,
    HYBRID_HEADING_SUBS,
    HYBRID_SQUARE_TRACKING_SUBS,
    PILLAR_HEADING_SUBS,
    RECT_AXIS_TOL_M,
    RECT_YAW_TOL_DEG,
    RECTANGLE_HEADING_SUBS,
    SQUARE_HEADING_SUBS,
    SQUARE_YAW_TOL_DEG,
    TRACKING_HEADING_SUBS,
    _compute_hybrid_track_modes,
    _euler_z_index,
    _has_forward_valid_item,
    _is_pillar_near_square,
    _pick_parallel_majority_side,
    _wrap_deg,
    compute_parallel_plan_with_components,
    parallel_heading_family,
    parallel_side_from_yaw,
)

_FAE = (math.sqrt(0.5), 0.0, 0.0, math.sqrt(0.5))
_HAE = (-_FAE[0], -_FAE[1], -_FAE[2], _FAE[3])
_EPS_ANG = 1e-6
_EPS_DIM = 1e-6


def _qdot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]


def _qneg(q):
    return [-q[0], -q[1], -q[2], -q[3]]


def _q_align_sign(q, ref):
    return _qneg(q) if _qdot(q, ref) < 0.0 else list(q)


def _q_pos_w(q):
    return _qneg(q) if q[3] < 0.0 else list(q)


def _flat_mat3(rot, default=(1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0)):
    """Normalize a flat 9-float or nested 3x3 rotation matrix into a 9-float list."""
    if not rot:
        return list(default)
    if isinstance(rot, (list, tuple)) and len(rot) == 3 and isinstance(rot[0], (list, tuple)):
        flat = [float(v) for row in rot for v in row]
        return flat if len(flat) == 9 else list(default)
    flat = [float(v) for v in rot]
    return flat if len(flat) == 9 else list(default)


def _mat3_to_quat(rot):
    e, t, i, s, r, o, c, u, f = _flat_mat3(rot)
    p = e + r + f
    if p > 0.0:
        g = 0.5 / math.sqrt(p + 1.0)
        h = [(u - o) * g, (i - c) * g, (s - t) * g, 0.25 / g]
    elif e > r and e > f:
        g = 2.0 * math.sqrt(1.0 + e - r - f)
        h = [0.25 * g, (t + s) / g, (i + c) / g, (u - o) / g]
    elif r > f:
        g = 2.0 * math.sqrt(1.0 + r - e - f)
        h = [(t + s) / g, 0.25 * g, (o + u) / g, (i - c) / g]
    else:
        g = 2.0 * math.sqrt(1.0 + f - e - r)
        h = [(i + c) / g, (o + u) / g, 0.25 * g, (s - t) / g]
    return _qnorm(h)


def _mat3_mul_vec(rot, v):
    m = _flat_mat3(rot)
    return [
        m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
        m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
        m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
    ]


def _apply_rt(pose, xform):
    rot = xform["rotation"]
    trans = xform["translation"]
    t = _mat3_mul_vec(rot, pose["location"])
    loc = [t[0] + trans[0], t[1] + trans[1], t[2] + trans[2]]
    ori = _qmul(_mat3_to_quat(rot), pose["orientation"])
    return {"location": loc, "orientation": ori}


def _to_target_pose(pose, target_cfg):
    rot = target_cfg["rotation"]
    trans = target_cfg["translation"]
    order = target_cfg.get("order") or "EXYZ"
    base_rot = target_cfg.get("cuboid_base_rotation")
    t = _mat3_mul_vec(rot, pose["location"])
    loc = [t[0] + trans[0], t[1] + trans[1], t[2] + trans[2]]
    s = _mat3_to_quat(base_rot) if base_rot else [0.0, 0.0, 0.0, 1.0]
    r = _qmul(_qmul(s, _qmul(_mat3_to_quat(rot), pose["orientation"])), _qconj(s))
    return {"location": loc, "orientation": _quat_to_euler(r, order), "order": order}


def _align_min_angle_rad(quat, target_cfg) -> float:
    """Exact Python port of ToolOrg `Ik`: align minimum angle to 0 deg to ego."""
    if not target_cfg:
        target_cfg = {
            "rotation": [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0],
            "translation": [0.0, 0.0, 0.0],
            "order": "EXYZ",
        }
    order = target_cfg.get("order") or "EXYZ"
    t_idx = order[1:].upper().find("Z")
    if t_idx == -1:
        return 0.0
    base_rot = target_cfg.get("cuboid_base_rotation")
    i = _mat3_to_quat(base_rot) if base_rot else [0.0, 0.0, 0.0, 1.0]
    s = _qmul(i, _qmul(_mat3_to_quat(target_cfg["rotation"]), quat))
    r = _qconj(i)

    def f(theta):
        c = _qmul(_qmul(s, _qz(theta)), r)
        return _quat_to_euler(c, order)[t_idx]

    deg = math.pi / 180.0
    fine = 0.02 * deg
    steps = round(deg / fine)
    best_th = 0.0
    best_val = abs(f(0.0))
    if best_val < 1e-9:
        return 0.0
    for p in range(1, 361):
        th = p * deg
        val = abs(f(th))
        if val < best_val:
            best_val = val
            best_th = th
    coarse = best_th
    for p in range(-steps, steps + 1):
        if p == 0:
            continue
        th = coarse + p * fine
        val = abs(f(th))
        if val < best_val:
            best_val = val
            best_th = th
    lo = best_th - fine
    hi = best_th + fine
    flo, fhi = f(lo), f(hi)
    if best_val > 0.0 and flo * fhi < 0.0 and abs(flo) < math.pi / 2.0 and abs(fhi) < math.pi / 2.0:
        for _ in range(60):
            mid = (lo + hi) / 2.0
            fmid = f(mid)
            if abs(fmid) <= 1e-12:
                best_th = mid
                break
            if flo * fmid < 0.0:
                hi, fhi = mid, fmid
            else:
                lo, flo = mid, fmid
            best_th = mid
    return _wrap_rad(best_th)


def _target_head_vec_and_yaw(quat, delta_rad, target_cfg):
    """Return (target_head_unit_vec, target_yaw_deg) after rotating `quat` by `delta_rad` around local Z."""
    new_quat = _qnorm(_qmul(quat, _qz(delta_rad)))
    if target_cfg:
        rot = target_cfg["rotation"]
        order = target_cfg.get("order") or "EXYZ"
        base_rot = target_cfg.get("cuboid_base_rotation")
        s = _mat3_to_quat(base_rot) if base_rot else [0.0, 0.0, 0.0, 1.0]
        r = _qmul(_qmul(s, _qmul(_mat3_to_quat(rot), new_quat)), _qconj(s))
        z_idx = _euler_z_index(order)
        if z_idx < 0:
            z_idx = 2
        yaw_deg = _wrap_deg(math.degrees(_quat_to_euler(r, order)[z_idx]))
        local_x = _qrot(new_quat, [1.0, 0.0, 0.0])
        h_rot = _mat3_mul_vec(rot, local_x)
        head_vec = _mat3_mul_vec(base_rot, h_rot) if base_rot else h_rot
    else:
        head_vec = _qrot(new_quat, [1.0, 0.0, 0.0])
        yaw_deg = _wrap_deg(math.degrees(_quat_to_euler(new_quat, "EXYZ")[2]))
    return head_vec, yaw_deg


def _choose_rect_candidate(
    pos,
    quat,
    target_cfg,
    local_pt,
    candidates,
    prev_head_vec=None,
    prefer_ego_inward=False,
    preferred_parallel_sign=None,
):
    """Pick the best rectangle candidate rotation facing ego +X without ~90° frame-to-frame flip-flop."""
    cfg = target_cfg or {
        "rotation": [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0],
        "translation": [0.0, 0.0, 0.0],
    }
    rot = cfg["rotation"]
    trans = cfg["translation"]
    base_rot = cfg.get("cuboid_base_rotation")

    y_pos = _mat3_mul_vec(rot, pos)
    g_pos = [y_pos[0] + trans[0], y_pos[1] + trans[1], y_pos[2] + trans[2]]
    t_pos = _mat3_mul_vec(base_rot, g_pos) if base_rot else g_pos

    evals = []
    for u in candidates:
        f = _qmul(quat, _qz(u))
        p = _qrot(f, local_pt)
        h = [p[0] + pos[0], p[1] + pos[1], p[2] + pos[2]]
        y = _mat3_mul_vec(rot, h)
        g = [y[0] + trans[0], y[1] + trans[1], y[2] + trans[2]]
        sc_x = _mat3_mul_vec(base_rot, g)[0] if base_rot else g[0]
        hvec, yaw_deg = _target_head_vec_and_yaw(quat, u, target_cfg)
        inward_sc = -(hvec[0] * t_pos[0] + hvec[1] * t_pos[1])
        evals.append({
            "u": _wrap_rad(u),
            "sc_x": sc_x,
            "head_vec": hvec,
            "yaw_deg": yaw_deg,
            "inward_sc": inward_sc,
            "valid": abs(yaw_deg) <= RECT_YAW_TOL_DEG,
        })

    if preferred_parallel_sign in (1, -1):
        par_matched = [
            it
            for it in evals
            if parallel_side_from_yaw(it["yaw_deg"]) == preferred_parallel_sign
        ]
        if par_matched:
            chosen = max(par_matched, key=lambda it: (round(it["sc_x"], 9), -abs(it["yaw_deg"])))
            return chosen["u"], chosen["head_vec"]

    valid_items = [it for it in evals if it["valid"]]
    if len(valid_items) == 1:
        chosen = valid_items[0]
    elif len(valid_items) >= 2:
        if prev_head_vec is not None:
            chosen = max(
                valid_items,
                key=lambda it: it["head_vec"][0] * prev_head_vec[0] + it["head_vec"][1] * prev_head_vec[1],
            )
        else:
            zero_item = next((it for it in valid_items if abs(it["u"]) <= _EPS_ANG), None)
            if zero_item is not None:
                chosen = zero_item
            elif prefer_ego_inward and abs(valid_items[0]["head_vec"][0] - valid_items[1]["head_vec"][0]) <= 0.0087:
                chosen = max(
                    valid_items,
                    key=lambda it: (round(it["inward_sc"], 6), round(it["sc_x"], 9), it["head_vec"][1]),
                )
            else:
                chosen = max(valid_items, key=lambda it: (round(it["sc_x"], 9), it["head_vec"][1]))
    else:
        chosen = min(
            evals,
            key=lambda it: (
                round(abs(it["yaw_deg"]), 6),
                -round(it["sc_x"], 9),
                0 if abs(it["u"]) <= _EPS_ANG else 1,
            ),
        )

    return chosen["u"], chosen["head_vec"]


def _align_rect_axes(
    loc,
    ori,
    l2t,
    new_L,
    new_W,
    *,
    keep_without_swap: bool,
    prev_head_vec=None,
    prefer_ego_inward=False,
    preferred_parallel_sign=None,
):
    """Shared helper to align a rectangular object via Alt+3 or keep-orientation candidate."""
    if keep_without_swap:
        delta_rad, _ = _choose_rect_candidate(
            loc,
            ori,
            l2t,
            [new_L / 2.0 + 1.0, 0.0, 0.0],
            [0.0, math.pi],
            prev_head_vec=prev_head_vec,
            prefer_ego_inward=prefer_ego_inward,
            preferred_parallel_sign=preferred_parallel_sign,
        )
        return delta_rad, new_L, new_W, False
    delta_rad, _ = _choose_rect_candidate(
        loc,
        ori,
        l2t,
        [new_W / 2.0 + 1.0, 0.0, 0.0],
        [math.pi / 2.0, -math.pi / 2.0],
        prev_head_vec=prev_head_vec,
        prefer_ego_inward=prefer_ego_inward,
        preferred_parallel_sign=preferred_parallel_sign,
    )
    return delta_rad, new_W, new_L, True


def _choose_pillar_square_candidate(quat, target_cfg, prev_head_vec=None):
    """Pick best 4-way Alt+2 direction ([0, +90°, 180°, -90°]) facing ego +X for near-square pillars."""
    candidates = [0.0, math.pi / 2.0, math.pi, -math.pi / 2.0]
    evals = []
    for u in candidates:
        hvec, yaw_deg = _target_head_vec_and_yaw(quat, u, target_cfg)
        evals.append({
            "u": _wrap_rad(u),
            "head_vec": hvec,
            "yaw_deg": yaw_deg,
            "valid": abs(yaw_deg) <= SQUARE_YAW_TOL_DEG,
        })

    valid_items = [it for it in evals if it["valid"]]
    if len(valid_items) == 1:
        chosen = valid_items[0]
    elif len(valid_items) >= 2:
        if prev_head_vec is not None:
            chosen = max(
                valid_items,
                key=lambda it: it["head_vec"][0] * prev_head_vec[0] + it["head_vec"][1] * prev_head_vec[1],
            )
        else:
            zero_item = next((it for it in valid_items if abs(it["u"]) <= _EPS_ANG), None)
            if zero_item is not None:
                chosen = zero_item
            else:
                chosen = max(valid_items, key=lambda it: (round(it["head_vec"][0], 9), it["head_vec"][1]))
    else:
        chosen = min(
            evals,
            key=lambda it: (
                round(abs(it["yaw_deg"]), 6),
                -round(it["head_vec"][0], 9),
                0 if abs(it["u"]) <= _EPS_ANG else 1,
            ),
        )

    needs_swap = abs(abs(chosen["u"]) - math.pi / 2.0) < 0.01
    return chosen["u"], chosen["head_vec"], needs_swap


def _project_pt_fisheye(pt3, K, D, max_theta=math.pi * 0.95, z_clamp=None):
    sx, sy, sz = pt3
    if z_clamp is not None:
        if sz < z_clamp:
            sz = z_clamp
    elif sz <= 1e-6:
        return None
    c = math.hypot(sx, sy)
    theta = math.atan2(c, sz)
    if not math.isfinite(theta) or theta > max_theta:
        return None
    if D:
        t2 = theta * theta
        t3 = t2 * theta
        t5 = t3 * t2
        t7 = t5 * t2
        t9 = t7 * t2
        p = D[0] * theta + D[1] * t3 + D[2] * t5 + D[3] * t7 + D[4] * t9
    else:
        p = theta
    h = (p / c) if c > 1e-6 else 0.0
    rx, ry = sx * h, sy * h
    u = K[0] * rx + K[1] * ry + K[2]
    v = K[4] * ry + K[5]
    if not (math.isfinite(u) and math.isfinite(v)):
        return None
    return [u, v]


def _cam_proj_params(cam_calib):
    intr = cam_calib.get("intrinsic") or {}
    d = intr.get("distortion") or {}
    K = [
        float(intr.get("Mu", 0.0)),
        float(intr.get("skew", 0.0) or 0.0),
        float(intr.get("U0", 0.0)),
        0.0,
        float(intr.get("Mv", 0.0)),
        float(intr.get("V0", 0.0)),
        0.0,
        0.0,
        1.0,
    ]
    D = [float(d.get(k, 0.0)) for k in ("K1", "K2", "K3", "K4", "K5")]
    src = cam_calib.get("src_size")
    if src and len(src) >= 2:
        w, h = float(src[0]), float(src[1])
    else:
        w, h = float(round(K[2] * 2.0)), float(round(K[5] * 2.0))
    l2c = cam_calib.get("lidar_to_camera") or {}
    rot = _flat_mat3(l2c.get("rotation"))
    trans = l2c.get("translation") or [0.0, 0.0, 0.0]
    l2c_mat = [
        rot[0], rot[1], rot[2], trans[0],
        rot[3], rot[4], rot[5], trans[1],
        rot[6], rot[7], rot[8], trans[2],
        0.0, 0.0, 0.0, 1.0,
    ]
    return K, D, (w, h), l2c, cam_calib.get("camera_to_target"), l2c_mat


def _compute_camera_bbox(obj, cam_calib):
    K, D, (img_w, img_h), _l2c, _c2t, l2c_mat = _cam_proj_params(cam_calib)
    L = float(obj["length"])
    W = float(obj["width"])
    H = float(obj["height"])
    e, t = L / 2.0, W / 2.0
    pts_local = [
        [-e, t, 0.0], [-e, t, H], [-e, -t, 0.0], [-e, -t, H],
        [e, t, 0.0], [e, t, H], [e, -t, 0.0], [e, -t, H],
        [e, 0.0, 0.0], [e + 1.0, 0.0, 0.0],
    ]
    pose = obj["pose_in_lidar"]
    loc = pose["location"]
    ori = pose["orientation"]
    cam_pts = []
    for r in pts_local:
        rp = _qrot(ori, r)
        wp = [rp[0] + loc[0], rp[1] + loc[1], rp[2] + loc[2]]
        cp = [
            l2c_mat[0] * wp[0] + l2c_mat[1] * wp[1] + l2c_mat[2] * wp[2] + l2c_mat[3],
            l2c_mat[4] * wp[0] + l2c_mat[5] * wp[1] + l2c_mat[6] * wp[2] + l2c_mat[7],
            l2c_mat[8] * wp[0] + l2c_mat[9] * wp[1] + l2c_mat[10] * wp[2] + l2c_mat[11],
        ]
        cam_pts.append(cp)

    visible_corner = False
    for cp in cam_pts[:8]:
        if cp[2] < 0.0:
            continue
        uv = _project_pt_fisheye(cp, K, D, max_theta=float("inf"))
        if uv and 0.0 <= uv[0] <= img_w and 0.0 <= uv[1] <= img_h:
            visible_corner = True
            break
    if not visible_corner:
        return None

    x0 = y0 = float("inf")
    x1 = y1 = float("-inf")
    cnt = 0
    for cp in cam_pts:
        uv = _project_pt_fisheye(cp, K, D, max_theta=float("inf"), z_clamp=1e-5)
        if uv:
            x0 = min(x0, uv[0])
            x1 = max(x1, uv[0])
            y0 = min(y0, uv[1])
            y1 = max(y1, uv[1])
            cnt += 1
    return [x0, y0, x1, y1] if cnt > 0 else None


def align_object_heading(
    obj,
    calib_data,
    aliases,
    allowed_subs=None,
    prev_head_vec=None,
    force_pillar_mode=None,
    sync_size=None,
    preferred_parallel_sign=None,
):
    """Apply ToolOrg Alt+1/Alt+2/Alt+3 (and Pillar Addition) heading alignment to one object dict."""
    sub_raw = str(obj.get("sub_class") or "").strip().lower()
    sub_norm = normalize_sub_class(sub_raw, aliases)
    sub_key = sub_raw if sub_raw in ALL_HEADING_SUBS else sub_norm.lower()
    is_parallel_eligible = (
        preferred_parallel_sign in (1, -1) and parallel_heading_family(sub_key) is not None
    )
    if allowed_subs is not None and sub_key not in allowed_subs and not is_parallel_eligible:
        return obj, False

    pose_lidar = obj.get("pose_in_lidar") or {}
    loc = pose_lidar.get("location")
    ori = pose_lidar.get("orientation")
    length = safe_float(obj.get("length"))
    width = safe_float(obj.get("width"))
    height = safe_float(obj.get("height"))
    if not (loc and ori and len(ori) >= 4 and length is not None and width is not None and height is not None):
        return obj, False

    new_L, new_W = length, width
    size_changed = False
    if sub_key in (CIRCLE_HEADING_SUBS | SQUARE_HEADING_SUBS) and abs(length - width) > _EPS_DIM:
        side = max(length, width)
        new_L = new_W = side
        size_changed = True

    l2t = (calib_data or {}).get("lidar_to_target")
    l2v = (calib_data or {}).get("lidar_to_vehicle")
    delta_rad = 0.0

    if sub_key in CIRCLE_HEADING_SUBS:
        delta_rad = _align_min_angle_rad(ori, l2t)
    elif sub_key in SQUARE_HEADING_SUBS:
        delta_rad, _, _ = _choose_pillar_square_candidate(ori, l2t, prev_head_vec=prev_head_vec)
    elif sub_key in PILLAR_HEADING_SUBS or sub_key in HYBRID_SQUARE_TRACKING_SUBS:
        is_near_sq = (
            (force_pillar_mode == "pillar_square")
            if force_pillar_mode is not None
            else _is_pillar_near_square(new_L, new_W)
        )
        if is_near_sq:
            delta_rad, _, swap_lw = _choose_pillar_square_candidate(ori, l2t, prev_head_vec=prev_head_vec)
            if swap_lw and abs(new_L - new_W) > _EPS_DIM:
                new_L, new_W = new_W, new_L
                size_changed = True
        else:
            keep = (new_L >= new_W - RECT_AXIS_TOL_M) if sub_key == "bollard_square" else (new_L <= new_W + RECT_AXIS_TOL_M)
            delta_rad, new_L, new_W, swapped = _align_rect_axes(
                loc,
                ori,
                l2t,
                new_L,
                new_W,
                keep_without_swap=keep,
                prev_head_vec=prev_head_vec,
                prefer_ego_inward=True,
                preferred_parallel_sign=preferred_parallel_sign,
            )
            size_changed = size_changed or swapped
    elif sub_key in RECTANGLE_HEADING_SUBS or is_parallel_eligible:
        delta_rad, new_L, new_W, swapped = _align_rect_axes(
            loc,
            ori,
            l2t,
            new_L,
            new_W,
            keep_without_swap=(new_L <= new_W + RECT_AXIS_TOL_M),
            prev_head_vec=prev_head_vec,
            prefer_ego_inward=False,
            preferred_parallel_sign=preferred_parallel_sign,
        )
        size_changed = size_changed or swapped
    else:
        return obj, False

    if sync_size is not None:
        target_L, target_W = sync_size
        if abs(new_L - target_L) > _EPS_DIM or abs(new_W - target_W) > _EPS_DIM:
            new_L, new_W = target_L, target_W
            size_changed = True

    stale_target = False
    if l2t and abs(delta_rad) <= _EPS_ANG and not size_changed:
        t_pose = obj.get("pose_in_lidar_target")
        t_ori = t_pose.get("orientation") if isinstance(t_pose, dict) else None
        z_idx = _euler_z_index((t_pose or {}).get("order") or l2t.get("order") or "EXYZ")
        if z_idx < 0:
            z_idx = 2
        if not (isinstance(t_ori, (list, tuple)) and len(t_ori) > z_idx and safe_float(t_ori[z_idx]) is not None):
            stale_target = True
        else:
            _exp_vec, exp_yaw_deg = _target_head_vec_and_yaw(ori, 0.0, l2t)
            stored_yaw_deg = _wrap_deg(math.degrees(float(safe_float(t_ori[z_idx]))))
            if abs(_wrap_deg(stored_yaw_deg - exp_yaw_deg)) > 0.1:
                stale_target = True

    if abs(delta_rad) <= _EPS_ANG and not size_changed and not stale_target:
        return obj, False

    updated = copy.deepcopy(obj)
    updated["length"] = new_L
    updated["width"] = new_W
    new_quat = _q_align_sign(_qnorm(_qmul(ori, _qz(delta_rad))), ori)
    updated["pose_in_lidar"] = {"location": list(loc), "orientation": new_quat}

    if l2v:
        vp = _apply_rt(updated["pose_in_lidar"], l2v)
        prev_v = (obj.get("pose_in_vehicle") or {}).get("orientation")
        vp["orientation"] = (
            _q_align_sign(vp["orientation"], prev_v)
            if isinstance(prev_v, (list, tuple)) and len(prev_v) >= 4
            else _q_pos_w(vp["orientation"])
        )
        updated["pose_in_vehicle"] = vp

    if l2t:
        updated["pose_in_lidar_target"] = _to_target_pose(updated["pose_in_lidar"], l2t)
    elif isinstance(updated.get("pose_in_lidar_target"), dict):
        updated["pose_in_lidar_target"]["orientation"] = _quat_to_euler(
            new_quat, updated["pose_in_lidar_target"].get("order") or "EXYZ"
        )

    calib_cams = {}
    for c in (calib_data or {}).get("cameras") or []:
        if not isinstance(c, dict) or not c.get("name"):
            continue
        raw_name = str(c.get("name")).strip()
        low_name = raw_name.lower()
        calib_cams[raw_name] = c
        calib_cams[low_name] = c
        for cam_key, dir_name in CAM_TO_DIR.items():
            if cam_key.lower() == low_name:
                calib_cams.setdefault(dir_name, c)
                calib_cams.setdefault(cam_key, c)
        if low_name in DIR_TO_CAM:
            calib_cams.setdefault(DIR_TO_CAM[low_name], c)

    if calib_cams and isinstance(updated.get("cameras"), list):
        new_cams = []
        for cam_entry in updated["cameras"]:
            cname = cam_entry.get("name")
            ccal = calib_cams.get(cname) or calib_cams.get(str(cname or "").strip().lower())
            if not ccal:
                new_cams.append(cam_entry)
                continue
            l2c = ccal.get("lidar_to_camera") or {}
            cp = _apply_rt(updated["pose_in_lidar"], l2c)
            r = _qmul(_mat3_to_quat(l2c["rotation"]), _qmul(new_quat, _HAE))
            prev_c = (cam_entry.get("pose_in_camera") or {}).get("orientation")
            cp["orientation"] = (
                _q_align_sign(r, prev_c)
                if isinstance(prev_c, (list, tuple)) and len(prev_c) >= 4
                else _q_pos_w(r)
            )

            forced_hidden = bool(cam_entry.get("is_hidden_forcibly"))
            decoupled = bool(cam_entry.get("is_decoupled_bounding_box"))
            if forced_hidden:
                bbox = None
            elif decoupled:
                bbox = cam_entry.get("bbox")
            else:
                bbox = _compute_camera_bbox(updated, ccal)

            vis = False if forced_hidden else (True if decoupled else (bbox is not None))
            ce = dict(cam_entry)
            ce["pose_in_camera"] = cp
            ce["bbox"] = bbox
            ce["truncation"] = (
                cam_entry.get("truncation")
                if vis
                else (0 if cam_entry.get("truncation") is None else cam_entry.get("truncation"))
            )
            ce["occlusion"] = (
                cam_entry.get("occlusion")
                if vis
                else (0 if cam_entry.get("occlusion") is None else cam_entry.get("occlusion"))
            )
            c2t = ccal.get("camera_to_target")
            if c2t:
                ce["pose_in_camera_target"] = _to_target_pose(cp, c2t)
            new_cams.append(ce)
        updated["cameras"] = new_cams

    return updated, True


def _resolve_sequence_annotations(client, raw_file_item):
    """Resolve sequence name, live Bridge file map, and sorted writable ANNOTATION entries."""
    if not isinstance(raw_file_item, dict):
        raise ValueError("Missing raw sequence JSON payload.")
    raw_data = raw_file_item.get("data")
    if isinstance(raw_data, str):
        raw_data = json.loads(raw_data)
    if not isinstance(raw_data, dict):
        raise ValueError("Invalid raw sequence JSON payload.")

    payload = raw_data.get("payload") if isinstance(raw_data.get("payload"), dict) else raw_data
    seq_id = str(payload.get("sequenceId") or "").strip()
    seq_name = payload.get("sequenceName") or raw_file_item.get("name") or seq_id
    raw_files_map = payload.get("files") if isinstance(payload.get("files"), dict) else None

    if not seq_id:
        raise ValueError("Missing sequenceId; Auto-Fix requires a live Bridge sequenceId.")

    live_files = client.list_files(seq_id)
    if not isinstance(live_files, dict) or not live_files.get("ANNOTATION"):
        raise ValueError(f"No live ANNOTATION files found on Bridge for sequence {seq_name}.")

    live_ann_ids = {
        str(e.get("fileId") or "").strip()
        for e in (live_files.get("ANNOTATION") or [])
        if isinstance(e, dict) and e.get("fileId")
    }
    files = resolve_live_files_map(client, seq_id, raw_files_map)
    _, frame_anns = split_frame_files(files)
    annotations = sorted(
        [a for a in frame_anns if isinstance(a, dict) and str(a.get("fileId") or "").strip() in live_ann_ids],
        key=lambda f: natural_sort_key(f.get("fileName", "")),
    )
    if not annotations:
        raise ValueError(f"No ANNOTATION frames found for sequence {seq_name}.")

    return seq_name, files, annotations


def _apply_object_transform_across_sequence(
    client,
    raw_file_item,
    tracking_ids,
    empty_id_msg,
    transform_builder,
    on_downloaded=None,
    on_frame_start=None,
):
    """Download all ANNOTATION frames, transform selected tracking_id objects, and write updates."""
    from ..bridge import BridgeError

    target_tids = {str(t).strip() for t in (tracking_ids or []) if str(t).strip() != ""}
    if not target_tids:
        raise ValueError(empty_id_msg)

    seq_name, files, annotations = _resolve_sequence_annotations(client, raw_file_item)
    transform_obj = transform_builder(files)

    downloaded = client.read_json_files(annotations)
    if on_downloaded is not None:
        on_downloaded(downloaded, target_tids)
    updated_frames = 0
    updated_objects = 0
    failed_frames = []
    count_updates = []

    for frame_num, (entry, frame_data, err) in enumerate(downloaded, start=1):
        fname = entry.get("fileName") or entry.get("fileId")
        if err is not None or not isinstance(frame_data, dict):
            failed_frames.append({"file": fname, "error": str(err or "Invalid frame JSON")})
            continue
        objs = extract_object_list(frame_data)
        if objs is None:
            continue
        if on_frame_start is not None:
            on_frame_start(entry, frame_num)

        frame_changed = False
        new_objs = []
        for obj_idx, obj in enumerate(objs):
            tid_str = "" if obj.get("tracking_id") is None else str(obj.get("tracking_id")).strip()
            if tid_str in target_tids:
                transformed, changed = transform_obj(obj, obj_idx)
                if changed:
                    frame_changed = True
                    updated_objects += 1
                    new_objs.append(transformed)
                    continue
            new_objs.append(obj)

        if frame_changed:
            new_frame = dict(frame_data)
            new_frame["object_list"] = new_objs
            try:
                client.write_json(entry["fileId"], new_frame)
                updated_frames += 1
                count_updates.append({"fileId": entry["fileId"], "objectCount": len(new_objs)})
            except BridgeError as exc:
                failed_frames.append({"file": fname, "error": str(exc)})

    if count_updates:
        client.send_object_counts(count_updates)

    return {
        "ok": len(failed_frames) == 0,
        "partial": bool(updated_frames and failed_frames),
        "sequence": seq_name,
        "updated_frames": updated_frames,
        "updated_objects": updated_objects,
        "failed_frames": failed_frames,
    }


def _compute_seeds_and_sync_sizes(
    numbered_frames,
    target_tids,
    calib_data,
    aliases,
    allowed_subs,
    hybrid_modes,
    pillar_modes,
):
    """Compute per-track continuity seeds and unified near-square sizes across full frames."""
    l2t = (calib_data or {}).get("lidar_to_target")
    track_entries = {}

    for _frame_num, frame_data in numbered_frames:
        for obj in extract_object_list(frame_data) or []:
            sub_raw = str(obj.get("sub_class") or "").strip().lower()
            sub_norm = normalize_sub_class(sub_raw, aliases)
            sub_key = sub_raw if sub_raw in ALL_HEADING_SUBS else sub_norm.lower()
            if allowed_subs is not None and sub_key not in allowed_subs:
                continue
            if sub_key not in (RECTANGLE_HEADING_SUBS | PILLAR_HEADING_SUBS):
                continue
            pose_lidar = obj.get("pose_in_lidar") or {}
            loc = pose_lidar.get("location")
            ori = pose_lidar.get("orientation")
            length = safe_float(obj.get("length"))
            width = safe_float(obj.get("width"))
            if not (loc and ori and len(ori) >= 4 and length is not None and width is not None):
                continue

            tid_raw = obj.get("tracking_id")
            tid_str = "" if tid_raw is None else str(tid_raw).strip()
            if tid_str not in target_tids:
                continue
            track_entries.setdefault(tid_str, []).append({
                "sub_key": sub_key,
                "ori": ori,
                "length": length,
                "width": width,
            })

    def _mode_for(tid_str, sub_key):
        if not tid_str:
            return None
        if sub_key in PILLAR_HEADING_SUBS:
            return pillar_modes.get(tid_str)
        if sub_key in HYBRID_SQUARE_TRACKING_SUBS:
            return hybrid_modes.get(tid_str)
        return None

    seeds = {}
    for tid_str, entries in track_entries.items():
        for e in entries:
            sub_key = e["sub_key"]
            ori = e["ori"]
            length, width = e["length"], e["width"]
            if _mode_for(tid_str, sub_key) == "pillar_square":
                candidates = [0.0, math.pi / 2.0, math.pi, -math.pi / 2.0]
                yaw_tol = SQUARE_YAW_TOL_DEG
            else:
                needs_swap = (length < width - RECT_AXIS_TOL_M) if sub_key == "bollard_square" else (length > width + RECT_AXIS_TOL_M)
                candidates = [math.pi / 2.0, -math.pi / 2.0] if needs_swap else [0.0, math.pi]
                yaw_tol = RECT_YAW_TOL_DEG
            valid_heads = []
            for u in candidates:
                hvec, yaw_deg = _target_head_vec_and_yaw(ori, u, l2t)
                if abs(yaw_deg) <= yaw_tol:
                    valid_heads.append(hvec)
            if len(valid_heads) == 1:
                seeds[tid_str] = valid_heads[0]
                break

    track_sync_size = {}
    for tid_str, entries in track_entries.items():
        if not any(_mode_for(tid_str, e["sub_key"]) == "pillar_square" for e in entries) or len(entries) < 2:
            continue
        prev_vec = seeds.get(tid_str)
        out_ls = []
        out_ws = []
        for e in entries:
            if _mode_for(tid_str, e["sub_key"]) != "pillar_square":
                continue
            cand_L, cand_W = e["length"], e["width"]
            delta_rad, _, swap_lw = _choose_pillar_square_candidate(e["ori"], l2t, prev_head_vec=prev_vec)
            if swap_lw and abs(cand_L - cand_W) > _EPS_DIM:
                cand_L, cand_W = cand_W, cand_L
            ori_out = _qnorm(_qmul(e["ori"], _qz(delta_rad)))
            prev_vec, _ = _target_head_vec_and_yaw(ori_out, 0.0, l2t)
            out_ls.append(cand_L)
            out_ws.append(cand_W)

        sync_tol = HEADING_SIZE_SYNC_TOL_M + 1e-9
        if out_ls and ((max(out_ls) - min(out_ls) > sync_tol) or (max(out_ws) - min(out_ws) > sync_tol)):
            med_L = statistics.median(out_ls)
            med_W = statistics.median(out_ws)
            side = round((med_L + med_W) / 2.0, 4)
            track_sync_size[tid_str] = (side, side)

    return seeds, track_sync_size, _mode_for


def _simulate_heading_pass(
    numbered_frames,
    target_tids,
    calib_data,
    aliases,
    allowed_subs,
    seeds,
    mode_for_fn,
    track_sync_size,
    obj_parallel_signs,
    frame_fam_majority,
):
    """Run one non-destructive heading alignment pass over original frames in memory."""
    l2t = (calib_data or {}).get("lidar_to_target")
    track_head = dict(seeds)
    sim_frames = []
    changed_frames = {}

    for frame_num, frame_data in numbered_frames:
        objs = extract_object_list(frame_data)
        if objs is None:
            sim_frames.append((frame_num, frame_data))
            continue

        frame_changed = False
        new_objs = []
        changed_count = 0
        for obj_idx, obj in enumerate(objs):
            tid_str = "" if obj.get("tracking_id") is None else str(obj.get("tracking_id")).strip()
            if tid_str in target_tids:
                sub_raw = str(obj.get("sub_class") or "").strip().lower()
                sub_norm = normalize_sub_class(sub_raw, aliases)
                sub_key = sub_raw if sub_raw in ALL_HEADING_SUBS else sub_norm.lower()
                fam = parallel_heading_family(sub_key)
                pref_par = obj_parallel_signs.get((frame_num, obj_idx))
                if pref_par is None and fam:
                    pref_par = frame_fam_majority.get((frame_num, fam))

                transformed, changed = align_object_heading(
                    obj,
                    calib_data,
                    aliases,
                    allowed_subs=allowed_subs,
                    prev_head_vec=track_head.get(tid_str),
                    force_pillar_mode=mode_for_fn(tid_str, sub_key),
                    sync_size=track_sync_size.get(tid_str),
                    preferred_parallel_sign=pref_par,
                )
                ori_out = (transformed.get("pose_in_lidar") or {}).get("orientation")
                if ori_out and len(ori_out) >= 4:
                    hvec, _ = _target_head_vec_and_yaw(ori_out, 0.0, l2t)
                    track_head[tid_str] = hvec
                if changed:
                    frame_changed = True
                    changed_count += 1
                    new_objs.append(transformed)
                    continue
            new_objs.append(obj)

        if frame_changed:
            new_frame = dict(frame_data)
            new_frame["object_list"] = new_objs
            sim_frames.append((frame_num, new_frame))
            changed_frames[frame_num] = (new_frame, changed_count)
        else:
            sim_frames.append((frame_num, frame_data))

    return sim_frames, changed_frames


def _resolve_component_target_sides(components, target_tids):
    """Decide unified (+1/-1) parallel side per component, honoring untouched non-target peers."""
    obj_signs = {}
    fam_majority = {}
    all_targets_aligned = True

    for comp in components:
        items = comp["items"]
        fam = comp["fam"]
        untouched = [it for it in items if it["tid"] not in target_tids]
        targeted = [it for it in items if it["tid"] in target_tids]

        comp_side = comp["target_side"]
        if untouched and targeted:
            u_left = [it for it in untouched if it["side"] > 0]
            u_right = [it for it in untouched if it["side"] < 0]
            if u_left and u_right:
                u_maj = _pick_parallel_majority_side(u_left, u_right, comp["seq_lr"])
                u_maj_items = u_left if u_maj > 0 else u_right
                if _has_forward_valid_item(u_maj_items):
                    comp_side = u_maj
                elif _has_forward_valid_item(untouched):
                    comp_side = -u_maj
            else:
                u_side = untouched[0]["side"]
                can_target_validate_u = any(
                    (it["side"] == u_side and abs(it["yaw_deg"]) <= RECT_YAW_TOL_DEG)
                    or (it["side"] != u_side and (180.0 - abs(it["yaw_deg"])) <= RECT_YAW_TOL_DEG)
                    for it in targeted
                )
                if _has_forward_valid_item(untouched) or can_target_validate_u or not any(
                    abs(it["yaw_deg"]) <= RECT_YAW_TOL_DEG for it in targeted
                ):
                    comp_side = u_side

        for it in items:
            obj_signs[it["obj_key"]] = comp_side
            fam_majority[(it["frame"], fam)] = comp_side
        for it in targeted:
            if it["side"] != comp_side:
                all_targets_aligned = False

    return obj_signs, fam_majority, all_targets_aligned


def fix_heading_across_sequence(client, raw_file_item, tracking_ids, aliases=None, scope="tracking"):
    """Apply multi-pass ToolOrg/Pillar/Parallel heading alignment across all Bridge annotation frames."""
    from ..bridge import BridgeError

    resolved_aliases = {} if aliases is None else aliases
    scope_norm = str(scope or "tracking").strip().lower()
    if scope_norm == "pillar":
        allowed_subs = PILLAR_HEADING_SUBS
    elif scope_norm == "all":
        allowed_subs = ALL_HEADING_SUBS
    else:
        allowed_subs = TRACKING_HEADING_SUBS

    target_tids = {str(t).strip() for t in (tracking_ids or []) if str(t).strip() != ""}
    if not target_tids:
        raise ValueError("Please select at least one tracking ID to align.")

    seq_info = {"seq_name": "", "seq_id": ""}
    if isinstance(raw_file_item, dict):
        rd = raw_file_item.get("data")
        if isinstance(rd, str):
            try:
                rd = json.loads(rd)
            except ValueError:
                rd = None
        if isinstance(rd, dict):
            pl = rd.get("payload") if isinstance(rd.get("payload"), dict) else rd
            seq_info["seq_id"] = str(pl.get("sequenceId") or "").strip()
            seq_info["seq_name"] = str(pl.get("sequenceName") or raw_file_item.get("name") or seq_info["seq_id"]).strip()
        elif raw_file_item.get("name"):
            seq_info["seq_name"] = str(raw_file_item.get("name")).strip()

    seq_name, files, annotations = _resolve_sequence_annotations(client, raw_file_item)
    calib_files = _find_calibration_entries(files)
    if not calib_files:
        avail = sorted(
            str(k)
            for k, v in (files or {}).items()
            if isinstance(v, list) and len(v) > 0
        )
        avail_keys = ", ".join(avail) if avail else "none"
        s_name = seq_info["seq_name"] or seq_name or "unknown"
        s_id = seq_info["seq_id"]
        seq_label = f"{s_name} ({s_id})" if (s_id and s_id != s_name) else s_name
        raise ValueError(
            f"CALIBRATION file is missing on Bridge for sequence {seq_label} "
            f"(available groups: {avail_keys}); heading auto-fix aborted to avoid "
            f"desyncing 2D camera bboxes and target poses."
        )
    try:
        calib_data = client.read_json(calib_files[0]["fileId"])
    except BridgeError as exc:
        raise ValueError(
            f"Failed to read CALIBRATION file from Bridge ({exc}); heading auto-fix aborted to avoid desyncing 2D camera bboxes and target poses."
        ) from exc
    if not isinstance(calib_data, dict):
        raise ValueError(
            "CALIBRATION JSON is invalid on Bridge for this sequence; heading auto-fix aborted."
        )

    downloaded = client.read_json_files(annotations)
    failed_frames = []
    entry_by_fnum = {}
    numbered_frames = []
    for frame_num, (entry, frame_data, err) in enumerate(downloaded, start=1):
        fname = entry.get("fileName") or entry.get("fileId")
        if err is not None or not isinstance(frame_data, dict):
            failed_frames.append({"file": fname, "error": str(err or "Invalid frame JSON")})
            continue
        entry_by_fnum[frame_num] = entry
        numbered_frames.append((frame_num, frame_data))

    hybrid_modes = _compute_hybrid_track_modes(numbered_frames, resolved_aliases, HYBRID_SQUARE_TRACKING_SUBS)
    pillar_modes = _compute_hybrid_track_modes(numbered_frames, resolved_aliases, PILLAR_HEADING_SUBS)
    seeds, track_sync_size, mode_for_fn = _compute_seeds_and_sync_sizes(
        numbered_frames,
        target_tids,
        calib_data,
        resolved_aliases,
        allowed_subs,
        hybrid_modes,
        pillar_modes,
    )

    # Pass 1: Resolve all shape/axis swaps (e.g. L>W -> L<=W) in memory so post-swap parallel orientations are known.
    cur_sim_frames, changed_frames = _simulate_heading_pass(
        numbered_frames,
        target_tids,
        calib_data,
        resolved_aliases,
        allowed_subs,
        seeds,
        mode_for_fn,
        track_sync_size,
        {},
        {},
    )

    # Pass 2 (+ convergence check): Plan connected parallel family sides on the post-swap sequence and re-solve from originals.
    for _pass_idx in range(2):
        _dsigns, _fmaj, components = compute_parallel_plan_with_components(
            cur_sim_frames,
            resolved_aliases,
            hybrid_track_modes=hybrid_modes,
            pillar_track_modes=pillar_modes,
        )
        obj_signs, fam_maj, converged = _resolve_component_target_sides(components, target_tids)
        if _pass_idx >= 1 and converged:
            break
        cur_sim_frames, changed_frames = _simulate_heading_pass(
            numbered_frames,
            target_tids,
            calib_data,
            resolved_aliases,
            allowed_subs,
            seeds,
            mode_for_fn,
            track_sync_size,
            obj_signs,
            fam_maj,
        )

    updated_frames = 0
    updated_objects = 0
    count_updates = []
    for frame_num, (new_frame, obj_cnt) in changed_frames.items():
        entry = entry_by_fnum[frame_num]
        fname = entry.get("fileName") or entry.get("fileId")
        try:
            client.write_json(entry["fileId"], new_frame)
            updated_frames += 1
            updated_objects += obj_cnt
            count_updates.append({"fileId": entry["fileId"], "objectCount": len(new_frame["object_list"])})
        except BridgeError as exc:
            failed_frames.append({"file": fname, "error": str(exc)})

    if count_updates:
        client.send_object_counts(count_updates)

    return {
        "ok": len(failed_frames) == 0,
        "partial": bool(updated_frames and failed_frames),
        "sequence": seq_name,
        "updated_frames": updated_frames,
        "updated_objects": updated_objects,
        "failed_frames": failed_frames,
    }


def zero_object_null_truncation(obj):
    """Set missing camera truncation (None) to 0 for front/rear/left/right cameras with a 2D bbox."""
    cams = obj.get("cameras")
    if not isinstance(cams, list):
        return obj, False

    changed = False
    new_cams = []
    for cam in cams:
        if (
            isinstance(cam, dict)
            and cam.get("name") in ("front", "rear", "left", "right")
            and cam.get("bbox") is not None
            and cam.get("truncation") is None
        ):
            ce = dict(cam)
            ce["truncation"] = 0
            new_cams.append(ce)
            changed = True
        else:
            new_cams.append(cam)

    if not changed:
        return obj, False

    updated = dict(obj)
    updated["cameras"] = new_cams
    return updated, True


def fix_tc_null_across_sequence(client, raw_file_item, tracking_ids):
    """Set truncation = 0 for tc_null cameras across all Bridge annotation frames for selected tracking IDs."""
    return _apply_object_transform_across_sequence(
        client,
        raw_file_item,
        tracking_ids,
        "Please select at least one tracking ID to set truncation = 0.",
        lambda _files: (lambda obj, _obj_idx=0: zero_object_null_truncation(obj)),
    )
