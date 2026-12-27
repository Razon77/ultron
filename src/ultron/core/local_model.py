"""The offline model chosen in Settings, remembered in the home directory.

The launch default (``OMNIROUTE_LOCAL_FALLBACK`` / ``LOCAL_MODEL``) is what an
untouched install gets. Once someone picks a model from the list of installed
ones, that choice is more specific than the installer default, so it wins
everywhere the local model is named or called: chat, Pilot and ``ultron doctor``.
Keeping the file handling here, rather than in the server, is what lets the CLI
read and repair the same choice the HUD writes.
"""

from __future__ import annotations

import json
from pathlib import Path

FILE_NAME = "local_model.json"


def local_model_file() -> Path:
    """Where the choice lives: ``<ultron home>/local_model.json``."""
    from ultron.core.paths import get_config_dir

    return get_config_dir() / FILE_NAME


def chosen_local_model() -> str | None:
    """The model chosen in Settings, or None when nothing usable was saved.

    A corrupt or half-written file must never break chat, so anything that is
    not a JSON object with a non-empty string ``model`` reads as "not chosen".
    """
    try:
        data = json.loads(local_model_file().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    name = data.get("model") if isinstance(data, dict) else None
    return name.strip() if isinstance(name, str) and name.strip() else None


def local_model(default: str) -> str:
    """The chosen model, else *default* (the launch/install value)."""
    return chosen_local_model() or default


def save_local_model(name: str) -> Path:
    """Remember *name* as the offline model and return the file written."""
    path = local_model_file()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"model": name}), encoding="utf-8")
    return path


def clear_local_model() -> None:
    """Forget the choice, so the launch default applies again."""
    local_model_file().unlink(missing_ok=True)
