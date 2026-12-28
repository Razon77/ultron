@echo off
setlocal
cd /d "%~dp0"
uv run --locked --extra server --with socksio==1.0.0 --with pycaw==20251023 --with comtypes==1.5.0 python -m ultron.desk_app
if errorlevel 1 pause
