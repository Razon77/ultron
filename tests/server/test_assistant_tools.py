"""Tests for assistant_tools reminder guard across languages (#352)."""

from __future__ import annotations

import sqlite3

import pytest

from ultron.server import assistant_tools


def _tmp_db(tmp_path):
    path = tmp_path / "ultron.db"
    con = sqlite3.connect(path)
    con.execute(
        "CREATE TABLE IF NOT EXISTS reminders "
        "(id INTEGER PRIMARY KEY, due REAL, text TEXT, done INTEGER DEFAULT 0)"
    )
    con.commit()
    return con


@pytest.mark.parametrize(
    "prompt",
    [
        "remind me at 9:40",
        "9시 40분에 알려 줘",
        "내일 아침 알림 설정해줘",
        "9時に知らせて",
        "提醒我九点开会",
        "recuérdame a las 9",
        "rappelle-moi demain",
        "erinnere mich um 9 Uhr",
        "напомни мне в 9:40",
    ],
)
def test_set_reminder_allows_multilingual_requests(tmp_path, monkeypatch, prompt):
    monkeypatch.setattr(assistant_tools, "db", lambda: _tmp_db(tmp_path))
    res = assistant_tools.run(
        "set_reminder",
        {"text": "check oven", "in_minutes": 10},
        prompt,
    )
    assert isinstance(res, str)
    assert res.startswith("Reminder set for ")


@pytest.mark.parametrize("prompt", ["open google", "what is the weather"])
def test_set_reminder_rejects_unrelated_requests(tmp_path, monkeypatch, prompt):
    monkeypatch.setattr(assistant_tools, "db", lambda: _tmp_db(tmp_path))
    res = assistant_tools.run(
        "set_reminder",
        {"text": "check oven", "in_minutes": 10},
        prompt,
    )
    assert isinstance(res, str)
    assert res.startswith("Only set reminders the user asked for.")
