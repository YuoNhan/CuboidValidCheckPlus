@echo off
REM Cuboid check server - always runs with the project .venv (see venv_python.bat)
chcp 65001 >nul
cd /d "%~dp0"
call "%~dp0venv_python.bat"
if errorlevel 1 goto :fail
REM Bridge account: asks ID / PASSWORD on first run (or when login fails) and saves .env
"%VENV_PY%" -m cuboidcheck.account
if errorlevel 1 goto :fail
"%VENV_PY%" -m cuboidcheck.server
pause
exit /b 0
:fail
echo.
echo Server not started - see the message above.
pause
exit /b 1
