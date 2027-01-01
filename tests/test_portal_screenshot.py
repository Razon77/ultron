import sys
import types

from PIL import Image, ImageGrab

from ultron.server import assistant_tools
from ultron.server import portal_screenshot_linux


def test_portal_screenshot_gi_unavailable(monkeypatch):
    monkeypatch.setitem(sys.modules, "gi", None)
    monkeypatch.setattr(assistant_tools.sys, "platform", "linux")
    monkeypatch.setattr(ImageGrab, "grab", lambda **kwargs: (_ for _ in ()).throw(OSError()))
    assert "unavailable" in assistant_tools.read_screen("")


def install_portal(monkeypatch, response):
    class Variant:
        @staticmethod
        def new_string(value): return value
        @staticmethod
        def new_boolean(value): return value
        @staticmethod
        def new_variant(value): return value
        @staticmethod
        def new_dict_entry(key, value): return (key, value)
        @staticmethod
        def new_array(_type, values): return dict(values)
        @staticmethod
        def new_tuple(*values): return values

    class Loop:
        @staticmethod
        def new(context, running): return Loop()
        def run(self):
            if response is not None:
                bus.callback(None, None, bus.path, None, None,
                             types.SimpleNamespace(unpack=lambda: response))
        def quit(self): pass

    class Timer:
        def set_callback(self, callback): self.callback = callback
        def attach(self, context): pass
        def destroy(self): pass

    class Bus:
        def get_unique_name(self): return ":1.42"
        def signal_subscribe(self, _name, _interface, _signal, path, _arg, _flags, callback):
            self.path, self.callback = path, callback
            return 1
        def signal_unsubscribe(self, subscription): self.unsubscribed = subscription
        def call_sync(self, name, path, interface, method, parameters, *args):
            if method == "Close":
                self.closed = path
                return None
            assert parameters[1]["interactive"] is False
            return types.SimpleNamespace(unpack=lambda: (self.path,))

    bus = Bus()
    glib = types.SimpleNamespace(Variant=Variant, MainLoop=Loop,
                                 MainContext=types.SimpleNamespace(default=lambda: object()),
                                 timeout_source_new=lambda ms: Timer())
    gio = types.SimpleNamespace(bus_get_sync=lambda *args: bus,
                                BusType=types.SimpleNamespace(SESSION=0),
                                DBusCallFlags=types.SimpleNamespace(NONE=0),
                                DBusSignalFlags=types.SimpleNamespace(NONE=0))
    monkeypatch.setitem(sys.modules, "gi", types.ModuleType("gi"))
    monkeypatch.setitem(sys.modules, "gi.repository", types.SimpleNamespace(Gio=gio, GLib=glib))
    return bus


def test_portal_screenshot_success(monkeypatch, tmp_path):
    path = tmp_path / "screen %20 image.png"
    Image.new("RGB", (2, 2), "red").save(path)
    bus = install_portal(monkeypatch, (0, {"uri": path.as_uri()}))
    image = portal_screenshot_linux.capture()
    assert image.getpixel((0, 0)) == (255, 0, 0)
    assert not path.exists()
    assert bus.unsubscribed == 1


def test_portal_screenshot_timeout(monkeypatch):
    bus = install_portal(monkeypatch, None)
    assert portal_screenshot_linux.capture() is None
    assert bus.closed == bus.path
    assert bus.unsubscribed == 1
