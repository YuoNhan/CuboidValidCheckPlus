"""Same-object Parking Obstacle dimension consistency check (same_object / po_dim).

Within a frame, if 2 or more obstacles of the same class
(cone / bollard / bollard_U / stopper / parking_locker) differ in size along any
axis by more than SIZE_TOL meters, they are flagged so their dimensions can be
unified in ADO.

Sequence-level deduplication (check_sequence):
  If an object's dimensions already match at least one other tracking_id of the
  same sub_class in the sequence (within SIZE_TOL on every axis), it is treated
  as already unified into a size group and skipped, avoiding repeated flags when
  a sequence contains two legitimate size groups (e.g., small cones vs large cones).
"""

import re

from .common import extract_object_list, format_compact_float, is_visible, safe_float
from .ratio import normalize_sub_class

TARGETS = {"cone", "bollard", "bollardcircle", "bollardsquare", "bollardu", "stopper", "parkinglocker"}
SIZE_TOL = 0.01  # meters; differences <= SIZE_TOL are considered identical.


def _key(sub_class):
    return re.sub(r"[\s_\-]+", "", str(sub_class or "").lower())


def _same(a, b):
    return all(abs(x - y) <= SIZE_TOL for x, y in zip(a, b))


def _frame_items(gt_data, aliases):
    """Frame -> {sub_class: [(obj, (L, W, H)), ...]} for visible target obstacles."""
    by_sub = {}
    for obj in extract_object_list(gt_data) or []:
        sub_class = normalize_sub_class(obj.get("sub_class"), aliases)
        if _key(sub_class) not in TARGETS or not is_visible(obj):
            continue
        dims = tuple(safe_float(obj.get(d)) for d in ("length", "width", "height"))
        if None in dims:
            continue
        by_sub.setdefault(sub_class, []).append((obj, dims))
    return by_sub


def _row(seq_name, set_num, sub_class, obj, dims, count):
    L, W, H = dims
    cams = [
        c.get("name")
        for c in (obj.get("cameras") or [])
        if isinstance(c, dict) and c.get("bbox") is not None and c.get("name")
    ]
    tid = obj.get("tracking_id")
    return {
        "sequence": seq_name,
        "set_num": set_num,
        "tracking_id": "" if tid is None else tid,
        "sub_class": sub_class,
        "count": count,
        "dims": f"{format_compact_float(L)} x {format_compact_float(W)} x {format_compact_float(H)}",
        "camera": ",".join(cams),
    }


def _spread(items):
    return max(max(ax) - min(ax) for ax in zip(*(d for _, d in items)))


def _pair(obj, dims):
    return str(obj.get("tracking_id", "")), tuple(round(x, 4) for x in dims)


def check_frame(gt_data, seq_name, set_num, aliases):
    """Check one frame without sequence-level size-group filtering."""
    rows = []
    for sub_class, items in _frame_items(gt_data, aliases).items():
        if len(items) < 2 or _spread(items) <= SIZE_TOL:
            continue
        rows.extend(_row(seq_name, set_num, sub_class, o, d, len(items)) for o, d in items)
    return rows


def check_sequence(frames, seq_name, aliases):
    """Check a sequence and return (flagged_rows, skipped_unified_count).

    frames: [(set_num, gt_data), ...]
    """
    per_frame = [(set_num, _frame_items(data, aliases)) for set_num, data in frames]

    # Collect unique (tid, dims) per sub_class; matching another tid means already unified.
    pairs = {}
    for _, by_sub in per_frame:
        for sub_class, items in by_sub.items():
            pairs.setdefault(sub_class, set()).update(_pair(o, d) for o, d in items)
    settled = {}
    for sub_class, s in pairs.items():
        lst = list(s)
        settled[sub_class] = {
            (tid, d)
            for tid, d in lst
            if any(t2 != tid and _same(d, d2) for t2, d2 in lst)
        }

    rows, skipped = [], 0
    for set_num, by_sub in per_frame:
        for sub_class, items in by_sub.items():
            if len(items) < 2 or _spread(items) <= SIZE_TOL:
                continue
            ok = settled.get(sub_class, set())
            todo = [(o, d) for o, d in items if _pair(o, d) not in ok]
            skipped += len(items) - len(todo)
            rows.extend(_row(seq_name, set_num, sub_class, o, d, len(items)) for o, d in todo)
    return rows, skipped
