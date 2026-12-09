"""Bridge account verification — called by run_server.bat before starting the server.

If .env is missing, ID / PASSWORD are empty, or login fails, prompts for
credentials in the console, verifies login, and saves them to .env.
"""

import getpass
import sys

from dotenv import dotenv_values

from . import settings
from .bridge import BridgeClient, BridgeError

ENV = settings.PROJECT_DIR / ".env"


def _try(login_id, password):
    try:
        BridgeClient(settings.BRIDGE_BASE_URL, login_id, password).login()
        return None
    except BridgeError as e:
        return str(e)


def _save(login_id, password):
    keep = []
    if ENV.exists():
        for line in ENV.read_text(encoding="utf-8").splitlines():
            if not line.strip().startswith(("ID=", "PASSWORD=")):
                keep.append(line)
    esc = lambda v: v.replace("\\", "\\\\").replace('"', '\\"')
    keep += ['ID="%s"' % esc(login_id), 'PASSWORD="%s"' % esc(password)]
    ENV.write_text("\n".join(keep) + "\n", encoding="utf-8")


def main():
    vals = dotenv_values(ENV) if ENV.exists() else {}
    login_id, password = (vals.get("ID") or "").strip(), vals.get("PASSWORD") or ""
    if login_id and password:
        err = _try(login_id, password)
        if err is None:
            return 0
        print("[Account] Failed to log in with saved credentials: %s" % err)
    else:
        print("[Account] Bridge account credentials not configured (.env).")
    for _ in range(3):
        login_id = input("  Bridge ID       : ").strip()
        password = getpass.getpass("  Bridge PASSWORD : ")
        if not login_id or not password:
            print("  Please enter both ID and PASSWORD.")
            continue
        err = _try(login_id, password)
        if err is None:
            _save(login_id, password)
            print("[Account] Login verified and saved to .env.")
            return 0
        print("  Login failed: %s" % err)
    print("[Account] Could not log in; server startup aborted.")
    return 1


if __name__ == "__main__":
    sys.exit(main())
