"""Best-effort screenshot capture through the desktop portal."""

import os
import secrets
from urllib.parse import urlsplit
from urllib.request import url2pathname


def capture():
    """Return a loaded PIL image, or None if the portal cannot provide one."""
    bus = loop = timer = subscription = request = None
    try:
        from gi.repository import Gio, GLib
        from PIL import Image

        bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        context = GLib.MainContext.default()
        loop = GLib.MainLoop.new(context, False)
        token = "openultron_" + secrets.token_hex(16)
        sender = bus.get_unique_name()[1:].replace(".", "_")
        request = f"/org/freedesktop/portal/desktop/request/{sender}/{token}"
        response = []

        def on_response(_bus, _sender, _path, _interface, _signal, params):
            response.append(params.unpack())
            loop.quit()

        subscription = bus.signal_subscribe(
            "org.freedesktop.portal.Desktop", "org.freedesktop.portal.Request",
            "Response", request, None, Gio.DBusSignalFlags.NONE, on_response,
        )
        V = GLib.Variant
        options = V.new_array(None, [
            V.new_dict_entry(V.new_string("handle_token"),
                             V.new_variant(V.new_string(token))),
            V.new_dict_entry(V.new_string("interactive"),
                             V.new_variant(V.new_boolean(False))),
        ])
        result = bus.call_sync(
            "org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop",
            "org.freedesktop.portal.Screenshot", "Screenshot",
            V.new_tuple(V.new_string(""), options), None,
            Gio.DBusCallFlags.NONE, 5000, None,
        )
        if result.unpack()[0] != request:
            return None
        timer = GLib.timeout_source_new(30000)
        timer.set_callback(lambda *_args: (loop.quit(), False)[1])
        timer.attach(context)
        if not response:
            loop.run()
        if not response:
            return None
        request = None
        code, results = response[0]
        if code != 0:
            return None
        uri = urlsplit(results.get("uri", ""))
        if uri.scheme != "file" or uri.netloc not in ("", "localhost") or not uri.path:
            return None
        path = url2pathname(uri.path)
        try:
            with Image.open(path) as image:
                image.load()
                return image.copy()
        finally:
            try:
                os.unlink(path)
            except OSError:
                pass
    except Exception:
        return None
    finally:
        if timer is not None:
            timer.destroy()
        if bus is not None:
            if request:
                try:
                    bus.call_sync("org.freedesktop.portal.Desktop", request,
                                  "org.freedesktop.portal.Request", "Close", None,
                                  None, Gio.DBusCallFlags.NONE, 1000, None)
                except Exception:
                    pass
            if subscription is not None:
                try:
                    bus.signal_unsubscribe(subscription)
                except Exception:
                    pass
