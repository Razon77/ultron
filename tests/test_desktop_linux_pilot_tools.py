"""Linux dispatch and fail-closed checks using disposable AT-SPI stand-ins."""
import sys
import types

import pytest

from ultron.server import desktop_control as d

pytestmark = pytest.mark.skipif(sys.platform != "linux", reason="Linux only")


class Node:
    def __init__(self, name, role, focused=False, visible=True):
        self.name, self.role, self.focused, self.visible = name, role, focused, visible
        self.actions = 0
        self.text = None

    def get_name(self):
        return self.name

    def get_state_set(self):
        return self

    def contains(self, state):
        # state 1 is FOCUSED (see Atspi stand-in below); SHOWING/VISIBLE/SENSITIVE
        # all read as "visible" here -- a real control can differ on VISIBLE vs.
        # SENSITIVE, but nothing in this test file needs that distinction.
        return self.focused if state == 1 else self.visible

    def get_n_actions(self):
        return 1

    def do_action(self, n):
        self.actions += 1
        return True

    def set_text_contents(self, text):
        self.text = text
        return True


@pytest.fixture
def desktop(monkeypatch):
    win = Node("Disposable", "frame")
    # x=1,y=1 not 0,0: (0, 0) reads as GTK3-on-Wayland's "can't tell" and is refused.
    win.get_extents = lambda coord: types.SimpleNamespace(x=1, y=1, width=2000, height=2000)
    safe = Node("Continue", "button")
    risky = Node("Delete", "button")
    field = Node("Message", "text")
    controls = [safe, risky, field]
    def listed(_win):
        return [types.SimpleNamespace(name=n.name, role=n.role, obj=n) for n in controls]
    backend = types.SimpleNamespace(
        active_window=lambda: win, list_controls=listed, verified_controls=listed,
        clickable_controls=lambda w: [c for c in listed(w) if c.role == "button"],
        _EDITABLE_ROLES={"text", "entry", "password text", "terminal"},
        Atspi=types.SimpleNamespace(StateType=types.SimpleNamespace(
            FOCUSED=1, SHOWING=2, VISIBLE=3, SENSITIVE=4, ACTIVE=5,
        )),
    )
    import ultron.server
    monkeypatch.setattr(ultron.server, "desktop_backend_linux", backend, raising=False)
    monkeypatch.setitem(sys.modules, "ultron.server.desktop_backend_linux", backend)
    d._LINUX_PENDING.clear()
    return win, safe, risky, field, controls, backend


def test_elements_and_click_confirmation(desktop):
    win, safe, risky, field, controls, backend = desktop
    page = d.run("desktop_elements", {}, "")["page"]
    assert page["elements"] == ["#1 Button Continue", "#2 Button Delete", "#3 Text Message"]
    assert "Clicked" in d.run("desktop_click", {"id": 1}, "")
    assert safe.actions == 1
    pending = d.run("desktop_click", {"id": 2}, "")
    assert pending["action"] == "click" and risky.actions == 0
    assert "Clicked" in d.execute(pending["action"], pending["args"])
    assert risky.actions == 1


def test_confirmation_rejects_replaced_control(desktop):
    win, safe, risky, field, controls, backend = desktop
    pending = d.run("desktop_click", {"name": "Delete"}, "")
    controls[1] = Node("Delete", "button")
    assert "changed" in d.execute("click", pending["args"])
    assert risky.actions == controls[1].actions == 0


def test_type_replaces_and_rejects_password_and_multiline(desktop):
    win, safe, risky, field, controls, backend = desktop
    assert "replaced" in d.run("desktop_type", {"field": "Message", "text": "hello"}, "")
    assert field.text == "hello"
    assert "Multiline" in d.run("desktop_type", {"field": "Message", "text": "a\nb"}, "")
    field.role = "password text"
    assert "password" in d.run("desktop_type", {"field": "Message", "text": "secret"}, "").lower()
    assert field.text == "hello"


def test_type_skips_label_sharing_the_field_name(desktop):
    # Live bug, fixed: a field's accessible name commonly duplicates its own
    # label's text (zenity's entry and its label were both "Scrivi qui:"), which
    # made the by-name match ambiguous (label + field) and typing always fail.
    win, safe, risky, field, controls, backend = desktop
    controls.append(Node("Message", "label"))
    assert "replaced" in d.run("desktop_type", {"field": "Message", "text": "hi"}, "")
    assert field.text == "hi"


def test_type_rejects_password_by_name_when_role_is_plain_text(desktop):
    # Live bug, fixed: zenity's --add-password field reports role "text" like any
    # other entry (GTK doesn't expose a masking flag over AT-SPI here), so role
    # alone misses it; only its name ("Password") gives it away.
    win, safe, risky, field, controls, backend = desktop
    controls.append(Node("Password", "text"))
    result = d.run("desktop_type", {"field": "Message", "text": "hi"}, "")
    assert "password" in result.lower()
    assert field.text is None


@pytest.fixture
def input_client(monkeypatch):
    calls = []
    class Input:
        def __getattr__(self, name):
            def call(*args):
                calls.append((name, *args))
                return True
            return call
    monkeypatch.setattr(d, "_LINUX_INPUT", Input())
    return calls


def test_keys_and_unknown(desktop, input_client):
    _, _, _, field, *_ = desktop
    field.focused = True  # a known, named, non-terminal focus: no confirmation needed
    assert "Pressed" in d.run("desktop_keys", {"keys": "a"}, "")
    assert input_client == [("press_key", 30)]
    input_client.clear()
    assert "Pressed" in d.run("desktop_keys", {"keys": "control+c"}, "")
    assert input_client == [("key_down", 29), ("press_key", 46), ("key_up", 29)]
    assert "don't know" in d.run("desktop_keys", {"keys": "nonsense"}, "")


def test_scroll_and_point(desktop, input_client, monkeypatch):
    assert "Scrolled" in d.run("desktop_scroll", {"direction": "up", "steps": 2}, "")
    assert input_client == [("scroll", 0, -20.0)]
    input_client.clear()
    monkeypatch.setattr(d, "_linux_spot", lambda *a: (12, 34, "Continue"))
    assert "Clicked" in d.run("desktop_point", {"target": "Continue"}, "")
    assert input_client == [("move_to", 12, 34), ("click_button", 272)]



@pytest.mark.parametrize("tool", ["desktop_point", "desktop_click"])
@pytest.mark.parametrize("double,right", [(False, True), (True, False), (True, True)])
@pytest.mark.parametrize("risky", [False, True])
def test_mouse_click_options(desktop, input_client, monkeypatch, tool, double, right, risky):
    win, safe, dangerous, _, controls, backend = desktop
    name = "Delete" if risky else "Continue"
    node = dangerous if risky else safe
    backend.Atspi.CoordType = types.SimpleNamespace(SCREEN=0)
    node.get_extents = lambda coord: types.SimpleNamespace(x=10, y=30, width=4, height=8)
    monkeypatch.setattr(d, "_linux_spot", lambda *a: (12, 34, name))
    sleeps = []
    monkeypatch.setattr(d.time, "sleep", lambda seconds: sleeps.append(seconds))
    args = {"target" if tool == "desktop_point" else "name": name, "double": double, "right": right}
    result = d.run(tool, args, "")
    if risky:
        assert result["action"] == ("point" if tool == "desktop_point" else "click")
        assert not input_client
        result = d.execute(result["action"], result["args"])
    assert "Clicked" in result
    button = 273 if right else 272
    assert input_client == [("move_to", 12, 34)] + [("click_button", button)] * (2 if double else 1)
    assert sleeps == ([0.08] if double else [])


def test_modified_click_confirmation_rejects_replaced_control(desktop, input_client):
    _, _, risky, _, controls, _ = desktop
    pending = d.run("desktop_click", {"name": "Delete", "double": True, "right": True}, "")
    controls[1] = Node("Delete", "button")
    assert "changed" in d.execute("click", pending["args"])
    assert not input_client and risky.actions == 0


def test_click_refuses_control_outside_window_bounds(desktop, input_client):
    win, safe, _, _, _, backend = desktop
    backend.Atspi.CoordType = types.SimpleNamespace(SCREEN=0)
    win.get_extents = lambda coord: types.SimpleNamespace(x=1, y=1, width=50, height=50)
    safe.get_extents = lambda coord: types.SimpleNamespace(x=9000, y=9000, width=4, height=8)
    result = d.run("desktop_click", {"name": "Continue", "right": True}, "")
    assert "match its window" in result
    assert not input_client


def test_keys_confirm_then_terminal_gains_focus_refuses(desktop, input_client):
    _, safe, risky, field, *_ = desktop
    field.focused = True  # named, non-terminal: confirmed on risk alone
    pending = d.run("desktop_keys", {"keys": "alt+f4"}, "")
    assert pending["action"] == "keys" and not input_client
    field.focused = False
    field.role = "terminal"
    risky.focused = True
    risky.role = "terminal"
    assert d.execute("keys", pending["args"]) == d._CHANGED
    assert not input_client


def test_modified_point_confirmation_rechecks_target(desktop, input_client, monkeypatch):
    monkeypatch.setattr(d, "_linux_spot", lambda *a: (12, 34, "Delete"))
    pending = d.run("desktop_point", {"target": "Delete", "double": True, "right": True}, "")
    monkeypatch.setattr(d, "_linux_spot", lambda *a: (12, 34, "Continue"))
    assert d.execute("point", pending["args"]) == d._CHANGED
    assert not input_client

def test_risky_key_confirmation(desktop, input_client):
    pending = d.run("desktop_keys", {"keys": "alt+f4"}, "")
    assert pending["action"] == "keys" and not input_client
    assert "Pressed" in d.execute("keys", pending["args"])
    assert input_client == [("key_down", 56), ("press_key", 62), ("key_up", 56)]


def test_picture_crop_and_degenerate(desktop, monkeypatch):
    from PIL import Image
    win, *_, backend = desktop
    backend.Atspi.CoordType = types.SimpleNamespace(SCREEN=0)
    win.get_extents = lambda coord: types.SimpleNamespace(x=2, y=3, width=5, height=6)
    screenshot = types.SimpleNamespace(capture=lambda: Image.new("RGB", (20, 20)))
    monkeypatch.setitem(sys.modules, "ultron.server.portal_screenshot_linux", screenshot)
    image, box = d._linux_picture(win)
    assert image.size == (5, 6) and box == (2, 3, 7, 9)
    win.get_extents = lambda coord: types.SimpleNamespace(x=2, y=3, width=0, height=6)
    assert d._linux_picture(win) is None
    # (0, 0) is GTK3-on-Wayland's "can't tell" answer (confirmed live: zenity reports
    # this for every control, not just the window, while it's genuinely elsewhere on
    # screen) -- indistinguishable from a real window at the origin, so refused.
    win.get_extents = lambda coord: types.SimpleNamespace(x=0, y=0, width=5, height=6)
    assert d._linux_picture(win) is None


def test_risky_point_rechecks_before_click(desktop, input_client, monkeypatch):
    monkeypatch.setattr(d, "_linux_spot", lambda *a: (12, 34, "Delete"))
    pending = d.run("desktop_point", {"target": "Delete"}, "")
    assert pending["action"] == "point" and not input_client
    assert "Clicked" in d.execute("point", pending["args"])
    assert input_client == [("move_to", 12, 34), ("click_button", 272)]


def test_keys_refuse_when_window_not_active(desktop, input_client, monkeypatch):
    win, _, _, field, *_, backend = desktop
    field.focused = True
    # _linux_active() trusts active_window()'s own resolved identity, not win's
    # self-reported ACTIVE state (see _linux_active's docstring) -- so the fixture's
    # active_window() is what must stop agreeing this is the active window. The
    # first call (resolving win itself in _linux_run) must still succeed; only the
    # later one, inside _linux_operate's own check, should find it gone.
    responses = iter([win, None, None])
    monkeypatch.setattr(backend, "active_window", lambda: next(responses))
    assert "active window" in d.run("desktop_keys", {"keys": "a"}, "")
    assert not input_client


def test_point_refuse_when_window_not_active(desktop, input_client, monkeypatch):
    win, *_, backend = desktop
    monkeypatch.setattr(d, "_linux_spot", lambda *a: (12, 34, "Continue"))
    responses = iter([win, None, None])
    monkeypatch.setattr(backend, "active_window", lambda: next(responses))
    assert "active window" in d.run("desktop_point", {"target": "Continue"}, "")
    assert not input_client


def test_keys_refuse_terminal_focus_outright(desktop, input_client):
    _, _, _, field, *_ = desktop
    field.role, field.focused = "terminal", True
    assert "terminal" in d.run("desktop_keys", {"keys": "a"}, "")
    assert not input_client


def test_keys_confirm_when_multiple_controls_focused(desktop, input_client):
    _, safe, _, field, *_ = desktop
    safe.focused = field.focused = True  # two at once: which one is real focus?
    pending = d.run("desktop_keys", {"keys": "a"}, "")
    assert isinstance(pending, dict) and pending.get("action") == "keys"
    assert not input_client


def test_keys_confirm_when_focused_control_unnamed(desktop, input_client):
    # A button, not an editable role: an unnamed editable field is already refused
    # as a possible password field (_is_secret) regardless of focus, so an unnamed
    # *button* isolates this check -- can't tell what it is, so it can't be ruled
    # safe either.
    _, safe, *_ = desktop
    safe.name, safe.focused = "", True
    pending = d.run("desktop_keys", {"keys": "a"}, "")
    assert isinstance(pending, dict) and pending.get("action") == "keys"
    assert not input_client


def test_keys_fail_closed_on_incomplete_tree(desktop, input_client, monkeypatch):
    backend = desktop[-1]

    def boom(_win):
        raise ValueError("incomplete accessibility tree")

    monkeypatch.setattr(backend, "verified_controls", boom)
    assert "Cannot safely" in d.run("desktop_keys", {"keys": "a"}, "")
    assert not input_client


def test_point_confirms_when_second_read_differs_from_first(desktop, input_client, monkeypatch):
    # The first read (in _linux_run, not risky) and the one _linux_operate takes
    # right before clicking are two independent OCR passes -- a changed answer on
    # the second must refuse, not click on content only the first pass ever saw.
    reads = iter([(12, 34, "Continue"), (12, 34, "Delete")])
    monkeypatch.setattr(d, "_linux_spot", lambda *a: next(reads))
    assert d.run("desktop_point", {"target": "Continue"}, "") == d._CHANGED
    assert not input_client


def test_keys_refuse_smuggled_combo(desktop, input_client):
    # "alt+f4+w" would hold alt+f4 down (both are "all but the last key") while
    # its own canonical string isn't the recognized risky "alt+f4" -- smuggled
    # past confirmation if allowed through.
    assert "one key at a time" in d.run("desktop_keys", {"keys": "alt+f4+w"}, "")
    assert not input_client
    assert "one key at a time" in d.run("desktop_keys", {"keys": "a+a"}, "")


def test_keys_confirm_when_focus_unknown(desktop, input_client):
    # No control in this fixture reports FOCUSED, so it can't be ruled out that
    # Enter would submit something -- must confirm, not assume it's safe.
    pending = d.run("desktop_keys", {"keys": "enter"}, "")
    assert isinstance(pending, dict) and pending.get("action") == "keys"
    assert not input_client


def test_keys_refuse_with_password_field_present(desktop, input_client):
    _, _, _, _, controls, _ = desktop
    controls.append(Node("Password", "password text"))
    assert "password field" in d.run("desktop_keys", {"keys": "a"}, "").lower()
    assert not input_client


def test_keys_stop_if_halted_before_sending(desktop, input_client, monkeypatch):
    _, _, _, field, *_ = desktop
    field.focused = True
    monkeypatch.setattr(d, "HALT", lambda: True)
    assert d.run("desktop_keys", {"keys": "a"}, "") == "Stopped."
    assert not input_client


def test_click_stops_if_halted_before_do_action(desktop, input_client, monkeypatch):
    _, safe, *_ = desktop
    monkeypatch.setattr(d, "HALT", lambda: True)
    assert d.run("desktop_click", {"name": "Continue"}, "") == "Stopped."
    assert safe.actions == 0
