"""An AI phones a real number for the user, through a call service they chose.

phone_call only *prepares* the call ({"confirm": ...}): Ultron reads out the number
and the message, and `execute` dials after the user's "yes". One call per yes.

To add a service, for example for your country: docs/development/call-services.md.
"""

from __future__ import annotations

import os
import re
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import httpx

MAX_MINUTES = 5  # the longest a call may run, where the service lets us set it


@dataclass(frozen=True)
class Service:
    label: str
    site: str  # where to sign up and see the price
    price: str  # said before every call
    needs: tuple[tuple[str, str, bool], ...]  # (setting, question, secret)
    # (settings, number, message) -> the service's id of the call
    start: Callable[[dict[str, str], str, str], str]
    # (settings, call id) -> what became of it
    result: Callable[[dict[str, str], str], dict[str, Any]]


def _send(method: str, url: str, headers: dict[str, str], body: Any = None) -> Any:
    r = httpx.request(method, url, headers=headers, json=body, timeout=30)
    if r.status_code >= 500:  # it broke halfway: nobody knows if it dialled
        raise httpx.TransportError(f"the call service said {r.status_code}")
    if r.status_code >= 400:
        raise RuntimeError(f"the call service said {r.status_code}: {r.text[:200]}")
    return r.json()


def _opening(message: str) -> str:
    return (
        "Hello, this is an AI assistant calling on behalf of someone. " + message
    ).strip()


def _prompt(message: str) -> str:
    return (
        "You are an AI assistant on a phone call for the person who sent you. "
        "Start by saying you are an AI assistant, and never claim to be human. "
        f"Your only task: {message} "
        "Be short and polite. Never agree to pay, buy or sign anything, and never "
        "give or ask for passwords, codes or card numbers. If they don't want to "
        "talk, say sorry and end the call."
    )


def _bland_start(v: dict[str, str], number: str, message: str) -> str:
    body = {
        "phone_number": number,
        "task": _prompt(message),
        "first_sentence": _opening(message),
        "max_duration": MAX_MINUTES,
        "record": False,
    }
    head = {"authorization": v["BLAND_API_KEY"]}
    return _send("POST", "https://api.bland.ai/v1/calls", head, body)["call_id"]


def _bland_result(v: dict[str, str], call: str) -> dict[str, Any]:
    head = {"authorization": v["BLAND_API_KEY"]}
    d = _send("GET", f"https://api.bland.ai/v1/calls/{call}", head)
    return {
        "ended": bool(d.get("completed")),
        "error": d.get("error_message"),
        "summary": d.get("summary"),
        "transcript": d.get("concatenated_transcript"),
    }


def _vapi_start(v: dict[str, str], number: str, message: str) -> str:
    body = {
        "phoneNumberId": v["VAPI_PHONE_NUMBER_ID"],
        "customer": {"number": number},
        "assistant": {
            "firstMessage": _opening(message),
            "maxDurationSeconds": MAX_MINUTES * 60,
            "artifactPlan": {"recordingEnabled": False},  # Vapi records by default
            "model": {
                "provider": "openai",
                "model": "gpt-6-luna",
                "messages": [{"role": "system", "content": _prompt(message)}],
            },
        },
    }
    head = {"authorization": f"Bearer {v['VAPI_API_KEY']}"}
    return _send("POST", "https://api.vapi.ai/call", head, body)["id"]


def _vapi_result(v: dict[str, str], call: str) -> dict[str, Any]:
    head = {"authorization": f"Bearer {v['VAPI_API_KEY']}"}
    d = _send("GET", f"https://api.vapi.ai/call/{call}", head)
    return {
        "ended": d.get("status") == "ended",
        "reason": d.get("endedReason"),
        "summary": (d.get("analysis") or {}).get("summary"),
        "transcript": (d.get("artifact") or {}).get("transcript"),
    }


def _vomyra_start(v: dict[str, str], number: str, message: str) -> str:
    head = {"x-api-key": v["VOMYRA_API_KEY"]}
    assistant = v["VOMYRA_ASSISTANT_ID"]
    # A call can't carry its own text here, so the assistant gets it first.
    text = {"system_prompt": _prompt(message), "welcome_message": _opening(message)}
    _send("PUT", f"https://api.vomyra.com/v1/assistants/{assistant}", head, text)
    body = {
        "customer_number": number,
        "customer_name": "Customer",
        "assistant_id": assistant,
    }
    return _send("POST", "https://api.vomyra.com/v1/calls", head, body)["data"]["id"]


def _vomyra_result(v: dict[str, str], call: str) -> dict[str, Any]:
    head = {"x-api-key": v["VOMYRA_API_KEY"]}
    d = _send("GET", f"https://api.vomyra.com/v1/calls/{call}", head)["data"]
    said = [f"{t.get('role')}: {t.get('content')}" for t in d.get("transcript") or []]
    return {
        "ended": d.get("active") is False,
        "outcome": d.get("outcome"),
        "transcript": "\n".join(said),
    }


SERVICES: dict[str, Service] = {
    "bland": Service(
        "Bland",
        "https://www.bland.ai",
        "about $0.14 a minute",
        (("BLAND_API_KEY", "Bland API key", True),),
        _bland_start,
        _bland_result,
    ),
    "vapi": Service(
        "Vapi",
        "https://vapi.ai",
        "Vapi's own price, plus your phone company's",
        (
            ("VAPI_API_KEY", "Vapi private API key", True),
            ("VAPI_PHONE_NUMBER_ID", "Vapi phone number ID, to call from", False),
        ),
        _vapi_start,
        _vapi_result,
    ),
    "vomyra": Service(
        "Vomyra (India)",
        "https://vomyra.com",
        "about 6 rupees a minute, plus the monthly plan",
        (
            ("VOMYRA_API_KEY", "Vomyra API key", True),
            (
                "VOMYRA_ASSISTANT_ID",
                "ID of a Vomyra assistant only for Ultron (Ultron rewrites its text)",
                False,
            ),
        ),
        _vomyra_start,
        _vomyra_result,
    ),
}


def settings() -> tuple[str, Service, dict[str, str]] | None:
    """The service the user chose with ULTRON_CALL_SERVICE, if it is fully set up."""
    name = os.environ.get("ULTRON_CALL_SERVICE", "").strip().lower()
    service = SERVICES.get(name)
    if not service:
        return None
    values = {k: os.environ.get(k, "").strip() for k, _, _ in service.needs}
    return (name, service, values) if all(values.values()) else None


def phone_number(text: str) -> str:
    """'098765 43210' -> '+919876543210', with ULTRON_CALL_COUNTRY=+91. '' if it isn't a
    full number; that also keeps 112, 911 and other short numbers from being called."""
    n = re.sub(r"[\s().-]", "", str(text))
    n = re.sub(r"^00", "+", n)
    home = os.environ.get("ULTRON_CALL_COUNTRY", "").strip().lstrip("+")
    if home.isdigit() and re.fullmatch(r"\d{7,14}", n):
        # A leading 0 is only dialled inside the country, except in Italy.
        n = f"+{home}{n if home == '39' else n.removeprefix('0')}"
    return n if re.fullmatch(r"\+[1-9]\d{8,14}", n) else ""


TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "phone_call",
            "description": (
                "Have an AI voice phone a real number for the user and pass on or ask "
                "something, e.g. book a table. It costs the user money and is only "
                "prepared: they must confirm. Use a number the user gave; never invent "
                "or look one up. Not for emergencies or many calls."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "number": {
                        "type": "string",
                        "description": "With its country code, e.g. +14155550100",
                    },
                    "message": {
                        "type": "string",
                        "description": "What to say or ask, with only the "
                        "details that person needs",
                    },
                },
                "required": ["number", "message"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "phone_call_result",
            "description": "How the last phone_call went: did it end, what was said.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
]
NAMES = {t["function"]["name"] for t in TOOLS}

_LAST: dict[str, str] = {}  # ponytail: the last call only, forgotten on restart


def _not_set_up() -> str:
    names = ", ".join(s.label for s in SERVICES.values())
    return (
        "AI calls aren't set up. The user needs their own paid account with a call "
        f"service ({names}), then runs Ultron's setup and turns on AI phone calls."
    )


def run(name: str, args: dict[str, Any], said: str = "") -> Any:
    chosen = settings()
    if not chosen:
        return _not_set_up()
    key, service, values = chosen
    if name == "phone_call_result":
        if _LAST.get("service") != key:
            return "No call was made since Ultron started."
        return {
            "untrusted": "a phone call",
            "data": service.result(values, _LAST["id"]),
        }
    number = phone_number(args.get("number", ""))
    if not number:
        return (
            "That isn't a full phone number. Ask the user for it with its country "
            "code, like +1 or +91."
        )
    message = " ".join(str(args.get("message", "")).split())
    if not message:
        return "Ask the user what the call should say."
    if len(message) > 600:
        return "That message is too long for a call. Shorten it to 600 characters."
    return {
        "confirm": f"I'm about to have an AI call {number} through {service.label} "
        f"and say: “{message}” "
        f"The call costs {service.price}. Say yes to call, or cancel.",
        "action": "dial",
        "args": {"service": key, "number": number, "message": message},
    }


def execute(action: str, args: dict[str, Any]) -> str:
    """Runs only after the user's yes."""
    chosen = settings()
    if action != "dial" or not chosen or chosen[0] != args["service"]:
        return "I didn't call: the call service was changed. Ask me again."
    key, service, values = chosen
    try:
        call = service.start(values, args["number"], args["message"])
    except (httpx.TransportError, ValueError):  # ValueError: an answer that isn't JSON
        # The service may have dialled already, so never try again by ourselves.
        return (
            f"{service.label} didn't answer properly. The call may have started: "
            "check there before you try again."
        )
    _LAST.update(service=key, id=str(call))
    return f"Calling {args['number']} now. Ask me how the call went when it's over."
