@echo off
setlocal

echo [DirectRMM] Building standalone Windows x64 endpoint agent...
cd /d "%~dp0"

set GOOS=windows
set GOARCH=amd64
set CGO_ENABLED=0

go mod tidy
if errorlevel 1 (
  echo [DirectRMM] go mod tidy failed. Ensure Go 1.22+ is installed and in PATH.
  exit /b 1
)

go build -trimpath -ldflags="-s -w" -o agent.exe .
if errorlevel 1 (
  echo [DirectRMM] Build failed.
  exit /b 1
)

echo.
echo [DirectRMM] Build succeeded: %~dp0agent.exe
echo.
echo Next steps on target Windows PC (Administrator PowerShell):
echo   agent.exe install
echo   agent.exe set-password
echo   agent.exe info
echo   agent.exe start
endlocal
