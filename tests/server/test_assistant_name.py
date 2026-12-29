"""Settings -> Name: a custom name for Ultron, with Ultron unchanged by default."""

import json

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from ultron import assistant_name as an
from ultron.server import ultron_brain as b


@pytest.fixture
def persona(tmp_path, monkeypatch):
    path = tmp_path / "cfg" / "persona.json"
    monkeypatch.setattr(an, "persona_file", lambda: path)
    return path


@pytest.fixture
def web(persona, monkeypatch):
    calls = []
    monkeypatch.setattr(b, "_check", lambda *a, **k: calls.append(k))
    app = FastAPI()
    app.include_router(b.ultron_router)
    client = TestClient(app)
    client.checks = calls
    return client


@pytest.mark.parametrize(
    "raw, ok",
    [
        ("Jarvis", "Jarvis"),
        ("  Mr   Smith ", "Mr Smith"),
        ("J.A.R.V.I.S.", "J.A.R.V.I.S."),
        ("O'Brien-2", "O'Brien-2"),
        ("राम", "राम"),  # Hindi: letters with vowel signs
        ("A" * 24, "A" * 24),
    ],
)
def test_valid_names(raw, ok):
    assert an.valid_name(raw) == ok


@pytest.mark.parametrize(
    "raw",
    [
        "",
        "   ",
        "A" * 25,
        "-Jarvis",
        "Jar\x00vis",
        "Jar\u200bvis",
        "Jarvis!",
        "<b>x</b>",
        "🤖 Bot",
        42,
        None,
    ],
)
def test_invalid_names_fall_back_to_ultron(raw):
    assert an.valid_name(raw) is None
    assert an.clean_name(raw) == "Ultron"


def test_tabs_and_newlines_are_just_spaces():
    assert an.valid_name("Jar\tvis\n") == "Jar vis"


def test_no_file_or_a_broken_file_is_ultron(persona):
    assert an.assistant_name() == "Ultron"
    persona.parent.mkdir(parents=True)
    for bad in (
        "not json",
        "[1]",
        json.dumps({"name": "x" * 40}),
        json.dumps({"name": 7}),
    ):
        persona.write_text(bad, encoding="utf-8")
        assert an.assistant_name() == "Ultron"


def _upstream_guard() -> str:
    """_guard_prompt() as it was before names: the default must stay byte-identical."""
    return (
        b._GUARD_INTRO
        + (b._GUARD_DESKTOP if b.desktop_control_enabled() else "")
        + b._GUARD_CORE_TOOLS
        + (b._GUARD_BUGBOUNTY if b._bugbounty_enabled() else "")
        + b._GUARD_OUTRO
    )


def test_the_default_prompt_is_unchanged(persona):
    assert b._guard_prompt() == _upstream_guard()
    an.save_name("Ultron")
    assert b._guard_prompt() == _upstream_guard()


def test_a_new_name_reaches_the_prompt(persona):
    an.save_name("Jarvis")
    assert (
        b._guard_prompt()
        == "Your name is Jarvis. Call yourself Jarvis, never Ultron. "
        + _upstream_guard()
    )


def test_replies_follow_the_name_only_where_it_names_itself(persona):
    said = "I am Ultron, sir. I'm Ultron. Open Ultron is on GitHub."
    assert b.persona(said) == said
    an.save_name("Jarvis")
    assert b.persona(said) == "I am Jarvis, sir. I'm Jarvis. Open Ultron is on GitHub."


def test_the_route_saves_checks_and_resets(web, persona):
    assert web.get("/v1/ultron/persona").json() == {"name": "Ultron"}
    assert web.post("/v1/ultron/persona", json={"name": "  Friday "}).json() == {
        "name": "Friday"
    }
    assert web.get("/v1/ultron/persona").json() == {"name": "Friday"}
    assert {"json_body": True} in web.checks  # same guard as the other settings routes
    for bad in ("Fri\x07day", "x" * 25, "<script>", "x" * 101):
        assert web.post("/v1/ultron/persona", json={"name": bad}).status_code == 422
    assert an.assistant_name() == "Friday"
    assert web.post("/v1/ultron/persona", json={"name": ""}).json() == {
        "name": "Ultron"
    }


def test_saving_keeps_other_keys(persona):
    persona.parent.mkdir(parents=True)
    persona.write_text(json.dumps({"style_text": "calm"}), encoding="utf-8")
    an.save_name("Friday")
    assert json.loads(persona.read_text(encoding="utf-8")) == {
        "style_text": "calm",
        "name": "Friday",
    }


def test_the_file_lives_in_the_settings_folder():
    assert an.persona_file().name == "persona.json"


# -- desktop voice ----------------------------------------------------------------


def test_desktop_wake_word_is_unchanged_by_default(persona, monkeypatch):
    ud = pytest.importorskip("ultron.ultron_desktop")
    monkeypatch.delenv("ULTRON_REPLY_LANGUAGE", raising=False)
    assert ud._wake() == (ud._WAKE_PREFIX, ud._WAKE_ANY, "Ultron")
    assert ud.Brain.system_prompt() == ud.Brain.SYSTEM
    assert ud._persona("I am Ultron, sir.") == "I am Ultron, sir."


def test_desktop_wakes_on_the_new_name_and_still_on_ultron(persona, monkeypatch):
    ud = pytest.importorskip("ultron.ultron_desktop")
    monkeypatch.delenv("ULTRON_REPLY_LANGUAGE", raising=False)
    an.save_name("J.A.R.V.I.S.")
    prefix, anywhere, hotword = ud._wake()
    for heard in (
        "Hey Jarvis, what's the time?",
        "j.a.r.v.i.s. open notepad",
        "OK, JARVIS.",
        "Ultron, hi",
    ):
        assert anywhere.search(heard), heard
    assert not anywhere.search("Jarvisness is not a word")
    assert prefix.sub("", "Hey Jarvis, what's the time?") == "what's the time?"
    assert hotword == "J.A.R.V.I.S., Ultron"
    assert ud.Brain.system_prompt().startswith(
        "You are J.A.R.V.I.S., the user's personal AI assistant"
    )


@pytest.mark.parametrize("short", ["Al", "J", "A B"])
def test_a_name_too_short_to_wake_on_keeps_ultron(persona, short):
    ud = pytest.importorskip("ultron.ultron_desktop")
    an.save_name(short)
    assert ud._wake() == (ud._WAKE_PREFIX, ud._WAKE_ANY, "Ultron")
