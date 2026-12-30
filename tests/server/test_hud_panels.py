"""Settings -> Sidebars: the data route for the opt-in panels."""

from fastapi import FastAPI
from fastapi.testclient import TestClient

from ultron.server import assistant_tools, hud_panels
from ultron.server import ultron_brain as b


def _web(monkeypatch):
    calls = []
    monkeypatch.setattr(b, "_check", lambda *a, **k: calls.append(k))
    app = FastAPI()
    app.include_router(b.ultron_router)
    return TestClient(app), calls


def test_reminders_come_from_the_reminder_tool(monkeypatch):
    seen = []

    def run(name, args, said):
        seen.append((name, args, said))
        return {"reminders": [{"id": 1, "when": "today 17:00", "text": "call mum"}]}

    monkeypatch.setattr(assistant_tools, "run", run)
    web, calls = _web(monkeypatch)
    got = web.get("/v1/ultron/panel/reminders")
    assert got.status_code == 200
    assert got.json()["reminders"][0]["text"] == "call mum"
    assert seen == [("list_reminders", {}, "")]  # read-only: listing, never setting
    assert calls == [{}]  # the same guard as the other read routes


def test_an_unknown_panel_is_404(monkeypatch):
    web, _ = _web(monkeypatch)
    for name in ("project", "..%2F..%2Fetc", "weather"):
        assert web.get(f"/v1/ultron/panel/{name}").status_code == 404


def test_a_failing_panel_says_so_without_the_exception(monkeypatch):
    def boom(*a):
        raise RuntimeError("C:\\secret\\path.db is locked")

    monkeypatch.setattr(assistant_tools, "run", boom)
    got = hud_panels.panel("reminders")
    assert got["reminders"] == [] and "secret" not in got["error"]


def test_the_route_refuses_foreign_pages():
    app = FastAPI()
    app.include_router(b.ultron_router)
    web = TestClient(app)
    got = web.get(
        "/v1/ultron/panel/reminders", headers={"origin": "https://evil.example"}
    )
    assert got.status_code == 403
