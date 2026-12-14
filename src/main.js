const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, shell, dialog } = require('electron');
const path  = require('path');
const os    = require('os');
const fs    = require('fs');
const http  = require('http');
const dns   = require('dns').promises;
const crypto = require('crypto');
const { execFile, spawn, exec } = require('child_process');
const { promisify } = require('util');
const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

// Auto-updater — only runs in packaged app, not in dev
let autoUpdater = null;
if (app.isPackaged) {
  try { autoUpdater = require('electron-updater').autoUpdater; } catch {}
}

let mainWindow = null;
let tray = null;

// Tools path — adb.exe + scrcpy.exe live in resources/tools/
function toolPath(name) {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'tools', name);
  }
  return path.join(__dirname, '../tools', name);
}

function adbPath()    { return toolPath('adb.exe'); }
function scrcpyPath() { return toolPath('scrcpy.exe'); }

// Active scrcpy processes: ip -> ChildProcess
const scrcpyProcs = {};

// ─── Window ──────────────────────────────────────────────
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280, height: 820,
    minWidth: 1024, minHeight: 680,
    frame: false,
    backgroundColor: '#080b10',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    },
    title: 'WiFi Commander',
    icon: path.join(__dirname, '../assets/icon.ico')
  });
  mainWindow.loadFile(path.join(__dirname, '../public/index.html'));
  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(() => {
  createWindow();
  const icon = nativeImage.createEmpty();
  tray = new Tray(icon);
  tray.setToolTip('WiFi Commander');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open', click: () => { mainWindow ? mainWindow.show() : createWindow(); } },
    { type: 'separator' },
    { label: 'Check for Updates', click: () => checkForUpdates(true) },
    { type: 'separator' },
    { label: 'Quit', click: () => { killAllScrcpy(); app.quit(); } }
  ]));
  tray.on('double-click', () => mainWindow?.show());

  // Auto-check for updates 5 seconds after launch
  if (autoUpdater) {
    setTimeout(() => checkForUpdates(false), 5000);
  }
});

// ─── AUTO-UPDATER ────────────────────────────────────
function checkForUpdates(manual = false) {
  if (!autoUpdater) {
    if (manual) dialog.showMessageBox(mainWindow, {
      type: 'info', title: 'Updates',
      message: 'Auto-update only works in the installed version.'
    });
    return;
  }

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('update-available', (info) => {
    mainWindow?.webContents.send('update-available', info);
    dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: '🚀 Update Available',
      message: `WiFi Commander v${info.version} is available!`,
      detail: 'Downloading now in the background. The app will update when you close it.',
      buttons: ['OK']
    });
  });

  autoUpdater.on('update-not-available', () => {
    if (manual) dialog.showMessageBox(mainWindow, {
      type: 'info', title: 'Up to Date',
      message: `You're on the latest version (v${app.getVersion()}).`,
      buttons: ['OK']
    });
  });

  autoUpdater.on('download-progress', (progress) => {
    mainWindow?.webContents.send('update-progress', progress);
    mainWindow?.setProgressBar(progress.percent / 100);
  });

  autoUpdater.on('update-downloaded', (info) => {
    mainWindow?.setProgressBar(-1);
    mainWindow?.webContents.send('update-downloaded', info);
    const choice = dialog.showMessageBoxSync(mainWindow, {
      type: 'question',
      title: '✅ Update Ready',
      message: `v${info.version} downloaded. Restart now to apply?`,
      buttons: ['Restart Now', 'Later'],
      defaultId: 0
    });
    if (choice === 0) autoUpdater.quitAndInstall();
  });

  autoUpdater.on('error', (err) => {
    if (manual) dialog.showMessageBox(mainWindow, {
      type: 'error', title: 'Update Error',
      message: 'Could not check for updates.',
      detail: err.message
    });
  });

  autoUpdater.checkForUpdates().catch(() => {});
}

ipcMain.handle('check-updates', () => checkForUpdates(true));

app.on('window-all-closed', () => {
  killAllScrcpy();
  if (process.platform !== 'darwin') app.quit();
});

function killAllScrcpy() {
  for (const proc of Object.values(scrcpyProcs)) {
    try { proc.kill(); } catch {}
  }
}

// ─── Window controls ────────────────────────────────────
ipcMain.on('win-minimize', () => mainWindow?.minimize());
ipcMain.on('win-maximize', () => mainWindow?.isMaximized() ? mainWindow.unmaximize() : mainWindow?.maximize());
ipcMain.on('win-close',    () => { killAllScrcpy(); mainWindow?.close(); });

// ════════════════════════════════════════════════════════
// ADB HELPERS
// ════════════════════════════════════════════════════════
function adb(args, ip = null) {
  return new Promise((resolve, reject) => {
    const full = ip ? ['-s', ip, ...args] : args;
    execFile(adbPath(), full, { timeout: 30000 }, (err, stdout, stderr) => {
      if (err && !stdout) reject(new Error(stderr || err.message));
      else resolve(stdout.trim());
    });
  });
}

function adbShell(ip, cmd) {
  return adb(['shell', cmd], ip);
}

// Connect to device over WiFi
async function adbConnect(ip, port = 5555) {
  const out = await adb(['connect', `${ip}:${port}`]);
  if (out.includes('connected') || out.includes('already')) return { ok: true, msg: out };
  return { ok: false, msg: out };
}

// Disconnect
async function adbDisconnect(ip) {
  const out = await adb(['disconnect', ip]);
  return { ok: true, msg: out };
}

// List connected ADB devices
async function adbDevices() {
  const out = await adb(['devices', '-l']);
  const lines = out.split('\n').slice(1).filter(l => l.trim() && !l.startsWith('*'));
  return lines.map(l => {
    const parts = l.trim().split(/\s+/);
    return { serial: parts[0], state: parts[1], info: parts.slice(2).join(' ') };
  }).filter(d => d.state === 'device');
}

// ─── TCP port probe ───────────────────────────────────
const net = require('net');
function tcpProbe(ip, port, timeoutMs = 500) {
  return new Promise(resolve => {
    const sock = new net.Socket();
    let done = false;
    const finish = ok => { if (!done) { done = true; sock.destroy(); resolve(ok); } };
    sock.setTimeout(timeoutMs);
    sock.on('connect', () => finish(true));
    sock.on('error',   () => finish(false));
    sock.on('timeout', () => finish(false));
    sock.connect(port, ip);
  });
}

// Scan a batch of ports on ONE ip, return open ones
async function scanPortsOnHost(ip, ports, timeoutMs = 400) {
  const BATCH = 80;
  const open = [];
  for (let i = 0; i < ports.length; i += BATCH) {
    const slice = ports.slice(i, i + BATCH);
    const results = await Promise.all(slice.map(async p => ({ p, ok: await tcpProbe(ip, p, timeoutMs) })));
    for (const { p, ok } of results) if (ok) open.push(p);
  }
  return open;
}

// ─── AUTO-DISCOVER wireless debugging devices on the subnet ───
async function adbAutoDiscover(subnet) {
  const base = subnet.split('.').slice(0, 3).join('.');

  // 1. Check what ADB already knows
  const known = [];
  try {
    const devs = await adbDevices();
    for (const d of devs) {
      const m = d.serial.match(/^([\d.]+):(\d+)/);
      if (m) known.push({ ip: m[1], port: parseInt(m[2]), source: 'already-connected' });
    }
  } catch {}

  // 2. Ping sweep all .1–.254 to find live hosts (run 50 at a time)
  const allHosts = Array.from({ length: 254 }, (_, i) => `${base}.${i + 1}`);
  const liveHosts = new Set(known.map(k => k.ip));

  // Quick TCP probe on port 80 or 5555 to detect live hosts (faster than ICMP ping on Windows)
  const PING_BATCH = 60;
  for (let i = 0; i < allHosts.length; i += PING_BATCH) {
    const slice = allHosts.slice(i, i + PING_BATCH);
    const hits = await Promise.all(slice.map(async ip => {
      // probe port 5555 AND port 80 simultaneously — if either responds, host is alive
      const [a, b] = await Promise.all([tcpProbe(ip, 5555, 600), tcpProbe(ip, 80, 600)]);
      return (a || b) ? ip : null;
    }));
    hits.filter(Boolean).forEach(ip => liveHosts.add(ip));
  }

  // 3. For each live host, find the actual ADB port
  //    Classic ADB: 5555-5585 (odd numbers)
  //    Wireless Debugging (Android 11+): random port in 37000-44000
  const classicPorts = [];
  for (let p = 5555; p <= 5585; p++) classicPorts.push(p);

  const wdPorts = [];
  for (let p = 37000; p <= 44000; p++) wdPorts.push(p);

  const candidates = [];

  // Add already-known
  for (const k of known) {
    if (!candidates.find(c => c.ip === k.ip && c.port === k.port))
      candidates.push(k);
  }

  // Scan live hosts for ADB ports
  await Promise.all([...liveHosts].map(async ip => {
    // First check classic ports (fast, small range)
    const classicOpen = await scanPortsOnHost(ip, classicPorts, 350);
    for (const port of classicOpen) {
      if (!candidates.find(c => c.ip === ip && c.port === port))
        candidates.push({ ip, port, source: 'classic-scan' });
    }

    // Then check wireless debug range (larger but necessary for Android 11+)
    // Scan in parallel batches of 100 with short timeout
    const wdOpen = await scanPortsOnHost(ip, wdPorts, 300);
    for (const port of wdOpen) {
      if (!candidates.find(c => c.ip === ip && c.port === port))
        candidates.push({ ip, port, source: 'wireless-debug-scan' });
    }
  }));

  // 4. Try adb connect on each candidate and get device info
  const results = [];
  for (const dev of candidates) {
    try {
      const res = await adbConnect(dev.ip, dev.port);
      const entry = {
        ip: dev.ip,
        port: dev.port,
        connected: res.ok,
        msg: res.msg,
        source: dev.source,
        model: null,
        brand: null
      };
      if (res.ok) {
        try {
          const serial = `${dev.ip}:${dev.port}`;
          const [model, brand] = await Promise.all([
            adbShell(serial, 'getprop ro.product.model').catch(() => ''),
            adbShell(serial, 'getprop ro.product.brand').catch(() => '')
          ]);
          entry.model = `${brand.trim()} ${model.trim()}`.trim() || 'Android Device';
        } catch {}
      }
      results.push(entry);
    } catch (e) {
      results.push({ ip: dev.ip, port: dev.port, connected: false, msg: e.message, source: dev.source });
    }
  }

  return results;
}

// Screenshot → base64 PNG
async function adbScreenshot(ip) {
  // Pull screenshot via adb exec-out
  return new Promise((resolve, reject) => {
    const args = ['-s', ip, 'exec-out', 'screencap', '-p'];
    const proc = execFile(adbPath(), args, { encoding: 'buffer', timeout: 10000 }, (err, stdout) => {
      if (err) reject(err);
      else resolve('data:image/png;base64,' + stdout.toString('base64'));
    });
  });
}

// Screen recording — starts ffmpeg piped from adb screenrecord
async function adbGetProps(ip) {
  const out = await adbShell(ip, 'getprop');
  const props = {};
  for (const line of out.split('\n')) {
    const m = line.match(/^\[(.+?)\]:\s*\[(.*)]/);
    if (m) props[m[1]] = m[2];
  }
  return props;
}

async function adbGetApps(ip) {
  const out = await adbShell(ip, 'pm list packages -3');
  return out.split('\n').map(l => l.replace('package:', '').trim()).filter(Boolean);
}

async function adbGetAllApps(ip) {
  const out = await adbShell(ip, 'pm list packages');
  return out.split('\n').map(l => l.replace('package:', '').trim()).filter(Boolean);
}

async function adbUninstallApp(ip, pkg) {
  const out = await adb(['uninstall', pkg], ip);
  return { ok: out.includes('Success'), msg: out };
}

async function adbLaunchApp(ip, pkg) {
  const out = await adbShell(ip, `monkey -p ${pkg} -c android.intent.category.LAUNCHER 1`);
  return { ok: !out.includes('error'), msg: out };
}

async function adbKillApp(ip, pkg) {
  const out = await adbShell(ip, `am force-stop ${pkg}`);
  return { ok: true, msg: out };
}

async function adbLockScreen(ip) {
  await adbShell(ip, 'input keyevent 26'); // POWER
  return { ok: true };
}

async function adbUnlockScreen(ip, pin) {
  const delay = ms => new Promise(r => setTimeout(r, ms));
  const steps = [];

  // 1. Wake the screen
  try {
    await adbShell(ip, 'input keyevent 224');
    steps.push('wake:ok');
  } catch {
    try { await adbShell(ip, 'input keyevent 26'); steps.push('wake:power'); } catch {}
  }
  await delay(500);

  // 2. Get screen size for adaptive swipe
  let w = 1080, h = 1920;
  try {
    const size = await adbShell(ip, 'wm size');
    const m = size.match(/(\d+)x(\d+)/);
    if (m) { w = parseInt(m[1]); h = parseInt(m[2]); }
  } catch {}
  const cx = Math.round(w / 2);

  // 3. dismiss-keyguard (works for swipe/no-lock)
  try { await adbShell(ip, 'wm dismiss-keyguard'); steps.push('keyguard:dismissed'); } catch {}
  await delay(400);

  // 4. If PIN provided — type it in (handles PIN/password lock screen after wake)
  if (pin && pin.trim()) {
    // swipe up first to reveal the PIN field
    await adbShell(ip, `input swipe ${cx} ${Math.round(h * 0.8)} ${cx} ${Math.round(h * 0.2)} 200`).catch(() => null);
    await delay(500);
    // type the PIN/password
    const safePIN = pin.trim().replace(/[^a-zA-Z0-9]/g, '');
    try { await adbShell(ip, `input text ${safePIN}`); steps.push('pin:typed'); } catch {}
    await delay(300);
    // press ENTER to confirm
    try { await adbShell(ip, 'input keyevent 66'); steps.push('pin:enter'); } catch {}
    await delay(400);
  } else {
    // No PIN — do adaptive swipe for swipe-lock
    await adbShell(ip, `input swipe ${cx} ${Math.round(h * 0.85)} ${cx} ${Math.round(h * 0.3)} 300`).catch(() => null);
  }

  // 5. Try locksettings disable (works without root on Android 5-8, may work 9+)
  //    This permanently disables the lock screen for this ADB session's trust
  try {
    const lsCmd = pin && pin.trim()
      ? `locksettings set-disabled true --old ${pin.trim()}`
      : 'locksettings set-disabled true';
    const lsOut = await adbShell(ip, lsCmd);
    steps.push('locksettings:' + (lsOut.includes('Error') ? 'fail' : 'ok'));
  } catch (e) {
    steps.push('locksettings:err');
  }

  return { ok: true, steps };
}

// Permanently disable lock screen — call once, never locked again
async function adbDisableLockScreen(ip, pin) {
  const delay = ms => new Promise(r => setTimeout(r, ms));
  const results = {};

  // locksettings clear removes the lock credential entirely
  if (pin && pin.trim()) {
    try {
      const clearOut = await adbShell(ip, `locksettings clear --old ${pin.trim()}`);
      results.clear = clearOut.trim() || 'ok';
    } catch (e) { results.clear = 'err: ' + e.message; }
    await delay(300);
  }

  // disable the keyguard entirely
  try {
    const cmd = pin && pin.trim()
      ? `locksettings set-disabled true --old ${pin.trim()}`
      : 'locksettings set-disabled true';
    const out = await adbShell(ip, cmd);
    results.disable = out.trim() || 'ok';
  } catch (e) { results.disable = 'err: ' + e.message; }
  await delay(300);

  // Also write to settings DB as fallback
  try {
    await adbShell(ip, 'settings put secure lockscreen.disabled 1');
    results.settings = 'ok';
  } catch { results.settings = 'skip'; }

  return { ok: true, results };
}

async function adbReboot(ip) {
  await adb(['reboot'], ip);
  return { ok: true };
}

async function adbShutdown(ip) {
  await adbShell(ip, 'reboot -p');
  return { ok: true };
}

async function adbSendText(ip, text) {
  const safe = text.replace(/ /g, '%s').replace(/'/g, "'\\''");
  await adbShell(ip, `input text '${safe}'`);
  return { ok: true };
}

async function adbTap(ip, x, y) {
  await adbShell(ip, `input tap ${x} ${y}`);
  return { ok: true };
}

async function adbSwipe(ip, x1, y1, x2, y2, duration = 300) {
  await adbShell(ip, `input swipe ${x1} ${y1} ${x2} ${y2} ${duration}`);
  return { ok: true };
}

async function adbKey(ip, keycode) {
  await adbShell(ip, `input keyevent ${keycode}`);
  return { ok: true };
}

async function adbListFiles(ip, dir = '/sdcard/') {
  const out = await adbShell(ip, `ls -la "${dir}"`);
  return out.split('\n').map(l => l.trim()).filter(Boolean);
}

async function adbPullFile(ip, remotePath) {
  const tmp = path.join(os.tmpdir(), path.basename(remotePath));
  await adb(['pull', remotePath, tmp], ip);
  return tmp;
}

async function adbGetBattery(ip) {
  const out = await adbShell(ip, 'dumpsys battery');
  const level = out.match(/level:\s*(\d+)/)?.[1];
  const charging = out.match(/status:\s*(\d+)/)?.[1];
  const temp = out.match(/temperature:\s*(\d+)/)?.[1];
  return {
    level: level ? parseInt(level) : null,
    charging: charging === '2',
    temp: temp ? (parseInt(temp) / 10).toFixed(1) + '°C' : null
  };
}

async function adbGetWifi(ip) {
  const out = await adbShell(ip, 'dumpsys wifi | head -30');
  return out;
}

async function adbGetLocation(ip) {
  const out = await adbShell(ip, 'dumpsys location | grep "last known"');
  return out;
}

async function adbGetContacts(ip) {
  const out = await adbShell(ip, 'content query --uri content://contacts/phones/ --projection display_name:number | head -100');
  return out;
}

async function adbGetSMS(ip) {
  const out = await adbShell(ip, 'content query --uri content://sms/inbox --projection address:body:date | head -200');
  return out;
}

async function adbGetCallLog(ip) {
  const out = await adbShell(ip, 'content query --uri content://call_log/calls --projection number:date:duration:type | head -100');
  return out;
}

async function adbGetInstalledInfo(ip, pkg) {
  const out = await adbShell(ip, `dumpsys package ${pkg} | head -60`);
  return out;
}

async function adbScreenRecord(ip, seconds = 10) {
  const remote = '/sdcard/wfc_rec.mp4';
  await adbShell(ip, `screenrecord --time-limit ${seconds} ${remote} &`);
  return { ok: true, remote };
}

async function adbSetVolume(ip, level) {
  // level 0-15 directly via media_session
  const l = Math.max(0, Math.min(15, Math.round(level)));
  await adbShell(ip, `media volume --stream 3 --set ${l}`).catch(async () => {
    // fallback: keyevent approach
    for (let i = 0; i < 15; i++) await adbShell(ip, 'input keyevent 25');
    for (let i = 0; i < l; i++) await adbShell(ip, 'input keyevent 24');
  });
  return { ok: true };
}

async function adbMute(ip) {
  await adbShell(ip, 'input keyevent 164');
  return { ok: true };
}

async function adbTorchOn(ip) {
  await adbShell(ip, 'cmd media_session volume --set 0'); // workaround
  await adbShell(ip, 'settings put system screen_brightness 255');
  return { ok: true };
}

async function adbOpenUrl(ip, url) {
  await adbShell(ip, `am start -a android.intent.action.VIEW -d "${url}"`);
  return { ok: true };
}

async function adbShowNotification(ip, title, text) {
  await adbShell(ip, `am start -n com.android.systemui/.notification.NotificationActivity`);
  return { ok: true };
}

async function adbWifiEnable(ip, enable) {
  await adbShell(ip, `svc wifi ${enable ? 'enable' : 'disable'}`);
  return { ok: true };
}

async function adbBluetoothEnable(ip, enable) {
  await adbShell(ip, `svc bluetooth ${enable ? 'enable' : 'disable'}`);
  return { ok: true };
}

async function adbAirplaneMode(ip, enable) {
  await adbShell(ip, `settings put global airplane_mode_on ${enable ? 1 : 0}`);
  await adbShell(ip, `am broadcast -a android.intent.action.AIRPLANE_MODE --ez state ${enable}`);
  return { ok: true };
}

async function adbScreenBrightness(ip, level) {
  const val = Math.round((level / 100) * 255);
  await adbShell(ip, `settings put system screen_brightness ${val}`);
  return { ok: true };
}

async function adbGetRunningApps(ip) {
  const out = await adbShell(ip, 'ps -A | grep -v root | grep -v system | head -40');
  return out.split('\n').filter(Boolean);
}

async function adbGetStorage(ip) {
  const out = await adbShell(ip, 'df /sdcard');
  return out;
}

async function adbGetMemory(ip) {
  const out = await adbShell(ip, 'cat /proc/meminfo | head -5');
  return out;
}

async function adbGetCPU(ip) {
  const out = await adbShell(ip, 'top -bn1 | head -5');
  return out;
}

async function adbSetWallpaper(ip, localPath) {
  const remote = '/sdcard/wfc_wall.jpg';
  await adb(['push', localPath, remote], ip);
  await adbShell(ip, `am broadcast -a android.intent.action.WALLPAPER_CHANGED`);
  return { ok: true };
}

async function adbInstallApk(ip, localApk) {
  const out = await adb(['install', '-r', localApk], ip);
  return { ok: out.includes('Success'), msg: out };
}

// ─── SCRCPY (stealth screen mirror + control) ──────────
function startScrcpy(ip, port = 5555, stealthMode = true) {
  return new Promise((resolve) => {
    if (scrcpyProcs[ip]) {
      try { scrcpyProcs[ip].kill(); } catch {}
      delete scrcpyProcs[ip];
    }

    const args = [
      '--serial', `${ip}:${port}`,
      '--window-title', `WFC Mirror — ${ip}`,
      '--max-size', '1080',
      '--bit-rate', '4M',
    ];

    if (stealthMode) {
      // Multiple flags for compatibility across scrcpy versions
      args.push('--turn-screen-off');          // v1.x
      args.push('--stay-awake');               // keep device awake while screen is off
      args.push('--power-off-on-close');       // v1.18+ — power off when window closed
      args.push('--disable-screensaver');      // prevent screensaver kicking in
    }

    try {
      const proc = spawn(scrcpyPath(), args, { detached: false });
      scrcpyProcs[ip] = proc;
      let stderr = '';
      proc.stderr?.on('data', d => { stderr += d.toString(); });
      proc.on('error', (e) => resolve({ ok: false, error: e.message }));
      proc.on('exit', (code) => {
        if (code !== 0 && code !== null) {
          delete scrcpyProcs[ip];
          // Try without newer flags if it failed
          if (stderr.includes('unknown option') || stderr.includes('error')) {
            resolve({ ok: false, error: stderr.slice(0, 200) });
          }
        }
      });
      setTimeout(() => resolve({ ok: true }), 1000);
    } catch (e) {
      resolve({ ok: false, error: e.message });
    }
  });
}

// Turn phone screen off/on via ADB (for in-app stealth mode)
async function adbScreenOff(ip) {
  await adbShell(ip, 'input keyevent 223').catch(() => null); // SLEEP
  return { ok: true };
}
async function adbScreenOn(ip) {
  await adbShell(ip, 'input keyevent 224').catch(() =>       // WAKEUP
    adbShell(ip, 'input keyevent 26'));                       // fallback POWER
  return { ok: true };
}
// Get screen dimensions
async function adbGetScreenSize(ip) {
  try {
    const out = await adbShell(ip, 'wm size');
    const m = out.match(/(\d+)x(\d+)/);
    if (m) return { ok: true, w: parseInt(m[1]), h: parseInt(m[2]) };
  } catch {}
  return { ok: true, w: 1080, h: 1920 }; // safe default
}

function stopScrcpy(ip) {
  if (scrcpyProcs[ip]) {
    try { scrcpyProcs[ip].kill(); } catch {}
    delete scrcpyProcs[ip];
  }
  return { ok: true };
}

// ════════════════════════════════════════════════════════
// NETWORK HELPERS
// ════════════════════════════════════════════════════════
function pingHost(ip) {
  return new Promise((resolve) => {
    try {
      const ping = require('ping');
      ping.promise.probe(ip, { timeout: 1 })
        .then(r => resolve({ alive: r.alive, time: r.time }))
        .catch(() => resolve({ alive: false }));
    } catch { resolve({ alive: false }); }
  });
}

function getArpTable() {
  return new Promise((resolve) => {
    try {
      const arp = require('node-arp');
      arp.getTable((err, table) => {
        if (err || !table) resolve([]);
        else resolve(Object.entries(table).map(([ip, mac]) => ({ ip, mac })));
      });
    } catch { resolve([]); }
  });
}

async function scanSubnet(subnet) {
  const targets = Array.from({ length: 254 }, (_, i) => `${subnet}.${i + 1}`);
  const BATCH = 50;
  const alive = [];
  for (let i = 0; i < targets.length; i += BATCH) {
    const res = await Promise.all(targets.slice(i, i + BATCH).map(async ip => {
      const r = await pingHost(ip);
      return r.alive ? { ip, time: r.time } : null;
    }));
    alive.push(...res.filter(Boolean));
  }
  const arpTable = await getArpTable();
  const arpMap = {};
  for (const { ip, mac } of arpTable) arpMap[ip] = mac;

  return await Promise.all(alive.map(async ({ ip, time }) => {
    let hostname = null;
    try { const r = await dns.reverse(ip); hostname = r[0]; } catch {}
    const mac = arpMap[ip] || null;
    const vendor = mac ? guessVendor(mac) : 'Unknown';
    return { ip, mac, hostname, ping: time, vendor, online: true };
  }));
}

function guessVendor(mac) {
  if (!mac) return 'Unknown';
  const oui = mac.toUpperCase().replace(/[:-]/g, '').slice(0, 6);
  const table = {
    'APPLE': ['ACDE48','A45E60','A8BE27','3C2EFF','F0D1A9','B8FF61','A4C361'],
    'Samsung': ['A00060','BCD074','2C0E3D','F4F951'],
    'Huawei': ['001E10','00259E','286ED4','40CBCB'],
    'Xiaomi': ['F48B32','28E31F','64B4F6'],
    'OnePlus': ['AC3743'],
    'Google': ['3C5AB4','F88FCA'],
    'Realme': ['D05B62'],
  };
  for (const [vendor, ouis] of Object.entries(table)) {
    if (ouis.some(o => oui.startsWith(o))) return vendor;
  }
  return 'Unknown';
}

// ════════════════════════════════════════════════════════
// HUAWEI ROUTER API
// ════════════════════════════════════════════════════════
function huaweiGet(routerIp, path, sessionId, token) {
  return new Promise((resolve, reject) => {
    const opts = {
      hostname: routerIp, port: 80, path, method: 'GET',
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
        ...(sessionId ? { Cookie: `SessionID=${sessionId}` } : {}),
        ...(token ? { '__RequestVerificationToken': token } : {})
      },
      timeout: 6000
    };
    const req = http.request(opts, res => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => resolve(data));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    req.end();
  });
}

function huaweiPost(routerIp, path, body, sessionId, token) {
  return new Promise((resolve, reject) => {
    const buf = Buffer.from(body, 'utf8');
    const opts = {
      hostname: routerIp, port: 80, path, method: 'POST',
      headers: {
        'Content-Type': 'application/xml',
        'Content-Length': buf.length,
        'X-Requested-With': 'XMLHttpRequest',
        ...(sessionId ? { Cookie: `SessionID=${sessionId}` } : {}),
        ...(token ? { '__RequestVerificationToken': token } : {})
      },
      timeout: 6000
    };
    const req = http.request(opts, res => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        const cookies = res.headers['set-cookie'] || [];
        const sid = cookies.map(c => c.match(/SessionID=([^;]+)/)?.[1]).find(Boolean);
        resolve({ body: data, newSession: sid });
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    req.write(buf);
    req.end();
  });
}

function parseXml(xml, tag) {
  return xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1] || '';
}

async function routerLogin(routerIp, password) {
  try {
    const tokenXml = await huaweiGet(routerIp, '/api/webserver/SesTokInfo');
    const tok = parseXml(tokenXml, 'TokInfo');
    const ses = parseXml(tokenXml, 'SesInfo');

    const hash = crypto.createHash('md5').update(password).digest('hex').toUpperCase();
    const body = `<?xml version="1.0" encoding="UTF-8"?><request><Username>admin</Username><Password>${hash}</Password><password_type>4</password_type></request>`;
    const res = await huaweiPost(routerIp, '/api/user/login', body, ses, tok);
    if (res.body.includes('<response>OK</response>')) {
      return { ok: true, sessionId: res.newSession || ses, token: tok };
    }
    // Try plain password too
    const hash2 = Buffer.from(password).toString('base64');
    const body2 = `<?xml version="1.0" encoding="UTF-8"?><request><Username>admin</Username><Password>${hash2}</Password><password_type>3</password_type></request>`;
    const res2 = await huaweiPost(routerIp, '/api/user/login', body2, ses, tok);
    if (res2.body.includes('<response>OK</response>')) {
      return { ok: true, sessionId: res2.newSession || ses, token: tok };
    }
    return { ok: false, error: 'Wrong password or already logged in from another session' };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function routerStatus(routerIp, sessionId, token) {
  try {
    const [mon, traffic, dev, signal] = await Promise.all([
      huaweiGet(routerIp, '/api/monitoring/status', sessionId, token),
      huaweiGet(routerIp, '/api/monitoring/traffic-statistics', sessionId, token),
      huaweiGet(routerIp, '/api/device/information', sessionId, token),
      huaweiGet(routerIp, '/api/net/current-plmn', sessionId, token)
    ]);
    const netMap = {'0':'No svc','19':'4G LTE','41':'LTE+','9':'DC-HSPA+','7':'HSPA+','5':'HSDPA','3':'EDGE','2':'GPRS'};
    const nt = parseXml(mon, 'CurrentNetworkTypeEx') || parseXml(mon, 'CurrentNetworkType');
    return {
      ok: true,
      signal: parseXml(mon, 'SignalIcon'),
      networkType: netMap[nt] || `Type ${nt}`,
      connectionStatus: parseXml(mon, 'ConnectionStatus'),
      wanIp: parseXml(mon, 'WanIPAddress'),
      roaming: parseXml(mon, 'RoamingStatus'),
      downloadSpeed: parseXml(traffic, 'CurrentDownloadRate'),
      uploadSpeed: parseXml(traffic, 'CurrentUploadRate'),
      totalDownload: parseXml(traffic, 'TotalDownload'),
      totalUpload: parseXml(traffic, 'TotalUpload'),
      deviceName: parseXml(dev, 'DeviceName'),
      swVersion: parseXml(dev, 'SoftwareVersion'),
      imei: parseXml(dev, 'Imei'),
      operator: parseXml(signal, 'FullName'),
      simStatus: parseXml(mon, 'SimStatus')
    };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function routerConnectedDevices(routerIp, sessionId, token) {
  try {
    const xml = await huaweiGet(routerIp, '/api/wlan/host-list', sessionId, token);
    const devices = [];
    for (const m of xml.matchAll(/<Host>([\s\S]*?)<\/Host>/g)) {
      const b = m[1];
      const g = t => parseXml(b, t);
      devices.push({
        ip:       g('IpAddress'),
        mac:      g('MacAddress'),
        hostname: g('HostName') || g('DeviceName') || 'Unknown',
        ssid:     g('AssociatedSsid'),
        active:   g('Active') !== '0'
      });
    }
    return { ok: true, devices };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function routerBlockMac(routerIp, sessionId, token, mac, block) {
  try {
    const body = `<?xml version="1.0" encoding="UTF-8"?><request><BlackListEnable>${block ? 1 : 0}</BlackListEnable><Ssid>0</Ssid><WifiMac>${mac}</WifiMac></request>`;
    const res = await huaweiPost(routerIp, '/api/wlan/mac-filter', body, sessionId, token);
    return { ok: res.body.includes('OK') };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function routerReboot(routerIp, sessionId, token) {
  try {
    const body = `<?xml version="1.0" encoding="UTF-8"?><request><Control>1</Control></request>`;
    const res = await huaweiPost(routerIp, '/api/device/control', body, sessionId, token);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function routerChangeWifiPassword(routerIp, sessionId, token, ssid, newPass) {
  try {
    const body = `<?xml version="1.0" encoding="UTF-8"?><request><WifiSsid>${ssid}</WifiSsid><WifiWpa2Psk>${newPass}</WifiWpa2Psk></request>`;
    const res = await huaweiPost(routerIp, '/api/wlan/basic-settings', body, sessionId, token);
    return { ok: res.body.includes('OK') };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// ════════════════════════════════════════════════════════
// IPC HANDLERS
// ════════════════════════════════════════════════════════
ipcMain.on('win-minimize', () => mainWindow?.minimize());
ipcMain.on('win-maximize', () => mainWindow?.isMaximized() ? mainWindow.unmaximize() : mainWindow?.maximize());
ipcMain.on('win-close',    () => { killAllScrcpy(); mainWindow?.close(); });

// Network
ipcMain.handle('scan-network',  (_, subnet)    => scanSubnet(subnet || '192.168.8'));
ipcMain.handle('ping-device',   (_, ip)        => pingHost(ip).then(r => ({ ...r, ip })));
ipcMain.handle('get-arp',       ()             => getArpTable());
ipcMain.handle('local-info',    ()             => {
  const ifaces = os.networkInterfaces();
  const ips = [];
  for (const list of Object.values(ifaces))
    for (const n of list || [])
      if (n.family === 'IPv4' && !n.internal) ips.push({ ip: n.address, mac: n.mac });
  return { hostname: os.hostname(), platform: os.platform(), ips };
});

// Router
ipcMain.handle('router-login',    (_, { ip, pass }) => routerLogin(ip, pass));
ipcMain.handle('router-status',   (_, { ip, sid, tok }) => routerStatus(ip, sid, tok));
ipcMain.handle('router-devices',  (_, { ip, sid, tok }) => routerConnectedDevices(ip, sid, tok));
ipcMain.handle('router-block',    (_, { ip, sid, tok, mac }) => routerBlockMac(ip, sid, tok, mac, true));
ipcMain.handle('router-unblock',  (_, { ip, sid, tok, mac }) => routerBlockMac(ip, sid, tok, mac, false));
ipcMain.handle('router-reboot',   (_, { ip, sid, tok }) => routerReboot(ip, sid, tok));
ipcMain.handle('router-wifi-pass',(_, { ip, sid, tok, ssid, pass }) => routerChangeWifiPassword(ip, sid, tok, ssid, pass));

// ADB
ipcMain.handle('adb-connect',     (_, { ip, port })         => adbConnect(ip, port));
ipcMain.handle('adb-autodiscover',(_, { subnet })           => adbAutoDiscover(subnet));
ipcMain.handle('adb-disconnect',  (_, { ip })               => adbDisconnect(ip));
ipcMain.handle('adb-devices',     ()                        => adbDevices());
ipcMain.handle('adb-screenshot',  (_, { ip })               => adbScreenshot(ip));
ipcMain.handle('adb-props',       (_, { ip })               => adbGetProps(ip));
ipcMain.handle('adb-apps',        (_, { ip })               => adbGetApps(ip));
ipcMain.handle('adb-all-apps',    (_, { ip })               => adbGetAllApps(ip));
ipcMain.handle('adb-uninstall',   (_, { ip, pkg })          => adbUninstallApp(ip, pkg));
ipcMain.handle('adb-launch',      (_, { ip, pkg })          => adbLaunchApp(ip, pkg));
ipcMain.handle('adb-kill-app',    (_, { ip, pkg })          => adbKillApp(ip, pkg));
ipcMain.handle('adb-lock',        (_, { ip })               => adbLockScreen(ip));
ipcMain.handle('adb-unlock',      (_, { ip, pin })          => adbUnlockScreen(ip, pin));
ipcMain.handle('adb-disable-lock',(_, { ip, pin })          => adbDisableLockScreen(ip, pin));
ipcMain.handle('adb-reboot',      (_, { ip })               => adbReboot(ip));
ipcMain.handle('adb-shutdown',    (_, { ip })               => adbShutdown(ip));
ipcMain.handle('adb-send-text',   (_, { ip, text })         => adbSendText(ip, text));
ipcMain.handle('adb-tap',         (_, { ip, x, y })         => adbTap(ip, x, y));
ipcMain.handle('adb-swipe',       (_, { ip, x1,y1,x2,y2,dur }) => adbSwipe(ip,x1,y1,x2,y2,dur));
ipcMain.handle('adb-key',         (_, { ip, keycode })      => adbKey(ip, keycode));
ipcMain.handle('adb-battery',     (_, { ip })               => adbGetBattery(ip));
ipcMain.handle('adb-wifi',        (_, { ip })               => adbGetWifi(ip));
ipcMain.handle('adb-location',    (_, { ip })               => adbGetLocation(ip));
ipcMain.handle('adb-contacts',    (_, { ip })               => adbGetContacts(ip));
ipcMain.handle('adb-sms',         (_, { ip })               => adbGetSMS(ip));
ipcMain.handle('adb-calls',       (_, { ip })               => adbGetCallLog(ip));
ipcMain.handle('adb-files',       (_, { ip, dir })          => adbListFiles(ip, dir));
ipcMain.handle('adb-pull',        (_, { ip, remote })       => adbPullFile(ip, remote));
ipcMain.handle('adb-running',     (_, { ip })               => adbGetRunningApps(ip));
ipcMain.handle('adb-storage',     (_, { ip })               => adbGetStorage(ip));
ipcMain.handle('adb-memory',      (_, { ip })               => adbGetMemory(ip));
ipcMain.handle('adb-cpu',         (_, { ip })               => adbGetCPU(ip));
ipcMain.handle('adb-volume',      (_, { ip, level })        => adbSetVolume(ip, level));
ipcMain.handle('adb-mute',        (_, { ip })               => adbMute(ip));
ipcMain.handle('adb-open-url',    (_, { ip, url })          => adbOpenUrl(ip, url));
ipcMain.handle('adb-wifi-toggle', (_, { ip, enable })       => adbWifiEnable(ip, enable));
ipcMain.handle('adb-bt-toggle',   (_, { ip, enable })       => adbBluetoothEnable(ip, enable));
ipcMain.handle('adb-airplane',    (_, { ip, enable })       => adbAirplaneMode(ip, enable));
ipcMain.handle('adb-brightness',  (_, { ip, level })        => adbScreenBrightness(ip, level));
ipcMain.handle('adb-record',      (_, { ip, secs })         => adbScreenRecord(ip, secs));
ipcMain.handle('adb-install',     async (_, { ip }) => {
  const result = await dialog.showOpenDialog({ filters: [{ name: 'APK', extensions: ['apk'] }] });
  if (result.canceled) return { ok: false, error: 'Cancelled' };
  return adbInstallApk(ip, result.filePaths[0]);
});
ipcMain.handle('adb-shell',       (_, { ip, cmd })  => adbShell(ip, cmd).then(o => ({ ok: true, output: o })).catch(e => ({ ok: false, error: e.message })));

// USB Setup: switch connected USB device to TCP mode so WiFi ADB works without Wireless Debugging
ipcMain.handle('adb-usb-setup', async () => {
  try {
    // Check for USB-connected devices (serial is not ip:port)
    const out = await adb(['devices', '-l']);
    const lines = out.split('\n').slice(1).filter(l => l.trim() && !l.startsWith('*'));
    const usbDevices = lines
      .map(l => { const p = l.trim().split(/\s+/); return { serial: p[0], state: p[1] }; })
      .filter(d => d.state === 'device' && !d.serial.includes(':'));

    if (!usbDevices.length) {
      return { ok: false, error: 'No USB device found. Make sure the phone is plugged in and you tapped "Allow" for USB debugging.' };
    }

    const results = [];
    for (const dev of usbDevices) {
      // Switch to TCP mode on port 5555
      const tcpOut = await adb(['-s', dev.serial, 'tcpip', '5555']).catch(e => e.message);
      // Get the device IP from the phone itself
      let phoneIp = null;
      try {
        // Try to get WiFi IP from the phone
        const ipRaw = await adb(['-s', dev.serial, 'shell', 'ip route']).catch(() => '');
        const m = ipRaw.match(/src\s+([\d.]+)/);
        if (m) phoneIp = m[1];
      } catch {}
      if (!phoneIp) {
        try {
          const ipRaw = await adb(['-s', dev.serial, 'shell', 'ifconfig wlan0']).catch(() => '');
          const m = ipRaw.match(/inet\s+(?:addr:)?([\d.]+)/);
          if (m) phoneIp = m[1];
        } catch {}
      }
      results.push({ serial: dev.serial, tcpOut, phoneIp });
    }

    return { ok: true, devices: results };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

// Scrcpy
ipcMain.handle('scrcpy-start',  (_, { ip, port, stealth }) => startScrcpy(ip, port, stealth !== false));
ipcMain.handle('scrcpy-stop',   (_, { ip })                => ({ ok: true, ...stopScrcpy(ip) }));
ipcMain.handle('scrcpy-active', ()                         => Object.keys(scrcpyProcs));

// Screen on/off + size for in-app mirror
ipcMain.handle('adb-screen-off',  (_, { ip }) => adbScreenOff(ip));
ipcMain.handle('adb-screen-on',   (_, { ip }) => adbScreenOn(ip));
ipcMain.handle('adb-screen-size', (_, { ip }) => adbGetScreenSize(ip));
