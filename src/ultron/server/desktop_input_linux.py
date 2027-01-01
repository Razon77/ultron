"""Best-effort synthetic input through the Linux RemoteDesktop portal.

connect() blocks while the desktop presents its consent picker (up to 120
seconds). The user must approve keyboard and pointer access; no permission is
persisted, so a new session may require consent again. A successful D-Bus call
means the portal accepted the event, not that an application handled it.

Pointer motion and smooth scrolling use relative deltas. Buttons and keys use
Linux evdev codes (for example BTN_LEFT=272 and KEY_ESC=1). Click and key
press methods send both a press and a release. Held input and absolute pointer
positioning via corner parking are also available. This interface is not intended
for concurrent use.
"""

import secrets


_BUS_NAME = "org.freedesktop.portal.Desktop"
_PATH = "/org/freedesktop/portal/desktop"
_REMOTE = "org.freedesktop.portal.RemoteDesktop"
_REQUEST = "org.freedesktop.portal.Request"
_SESSION = "org.freedesktop.portal.Session"
_KEYBOARD = 1
_POINTER = 2


class RemoteDesktopInput:
    """A single non-persistent portal session; all public methods fail safely."""

    def __init__(self):
        self._bus = None
        self._gio = None
        self._glib = None
        self._session = None
        self._ready = False

    def _call(self, path, interface, method, parameters, timeout=5000):
        return self._bus.call_sync(
            _BUS_NAME, path, interface, method, parameters, None,
            self._gio.DBusCallFlags.NONE, timeout, None,
        )

    def _request(self, method, make_parameters, timeout_ms=10000):
        """Subscribe before calling to avoid losing an immediate Response."""
        glib, gio = self._glib, self._gio
        token = "openultron_" + secrets.token_hex(16)
        sender = self._bus.get_unique_name()[1:].replace('.', '_')
        expected = f"{_PATH}/request/{sender}/{token}"
        # GLib.MainContext.new() segfaults on this binding (PyGObject 3.56.2 /
        # Python 3.14, confirmed live in pilot_stop_linux.py's equivalent
        # code). The default context is safe to run from any thread (GLib's
        # own locking hands it to whichever thread is iterating), so no
        # isolation is lost by sharing it instead of a private one.
        context = glib.MainContext.default()
        loop = glib.MainLoop.new(context, False)
        response = []
        returned_path = None
        subscription = None
        timer = None
        try:
            def on_response(_bus, _sender, path, _interface, _signal, params):
                if path == expected or path == returned_path:
                    response.append(params.unpack())
                    loop.quit()

            # Listen on all request paths so older portals returning a different
            # handle also work, including a response queued before the reply.
            subscription = self._bus.signal_subscribe(
                _BUS_NAME, _REQUEST, "Response", None, None,
                gio.DBusSignalFlags.NONE, on_response,
            )
            returned_path = self._call(
                _PATH, _REMOTE, method, make_parameters(token)
            ).unpack()[0]
            timer = glib.timeout_source_new(timeout_ms)
            timer.set_callback(lambda *_args: (loop.quit(), False)[1])
            timer.attach(context)
            loop.run()
            if not response:
                try:
                    self._call(returned_path, _REQUEST, "Close", None, 1000)
                except Exception:
                    pass
                return None
            code, results = response[0]
            return results if code == 0 else None
        finally:
            if timer is not None:
                timer.destroy()
            if subscription is not None:
                self._bus.signal_unsubscribe(subscription)

    def connect(self):
        """Request a session, including interactive desktop consent."""
        if self._ready:
            return True
        try:
            import gi
            from gi.repository import Gio, GLib

            self._gio, self._glib = Gio, GLib
            self._bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
            # Probe the portal before creating a session or showing a dialog.
            self._call(_PATH, "org.freedesktop.DBus.Properties", "Get",
                       GLib.Variant("(ss)", (_REMOTE, "AvailableDeviceTypes")))
            V = GLib.Variant

            def options(values):
                return V.new_array(GLib.VariantType.new("{sv}"), [
                    V.new_dict_entry(V.new_string(key), V.new_variant(value))
                    for key, value in values.items()
                ])

            session_token = "openultron_" + secrets.token_hex(16)
            result = self._request("CreateSession", lambda token: V.new_tuple(options({
                "handle_token": V.new_string(token),
                "session_handle_token": V.new_string(session_token)})))
            if result is None:
                self.close()
                return False
            self._session = result["session_handle"]
            result = self._request("SelectDevices", lambda token: V.new_tuple(
                V.new_object_path(self._session), options({
                    "handle_token": V.new_string(token),
                    "types": V.new_uint32(_KEYBOARD | _POINTER)})))
            if result is None:
                self.close()
                return False
            result = self._request("Start", lambda token: V.new_tuple(
                V.new_object_path(self._session), V.new_string(""),
                options({"handle_token": V.new_string(token)})),
                timeout_ms=120000)
            if result is None or result.get("devices", 0) & 3 != 3:
                self.close()
                return False
            self._ready = True
            return True
        except Exception:
            self.close()
            return False

    def _notify(self, method, signature, values, device):
        if not self._ready:
            return False
        try:
            V = self._glib.Variant
            constructors = {"d": V.new_double, "i": V.new_int32, "u": V.new_uint32}
            self._call(_PATH, _REMOTE, method, V.new_tuple(
                V.new_object_path(self._session),
                V.new_array(self._glib.VariantType.new("{sv}"), []),
                *(constructors[kind](value) for kind, value in zip(signature[7:-1], values))))
            return True
        except Exception:
            return False

    def move_pointer(self, dx, dy):
        return self._notify("NotifyPointerMotion", "(oa{sv}dd)", (dx, dy), _POINTER)

    def scroll(self, dx, dy):
        return self._notify("NotifyPointerAxis", "(oa{sv}dd)", (dx, dy), _POINTER)

    def move_to(self, x: int, y: int) -> bool:
        if not self.move_pointer(-100000, -100000):
            return False
        return self.move_pointer(x, y)

    def button_down(self, button: int) -> bool:
        return self._notify("NotifyPointerButton", "(oa{sv}iu)", (button, 1), _POINTER)

    def button_up(self, button: int) -> bool:
        return self._notify("NotifyPointerButton", "(oa{sv}iu)", (button, 0), _POINTER)

    def click_button(self, button):
        if not self.button_down(button):
            return False
        return self.button_up(button)

    def key_down(self, keycode: int) -> bool:
        return self._notify("NotifyKeyboardKeycode", "(oa{sv}iu)", (keycode, 1), _KEYBOARD)

    def key_up(self, keycode: int) -> bool:
        return self._notify("NotifyKeyboardKeycode", "(oa{sv}iu)", (keycode, 0), _KEYBOARD)

    def press_key(self, keycode):
        if not self.key_down(keycode):
            return False
        return self.key_up(keycode)

    def close(self):
        """Close the session if one exists; safe to call repeatedly."""
        self._ready = False
        try:
            if self._bus is not None and self._session is not None:
                self._call(self._session, _SESSION, "Close", None, 1000)
        except Exception:
            pass
        finally:
            self._session = None
            self._bus = None
            self._gio = None
            self._glib = None
