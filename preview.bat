@echo off
cd /d "%~dp0"
python scripts\build_manifest.py || exit /b 1
start "" "http://127.0.0.1:8765/"
python -m http.server 8765 --bind 127.0.0.1
