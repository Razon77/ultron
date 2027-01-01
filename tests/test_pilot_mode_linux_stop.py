"""The preparatory Linux stop switch works without a live desktop session."""

import sys
import types
from unittest.mock import Mock

import pytest

from ultron.server import pilot_mode, pilot_stop_linux


@pytest.fixture
def stop_and_cursor(monkeypatch):
    monitor = Mock()
    monkeypatch.setattr(pilot_stop_linux, "StopMonitor", Mock(return_value=monitor))
    cursor = Mock()
    backend = types.ModuleType("ultron.server.desktop_backend_linux")
    backend.cursor_position = cursor
    monkeypatch.setitem(sys.modules, backend.__name__, backend)
    return pilot_mode._LinuxStop(), monitor, cursor


def test_monitor_callback_trips_stop(stop_and_cursor):
    stop, monitor, _ = stop_and_cursor
    assert stop.why == ""
    monitor.start.assert_called_once()
    monitor.start.call_args.args[0]("double-escape")
    assert stop.why == "You pressed the stop keys, so I stopped."
    assert stop.moved() is True


def test_mouse_movement_trips_only_above_threshold(stop_and_cursor):
    stop, _, cursor = stop_and_cursor
    cursor.side_effect = [(0, 0), (pilot_mode.MOVED_PX, 0), (20, 21)]
    stop.mark()
    assert stop.moved() is False
    assert stop.moved() is True
    assert stop.why == "You moved the mouse, so I stopped."


@pytest.mark.parametrize("positions", [[None], [(1, 2), None]])
def test_unreadable_cursor_is_a_failed_safety_channel(stop_and_cursor, positions):
    # A failed read (no baseline at mark(), or losing the cursor later) must
    # stop Pilot, not be read as "nothing moved" -- pilot_available() already
    # confirmed this worked before the run started, so losing it mid-run is
    # itself a reason to stop.
    stop, _, cursor = stop_and_cursor
    cursor.side_effect = positions
    stop.mark()
    assert stop.moved() is True
    assert stop.why == "I can't verify the mouse hasn't moved, so I stopped."
    assert cursor.call_count == len(positions)


def test_close_stops_monitor(stop_and_cursor):
    stop, monitor, _ = stop_and_cursor
    stop.close()
    monitor.stop.assert_called_once_with()


def test_failed_registration_raises(monkeypatch):
    # start() returning False means AT-SPI refused the listener -- Pilot must
    # not run believing it has an emergency stop it never actually got.
    monitor = Mock()
    monitor.start.return_value = False
    monkeypatch.setattr(pilot_stop_linux, "StopMonitor", Mock(return_value=monitor))
    with pytest.raises(RuntimeError):
        pilot_mode._LinuxStop()
