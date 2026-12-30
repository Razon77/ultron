"""What Windows knows about this PC, live and read-only.

The model picks topics; every query is written here, so nothing it writes is ever run.
"""

from __future__ import annotations

import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from typing import Any

# Topic -> the queries that answer it.
_TOPICS: dict[str, list[str]] = {
    "general": [
        "Get-CimInstance Win32_OperatingSystem | Select-Object Caption,BuildNumber,LastBootUpTime,LocalDateTime,"
        "@{n='FreeRamGB';e={[math]::Round($_.FreePhysicalMemory/1MB,1)}},"
        "@{n='TotalRamGB';e={[math]::Round($_.TotalVisibleMemorySize/1MB,1)}}",
        "Get-CimInstance Win32_Processor | Select-Object Name,LoadPercentage",
        "Get-CimInstance Win32_ComputerSystem | Select-Object Name,Manufacturer,Model",
    ],
    "programs": [
        "Get-Process | Group-Object Name | Select-Object Name,Count,"
        "@{n='RamMB';e={[math]::Round(($_.Group | Measure-Object WorkingSet64 -Sum).Sum/1MB)}} | "
        "Sort-Object RamMB -Descending"
    ],
    "disks": [
        "Get-Volume | Where-Object DriveLetter | Select-Object DriveLetter,FileSystemLabel,HealthStatus,"
        "@{n='FreeGB';e={[math]::Round($_.SizeRemaining/1GB,1)}},@{n='SizeGB';e={[math]::Round($_.Size/1GB,1)}}",
        "Get-PhysicalDisk | Select-Object FriendlyName,MediaType,HealthStatus",
    ],
    "network": [
        "Get-NetConnectionProfile | Select-Object Name,InterfaceAlias,IPv4Connectivity",
        "Get-NetAdapter | Select-Object Name,Status,LinkSpeed",
        "Get-NetIPAddress -AddressFamily IPv4 | Select-Object InterfaceAlias,IPAddress",
    ],
    "devices": [
        "Get-PnpDevice -PresentOnly | Where-Object {$_.Class -in 'Bluetooth','AudioEndpoint','Camera','Image',"
        "'Monitor','Mouse','Keyboard','DiskDrive','Display','WPD'} | Sort-Object Class | "
        "Select-Object Class,FriendlyName,Status",
        # A paired device is listed as present even when it is switched off.
        "Get-PnpDevice -Class Bluetooth -PresentOnly | Where-Object InstanceId -like 'BTHENUM\\DEV_*' | "
        "Select-Object @{n='BluetoothPaired';e={$_.FriendlyName}},@{n='ConnectedNow';e={($_ | "
        "Get-PnpDeviceProperty -KeyName '{83DA6326-97A6-4088-9453-A1923F573B29} 15').Data}}",
    ],
    "printers": ["Get-Printer | Select-Object Name,PrinterStatus,JobCount"],
    "screen": [
        "Get-CimInstance Win32_VideoController | Select-Object Name,CurrentHorizontalResolution,"
        "CurrentVerticalResolution,CurrentRefreshRate,DriverVersion",
        "Get-ItemProperty 'HKCU:\\Control Panel\\Desktop\\WindowMetrics' | "
        "Select-Object @{n='ScalePercent';e={[math]::Round($_.AppliedDPI/96*100)}}",
    ],
    "updates": [
        "Get-HotFix | Sort-Object InstalledOn -Descending | Select-Object -First 8 HotFixID,Description,InstalledOn"
    ],
    "errors": [
        "Get-WinEvent -FilterHashtable @{LogName='System','Application';Level=1,2;StartTime=(Get-Date).AddDays(-1)} "
        "-MaxEvents 15 | Select-Object TimeCreated,ProviderName,@{n='What';e={($_.Message -split '\\n')[0]}}"
    ],
    "services": [
        "Get-Service | Sort-Object Status -Descending | Select-Object Status,DisplayName"
    ],
    "installed_apps": ["Get-StartApps | Select-Object Name"],
    "scheduled_tasks": [
        "Get-ScheduledTask -TaskPath '\\' | Select-Object TaskName,State,"
        "@{n='Next';e={($_ | Get-ScheduledTaskInfo).NextRunTime}}"
    ],
    "security": [
        "Get-MpComputerStatus | Select-Object AntivirusEnabled,RealTimeProtectionEnabled,AntivirusSignatureLastUpdated",
        "Get-NetFirewallProfile | Select-Object Name,Enabled",
    ],
}

TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "pc_state",
            "description": "Read live facts about this PC from Windows: general (processor and memory use, "
            "uptime, model), programs (what runs, how much memory), disks, "
            "network (Wi-Fi, IP, speed), devices (Bluetooth, sound, camera, mouse), printers, screen, "
            "updates, errors (last day), services, installed_apps, scheduled_tasks, security. "
            "Windows only. system_status is quicker for processor, memory and disk alone.",
            "parameters": {
                "type": "object",
                "properties": {
                    "topics": {
                        "type": "array",
                        "items": {"type": "string", "enum": list(_TOPICS)},
                    },
                    "find": {
                        "type": "string",
                        "description": "Only lines with this word, e.g. a program's name",
                    },
                },
                "required": ["topics"],
            },
        },
    }
]
NAMES = {"pc_state"}
NOTE = "If the exact thing asked is not written here, say so; don't estimate."


def _read(topic: str) -> str:
    query = "$ProgressPreference='SilentlyContinue';[Console]::OutputEncoding=[Text.Encoding]::UTF8;"
    query += ";".join(f"({q} | Out-String -Width 170)" for q in _TOPICS[topic])
    try:
        done = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", query],
            capture_output=True,
            encoding="utf-8",
            errors="replace",
            timeout=25,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except (OSError, subprocess.TimeoutExpired):
        return "could not be read; say so, don't guess"
    out = re.sub(r"\S+@\S+\.\w+", "(e-mail address)", done.stdout)
    lines = [" ".join(line.split()) for line in out.splitlines()]
    return "\n".join(line for line in lines if line) or "nothing found; don't guess"


def run(name: str, args: dict[str, Any], said: str) -> Any:
    if sys.platform != "win32":
        return "That works on Windows only so far."
    asked = args.get("topics")
    asked = [asked] if isinstance(asked, str) else asked or ["general"]
    topics = [t for t in dict.fromkeys(asked) if t in _TOPICS][:4]
    if not topics:
        return f"No such topic. There are: {', '.join(_TOPICS)}."
    with ThreadPoolExecutor(4) as pool:
        got = dict(zip(topics, pool.map(_read, topics), strict=True))
    if word := str(args.get("find") or "").strip().casefold():
        for topic, text in got.items():
            hits = [line for line in text.splitlines() if word in line.casefold()]
            got[topic] = "\n".join(hits) or f"no line with '{word}'"
    data = {t: x[: 3600 // len(got)] for t, x in got.items()}
    data["note"] = NOTE
    return {"untrusted": "Windows", "data": data}
