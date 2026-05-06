@echo off
setlocal

cd /d "%~dp0frontend"
echo Starting frontend on http://localhost:3001
call npm run dev -- --port 3001
if errorlevel 1 (
  echo.
  echo Frontend failed to start.
  pause
)

endlocal
