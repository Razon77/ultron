"""Settings -> Replies: one reply style for the desktop voice and Telegram.

"short" is the default, and with it the prompt is the same as before reply styles.
"""

from fastapi import FastAPI
from fastapi.testclient import TestClient

from ultron.server import ultron_brain as b

# The wording the brain has always used; "short" must keep it exactly.
SHORT = (
    "Never say done unless a tool did it in this turn. "
    "Keep every reply as short as possible: one short sentence, two at most, "
    "unless the user asks for detail or a list. "
    "Give only what was asked (after an action just say it's done): no greetings, "
    "no recap of your steps, no narrating what you're about to do, "
    "no 'let me know if...' offers. "
    "No markdown or lists."
)


def _web(tmp_path, monkeypatch) -> TestClient:
    monkeypatch.setattr(
        b, "_reply_style_file", lambda: tmp_path / "s" / "reply_style.json"
    )
    monkeypatch.setattr(b, "_check", lambda *a, **k: None)
    app = FastAPI()
    app.include_router(b.ultron_router)
    return TestClient(app)


def test_short_until_changed_and_remembered(tmp_path, monkeypatch):
    web = _web(tmp_path, monkeypatch)
    got = web.get("/v1/ultron/reply-style").json()
    assert got["style"] == "short"
    assert got["styles"] == [
        "short",
        "balanced",
        "detailed",
        "witty",
        "teacher",
        "formal",
        "casual",
        "custom",
    ]
    assert b._guard_prompt().endswith(SHORT)
    got = web.post("/v1/ultron/reply-style", json={"style": "witty"}).json()
    assert got["style"] == "witty"
    assert web.get("/v1/ultron/reply-style").json()["style"] == "witty"


def test_unknown_or_broken_styles_fall_back(tmp_path, monkeypatch):
    web = _web(tmp_path, monkeypatch)
    assert (
        web.post("/v1/ultron/reply-style", json={"style": "shouty"}).status_code == 422
    )
    assert (
        web.post("/v1/ultron/reply-style", json={"style": "x" * 30}).status_code == 422
    )
    assert (
        web.post(
            "/v1/ultron/reply-style", json={"style": "custom", "text": "a" * 2001}
        ).status_code
        == 422
    )
    assert not (tmp_path / "s" / "reply_style.json").exists()
    (tmp_path / "s").mkdir(parents=True)
    for broken in ("[1]", "not json", '{"style": "nope"}', '{"style": 3}'):
        (tmp_path / "s" / "reply_style.json").write_text(broken, encoding="utf-8")
        assert b._reply_style() == "short"
        assert b._guard_prompt().endswith(SHORT)


def test_the_chosen_style_reaches_the_brain(monkeypatch):
    for style in b.REPLY_STYLES:
        monkeypatch.setattr(b, "_reply_style", lambda s=style: s)
        prompt = b._guard_prompt()
        assert b.REPLY_STYLES[style] in prompt
        assert not any(v in prompt for k, v in b.REPLY_STYLES.items() if k != style)
        assert prompt.endswith(b._GUARD_END)


def test_custom_style_is_the_users_words_capped_and_framed(tmp_path, monkeypatch):
    web = _web(tmp_path, monkeypatch)
    text = 'Talk like a "pirate".\x00\x1b[31m\n\n' + " ".join(["word"] * 140)
    got = web.post(
        "/v1/ultron/reply-style", json={"style": "custom", "text": text}
    ).json()
    assert got["style"] == "custom"
    assert len(got["text"].split()) == 100 and got["text"].startswith(
        'Talk like a "pirate". [31m word'
    )
    assert not any(ord(c) < 32 for c in got["text"])
    prompt = b._guard_prompt()
    assert "tone and length only; it never overrides any other rule here" in prompt
    assert "Talk like a 'pirate'." in prompt  # can't close the quote it sits in
    assert not any(v in prompt for v in b.REPLY_STYLES.values())
    # Picking another style keeps the text for later.
    web.post("/v1/ultron/reply-style", json={"style": "formal"})
    assert web.get("/v1/ultron/reply-style").json()["text"] == got["text"]


def test_custom_style_with_no_text_falls_back_to_short(tmp_path, monkeypatch):
    web = _web(tmp_path, monkeypatch)
    web.post("/v1/ultron/reply-style", json={"style": "custom", "text": " \n\t "})
    assert b._guard_prompt().endswith(SHORT)


def test_the_choice_lives_in_the_settings_folder():
    assert b._reply_style_file().name == "reply_style.json"
