"""Where things live. Reads the same .env file as services/, so both sides agree on LAKE_DIR."""

import os
from pathlib import Path

from dotenv import load_dotenv

REPO_ROOT = Path(__file__).resolve().parents[3]

# Values already set in the shell win over the file, as in services/.
load_dotenv(REPO_ROOT / '.env', override=False)


def lake_dir() -> Path:
    """Absolute path of the data lake folder."""
    path = Path(os.environ.get('LAKE_DIR') or 'data/lake')

    return path if path.is_absolute() else REPO_ROOT / path
