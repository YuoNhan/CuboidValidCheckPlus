"""Cuboid annotation validation checks.

Checks:
    - Empty object_list (empty_json)
    - Missing occlusion/truncation values (oc_null / tc_null)
    - Bbox completely inside the ego vehicle mask (inside_ego_mask)
    - Consecutive identical frames (set_not_changed)
    - Category/Sub_class validity against config.json
"""

import json
from pathlib import Path

import numpy as np
from scipy.spatial.transform import Rotation as R

dir_to_cam = {
    "Camera1": "front",
    "Camera2": "rear",
    "Camera3": "left",
    "Camera4": "right",
    "front": "Camera1",
    "rear": "Camera2",
    "left": "Camera3",
    "right": "Camera4",
}

# Dynamic object categories whose tracking_id set changes (enter/exit) always
# mark a frame as CHANGED even if mixed among many static vehicles/obstacles.
DYNAMIC_CATEGORIES = {"PERSON", "CYCLE", "MOBILITY"}


# --------------------------------------------------
# External Resource Loaders
# --------------------------------------------------
def load_ego_mask(mask_root: Path) -> dict:
    """Collect white pixel coordinates from per-camera ego mask PNGs."""
    ego_pts = {}

    if not mask_root.exists():
        return ego_pts

    import cv2

    for p in mask_root.glob("*.png"):
        img = cv2.imread(str(p))
        if img is None:
            continue

        pts = np.where((img == [255, 255, 255]).all(axis=2))
        pixel_set = set(zip(pts[1], pts[0]))

        name_lower = p.name.lower()
        if "camera1" in name_lower or "front" in name_lower:
            ego_pts["Camera1"] = pixel_set
            ego_pts["front"] = pixel_set
        elif "camera2" in name_lower or "rear" in name_lower:
            ego_pts["Camera2"] = pixel_set
            ego_pts["rear"] = pixel_set
        elif "camera3" in name_lower or "left" in name_lower:
            ego_pts["Camera3"] = pixel_set
            ego_pts["left"] = pixel_set
        elif "camera4" in name_lower or "right" in name_lower:
            ego_pts["Camera4"] = pixel_set
            ego_pts["right"] = pixel_set

    return ego_pts


def load_cuboid_config(config_path: Path) -> dict:
    """Parse config.json categories into {category: {sub_class, ...}}."""
    if not config_path.exists():
        return {}

    with open(config_path, "r", encoding="utf-8-sig") as f:
        config = json.load(f)

    category_map = {}
    for cat in config.get("categories", []):
        category_map[cat.get("name", "")] = set(cat.get("subclasses", []))

    return category_map


def build_calib(calib_data: dict) -> dict:
    """Normalize calibration JSON into a dict keyed by camera name."""
    calib = {}
    for cam_data in calib_data["cameras"]:
        name = dir_to_cam.get(cam_data["name"], cam_data["name"])
        calib[name] = {
            "intrinsic": cam_data["intrinsic"],
            "lidar_to_camera": cam_data["lidar_to_camera"],
            "src_size": cam_data.get("src_size"),
        }
    return calib


def set_num_from_name(file_name: str) -> int:
    """Derive 1-based set/frame number from filename prefix (e.g., 0000_... -> 1)."""
    try:
        return int(Path(file_name).stem.split("_")[0]) + 1
    except ValueError:
        return 1


# --------------------------------------------------
# Cuboid / Projection
# --------------------------------------------------
def get_cuboid_points(orientation, location, width, height, length):
    loc = np.array(location, dtype=np.float64)
    rot = R.from_euler("XYZ", orientation, degrees=False)

    half_w = width / 2
    half_h = height
    half_l = length / 2

    cuboid = np.array([
        [-half_l, -half_w,  half_h],
        [ half_l, -half_w,  half_h],
        [ half_l,  half_w,  half_h],
        [-half_l,  half_w,  half_h],
        [-half_l, -half_w,      0.0],
        [ half_l, -half_w,      0.0],
        [ half_l,  half_w,      0.0],
        [-half_l,  half_w,      0.0],
    ])

    return rot.apply(cuboid) + loc


def get_img_cuboid_points(cuboid_points, calib_data):
    rotation = np.array(
        calib_data["lidar_to_camera"]["rotation"], dtype=np.float64
    ).reshape(3, 3)
    translation = np.array(
        calib_data["lidar_to_camera"]["translation"], dtype=np.float64
    )

    pts = rotation @ cuboid_points.T
    pts += translation.reshape(3, 1)

    return np.sum(pts[2, :] < -2)


# Pixel margin from image edges required for all 8 cuboid corners to be considered untruncted.
TRUNC_EDGE_MARGIN = 200


def project_cuboid_uv(cuboid_points, calib_data):
    """Project 8 cuboid corners using equidistant fisheye model.

    Returns (u, v, zc, img_w, img_h).
    """
    rotation = np.array(
        calib_data["lidar_to_camera"]["rotation"], dtype=np.float64
    ).reshape(3, 3)
    translation = np.array(
        calib_data["lidar_to_camera"]["translation"], dtype=np.float64
    )
    pts = rotation @ cuboid_points.T + translation.reshape(3, 1)
    xc, yc, zc = pts[0], pts[1], pts[2]

    intr = calib_data["intrinsic"]
    d = intr["distortion"]
    r = np.sqrt(xc ** 2 + yc ** 2)
    theta = np.arctan2(r, zc)
    t2 = theta ** 2
    r_d = theta * (
        d["K1"] + t2 * (d["K2"] + t2 * (d["K3"] + t2 * (d["K4"] + t2 * d["K5"])))
    )
    safe_r = np.where(r < 1e-9, 1e-9, r)
    u = intr["U0"] + intr["Mu"] * r_d * (xc / safe_r)
    v = intr["V0"] + intr["Mv"] * r_d * (yc / safe_r)

    src_size = calib_data.get("src_size")
    if src_size:
        img_w, img_h = int(src_size[0]), int(src_size[1])
    else:
        img_w, img_h = int(round(intr["U0"] * 2)), int(round(intr["V0"] * 2))
    return u, v, zc, img_w, img_h


# --------------------------------------------------
# Individual Checks
# --------------------------------------------------
def check_category_subclass(gt_data, set_num, seq_name, delivery, category_map):
    rows = []
    if not category_map:
        return rows

    for obj in gt_data.get("object_list", []):
        tracking_id = obj.get("tracking_id", "")
        category = obj.get("category", "")
        sub_class = obj.get("sub_class", "")

        if category not in category_map:
            rows.append([
                delivery, seq_name, set_num, "", str(tracking_id),
                f"invalid_category:{category}"
            ])
            continue

        if sub_class not in category_map[category]:
            rows.append([
                delivery, seq_name, set_num, "", str(tracking_id),
                f"invalid_subclass:{sub_class}"
            ])

    return rows


def check_empty_object_list(gt_data, set_num, seq_name, delivery):
    if gt_data.get("_missing_frame"):
        return []
    if gt_data.get("object_list", []) == []:
        return [[delivery, seq_name, set_num, "", "", "empty_json"]]
    return []


def check_tc_oc_null(gt_data, set_num, seq_name, delivery):
    """Flag objects that have a camera bbox but are missing occlusion/truncation (None)."""
    rows = []
    for obj in gt_data.get("object_list", []):
        tracking_id = obj.get("tracking_id", "")
        for cam in obj.get("cameras", []):
            name = cam.get("name")
            if name not in ("front", "rear", "left", "right"):
                continue
            if cam.get("bbox") is None:
                continue
            if cam.get("occlusion") is None:
                rows.append([delivery, seq_name, set_num, name,
                             str(tracking_id), "oc_null"])
            if cam.get("truncation") is None:
                rows.append([delivery, seq_name, set_num, name,
                             str(tracking_id), "tc_null"])
    return rows


def check_ego_mask_error(gt_data, set_num, seq_name, delivery, ego_pts):
    rows = []
    if not ego_pts:
        return rows

    for obj in gt_data.get("object_list", []):
        tracking_id = obj.get("tracking_id", "")

        for cam_data in obj.get("cameras", []):
            bbox = cam_data.get("bbox")
            if bbox is None:
                continue

            cam_name = cam_data.get("name", "")
            if cam_name not in ego_pts:
                continue

            x1, y1, x2, y2 = map(int, bbox)
            if x1 == 0 and y1 == 0 and x2 == 0 and y2 == 0:
                continue
            width = abs(x2 - x1)
            if width > 900:
                continue
            corners = [(x1, y1), (x2, y1), (x1, y2), (x2, y2)]
            ego_pixels = ego_pts[cam_name]

            if all(c in ego_pixels for c in corners):
                rows.append([
                    delivery, seq_name, set_num,
                    cam_name, str(tracking_id),
                    "inside_ego_mask"
                ])
    return rows


def check_json_change(data, pre_objects, set_num, delivery, sequence, move_threshold=0.1):
    curr_objects = data.get("object_list", [])

    if pre_objects is None or not pre_objects or not curr_objects:
        return "CHANGE", curr_objects, None

    pre_dynamic_ids = {
        obj.get("tracking_id") for obj in pre_objects
        if obj.get("category") in DYNAMIC_CATEGORIES
    }
    curr_dynamic_ids = {
        obj.get("tracking_id") for obj in curr_objects
        if obj.get("category") in DYNAMIC_CATEGORIES
    }
    if pre_dynamic_ids != curr_dynamic_ids:
        return "CHANGE", curr_objects, None

    pre_loc = [obj["pose_in_vehicle"]["location"] for obj in pre_objects]
    curr_loc = [obj["pose_in_vehicle"]["location"] for obj in curr_objects]

    compare_len = min(len(pre_loc), len(curr_loc))
    if compare_len == 0:
        return "CHANGE", curr_objects, None

    moved = sum(
        1 for i in range(compare_len)
        if pre_loc[i] != curr_loc[i]
    )

    ratio = moved / compare_len

    if ratio < move_threshold:
        return "NO_CHANGE", curr_objects, [
            delivery, sequence, set_num, "", "", "set_not_changed"
        ]

    return "CHANGE", curr_objects, None


# --------------------------------------------------
# Sequence Execution
# --------------------------------------------------
def run_sequence_checks(frames, seq_name, delivery, calib, ego_pts, category_map):
    """Validate all frames in a sequence in sequential order.

    frames: [(set_num, gt_data), ...] sorted by set number so frame-change
    detection compares against the immediately preceding frame.
    """
    results = []
    pre_json = None

    for set_num, gt_data in frames:
        results += check_empty_object_list(gt_data, set_num, seq_name, delivery)

        if gt_data.get("object_list"):
            results += check_tc_oc_null(gt_data, set_num, seq_name, delivery)
            results += check_category_subclass(
                gt_data, set_num, seq_name, delivery, category_map
            )

        if ego_pts and gt_data.get("object_list"):
            results += check_ego_mask_error(
                gt_data, set_num, seq_name, delivery, ego_pts
            )

        status, pre_json, row = check_json_change(
            gt_data, pre_json, set_num, delivery, seq_name
        )
        if status == "NO_CHANGE":
            results.append(row)

    return results
