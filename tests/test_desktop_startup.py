"""The desktop app starts even when a service can't: it says why instead of hanging."""

from __future__ import annotations

import logging
import types

import pytest

from tests.clock_fakes import own_clock

ultron_desktop = pytest.importorskip("ultron.ultron_desktop")


class FakeProc:
    def __init__(self, cmd, exit_code=None):
        self.cmd, self.pid, self.returncode = cmd, 1, exit_code

    def poll(self):
        return self.returncode

    def terminate(self):
        self.returncode = -15


@pytest.fixture
def services(monkeypatch, tmp_path):
    """Fake ports and processes: a started server's port opens unless told not to."""
    state = {"spawned": [], "server_exit": None, "server_opens": True, "omni_up": False}

    def popen(cmd, **kw):
        if state.get("fail") and state["fail"] in " ".join(cmd):
            raise FileNotFoundError(2, "The system cannot find the file specified")
        is_server = "serve" in cmd
        proc = FakeProc(cmd, state["server_exit"] if is_server else None)
        state["spawned"].append(cmd)
        return proc

    def port_open(port):
        if port == 20128:  # OmniRoute: up once launched, or already running
            return state["omni_up"] or any("--no-open" in c for c in state["spawned"])
        server_started = any("serve" in c for c in state["spawned"])
        return port == 8000 and server_started and state["server_opens"]

    monkeypatch.setattr(ultron_desktop, "HOME_DIR", tmp_path)
    monkeypatch.setattr(ultron_desktop.subprocess, "Popen", popen)
    monkeypatch.setattr(ultron_desktop, "_port_open", port_open)
    monkeypatch.setattr(ultron_desktop, "_is_hud", lambda port: False)
    monkeypatch.setattr(ultron_desktop, "_pick_port", lambda first, ours, env: first)
    own_clock(monkeypatch, ultron_desktop, sleep=lambda s: None)
    monkeypatch.setattr(ultron_desktop, "_uses_local_omniroute", lambda: True)
    monkeypatch.setattr(ultron_desktop, "_CHILDREN", [])
    return state


def _spawned(state, word):
    return [c for c in state["spawned"] if any(word in part for part in c)]


def test_missing_omniroute_is_a_warning_not_a_crash(services, monkeypatch, caplog):
    monkeypatch.setattr(ultron_desktop, "_omniroute_cmd", lambda: None)
    with caplog.at_level(logging.WARNING, logger="ultron.desktop"):
        problems = ultron_desktop.ensure_services()
    assert problems == ["No cloud brain set up: answering from the local model"]
    assert "OmniRoute isn't installed" in caplog.text
    assert not _spawned(services, "omniroute")
    assert _spawned(services, "serve") and _spawned(services, "gui")


def test_installed_omniroute_is_started(services, monkeypatch):
    monkeypatch.setattr(ultron_desktop, "_omniroute_cmd", lambda: "omniroute.cmd")
    assert ultron_desktop.ensure_services() == []
    assert services["spawned"][0] == ["omniroute.cmd", "--no-open"]


def test_running_omniroute_is_not_started_again(services, monkeypatch):
    monkeypatch.setattr(ultron_desktop, "_omniroute_cmd", lambda: "omniroute.cmd")
    services["omni_up"] = True
    assert ultron_desktop.ensure_services() == []
    assert not _spawned(services, "omniroute")


def test_omniroute_that_wont_launch_is_skipped(services, monkeypatch):
    monkeypatch.setattr(ultron_desktop, "_omniroute_cmd", lambda: "omniroute.cmd")
    services["fail"] = "omniroute"
    problems = ultron_desktop.ensure_services()
    assert problems == ["OmniRoute didn't start: answering from the local model"]
    assert _spawned(services, "serve")  # the rest still starts


def test_server_that_wont_launch_is_reported(services, monkeypatch, caplog):
    monkeypatch.setattr(ultron_desktop, "_uses_local_omniroute", lambda: False)
    services["fail"] = "ultron.cli"
    with caplog.at_level(logging.ERROR, logger="ultron.desktop"):
        problems = ultron_desktop.ensure_services()
    assert problems == ["The Ultron server didn't start"]
    assert "Could not start the Ultron server" in caplog.text


def test_server_that_exits_is_reported_at_once(services, monkeypatch):
    monkeypatch.setattr(ultron_desktop, "_uses_local_omniroute", lambda: False)
    services.update(server_exit=1, server_opens=False)
    problems = ultron_desktop.ensure_services()
    assert problems == ["The Ultron server stopped while starting"]


def test_every_state_has_a_colour_tip_and_orb_look():
    app = ultron_desktop.UltronApp
    assert set(app.COLORS) == set(app.TIPS) == set(ultron_desktop.Widget.ALPHA)


def test_omniroute_cmd_is_npms_launcher_or_on_path(tmp_path, monkeypatch):
    (tmp_path / "npm").mkdir()
    launcher_path = tmp_path / "npm" / "omniroute.cmd"
    launcher_path.write_text("")
    monkeypatch.setenv("APPDATA", str(tmp_path))
    assert ultron_desktop._omniroute_cmd() == str(launcher_path)
    monkeypatch.delenv("APPDATA")
    monkeypatch.setattr(ultron_desktop.shutil, "which", lambda name: None)
    assert ultron_desktop._omniroute_cmd() is None


def test_window_that_wont_launch_is_reported(services, monkeypatch):
    monkeypatch.setattr(ultron_desktop, "_uses_local_omniroute", lambda: False)
    services["fail"] = " gui"
    assert ultron_desktop.ensure_services() == ["The Ultron window (HUD) didn't start"]


def test_server_that_never_opens_its_port_is_reported(services, monkeypatch):
    monkeypatch.setattr(ultron_desktop, "_uses_local_omniroute", lambda: False)
    services["server_opens"] = False
    problems = ultron_desktop.ensure_services()
    assert problems == ["The Ultron server didn't come up within 3 minutes"]


def test_omniroute_that_never_opens_its_port_is_reported(services, monkeypatch):
    monkeypatch.setattr(ultron_desktop, "_omniroute_cmd", lambda: "omniroute.cmd")
    real_port_open = ultron_desktop._port_open
    monkeypatch.setattr(
        ultron_desktop,
        "_port_open",
        lambda port: port != 20128 and real_port_open(port),
    )
    problems = ultron_desktop.ensure_services()
    assert problems == ["OmniRoute didn't come up within 3 minutes"]


def test_services_know_their_tray(services, monkeypatch):
    """Each service gets the tray's pid, so it ends with the tray (parent_watch)."""
    envs = []
    popen = ultron_desktop.subprocess.Popen

    def spy(cmd, **kw):
        envs.append(kw.get("env") or {})
        return popen(cmd, **kw)

    monkeypatch.setattr(ultron_desktop.subprocess, "Popen", spy)
    monkeypatch.setattr(ultron_desktop, "_uses_local_omniroute", lambda: False)
    ultron_desktop.ensure_services()
    assert envs and all(
        e.get("ULTRON_PARENT_PID") == str(ultron_desktop.os.getpid()) for e in envs
    )


class FakeApp:
    """What UltronApp._boot uses: its state, notifications, ears and mouth."""

    def __init__(self):
        self.states, self.notes, self.spoken = [], [], []
        self.server_monitor = type("Monitor", (), {"run": lambda self: None})()
        self.ears = type("Ears", (), {"run": lambda self: None})()
        self.mouth = type(
            "Mouth", (), {"say": lambda _, text: self.spoken.append(text)}
        )()

    def set_state(self, state):
        self.states.append(state)

    def notify(self, text):
        self.notes.append(text)

    def _events(self):
        pass


@pytest.fixture
def boot(monkeypatch):
    """UltronApp._boot on a FakeApp, with services and threads faked."""
    state = {"problems": [], "server_up": True, "started_threads": []}

    def ensure_services():
        if isinstance(state["problems"], Exception):
            raise state["problems"]
        return state["problems"]

    class FakeThread:
        def __init__(self, target, daemon, name):
            self.name = name

        def start(self):
            state["started_threads"].append(self.name)

    monkeypatch.setattr(ultron_desktop, "API", "http://127.0.0.1:8000")
    monkeypatch.setattr(ultron_desktop, "ensure_services", ensure_services)
    monkeypatch.setattr(ultron_desktop, "_port_open", lambda port: state["server_up"])
    monkeypatch.setattr(ultron_desktop.threading, "Thread", FakeThread)
    app = FakeApp()
    state["run"] = lambda: ultron_desktop.UltronApp._boot(app)
    state["app"] = app
    return state


def test_boot_goes_online_when_the_server_is_up(boot):
    boot["run"]()
    app = boot["app"]
    assert app.states == ["starting", "idle"] and app.notes == []
    assert boot["started_threads"] == [
        "ultron-server-monitor",
        "ultron-events",
        "ultron-ears",
    ]
    assert app.spoken == ["Ultron online."]


def test_boot_goes_online_and_says_what_is_missing(boot):
    boot["problems"] = ["No cloud brain set up: answering from the local model"]
    boot["run"]()
    assert boot["app"].states[-1] == "idle"
    assert boot["app"].notes == [
        "No cloud brain set up: answering from the local model."
    ]


def test_boot_without_a_server_stays_in_the_tray_and_says_why(boot, caplog):
    boot.update(problems=["The Ultron server didn't start"], server_up=False)
    with caplog.at_level(logging.ERROR, logger="ultron.desktop"):
        boot["run"]()
    app = boot["app"]
    assert app.states == ["starting", "failed"]
    assert app.notes == ["The Ultron server didn't start. Details are in desktop.log."]
    assert boot["started_threads"] == [] and app.spoken == []  # not listening
    assert "Ultron isn't running: The Ultron server didn't start" in caplog.text


def test_boot_survives_an_error_while_starting_services(boot):
    boot.update(problems=RuntimeError("boom"), server_up=False)
    boot["run"]()
    assert boot["app"].states[-1] == "failed"
    assert boot["app"].notes == [
        "Ultron couldn't start its services. Details are in desktop.log."
    ]


def test_boot_without_a_server_or_a_reason(boot):
    boot["server_up"] = False
    boot["run"]()
    assert boot["app"].notes == [
        "The Ultron server isn't running. Details are in desktop.log."
    ]


def test_a_failed_notification_is_only_logged():
    class BrokenIcon:
        def notify(self, text, title):
            raise OSError("no notification area")

    app = type("App", (), {"icon": BrokenIcon()})()
    ultron_desktop.UltronApp.notify(app, "hello")  # no error


def test_the_failed_orb_uses_the_error_look():
    pytest.importorskip("PIL")
    frames = ultron_desktop.orb_frames("failed", 16)
    assert frames and frames[0].size == (16, 16)


# -- the tray keeps its server running ------------------------------------------------


@pytest.fixture
def server_monitor(services, monkeypatch):
    """A ServerMonitor over a fake server: health and restarts are scripted."""
    monkeypatch.setattr(ultron_desktop, "_uses_local_omniroute", lambda: False)
    ultron_desktop.ensure_services()
    state = {"healthy": True, "ended": [], "stopped": 0, "comes_back": True}
    monitor = ultron_desktop.ServerMonitor(FakeApp())
    monkeypatch.setattr(monitor, "healthy", lambda: state["healthy"])
    monkeypatch.setattr(ultron_desktop, "_end_server", state["ended"].append)
    monkeypatch.setattr(
        ultron_desktop,
        "stop_server",
        lambda: state.update(stopped=state["stopped"] + 1),
    )
    monkeypatch.setattr(monitor, "_answers", lambda proc, port: state["comes_back"])
    return monitor, state


def _servers(services):
    return sum("serve" in cmd for cmd in services["spawned"])


def test_a_healthy_server_is_left_alone(server_monitor, services):
    monitor, _ = server_monitor
    for _ in range(10):
        monitor.check()
    assert _servers(services) == 1 and not monitor.app.notes


def test_a_deaf_server_is_restarted_after_about_30_s(server_monitor, services):
    monitor, state = server_monitor
    old = ultron_desktop._SERVER["proc"]
    state["healthy"] = False
    for _ in range(monitor.FAILS - 1):
        monitor.check()
    assert _servers(services) == 1  # not yet: a slow moment isn't a dead server
    monitor.check()
    assert _servers(services) == 2
    assert state["ended"] == [old]  # the deaf one is ended, alive or not
    assert monitor.app.states[-1] == "idle"
    assert "restarting" in monitor.app.notes[0] and "back" in monitor.app.notes[-1]


def test_a_server_that_exits_is_restarted_at_once(server_monitor, services):
    monitor, _ = server_monitor
    ultron_desktop._SERVER["proc"].returncode = 1
    monitor.check()
    assert _servers(services) == 2


def test_gives_up_after_two_failed_restarts_until_asked(
    server_monitor, services, monkeypatch
):
    monitor, state = server_monitor
    state.update(healthy=False, comes_back=False)
    services["server_exit"] = 1  # every restarted server exits too
    ultron_desktop._SERVER["proc"].returncode = 1
    monitor.check()
    assert not monitor.gave_up and monitor.app.states[-1] == "starting"
    monitor.check()
    assert monitor.gave_up and monitor.app.states[-1] == "failed"
    monitor.check()
    assert _servers(services) == 3  # no more tries on its own
    started = []
    monkeypatch.setattr(
        ultron_desktop.threading,
        "Thread",
        lambda target, args, **kw: types.SimpleNamespace(
            start=lambda: started.append(target(*args))
        ),
    )
    state["comes_back"] = True
    monitor.restart_now()  # the tray's "Restart server"
    assert (
        started == [True] and not monitor.gave_up and monitor.app.states[-1] == "idle"
    )


def test_someone_elses_server_is_only_reported(server_monitor, services):
    monitor, state = server_monitor
    ultron_desktop._SERVER["proc"] = None
    state["healthy"] = False
    for _ in range(monitor.FAILS * 2):
        monitor.check()
    assert _servers(services) == 1 and not state["ended"] and not state["stopped"]
    assert len(monitor.app.notes) == 1  # said once


# -- no watchdog: restart starts a fresh copy, a crash stays stopped -----------------


def test_there_is_no_watchdog():
    assert not hasattr(ultron_desktop, "watchdog")


def test_restart_starts_a_copy_that_waits_for_this_one(monkeypatch):
    started = []
    monkeypatch.setattr(
        ultron_desktop.subprocess, "Popen", lambda cmd, **kw: started.append(cmd)
    )
    monkeypatch.setattr(ultron_desktop.sys, "argv", ["x", "--after", "7", "--open"])
    ultron_desktop.start_successor()
    (cmd,) = started
    assert cmd[-2:] == ["--after", str(ultron_desktop.os.getpid())]
    assert "--open" not in cmd and "7" not in cmd


def test_running_marker(tmp_path, monkeypatch):
    monkeypatch.setattr(ultron_desktop, "RUNNING", tmp_path / "desktop.running")
    ultron_desktop.mark_running()
    data = ultron_desktop.json.loads(ultron_desktop.RUNNING.read_text("utf-8"))
    assert data["pid"] == ultron_desktop.os.getpid()
    ultron_desktop.clear_running()
    assert not ultron_desktop.RUNNING.exists()


def test_new_copy_waits_for_the_old_one(monkeypatch):
    waited = []
    monkeypatch.setattr(ultron_desktop, "wait_for", waited.append)
    monkeypatch.setattr(ultron_desktop.sys, "argv", ["x", "--after", "1234"])
    monkeypatch.setattr(ultron_desktop, "HOME_DIR", ultron_desktop.HOME_DIR)
    monkeypatch.setattr(ultron_desktop.logging, "basicConfig", lambda **kw: None)
    # Stop right after the wait: the single-copy check says another copy runs.
    monkeypatch.setattr(ultron_desktop, "already_running", lambda: True)
    ultron_desktop.main()
    assert waited == [1234]


def test_waiting_for_a_finished_copy_returns_at_once():
    ultron_desktop.wait_for(999999999, timeout=1)  # no such process: no error, no wait


# -- only Ultron's own processes are stopped ------------------------------------------


class FakeServerProcess:
    """A psutil.Process stand-in that records terminate()."""

    def __init__(self, command_line, child_processes=()):
        self.command_line = command_line
        self.child_processes = list(child_processes)
        self.is_terminated = False

    def cmdline(self):
        return self.command_line

    def children(self, recursive=False):
        return self.child_processes

    def terminate(self):
        self.is_terminated = True


def test_ending_the_server_leaves_programs_it_opened(monkeypatch):
    """An editor opened on a folder named like Ultron is not the server."""
    import psutil

    server_arguments = ["-m", "ultron.cli", "serve", "--port", "8000"]
    real_python = FakeServerProcess([r"C:\Python313\python.exe", *server_arguments])
    editor = FakeServerProcess([r"C:\VS Code\code.exe", r"C:\code\ultron-notes"])
    venv_launcher = FakeServerProcess(
        [r"E:\Ultron\.venv\Scripts\python.exe", *server_arguments],
        [real_python, editor],
    )
    monkeypatch.setattr(psutil, "Process", lambda pid: venv_launcher)
    monkeypatch.setattr(psutil, "wait_procs", lambda processes, timeout: ([], []))
    ultron_desktop._end_server(FakeProc(["python.exe", *server_arguments]))
    assert venv_launcher.is_terminated and real_python.is_terminated
    assert not editor.is_terminated


def test_started_services_are_recorded_for_the_next_start(services, monkeypatch):
    from ultron import service_registry

    recorded_services = []
    monkeypatch.setattr(
        service_registry,
        "record_service",
        lambda path, name, pid, root: recorded_services.append((path.name, name, root)),
    )
    monkeypatch.setattr(ultron_desktop, "_uses_local_omniroute", lambda: False)
    ultron_desktop.ensure_services()
    assert (
        service_registry.REGISTRY_FILE_NAME,
        "the Ultron server",
        ultron_desktop.ROOT,
    ) in recorded_services


def test_quit_leaves_programs_the_server_opened(services, monkeypatch):
    """Quit ends the server alone; the window's own children (Vite) still go."""
    import psutil

    monkeypatch.setattr(ultron_desktop, "_uses_local_omniroute", lambda: False)
    ultron_desktop.ensure_services()
    ended_servers = []
    monkeypatch.setattr(ultron_desktop, "_end_server", ended_servers.append)
    vite = FakeServerProcess(["node", "vite.js"])
    window = FakeServerProcess(["python.exe", "-m", "ultron.cli", "gui"], [vite])
    monkeypatch.setattr(psutil, "Process", lambda pid: window)
    ultron_desktop.stop_services()
    assert ended_servers == [ultron_desktop._SERVER["proc"]]
    assert vite.is_terminated


# -- signing out or shutting down Windows is no crash ---------------------------------


@pytest.fixture
def session_end_handlers(tmp_path, monkeypatch):
    """The tray icon's window-message handlers, with the session-end ones added."""
    monkeypatch.setattr(ultron_desktop, "IS_WIN", True)
    monkeypatch.setattr(ultron_desktop, "RUNNING", tmp_path / "desktop.running")
    tray_icon = type("TrayIcon", (), {"_message_handlers": {}})()
    ultron_desktop.clear_running_at_session_end(tray_icon)
    ultron_desktop.mark_running()
    return tray_icon._message_handlers


def test_the_end_of_the_windows_session_clears_the_marker(session_end_handlers):
    query_end_session = session_end_handlers[ultron_desktop.WM_QUERYENDSESSION]
    assert query_end_session(0, 0) == 1  # never holds up the shutdown
    session_end_handlers[ultron_desktop.WM_ENDSESSION](1, 0)
    assert not ultron_desktop.RUNNING.exists()


def test_a_cancelled_session_end_keeps_the_marker(session_end_handlers):
    session_end_handlers[ultron_desktop.WM_ENDSESSION](0, 0)  # another app said no
    assert ultron_desktop.RUNNING.exists()


def test_session_end_needs_the_windows_tray(monkeypatch):
    monkeypatch.setattr(ultron_desktop, "IS_WIN", False)
    tray_icon = type("TrayIcon", (), {"_message_handlers": {}})()
    ultron_desktop.clear_running_at_session_end(tray_icon)
    assert tray_icon._message_handlers == {}
