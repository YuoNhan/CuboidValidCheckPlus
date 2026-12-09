# -*- coding: utf-8 -*-
"""Ego-motion estimation & splitting distinct objects sharing a tracking_id (numpy only).

Estimates 2D rigid transforms (rotation + translation) between consecutive frames
using common tracking_ids with trimmed Kabsch alignment, then transforms all
appearances into a common coordinate chain to detect ID reuse or renumbering.
"""

import numpy as np

MIN_COMMON = 4              # Minimum common tracking_ids to estimate ego motion
FIT_MAX_MEDIAN = 1.0        # meters, max median residual for valid ego-motion fit
RENUMBER_MEDIAN = 3.0       # meters, median residual indicating IDs were renumbered
SAME_DIST = 1.5             # meters, max world distance for same static object
VEHICLE_DIM_TOL = 0.30      # meters, dimension change threshold for vehicles
VEHICLES = {"SEDAN", "SUV", "VAN", "COMPACT", "TRUCK", "BUS", "SPECIAL", "UNKNOWN_VEHICLE"}


def _fit_rigid(A, B):
    """Find 2D rigid transform B ≈ A @ R.T + t via Kabsch SVD."""
    ca, cb = A.mean(0), B.mean(0)
    H = (A - ca).T @ (B - cb)
    U, _s, Vt = np.linalg.svd(H)
    R = Vt.T @ U.T
    if np.linalg.det(R) < 0:
        Vt[-1] *= -1
        R = Vt.T @ U.T
    return R, cb - R @ ca


def _robust_fit(A, B, iters=5, keep=0.7):
    idx = np.arange(len(A))
    for _ in range(iters):
        R, t = _fit_rigid(A[idx], B[idx])
        res = np.linalg.norm(A @ R.T + t - B, axis=1)
        idx = np.argsort(res)[:max(3, int(len(A) * keep))]
    R, t = _fit_rigid(A[idx], B[idx])
    res = np.linalg.norm(A @ R.T + t - B, axis=1)
    return R, t, float(np.median(res[idx]))


def estimate_chain(frame_xy):
    """Estimate chained world transforms [(R, t, chain_id), ...] across frames."""
    out = []
    chain = 0
    RENUMBERED.clear()
    for k, cur in enumerate(frame_xy):
        if k == 0:
            out.append((np.eye(2), np.zeros(2), chain))
            continue
        prev = frame_xy[k - 1]
        common = [t for t in cur if t in prev and t is not None and str(t) != "-1"]
        ok = False
        renumbered = False
        if len(common) >= MIN_COMMON:
            A = np.array([cur[t] for t in common], float)
            B = np.array([prev[t] for t in common], float)
            R, t, med = _robust_fit(A, B)
            if med <= FIT_MAX_MEDIAN:
                Rp, tp, ch = out[k - 1]
                out.append((Rp @ R, Rp @ t + tp, ch))
                ok = True
            elif med >= RENUMBER_MEDIAN:
                renumbered = True
        if not ok:
            chain += 1
            out.append((np.eye(2), np.zeros(2), chain))
            if renumbered:
                RENUMBERED.add(chain)
    return out


RENUMBERED = set()


def to_world(T, x, y):
    R, t, _ch = T
    w = R @ np.array([x, y], float) + t
    return float(w[0]), float(w[1])


def split_identities(apps):
    """Cluster appearances of a single tracking_id into distinct physical objects."""
    groups = []
    for i, a in enumerate(apps):
        best, best_d = None, None
        same_chain = [g for g in groups if g["chain"] == a["chain"]]
        for g in same_chain:
            d = (
                float(np.hypot(a["wx"] - g["last"][0], a["wy"] - g["last"][1]))
                if a["sub"] in VEHICLES
                else float(np.hypot(a["wx"] - g["cx"], a["wy"] - g["cy"]))
            )
            if best_d is None or d < best_d:
                best, best_d = g, d
        join = None
        if best is not None:
            if best_d <= SAME_DIST:
                join = best
            elif a["sub"] in VEHICLES:
                med = np.median(np.array(best["dims"], float), axis=0)
                dims_changed = bool(np.any(np.abs(np.array(a["dims"], float) - med) > VEHICLE_DIM_TOL))
                sub_changed = a["sub"] != max(set(best["subs"]), key=best["subs"].count)
                if not (dims_changed or sub_changed):
                    join = best
        elif groups and not same_chain and a["chain"] not in RENUMBERED:
            join = groups[-1]
        if join is None:
            groups.append({
                "idx": [i], "chain": a["chain"], "last": (a["wx"], a["wy"]),
                "cx": a["wx"], "cy": a["wy"], "subs": [a["sub"]], "dims": [a["dims"]],
            })
        else:
            join["idx"].append(i)
            join["last"] = (a["wx"], a["wy"])
            join["subs"].append(a["sub"])
            join["dims"].append(a["dims"])
            if join["chain"] == a["chain"]:
                pts = np.array([
                    (apps[j]["wx"], apps[j]["wy"])
                    for j in join["idx"] if apps[j]["chain"] == join["chain"]
                ], float)
                join["cx"], join["cy"] = (float(v) for v in np.median(pts, axis=0))
    return [g["idx"] for g in groups]


def group_center(apps, idx):
    pts = np.array([(apps[j]["wx"], apps[j]["wy"]) for j in idx], float)
    c = np.median(pts, axis=0)
    return float(c[0]), float(c[1])
