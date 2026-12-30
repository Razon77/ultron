"""What a job on the screen may never press or open, whatever the AI wants.

desktop_control asks the user before a click on "Delete", "Send" or "Buy". A job that
runs by itself has nobody to ask at each step, so here the same words are refused.
It goes by names: a button whose name says nothing about a price is not recognised.
"""

from __future__ import annotations

import ctypes
import re
from ctypes import wintypes
from typing import Any

import psutil

MONEY = re.compile(
    r"\bbuy\b|\brent(al|ing|ed)?\b|subscri|payment|checkout|purchase|upgrade\b|"
    r"go ad.free|\bjoin (prime|now)|\bfree\b.{0,20}\btrial|add to (cart|basket)|"
    r"more ways to watch|"  # Prime Video's list of prices
    r"[€£₹¥₺]|\$ ?\d|\b(usd|eur|gbp|cad|try|tl) ?\d|\d ?(usd|eur|gbp|cad|try|tl)\b|"
    # Turkish
    r"satın al|kirala|abone|ödeme|sepet|ücretsiz dene|deneme süresi|"
    r"daha fazla yolu|plana (geç|yükselt)|üyeliğ\w* başlat|prime.?a katıl",
    re.I,
)
# On top of desktop_control's own list of words that need a yes.
_NEVER = re.compile(
    r"\b(trash|recycle bin|clear (all|history|data)|unsubscribe|disable|disconnect|"
    r"hibernate|confirm|"
    # Turkish
    r"sil|silme|silinsin|kaldır|temizle|boşalt|çöp\w*|geri dönüşüm\w*|gönder|paylaş|"
    r"yayınla|yanıtla|sipariş\w*|kabul et|izin ver|onayla|devre dışı\w*|sıfırla|"
    r"oturumu kapat|çıkış yap|yeniden başlat)\b",
    re.I,
)
# Through these windows every rule here could be walked around: a command line, the
# file manager's address bar, the Start menu, system consoles, password managers.
_CLOSED = re.compile(
    r"^(windowsterminal|wt|powershell\w*|pwsh|cmd|conhost|openconsole|mintty|python\w*|"
    r"explorer|searchhost|startmenuexperiencehost|shellexperiencehost|consent|logonui|"
    r"credentialuibroker|regedit|mmc|taskmgr|control|mstsc|"
    r"1password|bitwarden|keepass\w*|lastpass|dashlane)$",
    re.I,
)
# No Delete, no Alt+F4, nothing that opens the Start menu or the Run box.
KEYS = re.compile(
    r"^(esc|enter|space|tab|up|down|left|right|pageup|pagedown|home|end|alt\+left|"
    r"ctrl\+[flt]|f5|f11)$",
    re.I,
)


def refuse(*names: str) -> str:
    """Why something with one of these names may never be pressed, else ""."""
    from ultron.server import desktop_control as d

    for name in names:
        name = name.replace("İ", "i")  # re.I doesn't know that this is an i
        if MONEY.search(name):
            return "it costs money"
        if d._RISKY.search(name) or d._OUTBOUND.search(name) or _NEVER.search(name):
            return "only the user may press this"
    return ""


def process(hwnd: int) -> str:
    """The program a window belongs to, without ".exe"; "" when it is gone."""
    pid = wintypes.DWORD()
    ctypes.windll.user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    try:
        return psutil.Process(pid.value).name().lower().removesuffix(".exe")
    except psutil.Error:
        return ""


def closed(win: Any) -> bool:
    """Is this a window no job may work in? Also when it can't be told whose it is."""
    from ultron.server import desktop_control as d

    hwnd = win.NativeWindowHandle
    exe = process(hwnd)
    return not exe or bool(_CLOSED.match(exe)) or d._ours(hwnd)
