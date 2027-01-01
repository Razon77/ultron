"""start()/stop() must not raise, whatever registration returns on this session."""

import sys

import pytest

pytestmark = pytest.mark.skipif(sys.platform != "linux", reason="Linux only")

from ultron.server import pilot_stop_linux as psl


def test_start_stop_do_not_raise():
    monitor = psl.StopMonitor()
    monitor.stop()  # idempotent even before start()
    registered = monitor.start(lambda _reason: None)
    assert isinstance(registered, bool)
    monitor.stop()
    monitor.stop()  # idempotent after stop() too


def test_capabilities_reports_unverified_limits():
    caps = psl.capabilities()
    assert isinstance(caps["double_escape"], bool)
    assert caps["mouse_movement_stop"] is False
    assert isinstance(caps["global_shortcuts_portal"], bool)


def test_portal_unavailable_does_not_raise(monkeypatch):
    # Force the same failure path as a missing GI binding or session bus.
    monkeypatch.setitem(sys.modules, "gi", None)
    monitor = psl.StopMonitor()
    assert monitor.start_via_portal(lambda _reason: None) is False
    monitor.stop()


@pytest.mark.parametrize("session,portal", [("wayland", True), ("x11", False)])
def test_start_picks_the_channel_for_the_session(monkeypatch, session, portal):
    monkeypatch.setenv("XDG_SESSION_TYPE", session)
    monitor = psl.StopMonitor()
    monkeypatch.setattr(monitor, "start_via_portal", lambda _cb: "portal")
    monkeypatch.setattr(monitor, "start_atspi", lambda _cb: "atspi")
    assert monitor.start(lambda _r: None) == ("portal" if portal else "atspi")
