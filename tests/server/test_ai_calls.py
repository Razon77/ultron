"""AI phone calls: nothing is dialled before a yes, and every service is asked right."""

from __future__ import annotations

import httpx
import pytest

from ultron.server import ai_calls, ultron_brain

NUMBER = "+14155550100"


@pytest.fixture(autouse=True)
def sent(monkeypatch):
    """Fake keys for every service; requests are recorded, never sent."""
    for service in ai_calls.SERVICES.values():
        for key, _, _ in service.needs:
            monkeypatch.setenv(key, f"test-{key}")
    monkeypatch.setenv("ULTRON_CALL_SERVICE", "bland")
    monkeypatch.delenv("ULTRON_CALL_COUNTRY", raising=False)
    monkeypatch.setattr(ai_calls, "_LAST", {})
    requests = []

    def request(method, url, headers, json, timeout):
        requests.append((method, url, json))
        # One answer that holds what every service sends back.
        body = {"call_id": "c1", "id": "c1", "data": {"id": "c1", "transcript": None}}
        return httpx.Response(200, json=body)

    monkeypatch.setattr(httpx, "request", request)
    return requests


def ask(message="Is a table for two free at eight?", number=NUMBER):
    return ai_calls.run("phone_call", {"number": number, "message": message})


def test_nothing_is_dialled_before_a_yes(sent):
    conv = "calls-test"
    args = {"number": NUMBER, "message": "Is a table free?"}
    said = ultron_brain._run_tool(conv, "phone_call", args)
    draft = ultron_brain._DRAFTS.pop(conv)
    assert "NOT done yet" in said and sent == []
    for part in (NUMBER, "Is a table free?", "Bland", "$0.14"):
        assert part in draft["say"]
    assert ultron_brain._approved(conv, draft, "no") and sent == []
    assert "Calling" in ultron_brain._approved(conv, draft, "yes")
    assert len(sent) == 1


def test_the_model_cannot_dial_by_naming_the_action(sent):
    ultron_brain._run_tool("calls-test", "dial", {"number": NUMBER, "message": "x"})
    assert sent == []


@pytest.mark.parametrize("name", ai_calls.SERVICES)
def test_every_service_calls_the_number_as_an_ai(name, sent, monkeypatch):
    monkeypatch.setenv("ULTRON_CALL_SERVICE", name)
    prepared = ask()
    ai_calls.execute(prepared["action"], prepared["args"])
    text = str(sent)
    assert NUMBER in text and "table for two" in text
    assert "this is an AI assistant" in text and "never claim to be human" in text
    assert all(url.startswith("https://") for _, url, _ in sent)
    if name in ("bland", "vapi"):
        assert "'record': False" in text or "'recordingEnabled': False" in text
    result = ai_calls.run("phone_call_result", {})
    assert result["untrusted"] == "a phone call"
    assert sent[-1][0] == "GET" and sent[-1][1].endswith("/c1")


@pytest.mark.parametrize(
    "typed, home, full",
    [
        ("+1 (415) 555-0100", "", NUMBER),
        ("0044 20 7946 0958", "", "+442079460958"),
        ("098765 43210", "+91", "+919876543210"),
        ("06 1234 5678", "39", "+390612345678"),
        ("98765 43210", "", ""),  # which country?
        ("112", "+91", ""),
        ("911", "+1", ""),
        ("the restaurant", "+1", ""),
    ],
)
def test_numbers(typed, home, full, monkeypatch):
    monkeypatch.setenv("ULTRON_CALL_COUNTRY", home)
    assert ai_calls.phone_number(typed) == full


def test_off_until_a_service_is_set_up(monkeypatch):
    monkeypatch.setenv("BLAND_API_KEY", "")
    assert ai_calls not in ultron_brain._modules()
    assert "aren't set up" in ask()


def test_a_yes_does_not_go_to_another_service(sent, monkeypatch):
    prepared = ask()
    monkeypatch.setenv("ULTRON_CALL_SERVICE", "vapi")
    assert "didn't call" in ai_calls.execute(prepared["action"], prepared["args"])
    assert sent == []


@pytest.mark.parametrize(
    "answer",
    [
        httpx.ReadTimeout("slow"),
        httpx.ReadError("line dropped"),
        httpx.Response(504),
        httpx.Response(200, text="<html>"),
    ],
)
def test_an_unclear_answer_never_dials_twice(monkeypatch, answer):
    tries = []

    def broken(*args, **kwargs):
        tries.append(1)
        if isinstance(answer, Exception):
            raise answer
        return answer

    monkeypatch.setattr(httpx, "request", broken)
    prepared = ask()
    said = ai_calls.execute(prepared["action"], prepared["args"])
    assert "may have started" in said and tries == [1]


def test_a_refused_call_says_so(monkeypatch):
    refused = httpx.Response(402, text="not enough credit")
    monkeypatch.setattr(httpx, "request", lambda *a, **k: refused)
    prepared = ask()
    with pytest.raises(RuntimeError, match="402: not enough credit"):
        ai_calls.execute(prepared["action"], prepared["args"])
