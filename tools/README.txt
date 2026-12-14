═══════════════════════════════════════════════════════════
 WiFi Commander v2 — Tools Folder
 made by https://discord.gg/jcjYXNpQ8X
═══════════════════════════════════════════════════════════

PLACE THESE FILES IN THIS FOLDER BEFORE BUILDING:

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
1. ADB (Android Debug Bridge)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Download: https://developer.android.com/tools/releases/platform-tools

Files needed (copy from extracted zip):
  ✔ adb.exe
  ✔ AdbWinApi.dll
  ✔ AdbWinUsbApi.dll

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
2. SCRCPY (Screen Mirror & Control)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Download: https://github.com/Genymobile/scrcpy/releases/latest
  → Get: scrcpy-win64-v3.x.zip (latest)

Files needed (copy ALL from extracted zip):
  ✔ scrcpy.exe
  ✔ scrcpy-server          (no extension)
  ✔ adb.exe                (override with scrcpy's bundled one)
  ✔ SDL2.dll
  ✔ (any other .dll files)

NOTE: scrcpy bundles its own adb.exe — use that one, it's
compatible with scrcpy's server version.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
AFTER PLACING FILES, run BUILD_ME.bat to build the installer.
═══════════════════════════════════════════════════════════
