# WiFi Commander v2 (FULL)

Electron app for full network + Android control (ADB over WiFi, scrcpy, router control).

made by discord.gg/jcjYXNpQ8X

## Build the .exe with GitHub Actions (recommended – no local tools needed)

1. Create a new **empty** GitHub repo (public or private).
2. Upload everything in this folder to that repo (keep the `.github/workflows/build.yml` path). Easiest:
   ```
   cd wfc2-full-gh   # or whatever you named the folder
   git init
   git add .
   git commit -m "WiFi Commander v2 FULL"
   git branch -M main
   git remote add origin https://github.com/<your-username>/<your-repo>.git
   git push -u origin main
   ```
3. On GitHub → **Actions** tab.
   - Enable workflows if prompted.
   - Build starts on push, or click **Build Windows EXE** → **Run workflow**.
4. Wait ~3-5 minutes (green check).
5. Open the finished run → **Artifacts** → download **WiFi-Commander-Setup**.
6. Unzip → you get the installer EXE (full version).

The workflow auto-downloads latest `adb.exe` (platform-tools) + `scrcpy` (win64) and bundles them into the installer.

## Local build (optional)

1. Put the required tools into `tools/` (see `tools/README.txt`):
   - adb.exe + AdbWinApi.dll + AdbWinUsbApi.dll
   - scrcpy.exe + scrcpy-server + its DLLs
2. Install Node.js (LTS).
3. Run `BUILD_ME.bat` (as Administrator if it complains).
4. Installer appears in `dist/`.

## Project structure

```
├── .github/workflows/build.yml   ← GitHub Actions pipeline (auto tools + build)
├── src/main.js                   ← Electron main (full feature set)
├── src/preload.js
├── public/                       ← UI
├── assets/icon.ico
├── tools/                        ← adb/scrcpy go here (CI fills them)
├── package.json                  ← electron-builder config (full deps)
├── BUILD_ME.bat                  ← local Windows builder
└── README.md
```

This package uses the FULL source (larger main.js / app.js with the complete feature set), not the trimmed GitHub-only variant.
