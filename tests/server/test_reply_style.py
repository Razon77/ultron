"""Settings -> Replies: one reply style for every place Ultron talks, "short" by default."""

from fastapi import FastAPI
from fastapi.testclient import TestClient

from ultron.server import ultron_brain as b


def _web(tmp_path, monkeypatch) -> TestClient:
    monkeypatch.setattr(b, "_reply_style_file", lambda: tmp_path / "s" / "reply_style.json")
    monkeypatch.setattr(b, "_check", lambda *a, **k: None)
    app = FastAPI()
    app.include_router(b.ultron_router)
    return TestClient(app)


def test_short_until_changed_and_remembered(tmp_path, monkeypatch):
    web = _web(tmp_path, monkeypatch)
    got = web.get("/v1/ultron/reply-style").json()
    assert got["style"] == "short"
    assert {"short", "balanced", "detailed", "witty", "teacher", "formal", "casual"} <= set(got["styles"])
    assert web.post("/v1/ultron/reply-style", json={"style": "witty"}).json() == {"style": "witty"}
    assert web.get("/v1/ultron/reply-style").json()["style"] == "witty"


def test_unknown_or_broken_styles_fall_back(tmp_path, monkeypatch):
    web = _web(tmp_path, monkeypatch)
    assert web.post("/v1/ultron/reply-style", json={"style": "shouty"}).status_code == 422
    (tmp_path / "s").mkdir(parents=True, exist_ok=True)
    (tmp_path / "s" / "reply_style.json").write_text("[1]", encoding="utf-8")
    assert b._reply_style() == "short"
    (tmp_path / "s" / "reply_style.json").write_text('{"style": "nope"}', encoding="utf-8")
    assert b._reply_style() == "short"


def test_the_chosen_style_reaches_the_brain(monkeypatch):
    for style in ("short", "teacher"):
        monkeypatch.setattr(b, "_reply_style", lambda s=style: s)
        prompt = b._guard_prompt()
        assert b.REPLY_STYLES[style] in prompt
        others = [v for k, v in b.REPLY_STYLES.items() if k != style]
        assert not any(o in prompt for o in others)


def test_the_choice_lives_in_the_settings_folder():
    assert b._reply_style_file().name == "reply_style.json"
