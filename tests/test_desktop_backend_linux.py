"""Mocked tests for the Linux AT-SPI backend's pointer query."""

import ctypes
import importlib.util
import sys
import types
from pathlib import Path
from unittest.mock import Mock

import pytest


@pytest.fixture
def backend(monkeypatch):
    gi = types.ModuleType("gi")
    gi.require_version = lambda *_args: None
    repository = types.ModuleType("gi.repository")
    repository.Atspi = types.SimpleNamespace()
    monkeypatch.setitem(sys.modules, "gi", gi)
    monkeypatch.setitem(sys.modules, "gi.repository", repository)
    path = Path(__file__).resolve().parents[1] / "src/ultron/server/desktop_backend_linux.py"
    spec = importlib.util.spec_from_file_location("_test_desktop_backend_linux", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_cursor_position_reads_xwayland_coordinates(backend, monkeypatch):
    x11 = types.SimpleNamespace(
        XOpenDisplay=Mock(return_value=123),
        XDefaultRootWindow=Mock(return_value=456),
        XQueryPointer=Mock(),
        XCloseDisplay=Mock(),
    )

    def query(_display, _root, _root_ret, _win_ret, root_x, root_y, *_args):
        ctypes.cast(root_x, ctypes.POINTER(ctypes.c_int))[0] = 1234
        ctypes.cast(root_y, ctypes.POINTER(ctypes.c_int))[0] = 567
        return 1

    x11.XQueryPointer.side_effect = query
    load = Mock(return_value=x11)
    monkeypatch.setattr(ctypes.cdll, "LoadLibrary", load)
    assert backend.cursor_position() == (1234, 567)
    load.assert_called_once_with("libX11.so.6")
    x11.XCloseDisplay.assert_called_once_with(123)


def test_cursor_position_missing_library(backend, monkeypatch):
    monkeypatch.setattr(ctypes.cdll, "LoadLibrary", Mock(side_effect=OSError))
    assert backend.cursor_position() is None


def test_cursor_position_query_failure_closes_display(backend, monkeypatch):
    x11 = types.SimpleNamespace(
        XOpenDisplay=Mock(return_value=123),
        XDefaultRootWindow=Mock(return_value=456),
        XQueryPointer=Mock(side_effect=OSError),
        XCloseDisplay=Mock(),
    )
    monkeypatch.setattr(ctypes.cdll, "LoadLibrary", Mock(return_value=x11))
    assert backend.cursor_position() is None
    x11.XCloseDisplay.assert_called_once_with(123)
