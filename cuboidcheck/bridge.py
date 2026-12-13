"""Bridge API client.

Reads annotation JSONs and binary files directly into memory without writing
package trees to disk. Flow:

    login -> sequence / file list -> presigned GET URL -> stream body
"""

import json
import re
import threading
import time
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from urllib.parse import urlparse

import requests
from requests.adapters import HTTPAdapter

from . import progress

CONNECT_TIMEOUT = 10
READ_TIMEOUT = 60
TIMEOUT = (CONNECT_TIMEOUT, READ_TIMEOUT)

# Refresh token before expiry.
TOKEN_REFRESH_MARGIN_SEC = 60

SEQUENCE_PAGE_SIZE = 100
CHUNK = 64 * 1024
_SAFE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,128}$")


def _validate_id(value, label: str) -> str:
    s = str(value or "").strip()
    if not _SAFE_ID_RE.match(s):
        raise BridgeError(f"Invalid Bridge {label}: {s!r}")
    return s


class RateLimiter:
    """Shared download bandwidth cap across threads (token bucket, bytes/sec). rate <= 0 disables limit."""

    def __init__(self, mbps):
        self.rate = float(mbps) * 1e6
        self.burst = max(self.rate * 0.5, CHUNK * 4)
        self.tokens = self.burst
        self.last = time.monotonic()
        self.lock = threading.Lock()

    def take(self, n):
        if self.rate <= 0 or n <= 0:
            return
        remaining = float(n)
        while remaining > 0:
            if progress.is_cancelled():
                raise CheckCancelled("Validation stopped by user.")
            step = min(remaining, self.burst)
            with self.lock:
                now = time.monotonic()
                self.tokens = min(self.burst, self.tokens + (now - self.last) * self.rate)
                self.last = now
                if self.tokens >= step:
                    self.tokens -= step
                    remaining -= step
                    continue
                wait_sec = (step - self.tokens) / self.rate
            time.sleep(min(wait_sec, 0.1))


class BridgeError(RuntimeError):
    """User-facing error raised when a Bridge API call fails."""


class FileNotStored(BridgeError):
    """Raised when a file is listed in metadata but missing in object storage (HTTP 404)."""


class CheckCancelled(RuntimeError):
    """Raised when the user stops/cancels an in-flight validation check."""


class BridgeClient:
    def __init__(self, base_url, login_id, password, workers=8, max_mbps=0):
        self.base_url = base_url.rstrip("/")
        self._limiter = RateLimiter(max_mbps)
        self._login_id = login_id
        self._password = password
        self._workers = max(1, workers)

        self._token = ""
        self._token_expires_at = 0.0
        self._token_lock = threading.Lock()

        self._api = self._make_session()
        # Presigned storage URLs must not include Authorization headers.
        self._blob = self._make_session()

    def _make_session(self):
        session = requests.Session()
        adapter = HTTPAdapter(pool_connections=self._workers, pool_maxsize=self._workers * 2)
        session.mount("https://", adapter)
        session.mount("http://", adapter)
        return session

    def close(self):
        """Close underlying HTTP sessions."""
        for sess in (self._api, self._blob):
            try:
                sess.close()
            except Exception:  # noqa: BLE001
                pass

    # ------------------------------------------------------------------
    # Authentication
    # ------------------------------------------------------------------
    def _access_token(self, force=False):
        with self._token_lock:
            if not force and self._token and time.monotonic() < self._token_expires_at:
                return self._token

            if not self._login_id or not self._password:
                raise BridgeError(
                    "Bridge account credentials are missing — close the server window and run run_server.bat to enter ID / PASSWORD."
                )

            try:
                res = self._api.post(
                    f"{self.base_url}/login",
                    json={"loginId": self._login_id, "loginPwd": self._password},
                    timeout=TIMEOUT,
                )
            except requests.RequestException as e:
                raise BridgeError(f"Unable to connect to Bridge server: {e}") from e

            if res.status_code == 401:
                raise BridgeError(
                    "Login failed — please verify ID / PASSWORD (re-run run_server.bat to re-enter)."
                )
            if res.status_code != 200:
                raise BridgeError(f"Login failed (HTTP {res.status_code})")

            try:
                body_json = res.json()
            except ValueError as e:
                raise BridgeError("Invalid JSON response from Bridge login.") from e
            payload = (body_json if isinstance(body_json, dict) else {}).get("payload") or {}
            token = payload.get("accessToken")
            if not token:
                raise BridgeError("Login response did not contain an access token.")

            expires_in = float(payload.get("expiresIn") or 600)
            self._token = token
            self._token_expires_at = time.monotonic() + max(0.0, expires_in - TOKEN_REFRESH_MARGIN_SEC)
            return self._token

    def login(self):
        """Verify credentials upfront."""
        self._access_token(force=True)

    # ------------------------------------------------------------------
    # API Requests
    # ------------------------------------------------------------------
    def _request(self, method, path, **kwargs):
        url = f"{self.base_url}{path}"
        for attempt in (1, 2):
            if progress.is_cancelled():
                raise CheckCancelled("Validation stopped by user.")
            headers = {"Authorization": f"Bearer {self._access_token(force=attempt == 2)}"}
            try:
                res = self._api.request(method, url, headers=headers, timeout=TIMEOUT, **kwargs)
            except requests.RequestException as e:
                if progress.is_cancelled():
                    raise CheckCancelled("Validation stopped by user.") from e
                raise BridgeError(f"Bridge server communication error: {e}") from e

            if res.status_code == 401 and attempt == 1:
                continue

            if res.status_code == 404:
                raise FileNotStored(f"File not found on Bridge ({path}).")

            if res.status_code != 200:
                raise BridgeError(f"Request to {path} failed (HTTP {res.status_code})")
            try:
                body_json = res.json()
            except ValueError as e:
                raise BridgeError(f"Invalid JSON response from Bridge ({path}).") from e
            return (body_json if isinstance(body_json, dict) else {}).get("payload")

        raise BridgeError(f"Authentication failed for {path}.")

    def get_package(self, package_id):
        pid = _validate_id(package_id, "packageId")
        return self._request("GET", f"/packages/{pid}") or {}

    def get_sequence(self, sequence_id):
        """Fetch sequence metadata (including packageId and sequenceName) by sequence UUID."""
        sid = _validate_id(sequence_id, "sequenceId")
        return self._request("GET", f"/sequences/{sid}") or {}

    def list_sequences(self, package_id):
        """Fetch all sequences belonging to a package, sorted by name."""
        pid = _validate_id(package_id, "packageId")
        sequences = []
        page = 0
        while True:
            payload = self._request(
                "GET",
                "/sequences",
                params={
                    "packageId": pid,
                    "page": page,
                    "size": SEQUENCE_PAGE_SIZE,
                    "sort": "name asc",
                },
            ) or {}
            sequences.extend(payload.get("content") or [])
            if payload.get("last", True) or not payload.get("content"):
                break
            page += 1
        sequences.sort(key=lambda s: s.get("sequenceName", ""))
        return sequences

    def list_files(self, sequence_id):
        """Fetch sequence file lists grouped by type (ANNOTATION/CALIBRATION/IMAGE/PCD)."""
        sid = _validate_id(sequence_id, "sequenceId")
        payload = self._request("GET", "/files/all", params={"sequenceId": sid}) or {}
        return payload.get("files") or {}

    def _file_url(self, file_id, url_type="GET"):
        fid = _validate_id(file_id, "fileId")
        utype = str(url_type or "GET").upper()
        if utype not in ("GET", "PUT"):
            raise BridgeError(f"Unsupported Bridge file URL type: {utype}")
        payload = self._request("POST", f"/files/{fid}/url", json={"urlType": utype}) or {}
        url = payload.get("url")
        if not isinstance(url, str) or not url:
            raise BridgeError(f"Failed to get presigned file URL ({utype}): {fid}")
        parsed = urlparse(url)
        if parsed.scheme != "https" or not parsed.netloc:
            raise BridgeError(f"Rejected non-HTTPS presigned file URL ({utype}): {fid}")
        return url

    def write_json(self, file_id, data):
        """Serialize valid annotation frame dict as UTF-8 JSON and upload via presigned PUT URL."""
        fid = _validate_id(file_id, "fileId")
        if not isinstance(data, dict) or not isinstance(data.get("object_list"), list):
            raise BridgeError("Refusing to write invalid annotation frame payload to Bridge.")
        body = (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
        url = self._file_url(fid, url_type="PUT")
        try:
            res = self._blob.put(
                url,
                data=body,
                headers={"Content-Type": "application/json"},
                timeout=TIMEOUT,
            )
        except requests.RequestException as e:
            raise BridgeError(f"Failed to upload file {fid}: {e}") from e
        if not (200 <= res.status_code < 300):
            raise BridgeError(f"Upload failed for file {fid} (HTTP {res.status_code})")
        return True

    def send_object_counts(self, counts):
        """Report updated per-file object counts to Bridge (best-effort)."""
        if not counts:
            return
        try:
            self._request(
                "POST",
                "/annotation-works/object-counts",
                json={"source": "ADO", "counts": counts},
            )
        except Exception:  # noqa: BLE001
            pass

    # ------------------------------------------------------------------
    # In-Memory Downloads
    # ------------------------------------------------------------------
    def _download(self, file_id):
        """Download file body into memory while respecting RateLimiter and retrying transient errors."""
        last_exc = None
        for attempt in range(3):
            if progress.is_cancelled():
                raise CheckCancelled("Validation stopped by user.")
            url = self._file_url(file_id)
            try:
                res = self._blob.get(url, timeout=TIMEOUT, stream=True)
            except requests.RequestException as e:
                if progress.is_cancelled():
                    raise CheckCancelled("Validation stopped by user.") from e
                last_exc = e
                if attempt < 2:
                    time.sleep(0.35 * (attempt + 1))
                    continue
                raise BridgeError(f"Failed to read file: {e}") from e

            with res:
                if res.status_code == 404:
                    raise FileNotStored("File not found in storage.")
                if res.status_code >= 500 and attempt < 2:
                    if progress.is_cancelled():
                        raise CheckCancelled("Validation stopped by user.")
                    last_exc = BridgeError(f"Failed to read file (HTTP {res.status_code})")
                    time.sleep(0.35 * (attempt + 1))
                    continue
                if res.status_code != 200:
                    raise BridgeError(f"Failed to read file (HTTP {res.status_code})")
                buf = bytearray()
                try:
                    for chunk in res.iter_content(CHUNK):
                        if progress.is_cancelled():
                            raise CheckCancelled("Validation stopped by user.")
                        self._limiter.take(len(chunk))
                        buf += chunk
                except requests.RequestException as e:
                    if progress.is_cancelled():
                        raise CheckCancelled("Validation stopped by user.") from e
                    last_exc = e
                    if attempt < 2:
                        time.sleep(0.35 * (attempt + 1))
                        continue
                    raise BridgeError(f"Failed to read file: {e}") from e
            return bytes(buf)

        raise BridgeError(f"Failed to read file: {last_exc}")

    def read_json(self, file_id):
        return json.loads(self._download(file_id).decode("utf-8-sig"))

    def read_json_files(self, files, on_item=None):
        """Read multiple JSON files concurrently and return [(entry, data, error), ...]."""
        if not files:
            return []

        total = len(files)
        done = 0
        lock = threading.Lock()
        job_ctx = progress.current_job()

        def read_one(entry):
            nonlocal done
            with progress.JobScope(job_ctx):
                if progress.is_cancelled():
                    raise CheckCancelled("Validation stopped by user.")
                try:
                    fid = entry.get("fileId") if isinstance(entry, dict) else None
                    if not fid:
                        raise BridgeError("Missing fileId in Bridge file entry.")
                    result = (entry, self.read_json(fid), None)
                except CheckCancelled:
                    raise
                except (BridgeError, ValueError, UnicodeDecodeError) as e:
                    result = (entry, None, e)
                if on_item is not None and not progress.is_cancelled():
                    with lock:
                        done += 1
                        cur = done
                    on_item(cur, total, entry)
                return result

        pool = ThreadPoolExecutor(max_workers=self._workers)
        cancelled = False
        try:
            futures = [pool.submit(read_one, entry) for entry in files]
            pending = set(futures)
            while pending:
                if progress.is_cancelled():
                    cancelled = True
                    raise CheckCancelled("Validation stopped by user.")
                done_futs, pending = wait(pending, timeout=0.08, return_when=FIRST_COMPLETED)
                for fut in done_futs:
                    # Propagate CheckCancelled immediately if any worker raised it.
                    fut.result()
            if progress.is_cancelled():
                cancelled = True
                raise CheckCancelled("Validation stopped by user.")
            return [fut.result() for fut in futures]
        except Exception:
            cancelled = cancelled or progress.is_cancelled()
            raise
        finally:
            pool.shutdown(wait=not cancelled, cancel_futures=cancelled)
