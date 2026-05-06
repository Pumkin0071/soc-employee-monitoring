@echo off
setlocal

cd /d "%~dp0backend"
echo Starting backend on http://localhost:8000
set "PYTHON_CMD="
set "LOCAL_PYTHON=%LocalAppData%\Python\pythoncore-3.14-64\python.exe"
set "LOCAL_PYTHON_BIN=%LocalAppData%\Python\bin\python.exe"

if exist "%~dp0.venv\Scripts\python.exe" (
  "%~dp0.venv\Scripts\python.exe" -c "import fastapi,uvicorn,sqlalchemy,dotenv,pydantic" >nul 2>nul
  if not errorlevel 1 set "PYTHON_CMD=%~dp0.venv\Scripts\python.exe"
)

if not defined PYTHON_CMD (
  if exist "%LOCAL_PYTHON%" (
    "%LOCAL_PYTHON%" -c "import fastapi,uvicorn,sqlalchemy,dotenv,pydantic" >nul 2>nul
    if not errorlevel 1 set "PYTHON_CMD=%LOCAL_PYTHON%"
  )
)

if not defined PYTHON_CMD (
  if exist "%LOCAL_PYTHON_BIN%" (
    "%LOCAL_PYTHON_BIN%" -c "import fastapi,uvicorn,sqlalchemy,dotenv,pydantic" >nul 2>nul
    if not errorlevel 1 set "PYTHON_CMD=%LOCAL_PYTHON_BIN%"
  )
)

if not defined PYTHON_CMD (
  py --version >nul 2>nul
  if not errorlevel 1 set "PYTHON_CMD=py"
)

if not defined PYTHON_CMD (
  python --version >nul 2>nul
  if not errorlevel 1 set "PYTHON_CMD=python"
)

if not defined PYTHON_CMD (
  echo.
  echo Python was not found.
  echo Install Python 3.11+ and run: "%LocalAppData%\Python\pythoncore-3.14-64\python.exe" -m pip install -r requirements.txt
  pause
  exit /b 1
)

"%PYTHON_CMD%" -m uvicorn server:app --host 0.0.0.0 --port 8000 --reload
if errorlevel 1 (
  echo.
  echo Backend failed to start.
  echo If this is the first run, install dependencies with: "%LocalAppData%\Python\pythoncore-3.14-64\python.exe" -m pip install -r requirements.txt
  pause
)

endlocal
