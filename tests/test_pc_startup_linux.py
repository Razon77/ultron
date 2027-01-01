"""Linux startup applications are controlled through XDG autostart files."""

import sys

import pytest

from ultron.server import pc_control

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="Linux autostart paths need POSIX")


def test_user_startup_can_be_disabled_and_enabled(monkeypatch, tmp_path):
    monkeypatch.setattr(pc_control, "_LINUX", True)
    monkeypatch.setattr(pc_control, "_startup_dirs", lambda: [("user", tmp_path)])
    path = tmp_path / "app.desktop"
    path.write_text("[Desktop Entry]\nName=Example\nExec=example\n[Other]\nKey=value\n")

    assert pc_control._startup_entries() == [{"name": "Example", "enabled": True, "scope": "user"}]
    pc_control.execute("set_startup", {"name": "Example", "enabled": False})
    assert pc_control._startup_entries()[0]["enabled"] is False
    assert "Exec=example\n" in path.read_text()
    assert "[Other]\nKey=value\n" in path.read_text()
    pc_control.execute("set_startup", {"name": "Example", "enabled": True})
    assert pc_control._startup_entries()[0]["enabled"] is True


def test_hidden_and_system_entries(monkeypatch, tmp_path):
    monkeypatch.setattr(pc_control, "_LINUX", True)
    user, system = tmp_path / "user", tmp_path / "system"
    user.mkdir()
    system.mkdir()
    monkeypatch.setattr(pc_control, "_startup_dirs", lambda: [("user", user), ("system", system)])
    path = user / "hidden.desktop"
    path.write_text("[Desktop Entry]\nName=Hidden app\nHidden=true\n")
    system_path = system / "system.desktop"
    original = "[Desktop Entry]\nName=System app\nX-GNOME-Autostart-enabled=false\n"
    system_path.write_text(original)

    assert [entry["enabled"] for entry in pc_control._startup_entries()] == [False, False]
    pc_control.execute("set_startup", {"name": "Hidden app", "enabled": True})
    assert pc_control._startup_entries()[0]["enabled"] is True
    assert "administrator" in pc_control.run("set_startup_app", {"name": "System app", "enabled": True}, "")
    assert "administrator" in pc_control.execute("set_startup", {"name": "System app", "enabled": True})
    assert system_path.read_text() == original
