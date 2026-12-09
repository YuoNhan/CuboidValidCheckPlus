#!/usr/bin/env bash
# Cuboid check server - always runs with the project .venv
set -euo pipefail
cd "$(dirname "$0")"
PY=.venv/bin/python
if [ ! -x "$PY" ] || ! "$PY" -c "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)" 2>/dev/null; then
  rm -rf .venv
  python3 -m venv .venv
fi
if ! "$PY" -c "import flask, requests, yaml, dotenv, numpy, scipy, cv2" 2>/dev/null; then
  "$PY" -m pip install -r requirements.txt
fi
exec "$PY" -m cuboidcheck.server
