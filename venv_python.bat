@echo off
REM ===========================================================
REM  Project virtual env (.venv) - sets VENV_PY for run_server.bat
REM    - Uses local .venv if valid
REM    - Otherwise creates .venv with Python 3.10+ and installs requirements.txt
REM  NOTE: keep this file ASCII-only with CRLF line endings.
REM ===========================================================
set "VENV_DIR=%~dp0.venv"
set "VENV_PY=%VENV_DIR%\Scripts\python.exe"

if exist "%VENV_PY%" "%VENV_PY%" -c "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)" >nul 2>&1
if exist "%VENV_PY%" if errorlevel 1 (
  echo [venv] .venv does not work on this PC - making it again...
  rmdir /s /q "%VENV_DIR%"
)

if exist "%VENV_PY%" goto :packages

call :find_python
if not defined BASE_PY goto :no_python
echo [venv] creating .venv with: %BASE_PY%
%BASE_PY% -m venv "%VENV_DIR%"
if not exist "%VENV_PY%" goto :venv_failed

:packages
"%VENV_PY%" -c "import flask, requests, yaml, dotenv, numpy, scipy, cv2" >nul 2>&1
if not errorlevel 1 exit /b 0
call :ensure_pip
if errorlevel 1 goto :no_pip
echo [venv] installing packages from requirements.txt - first run only, it takes a few minutes...
"%VENV_PY%" -m pip install --upgrade pip >nul 2>&1
"%VENV_PY%" -m pip install -r "%~dp0requirements.txt"
if not errorlevel 1 exit /b 0
echo [venv] retrying with --trusted-host (company network / SSL)...
"%VENV_PY%" -m pip install -r "%~dp0requirements.txt" --trusted-host pypi.org --trusted-host files.pythonhosted.org
if not errorlevel 1 exit /b 0
goto :pip_failed

:ensure_pip
"%VENV_PY%" -m pip --version >nul 2>&1
if not errorlevel 1 exit /b 0
echo [venv] pip is missing in .venv - installing pip...
"%VENV_PY%" -m ensurepip --upgrade >nul 2>&1
"%VENV_PY%" -m pip --version >nul 2>&1
if not errorlevel 1 exit /b 0
echo [venv] ensurepip is not available - downloading get-pip.py...
powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol = 'Tls12'; Invoke-WebRequest -UseBasicParsing 'https://bootstrap.pypa.io/get-pip.py' -OutFile '%VENV_DIR%\get-pip.py'"
if exist "%VENV_DIR%\get-pip.py" "%VENV_PY%" "%VENV_DIR%\get-pip.py"
"%VENV_PY%" -m pip --version >nul 2>&1
if not errorlevel 1 exit /b 0
if exist "%VENV_DIR%\get-pip.py" "%VENV_PY%" "%VENV_DIR%\get-pip.py" --trusted-host pypi.org --trusted-host files.pythonhosted.org
"%VENV_PY%" -m pip --version >nul 2>&1
exit /b %errorlevel%

:find_python
set "BASE_PY="
for %%V in (3.10 3.11 3.12 3.13) do (
  if not defined BASE_PY py -%%V -c "import sys" >nul 2>&1 && set "BASE_PY=py -%%V"
)
if defined BASE_PY exit /b 0
python -c "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)" >nul 2>&1 && set "BASE_PY=python"
exit /b 0

:no_python
echo.
echo [venv] Python 3.10 or newer was not found.
echo        Install it from https://www.python.org/downloads/ and check "Add python.exe to PATH",
echo        then run this file again.
exit /b 1

:venv_failed
echo [venv] could not create .venv with %BASE_PY%
exit /b 1

:no_pip
echo.
echo [venv] could not install pip into .venv (no internet access to bootstrap.pypa.io?).
echo        Delete the .venv folder here, reinstall Python from https://www.python.org/downloads/
echo        with "pip" checked, then run this file again:
echo        %VENV_DIR%
exit /b 1

:pip_failed
echo.
echo [venv] package install failed - check the internet connection and run this file again.
echo        Manual install (any folder):
echo        "%VENV_PY%" -m pip install -r "%~dp0requirements.txt"
exit /b 1
