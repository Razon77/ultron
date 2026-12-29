"""Settings -> Name: what Ultron is called, shared by every place it talks.

The HUD saves the name here (``persona.json`` in the config folder) so the server's
brain (HUD, Telegram) and the desktop voice, a separate process, use the same one.
With no file, or anything invalid in it, the name is Ultron and nothing changes.
"""

from __future__ import annotations

import json
import re
import unicodedata
from pathlib import Path
from typing import Any

from ultron.core.paths import get_config_dir

DEFAULT_NAME = "Ultron"
NAME_MAX = 24
# Letters a name needs before it can wake Ultron: a one- or two-letter name
# ("Al", "J") turns up in everyday speech and would wake it constantly.
WAKE_MIN = 3
_PUNCT = " .'-"
# The model naming itself; renamed() swaps the chosen name into these lines only.
_SELF = re.compile(r"\b(I am|I'm|my name is|call me|this is) Ultron\b")


def persona_file() -> Path:
    return get_config_dir() / "persona.json"


def valid_name(name: Any) -> str | None:
    """The name with spaces tidied, or None when it isn't one: letters, digits, spaces
    and . ' - only, starting with a letter or digit, at most NAME_MAX characters."""
    if not isinstance(name, str):
        return None
    name = re.sub(r"\s+", " ", unicodedata.normalize("NFC", name)).strip()
    if not name or len(name) > NAME_MAX:
        return None
    if unicodedata.category(name[0])[0] not in "LN":
        return None
    for ch in name[1:]:
        if ch not in _PUNCT and unicodedata.category(ch)[0] not in "LMN":
            return None
    return name


def clean_name(name: Any) -> str:
    return valid_name(name) or DEFAULT_NAME


def _data() -> dict[str, Any]:
    try:
        data = json.loads(persona_file().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def assistant_name() -> str:
    return clean_name(_data().get("name"))


def save_name(name: str) -> str:
    """Store a name already checked by valid_name; other keys in the file are kept."""
    data = _data()
    data["name"] = name
    path = persona_file()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data), encoding="utf-8")
    return assistant_name()


def renamed(text: str, name: str) -> str:
    """The model's own "I am Ultron" lines, with the chosen name. Only lines where it
    names itself: "Open Ultron" or a question about the app keep the word."""
    if name == DEFAULT_NAME:
        return text
    return _SELF.sub(lambda m: f"{m.group(1)} {name}", text)


def wake_words(name: str) -> str:
    """A regex fragment for the chosen name as speech-to-text writes it: any case,
    with spaces, dots or dashes between its parts ("J.A.R.V.I.S." also matches
    "Jarvis"). Empty when the name is Ultron or too short to wake on."""
    word = "".join(
        ch if unicodedata.category(ch)[0] in "LMN" else " " for ch in name.lower()
    )
    parts = word.split()
    if len("".join(parts)) < WAKE_MIN or " ".join(parts) == "ultron":
        return ""
    return r"[\s.'-]*".join(re.escape(p) for p in parts)
