"""Recovery when the audio device list is temporarily unavailable."""

import sys
from types import SimpleNamespace
from unittest.mock import MagicMock, Mock

import pytest

desktop = pytest.importorskip("ultron.ultron_desktop")


def test_ears_retry_when_mic_discovery_fails(monkeypatch):
    class Listening(BaseException):
        """Stop the worker once the replacement stream reaches the listen loop."""

    app = SimpleNamespace(s={"mic": "Headset"}, set_state=Mock())
    ears = desktop.Ears(app)
    audio = MagicMock()
    audio.query_devices.side_effect = [
        OSError("device reset"),
        [{"name": "Headset", "max_input_channels": 1, "hostapi": 0}],
        {"name": "Headset"},
    ]
    monkeypatch.setitem(sys.modules, "sounddevice", audio)
    monkeypatch.setattr(desktop, "_mic_api", lambda: 0)
    monkeypatch.setattr(
        desktop, "time", SimpleNamespace(sleep=Mock(side_effect=[None]))
    )
    monkeypatch.setattr(desktop.voice_id, "ensure_model", lambda: None)
    monkeypatch.setattr(ears, "_models", lambda: (None, None))
    monkeypatch.setattr(ears, "_loop", Mock(side_effect=Listening))

    with pytest.raises(Listening):
        ears.run()

    app.set_state.assert_called_once_with("error")
    audio._initialize.assert_called_once()
    assert audio.InputStream.call_args.kwargs["device"] == 0
