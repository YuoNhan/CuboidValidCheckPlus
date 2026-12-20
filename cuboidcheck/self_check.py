"""Full-stack static + end-to-end verifier for `cuboid-valid-check-plus`.

Run anytime after edits:
    python -m cuboidcheck.self_check
"""

import ast
import builtins
import importlib
import json
import math
import py_compile
import re
import shutil
import subprocess
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
PKG_DIR = ROOT / "cuboidcheck"
EXT_DIR = ROOT / "extension"
WEB_DIR = ROOT / "web"

BUILTIN_NAMES = set(dir(builtins)) | {
    "__name__",
    "__file__",
    "__doc__",
    "__package__",
    "__all__",
}


def check_py_compile():
    py_files = sorted(
        p for p in PKG_DIR.rglob("*.py")
        if "__pycache__" not in p.parts
    )
    for p in py_files:
        py_compile.compile(str(p), doraise=True)
    return len(py_files)


def _audit_ast_file(path: Path):
    src = path.read_text(encoding="utf-8")
    tree = ast.parse(src, filename=str(path))
    errors = []

    def check_block(stmts, parent_scopes, scope_label):
        local_defs = set()

        def scan_binds(node):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                local_defs.add(node.name)
                return
            if isinstance(node, ast.ClassDef):
                local_defs.add(node.name)
                return
            if isinstance(node, (ast.Lambda, ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)):
                return
            if isinstance(node, ast.Import):
                for a in node.names:
                    local_defs.add(a.asname or a.name.split(".")[0])
                return
            if isinstance(node, ast.ImportFrom):
                for a in node.names:
                    if a.name != "*":
                        local_defs.add(a.asname or a.name)
                return
            if isinstance(node, ast.Name) and isinstance(node.ctx, (ast.Store, ast.Del)):
                local_defs.add(node.id)
            if isinstance(node, ast.ExceptHandler) and node.name:
                local_defs.add(node.name)
            if isinstance(node, (ast.Global, ast.Nonlocal)):
                local_defs.update(node.names)
            for child in ast.iter_child_nodes(node):
                scan_binds(child)

        for st in stmts:
            scan_binds(st)

        all_visible = [local_defs] + parent_scopes

        def is_defined(name):
            return name in BUILTIN_NAMES or any(name in sc for sc in all_visible)

        def visit_expr(node, extra_scopes=()):
            if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load):
                if not any(node.id in sc for sc in extra_scopes) and not is_defined(node.id):
                    errors.append(f"{path.relative_to(ROOT)}:{node.lineno} ({scope_label}): undefined name '{node.id}'")
                return
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                for d in node.decorator_list:
                    visit_expr(d, extra_scopes)
                for d in node.args.defaults + [x for x in node.args.kw_defaults if x is not None]:
                    visit_expr(d, extra_scopes)
                arg_names = {a.arg for a in node.args.posonlyargs + node.args.args + node.args.kwonlyargs}
                if node.args.vararg:
                    arg_names.add(node.args.vararg.arg)
                if node.args.kwarg:
                    arg_names.add(node.args.kwarg.arg)
                check_block(node.body, [arg_names] + list(extra_scopes) + all_visible, f"{scope_label}.{node.name}")
                return
            if isinstance(node, ast.ClassDef):
                for d in node.decorator_list + node.bases:
                    visit_expr(d, extra_scopes)
                check_block(node.body, list(extra_scopes) + all_visible, f"{scope_label}.{node.name}")
                return
            if isinstance(node, ast.Lambda):
                arg_names = {a.arg for a in node.args.posonlyargs + node.args.args + node.args.kwonlyargs}
                if node.args.vararg:
                    arg_names.add(node.args.vararg.arg)
                if node.args.kwarg:
                    arg_names.add(node.args.kwarg.arg)
                visit_expr(node.body, (arg_names,) + tuple(extra_scopes))
                return
            if isinstance(node, (ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)):
                comp_scopes = list(extra_scopes)
                for gen in node.generators:
                    visit_expr(gen.iter, comp_scopes)
                    bound = {
                        n.id for n in ast.walk(gen.target)
                        if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store)
                    }
                    comp_scopes = [bound] + comp_scopes
                    for cond in gen.ifs:
                        visit_expr(cond, comp_scopes)
                if isinstance(node, ast.DictComp):
                    visit_expr(node.key, comp_scopes)
                    visit_expr(node.value, comp_scopes)
                else:
                    visit_expr(node.elt, comp_scopes)
                return
            if isinstance(node, ast.NamedExpr):
                visit_expr(node.value, extra_scopes)
                local_defs.add(node.target.id)
                return
            for child in ast.iter_child_nodes(node):
                visit_expr(child, extra_scopes)

        for st in stmts:
            visit_expr(st)

    check_block(tree.body, [], path.name)

    # Check local module attribute accesses like `tracking_attr.check_outside_roi`
    mod_aliases = {}
    for node in tree.body:
        if isinstance(node, ast.ImportFrom) and node.module is not None:
            for a in node.names:
                alias = a.asname or a.name
                if node.level > 0:
                    pkg_parts = list(path.relative_to(ROOT).with_suffix("").parts[:-node.level])
                    if node.module:
                        pkg_parts.extend(node.module.split("."))
                    full_mod = ".".join(pkg_parts)
                else:
                    full_mod = node.module
                if full_mod.startswith("cuboidcheck"):
                    mod_aliases[alias] = (full_mod, a.name)

    for node in ast.walk(tree):
        if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name):
            if node.value.id in mod_aliases:
                full_mod, orig_name = mod_aliases[node.value.id]
                try:
                    mod = importlib.import_module(f"{full_mod}.{orig_name}")
                    if not hasattr(mod, node.attr):
                        errors.append(
                            f"{path.relative_to(ROOT)}:{node.lineno}: missing attribute {full_mod}.{orig_name}.{node.attr}"
                        )
                except ModuleNotFoundError:
                    pass

    return errors


def check_python_ast_and_isolation():
    py_files = sorted(p for p in PKG_DIR.rglob("*.py") if "__pycache__" not in p.parts)
    all_errors = []
    for p in py_files:
        all_errors.extend(_audit_ast_file(p))
        src = p.read_text(encoding="utf-8")
        if "write_json" in src and p.name not in ("bridge.py", "autofix.py", "self_check.py"):
            all_errors.append(f"Unauthorized write_json reference in {p.relative_to(ROOT)}")
    if all_errors:
        raise AssertionError("Python AST / isolation errors:\n  " + "\n  ".join(all_errors))


def _make_mock_calib():
    # Minimal valid camera calibration matching occlusion.cameras_from_calib & validation.build_calib
    cams = []
    for name in ("Camera1", "Camera2", "Camera3", "Camera4"):
        cams.append({
            "name": name,
            "intrinsic": {"Mu": 800.0, "Mv": 800.0, "U0": 640.0, "V0": 360.0, "skew": 0.0, "distortion": {}},
            "lidar_to_camera": {
                "rotation": [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]],
                "translation": [0.0, 0.0, 0.0],
            },
            "src_size": [1280, 720],
        })
    return {"cameras": cams}


def _make_obj(
    tid,
    category,
    sub_class,
    loc,
    dims=(4.5, 1.85, 1.5),
    yaw_rad=0.0,
    occlusion=0,
    truncation=0,
    cams=("front",),
):
    L, W, H = dims
    qz = math.sin(yaw_rad / 2.0)
    qw = math.cos(yaw_rad / 2.0)
    return {
        "tracking_id": tid,
        "category": category,
        "sub_class": sub_class,
        "length": L,
        "width": W,
        "height": H,
        "pose_in_lidar": {
            "location": list(loc),
            "orientation": [0.0, 0.0, qz, qw],
        },
        "pose_in_vehicle": {
            "location": list(loc),
            "orientation": [0.0, 0.0, yaw_rad],
            "order": "EXYZ",
        },
        "pose_in_lidar_target": {
            "orientation": [0.0, 0.0, yaw_rad],
            "order": "EXYZ",
        },
        "cameras": [
            {
                "name": cam,
                "bbox": [100, 100, 220, 220],
                "occlusion": occlusion,
                "truncation": truncation,
            }
            for cam in cams
        ],
    }


def check_e2e_pipeline():
    from . import ado_rows, pipeline
    from .checks import autofix

    pkg_id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
    seq_id = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
    seq_name = "20261209_000000_00"

    frames_data = {
        "calib": _make_mock_calib(),
        # Frame 1: outside_roi (x=28), tc_null (truncation=None), class_change (sedan->suv),
        # size_sync+ratio_class, heading_rule (stopper wrong L>W), id_missing starts
        "ann_1": {
            "object_list": [
                _make_obj(1, "vehicle", "sedan", (10.0, 0.0, 0.0), dims=(6.2, 1.85, 1.5), truncation=None),
                _make_obj(2, "vehicle", "sedan", (28.0, 0.0, 0.0), dims=(4.5, 1.85, 1.5)),
                _make_obj(3, "parking_obstacle", "stopper", (8.0, 2.0, 0.0), dims=(1.2, 0.25, 0.15)),
                _make_obj(4, "vehicle", "sedan", (12.0, -3.0, 0.0), dims=(4.5, 1.85, 1.5), yaw_rad=0.0),
            ]
        },
        # Frame 2: ID 1 missing (triggers id_missing + ROI_STRADDLE_TOL_M path!), ID 4 yaw flip pi
        "ann_2": {
            "object_list": [
                _make_obj(2, "vehicle", "sedan", (28.0, 0.0, 0.0), dims=(4.5, 1.85, 1.5)),
                _make_obj(4, "vehicle", "sedan", (12.0, -3.0, 0.0), dims=(4.5, 1.85, 1.5), yaw_rad=math.pi),
            ]
        },
        # Frame 3: ID 1 back as suv & changed dims (triggers class_change + ratio_class+size_sync!), ID 4 yaw back to 0
        "ann_3": {
            "object_list": [
                _make_obj(1, "vehicle", "suv", (10.0, 0.0, 0.0), dims=(4.5, 1.85, 1.5)),
                _make_obj(2, "vehicle", "sedan", (28.0, 0.0, 0.0), dims=(4.5, 1.85, 1.5)),
                _make_obj(4, "vehicle", "sedan", (12.0, -3.0, 0.0), dims=(4.5, 1.85, 1.5), yaw_rad=0.0),
            ]
        },
    }

    class MockBridge:
        def get_package(self, pid):
            return {"packageId": pid, "packageName": "Cuboid_SelfCheck"}

        def list_sequences(self, pid):
            return [{"sequenceId": seq_id, "sequenceName": seq_name}]

        def list_files(self, sid):
            return {
                "CALIBRATION": [{"fileId": "calib", "fileName": "calib.json"}],
                "ANNOTATION": [
                    {"fileId": "ann_1", "fileName": "0000_ann.json"},
                    {"fileId": "ann_2", "fileName": "0001_ann.json"},
                    {"fileId": "ann_3", "fileName": "0002_ann.json"},
                ],
                "PCD": [
                    {"fileId": "p1", "fileName": "0000_pcd.pcd"},
                    {"fileId": "p2", "fileName": "0001_pcd.pcd"},
                    {"fileId": "p3", "fileName": "0002_pcd.pcd"},
                ],
                "IMAGE": [
                    {"fileId": "i1", "fileName": "0000_IMG_Camera1.jpg"},
                    {"fileId": "i2", "fileName": "0001_IMG_Camera1.jpg"},
                    {"fileId": "i3", "fileName": "0002_IMG_Camera1.jpg"},
                ],
            }

        def read_json(self, file_id):
            return frames_data[file_id]

        def read_json_files(self, files, on_item=None):
            out = []
            tot = len(files)
            for idx, entry in enumerate(files, 1):
                out.append((entry, self.read_json(entry["fileId"]), None))
                if on_item is not None:
                    on_item(idx, tot, entry)
            return out

    res = pipeline.run_all_checks(MockBridge(), {"package_id": pkg_id})
    for kind in ("cuboid", "ratio", "po_dim", "occlusion"):
        ado_rows.to_ado(res[kind], kind)

    cub_types = {r["error_type"] for r in res["cuboid"]["rows"]}
    rat_types = {r["error_type"] for r in res["ratio"]["rows"]}
    tr_types = {r["error_type"] for r in res["tracking_attr"]["rows"]}
    add_types = {r["error_type"] for r in res["addition"]["rows"]}
    out_types = {r["error_type"] for r in res["outside_roi"]["rows"]}

    assert "tc_null" in cub_types, cub_types
    assert "ratio_class+size_sync" in rat_types, rat_types
    assert "class_change" in tr_types and "id_missing" in tr_types, tr_types
    assert "heading_rule" in add_types and "vehicle_yaw_flip" in add_types, add_types
    assert "outside_roi" in out_types, out_types

    # Test pure autofix helpers in-memory (no Bridge write)
    tc_obj = json.loads(json.dumps(frames_data["ann_1"]["object_list"][0]))
    tc_fixed, tc_changed = autofix.zero_object_null_truncation(tc_obj)
    assert tc_changed is True
    assert tc_fixed["cameras"][0]["truncation"] == 0

    hd_obj = json.loads(json.dumps(frames_data["ann_1"]["object_list"][2]))
    hd_fixed, hd_changed = autofix.align_object_heading(hd_obj, _make_mock_calib(), {})
    assert hd_changed is True
    assert hd_fixed["length"] <= hd_fixed["width"] + 1e-6

    # Test parallel-to-ego majority consistency (heading.py & autofix.py)
    from .checks import heading as _hd_mod
    par_frames = [
        (1, {
            "object_list": [
                _make_obj(21, "parking_obstacle", "stopper", (5.0, 2.0, 0.0), dims=(0.25, 1.0, 0.15), yaw_rad=math.pi / 2.0),
                _make_obj(22, "parking_obstacle", "stopper", (8.0, 2.0, 0.0), dims=(0.25, 1.0, 0.15), yaw_rad=math.pi / 2.0),
                _make_obj(23, "parking_obstacle", "stopper", (8.0, -2.0, 0.0), dims=(0.25, 1.0, 0.15), yaw_rad=-math.pi / 2.0),
            ]
        })
    ]
    par_rows = _hd_mod.check_heading_errors(par_frames, seq_name, pkg_id, "Cuboid_SelfCheck", {})
    par_hits = [r for r in par_rows if "parallel heading" in r["message"]]
    assert len(par_hits) == 1 and str(par_hits[0]["tracking_id"]) == "23", par_rows
    par_obj = json.loads(json.dumps(par_frames[0][1]["object_list"][2]))
    par_fixed, par_changed = autofix.align_object_heading(
        par_obj, _make_mock_calib(), {}, preferred_parallel_sign=1
    )
    assert par_changed is True and par_fixed["pose_in_lidar_target"]["orientation"][2] > 0.0

    # Regression Test 1: Split-frame parallel stoppers with angled yaw (+87 deg vs -87 deg -> +93 deg)
    angled_frames = [
        (1, {
            "object_list": [
                _make_obj(901, "parking_obstacle", "stopper", (5.0, 2.0, 0.0), dims=(0.25, 1.0, 0.15), yaw_rad=math.radians(87.0)),
                _make_obj(902, "parking_obstacle", "stopper", (7.0, 2.0, 0.0), dims=(0.25, 1.0, 0.15), yaw_rad=math.radians(87.0)),
                _make_obj(903, "parking_obstacle", "stopper", (9.0, 2.0, 0.0), dims=(0.25, 1.0, 0.15), yaw_rad=math.radians(87.0)),
                _make_obj(904, "parking_obstacle", "stopper", (9.0, -2.0, 0.0), dims=(0.25, 1.0, 0.15), yaw_rad=math.radians(-87.0)),
            ]
        })
    ]
    ang_rows = _hd_mod.check_heading_errors(angled_frames, seq_name, pkg_id, "Cuboid_SelfCheck", {})
    assert len(ang_rows) == 1 and str(ang_rows[0]["tracking_id"]) == "904" and "parallel heading" in ang_rows[0]["message"], ang_rows
    ang_fixed, ang_changed = autofix.align_object_heading(
        json.loads(json.dumps(angled_frames[0][1]["object_list"][3])),
        _make_mock_calib(),
        {},
        preferred_parallel_sign=1,
    )
    assert ang_changed is True
    assert math.isclose(math.degrees(ang_fixed["pose_in_lidar_target"]["orientation"][2]), 93.0, abs_tol=0.1)
    angled_frames[0][1]["object_list"][3] = ang_fixed
    ang_after = _hd_mod.check_heading_errors(angled_frames, seq_name, pkg_id, "Cuboid_SelfCheck", {})
    assert ang_after == [], ang_after

    # Regression Test 2: Single speedbump flipping across frames (+88, +88, -88, +88 -> +92)
    sb_frames = [
        (1, {"object_list": [_make_obj(31, "parking_obstacle", "speedbump", (8.0, 0.0, 0.0), dims=(1.5, 4.0, 0.2), yaw_rad=math.radians(88.0))]}),
        (2, {"object_list": [_make_obj(31, "parking_obstacle", "speedbump", (7.0, 0.0, 0.0), dims=(1.5, 4.0, 0.2), yaw_rad=math.radians(88.0))]}),
        (3, {"object_list": [_make_obj(31, "parking_obstacle", "speedbump", (6.0, 0.0, 0.0), dims=(1.5, 4.0, 0.2), yaw_rad=math.radians(-88.0))]}),
        (4, {"object_list": [_make_obj(31, "parking_obstacle", "speedbump", (5.0, 0.0, 0.0), dims=(1.5, 4.0, 0.2), yaw_rad=math.radians(88.0))]}),
    ]
    sb_rows = _hd_mod.check_heading_errors(sb_frames, seq_name, pkg_id, "Cuboid_SelfCheck", {})
    assert len(sb_rows) == 1 and sb_rows[0]["frame"] == 3 and "parallel heading" in sb_rows[0]["message"], sb_rows
    sb_fixed, sb_changed = autofix.align_object_heading(
        json.loads(json.dumps(sb_frames[2][1]["object_list"][0])),
        _make_mock_calib(),
        {},
        preferred_parallel_sign=1,
    )
    assert sb_changed is True
    assert math.isclose(math.degrees(sb_fixed["pose_in_lidar_target"]["orientation"][2]), 92.0, abs_tol=0.1)
    sb_frames[2][1]["object_list"][0] = sb_fixed
    sb_after = _hd_mod.check_heading_errors(sb_frames, seq_name, pkg_id, "Cuboid_SelfCheck", {})
    assert sb_after == [], sb_after

    # Regression Test 3: Global Map (GM) file filtering matching ado.treed.ai iF(files)
    from .checks.common import split_frame_files
    gm_test_files = {
        "PCD": [
            {"fileId": "p0", "fileName": "0000_lidar.pcd", "directoryPath": "01_pcd"},
            {"fileId": "p1", "fileName": "0001_lidar.pcd", "directoryPath": "01_pcd"},
            {"fileId": "p2", "fileName": "0002_lidar.pcd", "directoryPath": "01_pcd"},
            {"fileId": "pgm_dir", "fileName": "1000_map.pcd.gz", "directoryPath": "05_gm"},
            {"fileId": "pgm_iso", "fileName": "2000_seq_000000.pcd", "directoryPath": "01_pcd"},
        ],
        "IMAGE": [
            {"fileId": "im0", "fileName": "0000_IMG_Camera1.jpg"},
            {"fileId": "im1", "fileName": "0001_IMG_Camera1.jpg"},
            {"fileId": "im2", "fileName": "0002_IMG_Camera1.jpg"},
        ],
        "ANNOTATION": [
            {"fileId": "a0", "fileName": "0000_lidar.json", "directoryPath": "04_ann"},
            {"fileId": "a1", "fileName": "0001_lidar.json", "directoryPath": "04_ann"},
            {"fileId": "a2", "fileName": "0002_lidar.json", "directoryPath": "04_ann"},
            {"fileId": "agm_dir", "fileName": "1000_map.json", "directoryPath": "05_gm"},
            {"fileId": "agm_iso", "fileName": "2000_seq_000000.json", "directoryPath": "04_ann"},
        ],
    }
    fr_pcds, fr_anns = split_frame_files(gm_test_files)
    assert [f["fileId"] for f in fr_pcds] == ["p0", "p1", "p2"], fr_pcds
    assert [f["fileId"] for f in fr_anns] == ["a0", "a1", "a2"], fr_anns


def check_server_security_and_cache():
    from . import server as srv

    class CountingClient:
        def __init__(self):
            self.seq_calls = 0
            self.file_calls = 0
            self.read_calls = 0

        def list_sequences(self, pkg_id):
            self.seq_calls += 1
            return [{"sequenceId": "sc-seq-1", "sequenceName": "seq_sc"}]

        def list_files(self, seq_id):
            self.file_calls += 1
            return {"ANNOTATION": [{"fileId": "f1", "fileName": "0000_ann.json"}]}

        def read_json(self, file_id):
            self.read_calls += 1
            return {"object_list": [{"tracking_id": 42}]}

    app_cli = srv.app.test_client()
    r_home = app_cli.get("/")
    assert r_home.status_code == 200
    csp = r_home.headers.get("Content-Security-Policy", "")
    assert "script-src 'self'" in csp and "'unsafe-inline'" not in csp.split("script-src")[1].split(";")[0]

    r_evil = app_cli.get("/api/last_result", headers={"Host": "evil.example.com"})
    assert r_evil.status_code == 403

    fake = CountingClient()
    with srv._SEQ_META_CACHE_LOCK:
        srv._PKG_SEQS_CACHE.clear()
        srv._SEQ_ANN_CACHE.clear()
    with patch.object(srv, "client", fake), patch.object(srv.datastorage, "resolve_task_or_uuid", return_value=("cccccccc-cccc-cccc-cccc-cccccccccccc", "Task_SC")):
        c1 = app_cli.get("/api/check_frame_object?package_id=Task_SC&sequence=seq_sc&frame=1&tracking_id=42")
        c2 = app_cli.get("/api/check_frame_object?package_id=Task_SC&sequence=seq_sc&frame=1&tracking_id=99")
        assert c1.status_code == 200 and c1.get_json()["exists"] is True
        assert c2.status_code == 200 and c2.get_json()["exists"] is False
        assert fake.seq_calls == 1 and fake.file_calls == 1 and fake.read_calls == 2


def check_extension_and_web_contracts():
    manifest = json.loads((EXT_DIR / "manifest.json").read_text(encoding="utf-8"))
    assert "storage" in (manifest.get("permissions") or [])
    ado_cs_list = [cs for cs in manifest["content_scripts"] if "https://ado.treed.ai/*" in cs["matches"]]
    ado_cs = ado_cs_list[0]
    assert ado_cs["js"] == ["ado-dom.js", "ado-actions.js", "ado-better.js", "ado-simplify.js", "ado-cam360.js", "content-ado.js"]
    assert any(cs.get("world") == "MAIN" and cs["js"] == ["ado-main-hook.js"] for cs in ado_cs_list)

    ado_dom = (EXT_DIR / "ado-dom.js").read_text(encoding="utf-8")
    ado_act = (EXT_DIR / "ado-actions.js").read_text(encoding="utf-8")
    ado_better = (EXT_DIR / "ado-better.js").read_text(encoding="utf-8")
    ado_simplify = (EXT_DIR / "ado-simplify.js").read_text(encoding="utf-8")
    ado_cnt = (EXT_DIR / "content-ado.js").read_text(encoding="utf-8")
    ext_bg = (EXT_DIR / "background.js").read_text(encoding="utf-8")
    ext_cvc = (EXT_DIR / "content-cvc.js").read_text(encoding="utf-8")
    web_br = (WEB_DIR / "js" / "06-ado-bridge.js").read_text(encoding="utf-8")

    dom_exports = set(re.findall(r"\b([A-Za-z0-9_$]+)\s*[,:]", ado_dom.split("window.__CVC_ADO_DOM__ = {")[1].split("};")[0]))
    act_exports = set(re.findall(r"\b([A-Za-z0-9_$]+)\s*[,:]", ado_act.split("window.__CVC_ADO_ACTIONS__ = {")[1].split("};")[0]))
    for src in (ado_act, ado_better, ado_simplify, ado_cnt):
        used_d = set(re.findall(r"\bD\.([A-Za-z0-9_$]+)", src))
        missing = sorted(used_d - dom_exports)
        if missing:
            raise AssertionError(f"Missing D.* exports: {missing}")
    missing_a = sorted(set(re.findall(r"\bA\.([A-Za-z0-9_$]+)", ado_cnt)) - act_exports)
    if missing_a:
        raise AssertionError(f"Missing A.* exports: {missing_a}")

    web_actions = set(re.findall(r"sendAdoBridgeRequest\(\s*'([^']+)'", web_br))
    cvc_allow = set(re.findall(r"'([^']+)'", re.search(r"ALLOWED_ACTIONS\s*=\s*new Set\(\[([^\]]+)\]\)", ext_cvc).group(1)))
    bg_handlers = set(re.findall(r"msg\.action\s*===\s*'([^']+)'", ext_bg))
    assert not (web_actions - cvc_allow), web_actions - cvc_allow
    assert not (web_actions - bg_handlers), web_actions - bg_handlers

    srv_routes = set(re.findall(r'@app\.route\("([^"]+)"', (PKG_DIR / "server.py").read_text(encoding="utf-8")))
    web_all = "\n".join(p.read_text(encoding="utf-8") for p in sorted((WEB_DIR / "js").glob("*.js")))
    for api in set(re.findall(r"['\"](/api/[a-zA-Z0-9_/-]+)", web_all)):
        if not any(r == api or ("<" in r and api.startswith(r.split("<")[0])) for r in srv_routes):
            raise AssertionError(f"Web calls unknown Flask route: {api}")

    node_bin = shutil.which("node")
    if node_bin:
        js_files = list(EXT_DIR.glob("*.js")) + list((WEB_DIR / "js").glob("*.js"))
        for jf in EXT_DIR.glob("*.js"):
            js_src = jf.read_text(encoding="utf-8")
            if re.search(r"querySelector(?:All)?\([^)]*\[viewBox\]", js_src):
                raise AssertionError(f"Case-sensitive SVG [viewBox] CSS selector in {jf.name}")
        for jf in js_files:
            subprocess.run([node_bin, "--check", str(jf)], check=True)
        audit_js = r"""
const fs = require('fs');
const path = require('path');
function stripLiterals(code) {
  let out = '';
  let i = 0;
  const n = code.length;
  let prevSig = ';';
  let prevWord = '';
  const regexPrev = new Set(['=', '(', '[', ',', ':', '!', '&', '|', '?', ';', '{', '}', '\n', '+', '-', '*', '%', '~', '^', '<', '>']);
  const regexWords = new Set(['return', 'typeof', 'void', 'delete', 'throw', 'case', 'in', 'of', 'else', 'yield', 'await', 'do', 'new']);
  const tmplBraceStack = [];
  function readTemplateTail() {
    while (i < n && code[i] !== '`') {
      if (code[i] === '\\') { i += 2; continue; }
      if (code[i] === '$' && code[i + 1] === '{') {
        i += 2;
        out += ' + (';
        tmplBraceStack.push(1);
        prevSig = '(';
        prevWord = '';
        return;
      }
      if (code[i] === '\n') out += '\n';
      i++;
    }
    if (code[i] === '`') i++;
    out += ')';
    prevSig = '"';
    prevWord = '';
  }
  while (i < n) {
    const ch = code[i];
    const next = code[i + 1];
    if (ch === '/' && next === '/') {
      while (i < n && code[i] !== '\n') i++;
      out += '\n';
      prevSig = '\n';
      prevWord = '';
    } else if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) {
        if (code[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
    } else if (ch === '"' || ch === "'") {
      const q = ch;
      i++;
      out += '""';
      while (i < n && code[i] !== q) {
        if (code[i] === '\\') i += 2;
        else {
          if (code[i] === '\n') out += '\n';
          i++;
        }
      }
      i++;
      prevSig = '"';
      prevWord = '';
    } else if (ch === '`') {
      i++;
      out += '(""';
      readTemplateTail();
    } else if (ch === '/' && (regexPrev.has(prevSig) || regexWords.has(prevWord))) {
      i++;
      let inClass = false;
      while (i < n && code[i] !== '\n' && (inClass || code[i] !== '/')) {
        if (code[i] === '\\') { i += 2; continue; }
        if (code[i] === '[') inClass = true;
        else if (code[i] === ']') inClass = false;
        i++;
      }
      if (code[i] === '/') i++;
      while (i < n && /[a-z]/i.test(code[i])) i++;
      out += '""';
      prevSig = '/';
      prevWord = '';
    } else if (/[A-Za-z_$]/.test(ch)) {
      let w = ch;
      i++;
      while (i < n && /[\w$]/.test(code[i])) w += code[i++];
      out += w;
      prevSig = 'w';
      prevWord = w;
    } else {
      if (tmplBraceStack.length) {
        if (ch === '{') tmplBraceStack[tmplBraceStack.length - 1]++;
        else if (ch === '}') {
          tmplBraceStack[tmplBraceStack.length - 1]--;
          if (tmplBraceStack[tmplBraceStack.length - 1] === 0) {
            tmplBraceStack.pop();
            out += ')';
            i++;
            readTemplateTail();
            continue;
          }
        }
      }
      out += ch;
      if (!/[ \t\r]/.test(ch)) { prevSig = ch; prevWord = ''; }
      i++;
    }
  }
  return out;
}
function collectVarNames(clean) {
  const decls = new Set();
  for (const m of clean.matchAll(/\bfunction\s+([A-Za-z_$][\w$]*)/g)) decls.add(m[1]);
  for (const m of clean.matchAll(/\b(?:var|let|const)\s+/g)) {
    let idx = m.index + m[0].length;
    while (idx < clean.length && /[ \t]/.test(clean[idx])) idx++;
    if (clean[idx] === '{' || clean[idx] === '[') {
      const open = clean[idx], close = open === '{' ? '}' : ']';
      let depth = 0, buf = '';
      while (idx < clean.length) {
        const c = clean[idx++];
        if (c === open) depth++;
        else if (c === close) { depth--; if (depth === 0) break; }
        else buf += c;
      }
      for (const part of buf.split(',')) {
        const tok = (open === '{' ? part.split(':').pop() : part).split('=')[0].trim().replace(/^\.\.\./, '');
        if (/^[A-Za-z_$][\w$]*$/.test(tok)) decls.add(tok);
      }
      continue;
    }
    let dParen = 0, dCurly = 0, dBrack = 0, buf = '';
    while (idx < clean.length) {
      const c = clean[idx++];
      if (dParen === 0 && dCurly === 0 && dBrack === 0 && (c === ';' || c === '\n')) break;
      if (dParen === 0 && dCurly === 0 && dBrack === 0 && c === ',') {
        const id = buf.trim().match(/^([A-Za-z_$][\w$]*)/);
        if (id) decls.add(id[1]);
        buf = '';
        continue;
      }
      if (c === '(') dParen++; else if (c === ')' && dParen > 0) dParen--;
      else if (c === '{') dCurly++; else if (c === '}' && dCurly > 0) dCurly--;
      else if (c === '[') dBrack++; else if (c === ']' && dBrack > 0) dBrack--;
      buf += c;
    }
    const id = buf.trim().match(/^([A-Za-z_$][\w$]*)/);
    if (id) decls.add(id[1]);
  }
  for (const m of clean.matchAll(/\bfunction(?:\s+[A-Za-z_$][\w$]*)?\s*\(([^)]*)\)/g)) {
    for (const p of m[1].split(',')) {
      const tok = p.replace(/[{}[\]]/g, ' ').split(':')[0].split('=')[0].trim();
      for (const id of tok.matchAll(/[A-Za-z_$][\w$]*/g)) decls.add(id[0]);
    }
  }
  for (const m of clean.matchAll(/\(([^()]*)\)\s*=>/g)) {
    for (const p of m[1].split(',')) {
      const tok = p.replace(/[{}[\]]/g, ' ').split(':')[0].split('=')[0].trim();
      for (const id of tok.matchAll(/[A-Za-z_$][\w$]*/g)) decls.add(id[0]);
    }
  }
  for (const m of clean.matchAll(/\b([A-Za-z_$][\w$]*)\s*=>/g)) decls.add(m[1]);
  for (const m of clean.matchAll(/\bcatch\s*\(\s*([A-Za-z_$][\w$]*)\s*\)/g)) decls.add(m[1]);
  return decls;
}
const builtins = new Set([
  'if','else','for','while','do','switch','case','break','continue','return','throw','try','catch','finally',
  'new','typeof','instanceof','in','void','delete','true','false','null','undefined','NaN','Infinity','this',
  'var','let','const','function','default','of','async','await','arguments','class','extends','super','static',
  'window','document','location','navigator','localStorage','sessionStorage','console','history','screen',
  'setTimeout','clearTimeout','setInterval','clearInterval','requestAnimationFrame','cancelAnimationFrame',
  'fetch','FormData','Blob','FileReader','URL','URLSearchParams','AbortController','Promise','Error','TypeError',
  'Object','Array','String','Number','Boolean','Math','Date','JSON','RegExp','Map','Set','Symbol',
  'isNaN','isFinite','parseInt','parseFloat','encodeURIComponent','decodeURIComponent',
  'Event','CustomEvent','HTMLElement','Node','MutationObserver','ResizeObserver','alert','confirm','prompt',
  'queueMicrotask','atob','btoa','performance','chrome','crypto','HTMLSelectElement','HTMLInputElement',
  'MouseEvent','PointerEvent','KeyboardEvent','WheelEvent','TextDecoder','ArrayBuffer','RangeError','SyntaxError'
]);
const root = process.argv[1];
const groups = [['web/js', fs.readdirSync(path.join(root, 'web/js')).filter(f => f.endsWith('.js')).sort().map(f => path.join(root, 'web/js', f))]];
for (const f of fs.readdirSync(path.join(root, 'extension')).filter(f => f.endsWith('.js')).sort()) {
  groups.push(['extension/' + f, [path.join(root, 'extension', f)]]);
}
for (const [label, paths] of groups) {
  const clean = stripLiterals(paths.map(p => fs.readFileSync(p, 'utf8')).join('\n'));
  const decls = collectVarNames(clean);
  const bad = [];
  for (const m of clean.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)\b(?!\s*:)/g)) {
    const id = m[1];
    if ((id === 'get' || id === 'set') && /^\s*\([^)]*\)\s*\{/.test(clean.slice(m.index + id.length))) continue;
    if (!decls.has(id) && !builtins.has(id)) bad.push(id);
  }
  if (bad.length) {
    console.error(label + ': undeclared identifiers: ' + [...new Set(bad)].join(', '));
    process.exit(1);
  }
}
"""
        subprocess.run([node_bin, "-e", audit_js, str(ROOT)], check=True)
        return len(js_files)
    return 0


def check_audit_regressions():
    from . import bridge, progress, server as srv
    from .checks import autofix, common

    # 1. Jobless request_cancel(None) must not poison default job scope
    progress.request_cancel(None)
    assert progress.is_cancelled() is False

    # 2. RateLimiter.take(n) where n > burst completes without hanging
    limiter = bridge.RateLimiter(10.0)
    limiter.burst = 2.0
    limiter.tokens = 2.0
    limiter.take(5)

    # 3. common.safe_float(NaN) & filter_frame_images
    assert common.safe_float(float("nan")) is None
    assert common.safe_float("3.5") == 3.5
    kept_imgs = common.filter_frame_images({
        "IMAGE": [
            {"fileId": "i0", "fileName": "0000_IMG_Camera1.jpg", "directoryPath": "02_img"},
            {"fileId": "igm", "fileName": "1000_gm_Camera1.jpg", "directoryPath": "05_gm"},
        ],
        "POINT_CLOUD": [],
    })
    assert [i["fileId"] for i in kept_imgs] == ["i0"], kept_imgs

    # 4. autofix.align_object_heading with Camera1, flat 3x3 matrix, and Euler pose_in_vehicle
    eye3_flat = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]
    cam_rot_flat = [0.0, -1.0, 0.0, 0.0, 0.0, -1.0, 1.0, 0.0, 0.0]
    calib = {
        "lidar_to_target": {"rotation": eye3_flat, "translation": [0.0, 0.0, 0.0]},
        "lidar_to_vehicle": {"rotation": eye3_flat, "translation": [0.0, 0.0, 0.0]},
        "cameras": [{
            "name": "Camera1",
            "intrinsic": {"Mu": 500.0, "Mv": 500.0, "U0": 320.0, "V0": 240.0, "skew": 0.0, "distortion": {}},
            "lidar_to_camera": {"rotation": cam_rot_flat, "translation": [0.0, 0.0, 0.0]},
            "src_size": [640, 480],
        }],
    }
    obj = {
        "tracking_id": 7,
        "category": "Obstacle",
        "sub_class": "cone",
        "length": 0.4,
        "width": 0.6,
        "height": 0.7,
        "pose_in_lidar": {"location": [8.0, 0.0, 0.0], "orientation": [0.0, 0.0, 0.70710678, 0.70710678]},
        "pose_in_vehicle": {"location": [8.0, 0.0, 0.0], "orientation": [0.0, 0.0, 1.5707963], "order": "EXYZ"},
        "pose_in_lidar_target": {"location": [8.0, 0.0, 0.0], "orientation": [0.0, 0.0, 1.5707963], "order": "EXYZ"},
        "cameras": [{"name": "front", "pose_in_camera": {"location": [0.0, 0.0, 8.0], "orientation": [0.0, 0.0, 0.0, 1.0]}}],
    }
    updated, changed = autofix.align_object_heading(obj, calib, {})
    assert changed is True
    assert updated["length"] == updated["width"] == 0.6
    assert isinstance(updated["pose_in_vehicle"]["orientation"], list)
    assert len(updated["cameras"][0]["pose_in_camera"]["orientation"]) == 4

    # 5. autofix._resolve_sequence_annotations rejects missing sequenceId
    try:
        autofix._resolve_sequence_annotations(None, {"name": "no_id", "data": {"sequenceName": "seq_only"}})
    except ValueError as exc:
        assert "sequenceId" in str(exc)
    else:
        raise AssertionError("Expected ValueError for missing sequenceId")

    # 6. server._is_allowed_origin_or_referer rejects cross-port Origin
    assert srv._is_allowed_origin_or_referer("http://127.0.0.1:9999") is False
    assert srv._is_allowed_origin_or_referer(f"http://127.0.0.1:{srv.settings.SERVER_PORT}") is True
    app_cli = srv.app.test_client()
    r_xport = app_cli.post("/api/cancel_check", json={}, headers={"Origin": "http://127.0.0.1:9999"})
    assert r_xport.status_code == 403

    # 7. web/index.html keeps #oldFileInput outside #oldDropZone
    html_src = (WEB_DIR / "index.html").read_text(encoding="utf-8")
    drop_seg = html_src.split('id="oldDropZone"')[1].split("</div>")[0]
    assert 'id="oldFileInput"' not in drop_seg and 'id="oldFileInput"' in html_src

    # 8. Parallel Majority Auto-Fix preserves exempt majority frames and eliminates errors on re-check
    from .checks import heading as hd

    def _qz_deg(deg):
        h = math.radians(deg) * 0.5
        return [0.0, 0.0, math.sin(h), math.cos(h)]

    def _mk_stopper(tid, yaw_deg, L=0.2, W=0.6):
        return {
            "tracking_id": tid,
            "category": "parking_obstacle",
            "sub_class": "stopper",
            "length": L,
            "width": W,
            "height": 0.15,
            "pose_in_lidar": {"location": [4.0, float(tid), 0.0], "orientation": _qz_deg(yaw_deg)},
            "pose_in_vehicle": {"location": [4.0, float(tid), 0.0], "orientation": _qz_deg(yaw_deg)},
            "pose_in_lidar_target": {"location": [4.0, float(tid), 0.0], "orientation": [0.0, 0.0, math.radians(yaw_deg)], "order": "EXYZ"},
            "cameras": [],
        }

    par_frames = {
        "a1": {"object_list": [_mk_stopper(1, -89.0), _mk_stopper(2, -91.2), _mk_stopper(3, 89.5)]},
        "a2": {"object_list": [_mk_stopper(1, -89.0), _mk_stopper(2, -91.2), _mk_stopper(3, -89.5)]},
        "cal": calib,
    }

    class _ParMockClient:
        def __init__(self):
            self.data = {k: json.loads(json.dumps(v)) for k, v in par_frames.items()}

        def list_files(self, _seq_id):
            return {
                "CALIBRATION": [{"fileId": "cal", "fileName": "calib.json"}],
                "ANNOTATION": [
                    {"fileId": "a1", "fileName": "0000_lidar.json", "directoryPath": "04_ann"},
                    {"fileId": "a2", "fileName": "0001_lidar.json", "directoryPath": "04_ann"},
                ],
            }

        def read_json(self, fid):
            return json.loads(json.dumps(self.data[fid]))

        def read_json_files(self, entries, on_item=None):
            out = []
            tot = len(entries)
            for idx, e in enumerate(entries, start=1):
                obj = self.read_json(e["fileId"])
                if on_item:
                    on_item(idx, tot, e)
                out.append((e, obj, None))
            return out

        def write_json(self, fid, obj):
            self.data[fid] = json.loads(json.dumps(obj))

        def send_object_counts(self, _updates):
            return True

        def get_sequence(self, _seq_id):
            return {"sequenceId": "seq-par-1", "sequenceName": "seq_par", "packageId": "pkg-par"}

        def get_package(self, _pkg_id):
            return {"packageId": "pkg-par", "packageName": "PkgPar"}

    pm_cli = _ParMockClient()
    raw_seq = {"name": "seq_par", "data": {"sequenceId": "seq-par-1", "sequenceName": "seq_par"}}
    pre_errs = hd.check_heading_errors(
        [(1, pm_cli.read_json("a1")), (2, pm_cli.read_json("a2"))],
        "seq_par", "pkg-par", "PkgPar", {},
    )
    assert len(pre_errs) == 1 and pre_errs[0]["tracking_id"] == "3", pre_errs

    fix_res = autofix.fix_heading_across_sequence(pm_cli, raw_seq, ["2", "3"], aliases={}, scope="all")
    assert fix_res["ok"] is True and fix_res["updated_objects"] == 1, fix_res
    post_errs = hd.check_heading_errors(
        [(1, pm_cli.read_json("a1")), (2, pm_cli.read_json("a2"))],
        "seq_par", "pkg-par", "PkgPar", {},
    )
    assert post_errs == [], f"Expected 0 errors after Parallel Majority Auto-Fix, got: {post_errs}"

    # 9. Vehicle Size / Class Advisory Warnings do not count as real errors
    from .checks import advisory

    adv_frames = [
        (1, {"object_list": [
            {"tracking_id": 10, "category": "vehicle", "sub_class": "sedan", "length": 4.5, "width": 1.85, "height": 1.62, "cameras": []},
            {"tracking_id": 11, "category": "vehicle", "sub_class": "suv", "length": 4.6, "width": 1.9, "height": 1.50, "cameras": []},
            {"tracking_id": 12, "category": "vehicle", "sub_class": "sedan", "length": 4.5, "width": 1.85, "height": 1.55, "cameras": []},
            {"tracking_id": 13, "category": "vehicle", "sub_class": "suv", "length": 4.6, "width": 1.9, "height": 1.60, "cameras": []},
        ]}),
        (2, {"object_list": [
            {"tracking_id": 10, "category": "vehicle", "sub_class": "sedan", "length": 4.5, "width": 1.85, "height": 1.64, "cameras": []},
        ]}),
    ]
    adv_rows = advisory.check_vehicle_size_advisory(adv_frames, "seq_adv", "pkg-adv", "PkgAdv", {})
    assert len(adv_rows) == 2, adv_rows
    by_tid_adv = {r["tracking_id"]: r for r in adv_rows}
    assert by_tid_adv["10"]["error_type"] == "sedan_height_warn" and by_tid_adv["10"]["all_frames"] == [1, 2]
    assert by_tid_adv["11"]["error_type"] == "suv_height_warn"

    from . import pipeline as pl
    pm_cli.data["a1"]["object_list"].append(
        {"tracking_id": 99, "category": "vehicle", "sub_class": "sedan", "length": 4.5, "width": 1.85, "height": 1.62, "cameras": []}
    )
    adv_pipe_res = pl.run_all_checks(
        pm_cli,
        [{"name": "seq_par.json", "data": {"sequenceId": "seq-par-1", "sequenceName": "seq_par", "packageId": "pkg-par", "files": pm_cli.list_files("seq-par-1")}}],
    )
    assert adv_pipe_res["advisory"]["warning_count"] == 1
    assert adv_pipe_res["advisory"]["error_count"] == 0
    assert adv_pipe_res["error_count"] == (
        adv_pipe_res["cuboid"]["error_count"]
        + adv_pipe_res["ratio"]["error_count"]
        + adv_pipe_res["po_dim"]["error_count"]
        + adv_pipe_res["occlusion"]["error_count"]
        + adv_pipe_res["outside_roi"]["error_count"]
        + adv_pipe_res["tracking_attr"]["error_count"]
        + adv_pipe_res["addition"]["error_count"]
    )

    # 10. Extension filtered-frame banner, size adjuster, marquee select, toast, merged frame nav, Review HUD & v1.0.43 consistency
    simplify_src = (EXT_DIR / "ado-simplify.js").read_text(encoding="utf-8")
    main_hook_src = (EXT_DIR / "ado-main-hook.js").read_text(encoding="utf-8")
    better_src = (EXT_DIR / "ado-better.js").read_text(encoding="utf-8")
    bg_src = (EXT_DIR / "background.js").read_text(encoding="utf-8")
    bridge_js_src = (WEB_DIR / "js" / "06-ado-bridge.js").read_text(encoding="utf-8")
    popup_src = (EXT_DIR / "popup.js").read_text(encoding="utf-8")
    popup_html = (EXT_DIR / "popup.html").read_text(encoding="utf-8")
    assert "cvc-se-filtered-banner" in simplify_src
    assert "cvc-se-nav-bar" in simplify_src and "cvc-fnav-native-hidden" in simplify_src
    assert "cvc-se-ftrigger" in simplify_src and "cvc-se-fprev" in simplify_src and "cvc-se-fnext" in simplify_src
    assert "closeFrameMenu" in simplify_src and "--cvc-fmenu-max-h" in simplify_src
    assert "fmenuEl.style.maxHeight = `" not in simplify_src
    assert "cvc-se-frame-bar" not in simplify_src
    assert "cvc-adjust-cuboid-size" in simplify_src and "cvc-adjust-cuboid-size" in main_hook_src
    assert "cvc-lidar-marquee-select" in better_src and "cvc-lidar-marquee-select" in main_hook_src
    assert "cvc-sf-restore-camera-zoom" in better_src and "cvc-sf-restore-camera-zoom" in main_hook_src
    assert "cvc-sf-reset-camera-zoom" in better_src and "cvc-sf-reset-camera-zoom" in main_hook_src
    assert "cvc-frame-switched" in better_src and "cvc-frame-switched" in main_hook_src
    assert "computeCuboidPositionFromPoints" in main_hook_src and "resolveLiveBoundsForFitToBounds" in main_hook_src
    assert "cvcCompactToast" in better_src and "data-sonner-toast" in better_src
    assert "compactToast" in popup_src and "optCompactToast" in popup_html
    assert "sizeWheelAdjust" in popup_src and "marqueeSelect" in popup_src
    assert "empty_json" in bridge_js_src and "emptyFrames" in bridge_js_src
    assert "emptyFrames" in bg_src
    for tok in (
        "findZustandStoreApi",
        "findWorkStatusStoreApi",
        "findReviewBboxStoreApi",
        "cvc-review-set-visible",
        "cvc-review-arm-type",
        "cvc-review-add-box",
        "cvc-review-box-created",
        "cvc-review-update-box",
        "cvc-review-select",
        "cvc-review-remove",
        "cvc-select-camera-2d-bbox",
        "claimDeleteKey",
        "cvc-cuboid-transform",
        "cvc-one-mouse-query-rect",
        "computeSelectedCuboidScreenRect",
        "frontLeft",
        "frontRight",
    ):
        assert tok in main_hook_src, f"Missing {tok} in ado-main-hook.js"
    for tok in (
        "cvc-pcd-id-layer",
        "subscribeAfterRender",
        "cvc-pcd-ids-refresh",
        "cvcPcdObjectIds",
        "cvcFocusGuardHooked",
        "curSel.length === 1 && curSel[0] === id",
        "cvc-create-camera-2d-bbox",
        "d.kind === 'pitch' || d.kind === 'roll'",
    ):
        assert tok in main_hook_src, f"Missing {tok} in ado-main-hook.js"
    for tok in (
        "cvc-focus-review-bbox",
        "Edit Cuboid/BBox/Review: ",
        "cvc-edit-pill-on",
        "cvc-edit-pill-close",
        "cvc-edit-pill-sep",
        "cvc-review-add-box",
        "cvc-review-remove",
        'g:has(> text[dominant-baseline="central"])',
        "activeCam2DLeftPress",
        "isDispatching2DBoxDelete",
        "cvc-select-camera-2d-bbox",
        "cvc-create-camera-2d-bbox",
        "active2DBboxDraw",
        "isTileIn2DBoxMode",
        "data-cvc-rev-editor",
        "cvc-rev-draw-preview",
        "cvc-onemouse-pad",
        "cvc-om-trow",
        "Pitch \\u2212 (T)",
        "Roll + (H)",
        "!opts.oneMouseMode || !editUnlocked",
        "cvc-onemouse-handles",
        "cvc-om-handle",
        "cvc-cam-loupe",
        "cvc-loupe-fab",
        "cvc-cam-loupe-lens",
        "cvc-cam-loupe-close",
        "#cvc-cam-loupe-svg-host *",
        "pointer-events: none !important",
        "getRimResizeCursor",
        "findCameraTileAtPoint",
        "loupeZoom",
        "loupeRadius",
        "oneMouseMode",
        "oneMouseOpacity",
        "cameraLoupe",
        "pcdObjectIds",
        "cvc-pcd-ids-refresh",
        "isKeyBDown",
        "bArmed",
        "bUsedWhileHeld",
        "loupeCloneDirty",
        "B Create · Click LiDAR (Esc)",
    ):
        assert tok in better_src, f"Missing {tok} in ado-better.js"
    for tok in (
        "cvc-se-fchips",
        "cvc-se-oar-dot",
        "cvc-se-review-drawer",
        "cvc-review-update-box",
        "cvc-focus-review-bbox",
        "B + Drag on camera",
        "cvc-review-box-created",
        "cvc-se-drag-handle",
        "cvc-se-pos-lock",
        "cvc-se-pos-reset",
        "save_hud_layout",
    ):
        assert tok in simplify_src, f"Missing {tok} in ado-simplify.js"
    assert "cvc-review-disarm" not in simplify_src
    assert "sync_hud_layout" in bridge_js_src and "hud_layout_changed" in bridge_js_src
    assert "sync_hud_layout" in bg_src and "hud_layout_changed" in bg_src
    for tok in ("optOneMouseMode", "oneMouseOpacityRange", "optCameraLoupe", "loupeZoomRange", "loupeRadiusRange", "optPcdObjectIds"):
        assert tok in popup_html and tok in popup_src, f"Missing {tok} in popup"
    assert "oneMouseOpacity" in popup_src and "loupeRadius" in popup_src and "pcdObjectIds" in popup_src
    assert "Floating Camera Magnifier" in popup_html
    for tok in ("accEditor", "accCamera", "accWorkflow", "accBatch"):
        assert tok in popup_html, f"Missing {tok} in popup.html"

    # /api/hud_layout persistence + cross-origin guard (restoring original file)
    hud_path = srv.HUD_LAYOUT_PATH
    had_hud_file = hud_path.is_file()
    prev_hud_bytes = hud_path.read_bytes() if had_hud_file else None
    try:
        r_get0 = app_cli.get("/api/hud_layout")
        assert r_get0.status_code == 200 and r_get0.get_json()["ok"] is True
        r_xorig = app_cli.post(
            "/api/hud_layout",
            json={"useCustomPos": True, "locked": True, "x": 120, "y": 80},
            headers={"Origin": "http://127.0.0.1:9999"},
        )
        assert r_xorig.status_code == 403
        r_post = app_cli.post(
            "/api/hud_layout",
            json={"useCustomPos": True, "locked": True, "x": 123.4, "y": 88.6, "updatedAt": 1234},
            headers={"Origin": f"http://127.0.0.1:{srv.settings.SERVER_PORT}"},
        )
        assert r_post.status_code == 200
        saved_l = r_post.get_json()["layout"]
        assert saved_l["useCustomPos"] is True and saved_l["locked"] is True and saved_l["x"] == 123.4 and saved_l["y"] == 88.6
        r_get1 = app_cli.get("/api/hud_layout")
        assert r_get1.get_json()["layout"]["x"] == 123.4
        r_del = app_cli.delete("/api/hud_layout", headers={"Origin": f"http://127.0.0.1:{srv.settings.SERVER_PORT}"})
        assert r_del.status_code == 200 and r_del.get_json()["layout"]["useCustomPos"] is False
    finally:
        if had_hud_file and prev_hud_bytes is not None:
            hud_path.write_bytes(prev_hud_bytes)
        elif not had_hud_file and hud_path.exists():
            hud_path.unlink()

    manifest = json.loads((EXT_DIR / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["version"] == "1.0.43"
    assert "HOOK_VER = '1.0.43'" in main_hook_src

    # 11. Heading / Auto-Fix regressions: Euler<->Quat round-trip, ego-drift parallel exemption,
    # mixed L>W swap + parallel Auto-Fix, and roll/pitch already-optimal discrete yaw guard
    for order_name in ("EXYZ", "EZYX", "IXYZ", "IZYX"):
        ang = [0.12, -0.09, 1.59]
        q_rt = common.euler_to_quat(ang, order_name)
        ang2 = common.quat_to_euler(q_rt, order_name)
        assert max(abs(common.wrap_rad(a - b)) for a, b in zip(ang, ang2)) < 1e-6, (order_name, ang, ang2)

    drift_frames = [
        (1, {"object_list": [_mk_stopper(1, -89.8), _mk_stopper(2, -91.1), _mk_stopper(3, -94.8)]}),
        (2, {"object_list": [_mk_stopper(1, -92.9), _mk_stopper(2, -91.8), _mk_stopper(3, -94.6)]}),
    ]
    drift_errs = hd.check_heading_errors(drift_frames, "seq_drift", "pkg-d", "PkgD", {})
    assert drift_errs == [], f"Unexpected ego-drift parallel false errors: {drift_errs}"

    def _mk_tilted_obj(tid, sub, L, W, yaw_deg, roll_deg, pitch_deg):
        e = [math.radians(roll_deg), math.radians(pitch_deg), math.radians(yaw_deg)]
        q = common.euler_to_quat(e, "EXYZ")
        return {
            "tracking_id": tid,
            "category": "parking_obstacle",
            "sub_class": sub,
            "length": L,
            "width": W,
            "height": 0.3,
            "pose_in_lidar": {"location": [4.0, float(tid), 0.0], "orientation": q},
            "pose_in_vehicle": {"location": [4.0, float(tid), 0.0], "orientation": q},
            "pose_in_lidar_target": {"location": [4.0, float(tid), 0.0], "orientation": e, "order": "EXYZ"},
            "cameras": [],
        }

    # Tilted square cone & near-square pillar (46.2°) where no Alt+2 rotation enters ±45.5°
    opt_objs = [
        _mk_tilted_obj(10, "cone", 0.4, 0.4, 46.2, 12.0, 12.0),
        _mk_tilted_obj(11, "pillar", 0.5, 0.52, 46.2, 12.0, 12.0),
    ]
    assert hd._is_already_optimal_discrete_yaw(opt_objs[0], (0.0, math.pi / 2.0, math.pi, -math.pi / 2.0), hd.SQUARE_YAW_TOL_DEG) is True
    assert hd._is_already_optimal_discrete_yaw(opt_objs[1], (0.0, math.pi / 2.0, math.pi, -math.pi / 2.0), hd.SQUARE_YAW_TOL_DEG) is True
    assert hd.check_heading_errors([(1, {"object_list": opt_objs})], "seq_opt", "pkg-o", "PkgO", {}) == []
    # Flat 93° stopper (180° -> -87°) MUST still be flagged
    flat_bad = [_mk_stopper(12, 93.0)]
    assert len(hd.check_heading_errors([(1, {"object_list": flat_bad})], "seq_flat", "pkg-f", "PkgF", {})) == 1

    # Mixed L>W swaps across 3 frames: Auto-Fix swaps axes AND unifies parallel majority with 0 post errors
    swap_frames = {
        "a1": {"object_list": [_mk_stopper(1, -6.0, L=0.9, W=0.25), _mk_stopper(2, 174.0, L=0.9, W=0.25), _mk_stopper(3, -88.5)]},
        "a2": {"object_list": [_mk_stopper(1, -5.0, L=0.9, W=0.25), _mk_stopper(2, 176.0, L=0.9, W=0.25), _mk_stopper(3, -89.0)]},
        "cal": calib,
    }

    class _SwapMockClient(_ParMockClient):
        def __init__(self):
            self.data = {k: json.loads(json.dumps(v)) for k, v in swap_frames.items()}

    sw_cli = _SwapMockClient()
    sw_seq = {"name": "seq_swap", "data": {"sequenceId": "seq-sw-1", "sequenceName": "seq_swap"}}
    sw_pre = hd.check_heading_errors([(1, sw_cli.read_json("a1")), (2, sw_cli.read_json("a2"))], "seq_swap", "pkg-sw", "PkgSw", {})
    sw_tids = sorted({e["tracking_id"] for e in sw_pre if e["tracking_id"]})
    sw_res = autofix.fix_heading_across_sequence(sw_cli, sw_seq, sw_tids, aliases={}, scope="all")
    assert sw_res["ok"] is True, sw_res
    sw_post = hd.check_heading_errors([(1, sw_cli.read_json("a1")), (2, sw_cli.read_json("a2"))], "seq_swap", "pkg-sw", "PkgSw", {})
    assert sw_post == [], f"Expected 0 post-swap errors, got: {sw_post}"

    # 12. 2D Rigid Ego-Motion & Vehicle Yaw-Flip hardening:
    # (a) Gradual ego turn (12 deg/frame * 8 frames = 96 deg total): 0 vehicle false flips & split parallel turns
    def _rot_xy(x, y, deg):
        r = math.radians(deg)
        c, s = math.cos(r), math.sin(r)
        return (c * x - s * y, s * x + c * y)

    def _mk_world_veh(tid, x, y, yaw_deg):
        q = _qz_deg(yaw_deg)
        return {
            "tracking_id": tid,
            "category": "vehicle",
            "sub_class": "sedan",
            "length": 4.5,
            "width": 1.85,
            "height": 1.5,
            "pose_in_lidar": {"location": [x, y, 0.0], "orientation": q},
            "pose_in_vehicle": {"location": [x, y, 0.0], "orientation": q},
            "pose_in_lidar_target": {"location": [x, y, 0.0], "orientation": [0.0, 0.0, math.radians(yaw_deg)], "order": "EXYZ"},
            "cameras": [],
        }

    def _mk_world_stopper(tid, x, y, yaw_deg):
        obj = _mk_stopper(tid, yaw_deg)
        obj["pose_in_lidar"]["location"] = [x, y, 0.0]
        obj["pose_in_vehicle"]["location"] = [x, y, 0.0]
        obj["pose_in_lidar_target"]["location"] = [x, y, 0.0]
        return obj

    turn_frames = []
    for fi in range(8):
        ego_deg = 12.0 * fi  # world landmarks rotate by -ego_deg in lidar frame
        px, py = _rot_xy(10.0, 4.0, -ego_deg)
        vx, vy = _rot_xy(12.0, -3.0, -ego_deg)
        l1x, l1y = _rot_xy(6.0, 3.0, -ego_deg)
        l2x, l2y = _rot_xy(14.0, 5.0, -ego_deg)
        l3x, l3y = _rot_xy(15.0, -4.0, -ego_deg)
        v_yaw = hd._wrap_deg(0.0 - ego_deg)
        # Parallel stopper rotates naturally with world; after turning past -90 deg it keeps forward-valid +88..+82 deg
        s_raw = hd._wrap_deg(-78.0 - 0.5 * ego_deg)
        # Keep physical orientation consistent inside +-90 deg via Alt+3 when crossing 90 deg
        s_yaw = s_raw if abs(s_raw) <= 90.0 else hd._wrap_deg(s_raw + 180.0)
        turn_frames.append((
            fi + 1,
            {
                "pcd_filename": f"{fi:04d}_Lidar_20261216_090000_000001_{fi * 5:06d}.pcd",
                "object_list": [
                    _mk_world_veh(1, vx, vy, v_yaw),
                    _mk_world_veh(2, px, py, v_yaw),
                    _mk_world_stopper(10, l1x, l1y, s_yaw),
                    _mk_world_stopper(11, l2x, l2y, s_yaw),
                    _mk_world_stopper(12, l3x, l3y, s_yaw),
                ],
            },
        ))
    turn_errs = hd.check_heading_errors(turn_frames, "seq_turn", "pkg-t", "PkgT", {})
    assert not any(r["error_type"] == "vehicle_yaw_flip" for r in turn_errs), turn_errs
    assert turn_errs == [], f"Gradual ego turn should not false-flag parallel split: {turn_errs}"

    # (b) Alt+2/3 180° flip of 4 stoppers on Fr2 must NEVER trick ego-motion into flagging a stationary Vehicle
    alt_frames = []
    for fi, sy in enumerate((-88.0, 92.0, -88.0), start=1):
        alt_frames.append((
            fi,
            {
                "object_list": [
                    _mk_world_veh(1, 10.0, 0.0, 0.0),
                    _mk_world_stopper(10, 4.0, 2.0, sy),
                    _mk_world_stopper(11, 7.0, 2.0, sy),
                    _mk_world_stopper(12, 4.0, -2.0, sy),
                    _mk_world_stopper(13, 7.0, -2.0, sy),
                ]
            },
        ))
    alt_vflips = [r for r in hd.check_heading_errors(alt_frames, "seq_alt", "pkg-a", "PkgA", {}) if r["error_type"] == "vehicle_yaw_flip"]
    assert alt_vflips == [], f"Obstacle 180° flip caused false vehicle_yaw_flip: {alt_vflips}"

    # (c) Multi-frame flipped segment (Fr4~Fr7 in Fr1~Fr10) uses nearest boundaries (Fr3 / Fr8), NEVER distant Fr1
    seg_frames = []
    for fi in range(1, 11):
        vy = 180.0 if 4 <= fi <= 7 else 0.0
        seg_frames.append((
            fi,
            {
                "object_list": [
                    _mk_world_veh(1, 10.0, 0.0, vy),
                    _mk_world_stopper(10, 5.0, 2.0, 88.0),
                    _mk_world_stopper(11, 9.0, -2.0, 88.0),
                ]
            },
        ))
    seg_vflips = [r for r in hd.check_heading_errors(seg_frames, "seq_seg", "pkg-s", "PkgS", {}) if r["error_type"] == "vehicle_yaw_flip"]
    assert sorted(r["frame"] for r in seg_vflips) == [4, 5, 6, 7], seg_vflips
    for r in seg_vflips:
        assert "vs Fr1" not in r["message"], r
        assert ("vs Fr3" in r["message"]) or ("vs Fr8" in r["message"]), r

    # (d) Scene/tick timestamp jump breaks run cleanly with 0 false vehicle_yaw_flip
    jump_frames = [
        (1, {"pcd_filename": "0000_Lidar_20261216_000010.pcd", "object_list": [_mk_world_veh(1, 10.0, 0.0, 0.0), _mk_world_stopper(10, 5.0, 2.0, 88.0)]}),
        (2, {"pcd_filename": "0001_Lidar_20261216_000020.pcd", "object_list": [_mk_world_veh(1, 10.0, 0.0, 0.0), _mk_world_stopper(10, 5.0, 2.0, 88.0)]}),
        (3, {"pcd_filename": "0002_Lidar_20261216_000030.pcd", "object_list": [_mk_world_veh(1, 10.0, 0.0, 0.0), _mk_world_stopper(10, 5.0, 2.0, 88.0)]}),
        (4, {"pcd_filename": "0003_Lidar_20261216_000500.pcd", "object_list": [_mk_world_veh(1, 10.0, 0.0, 180.0), _mk_world_stopper(10, 5.0, 2.0, -88.0)]}),
    ]
    jump_vflips = [r for r in hd.check_heading_errors(jump_frames, "seq_jmp", "pkg-j", "PkgJ", {}) if r["error_type"] == "vehicle_yaw_flip"]
    assert jump_vflips == [], f"Tick jump should break run without false flip: {jump_vflips}"


def main():
    n_py = check_py_compile()
    check_python_ast_and_isolation()
    check_e2e_pipeline()
    check_server_security_and_cache()
    n_js = check_extension_and_web_contracts()
    check_audit_regressions()
    print(f"SELF_CHECK_PASSED: {n_py} py files, {n_js} js files, E2E pipeline + security + contracts + regressions OK.")


if __name__ == "__main__":
    main()
