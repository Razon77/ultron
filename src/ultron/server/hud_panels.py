"""Data for the HUD's opt-in sidebar panels. Read-only and local: nothing here reads
files or folders, runs programs or calls a service off this PC.

Each panel returns a plain dict and never raises: a panel that can't get its data
says why in an "error" field instead of breaking the HUD.
"""

from __future__ import annotations

from typing import Any, Callable


def reminders() -> dict[str, Any]:
    """The reminders still to come, as "what are my reminders" lists them."""
    try:
        from ultron.server import assistant_tools

        return assistant_tools.run("list_reminders", {}, "")
    except Exception:  # no reminders table yet
        return {"reminders": [], "error": "Reminders aren't available right now."}


PANELS: dict[str, Callable[[], dict[str, Any]]] = {"reminders": reminders}


def panel(name: str) -> dict[str, Any] | None:
    """The panel's data, or None when there is no panel by that name."""
    fn = PANELS.get(name)
    if fn is None:
        return None
    try:
        return fn()
    except Exception:  # a panel never breaks the HUD
        return {"error": "This panel couldn't load."}
