@echo off
cd /d "%~dp0"
title WiFi Commander v2 — Builder
color 0B
echo.
echo  ╔══════════════════════════════════════════════════╗
echo  ║        WiFi Commander v2 — Auto Builder          ║
echo  ║        made by discord.gg/jcjYXNpQ8X            ║
echo  ╚══════════════════════════════════════════════════╝
echo.

:: Check Node.js
where node >nul 2>&1
if %errorlevel% neq 0 (
    echo  [ERROR] Node.js not found!
    echo  Download from: https://nodejs.org   ^(LTS version^)
    echo  Then re-run this script.
    pause
    exit /b 1
)

for /f "tokens=*" %%v in ('node -v') do set NODE_VER=%%v
echo  [OK] Node.js found: %NODE_VER%

:: Check tools folder
echo.
echo  Checking tools folder...
if not exist "tools\adb.exe" (
    echo.
    echo  ┌─────────────────────────────────────────────────┐
    echo  │  REQUIRED: ADB tools missing!                   │
    echo  │                                                 │
    echo  │  Download platform-tools from:                  │
    echo  │  https://developer.android.com/tools/releases/platform-tools │
    echo  │                                                 │
    echo  │  Extract and copy these files to tools\ folder: │
    echo  │   • adb.exe                                     │
    echo  │   • AdbWinApi.dll                               │
    echo  │   • AdbWinUsbApi.dll                            │
    echo  │                                                 │
    echo  │  Press any key to open the download page...     │
    echo  └─────────────────────────────────────────────────┘
    pause
    start https://developer.android.com/tools/releases/platform-tools
    echo  Place adb.exe in the tools\ folder, then re-run this script.
    pause
    exit /b 1
)
echo  [OK] adb.exe found

if not exist "tools\scrcpy.exe" (
    echo.
    echo  ┌─────────────────────────────────────────────────┐
    echo  │  REQUIRED: scrcpy missing!                      │
    echo  │                                                 │
    echo  │  Download scrcpy from:                          │
    echo  │  https://github.com/Genymobile/scrcpy/releases  │
    echo  │                                                 │
    echo  │  Extract and copy ALL files to tools\ folder    │
    echo  │  ^(especially scrcpy.exe + scrcpy-server^)       │
    echo  │                                                 │
    echo  │  Press any key to open the download page...     │
    echo  └─────────────────────────────────────────────────┘
    pause
    start https://github.com/Genymobile/scrcpy/releases/latest
    echo  Place scrcpy.exe in the tools\ folder, then re-run this script.
    pause
    exit /b 1
)
echo  [OK] scrcpy.exe found

echo.
echo  ─────────────────────────────────────────────────────
echo  Installing npm packages... (first time may take 2 min)
echo  ─────────────────────────────────────────────────────
call npm install
if %errorlevel% neq 0 (
    echo  [ERROR] npm install failed. Check internet connection.
    pause
    exit /b 1
)

echo.
echo  ─────────────────────────────────────────────────────
echo  Building installer...
echo  ─────────────────────────────────────────────────────
call npm run build
if %errorlevel% neq 0 (
    echo  [ERROR] Build failed.
    pause
    exit /b 1
)

echo.
echo  ╔══════════════════════════════════════════════════╗
echo  ║   BUILD COMPLETE!                                ║
echo  ║   Installer is in: dist\                        ║
echo  ║   File: WiFiCommander-Setup-2.0.0.exe           ║
echo  ╚══════════════════════════════════════════════════╝
echo.
echo  Opening dist folder...
start "" "dist"
pause
