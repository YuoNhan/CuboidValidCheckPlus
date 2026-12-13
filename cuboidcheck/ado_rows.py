"""ADO-compatible CSV row formatter.

Format:
    package_id,package,sequence,frame,tracking_id,error_type,message,camera
    76ec74e2-...,Cuboid_D006,20260716_014749_01,7,,po_dim,[STOPPER] sizes are not the same in this sequence,

- One row per object (package_id, sequence, frame, tracking_id), deduplicated.
  Multiple errors on the same object are merged ('+' for error_type, ' · ' for message, ',' for camera).
- Frame-level errors without an object (empty_json, set_not_changed) leave tracking_id blank.
- PO dim groups one row per (package_id, sequence, sub_class) at the first offending frame.
- frame is 1-based (annotation filename prefix + 1).
"""

from collections import OrderedDict

from .checks.common import (
    CAM_ORDER,
    error_row_sort_key,
    format_class_subclass,
    format_compact_float,
    resolve_class,
)
from .pipeline import load_resources


def _fmt_bound(val) -> str:
    return format_compact_float(val, 2)


CUBOID_MSG = {
    "oc_null": "occlusion empty",
    "tc_null": "truncation empty",
    "inside_ego_mask": "inside ego mask",
    "empty_json": "empty frame",
    "set_not_changed": "duplicate of prev frame",
    "invalid_category": "invalid category",
    "invalid_subclass": "invalid sub_class",
}
OLD_CUBOID_MSG = {
    "oc_null": "occlusion is empty",
    "tc_null": "truncation is empty",
    "inside_ego_mask": "box is inside the ego vehicle area",
    "empty_json": "no objects in this frame",
    "set_not_changed": "frame is the same as the previous frame",
    "invalid_category": "category is invalid",
    "invalid_subclass": "sub_class is invalid",
}
RATIO_WORD = {
    "length": ("too short", "too long"),
    "width": ("too narrow", "too wide"),
    "height": ("too low", "too high"),
}


def resolve_package_name_map(package_names_by_id=None):
    """Build case-folded {uuid_lower: readable_package_name} map across DataStorage & CSV fallback."""
    names = dict(package_names_by_id or {})
    try:
        from . import datastorage
        for uid, task_name in datastorage.active_name_by_uuid().items():
            names.setdefault(uid, task_name)
    except Exception:  # noqa: BLE001
        pass
    try:
        from . import seqfilter
        for name, uid in seqfilter._uuid_map().items():
            names.setdefault(
                uid,
                "Cuboid_" + name[7:].upper() if name.startswith("cuboid_") else name.upper(),
            )
    except Exception:  # noqa: BLE001
        pass
    return {str(k).lower(): v for k, v in names.items()}


def to_ado(result, kind):
    """Convert raw check result rows into ADO-compatible CSV rows in-place."""
    names = resolve_package_name_map(result.get("package_names_by_id"))
    groups = OrderedDict()

    def add(
        pid,
        seq,
        frame,
        tid,
        etype,
        msg,
        cam="",
        sub="",
        obj_cls="Unspecified",
        sub_cls="",
        old_msg=None,
        old_etype=None,
    ):
        key = (str(pid), str(seq), int(frame), str(tid if tid is not None else "")) + (
            (sub,) if sub else ()
        )
        cls_val = obj_cls or "Unspecified"
        sub_val = str(sub_cls or "").strip().lower()
        cls_sub_val = f"{cls_val} {sub_val}" if sub_val else cls_val
        g = groups.setdefault(
            key,
            {
                "types": [],
                "old_types": [],
                "msgs": OrderedDict(),
                "old_msgs": OrderedDict(),
                "cams": [],
                "class": cls_val,
                "sub_class": sub_val,
                "class_subclass": cls_sub_val,
            },
        )
        if g["class"] == "Unspecified" and cls_val != "Unspecified":
            g["class"] = cls_val
            g["class_subclass"] = f"{cls_val} {g['sub_class']}" if g["sub_class"] else cls_val
        if not g["sub_class"] and sub_val:
            g["sub_class"] = sub_val
            g["class_subclass"] = f"{g['class']} {sub_val}"
        if etype not in g["types"]:
            g["types"].append(etype)
        old_et = etype if old_etype is None else old_etype
        if old_et and old_et not in g["old_types"]:
            g["old_types"].append(old_et)
        g["msgs"].setdefault(msg, set())
        if old_msg is None:
            g["old_msgs"].setdefault(msg, set())
        elif old_msg != "":
            g["old_msgs"].setdefault(old_msg, set())
        if cam:
            g["msgs"][msg].add(cam)
            if cam not in g["cams"]:
                g["cams"].append(cam)

    rows_in = result.get("rows") or []
    if kind == "cuboid":
        for r in rows_in:
            et = str(r["error_type"]).split(":")[0]
            tid = "" if r.get("tracking_id") is None else str(r.get("tracking_id")).strip()
            sub_cls = str(r.get("sub_class") or "").strip().lower()
            obj_cls = r.get("class") or resolve_class(r.get("category"), sub_cls)
            add(
                r["delivery"],
                r["sequence"],
                r["set_num"],
                tid,
                et,
                CUBOID_MSG.get(et, et),
                r.get("channel") or "",
                obj_cls=obj_cls,
                sub_cls=sub_cls,
                old_msg=OLD_CUBOID_MSG.get(et, et),
            )
    elif kind == "ratio":
        _, _, ranges, _ = load_resources()
        ratio_rows = []
        size_sync_rows = []
        for r in rows_in:
            if r.get("error_type") == "size_sync":
                size_sync_rows.append(r)
            else:
                ratio_rows.append(r)

        ratio_ids = set()
        ratio_group_keys_by_id = {}
        for r in ratio_rows:
            dim = r["out_of_range_dim"]
            sub_upper = str(r.get("sub_class") or "").upper()
            lo, hi = (ranges.get(r["sub_class"]) or ranges.get(sub_upper) or {}).get(dim, (None, None))
            small, big = RATIO_WORD.get(dim, ("too small", "too large"))
            word = small if (lo is not None and float(r["value"]) < lo) else big
            old_ratio_msg = f"[{r['sub_class']}] {dim} is {word}"
            short_msg = f"[{r['sub_class']}] {dim} {word}"
            if lo is not None and hi is not None:
                msg = f"[{r['sub_class']}] {dim} {word} ({_fmt_bound(lo)}–{_fmt_bound(hi)}m)"
            else:
                msg = short_msg
            tid = "" if r.get("tracking_id") is None else str(r.get("tracking_id")).strip()
            sub_cls = str(r.get("sub_class") or "").strip().lower()
            obj_cls = r.get("class") or resolve_class(r.get("category"), sub_cls)
            add(
                r["delivery"],
                r["sequence"],
                r["set_num"],
                tid,
                "ratio_class",
                msg,
                obj_cls=obj_cls,
                sub_cls=sub_cls,
                old_msg=old_ratio_msg,
            )
            if tid:
                id_key = (str(r["delivery"]), str(r["sequence"]), tid)
                ratio_ids.add(id_key)
                gkey = (str(r["delivery"]), str(r["sequence"]), int(r["set_num"]), tid)
                ratio_group_keys_by_id.setdefault(id_key, []).append(gkey)

        for sr in size_sync_rows:
            tid = "" if sr.get("tracking_id") is None else str(sr.get("tracking_id")).strip()
            id_key = (str(sr["delivery"]), str(sr["sequence"]), tid)
            if tid and id_key in ratio_ids:
                sync_note = str(sr.get("size_diff_msg") or "").strip()
                if not sync_note:
                    raw_ss = str(sr.get("message") or "").strip()
                    if raw_ss.startswith("[") and "] " in raw_ss:
                        raw_ss = raw_ss.split("] ", 1)[1].strip()
                    sync_note = raw_ss or "size diff"
                for gkey in dict.fromkeys(ratio_group_keys_by_id[id_key]):
                    g = groups[gkey]
                    if "size_sync" not in g["types"]:
                        g["types"].append("size_sync")
                    g["msgs"].setdefault(sync_note, set())
                    if sr.get("size_groups") and not g.get("size_groups"):
                        g["size_groups"] = sr["size_groups"]
                    if sr.get("all_frames") and not g.get("all_frames"):
                        g["all_frames"] = sr["all_frames"]
                continue

            sub_cls = str(sr.get("sub_class") or "").strip().lower()
            obj_cls = sr.get("class") or resolve_class(sr.get("category"), sub_cls)
            msg = str(sr.get("message") or "")
            add(
                sr["delivery"],
                sr["sequence"],
                sr["set_num"],
                tid,
                "size_sync",
                msg,
                sub="size_sync",
                obj_cls=obj_cls,
                sub_cls=sub_cls,
                old_msg=msg,
            )
            key = (str(sr["delivery"]), str(sr["sequence"]), int(sr["set_num"]), tid, "size_sync")
            for c in [x.strip() for x in str(sr.get("camera") or "").split(",") if x.strip()]:
                if c not in groups[key]["cams"]:
                    groups[key]["cams"].append(c)
            if sr.get("size_groups"):
                groups[key]["size_groups"] = sr["size_groups"]
            if sr.get("all_frames"):
                groups[key]["all_frames"] = sr["all_frames"]
    elif kind == "occlusion":
        by_name = {}
        for uid, nm in (result.get("package_names_by_id") or {}).items():
            by_name.setdefault(nm, uid)
        for r in rows_in:
            cams = [c for c in str(r.get("camera") or "").split(",") if c]
            gt_cls = r.get("gt_class") or ""
            msg = "[%s] occlusion too low (hidden)" % gt_cls
            old_occ_msg = "[%s] occlusion is too low (hidden by another object)" % gt_cls
            pid = by_name.get(r["package"], r["package"])
            tid = "" if r.get("tracking_id") is None else str(r.get("tracking_id"))
            sub_cls = str(r.get("gt_class") or r.get("sub_class") or "").strip().lower()
            obj_cls = r.get("class") or resolve_class(r.get("category"), sub_cls)
            add(
                pid,
                r["sequence"],
                r["frame"],
                tid,
                "occlusion error",
                msg.strip(),
                obj_cls=obj_cls,
                sub_cls=sub_cls,
                old_msg=old_occ_msg.strip(),
            )
            key = (str(pid), str(r["sequence"]), int(r["frame"]), tid)
            for c in cams:
                if c not in groups[key]["cams"]:
                    groups[key]["cams"].append(c)
    elif kind == "po_dim":
        for r in rows_in:
            gt = str(r.get("gt_class") or "").upper()
            pid = str(r.get("package_id") or r.get("package") or "")
            cams = [c for c in str(r.get("camera") or "").split(",") if c]
            tid = str(r.get("tracking_id") if r.get("tracking_id") is not None else "")
            sub_cls = str(r.get("gt_class") or r.get("sub_class") or "").strip().lower()
            obj_cls = r.get("class") or resolve_class(r.get("category"), sub_cls)
            add(
                pid,
                r["sequence"],
                r["frame"],
                tid,
                "po_dim",
                "[%s] inconsistent size across sequence" % gt,
                obj_cls=obj_cls,
                sub_cls=sub_cls,
                old_msg="[%s] sizes are not the same in this sequence" % gt,
            )
            key = (pid, str(r["sequence"]), int(r["frame"]), tid)
            for c in cams:
                if c not in groups[key]["cams"]:
                    groups[key]["cams"].append(c)
    else:
        raise ValueError(kind)

    def _fmt_msgs(msg_map):
        lst = list(msg_map)
        if kind == "ratio" and len(lst) > 1:
            head = lst[0].split("] ")[0] + "] "
            lst = [lst[0]] + [
                m[len(head):] if m.startswith(head) else m for m in lst[1:]
            ]
        return lst

    out = []
    for key, g in groups.items():
        pid, seq, frame, tid = key[:4]
        msgs = _fmt_msgs(g["msgs"])
        old_msgs = _fmt_msgs(g["old_msgs"])
        cams = [c for c in CAM_ORDER if c in g["cams"]] + sorted(
            c for c in g["cams"] if c not in CAM_ORDER
        )
        cls_val = g.get("class") or "Unspecified"
        sub_val = g.get("sub_class") or ""
        etype_str = "+".join(g["types"])
        old_etype_str = "+".join(g["old_types"]) if g["old_types"] else etype_str
        row_out = {
            "package_id": pid,
            "package": names.get(pid.lower(), pid),
            "sequence": seq,
            "frame": frame,
            "tracking_id": tid,
            "class": cls_val,
            "sub_class": sub_val,
            "class_subclass": g.get("class_subclass") or format_class_subclass(cls_val, sub_val),
            "error_type": etype_str,
            "message": " · ".join(msgs),
            "old_message": " · ".join(old_msgs),
            "camera": ",".join(cams),
        }
        if old_etype_str != etype_str:
            row_out["old_error_type"] = old_etype_str
        if "size_groups" in g:
            row_out["size_groups"] = g["size_groups"]
        if "all_frames" in g:
            row_out["all_frames"] = g["all_frames"]
        out.append(row_out)
    out.sort(key=error_row_sort_key)
    result["rows"] = out
    result["error_count"] = len(out)
    if "error_sequence_count" in result:
        result["error_sequence_count"] = len({(r["package_id"], r["sequence"]) for r in out})
    if "error_frame_count" in result:
        result["error_frame_count"] = len(
            {(r["package_id"], r["sequence"], r["frame"]) for r in out}
        )
    return result
