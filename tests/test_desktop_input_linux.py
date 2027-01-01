import sys

import pytest

from ultron.server.desktop_input_linux import RemoteDesktopInput


pytestmark = pytest.mark.skipif(sys.platform != "linux", reason="Linux portal")


def test_unavailable_session_fails_safely(monkeypatch):
    # Force a missing bus without displaying a consent dialog on real desktops.
    monkeypatch.setitem(sys.modules, "gi", None)
    device = RemoteDesktopInput()
    assert device.connect() is False
    assert device.move_pointer(1, 2) is False
    assert device.scroll(1, 2) is False
    assert device.click_button(272) is False
    assert device.press_key(1) is False
    assert device.close() is None
    assert device.close() is None


@pytest.mark.parametrize(
    "method,code,event,state,device_type",
    [
        ("key_down", 30, "NotifyKeyboardKeycode", 1, 1),
        ("key_up", 30, "NotifyKeyboardKeycode", 0, 1),
        ("button_down", 272, "NotifyPointerButton", 1, 2),
        ("button_up", 272, "NotifyPointerButton", 0, 2),
    ],
)
def test_held_input_notifications(monkeypatch, method, code, event, state, device_type):
    from unittest.mock import Mock

    device = RemoteDesktopInput()
    notify = Mock(return_value=True)
    monkeypatch.setattr(device, "_notify", notify)
    assert getattr(device, method)(code) is True
    notify.assert_called_once_with(event, "(oa{sv}iu)", (code, state), device_type)


def test_move_to_parks_then_moves(monkeypatch):
    from unittest.mock import Mock, call

    device = RemoteDesktopInput()
    move = Mock(return_value=True)
    monkeypatch.setattr(device, "move_pointer", move)
    assert device.move_to(123, 456) is True
    assert move.call_args_list == [call(-100000, -100000), call(123, 456)]


@pytest.mark.parametrize("results,expected_calls", [([False], 1), ([True, False], 2)])
def test_move_to_fails_when_a_move_fails(monkeypatch, results, expected_calls):
    from unittest.mock import Mock

    device = RemoteDesktopInput()
    move = Mock(side_effect=results)
    monkeypatch.setattr(device, "move_pointer", move)
    assert device.move_to(123, 456) is False
    assert move.call_count == expected_calls


@pytest.mark.parametrize("method,first,second", [
    ("press_key", "key_down", "key_up"),
    ("click_button", "button_down", "button_up"),
])
def test_press_and_click_short_circuit_on_failed_down(monkeypatch, method, first, second):
    from unittest.mock import Mock

    device = RemoteDesktopInput()
    down, up = Mock(return_value=False), Mock(return_value=True)
    monkeypatch.setattr(device, first, down)
    monkeypatch.setattr(device, second, up)
    assert getattr(device, method)(30) is False
    down.assert_called_once_with(30)
    up.assert_not_called()
