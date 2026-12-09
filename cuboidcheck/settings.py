"""Project paths and runtime configuration.

All paths are resolved relative to this repository root so the server works
regardless of the working directory from which it is launched.
"""

import os
from pathlib import Path

from dotenv import load_dotenv

PROJECT_DIR = Path(__file__).resolve().parent.parent

CONFIG_DIR = PROJECT_DIR / "config"
RESOURCE_DIR = PROJECT_DIR / "resources"
WEB_DIR = PROJECT_DIR / "web"

# Dimension range table per sub_class. Externalized so values can be tuned easily.
DIMENSION_RANGES_PATH = CONFIG_DIR / "dimension_ranges.yaml"

# Optional resources; if absent, the corresponding check is skipped.
EGO_MASK_DIR = RESOURCE_DIR / "error_mask"
CUBOID_CONFIG_PATH = RESOURCE_DIR / "config.json"

# Ego vehicle mask used by the Occlusion check (areas covered by the ego car body
# are excluded from occlusion ratios). Falls back to error_mask/ if absent.
OCC_MASK_DIR = RESOURCE_DIR / "occlusion_mask"

# Directory for uploaded CSV/XLSX package mapping files & DataStorage history.
DATA_STORAGE_DIR = Path(os.getenv("DATA_STORAGE_DIR") or (PROJECT_DIR / "DataStorage"))

load_dotenv(PROJECT_DIR / ".env")

BRIDGE_BASE_URL = os.getenv("BRIDGE_BASE_URL", "https://bridge.treed.ai/api/v1").rstrip("/")
BRIDGE_ID = os.getenv("ID", "")
BRIDGE_PASSWORD = os.getenv("PASSWORD", "")

# Concurrency limit for reading annotation JSON files in a sequence.
FETCH_WORKERS = int(os.getenv("FETCH_WORKERS", "8"))

# Shared download bandwidth cap (MB/s across all threads; 0 = unlimited) so
# validation does not saturate the network while using other tools.
MAX_DOWNLOAD_MBPS = float(os.getenv("MAX_DOWNLOAD_MBPS", "5"))

SERVER_HOST = os.getenv("SERVER_HOST", "127.0.0.1")
SERVER_PORT = int(os.getenv("SERVER_PORT", "5050"))
