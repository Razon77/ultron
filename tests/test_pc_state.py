"""pc_state runs only the queries written in the file and never makes up an answer."""

import json
import subprocess
import sys
from types import SimpleNamespace

import pytest

from ultron.server import pc_state, ultron_brain


@pytest.fixture
def windows(monkeypatch):
    """A pretend PowerShell that remembers what it was asked."""
    asked = []

    def run(command, **kw):
        asked.append(command[-1])
        out = "Name    Free\r\n\r\nDisk C  12 GB\r\nme@example.com\r\n"
        return SimpleNamespace(stdout=out, stderr="", returncode=0)

    monkeypatch.setattr(subprocess, "run", run)
    monkeypatch.setattr(sys, "platform", "win32")
    return asked


def _ask(**args):
    return pc_state.run("pc_state", args, "")


def test_it_answers_with_what_windows_said(windows):
    got = _ask(topics=["disks"])
    assert "Disk C 12 GB" in got["data"]["disks"]
    assert "example.com" not in got["data"]["disks"]
    assert "Get-Volume" in windows[0]


def test_what_the_model_writes_is_never_run(windows):
    got = _ask(topics=["disks; Remove-Item C:\\"], find="$(calc)")
    assert got.startswith("No such topic") and not windows
    got = _ask(topics=["disks"], find="$(calc)")
    assert "calc" not in windows[0]
    assert got["data"]["disks"] == "no line with '$(calc)'"


def test_every_query_only_reads():
    first = [q.split()[0] for qs in pc_state._TOPICS.values() for q in qs]
    assert all(word.startswith("Get-") for word in first)


def test_a_question_windows_does_not_answer(windows, monkeypatch):
    def slow(*a, **k):
        raise subprocess.TimeoutExpired("powershell", 25)

    monkeypatch.setattr(subprocess, "run", slow)
    assert "could not be read" in _ask(topics=["general"])["data"]["general"]


def test_other_systems_say_so(monkeypatch):
    monkeypatch.setattr(sys, "platform", "linux")
    monkeypatch.setattr(subprocess, "run", lambda *a, **k: pytest.fail("ran"))
    assert _ask(topics=["disks"]) == "That works on Windows only so far."


def test_the_brain_offers_it_and_marks_the_answer_untrusted(windows):
    names = [t["function"]["name"] for t in ultron_brain._all_tools()]
    assert "pc_state" in names
    said = ultron_brain._run_tool("t", "pc_state", {"topics": ["disks"]}, "")
    assert "Disk C 12 GB" in said and "Windows" in said
    assert json.dumps("untrusted")[1:-1] in said.lower()
