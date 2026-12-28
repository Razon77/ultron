"""The services an Ultron tray started, so a later start stops only those.

The tray records each service it starts (the server, the window) with its pid, its
start time and this install's folder. After a crash, ``Start Ultron.cmd`` stops a
recorded process only when its pid still belongs to the same process (same start
time) and the record comes from this install. Other programs are never matched by
their command line, so another project's dev server or an editor open on Ultron's
files is never stopped.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path

logger = logging.getLogger(__name__)

REGISTRY_FILE_NAME = "desktop-services.json"
# Start times are read from the OS as floats; allow for rounding between reads.
START_TIME_TOLERANCE_S = 1.0


def _process_start_time(pid: int) -> float | None:
    """When the process started, or None when there's no such process."""
    import psutil

    try:
        return psutil.Process(pid).create_time()
    except psutil.Error:
        return None


def _read_registry(registry_path: Path) -> dict:
    try:
        registry = json.loads(registry_path.read_text("utf-8"))
    except (OSError, ValueError):
        return {}
    return registry if isinstance(registry, dict) else {}


def start_registry(registry_path: Path, tray_pid: int, install_root: Path) -> None:
    """A new tray: forget the services of an earlier run (already stopped by then)."""
    registry = {"tray_pid": tray_pid, "install_root": str(install_root), "services": []}
    try:
        registry_path.write_text(json.dumps(registry), "utf-8")
    except OSError:
        logger.warning("Couldn't write %s", registry_path)


def record_service(
    registry_path: Path, service_name: str, pid: int, install_root: Path
) -> None:
    """Add a service this tray started. Without a readable start time the process
    can't be told apart from a later one with the same pid, so it isn't recorded."""
    start_time = _process_start_time(pid)
    if start_time is None:
        return
    registry = _read_registry(registry_path)
    if registry.get("install_root") != str(install_root):
        registry = {"install_root": str(install_root), "services": []}
    recorded_services = registry.get("services")
    if not isinstance(recorded_services, list):
        recorded_services = []
    recorded_services.append(
        {"name": service_name, "pid": pid, "start_time": start_time}
    )
    registry["services"] = recorded_services
    try:
        registry_path.write_text(json.dumps(registry), "utf-8")
    except OSError:
        logger.warning("Couldn't write %s", registry_path)


def running_recorded_services(registry_path: Path, install_root: Path) -> list:
    """The recorded services of this install that still run: same pid, same start
    time. A pid Windows has given to another process since is left out."""
    import psutil

    registry = _read_registry(registry_path)
    if registry.get("install_root") != str(install_root):
        return []
    running_processes = []
    for service in registry.get("services") or []:
        if not isinstance(service, dict):
            continue
        pid, recorded_start = service.get("pid"), service.get("start_time")
        if type(pid) is not int or not isinstance(recorded_start, (int, float)):
            continue
        current_start = _process_start_time(pid)
        if current_start is None:
            continue
        if abs(current_start - recorded_start) > START_TIME_TOLERANCE_S:
            continue
        try:
            running_processes.append(psutil.Process(pid))
        except psutil.Error:
            continue
    return running_processes


def clear_registry(registry_path: Path) -> None:
    try:
        registry_path.unlink(missing_ok=True)
    except OSError:
        pass


def service_processes(service_process) -> list:  # noqa: ANN001
    """The service and the real Python under it, never other programs it started.

    On Windows a venv's python.exe is a small launcher that runs the real Python as
    its child with the same arguments. That child is part of the service; any other
    child (an editor or app opened for the user) is not, even when its command line
    mentions Ultron."""
    import psutil

    processes = [service_process]
    try:
        service_arguments = service_process.cmdline()[1:]
        for child_process in service_process.children():
            try:
                if child_process.cmdline()[1:] == service_arguments:
                    processes.insert(0, child_process)
            except psutil.Error:
                continue
    except psutil.Error:
        pass
    return processes


def stop_recorded_services(registry_path: Path, install_root: Path) -> int:
    """Stop the recorded services of this install that still run (see
    service_processes). Returns how many services were stopped."""
    import psutil

    recorded_processes = running_recorded_services(registry_path, install_root)
    stopped_processes = []
    for recorded_process in recorded_processes:
        stopped_processes += service_processes(recorded_process)
    for stopped_process in stopped_processes:
        try:
            stopped_process.terminate()
        except psutil.Error:
            pass
    psutil.wait_procs(stopped_processes, timeout=10)
    clear_registry(registry_path)
    return len(recorded_processes)
