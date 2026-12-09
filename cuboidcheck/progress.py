"""Validation progress and cooperative cancellation state.

Supports concurrent check jobs (across browser tabs or rapid Stop + Reload)
via per-job contexts bound to threads with Context/JobScope inheritance into
ThreadPoolExecutor worker pools.
"""

import threading
import time
import uuid

_LOCK = threading.Lock()
_LOCAL = threading.local()

_JOB_TTL_SEC = 120.0


def _empty_state() -> dict:
    return {
        "phase": "idle",
        "current": 0,
        "total": 0,
        "message": "",
        "overall_done": 0,
        "overall_total": 0,
        "sub": 0.0,
        "started": None,
    }


class _JobContext:
    def __init__(self, job_id: str):
        self.job_id = job_id
        self.cancel_event = threading.Event()
        self.lock = threading.Lock()
        self.state = _empty_state()
        self.active = True
        self.finished_at = None


_DEFAULT_JOB = _JobContext("__default__")
_DEFAULT_JOB.active = False
_JOBS = {}  # job_id -> _JobContext
_LATEST_JOB_ID = None


class JobScope:
    """Context manager binding a _JobContext to the current thread (and workers)."""

    def __init__(self, ctx: _JobContext | None):
        self._ctx = ctx
        self._prev = None

    def __enter__(self):
        self._prev = getattr(_LOCAL, "job", None)
        _LOCAL.job = self._ctx
        return self._ctx

    def __exit__(self, exc_type, exc_val, exc_tb):
        _LOCAL.job = self._prev
        return False


def _prune_stale_jobs_locked(now: float):
    stale = [
        jid
        for jid, job in _JOBS.items()
        if not job.active and job.finished_at is not None and (now - job.finished_at) > _JOB_TTL_SEC
    ]
    for jid in stale:
        _JOBS.pop(jid, None)


def start_job(job_id: str | None = None) -> _JobContext:
    """Create (or reset) a job progress/cancel context and return it."""
    global _LATEST_JOB_ID
    jid = (job_id or "").strip() or uuid.uuid4().hex
    ctx = _JobContext(jid)
    now = time.time()
    with _LOCK:
        _prune_stale_jobs_locked(now)
        _JOBS[jid] = ctx
        _LATEST_JOB_ID = jid
    return ctx


def finish_job(job_id: str | None):
    """Mark a job context inactive while retaining its last snapshot briefly."""
    if not job_id:
        return
    with _LOCK:
        ctx = _JOBS.get(job_id)
        if ctx is not None:
            ctx.active = False
            ctx.finished_at = time.time()


def current_job() -> _JobContext:
    """Return the job context bound to the current thread, or the shared fallback."""
    ctx = getattr(_LOCAL, "job", None)
    return ctx if ctx is not None else _DEFAULT_JOB


def any_active() -> bool:
    """Return True if at least one check job is currently active."""
    with _LOCK:
        return any(job.active for job in _JOBS.values())


def clear_cancel(job_id: str | None = None):
    """Clear cancellation flag for the specified/current job (or fallback)."""
    if job_id:
        with _LOCK:
            ctx = _JOBS.get(job_id)
        if ctx is not None:
            ctx.cancel_event.clear()
        return
    ctx = getattr(_LOCAL, "job", None)
    if ctx is not None:
        ctx.cancel_event.clear()
    else:
        _DEFAULT_JOB.cancel_event.clear()


def request_cancel(job_id: str | None = None):
    """Signal the targeted job (or all active jobs if job_id is omitted) to abort."""
    jid = (job_id or "").strip()
    if jid:
        with _LOCK:
            ctx = _JOBS.get(jid)
        if ctx is not None:
            ctx.cancel_event.set()
        return

    with _LOCK:
        targets = [job for job in _JOBS.values() if job.active]
    for job in targets:
        job.cancel_event.set()
    _DEFAULT_JOB.cancel_event.set()


def is_cancelled() -> bool:
    """Return True if the current thread's check job has been cancelled."""
    return current_job().cancel_event.is_set()


def set_progress(phase: str, current: int = 0, total: int = 0, message: str = ""):
    ctx = current_job()
    with ctx.lock:
        ctx.state.update(phase=phase, current=current, total=total, message=message)


def reset_overall():
    """Start a new run — clear overall progress counters for the current job."""
    ctx = current_job()
    with ctx.lock:
        ctx.state.update(overall_done=0, overall_total=0, sub=0.0, started=time.time())


def begin_overall(total_units: int):
    ctx = current_job()
    with ctx.lock:
        ctx.state.update(
            overall_done=0,
            overall_total=int(total_units),
            sub=0.0,
            started=ctx.state.get("started") or time.time(),
        )


def overall_step(n: int = 1):
    ctx = current_job()
    with ctx.lock:
        ctx.state["overall_done"] = min(ctx.state["overall_total"], ctx.state["overall_done"] + n)
        ctx.state["sub"] = 0.0


def set_sub(current: int, total: int):
    """Update fractional progress within the active sequence (0.0 to 1.0)."""
    ctx = current_job()
    with ctx.lock:
        ctx.state["sub"] = max(0.0, min(1.0, float(current) / total)) if total else 0.0


def snapshot(job_id: str | None = None) -> dict:
    ctx = None
    jid = (job_id or "").strip()
    with _LOCK:
        if jid and jid in _JOBS:
            ctx = _JOBS[jid]
        elif _LATEST_JOB_ID and _LATEST_JOB_ID in _JOBS:
            ctx = _JOBS[_LATEST_JOB_ID]
    if ctx is None:
        ctx = _DEFAULT_JOB

    with ctx.lock:
        s = dict(ctx.state)
    tot = s.get("overall_total") or 0
    started = s.pop("started", None)
    s["elapsed_s"] = round(time.time() - started, 1) if started else None
    if tot:
        frac = min(1.0, (s["overall_done"] + s["sub"]) / tot)
        s["percent"] = round(100.0 * frac, 1)
        s["eta_s"] = (
            round(s["elapsed_s"] / frac * (1.0 - frac))
            if (s["elapsed_s"] and frac >= 0.02)
            else None
        )
    else:
        s["percent"] = None
        s["eta_s"] = None
    return s
