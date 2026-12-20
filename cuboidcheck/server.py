"""Cuboid Validation Check Web Server.

Accepts dropped raw sequence JSON metadata files (checking only those exact
sequences via the Bridge API) or optional Package IDs, runs validation in memory,
and serves results for CSV download in the browser.

Run:
    python -m cuboidcheck.server
"""

import base64
import gzip
import json
import math
import os
import re
import tempfile
import threading
import time
import traceback
import webbrowser
from urllib.parse import urlparse

from flask import Flask, jsonify, redirect, request, send_from_directory

from . import ado_rows, datastorage, seqfilter, settings
from .bridge import BridgeClient, BridgeError, CheckCancelled, FileNotStored
from .checks import autofix
from .checks.common import (
    _file_num_prefix,
    error_row_sort_key,
    extract_object_list,
    filter_frame_images,
    natural_sort_key,
    resolve_live_files_map,
    split_frame_files,
)
from .pipeline import (
    load_resources,
    run_all_checks,
    run_cuboid_ratio_check,
    run_occlusion_check,
    run_ratio_check,
    run_same_object_check,
    run_valid_check,
)
from .progress import (
    JobScope,
    any_active,
    finish_job,
    request_cancel,
    reset_overall,
    set_progress,
    snapshot,
    start_job,
)

app = Flask(__name__, static_folder=str(settings.WEB_DIR), static_url_path="")
app.config["MAX_CONTENT_LENGTH"] = 64 * 1024 * 1024

client = BridgeClient(
    settings.BRIDGE_BASE_URL,
    settings.BRIDGE_ID,
    settings.BRIDGE_PASSWORD,
    workers=settings.FETCH_WORKERS,
    max_mbps=settings.MAX_DOWNLOAD_MBPS,
)

# Serialize write/patch operations only; read/validation checks run concurrently per job_id.
_WRITE_LOCK = threading.Lock()


@app.route("/")
def index():
    return send_from_directory(settings.WEB_DIR, "index.html")


@app.route("/ratio_check.html")
@app.route("/same_object.html")
@app.route("/occlusion.html")
def legacy_redirect():
    return redirect("/")


_STATE_LOCK = threading.Lock()
_LAST = {}            # page path -> {"saved_at", "pkg_ids", "file_names", "result_gz"}
_RUNNING = {"page": None}


_CHECK_API_PATHS = frozenset({
    "/api/all_checks",
    "/api/cuboid_ratio_check",
    "/api/valid_check",
    "/api/ratio_check",
    "/api/same_object_check",
    "/api/occlusion_check",
})


_ALLOWED_LOCAL_HOSTS = frozenset({"127.0.0.1", "localhost", settings.SERVER_HOST.lower()})


def _is_allowed_origin_or_referer(raw_url: str) -> bool:
    try:
        parsed = urlparse(raw_url)
    except ValueError:
        return False
    if parsed.scheme not in ("http", "https"):
        return False
    host = (parsed.hostname or "").lower()
    if host not in _ALLOWED_LOCAL_HOSTS:
        return False
    port = parsed.port if parsed.port is not None else (443 if parsed.scheme == "https" else 80)
    return int(port) == int(settings.SERVER_PORT)


def _page_of_request():
    return urlparse(request.referrer or "").path or "/"


@app.before_request
def _security_and_running_guard():
    if request.path.startswith("/api/"):
        raw_host = request.host or ""
        try:
            host_only = (urlparse(f"http://{raw_host}").hostname or "").strip().lower()
        except ValueError:
            host_only = ""
        if host_only not in _ALLOWED_LOCAL_HOSTS:
            return jsonify({"error": "Non-local Host header blocked."}), 403
        if request.method in ("POST", "PUT", "DELETE"):
            origin = request.headers.get("Origin")
            referer = request.headers.get("Referer")
            if origin and not _is_allowed_origin_or_referer(origin):
                return jsonify({"error": "Cross-origin write request blocked."}), 403
            if not origin and referer and not _is_allowed_origin_or_referer(referer):
                return jsonify({"error": "Cross-origin write request blocked."}), 403

    if request.method == "POST" and request.path in _CHECK_API_PATHS:
        with _STATE_LOCK:
            _RUNNING["page"] = _page_of_request()


@app.errorhandler(413)
def _handle_payload_too_large(_err):
    if request.path.startswith("/api/"):
        return jsonify({"error": "Uploaded payload exceeds the 64 MB limit."}), 413
    return "Payload Too Large", 413


_GZIP_MIME_TYPES = frozenset({
    "application/json",
    "text/html",
    "application/javascript",
    "text/javascript",
    "text/css",
})
_NO_CACHE_ASSET_MIMES = frozenset({
    "text/html",
    "application/javascript",
    "text/javascript",
    "text/css",
})


@app.after_request
def _remember_result(resp):
    pre_gz_bytes = None
    if request.method == "POST" and request.path in _CHECK_API_PATHS:
        page = _page_of_request()
        if resp.status_code == 200 and resp.mimetype == "application/json":
            payload = request.get_json(silent=True) or {}
            raw_files = payload.get("raw_files") or []
            file_names = [
                f.get("name")
                for f in raw_files
                if isinstance(f, dict) and f.get("name")
            ]
            raw_bytes = resp.get_data()
            pre_gz_bytes = gzip.compress(raw_bytes, compresslevel=4)
            rec = {
                "saved_at": time.strftime("%Y-%m-%d %H:%M:%S"),
                "pkg_ids": _parse_package_ids(payload) if not raw_files else [],
                "file_names": file_names,
                "result_gz": pre_gz_bytes,
            }
            with _STATE_LOCK:
                _LAST[page] = rec
                for k in list(_LAST):
                    if k != page:
                        _LAST.pop(k, None)
        with _STATE_LOCK:
            if _RUNNING.get("page") == page:
                _RUNNING["page"] = None

    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    resp.headers.setdefault("Referrer-Policy", "same-origin")
    if resp.mimetype == "text/html":
        resp.headers.setdefault(
            "Content-Security-Policy",
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data:; font-src 'self' data:; connect-src 'self'; "
            "object-src 'none'; base-uri 'self'; frame-ancestors 'self'",
        )

    if resp.mimetype in _NO_CACHE_ASSET_MIMES:
        resp.headers.setdefault("Cache-Control", "no-cache")

    if (
        resp.status_code == 200
        and resp.mimetype in _GZIP_MIME_TYPES
        and "Content-Encoding" not in resp.headers
        and "gzip" in (request.headers.get("Accept-Encoding") or "").lower()
    ):
        resp.direct_passthrough = False
        raw_bytes = resp.get_data()
        if len(raw_bytes) >= 1024:
            gz_bytes = pre_gz_bytes if pre_gz_bytes is not None else gzip.compress(raw_bytes, compresslevel=4)
            if len(gz_bytes) < len(raw_bytes):
                resp.set_data(gz_bytes)
                resp.headers["Content-Encoding"] = "gzip"
                resp.headers["Content-Length"] = str(len(gz_bytes))
                resp.headers.add("Vary", "Accept-Encoding")
    return resp


@app.route("/api/last_result")
def api_last_result():
    with _STATE_LOCK:
        rec = _LAST.get(request.args.get("page") or "/")
    if not rec:
        return jsonify({"found": False})
    result_str = gzip.decompress(rec["result_gz"]).decode("utf-8")
    body = (
        '{"found": true, "saved_at": %s, "pkg_ids": %s, "file_names": %s, "result": %s}'
        % (
            json.dumps(rec["saved_at"]),
            json.dumps(rec["pkg_ids"]),
            json.dumps(rec.get("file_names") or []),
            result_str,
        )
    )
    return app.response_class(body, mimetype="application/json")


@app.route("/api/progress")
def api_progress():
    job_id = request.args.get("job_id")
    s = snapshot(job_id)
    with _STATE_LOCK:
        running_page = _RUNNING.get("page")
    s["running_page"] = running_page if any_active() else None
    return jsonify(s)


@app.route("/api/mode")
def api_mode():
    """Return whether CSV sequence-list mode is enabled."""
    if not seqfilter.enabled():
        return jsonify({"sequence_mode": False})
    try:
        return jsonify(dict(seqfilter.load(delivery="").summary(), sequence_mode=True))
    except Exception as e:  # noqa: BLE001
        return jsonify({"sequence_mode": True, "path": seqfilter.csv_path(), "error": str(e)})


def _parse_package_ids(payload):
    """Parse pkg_ids (array) or pkg_id (comma/newline/tab-delimited string) into unique IDs."""
    if not isinstance(payload, dict):
        return []
    raw = payload.get("pkg_ids")
    if raw is None:
        raw_str = payload.get("pkg_id")
        if raw_str is None:
            raw = []
        elif isinstance(raw_str, str):
            raw = re.split(r"[,\n\r\t]+", raw_str)
        else:
            raise ValueError("Invalid pkg_id format (expected string).")
    elif not isinstance(raw, list):
        raise ValueError("Invalid pkg_ids format (expected array).")

    package_ids = []
    seen = set()
    for pid in raw:
        pid = (pid or "").strip() if isinstance(pid, str) else ""
        if pid and pid not in seen:
            package_ids.append(pid)
            seen.add(pid)
    return package_ids


def _package_code(name):
    """Extract Dnnn code from package name when present (e.g. Cuboid_D004 -> D004)."""
    m = re.search(r"(D\d+)", name or "")
    return m.group(1) if m else (name or "")


def _use_package_names(result, package_ids):
    """Map package UUIDs to readable package names and populate package_codes for CSV naming."""
    low = ado_rows.resolve_package_name_map(result.get("package_names_by_id"))

    def nm(v):
        return low.get(str(v or "").strip().lower(), v)

    for row in result.get("rows") or []:
        if isinstance(row, dict) and row.get("delivery"):
            row["delivery"] = nm(row["delivery"])
    for e in result.get("package_errors") or []:
        if isinstance(e, dict) and e.get("package"):
            e["package"] = nm(e["package"])
    if result.get("delivery"):
        result["delivery"] = ", ".join(nm(x.strip()) for x in str(result["delivery"]).split(","))

    codes = []
    for pid in package_ids:
        c = _package_code(nm(pid))
        if c and c not in codes:
            codes.append(c)
    result["package_codes"] = codes


def _run(runner, with_options=False):
    payload = request.get_json(silent=True) or {}
    if not isinstance(payload, dict):
        return jsonify({"error": "Invalid JSON request body."}), 400
    raw_files = payload.get("raw_files")
    options = payload.get("options") if payload.get("options") is not None else {}
    if not isinstance(options, dict):
        return jsonify({"error": "Invalid options format (expected object)."}), 400

    if isinstance(raw_files, list) and len(raw_files) > 0:
        source = raw_files
        source_ids = []
        deliveries = []
        unresolved = []
    else:
        try:
            package_ids = _parse_package_ids(payload)
        except ValueError as e:
            return jsonify({"error": str(e)}), 400
        unresolved = []
        deliveries = []
        if seqfilter.enabled():
            try:
                all_dels = list(seqfilter.load(delivery="").deliveries)
            except ValueError as e:
                return jsonify({"error": str(e)}), 400
            rest = []
            for tok in package_ids:
                hit = seqfilter.match_deliveries(tok, all_dels)
                if hit:
                    deliveries += [d for d in hit if d not in deliveries]
                else:
                    rest.append(tok)
            bad = [t for t in rest if not seqfilter.UUID_RE.match(t)]
            if bad:
                return jsonify({
                    "error": "Neither a valid delivery name nor a Package UUID: "
                    + ", ".join(bad)
                    + " (example: P03_20260831 or P03)"
                }), 400
            package_ids = rest
            if payload.get("delivery") and payload.get("delivery") not in deliveries:
                deliveries.append(payload.get("delivery"))
            seqfilter.set_active_delivery(deliveries)
            try:
                sl = seqfilter.load()
            except ValueError as e:
                return jsonify({"error": str(e)}), 400
            if not package_ids:
                package_ids = sl.order
                unresolved = sl.unresolved
                if not package_ids:
                    return jsonify({
                        "error": "No package UUIDs found for: "
                        + ", ".join(sl.unresolved)
                        + " — add entries to config/package_uuid_map.csv."
                    }), 400

        if not package_ids:
            return jsonify({
                "error": "Please drop at least one raw .json sequence file or enter a Package ID."
            }), 400
        source = package_ids
        source_ids = package_ids

    req_job_id = payload.get("job_id")
    job_id = str(req_job_id).strip() if isinstance(req_job_id, str) and req_job_id.strip() else None
    ctx = start_job(job_id)

    try:
        with JobScope(ctx):
            reset_overall()
            set_progress("reading", 0, 0, "")
            result = runner(client, source, options) if with_options else runner(client, source)

            if unresolved:
                result.setdefault("package_errors", [])
                result["package_errors"] = list(result["package_errors"]) + [
                    {"package": n, "error": "UUID not found — skipped (add to config/package_uuid_map.csv)"}
                    for n in unresolved
                ]
            if seqfilter.enabled() and not isinstance(source[0], dict):
                result["sequence_list"] = {"deliveries": deliveries, "path": seqfilter.csv_path()}

            resolved_ids = source_ids or list((result.get("package_names_by_id") or {}).keys())
            _use_package_names(result, resolved_ids)
            set_progress("done")
            return jsonify(result)
    except CheckCancelled as e:
        with JobScope(ctx):
            set_progress("idle", message=str(e))
        return jsonify({"error": str(e), "cancelled": True, "job_id": ctx.job_id}), 499
    except BridgeError as e:
        with JobScope(ctx):
            set_progress("error", message=str(e))
        return jsonify({"error": str(e)}), 400
    except Exception as e:  # noqa: BLE001
        traceback.print_exc()
        with JobScope(ctx):
            set_progress("error", message="Unexpected validation error.")
        return jsonify({"error": "Unexpected error during validation. Check the server terminal for details."}), 500
    finally:
        finish_job(ctx.job_id)


@app.route("/api/cancel_check", methods=["POST"])
def api_cancel_check():
    payload = request.get_json(silent=True) or {}
    req_job_id = payload.get("job_id")
    job_id = str(req_job_id).strip() if isinstance(req_job_id, str) and req_job_id.strip() else None
    request_cancel(job_id)
    return jsonify({"ok": True, "job_id": job_id})


@app.route("/api/all_checks", methods=["POST"])
def api_all_checks():
    def run_unified(c, src):
        res = run_all_checks(c, src)
        names_map = res.get("package_names_by_id") or {}
        cuboid_ado = ado_rows.to_ado(
            {"rows": res["cuboid"]["rows"], "package_names_by_id": names_map},
            "cuboid",
        )
        ratio_ado = ado_rows.to_ado(
            {"rows": res["ratio"]["rows"], "package_names_by_id": names_map},
            "ratio",
        )
        po_ado = ado_rows.to_ado(
            {
                "rows": res["po_dim"]["rows"],
                "package_names_by_id": names_map,
                "error_sequence_count": res["po_dim"].get("error_sequence_count", 0),
                "error_frame_count": res["po_dim"].get("error_frame_count", 0),
            },
            "po_dim",
        )
        occ_ado = ado_rows.to_ado(
            {
                "rows": res["occlusion"]["rows"],
                "package_names_by_id": names_map,
                "error_sequence_count": res["occlusion"].get("error_sequence_count", 0),
            },
            "occlusion",
        )

        outside_rows = (res.get("outside_roi") or {}).get("rows") or []
        tracking_rows = (res.get("tracking_attr") or {}).get("rows") or []
        addition_rows = (res.get("addition") or {}).get("rows") or []
        advisory_rows = (res.get("advisory") or {}).get("rows") or []
        if advisory_rows and names_map:
            low_names = {str(k).lower(): v for k, v in names_map.items()}
            for row in advisory_rows:
                pid = str(row.get("package_id") or "").lower()
                if pid in low_names and (not row.get("package") or row.get("package") == row.get("package_id")):
                    row["package"] = low_names[pid]

        merged_rows = sorted(
            cuboid_ado["rows"] + occ_ado["rows"] + outside_rows,
            key=lambda r: error_row_sort_key(r, include_error_type=True),
        )
        res["cuboid_occlusion"] = {
            "rows": merged_rows,
            "error_count": len(merged_rows),
        }
        res["cuboid"] = {
            "rows": cuboid_ado["rows"],
            "error_count": cuboid_ado["error_count"],
        }
        res["ratio"] = {
            "rows": ratio_ado["rows"],
            "error_count": ratio_ado["error_count"],
            "unknown_subclasses": res["ratio"].get("unknown_subclasses") or [],
        }
        res["tracking_attr"] = {
            "rows": tracking_rows,
            "error_count": len(tracking_rows),
        }
        res["addition"] = {
            "rows": addition_rows,
            "error_count": len(addition_rows),
        }
        res["advisory"] = {
            "rows": advisory_rows,
            "warning_count": len(advisory_rows),
            "error_count": 0,
        }
        res["po_dim"] = {
            "rows": po_ado["rows"],
            "error_count": po_ado["error_count"],
            "error_sequence_count": po_ado.get("error_sequence_count", 0),
            "error_frame_count": po_ado.get("error_frame_count", 0),
        }
        res["occlusion"] = {
            "rows": occ_ado["rows"],
            "error_count": occ_ado["error_count"],
            "error_sequence_count": occ_ado.get("error_sequence_count", 0),
        }
        res["error_count"] = (
            cuboid_ado["error_count"]
            + ratio_ado["error_count"]
            + po_ado["error_count"]
            + occ_ado["error_count"]
            + len(outside_rows)
            + len(tracking_rows)
            + len(addition_rows)
        )
        return res

    return _run(run_unified)


@app.route("/api/cuboid_ratio_check", methods=["POST"])
def api_cuboid_ratio_check():
    def run_combined(c, src):
        res = run_cuboid_ratio_check(c, src)
        names_map = res.get("package_names_by_id") or {}
        cuboid_ado = ado_rows.to_ado(
            {"rows": res["cuboid"]["rows"], "package_names_by_id": names_map},
            "cuboid",
        )
        ratio_ado = ado_rows.to_ado(
            {"rows": res["ratio"]["rows"], "package_names_by_id": names_map},
            "ratio",
        )
        res["cuboid"] = {
            "rows": cuboid_ado["rows"],
            "error_count": cuboid_ado["error_count"],
        }
        res["ratio"] = {
            "rows": ratio_ado["rows"],
            "error_count": ratio_ado["error_count"],
            "unknown_subclasses": res["ratio"].get("unknown_subclasses") or [],
        }
        res["error_count"] = cuboid_ado["error_count"] + ratio_ado["error_count"]
        return res

    return _run(run_combined)


@app.route("/api/valid_check", methods=["POST"])
def api_valid_check():
    return _run(lambda c, src: ado_rows.to_ado(run_valid_check(c, src), "cuboid"))


@app.route("/api/ratio_check", methods=["POST"])
def api_ratio_check():
    return _run(lambda c, src: ado_rows.to_ado(run_ratio_check(c, src), "ratio"))


@app.route("/api/same_object_check", methods=["POST"])
def api_same_object_check():
    return _run(lambda c, src: ado_rows.to_ado(run_same_object_check(c, src), "po_dim"))


@app.route("/api/occlusion_check", methods=["POST"])
def api_occlusion_check():
    """Fast GT-overlap occlusion check (sure mode, without PCD downloads)."""
    return _run(lambda c, src: ado_rows.to_ado(run_occlusion_check(c, src, {"mode": "sure"}), "occlusion"))


def _run_tracking_fix(missing_id_msg, unexpected_label, runner):
    """Validate sequence payload, acquire run lock, and execute a per-ID Bridge fix helper."""
    payload = request.get_json(silent=True) or {}
    raw_file = payload.get("raw_file")
    tracking_ids = payload.get("tracking_ids") or []
    if not isinstance(raw_file, dict):
        return jsonify({"error": "Missing raw_file sequence JSON payload."}), 400
    if not isinstance(tracking_ids, list) or not tracking_ids:
        return jsonify({"error": missing_id_msg}), 400

    if not _WRITE_LOCK.acquire(blocking=False):
        return jsonify({"error": "Another write operation is currently running. Please wait until it finishes."}), 409

    try:
        res = runner(raw_file, tracking_ids)
    except CheckCancelled as e:
        return jsonify({"error": str(e), "cancelled": True}), 499
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except BridgeError as e:
        return jsonify({"error": str(e)}), 400
    except Exception:  # noqa: BLE001
        traceback.print_exc()
        return jsonify({"error": f"Unexpected error while {unexpected_label}. Check the server terminal for details."}), 500
    finally:
        _WRITE_LOCK.release()

    if not res.get("ok") and res.get("failed_frames"):
        first_err = res["failed_frames"][0].get("error") or "Upload failed."
        return jsonify({"error": f"Failed to update frames on Bridge: {first_err}", **res}), 400

    return jsonify(res)


@app.route("/api/fix_heading", methods=["POST"])
def api_fix_heading():
    """Apply ToolOrg Alt+1/Alt+2/Alt+3 (or Pillar Addition) heading alignment across all frames for selected IDs."""
    payload = request.get_json(silent=True) or {}
    scope = str(payload.get("scope") or "tracking").strip().lower()
    if scope not in ("tracking", "pillar", "all"):
        return jsonify({"error": f"Invalid heading fix scope: {scope}"}), 400

    def _runner(raw_file, tracking_ids):
        _, _, _, aliases = load_resources()
        return autofix.fix_heading_across_sequence(
            client, raw_file, tracking_ids, aliases=aliases, scope=scope
        )

    return _run_tracking_fix(
        "Please select at least one tracking ID to apply heading fix.",
        "fixing heading",
        _runner,
    )


@app.route("/api/fix_tc_null", methods=["POST"])
def api_fix_tc_null():
    """Set camera truncation = 0 for tc_null errors across all frames for selected IDs."""
    return _run_tracking_fix(
        "Please select at least one tracking ID to apply tc_null fix.",
        "fixing tc_null",
        lambda raw_file, tracking_ids: autofix.fix_tc_null_across_sequence(client, raw_file, tracking_ids),
    )


@app.route("/api/datastorage", methods=["GET"])
def api_datastorage_state():
    """Return DataStorage upload history, active Task -> PackageID mappings, index status, and logs."""
    state = datastorage.get_state()
    state["index_status"] = datastorage.get_sequence_index_status()
    state["logs"] = datastorage.get_edit_logs(limit=100)
    return jsonify(state)


@app.route("/api/datastorage/logs", methods=["GET"])
def api_datastorage_logs():
    """Return DataStorage edit audit logs (newest first)."""
    entry_id = (request.args.get("entry_id") or "").strip() or None
    try:
        limit = min(500, max(1, int(request.args.get("limit") or 100)))
    except (TypeError, ValueError):
        limit = 100
    try:
        logs = datastorage.get_edit_logs(entry_id=entry_id, limit=limit)
        return jsonify({"ok": True, "logs": logs})
    except ValueError as e:
        return jsonify({"error": str(e)}), 400


@app.route("/api/datastorage/index_status", methods=["GET"])
def api_datastorage_index_status():
    """Return sequence-index coverage stats for the active DataStorage file."""
    return jsonify({"ok": True, "index_status": datastorage.get_sequence_index_status()})


@app.route("/api/datastorage/sync_index", methods=["POST"])
def api_datastorage_sync_index():
    """Start (or force-refresh) background parallel Bridge sequence indexing."""
    payload = request.get_json(silent=True) or {}
    status = datastorage.start_sequence_index_sync(client, force=bool(payload.get("force")))
    return jsonify({"ok": True, "index_status": status})


@app.route("/api/sequence_search", methods=["GET"])
def api_sequence_search():
    """Reverse search indexed sequences -> matching Task(s) in active DataStorage."""
    q = (request.args.get("q") or "").strip()
    try:
        limit = min(200, max(1, int(request.args.get("limit") or 80)))
    except (TypeError, ValueError):
        limit = 80
    if q:
        st = datastorage.get_sequence_index_status()
        if st["total_count"] > 0 and st["indexed_count"] < st["total_count"] and not st["running"]:
            datastorage.start_sequence_index_sync(client, force=False)
    return jsonify({"ok": True, **datastorage.search_sequences(q, limit=limit)})


@app.route("/api/datastorage/<entry_id>", methods=["GET"])
def api_datastorage_entry(entry_id):
    """Return parsed Task -> PackageID rows for a specific DataStorage history entry."""
    try:
        return jsonify({"ok": True, **datastorage.get_entry_tasks(entry_id)})
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except KeyError as e:
        return jsonify({"error": str(e)}), 404
    except OSError as e:
        return jsonify({"error": f"DataStorage write failed: {e}"}), 500


@app.route("/api/datastorage/upload", methods=["POST"])
def api_datastorage_upload():
    """Save an uploaded .csv/.xlsx mapping file into DataStorage and set it active."""
    filename = ""
    raw_bytes = None
    up = request.files.get("file") if request.files else None
    if up is not None:
        filename = up.filename or "upload.csv"
        raw_bytes = up.read()
    else:
        payload = request.get_json(silent=True) or {}
        filename = str(payload.get("filename") or "upload.csv")
        if isinstance(payload.get("content_base64"), str):
            try:
                raw_bytes = base64.b64decode(payload["content_base64"], validate=True)
            except ValueError:
                return jsonify({"error": "Invalid base64 file content."}), 400
        elif isinstance(payload.get("text"), str):
            raw_bytes = payload["text"].encode("utf-8")

    if raw_bytes is None:
        return jsonify({"error": "Missing file upload (.csv or .xlsx)."}), 400

    try:
        state = datastorage.save_upload(filename, raw_bytes)
        state["index_status"] = datastorage.start_sequence_index_sync(client, force=False)
        state["logs"] = datastorage.get_edit_logs(limit=100)
        return jsonify({"ok": True, **state})
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except Exception:  # noqa: BLE001
        traceback.print_exc()
        return jsonify({"error": "Failed to parse uploaded file. Check the server terminal for details."}), 500


@app.route("/api/datastorage/<entry_id>/activate", methods=["POST"])
def api_datastorage_activate(entry_id):
    """Activate a historical DataStorage file so Task search uses it."""
    try:
        state = datastorage.activate_entry(entry_id)
        state["index_status"] = datastorage.start_sequence_index_sync(client, force=False)
        state["logs"] = datastorage.get_edit_logs(limit=100)
        return jsonify({"ok": True, **state})
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except KeyError as e:
        return jsonify({"error": str(e)}), 404
    except OSError as e:
        return jsonify({"error": f"DataStorage write failed: {e}"}), 500


@app.route("/api/datastorage/<entry_id>", methods=["DELETE"])
def api_datastorage_delete(entry_id):
    """Delete a historical DataStorage file and fall back to the newest remaining file."""
    try:
        state = datastorage.delete_entry(entry_id)
        state["index_status"] = datastorage.get_sequence_index_status()
        state["logs"] = datastorage.get_edit_logs(limit=100)
        return jsonify({"ok": True, **state})
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except KeyError as e:
        return jsonify({"error": str(e)}), 404
    except OSError as e:
        return jsonify({"error": f"DataStorage write failed: {e}"}), 500


@app.route("/api/datastorage/<entry_id>/tasks", methods=["POST"])
def api_datastorage_add_task(entry_id):
    """Add a Task -> PackageID entry strictly inside DataStorage."""
    payload = request.get_json(silent=True) or {}
    try:
        res = datastorage.add_entry_task(
            entry_id,
            payload.get("task", ""),
            payload.get("package_id", ""),
            payload.get("vendor", ""),
        )
        if res["state"].get("active_id") == entry_id:
            datastorage.start_sequence_index_sync(client, force=False)
        return jsonify({"ok": True, **res, "index_status": datastorage.get_sequence_index_status()})
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except KeyError as e:
        return jsonify({"error": str(e)}), 404
    except OSError as e:
        return jsonify({"error": f"DataStorage write failed: {e}"}), 500


@app.route("/api/datastorage/<entry_id>/tasks", methods=["PUT"])
def api_datastorage_update_task(entry_id):
    """Edit a Task -> PackageID entry strictly inside DataStorage."""
    payload = request.get_json(silent=True) or {}
    try:
        res = datastorage.update_entry_task(
            entry_id,
            payload.get("original_task", ""),
            payload.get("task", ""),
            payload.get("package_id", ""),
            payload.get("vendor", ""),
        )
        if res["state"].get("active_id") == entry_id:
            datastorage.start_sequence_index_sync(client, force=False)
        return jsonify({"ok": True, **res, "index_status": datastorage.get_sequence_index_status()})
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except KeyError as e:
        return jsonify({"error": str(e)}), 404
    except OSError as e:
        return jsonify({"error": f"DataStorage write failed: {e}"}), 500


@app.route("/api/datastorage/<entry_id>/tasks", methods=["DELETE"])
def api_datastorage_delete_task(entry_id):
    """Delete a Task -> PackageID entry strictly inside DataStorage."""
    payload = request.get_json(silent=True) or {}
    task_name = payload.get("task") or request.args.get("task") or ""
    try:
        res = datastorage.delete_entry_task(entry_id, task_name)
        return jsonify({"ok": True, **res, "index_status": datastorage.get_sequence_index_status()})
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except KeyError as e:
        return jsonify({"error": str(e)}), 404
    except OSError as e:
        return jsonify({"error": f"DataStorage write failed: {e}"}), 500


@app.route("/api/package_sequences", methods=["GET"])
def api_package_sequences():
    """Fetch sequences belonging to a Task name or Package UUID from Bridge."""
    token = (request.args.get("pkg_id") or "").strip()
    if not token:
        return jsonify({"error": "Please enter a Task name or Package ID."}), 400
    try:
        package_id, pkg_name = datastorage.resolve_task_or_uuid(token)
        seqs = client.list_sequences(package_id)
        datastorage.upsert_package_sequences(package_id, seqs)
        if not pkg_name:
            try:
                pkg_name = client.get_package(package_id).get("packageName") or ""
            except BridgeError:
                pkg_name = ""
        return jsonify({
            "ok": True,
            "package_id": package_id,
            "package_name": pkg_name or package_id,
            "sequences": [
                {
                    "sequence_id": s.get("sequenceId", ""),
                    "sequence_name": s.get("sequenceName", ""),
                    "status": s.get("sequenceStatus", ""),
                }
                for s in (seqs or [])
            ],
        })
    except (ValueError, BridgeError) as e:
        return jsonify({"error": str(e)}), 400


_SEQ_META_CACHE_LOCK = threading.Lock()
_PKG_SEQS_CACHE = {}   # pkg_id -> (monotonic_ts, {seq_name_lower: sequenceId})
_SEQ_ANN_CACHE = {}    # seq_id -> (monotonic_ts, sorted_ann_entries)
_META_CACHE_TTL = 90.0
_META_CACHE_MAX = 64


def _trim_ttl_cache(cache_dict):
    if len(cache_dict) <= _META_CACHE_MAX:
        return
    oldest = sorted(cache_dict.items(), key=lambda kv: kv[1][0])[: len(cache_dict) - _META_CACHE_MAX]
    for k, _ in oldest:
        cache_dict.pop(k, None)


def _cached_seq_id(package_id: str, seq_name: str, force_refresh: bool = False):
    now = time.monotonic()
    pkg_key = str(package_id or "").strip().lower()
    seq_low = str(seq_name or "").strip().lower()
    if not pkg_key or not seq_low:
        return None
    if not force_refresh:
        with _SEQ_META_CACHE_LOCK:
            cached = _PKG_SEQS_CACHE.get(pkg_key)
            if cached and (now - cached[0]) <= _META_CACHE_TTL:
                return cached[1].get(seq_low)

    seqs = client.list_sequences(package_id) or []
    seq_map = {}
    for s in seqs:
        sn = str(s.get("sequenceName") or "").strip().lower()
        sid = s.get("sequenceId")
        if sn and sid:
            seq_map[sn] = sid
    with _SEQ_META_CACHE_LOCK:
        _PKG_SEQS_CACHE[pkg_key] = (time.monotonic(), seq_map)
        _trim_ttl_cache(_PKG_SEQS_CACHE)
    return seq_map.get(seq_low)


def _cached_ann_files(seq_id: str, force_refresh: bool = False):
    now = time.monotonic()
    sid_key = str(seq_id or "").strip()
    if not sid_key:
        return []
    if not force_refresh:
        with _SEQ_META_CACHE_LOCK:
            cached = _SEQ_ANN_CACHE.get(sid_key)
            if cached and (now - cached[0]) <= _META_CACHE_TTL:
                return cached[1]

    files = resolve_live_files_map(client, sid_key)
    frame_pcds, frame_anns = split_frame_files(files)
    ann_files = sorted(
        frame_anns,
        key=lambda f: natural_sort_key(f.get("fileName") or ""),
    )
    frame_imgs = filter_frame_images(files)
    pcd_keys = {k for k in (_file_num_prefix(p.get("fileName")) for p in frame_pcds) if k is not None}
    ann_by_key = {}
    for f in ann_files:
        k = _file_num_prefix(f.get("fileName"))
        if k is not None and k not in ann_by_key:
            ann_by_key[k] = f
    img_keys = {k for k in (_file_num_prefix(i.get("fileName")) for i in frame_imgs) if k is not None}
    slot_keys = sorted(pcd_keys | set(ann_by_key) | img_keys)
    use_slots = bool(slot_keys) and (len(ann_by_key) == len(ann_files))

    info = (ann_files, slot_keys, ann_by_key, use_slots)
    with _SEQ_META_CACHE_LOCK:
        _SEQ_ANN_CACHE[sid_key] = (time.monotonic(), info)
        _trim_ttl_cache(_SEQ_ANN_CACHE)
    return info


@app.route("/api/check_frame_object", methods=["GET"])
def api_check_frame_object():
    """Read-only live check for whether a tracking_id exists at a 1-based frame on Bridge."""
    pkg_token = (request.args.get("package_id") or "").strip()
    seq_name = (request.args.get("sequence") or "").strip()
    tid_str = (request.args.get("tracking_id") or "").strip()
    try:
        frame_num = int((request.args.get("frame") or "").strip())
    except ValueError:
        return jsonify({"ok": False, "error": "Invalid frame number."}), 400

    if not seq_name or frame_num < 1 or not tid_str:
        return jsonify({"ok": False, "error": "Missing sequence, frame, or tracking_id."}), 400

    if not pkg_token:
        return jsonify({
            "ok": False,
            "fallback": True,
            "reason": "no_package_id",
            "frame": frame_num,
            "tracking_id": tid_str,
        })

    try:
        package_id, _ = datastorage.resolve_task_or_uuid(pkg_token)
        seq_id = _cached_seq_id(package_id, seq_name)
        if not seq_id:
            return jsonify({
                "ok": True,
                "exists": False,
                "frame_exists": False,
                "total_frames": 0,
                "frame": frame_num,
                "tracking_id": tid_str,
                "reason": "sequence_not_found",
            })

        def _find_entry(info):
            entries, slot_keys, ann_by_key, use_slots = info
            if use_slots:
                if 1 <= frame_num <= len(slot_keys):
                    return ann_by_key.get(slot_keys[frame_num - 1]), len(slot_keys)
                return None, len(slot_keys)
            hit = entries[frame_num - 1] if 1 <= frame_num <= len(entries) else None
            return hit, len(entries)

        ann_info = _cached_ann_files(seq_id)
        target_entry, total_frames = _find_entry(ann_info)
        if not target_entry or not target_entry.get("fileId"):
            ann_info = _cached_ann_files(seq_id, force_refresh=True)
            target_entry, total_frames = _find_entry(ann_info)

        if not target_entry or not target_entry.get("fileId"):
            return jsonify({
                "ok": True,
                "exists": False,
                "frame_exists": False,
                "total_frames": total_frames,
                "frame": frame_num,
                "tracking_id": tid_str,
                "reason": "frame_not_found",
            })

        try:
            data = client.read_json(target_entry["fileId"])
        except FileNotStored:
            ann_info = _cached_ann_files(seq_id, force_refresh=True)
            target_entry, total_frames = _find_entry(ann_info)
            if not target_entry or not target_entry.get("fileId"):
                return jsonify({
                    "ok": True,
                    "exists": False,
                    "frame_exists": False,
                    "total_frames": total_frames,
                    "frame": frame_num,
                    "tracking_id": tid_str,
                    "reason": "file_not_stored",
                })
            try:
                data = client.read_json(target_entry["fileId"])
            except FileNotStored:
                return jsonify({
                    "ok": True,
                    "exists": False,
                    "frame_exists": False,
                    "total_frames": total_frames,
                    "frame": frame_num,
                    "tracking_id": tid_str,
                    "reason": "file_not_stored",
                })

        objs = extract_object_list(data) or []
        found = any(
            o.get("tracking_id") is not None and str(o.get("tracking_id")).strip() == tid_str
            for o in objs
        )
        return jsonify({
            "ok": True,
            "exists": found,
            "frame_exists": True,
            "total_frames": total_frames,
            "frame": frame_num,
            "tracking_id": tid_str,
            "file_name": target_entry.get("fileName") or "",
        })
    except (ValueError, BridgeError) as e:
        return jsonify({
            "ok": False,
            "fallback": True,
            "error": str(e),
            "frame": frame_num,
            "tracking_id": tid_str,
        })


_HUD_LAYOUT_LOCK = threading.Lock()
HUD_LAYOUT_PATH = settings.DATA_STORAGE_DIR / "hud_layout.json"


def _default_hud_layout() -> dict:
    return {
        "useCustomPos": False,
        "locked": False,
        "x": None,
        "y": None,
        "updatedAt": 0,
    }


def _sanitize_hud_layout(raw) -> dict:
    if not isinstance(raw, dict):
        return _default_hud_layout()
    use_custom = bool(raw.get("useCustomPos"))
    locked = bool(raw.get("locked"))
    x_val = None
    y_val = None
    if use_custom:
        try:
            rx = float(raw.get("x"))
            ry = float(raw.get("y"))
            if math.isfinite(rx) and math.isfinite(ry):
                x_val = round(max(0.0, min(10000.0, rx)), 1)
                y_val = round(max(0.0, min(10000.0, ry)), 1)
            else:
                use_custom = False
        except (TypeError, ValueError):
            use_custom = False
    try:
        updated_at = max(0, int(raw.get("updatedAt") or 0))
    except (TypeError, ValueError):
        updated_at = 0
    return {
        "useCustomPos": use_custom,
        "locked": locked,
        "x": x_val,
        "y": y_val,
        "updatedAt": updated_at,
    }


def _read_hud_layout() -> dict:
    with _HUD_LAYOUT_LOCK:
        try:
            if not HUD_LAYOUT_PATH.is_file():
                return _default_hud_layout()
            data = json.loads(HUD_LAYOUT_PATH.read_text(encoding="utf-8"))
            return _sanitize_hud_layout(data)
        except (OSError, ValueError):
            return _default_hud_layout()


def _write_hud_layout(layout: dict) -> dict:
    clean = _sanitize_hud_layout(layout)
    with _HUD_LAYOUT_LOCK:
        HUD_LAYOUT_PATH.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_path = tempfile.mkstemp(prefix="hud_layout_", suffix=".tmp", dir=str(HUD_LAYOUT_PATH.parent))
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                json.dump(clean, fh, indent=2)
            os.replace(tmp_path, HUD_LAYOUT_PATH)
        except OSError:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
            raise
    return clean


@app.route("/api/hud_layout", methods=["GET"])
def api_get_hud_layout():
    """Return persisted Simplify Edit HUD position from DataStorage/hud_layout.json."""
    return jsonify({"ok": True, "layout": _read_hud_layout()})


@app.route("/api/hud_layout", methods=["POST"])
def api_save_hud_layout():
    """Persist Simplify Edit HUD position inside DataStorage/hud_layout.json."""
    body = request.get_json(silent=True) or {}
    raw = body.get("layout") if isinstance(body.get("layout"), dict) else body
    sanitized = _sanitize_hud_layout(raw)
    sanitized["updatedAt"] = max(sanitized["updatedAt"], int(time.time() * 1000))
    try:
        saved = _write_hud_layout(sanitized)
    except OSError as exc:
        return jsonify({"ok": False, "error": str(exc)}), 500
    return jsonify({"ok": True, "layout": saved})


@app.route("/api/hud_layout", methods=["DELETE"])
def api_reset_hud_layout():
    """Reset persisted Simplify Edit HUD position in DataStorage/hud_layout.json."""
    reset_layout = _default_hud_layout()
    reset_layout["updatedAt"] = int(time.time() * 1000)
    try:
        saved = _write_hud_layout(reset_layout)
    except OSError as exc:
        return jsonify({"ok": False, "error": str(exc)}), 500
    return jsonify({"ok": True, "layout": saved})


def main():
    ego_pts, category_map, ranges, _ = load_resources()
    url = f"http://{settings.SERVER_HOST}:{settings.SERVER_PORT}"

    print(f"[INFO] Bridge API   : {settings.BRIDGE_BASE_URL}")
    print(f"[INFO] Ego masks    : {len(ego_pts)} camera(s) loaded")
    print(f"[INFO] Category map : {len(category_map)} categories loaded")
    print(f"[INFO] Dim ranges   : {len(ranges)} sub_classes loaded")

    try:
        client.login()
        print("[INFO] Bridge login succeeded")
        datastorage.start_sequence_index_sync(client, force=False)
    except BridgeError as e:
        print(f"[WARNING] Bridge login failed: {e}")

    print(f"[INFO] Open {url} in your browser (opening automatically)...")
    threading.Timer(1.0, lambda: webbrowser.open(url)).start()
    app.run(host=settings.SERVER_HOST, port=settings.SERVER_PORT, debug=False, threaded=True)


if __name__ == "__main__":
    main()
