"""After a crash, only the services this install's tray started are stopped."""

from __future__ import annotations

import subprocess
import sys

import psutil
import pytest

from ultron import service_registry

INSTALL_ROOT = service_registry.Path("E:/Ultron")
OTHER_INSTALL_ROOT = service_registry.Path("D:/Another Ultron")


@pytest.fixture
def started_processes():
    """Start real, idle Python processes; each is killed when the test ends."""
    running_processes: list[subprocess.Popen] = []

    def start_process(*arguments: str) -> subprocess.Popen:
        idle_code = "import time; time.sleep(60)"
        process = subprocess.Popen([sys.executable, "-c", idle_code, *arguments])
        running_processes.append(process)
        return process

    yield start_process
    for process in running_processes:
        try:  # a venv's python.exe runs the real Python as a child: end both
            processes_to_kill = service_registry.service_processes(
                psutil.Process(process.pid)
            )
        except psutil.Error:
            processes_to_kill = []
        for process_to_kill in processes_to_kill:
            try:
                process_to_kill.kill()
            except psutil.Error:
                pass
        process.wait(10)


@pytest.fixture
def registry_path(tmp_path):
    return tmp_path / service_registry.REGISTRY_FILE_NAME


def test_a_recorded_service_of_this_install_is_found(registry_path, started_processes):
    server = started_processes("serve")
    service_registry.start_registry(registry_path, 1234, INSTALL_ROOT)
    service_registry.record_service(registry_path, "server", server.pid, INSTALL_ROOT)
    found = service_registry.running_recorded_services(registry_path, INSTALL_ROOT)
    assert [process.pid for process in found] == [server.pid]


def test_another_installs_record_is_ignored(registry_path, started_processes):
    server = started_processes("serve")
    service_registry.record_service(
        registry_path, "server", server.pid, OTHER_INSTALL_ROOT
    )
    assert service_registry.running_recorded_services(registry_path, INSTALL_ROOT) == []


def test_a_reused_pid_is_not_the_recorded_service(registry_path, started_processes):
    """Windows gives a dead service's pid to a new process: its start time differs."""
    unrelated_program = started_processes()
    service_registry.record_service(
        registry_path, "server", unrelated_program.pid, INSTALL_ROOT
    )
    registry = service_registry.json.loads(registry_path.read_text("utf-8"))
    registry["services"][0]["start_time"] -= 3600  # recorded an hour earlier
    registry_path.write_text(service_registry.json.dumps(registry), "utf-8")
    assert service_registry.running_recorded_services(registry_path, INSTALL_ROOT) == []
    assert service_registry.stop_recorded_services(registry_path, INSTALL_ROOT) == 0
    assert unrelated_program.poll() is None  # still running


def test_unrecorded_programs_are_never_stopped(registry_path, started_processes):
    """Command lines that the old text match took for Ultron's: never touched now."""
    dev_server = started_processes(
        "npm-cli.js", "run", "dev", "--", "--port", "3000", "--strictPort"
    )
    editor = started_processes("code.exe", "E:/Ultron/frontend/vite.config.ts")
    other_copy_server = started_processes("-m", "ultron.cli", "serve")
    server = started_processes("serve")
    service_registry.record_service(registry_path, "server", server.pid, INSTALL_ROOT)
    assert service_registry.stop_recorded_services(registry_path, INSTALL_ROOT) == 1
    assert server.wait(10) is not None
    for unrelated_program in (dev_server, editor, other_copy_server):
        assert unrelated_program.poll() is None
    assert not registry_path.exists()  # forgotten once stopped


def test_nothing_recorded_stops_nothing(registry_path):
    assert service_registry.stop_recorded_services(registry_path, INSTALL_ROOT) == 0


class FakeProcess:
    """A psutil.Process stand-in with a command line and direct children."""

    def __init__(self, command_line, child_processes=()):
        self.command_line = command_line
        self.child_processes = list(child_processes)

    def cmdline(self):
        return self.command_line

    def children(self, recursive=False):
        return self.child_processes


def test_service_processes_are_the_launcher_and_its_real_python_only():
    server_arguments = ["-m", "ultron.cli", "serve", "--port", "8000"]
    real_python = FakeProcess([r"C:\Python313\python.exe", *server_arguments])
    editor = FakeProcess([r"C:\VS Code\code.exe", r"C:\code\ultron-notes"])
    notepad = FakeProcess(["notepad.exe", r"C:\Users\me\ultron.txt"])
    venv_launcher = FakeProcess(
        [r"E:\Ultron\.venv\Scripts\python.exe", *server_arguments],
        [real_python, editor, notepad],
    )
    assert service_registry.service_processes(venv_launcher) == [
        real_python,
        venv_launcher,
    ]


def test_a_service_whose_children_cant_be_read_is_still_itself():
    class UnreadableProcess(FakeProcess):
        def children(self, recursive=False):
            raise psutil.AccessDenied(1)

    server = UnreadableProcess(["python.exe", "-m", "ultron.cli", "serve"])
    assert service_registry.service_processes(server) == [server]
