"""Shared decision rules and sorting helpers used across validation modules."""

import math
import re

UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE)


def extract_object_list(data):
    """Return None if data does not follow the object_list schema."""
    if isinstance(data, dict) and isinstance(data.get("object_list"), list):
        return data["object_list"]
    return None


def is_visible(obj) -> bool:
    """Consider an object visible if at least one camera bbox is present."""
    cameras = obj.get("cameras")
    if not cameras:
        return False
    return any(cam.get("bbox") is not None for cam in cameras)


CAM_ORDER = ("front", "rear", "left", "right")
DIR_TO_CAM = {
    "front": "Camera1",
    "rear": "Camera2",
    "left": "Camera3",
    "right": "Camera4",
}
CAM_TO_DIR = {v: k for k, v in DIR_TO_CAM.items()}

CLASS_LABELS = (
    "Unspecified",
    "Vehicle",
    "Person",
    "Cycle",
    "Mobility",
    "Cart",
    "Parking Obstacle",
)

CATEGORY_TO_CLASS = {
    "vehicle": "Vehicle",
    "person": "Person",
    "cycle": "Cycle",
    "mobility": "Mobility",
    "cart": "Cart",
    "parking_obstacle": "Parking Obstacle",
    "parking obstacle": "Parking Obstacle",
    "parking_outside": "Parking Obstacle",
    "parking outside": "Parking Obstacle",
    "traffic_facility": "Parking Obstacle",
}

SUBCLASS_TO_CLASS = {
    # Vehicle
    "unknown_vehicle": "Vehicle",
    "sedan": "Vehicle",
    "suv": "Vehicle",
    "van": "Vehicle",
    "compact": "Vehicle",
    "truck": "Vehicle",
    "bus": "Vehicle",
    "special": "Vehicle",
    # Person
    "unknown_person": "Person",
    "sitting": "Person",
    "adult_pedestrian": "Person",
    "child_pedestrian": "Person",
    "unknown_rider": "Person",
    "motorcycle_rider": "Person",
    "bicycle_rider": "Person",
    "rider_cycle": "Person",
    "mobility_rider": "Person",
    # Cycle
    "unknown_cycle": "Cycle",
    "motorcycle": "Cycle",
    "bicycle": "Cycle",
    # Mobility
    "unknown_mobility": "Mobility",
    "kick_scooter": "Mobility",
    "wheelchair": "Mobility",
    # Cart
    "unknown_cart": "Cart",
    "shopping_single": "Cart",
    "single": "Cart",
    "shopping_stacked": "Cart",
    "stacked": "Cart",
    # Parking Obstacle
    "unknown_parking_obstacle": "Parking Obstacle",
    "cone": "Parking Obstacle",
    "bollard": "Parking Obstacle",
    "bollard_circle": "Parking Obstacle",
    "bollard_square": "Parking Obstacle",
    "bollard_u": "Parking Obstacle",
    "no_parking_sign": "Parking Obstacle",
    "no_park_sign": "Parking Obstacle",
    "no_parking_sign_circle": "Parking Obstacle",
    "no_park_sign_circle": "Parking Obstacle",
    "no_parking_sign_square": "Parking Obstacle",
    "no_park_sign_square": "Parking Obstacle",
    "pillar": "Parking Obstacle",
    "pillar_circle": "Parking Obstacle",
    "unknown_pillar": "Parking Obstacle",
    "pillar_unknown": "Parking Obstacle",
    "stopper": "Parking Obstacle",
    "stopper_long": "Parking Obstacle",
    "speed_bump": "Parking Obstacle",
    "speedbump": "Parking Obstacle",
    "barrier_gate": "Parking Obstacle",
    "parking_locker": "Parking Obstacle",
    "parking_gate": "Parking Obstacle",
    "parking_gate_body": "Parking Obstacle",
    "open_bar": "Parking Obstacle",
    "close_bar": "Parking Obstacle",
    "moving_bar": "Parking Obstacle",
}


def resolve_class(category="", sub_class="") -> str:
    """Resolve raw category/sub_class into the 7 ToolOrg object classes."""
    cat = str(category or "").strip().lower()
    if cat in CATEGORY_TO_CLASS:
        return CATEGORY_TO_CLASS[cat]
    sub = str(sub_class or "").strip().lower()
    if sub in SUBCLASS_TO_CLASS:
        return SUBCLASS_TO_CLASS[sub]
    return "Unspecified"


def format_class_subclass(category="", sub_class="") -> str:
    """Return '<Class> <subclass>' (or just '<Class>' when subclass is empty)."""
    cls_name = resolve_class(category, sub_class)
    sub = str(sub_class or "").strip().lower()
    return f"{cls_name} {sub}" if sub else cls_name


def merge_cameras(cams) -> str:
    """Return comma-separated camera names ordered canonically by CAM_ORDER."""
    uniq = set()
    for item in cams or ():
        for part in str(item or "").split(","):
            c = part.strip()
            if c:
                uniq.add(c)
    ordered = [c for c in CAM_ORDER if c in uniq] + sorted(c for c in uniq if c not in CAM_ORDER)
    return ",".join(ordered)


def visible_cameras_str(obj) -> str:
    """Return ordered comma-separated visible camera names for an object."""
    cams = [
        c.get("name")
        for c in (obj.get("cameras") or [])
        if isinstance(c, dict) and c.get("bbox") is not None and c.get("name")
    ]
    return merge_cameras(cams)


def format_compact_frames(frames) -> str:
    """Format integer frame numbers compactly, using '~' only for runs of 3+ frames."""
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


def safe_float(x):
    try:
        val = float(x)
        return val if math.isfinite(val) else None
    except (TypeError, ValueError):
        return None


def format_compact_float(val, decimals: int = 2) -> str:
    """Round a numeric value to at most `decimals` places and strip trailing zeros."""
    if val is None:
        return ""
    try:
        f = round(float(val), decimals)
        if abs(f) < 1e-12:
            f = 0.0
        s = f"{f:.{decimals}f}".rstrip("0").rstrip(".")
        return s or "0"
    except (TypeError, ValueError):
        return str(val)


def natural_sort_key(file_name: str):
    """Sort key ordering embedded ASCII numbers numerically without mixed-type comparison errors."""
    return [
        (0, int(part)) if (part.isascii() and part.isdigit()) else (1, part.lower())
        for part in re.split(r"(\d+)", str(file_name or ""))
        if part
    ]


def wrap_rad(rad: float) -> float:
    """Wrap angle in radians into (-pi, pi]."""
    x = rad % (2.0 * math.pi)
    if x > math.pi:
        x -= 2.0 * math.pi
    elif x <= -math.pi:
        x += 2.0 * math.pi
    return x


def qmul(a, b):
    """Multiply two quaternions `[x, y, z, w]`."""
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return [
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
    ]


def qconj(q):
    """Conjugate (inverse for unit quaternion) `[x, y, z, w]`."""
    return [-q[0], -q[1], -q[2], q[3]]


def qnorm(q):
    """Normalize a quaternion `[x, y, z, w]` to unit length."""
    n = math.hypot(q[0], q[1], q[2], q[3])
    if n < 1e-12:
        return [0.0, 0.0, 0.0, 1.0]
    return [q[0] / n, q[1] / n, q[2] / n, q[3] / n]


def qz(theta: float):
    """Quaternion representing rotation by `theta` radians around local Z."""
    return [0.0, 0.0, math.sin(theta / 2.0), math.cos(theta / 2.0)]


def _q_axis(axis_ch: str, angle: float):
    h = angle * 0.5
    s, c = math.sin(h), math.cos(h)
    a = axis_ch.lower()
    if a == "x":
        return [s, 0.0, 0.0, c]
    if a == "y":
        return [0.0, s, 0.0, c]
    return [0.0, 0.0, s, c]


def quat_to_euler(q, order: str = "EXYZ"):
    """Convert unit quaternion `[x, y, z, w]` to Euler triplet matching ToolOrg's Euler order."""
    extrinsic = str(order or "EXYZ")[0].upper() == "E"
    axes = str(order or "EXYZ")[1:].lower()
    if len(axes) < 3:
        axes = "xyz"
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
    return [wrap_rad(a) for a in w]


def euler_to_quat(angles, order: str = "EXYZ"):
    """Convert Euler triplet `[a0, a1, a2]` to unit quaternion `[x, y, z, w]` (inverse of `quat_to_euler`)."""
    raw = str(order or "EXYZ").upper()
    extrinsic = raw[0] != "I"
    axes = raw[1:4] if (len(raw) >= 4 and raw[0] in ("E", "I")) else raw[:3]
    if len(axes) < 3:
        axes = "XYZ"
    q0 = _q_axis(axes[0], float(angles[0]))
    q1 = _q_axis(axes[1], float(angles[1]))
    q2 = _q_axis(axes[2], float(angles[2]))
    if extrinsic:
        return qnorm(qmul(q2, qmul(q1, q0)))
    return qnorm(qmul(q0, qmul(q1, q2)))


def qrot(q, v):
    """Rotate 3D vector `v` by quaternion `q = [x, y, z, w]`."""
    tx, ty, tz = q[0], q[1], q[2]
    w = q[3]
    vx, vy, vz = v
    cx = ty * vz - tz * vy
    cy = tz * vx - tx * vz
    cz = tx * vy - ty * vx
    mx = cx + vx * w
    my = cy + vy * w
    mz = cz + vz * w
    sx = ty * mz - tz * my
    sy = tz * mx - tx * mz
    sz = tx * my - ty * mx
    return [vx + 2.0 * sx, vy + 2.0 * sy, vz + 2.0 * sz]


def error_row_sort_key(row: dict, *, include_error_type: bool = False):
    """Canonical sort key for validation error rows."""
    pkg = row.get("package") or row.get("delivery") or ""
    seq = row.get("sequence") or ""
    frame = row.get("frame") if row.get("frame") is not None else (row.get("set_num") or 0)
    tid_raw = row.get("tracking_id")
    tid_str = "" if tid_raw is None else str(tid_raw)
    tid_num = int(tid_str) if tid_str.isdigit() else 10 ** 9
    if include_error_type:
        return (pkg, seq, frame, tid_num, tid_str, row.get("error_type") or "")
    return (pkg, seq, frame, tid_num, tid_str)


_NON_CALIB_FILE_GROUPS = frozenset(
    {"ANNOTATION", "IMAGE", "PCD", "REVIEW_BOX", "GT", "DESKEWING_PCD", "GM", "GM_ANNOTATION"}
)

_GM_DIR_RE = re.compile(r"(^|_)gm$", re.IGNORECASE)
_GM_ISOLATED_PREFIXES = frozenset({1000, 2000, 3000, 4000})


def _is_gm_dir(dir_path) -> bool:
    """Return True if any path segment in `dir_path` ends with `_gm` or equals `gm`."""
    if not dir_path:
        return False
    return any(_GM_DIR_RE.search(part) for part in str(dir_path).split("/") if part)


def _file_base_stem(file_name: str) -> str:
    """Strip trailing .gz and extension so .pcd/.pcd.gz/.json match by base name."""
    s = re.sub(r"\.gz$", "", str(file_name or ""), flags=re.IGNORECASE)
    return re.sub(r"\.[^/.]+$", "", s)


def _file_num_prefix(file_name: str):
    """Extract leading integer frame prefix (e.g. 1000 from 1000_map.pcd) or None."""
    m = re.match(r"^(\d+)_", str(file_name or ""))
    return int(m.group(1)) if m else None


def split_frame_files(files):
    """Filter out Global Map (GM / GM_ANNOTATION / isolated 1000..4000_000) entries from PCD & ANNOTATION lists.

    Matches `ado.treed.ai`'s `iF(files)` Global Map separation so GM point clouds/annotations are
    never treated as frame slots or shifted into frame indices.
    Returns `(frame_pcds, frame_anns)`.
    """
    if not isinstance(files, dict):
        return [], []
    pcds = list(files.get("PCD") or [])
    anns = list(files.get("ANNOTATION") or [])
    imgs = list(files.get("IMAGE") or [])
    gm_group = list(files.get("GM") or [])

    gm_pcds_by_dir = [v for v in pcds if _is_gm_dir((v or {}).get("directoryPath"))]
    non_gm_pcds = [v for v in pcds if not _is_gm_dir((v or {}).get("directoryPath"))]

    pcd_nums = set()
    for v in non_gm_pcds:
        p = _file_num_prefix((v or {}).get("fileName"))
        if p is not None:
            pcd_nums.add(p)

    img_nums = set()
    for v in imgs:
        p = _file_num_prefix((v or {}).get("fileName"))
        if p is not None:
            img_nums.add(p)

    isolated_gm = []
    for v in non_gm_pcds:
        fname = str((v or {}).get("fileName") or "")
        w = _file_num_prefix(fname)
        if (
            w is not None
            and w in _GM_ISOLATED_PREFIXES
            and re.search(r"_0+$", _file_base_stem(fname))
            and (w - 1) not in pcd_nums
            and (w + 1) not in pcd_nums
            and w not in img_nums
        ):
            isolated_gm.append(v)

    use_isolated = len(isolated_gm) < len(non_gm_pcds)
    if use_isolated and isolated_gm:
        isolated_ids = {id(v) for v in isolated_gm}
        frame_pcds = [v for v in non_gm_pcds if id(v) not in isolated_ids]
        gm_pcds_all = gm_group + gm_pcds_by_dir + isolated_gm
    else:
        frame_pcds = non_gm_pcds
        gm_pcds_all = gm_group + gm_pcds_by_dir

    gm_stems = {_file_base_stem((v or {}).get("fileName") or "") for v in gm_pcds_all if (v or {}).get("fileName")}

    def _is_gm_ann(v):
        if _is_gm_dir((v or {}).get("directoryPath")):
            return True
        return _file_base_stem((v or {}).get("fileName") or "") in gm_stems

    frame_anns = [v for v in anns if not _is_gm_ann(v)]
    return frame_pcds, frame_anns


def filter_frame_images(files):
    """Return frame IMAGE entries excluding Global Map directories and isolated GM stems."""
    if not isinstance(files, dict):
        return []
    imgs = list(files.get("IMAGE") or [])
    if not imgs:
        return []
    pcds = list(files.get("PCD") or [])
    non_gm_pcds = [v for v in pcds if not _is_gm_dir((v or {}).get("directoryPath"))]
    pcd_nums = {
        p for p in (_file_num_prefix((v or {}).get("fileName")) for v in non_gm_pcds) if p is not None
    }
    img_nums = {
        p for p in (_file_num_prefix((v or {}).get("fileName")) for v in imgs) if p is not None
    }
    gm_stems = {
        _file_base_stem((v or {}).get("fileName") or "")
        for v in (list(files.get("GM") or []) + [p for p in pcds if _is_gm_dir((p or {}).get("directoryPath"))])
        if (v or {}).get("fileName")
    }
    for v in non_gm_pcds:
        fname = str((v or {}).get("fileName") or "")
        w = _file_num_prefix(fname)
        if (
            w is not None
            and w in _GM_ISOLATED_PREFIXES
            and re.search(r"_0+$", _file_base_stem(fname))
            and (w - 1) not in pcd_nums
            and (w + 1) not in pcd_nums
            and w not in img_nums
        ):
            gm_stems.add(_file_base_stem(fname))

    out = []
    for v in imgs:
        if not isinstance(v, dict):
            continue
        if _is_gm_dir(v.get("directoryPath")):
            continue
        if _file_base_stem(v.get("fileName") or "") in gm_stems:
            continue
        out.append(v)
    return out


def find_calibration_entries(files):
    """Locate calibration file entries in a Bridge sequence `files` dict."""
    if not isinstance(files, dict):
        return []

    direct = files.get("CALIBRATION")
    if isinstance(direct, list):
        valid = [e for e in direct if isinstance(e, dict) and e.get("fileId")]
        if valid:
            return valid

    for key, entries in files.items():
        if not isinstance(entries, list):
            continue
        ukey = str(key or "").strip().upper()
        if ukey == "CALIBRATION" or "CALIB" in ukey:
            valid = [e for e in entries if isinstance(e, dict) and e.get("fileId")]
            if valid:
                return valid

    search_groups = []
    if isinstance(files.get("CONFIG"), list):
        search_groups.append(files.get("CONFIG"))
    for key, entries in files.items():
        ukey = str(key or "").strip().upper()
        if ukey != "CONFIG" and ukey not in _NON_CALIB_FILE_GROUPS and isinstance(entries, list):
            search_groups.append(entries)

    matched = []
    for entries in search_groups:
        for entry in entries:
            if not isinstance(entry, dict) or not entry.get("fileId"):
                continue
            fname = str(entry.get("fileName") or "").strip().lower()
            if fname.endswith(".json") and "calib" in fname and fname != "config.json":
                matched.append(entry)
    return matched


def resolve_live_files_map(client, seq_id, raw_files_map=None):
    """Fetch live Bridge `files` map when `seq_id` is available, merging fallback calibration if needed."""
    from ..bridge import BridgeError

    seq_id_str = str(seq_id or "").strip()
    fallback = raw_files_map if isinstance(raw_files_map, dict) else None
    if not seq_id_str:
        return fallback or {}

    try:
        live_files = client.list_files(seq_id_str)
    except BridgeError:
        if fallback and fallback.get("ANNOTATION"):
            return fallback
        raise

    if isinstance(live_files, dict) and live_files.get("ANNOTATION"):
        merged = dict(live_files)
        if not find_calibration_entries(merged) and fallback:
            fb_calib = find_calibration_entries(fallback)
            if fb_calib:
                merged["CALIBRATION"] = fb_calib
        return merged

    if fallback:
        merged = dict(fallback)
        if not find_calibration_entries(merged) and isinstance(live_files, dict):
            live_calib = find_calibration_entries(live_files)
            if live_calib:
                merged["CALIBRATION"] = live_calib
        return merged

    return live_files if isinstance(live_files, dict) else {}
