"""Backward-compatible facade re-exporting ROI, Tracking, Heading, and Auto-Fix checks.

Implementation lives in focused submodules:
- `cuboidcheck.checks.roi`      (outside_roi & 2D LiDAR ROI wall metrics)
- `cuboidcheck.checks.tracking` (class_change, id_missing, abnormal id_drop)
- `cuboidcheck.checks.heading`  (heading_rule, pillar_heading, vehicle_yaw_flip)
- `cuboidcheck.checks.autofix`  (Bridge annotation heading & tc_null remediation)
"""

from .common import find_calibration_entries as _find_calibration_entries, qrot as _qrot
from .heading import (
    ALL_HEADING_SUBS,
    CIRCLE_HEADING_SUBS,
    CIRCLE_YAW_TOL_DEG,
    DIM_EQUAL_TOL_M,
    HEADING_SIZE_SYNC_TOL_M,
    HYBRID_HEADING_SUBS,
    HYBRID_SQUARE_TRACKING_SUBS,
    PILLAR_HEADING_SUBS,
    PILLAR_SQUARE_DIFF_M,
    PILLAR_SQUARE_RATIO,
    RECT_AXIS_TOL_M,
    RECT_YAW_TOL_DEG,
    RECTANGLE_HEADING_SUBS,
    SQUARE_HEADING_SUBS,
    SQUARE_YAW_TOL_DEG,
    TRACKING_HEADING_SUBS,
    VEHICLE_EGO_ROT_INLIER_TOL_DEG,
    VEHICLE_FLIP_MAX_FRAME_GAP,
    VEHICLE_FLIP_TOL_DEG,
    _check_heading_rule_obj,
    _check_pillar_heading_obj,
    _check_vehicle_yaw_flips,
    _compute_hybrid_track_modes,
    _estimate_scene_dyaw,
    _euler_z_index,
    _extract_yaw_rad,
    _is_pillar_near_square,
    _wrap_deg,
    check_addition_errors,
    check_heading_errors,
)
from .roi import (
    ROI_CORNERS,
    ROI_DEFAULT_EDGE_MARGIN_M,
    ROI_DIAG_HINT_MARGIN_M,
    ROI_EPS,
    ROI_STRADDLE_TOL_M,
    ROI_X_MAX,
    ROI_X_MIN,
    ROI_Y_MAX,
    ROI_Y_MIN,
    _cuboid_roi_metrics,
    _extract_lidar_footprint,
    _project_step_clearance,
    check_outside_roi,
)
from .tracking import (
    ADDITION_ROI_EXIT_BUFFER_M,
    BAR_SUBCLASSES,
    _check_abnormal_id_drops,
    _check_class_changes,
    _check_id_missing,
    _dominant_class_meta,
    _format_frames,
    _is_abnormal_id_drop,
    _merge_cameras,
    _partition_anchor_objects,
    _sort_tid_strings,
    check_tracking_and_attributes,
)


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


__all__ = [
    "ALL_HEADING_SUBS",
    "ADDITION_ROI_EXIT_BUFFER_M",
    "BAR_SUBCLASSES",
    "CIRCLE_HEADING_SUBS",
    "HYBRID_HEADING_SUBS",
    "HYBRID_SQUARE_TRACKING_SUBS",
    "PILLAR_HEADING_SUBS",
    "RECTANGLE_HEADING_SUBS",
    "ROI_CORNERS",
    "ROI_DEFAULT_EDGE_MARGIN_M",
    "ROI_DIAG_HINT_MARGIN_M",
    "ROI_X_MAX",
    "ROI_X_MIN",
    "ROI_Y_MAX",
    "ROI_Y_MIN",
    "SQUARE_HEADING_SUBS",
    "TRACKING_HEADING_SUBS",
    "align_object_heading",
    "check_addition_errors",
    "check_heading_errors",
    "check_outside_roi",
    "check_tracking_and_attributes",
    "fix_heading_across_sequence",
    "fix_tc_null_across_sequence",
    "zero_object_null_truncation",
]
