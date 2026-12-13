"""Occlusion validation — raycast cuboid-to-cuboid occlusion vs labeled oc.

Definitions:
    occluded_ratio = (silhouette area covered by closer cuboids) / (own silhouette area)
    Levels match truncation: 0: 0~5%, 1: 5~20%, 2: 20~50%, 3: 50~80%, 4: 80~100%.
    - Own silhouette is clipped to the image rectangle and outside the ego mask.
    - Occluder candidates = all other cuboids in the frame (except barrier arms).
    - Cabin glass counts as occluding (vehicles are modeled as solid lower body + cabin).
"""

import math
import threading
from collections import OrderedDict
from pathlib import Path

import numpy as np

# ---------------------------------------------------------------------- Constants
IMAGE_SIZE = (1824, 1536)                        # Fixed image size (width, height)
IMAGE_SHAPE = (IMAGE_SIZE[1], IMAGE_SIZE[0], 3)
TC_EDGES = (0.05, 0.20, 0.50, 0.80)              # Level boundaries
FACE_GRID = 14
THETA_EXT_MAX = math.radians(150.0)
CAMERA_NUM = {"front": 1, "rear": 2, "left": 3, "right": 4}

CLEARANCE_M = 0.15
VEHICLE_CLASSES = ("suv", "sedan", "compact", "van", "truck", "bus", "special", "unknown_vehicle")
OCC_SCALE = 0.4
ROI_MARGIN_PX = 3
THETA_SKIP_MARGIN = math.radians(20.0)
VEHICLE_PROFILE = {                              # (cabin length, lower body height, cabin width) ratios
    "sedan": (0.50, 0.55, 0.85), "compact": (0.55, 0.55, 0.85),
    "suv": (0.65, 0.60, 0.88), "unknown_vehicle": (0.60, 0.58, 0.87), "special": (0.65, 0.60, 0.88),
    "van": (0.80, 0.70, 0.92),
}
NON_OCCLUDER_CLASSES = ("close_bar", "open_bar", "moving_bar")
TWO_WHEEL_WIDTH = {"motorcycle": 0.40, "bicycle": 0.30, "unknown_cycle": 0.30}
LOW_OBJ_H = 0.30
LOW_SHRINK_M = 0.30
LOW_DEPTH_MARGIN = 1.0
LOW_RATIO_MIN = 0.95
NONVEH_DEPTH_MARGIN = 0.30                       # Depth margin for non-vehicle targets against vehicles
FOOTPRINT_MARGIN = 0.10
MIN_OWN_PX = 40

LABEL_LOW_MAX = 0
CRITICAL_RATIO = 0.80
GENERAL_HIGH_RATIO = 0.80
GENERAL_LOW_RATIO = 0.05

# ---- Fast sure mode (no PCD; only high-confidence under-occlusion by solid objects)
SURE_LABEL_MAX = 0
SURE_RATIO = 0.95
SURE_TOP_SHARE = 0.60            # Single top occluder must cover at least this share
SURE_MIN_OWN_PX = 150            # Minimum visible pixels at OCC_SCALE(0.4)
SURE_SCALE = 0.25                # Coarser ray grid for fast mode
SURE_OCCLUDER_CLASSES = VEHICLE_CLASSES + ("pillar", "pillar_circle", "pillar_unknown", "unknown_pillar",
                                           "parking_gate_body")


def tc_from_ratio(ratio):
    for tc, edge in enumerate(TC_EDGES):
        if ratio < edge:
            return tc
    return 4


# ---------------------------------------------------------------------- Camera Model
def quat_to_R(q):
    """Convert quaternion [qx, qy, qz, qw] to 3x3 rotation matrix."""
    x, y, z, w = [float(v) for v in q]
    n = math.sqrt(x * x + y * y + z * z + w * w)
    if n < 1e-12:
        return np.eye(3)
    x, y, z, w = x / n, y / n, z / n, w / n
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ], dtype=np.float64)


def cameras_from_calib(calib):
    """Convert validation.build_calib() output into camera parameter dicts."""
    num_to_name = {"camera%d" % k: n for n, k in CAMERA_NUM.items()}
    cams = {}
    for key, c in (calib or {}).items():
        name = key if key in CAMERA_NUM else num_to_name.get(str(key).lower())
        if name is None:
            continue
        it, ex = c.get("intrinsic") or {}, c.get("lidar_to_camera") or {}
        if not it or not ex:
            continue
        dist = it.get("distortion") or {}
        src = c.get("src_size")
        if isinstance(src, (list, tuple)) and len(src) >= 2:
            try:
                sz = [int(src[0]), int(src[1])]
            except (TypeError, ValueError):
                sz = list(IMAGE_SIZE)
        else:
            sz = list(IMAGE_SIZE)
        cams[name] = {
            "name": name,
            "R": np.asarray(ex["rotation"], dtype=np.float64).reshape(3, 3),
            "t": np.asarray(ex["translation"], dtype=np.float64).reshape(3),
            "Mu": float(it["Mu"]), "Mv": float(it["Mv"]), "U0": float(it["U0"]), "V0": float(it["V0"]),
            "skew": float(it.get("skew", 0.0)),
            "K": [float(dist.get("K%d" % i, 0.0)) for i in range(1, 6)],
            "size": sz,
        }
    return cams


def _rd_poly(theta, K):
    t2 = theta * theta
    return theta * (K[0] + t2 * (K[1] + t2 * (K[2] + t2 * (K[3] + t2 * K[4]))))


def theta_limit(cam):
    th = np.linspace(0.01, math.pi, 3000)
    bad = np.flatnonzero(np.diff(_rd_poly(th, cam["K"])) <= 0)
    return float(th[bad[0]]) if len(bad) else math.pi


def _rd_slope_beyond(cam, lim):
    a = 0.8 * lim
    return max((_rd_poly(lim, cam["K"]) - _rd_poly(a, cam["K"])) / max(lim - a, 1e-9), 1e-6)


def project_ext(points_lidar, cam, lim):
    """Project points beyond theta_limit linearly for ROI estimation."""
    p = np.asarray(points_lidar, dtype=np.float64).reshape(-1, 3) @ cam["R"].T + cam["t"]
    x, y, z = p[:, 0], p[:, 1], p[:, 2]
    r = np.hypot(x, y)
    theta = np.minimum(np.arctan2(r, z), THETA_EXT_MAX)
    r_d = _rd_poly(np.minimum(theta, lim), cam["K"]) + np.maximum(theta - lim, 0.0) * _rd_slope_beyond(cam, lim)
    safe = np.where(r < 1e-9, 1e-9, r)
    xd, yd = r_d * x / safe, r_d * y / safe
    return np.stack([cam["Mu"] * xd + cam["skew"] * yd + cam["U0"], cam["Mv"] * yd + cam["V0"]], axis=1)


def _cam_theta(points, cam):
    p = np.asarray(points, dtype=np.float64).reshape(-1, 3) @ cam["R"].T + cam["t"]
    return np.arctan2(np.hypot(p[:, 0], p[:, 1]), p[:, 2])


class Lens:
    """Image rectangle, calibration offset, and lens theta limit."""

    def __init__(self, cam, image_shape=IMAGE_SHAPE):
        ih, iw = image_shape[:2]
        sw, sh = cam["size"][:2]
        self.iw, self.ih = int(iw), int(ih)
        self.offx = (float(sw) - iw) / 2.0
        self.offy = (float(sh) - ih) / 2.0
        self.theta_limit = theta_limit(cam)


def load_masks(mask_dir):
    """Load per-camera ego masks from PNGs -> {cam_name: bool (H,W)}. Non-black pixels = masked."""
    masks = {}
    mask_dir = Path(mask_dir)
    if not mask_dir.exists():
        return masks
    import cv2
    for p in sorted(mask_dir.glob("*.png")):
        low = p.name.lower()
        name = next((n for n, k in CAMERA_NUM.items() if "camera%d" % k in low or n in low), None)
        if name is None or name in masks:
            continue
        img = cv2.imdecode(np.fromfile(str(p), dtype=np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            continue
        cut = (img > 0).all(axis=2)
        w, h = IMAGE_SIZE
        if cut.shape != (h, w):
            cut = cv2.resize(cut.astype(np.uint8), (w, h), interpolation=cv2.INTER_NEAREST).astype(bool)
        masks[name] = cut
    return masks


# ---------------------------------------------------------------------- Ray Casting
_GRID_CACHE = OrderedDict()
_GRID_CACHE_MAX = 24
_MASK_RESIZE_CACHE = OrderedDict()
_MASK_RESIZE_CACHE_MAX = 16
_GRID_CACHE_LOCK = threading.Lock()


def _build_unit_face_pts():
    t = np.linspace(-1.0, 1.0, FACE_GRID + 1)
    a, b = np.meshgrid(t, t)
    a, b = a.ravel(), b.ravel()
    local = []
    for axis in range(3):
        o1, o2 = [k for k in range(3) if k != axis]
        for sgn in (-1.0, 1.0):
            p = np.zeros((len(a), 3), dtype=np.float64)
            p[:, axis] = sgn
            p[:, o1] = a
            p[:, o2] = b
            local.append(p)
    return np.vstack(local)


_UNIT_FACE_PTS = _build_unit_face_pts()


def clear_cache():
    # Bound LRU cache sizes instead of letting float64 grids grow unconstrained.
    with _GRID_CACHE_LOCK:
        while len(_GRID_CACHE) > _GRID_CACHE_MAX:
            _GRID_CACHE.popitem(last=False)
        while len(_MASK_RESIZE_CACHE) > _MASK_RESIZE_CACHE_MAX:
            _MASK_RESIZE_CACHE.popitem(last=False)


def ray_grid(cam, image_shape=IMAGE_SHAPE, scale=OCC_SCALE):
    key = (cam["name"], float(cam["U0"]), float(cam["V0"]), float(cam["Mu"]),
           tuple(np.round(cam["t"], 6)), tuple(np.round(cam["R"].ravel(), 6)), tuple(image_shape[:2]), scale)
    with _GRID_CACHE_LOCK:
        hit = _GRID_CACHE.get(key)
        if hit is not None:
            _GRID_CACHE.move_to_end(key)
            return hit
    lens = Lens(cam, image_shape)
    W, H = max(1, int(round(lens.iw * scale))), max(1, int(round(lens.ih * scale)))
    u, v = np.meshgrid((np.arange(W) + 0.5) / scale + lens.offx, (np.arange(H) + 0.5) / scale + lens.offy)
    yd = (v - cam["V0"]) / cam["Mv"]
    xd = (u - cam["U0"] - cam["skew"] * yd) / cam["Mu"]
    rd = np.hypot(xd, yd)
    th_tab = np.linspace(0.0, lens.theta_limit, 4000)
    rd_tab = _rd_poly(th_tab, cam["K"])
    theta = np.interp(rd, rd_tab, th_tab)
    phi = np.arctan2(yd, xd)
    st = np.sin(theta)
    d_cam = np.stack([st * np.cos(phi), st * np.sin(phi), np.cos(theta)], axis=-1)
    grid = {
        "dirs": (d_cam @ cam["R"]).astype(np.float32),
        "valid": rd <= rd_tab[-1],
        "origin": -cam["R"].T @ cam["t"],
        "W": W,
        "H": H,
        "lens": lens,
        "scale": scale,
    }
    with _GRID_CACHE_LOCK:
        _GRID_CACHE[key] = grid
        _GRID_CACHE.move_to_end(key)
        while len(_GRID_CACHE) > _GRID_CACHE_MAX:
            _GRID_CACHE.popitem(last=False)
    return grid


def box_params(obj, clearance_m=0.0, shrink_m=0.0):
    loc = np.asarray(obj["pose_in_lidar"]["location"], dtype=np.float64).copy()
    h = float(obj["height"])
    if 0 < clearance_m < h:
        loc[2] += clearance_m                                     # location.z is bottom center
        h -= clearance_m
    center = loc.copy()
    center[2] += h / 2.0
    half = np.array([max(0.05, float(obj["length"]) / 2.0 - shrink_m),
                     max(0.05, float(obj["width"]) / 2.0 - shrink_m), h / 2.0])
    return center, quat_to_R(obj["pose_in_lidar"]["orientation"]), half


def vehicle_boxes(obj, clearance_m=0.0, shrink_m=0.0):
    prof = VEHICLE_PROFILE.get(obj.get("sub_class"))
    full = box_params(obj, clearance_m, shrink_m)
    if prof is None:
        return [full]
    cab_l, body_h, cab_w = prof
    c, Rb, half = full
    H = float(obj["height"])
    bottom = float(obj["pose_in_lidar"]["location"][2])
    z0 = bottom + (clearance_m if 0 < clearance_m < H else 0.0)
    z1, z2 = bottom + body_h * H, bottom + H
    boxes = []
    if z1 > z0:
        bc = c.copy()
        bc[2] = (z0 + z1) / 2.0
        boxes.append((bc, Rb, np.array([half[0], half[1], (z1 - z0) / 2.0])))
    cc = c.copy()
    cc[2] = (z1 + z2) / 2.0
    boxes.append((cc, Rb, np.array([half[0] * cab_l, half[1] * cab_w, (z2 - z1) / 2.0])))
    return boxes


def occluder_boxes(obj, clearance_m=0.0, shrink_m=0.0):
    cls = obj.get("sub_class")
    if cls in VEHICLE_CLASSES:
        return vehicle_boxes(obj, clearance_m, shrink_m)
    c, Rb, half = box_params(obj)
    if cls in TWO_WHEEL_WIDTH:
        half = half.copy()
        half[1] *= TWO_WHEEL_WIDTH[cls]
    return [(c, Rb, half)]


def object_roi(center, Rb, half, cam, grid):
    pts = (_UNIT_FACE_PTS * half) @ Rb.T + center
    th = _cam_theta(pts, cam)
    lens = grid["lens"]
    if th.min() > lens.theta_limit + THETA_SKIP_MARGIN:
        return None
    use = th <= THETA_EXT_MAX
    if not use.any():
        return None
    uv = project_ext(pts[use], cam, lens.theta_limit)
    s = grid["scale"]
    x, y = (uv[:, 0] - lens.offx) * s, (uv[:, 1] - lens.offy) * s
    x0 = int(max(0, math.floor(np.nanmin(x)) - ROI_MARGIN_PX))
    x1 = int(min(grid["W"], math.ceil(np.nanmax(x)) + ROI_MARGIN_PX + 1))
    y0 = int(max(0, math.floor(np.nanmin(y)) - ROI_MARGIN_PX))
    y1 = int(min(grid["H"], math.ceil(np.nanmax(y)) + ROI_MARGIN_PX + 1))
    if x1 <= x0 or y1 <= y0:
        return None
    return y0, y1, x0, x1


def raycast_box(center, Rb, half, grid, roi):
    y0, y1, x0, x1 = roi
    d = grid["dirs"][y0:y1, x0:x1] @ np.asarray(Rb, dtype=np.float32)
    o = np.asarray(Rb.T @ (grid["origin"] - center), dtype=np.float32)
    h = np.asarray(half, dtype=np.float32)
    with np.errstate(divide="ignore", invalid="ignore", over="ignore"):
        inv = 1.0 / np.where(np.abs(d) < 1e-12, 1e-12, d)
        t1 = (-h - o) * inv
        t2 = (h - o) * inv
    tmin = np.minimum(t1, t2).max(axis=-1)
    tmax = np.maximum(t1, t2).min(axis=-1)
    hit = (tmax >= np.maximum(tmin, 0.0)) & grid["valid"][y0:y1, x0:x1]
    return hit, np.where(hit, np.maximum(tmin, 0.0), np.inf).astype(np.float32)


def footprints_overlap(box_a, box_b, margin=FOOTPRINT_MARGIN):
    def rect(box):
        c, R, h = box
        ax = R[:2, 0] / (np.linalg.norm(R[:2, 0]) or 1.0)
        ay = R[:2, 1] / (np.linalg.norm(R[:2, 1]) or 1.0)
        return c[:2], (ax, ay), (h[0] + margin, h[1] + margin)
    ca, axa, ha = rect(box_a)
    cb, axb, hb = rect(box_b)
    d = cb - ca
    for ax in axa + axb:
        ra = sum(abs(np.dot(ax, u)) * e for u, e in zip(axa, ha))
        rb = sum(abs(np.dot(ax, u)) * e for u, e in zip(axb, hb))
        if abs(np.dot(d, ax)) > ra + rb:
            return False
    return True


def mask_canvas(mask_cut, grid, cam_name=""):
    if mask_cut is None:
        return np.zeros((grid["H"], grid["W"]), dtype=bool)
    mkey = (cam_name, id(mask_cut), grid["W"], grid["H"])
    with _GRID_CACHE_LOCK:
        cached = _MASK_RESIZE_CACHE.get(mkey)
        if cached is not None:
            _MASK_RESIZE_CACHE.move_to_end(mkey)
            return cached
    import cv2
    resized = cv2.resize(mask_cut.astype(np.uint8), (grid["W"], grid["H"]), interpolation=cv2.INTER_NEAREST).astype(bool)
    with _GRID_CACHE_LOCK:
        _MASK_RESIZE_CACHE[mkey] = resized
        _MASK_RESIZE_CACHE.move_to_end(mkey)
        while len(_MASK_RESIZE_CACHE) > _MASK_RESIZE_CACHE_MAX:
            _MASK_RESIZE_CACHE.popitem(last=False)
    return resized


def _trace_boxes(boxes, cam, grid):
    rois = [r for r in (object_roi(c, R, h, cam, grid) for c, R, h in boxes) if r is not None]
    if not rois:
        return None
    roi = (min(r[0] for r in rois), max(r[1] for r in rois), min(r[2] for r in rois), max(r[3] for r in rois))
    hit = depth = None
    for c, R, h in boxes:
        bh, bd = raycast_box(c, R, h, grid, roi)
        hit, depth = (bh, bd) if hit is None else (hit | bh, np.minimum(depth, bd))
    return (roi, hit, depth) if hit.any() else None


def precompute_frame(objs, cam_name, cams, masks=None, image_shape=IMAGE_SHAPE, scale=OCC_SCALE):
    """Precompute ray-cast depth maps for all objects in a frame for one camera."""
    cam = cams[cam_name]
    grid = ray_grid(cam, image_shape, scale)
    cut = mask_canvas((masks or {}).get(cam_name), grid, cam_name)
    items = {}
    for obj_idx, obj in enumerate(objs):
        try:
            box = box_params(obj)
        except (KeyError, TypeError, ValueError):
            continue
        is_vehicle = obj.get("sub_class") in VEHICLE_CLASSES
        self_t = _trace_boxes([box], cam, grid)
        if obj.get("sub_class") in NON_OCCLUDER_CLASSES:
            occ_t = occ_l = None
        elif is_vehicle:
            occ_t = _trace_boxes(occluder_boxes(obj, CLEARANCE_M), cam, grid)
            occ_l = _trace_boxes(occluder_boxes(obj, CLEARANCE_M, LOW_SHRINK_M), cam, grid)
        elif obj.get("sub_class") in TWO_WHEEL_WIDTH:
            occ_t = occ_l = _trace_boxes(occluder_boxes(obj), cam, grid)
        else:
            occ_t = occ_l = self_t
        items[obj_idx] = {"obj": obj, "self": self_t, "occ": occ_t, "occ_low": occ_l, "box": box}
    return {"grid": grid, "cut": cut, "items": items}


def _accumulate(me, target_key, pre, own, depth, roi, key, margin, skip_footprint):
    y0, y1, x0, x1 = roi
    occluded = np.zeros_like(own)
    contrib, skipped = [], []
    for item_key, other in pre["items"].items():
        if item_key == target_key or other[key] is None:
            continue
        if skip_footprint and footprints_overlap(me["box"], other["box"]):
            skipped.append(other["obj"].get("tracking_id"))
            continue
        (oy0, oy1, ox0, ox1), ohit, odepth = other[key]
        iy0, iy1, ix0, ix1 = max(y0, oy0), min(y1, oy1), max(x0, ox0), min(x1, ox1)
        if iy1 <= iy0 or ix1 <= ix0:
            continue
        a = (slice(iy0 - y0, iy1 - y0), slice(ix0 - x0, ix1 - x0))
        b = (slice(iy0 - oy0, iy1 - oy0), slice(ix0 - ox0, ix1 - ox0))
        nearer = own[a] & ohit[b] & (odepth[b] < depth[a] - margin) & ~occluded[a]
        n = int(nearer.sum())
        if n:
            occluded[a] |= nearer
            contrib.append((other["obj"], n))
    contrib.sort(key=lambda t: -t[1])
    return occluded, contrib, skipped


def occlusion_from_precomputed(target_key, pre):
    """Compute occluded silhouette ratio for target key (obj_idx); return None if invisible."""
    me = pre["items"].get(target_key)
    if me is None or me["self"] is None:
        return None
    roi, hit, depth = me["self"]
    y0, y1, x0, x1 = roi
    own = hit & ~pre["cut"][y0:y1, x0:x1]
    own_total = int(own.sum())
    if own_total == 0:
        return None
    low = float(me["obj"]["height"]) <= LOW_OBJ_H
    is_veh = me["obj"].get("sub_class") in VEHICLE_CLASSES
    key = "occ" if is_veh else "occ_low"
    occluded, contrib, skipped = _accumulate(me, target_key, pre, own, depth, roi, key,
                                             LOW_DEPTH_MARGIN if low else (0.0 if is_veh else NONVEH_DEPTH_MARGIN), low)
    ratio = float(occluded.sum()) / own_total
    ratio_loose, occ_l = ratio, occluded
    if not is_veh:
        occ_l, _, _ = _accumulate(me, target_key, pre, own, depth, roi, "occ", 0.0, low)
        ratio_loose = float(occ_l.sum()) / own_total
    return {
        "ratio": ratio, "ratio_loose": ratio_loose, "oc": tc_from_ratio(ratio), "own_px": own_total, "low": low,
        "roi": roi, "own": own, "occluded": occluded, "occluded_loose": occ_l, "grid": pre["grid"],
        "top_occluder": contrib[0][0] if contrib else None,
        "occluders": [(o.get("tracking_id"), o.get("sub_class"), n) for o, n in contrib],
        "footprint_skipped": skipped,
    }


def precompute_sure(objs, cam_name, cams, targets, masks=None, image_shape=IMAGE_SHAPE, scale=SURE_SCALE):
    """Lightweight precomputation for fast sure mode (targets = set of obj_idx or tracking_id)."""
    cam = cams[cam_name]
    grid = ray_grid(cam, image_shape, scale)
    cut = mask_canvas((masks or {}).get(cam_name), grid, cam_name)
    items = {}
    need_low = any(
        str(o.get("sub_class") or "").lower() not in VEHICLE_CLASSES
        for i, o in enumerate(objs)
        if i in targets or o.get("tracking_id") in targets
    )

    for obj_idx, obj in enumerate(objs):
        try:
            box = box_params(obj)
        except (KeyError, TypeError, ValueError):
            continue
        tid = obj.get("tracking_id")
        sub = str(obj.get("sub_class") or "").lower()
        is_target = (obj_idx in targets) or (tid in targets)
        solid = sub in SURE_OCCLUDER_CLASSES
        if not (is_target or solid):
            continue
        self_t = _trace_boxes([box], cam, grid) if (is_target or (solid and sub not in VEHICLE_CLASSES)) else None
        occ_t = occ_l = None
        if solid:
            if sub in VEHICLE_CLASSES:
                occ_t = _trace_boxes(occluder_boxes(obj, CLEARANCE_M), cam, grid)
                occ_l = _trace_boxes(occluder_boxes(obj, CLEARANCE_M, LOW_SHRINK_M), cam, grid) if need_low else None
            else:
                occ_t = occ_l = self_t
        items[obj_idx] = {"obj": obj, "self": self_t if is_target else None, "occ": occ_t, "occ_low": occ_l, "box": box}
    return {"grid": grid, "cut": cut, "items": items}


def classify_sure(existing, r, self_cls):
    """Fast sure mode classifier — returns 'sure' or None."""
    sc = (r.get("grid") or {}).get("scale", OCC_SCALE)
    if existing is None or r["own_px"] < SURE_MIN_OWN_PX * (sc / OCC_SCALE) ** 2 or r["low"]:
        return None
    try:
        label = int(existing)
    except (TypeError, ValueError):
        return None
    if label > SURE_LABEL_MAX or r["ratio"] < SURE_RATIO:
        return None
    top = r["top_occluder"]
    if not top or str(top.get("sub_class") or "").lower() not in SURE_OCCLUDER_CLASSES:
        return None
    top_n = r["occluders"][0][2] if r["occluders"] else 0
    if top_n < SURE_TOP_SHARE * r["own_px"]:
        return None
    return "sure"


def classify(existing, r, self_cls):
    """Classify 0 <-> 4 occlusion discrepancy: 'critical' / 'under' / 'over' / None."""
    if r["own_px"] < MIN_OWN_PX:
        return None
    label = existing if existing is not None else -1
    top = r["top_occluder"]
    occ_cls = top.get("sub_class") if top else None
    ratio = r["ratio"]
    if self_cls in VEHICLE_CLASSES and occ_cls in VEHICLE_CLASSES and ratio >= CRITICAL_RATIO and label <= LABEL_LOW_MAX:
        return "critical"
    if ratio >= (LOW_RATIO_MIN if r["low"] else GENERAL_HIGH_RATIO) and label <= LABEL_LOW_MAX:
        return "under"
    over_ratio = r["ratio_loose"] if self_cls not in VEHICLE_CLASSES else ratio
    if over_ratio < GENERAL_LOW_RATIO and label == 4 and not r["footprint_skipped"]:
        return "over"
    return None
