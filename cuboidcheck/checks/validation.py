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

from .common import DIR_TO_CAM, CAM_TO_DIR, _file_num_prefix

dir_to_cam = {**CAM_TO_DIR, **DIR_TO_CAM}

# Dynamic object categories whose tracking_id set changes (enter/exit) always
# mark a frame as CHANGED even if mixed among many static vehicles/obstacles.
DYNAMIC_CATEGORIES = {"PERSON", "CYCLE", "MOBILITY"}


# --------------------------------------------------
# External Resource Loaders
# --------------------------------------------------
def load_ego_mask(mask_root: Path) -> dict:
    """Collect white pixel boolean masks from per-camera ego mask PNGs."""
    ego_pts = {}

    if not mask_root.exists():
        return ego_pts

    import cv2

    for p in mask_root.glob("*.png"):
        img = cv2.imread(str(p))
        if img is None:
            continue

        mask_arr = (img == [255, 255, 255]).all(axis=2)

        name_lower = p.name.lower()
        if "camera1" in name_lower or "front" in name_lower:
            ego_pts["Camera1"] = mask_arr
            ego_pts["front"] = mask_arr
        elif "camera2" in name_lower or "rear" in name_lower:
            ego_pts["Camera2"] = mask_arr
            ego_pts["rear"] = mask_arr
        elif "camera3" in name_lower or "left" in name_lower:
            ego_pts["Camera3"] = mask_arr
            ego_pts["left"] = mask_arr
        elif "camera4" in name_lower or "right" in name_lower:
            ego_pts["Camera4"] = mask_arr
            ego_pts["right"] = mask_arr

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
    pref = _file_num_prefix(file_name)
    return (pref + 1) if pref is not None else 1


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
            if not isinstance(bbox, (list, tuple)) or len(bbox) != 4:
                continue

            cam_name = cam_data.get("name", "")
            if cam_name not in ego_pts:
                continue

            try:
                x1, y1, x2, y2 = (int(bbox[0]), int(bbox[1]), int(bbox[2]), int(bbox[3]))
            except (TypeError, ValueError):
                continue
            if x1 == 0 and y1 == 0 and x2 == 0 and y2 == 0:
                continue
            width = abs(x2 - x1)
            if width > 900:
                continue
            corners = ((x1, y1), (x2, y1), (x1, y2), (x2, y2))
            ego_pixels = ego_pts[cam_name]

            if isinstance(ego_pixels, np.ndarray):
                h, w = ego_pixels.shape[:2]
                in_mask = all(0 <= x < w and 0 <= y < h and bool(ego_pixels[y, x]) for x, y in corners)
            else:
                in_mask = all(c in ego_pixels for c in corners)

            if in_mask:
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
        if isinstance(obj, dict) and obj.get("category") in DYNAMIC_CATEGORIES
    }
    curr_dynamic_ids = {
        obj.get("tracking_id") for obj in curr_objects
        if isinstance(obj, dict) and obj.get("category") in DYNAMIC_CATEGORIES
    }
    if pre_dynamic_ids != curr_dynamic_ids:
        return "CHANGE", curr_objects, None

    pre_loc = [
        (obj.get("pose_in_vehicle") or {}).get("location")
        for obj in pre_objects
        if isinstance(obj, dict)
    ]
    curr_loc = [
        (obj.get("pose_in_vehicle") or {}).get("location")
        for obj in curr_objects
        if isinstance(obj, dict)
    ]

    compare_len = min(len(pre_loc), len(curr_loc))
    if compare_len == 0:
        return "CHANGE", curr_objects, None

    moved = sum(
        1 for i in range(compare_len)
        if pre_loc[i] is not None and curr_loc[i] is not None and pre_loc[i] != curr_loc[i]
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
