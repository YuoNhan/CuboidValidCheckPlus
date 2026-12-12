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
    extract_object_list,
    find_calibration_entries as _find_calibration_entries,
    natural_sort_key,
    qrot as _qrot,
    resolve_live_files_map,
    safe_float,
    split_frame_files,
)
from .ratio import normalize_sub_class
from .heading import (
    ALL_HEADING_SUBS,
    CIRCLE_HEADING_SUBS,
    HEADING_SIZE_SYNC_TOL_M,
    HYBRID_HEADING_SUBS,
    HYBRID_SQUARE_TRACKING_SUBS,
    PARALLEL_YAW_MAX_DEG,
    PARALLEL_YAW_MIN_DEG,
    PILLAR_HEADING_SUBS,
    RECT_AXIS_TOL_M,
    RECT_YAW_TOL_DEG,
    RECTANGLE_HEADING_SUBS,
    SQUARE_HEADING_SUBS,
    SQUARE_YAW_TOL_DEG,
    TRACKING_HEADING_SUBS,
    _euler_z_index,
    _is_pillar_near_square,
    _wrap_deg,
    parallel_heading_family,
    parallel_side_from_yaw,
)

_FAE = (math.sqrt(0.5), 0.0, 0.0, math.sqrt(0.5))
_HAE = (-_FAE[0], -_FAE[1], -_FAE[2], _FAE[3])
_EPS_ANG = 1e-6
_EPS_DIM = 1e-6


def _wrap_rad(rad: float) -> float:
    x = rad % (2.0 * math.pi)
    if x > math.pi:
        x -= 2.0 * math.pi
    elif x <= -math.pi:
        x += 2.0 * math.pi
    return x


def _qmul(a, b):
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return [
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
    ]


def _qconj(q):
    return [-q[0], -q[1], -q[2], q[3]]


def _qnorm(q):
    n = math.hypot(q[0], q[1], q[2], q[3])
    if n < 1e-12:
        return [0.0, 0.0, 0.0, 1.0]
    return [q[0] / n, q[1] / n, q[2] / n, q[3] / n]


def _qdot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]


def _qneg(q):
    return [-q[0], -q[1], -q[2], -q[3]]


def _q_align_sign(q, ref):
    return _qneg(q) if _qdot(q, ref) < 0.0 else list(q)


def _q_pos_w(q):
    return _qneg(q) if q[3] < 0.0 else list(q)


def _qz(theta: float):
    return [0.0, 0.0, math.sin(theta / 2.0), math.cos(theta / 2.0)]


def _mat3_to_quat(m):
    e, t, i, s, r, o, c, u, f = m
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


def _mat3_mul_vec(m, v):
    return [
        m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
        m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
        m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
    ]


def _quat_to_euler(q, order="EXYZ"):
    extrinsic = str(order or "EXYZ")[0].upper() == "E"
    axes = str(order or "EXYZ")[1:].lower()
    if not extrinsic:
        axes = axes[::-1]
    s = ord(axes[0]) - 120
    r = ord(axes[1]) - 120
    o = ord(axes[2]) - 120
    c = s == o
    if c:
        o = 3 - s - r
    u = int((s - r) * (r - o) * (o - s) // 2)
    if c:
        f, p, h, y = q[3], q[s], q[r], q[o] * u
    else:
        f, p, h, y = q[3] - q[r], q[s] + q[o] * u, q[r] + q[3], q[o] * u - q[s]
    g = 0 if extrinsic else 2
    v = 2 if extrinsic else 0
    w = [0.0, 0.0, 0.0]
    w[1] = 2.0 * math.atan2(math.hypot(h, y), math.hypot(f, p))
    if abs(w[1]) <= 1e-7:
        state = 1
    elif abs(w[1] - math.pi) <= 1e-7:
        state = 2
    else:
        state = 0
    b = math.atan2(p, f)
    t_ang = math.atan2(y, h)
    if state == 0:
        w[g] = b - t_ang
        w[v] = b + t_ang
    else:
        w[2] = 0.0
        w[0] = (2.0 * b) if state == 1 else (2.0 * t_ang * (-1.0 if extrinsic else 1.0))
    if not c:
        w[v] *= u
        w[1] -= math.pi / 2.0
    return [_wrap_rad(a) for a in w]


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


def _best_candidate_yaw(pos, quat, target_cfg, local_pt, candidates):
    """Exact Python port of ToolOrg `s0`: maximize world/target +X for candidates."""
    if not target_cfg:
        target_cfg = {
            "rotation": [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0],
            "translation": [0.0, 0.0, 0.0],
        }
    rot = target_cfg["rotation"]
    trans = target_cfg["translation"]
    base_rot = target_cfg.get("cuboid_base_rotation")

    def score(u):
        f = _qmul(quat, _qz(u))
        p = _qrot(f, local_pt)
        h = [p[0] + pos[0], p[1] + pos[1], p[2] + pos[2]]
        y = _mat3_mul_vec(rot, h)
        g = [y[0] + trans[0], y[1] + trans[1], y[2] + trans[2]]
        return _mat3_mul_vec(base_rot, g)[0] if base_rot else g[0]

    best_u = candidates[0]
    best_sc = score(best_u)
    for u in candidates[1:]:
        sc = score(u)
        if sc > best_sc:
            best_sc = sc
            best_u = u
    return _wrap_rad(best_u)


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
        par_cands = [
            it
            for it in evals
            if PARALLEL_YAW_MIN_DEG <= abs(it["yaw_deg"]) <= PARALLEL_YAW_MAX_DEG
        ]
        par_signs = {(1 if it["head_vec"][1] >= 0.0 else -1) for it in par_cands}
        if len(par_signs) >= 2:
            chosen = max(par_cands, key=lambda it: it["head_vec"][1] * preferred_parallel_sign)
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
        chosen = max(evals, key=lambda it: (round(it["sc_x"], 9), it["head_vec"][1]))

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
        chosen = max(evals, key=lambda it: (round(it["head_vec"][0], 9), it["head_vec"][1]))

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
    rot = l2c.get("rotation") or [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]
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
    if allowed_subs is not None and sub_key not in allowed_subs and not (
        sub_key == "bollard_u" and preferred_parallel_sign in (1, -1)
    ):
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
        delta_rad = _best_candidate_yaw(
            loc, ori, l2t, [new_L / 2.0, 0.0, 0.0], [0.0, math.pi / 2.0, math.pi, 3.0 * math.pi / 2.0]
        )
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
    elif sub_key in RECTANGLE_HEADING_SUBS or (sub_key == "bollard_u" and preferred_parallel_sign in (1, -1)):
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

    if abs(delta_rad) <= _EPS_ANG and not size_changed:
        return obj, False

    updated = copy.deepcopy(obj)
    updated["length"] = new_L
    updated["width"] = new_W
    new_quat = _q_align_sign(_qnorm(_qmul(ori, _qz(delta_rad))), ori)
    updated["pose_in_lidar"] = {"location": list(loc), "orientation": new_quat}

    if l2v:
        vp = _apply_rt(updated["pose_in_lidar"], l2v)
        prev_v = (obj.get("pose_in_vehicle") or {}).get("orientation")
        vp["orientation"] = _q_align_sign(vp["orientation"], prev_v) if prev_v else _q_pos_w(vp["orientation"])
        updated["pose_in_vehicle"] = vp

    if l2t:
        updated["pose_in_lidar_target"] = _to_target_pose(updated["pose_in_lidar"], l2t)
    elif isinstance(updated.get("pose_in_lidar_target"), dict):
        updated["pose_in_lidar_target"]["orientation"] = _quat_to_euler(
            new_quat, updated["pose_in_lidar_target"].get("order") or "EXYZ"
        )

    calib_cams = {
        c.get("name"): c
        for c in ((calib_data or {}).get("cameras") or [])
        if isinstance(c, dict) and c.get("name")
    }
    if calib_cams and isinstance(updated.get("cameras"), list):
        new_cams = []
        for cam_entry in updated["cameras"]:
            cname = cam_entry.get("name")
            ccal = calib_cams.get(cname)
            if not ccal:
                new_cams.append(cam_entry)
                continue
            l2c = ccal.get("lidar_to_camera") or {}
            cp = _apply_rt(updated["pose_in_lidar"], l2c)
            r = _qmul(_mat3_to_quat(l2c["rotation"]), _qmul(new_quat, _HAE))
            prev_c = (cam_entry.get("pose_in_camera") or {}).get("orientation")
            cp["orientation"] = _q_align_sign(r, prev_c) if prev_c else _q_pos_w(r)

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
    """Resolve sequence name, live Bridge file map, and sorted ANNOTATION entries."""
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

    if not seq_id and (not raw_files_map or not raw_files_map.get("ANNOTATION")):
        raise ValueError("No sequenceId or ANNOTATION file list found.")

    files = resolve_live_files_map(client, seq_id, raw_files_map)
    _, frame_anns = split_frame_files(files)
    annotations = sorted(
        frame_anns,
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

    for entry, frame_data, err in downloaded:
        fname = entry.get("fileName") or entry.get("fileId")
        if err is not None or not isinstance(frame_data, dict):
            failed_frames.append({"file": fname, "error": str(err or "Invalid frame JSON")})
            continue
        objs = extract_object_list(frame_data)
        if objs is None:
            continue
        if on_frame_start is not None:
            on_frame_start(entry)

        frame_changed = False
        new_objs = []
        for obj in objs:
            tid_str = "" if obj.get("tracking_id") is None else str(obj.get("tracking_id")).strip()
            if tid_str in target_tids:
                transformed, changed = transform_obj(obj)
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
        "ok": len(failed_frames) == 0 or updated_frames > 0,
        "sequence": seq_name,
        "updated_frames": updated_frames,
        "updated_objects": updated_objects,
        "failed_frames": failed_frames,
    }


def _choose_parallel_sign_from_counts(info, seq_lr_counts):
    """Pick +1 (Left) or -1 (Right) majority side with forward-validity check."""
    lc, rc, l_fwd, r_fwd = info
    if lc > rc:
        maj = 1
    elif rc > lc:
        maj = -1
    else:
        sl, sr = seq_lr_counts
        maj = 1 if sl >= sr else -1
    maj_fwd = l_fwd if maj > 0 else r_fwd
    opp_fwd = r_fwd if maj > 0 else l_fwd
    if not maj_fwd and opp_fwd:
        maj = -maj
    return maj


def _prepare_track_heading_plans(downloaded, target_tids, calib_data, aliases, allowed_subs):
    """Compute per-track head continuity seeds, pillar modes, synced sizes, and parallel-family majority."""
    l2t = (calib_data or {}).get("lidar_to_target")
    track_entries = {}
    frame_par_info = {}
    track_par_info = {}
    seq_par_counts = {}

    for entry, frame_data, err in downloaded:
        if err is not None or not isinstance(frame_data, dict):
            continue
        file_id = str((entry or {}).get("fileId") or "")
        for obj in extract_object_list(frame_data) or []:
            sub_raw = str(obj.get("sub_class") or "").strip().lower()
            sub_norm = normalize_sub_class(sub_raw, aliases)
            sub_key = sub_raw if sub_raw in ALL_HEADING_SUBS else sub_norm.lower()
            fam = parallel_heading_family(sub_key)
            is_bollard_u_par = fam == "BOLLARD_U"
            if allowed_subs is not None and sub_key not in allowed_subs and not is_bollard_u_par:
                continue
            if sub_key not in (RECTANGLE_HEADING_SUBS | PILLAR_HEADING_SUBS) and not is_bollard_u_par:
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

            if fam:
                _, yaw_deg = _target_head_vec_and_yaw(ori, 0.0, l2t)
                side = parallel_side_from_yaw(yaw_deg)
                if side != 0:
                    is_fwd = abs(yaw_deg) <= RECT_YAW_TOL_DEG
                    fc = frame_par_info.setdefault((file_id, fam), [0, 0, False, False])
                    fc[0 if side > 0 else 1] += 1
                    if is_fwd:
                        fc[2 if side > 0 else 3] = True
                    sc = seq_par_counts.setdefault(fam, [0, 0])
                    sc[0 if side > 0 else 1] += 1
                    if tid_str and tid_str != "-1":
                        tc = track_par_info.setdefault((tid_str, fam), [0, 0, False, False])
                        tc[0 if side > 0 else 1] += 1
                        if is_fwd:
                            tc[2 if side > 0 else 3] = True

            if is_bollard_u_par and (allowed_subs is not None and sub_key not in allowed_subs):
                continue
            if tid_str not in target_tids:
                continue
            track_entries.setdefault(tid_str, []).append({
                "sub_key": sub_key,
                "loc": loc,
                "ori": ori,
                "length": length,
                "width": width,
            })

    frame_parallel_signs = {}
    for (file_id, fam), info in frame_par_info.items():
        if info[0] > 0 and info[1] > 0:
            frame_parallel_signs[(file_id, fam)] = _choose_parallel_sign_from_counts(
                info, seq_par_counts.get(fam, (0, 0))
            )

    track_parallel_signs = {}
    for (tid_str, fam), info in track_par_info.items():
        if info[0] > 0 and info[1] > 0:
            track_parallel_signs[tid_str] = _choose_parallel_sign_from_counts(
                info, seq_par_counts.get(fam, (0, 0))
            )

    track_modes = {}
    for tid_str, entries in track_entries.items():
        if any(e["sub_key"] in HYBRID_HEADING_SUBS for e in entries):
            med_short = statistics.median(min(e["length"], e["width"]) for e in entries)
            med_long = statistics.median(max(e["length"], e["width"]) for e in entries)
            track_modes[tid_str] = "pillar_square" if _is_pillar_near_square(med_short, med_long) else "pillar_rect"

    seeds = {}
    for tid_str, entries in track_entries.items():
        for e in entries:
            sub_key = e["sub_key"]
            ori = e["ori"]
            length, width = e["length"], e["width"]
            if sub_key in HYBRID_HEADING_SUBS and track_modes.get(tid_str) == "pillar_square":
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
        if track_modes.get(tid_str) != "pillar_square" or len(entries) < 2:
            continue
        prev_vec = seeds.get(tid_str)
        out_ls = []
        out_ws = []
        for e in entries:
            cand_L, cand_W = e["length"], e["width"]
            delta_rad, _, swap_lw = _choose_pillar_square_candidate(e["ori"], l2t, prev_head_vec=prev_vec)
            if swap_lw and abs(cand_L - cand_W) > _EPS_DIM:
                cand_L, cand_W = cand_W, cand_L
            ori_out = _qnorm(_qmul(e["ori"], _qz(delta_rad)))
            prev_vec, _ = _target_head_vec_and_yaw(ori_out, 0.0, l2t)
            out_ls.append(cand_L)
            out_ws.append(cand_W)

        sync_tol = HEADING_SIZE_SYNC_TOL_M + 1e-9
        if (max(out_ls) - min(out_ls) > sync_tol) or (max(out_ws) - min(out_ws) > sync_tol):
            med_L = statistics.median(out_ls)
            med_W = statistics.median(out_ws)
            side = round((med_L + med_W) / 2.0, 4)
            track_sync_size[tid_str] = (side, side)

    return seeds, track_modes, track_sync_size, frame_parallel_signs, track_parallel_signs


def fix_heading_across_sequence(client, raw_file_item, tracking_ids, aliases=None, scope="tracking"):
    """Apply ToolOrg/Pillar heading alignment across all Bridge annotation frames for selected tracking IDs."""
    from ..bridge import BridgeError

    resolved_aliases = {} if aliases is None else aliases
    scope_norm = str(scope or "tracking").strip().lower()
    if scope_norm == "pillar":
        allowed_subs = PILLAR_HEADING_SUBS
    elif scope_norm == "all":
        allowed_subs = ALL_HEADING_SUBS
    else:
        allowed_subs = TRACKING_HEADING_SUBS

    state = {
        "calib": None,
        "track_head": {},
        "track_mode": {},
        "track_sync_size": {},
        "frame_parallel_signs": {},
        "track_parallel_signs": {},
        "current_file_id": "",
    }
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

    def _build_transform(files):
        calib_files = _find_calibration_entries(files)
        if not calib_files:
            avail = sorted(
                str(k)
                for k, v in (files or {}).items()
                if isinstance(v, list) and len(v) > 0
            )
            avail_keys = ", ".join(avail) if avail else "none"
            s_name = seq_info["seq_name"] or "unknown"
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
        state["calib"] = calib_data
        l2t = calib_data.get("lidar_to_target")

        def _transform(obj):
            tid_str = "" if obj.get("tracking_id") is None else str(obj.get("tracking_id")).strip()
            prev_vec = state["track_head"].get(tid_str) if tid_str else None
            sub_raw = str(obj.get("sub_class") or "").strip().lower()
            sub_norm = normalize_sub_class(sub_raw, resolved_aliases)
            sub_key = sub_raw if sub_raw in ALL_HEADING_SUBS else sub_norm.lower()
            fam = parallel_heading_family(sub_key)
            pref_par = (
                state["frame_parallel_signs"].get((state["current_file_id"], fam))
                if fam
                else None
            )
            if pref_par is None and tid_str:
                pref_par = state["track_parallel_signs"].get(tid_str)
            transformed, changed = align_object_heading(
                obj,
                calib_data,
                resolved_aliases,
                allowed_subs=allowed_subs,
                prev_head_vec=prev_vec,
                force_pillar_mode=state["track_mode"].get(tid_str) if tid_str else None,
                sync_size=state["track_sync_size"].get(tid_str) if tid_str else None,
                preferred_parallel_sign=pref_par,
            )
            if tid_str:
                ori_out = (transformed.get("pose_in_lidar") or {}).get("orientation")
                if ori_out and len(ori_out) >= 4:
                    hvec, _ = _target_head_vec_and_yaw(ori_out, 0.0, l2t)
                    state["track_head"][tid_str] = hvec
            return transformed, changed

        return _transform

    def _on_downloaded(downloaded, target_tids):
        seeds, track_modes, track_sync_size, frame_parallel_signs, track_parallel_signs = _prepare_track_heading_plans(
            downloaded, target_tids, state["calib"], resolved_aliases, allowed_subs
        )
        state["track_head"].update(seeds)
        state["track_mode"].update(track_modes)
        state["track_sync_size"].update(track_sync_size)
        state["frame_parallel_signs"].update(frame_parallel_signs)
        state["track_parallel_signs"].update(track_parallel_signs)

    def _on_frame_start(entry):
        state["current_file_id"] = str((entry or {}).get("fileId") or "")

    return _apply_object_transform_across_sequence(
        client,
        raw_file_item,
        tracking_ids,
        "Please select at least one tracking ID to align.",
        _build_transform,
        on_downloaded=_on_downloaded,
        on_frame_start=_on_frame_start,
    )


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
        lambda _files: zero_object_null_truncation,
    )
