"""Best-effort AT-SPI and GlobalShortcuts stop monitors for Linux.

A successful registration only means that AT-SPI accepted the listener. Global
Escape delivery on Wayland and the complete double-Escape flow still need a
live end-to-end check with physical key presses.
"""

import logging
import os
import threading
import time
import uuid
from pathlib import Path
from typing import Callable

log = logging.getLogger(__name__)

# The portal only serves GlobalShortcuts to a process with an app id, backed by
# a .desktop file of the same name.
APP_ID = "io.github.openultron.Pilot"
# XDG shortcut syntax for Super+Alt+Esc (Ctrl+Alt+Esc is taken by GNOME).
CHORD = "LOGO+ALT+Escape"


def uses_portal() -> bool:
    """Wayland: AT-SPI cannot be trusted to deliver global keys."""
    return os.environ.get("XDG_SESSION_TYPE") == "wayland"


def _ensure_desktop_file() -> None:
    data = os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share"
    path = Path(data) / "applications" / f"{APP_ID}.desktop"
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(
            "[Desktop Entry]\nType=Application\nName=Ultron Pilot\n"
            "Exec=true\nNoDisplay=true\n"
        )


class StopMonitor:
    """The stop key: Super+Alt+Esc through the portal on Wayland, otherwise two
    Escape presses within 700 ms through AT-SPI."""

    def __init__(self) -> None:
        self._listener = None
        self._atspi = None
        self._loop = None
        self._thread = None
        self._last_escape = None
        self._on_stop = None
        self._portal = None

    def start(self, on_stop: Callable[[str], None]) -> bool:
        """Register whichever stop key this session can deliver."""
        if uses_portal():
            return self.start_via_portal(on_stop)
        return self.start_atspi(on_stop)

    def start_atspi(self, on_stop: Callable[[str], None]) -> bool:
        """Register the listener; success does not prove events will arrive."""
        if self._listener is not None:
            return True
        try:
            import gi

            gi.require_version("Atspi", "2.0")
            from gi.repository import Atspi, Gio, GLib

            # libatspi can abort the process if the accessibility bus is absent.
            bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
            bus.call_sync(
                "org.a11y.Bus", "/org/a11y/bus", "org.a11y.Bus",
                "GetAddress", None, None, Gio.DBusCallFlags.NONE, 1000, None,
            )

            listener = Atspi.DeviceListener.new(self._on_key, None)
            if listener is None:
                return False
            # A null key set listens to all keys; filter Escape in the callback.
            # AT-SPI keysets and global delivery vary between desktop sessions.
            registered = Atspi.register_keystroke_listener(
                listener, None, 0, 1 << int(Atspi.KeyEventType.PRESSED),
                Atspi.KeyListenerSyncType.ALL_WINDOWS,
            )
            if not registered:
                return False
            self._atspi = Atspi
            self._listener = listener
            self._on_stop = on_stop
            self._last_escape = None
            self._loop = GLib.MainLoop.new(None, False)
            self._thread = threading.Thread(target=self._loop.run, daemon=True)
            self._thread.start()
            return True
        except Exception:
            self._stop_atspi()
            return False

    def start_via_portal(self, on_stop: Callable[[str], None]) -> bool:
        """Bind the stop chord via the portal; one press stops Pilot.

        The desktop may show a consent dialog. This call waits up to 120
        seconds for the answer. Verified on GNOME 50 / Wayland.
        """
        if self._portal is not None:
            return True
        portal = _PortalMonitor(on_stop)
        if not portal.start():
            return False
        self._portal = portal
        return True

    def _on_key(self, event, *args):
        # Escape's X11 keysym is also used in AT-SPI device events.
        if event.id == 0xFF1B:
            now = time.monotonic()
            previous = self._last_escape
            self._last_escape = now
            if previous is not None and now - previous <= 0.7:
                self._last_escape = None
                callback = self._on_stop
                if callback is not None:
                    try:
                        callback("double-escape")
                    except Exception:
                        pass
        return False

    def stop(self) -> None:
        """Stop both independent monitors; safe to call more than once."""
        portal, self._portal = self._portal, None
        if portal is not None:
            portal.stop()
        self._stop_atspi()

    def _stop_atspi(self) -> None:
        listener, self._listener = self._listener, None
        atspi, self._atspi = self._atspi, None
        self._on_stop = None
        self._last_escape = None
        if listener is not None and atspi is not None:
            try:
                atspi.deregister_keystroke_listener(
                    listener, None, 0, 1 << int(atspi.KeyEventType.PRESSED)
                )
            except Exception:
                pass
        loop, self._loop = self._loop, None
        self._thread = None
        if loop is not None:
            try:
                loop.quit()
            except Exception:
                pass



class _PortalMonitor:
    """Own a portal session and dispatch its signals on a GLib context."""

    def __init__(self, callback):
        self.callback = callback
        self.ready = threading.Event()
        self.success = False
        self.loop = None
        self.context = None
        self.bus = None
        self.session = None
        self.request = None
        self.subscriptions = []
        self.cancelled = threading.Event()

    def start(self):
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()
        if not self.ready.wait(125):
            self.stop()
            return False
        if not self.success:
            self.stop()
        return self.success

    def _run(self):
        # GLib.MainContext.new() segfaults on this binding (confirmed live --
        # Fatal Python error: Segmentation fault, inside gi's GLib.MainContext
        # __new__/_create). The default context is what the proven-working
        # AT-SPI path in this same file already uses from its own thread;
        # GLib documents that context as safe to run from multiple threads
        # (internal locking hands it to whichever thread is iterating), so no
        # isolation is lost by sharing it instead of a private one.
        try:
            from gi.repository import Gio, GLib

            self.context = GLib.MainContext.default()
            self.loop = GLib.MainLoop.new(self.context, False)
            # Private connection: Register must be its first portal call, and
            # the shared one may already have been used (RemoteDesktop).
            self.bus = Gio.DBusConnection.new_for_address_sync(
                Gio.dbus_address_get_for_bus_sync(Gio.BusType.SESSION, None),
                Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT
                | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION,
                None, None)
            self.gio, self.glib = Gio, GLib
            self._register()
            self.subscriptions.append(self.bus.signal_subscribe(
                "org.freedesktop.portal.Desktop",
                "org.freedesktop.portal.GlobalShortcuts", "Activated",
                "/org/freedesktop/portal/desktop", None,
                Gio.DBusSignalFlags.NONE, self._activated))
            self._create_session()
            if not self.cancelled.is_set():
                self.loop.run()
        except Exception:
            log.warning("Pilot stop shortcut unavailable", exc_info=True)
        finally:
            self._cleanup()
            self.ready.set()

    def _register(self):
        """Give this unsandboxed process an app id."""
        G = self.glib
        try:
            _ensure_desktop_file()
            self.bus.call_sync(
                "org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop",
                "org.freedesktop.host.portal.Registry", "Register",
                G.Variant.new_tuple(
                    G.Variant.new_string(APP_ID),
                    G.Variant.new_array(G.VariantType("{sv}"), [])),
                None, self.gio.DBusCallFlags.NONE, 5000, None)
        except Exception:
            # Older portals have no Registry; CreateSession decides.
            log.warning("Portal app id registration failed", exc_info=True)

    def _request(self, method, parameters, token, handler):
        Gio = self.gio
        sender = self.bus.get_unique_name()[1:].replace(".", "_")
        path = "/org/freedesktop/portal/desktop/request/%s/%s" % (sender, token)

        def response(connection, sender_name, object_path, interface, signal, params):
            self.request = None
            code, results = params.unpack()
            try:
                handler(code, results)
            except Exception:
                self.loop.quit()

        self.subscriptions.append(self.bus.signal_subscribe(
            "org.freedesktop.portal.Desktop", "org.freedesktop.portal.Request",
            "Response", path, None, Gio.DBusSignalFlags.NONE, response))
        self.request = path
        result = self.bus.call_sync(
            "org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop",
            "org.freedesktop.portal.GlobalShortcuts", method, parameters, None,
            Gio.DBusCallFlags.NONE, 5000, None)
        if result.unpack()[0] != path:
            raise RuntimeError("Unexpected portal request handle")

    def _string_options(self, options):
        """Build a nonempty a{sv} from strings without the generic override."""
        V = self.glib.Variant
        entries = [V.new_dict_entry(V.new_string(key),
                                    V.new_variant(V.new_string(value)))
                   for key, value in options.items()]
        return V.new_array(None, entries)

    def _create_session(self):
        G = self.glib
        token = "pilot_" + uuid.uuid4().hex
        options = self._string_options({
            "handle_token": token,
            "session_handle_token": "pilot_" + uuid.uuid4().hex,
        })
        self._request("CreateSession", G.Variant.new_tuple(options),
                      token, self._created)

    def _created(self, code, results):
        if code != 0 or not results.get("session_handle"):
            self.loop.quit()
            return
        self.session = results["session_handle"]
        G = self.glib
        token = "pilot_" + uuid.uuid4().hex
        V = G.Variant
        shortcut = V.new_tuple(V.new_string("stop-pilot"), self._string_options({
            "description": "Stop Pilot",
            "preferred_trigger": CHORD,
        }))
        shortcuts = V.new_array(None, [shortcut])
        parameters = V.new_tuple(
            V.new_object_path(self.session), shortcuts, V.new_string(""),
            self._string_options({"handle_token": token}),
        )
        self._request("BindShortcuts", parameters, token, self._bound)

    def _bound(self, code, results):
        self.success = code == 0 and any(
            shortcut[0] == "stop-pilot" and shortcut[1].get("trigger_description")
            for shortcut in results.get("shortcuts", [])
        )
        self.ready.set()
        if not self.success:
            self.loop.quit()

    def _activated(self, connection, sender, path, interface, signal, params):
        session, shortcut, timestamp, options = params.unpack()
        if session != self.session or shortcut != "stop-pilot" or not self.success:
            return
        try:
            self.callback("stop-chord")
        except Exception:
            pass

    def stop(self):
        self.cancelled.set()
        if self.loop is not None and self.context is not None:
            # Schedule quit on the owning context, including during startup.
            self.context.invoke_full(0, lambda *args: (self.loop.quit(), False)[1])
        if threading.current_thread() is not self.thread:
            self.thread.join(timeout=6)

    def _cleanup(self):
        if self.bus is None:
            return
        for path, interface in ((self.request, "org.freedesktop.portal.Request"),
                                (self.session, "org.freedesktop.portal.Session")):
            if path:
                try:
                    self.bus.call_sync("org.freedesktop.portal.Desktop", path,
                                       interface, "Close", None, None,
                                       self.gio.DBusCallFlags.NONE, 1000, None)
                except Exception:
                    pass
        for subscription in self.subscriptions:
            self.bus.signal_unsubscribe(subscription)
        try:
            self.bus.close_sync(None)
        except Exception:
            pass


def capabilities() -> dict:
    """Probe registrations, potentially displaying a portal consent dialog.

    "stop_key" is the one Pilot would use in this session.
    """
    monitor = StopMonitor()
    try:
        registered = monitor.start_atspi(lambda _reason: None)
        portal_registered = monitor.start_via_portal(lambda _reason: None)
    finally:
        monitor.stop()
    # Mouse movement stop is unresolved: AT-SPI has no reliable generic
    # pointer-move event here. No approximate polling is used.
    return {
        "stop_key": portal_registered if uses_portal() else registered,
        "double_escape": registered,
        "mouse_movement_stop": False,
        "global_shortcuts_portal": portal_registered,
    }
