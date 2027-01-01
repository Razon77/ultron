from ultron.server import ultron_brain as u


def test_custom_provider_never_sends_an_empty_model(monkeypatch):
    monkeypatch.setenv("ULTRON_PROVIDER", "custom")
    monkeypatch.setenv("ULTRON_API_BASE", "http://127.0.0.1:1/v1")
    monkeypatch.setattr(u, "BRAIN_MODEL", "my-model")
    assert u._endpoint(u.CLOUD_MODEL)[2] == "my-model"
