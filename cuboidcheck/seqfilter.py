"""Sequence list filter mode — restricts validation to (package, sequence) pairs listed in a CSV.
If a delivery column is present, checks can be filtered by delivery batch.

Enabled when the SEQUENCE_LIST_CSV environment variable points to a CSV file.
When disabled (default), entire packages or dropped raw sequence JSONs are checked.

Supported CSV column names (case/space/underscore insensitive):
    package  : package, package_id, package_name, task, delivery_uuid, delivery_id
               (a 'delivery' column is treated as package when its values are UUIDs)
    sequence : sequence, sequence_name, seq
    delivery : delivery (when non-UUID, e.g., P03_20260831), batch
"""

import csv
import os
import re
import threading
from collections import OrderedDict

from . import settings
from .checks.common import UUID_RE

PKG_COLS = ("package", "packageid", "packagename", "task", "deliveryuuid", "deliveryid")
SEQ_COLS = ("sequence", "sequencename", "seq")
GROUP_COLS = ("delivery", "batch")

_active_delivery = None
_UUID_MAP_LOCK = threading.Lock()
_UUID_MAP_CACHE = {"sig": None, "data": {}}


def _norm(s):
    return re.sub(r"[\s_\-]+", "", str(s or "")).lower()


def csv_path():
    return (os.getenv("SEQUENCE_LIST_CSV") or "").strip().strip('"')


def enabled():
    return bool(csv_path())


def set_active_delivery(names):
    """Set active delivery name(s); pass empty/None for all."""
    global _active_delivery
    if isinstance(names, str):
        names = [names]
    names = [n.strip() for n in (names or []) if n and n.strip()]
    _active_delivery = names or None


def match_deliveries(token, names):
    """Match an input token against delivery names (exact or prefix + '_')."""
    t = (token or "").strip().lower()
    if not t:
        return []
    exact = [n for n in names if n.lower() == t]
    if exact:
        return exact
    return [n for n in names if n.lower().startswith(t + "_")]


def _read_rows(path):
    for enc in ("utf-8-sig", "cp949", "latin-1"):
        try:
            with open(path, encoding=enc, newline="") as f:
                return list(csv.reader(f))
        except UnicodeDecodeError:
            continue
    raise ValueError(f"Failed to read CSV file (unsupported encoding): {path}")


def _uuid_map():
    """config/package_uuid_map.csv -> {lowercase_package_name: uuid} (mtime_ns + size cached)."""
    path = settings.CONFIG_DIR / "package_uuid_map.csv"
    if not path.exists():
        return {}
    try:
        st = path.stat()
        sig = (st.st_mtime_ns, st.st_size)
    except OSError:
        sig = None
    with _UUID_MAP_LOCK:
        if sig is not None and _UUID_MAP_CACHE["sig"] == sig:
            return dict(_UUID_MAP_CACHE["data"])
    out = {}
    rows = _read_rows(str(path))
    if rows:
        head = [_norm(c) for c in rows[0]]
        pi = next((i for i, c in enumerate(head) if c in ("package", "packagename")), 0)
        ui = next((i for i, c in enumerate(head) if c in ("deliveryuuid", "uuid", "packageid", "delivery")), 1)
        for r in rows[1:]:
            if len(r) > max(pi, ui) and r[pi].strip() and r[ui].strip():
                out[r[pi].strip().lower()] = r[ui].strip()
    with _UUID_MAP_LOCK:
        if sig is not None:
            _UUID_MAP_CACHE["sig"] = sig
            _UUID_MAP_CACHE["data"] = dict(out)
    return out


def seq_matches(bridge_name, listed):
    """Return True if bridge sequence name equals listed or starts with '<listed>_'."""
    b = (bridge_name or "").strip().lower()
    return b == listed or b.startswith(listed + "_")


class SequenceList:
    """Parsed sequence filter CSV (optionally filtered to specific deliveries).

    by_pkg     : {lowercase_package_key: {lowercase_seq_name: original_seq_name}}
    order      : unique package UUIDs to check in CSV order
    unresolved : package names whose UUID could not be resolved
    deliveries : {delivery_name: (row_count, package_count)}
    """

    def __init__(self, path, delivery=None):
        self.path = path
        if isinstance(delivery, str):
            delivery = [delivery] if delivery.strip() else None
        want = set(delivery or [])
        self.delivery = ", ".join(delivery or [])
        rows = [r for r in _read_rows(path) if any(str(c).strip() for c in r)]
        if not rows:
            raise ValueError(f"Sequence list CSV is empty: {path}")
        head = [_norm(c) for c in rows[0]]
        body = rows[1:]

        def col(names):
            return next((i for n in names for i, c in enumerate(head) if c == n), None)

        pi, si = col(PKG_COLS), col(SEQ_COLS)
        gi = col(GROUP_COLS)
        if pi is None and gi is not None and body and all(
            UUID_RE.match((r[gi] if len(r) > gi else "").strip()) for r in body[:20]
        ):
            pi, gi = gi, None
        if pi is None or si is None:
            raise ValueError(
                "Sequence list CSV requires package and sequence columns "
                f"(found columns: {', '.join(rows[0])})"
            )
        names = _uuid_map()
        self.by_pkg = {}
        self.order = []
        self.unresolved = []
        self.n_rows = 0
        self.deliveries = OrderedDict()
        dpk = {}
        for r in body:
            if len(r) <= max(pi, si, gi if gi is not None else 0):
                continue
            pkg, seq = r[pi].strip(), r[si].strip()
            grp = r[gi].strip() if gi is not None else ""
            if not pkg or not seq:
                continue
            if gi is not None:
                n, _p = self.deliveries.get(grp, (0, 0))
                self.deliveries[grp] = (n + 1, 0)
                dpk.setdefault(grp, set()).add(pkg.lower())
            if want and grp not in want:
                continue
            self.n_rows += 1
            if UUID_RE.match(pkg):
                pid = pkg
            else:
                pid = names.get(pkg.lower())
                if pid is None and pkg not in self.unresolved:
                    self.unresolved.append(pkg)
            key = (pid or pkg).lower()
            self.by_pkg.setdefault(key, {})[seq.lower()] = seq
            if pid and pid not in self.order:
                self.order.append(pid)
        for g in self.deliveries:
            self.deliveries[g] = (self.deliveries[g][0], len(dpk.get(g, ())))
        missing = sorted(want - set(self.deliveries))
        if missing:
            raise ValueError(f"Delivery {', '.join(missing)} not found in sequence list CSV.")

    def sequences_for(self, package_id, package_name=""):
        """Return {lowercase_seq: original_seq} for this package, or None if not in list."""
        hit = self.by_pkg.get((package_id or "").lower())
        if hit is None and package_name:
            hit = self.by_pkg.get(package_name.lower())
        return hit

    def summary(self):
        return {
            "path": self.path,
            "delivery": self.delivery or "",
            "packages": len(self.by_pkg),
            "sequences": sum(len(v) for v in self.by_pkg.values()),
            "rows": self.n_rows,
            "unresolved": self.unresolved,
            "deliveries": [
                {"name": k, "rows": n, "packages": p}
                for k, (n, p) in self.deliveries.items()
            ],
        }


def load(delivery=None):
    """Return None when sequence filter mode is disabled; otherwise reload CSV."""
    if not enabled():
        return None
    path = csv_path()
    if not os.path.exists(path):
        raise ValueError(f"Sequence list CSV not found: {path}")
    return SequenceList(path, delivery if delivery is not None else _active_delivery)
