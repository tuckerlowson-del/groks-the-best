'use strict';
/* ─────────────────────────────────────────────────────
   WiFi Commander v2 — app.js
   made by https://discord.gg/jcjYXNpQ8X

   KEY FIX: ADB needs "ip:port" serial format everywhere.
   activeDevice = "192.168.8.5:5555"  ← passed to ALL adb calls
   activeIp     = "192.168.8.5"       ← display + scrcpy only
───────────────────────────────────────────────────── */

let routerSid = null, routerTok = null, routerIp = '192.168.8.1';
let activeDevice = null;   // "ip:port" e.g. "192.168.8.5:5555" — used for ALL adb calls
let activeIp = null;       // bare IP for scrcpy / display
let activePort = 5555;
let cachedApps = [];
let previewTimer = null;

// ─── Boot ────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  tick();
  setInterval(tick, 1000);

  // Auto-detect local subnet and prefill
  try {
    const info = await wfc.localInfo();
    document.getElementById('localInfo').innerHTML =
      `<b>Host:</b> ${info.hostname} &nbsp;|&nbsp; <b>OS:</b> ${info.platform}<br>` +
      info.ips.map(i => `<b>Local IP:</b> ${i.ip} <span style="color:var(--text3);font-size:11px">(${i.mac})</span>`).join('<br>');

    // Auto-fill subnet from first non-internal IPv4
    if (info.ips.length) {
      const parts = info.ips[0].ip.split('.');
      const sub = parts.slice(0, 3).join('.');
      document.getElementById('subnetIn').value = sub;
      document.getElementById('cfgSubnet').value = sub;
    }
  } catch (e) { console.warn('localInfo error', e); }

  // Updater listeners
  wfc.onUpdateAvailable(info => toast(`Update v${info.version} available — downloading…`, 'ok'));
  wfc.onUpdateDownloaded(info => toast(`v${info.version} ready — restart to apply!`, 'ok'));
});

function tick() {
  const el = document.getElementById('clock');
  if (el) el.textContent = new Date().toLocaleTimeString('en-ZA', { hour:'2-digit', minute:'2-digit', second:'2-digit' });
}

// ─── Navigation ──────────────────────────────────────
function showPage(id) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('nav button[data-page]').forEach(b => b.classList.remove('active'));
  const pg = document.getElementById(id);
  if (pg) pg.classList.add('active');
  const nb = document.querySelector(`nav button[data-page="${id}"]`);
  if (nb) nb.classList.add('active');
}
document.querySelectorAll('nav button[data-page]').forEach(b =>
  b.addEventListener('click', () => showPage(b.dataset.page))
);

// ─── Toast ───────────────────────────────────────────
function toast(msg, type = 'ok') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  document.getElementById('toastStack').append(el);
  setTimeout(() => el.classList.add('fade'), 3000);
  setTimeout(() => el.remove(), 3500);
}

// ─── Modal ───────────────────────────────────────────
function confirmAction(title, body, cb) {
  document.getElementById('mTitle').textContent = title;
  document.getElementById('mBody').innerHTML = body;
  document.getElementById('modal').style.display = 'flex';
  document.getElementById('mConfirm').onclick = () => { closeModal(); cb?.(); };
}
function closeModal() { document.getElementById('modal').style.display = 'none'; }

// ─── Status ──────────────────────────────────────────
function setStatus(label, sub) {
  const sl = document.getElementById('sLabel'); if (sl) sl.textContent = label;
  const ss = document.getElementById('sSub');   if (ss) ss.textContent = sub;
}

// ─── Helper: get active device serial (ip:port) ──────
function getSerial() { return activeDevice; }
function needDevice() {
  if (!activeDevice) { toast('Connect to an Android device first', 'warn'); return false; }
  return true;
}

// ══════════════════════════════════════════════════════
// NETWORK SCAN
// ══════════════════════════════════════════════════════
async function startScan() {
  const subnet = document.getElementById('subnetIn').value.trim() || '192.168.8';
  const grid = document.getElementById('scanGrid');
  const prog = document.getElementById('scanProg');
  const fill = document.getElementById('progFill');
  const lbl  = document.getElementById('progLbl');

  grid.innerHTML = '<div class="empty">⌁ Scanning ' + subnet + '.x — up to 30s…</div>';
  if (prog) prog.style.display = 'block';
  setStatus('SCANNING', subnet);

  let pct = 0;
  const t = setInterval(() => {
    pct = Math.min(pct + 0.6, 90);
    if (fill) fill.style.width = pct + '%';
    if (lbl)  lbl.textContent  = `Scanning ${subnet}.x — ${Math.round(pct)}%`;
  }, 300);

  try {
    const devs = await wfc.scanNetwork(subnet);
    clearInterval(t);
    if (fill) fill.style.width = '100%';
    if (lbl)  lbl.textContent  = `Done — ${devs.length} device(s) found`;
    const hd = document.getElementById('hDevices');
    if (hd) hd.textContent = devs.length;
    renderScanGrid(devs, grid);
    setStatus('SCAN DONE', `${devs.length} on ${subnet}`);
    toast(`Found ${devs.length} device(s) on ${subnet}`, 'ok');
  } catch (e) {
    clearInterval(t);
    grid.innerHTML = `<div class="empty">Scan error: ${e.message}</div>`;
    toast('Scan failed: ' + e.message, 'err');
    setStatus('ERROR', 'Scan failed');
  }
  setTimeout(() => { if (prog) prog.style.display = 'none'; }, 2500);
}

function renderScanGrid(devs, container) {
  if (!devs || !devs.length) { container.innerHTML = '<div class="empty">No devices found — check subnet</div>'; return; }
  container.innerHTML = '';
  for (const d of devs) {
    const card = document.createElement('div');
    card.className = 'dev-card';
    card.innerHTML = `
      <div class="dc-head">
        <div class="dc-icon">${getDevIcon(d.vendor)}</div>
        <div class="dc-dot"></div>
      </div>
      <div class="dc-ip">${d.ip}</div>
      <div class="dc-mac">${d.mac || 'MAC N/A'}</div>
      <div class="dc-name">${d.hostname || d.vendor || 'Unknown Device'}</div>
      <div class="dc-ping">Ping: ${d.ping != null ? d.ping + 'ms' : 'N/A'}</div>
      <div class="dc-acts">
        <button onclick="quickConnectAndroid('${d.ip}')">🤖 ADB Control</button>
        <button onclick="mirrorTarget('${d.ip}')">🖥 Mirror</button>
        <button onclick="pingOne('${d.ip}')">Ping</button>
        ${routerSid && d.mac ? `<button class="blk" onclick="routerBlockDev('${d.mac}','${d.ip}')">🚫 Block</button>` : ''}
      </div>`;
    container.appendChild(card);
  }
}

function getDevIcon(vendor) {
  if (!vendor) return '📱';
  const v = vendor.toLowerCase();
  if (v.includes('apple'))  return '🍎';
  if (v.includes('huawei')) return '📡';
  if (v.includes('google')) return '🤖';
  return '📱';
}

async function pingOne(ip) {
  toast(`Pinging ${ip}…`, 'warn');
  try {
    const r = await wfc.pingDevice(ip);
    toast(`${ip}: ${r.alive ? r.time + 'ms ✓' : 'unreachable ✗'}`, r.alive ? 'ok' : 'err');
  } catch (e) { toast('Ping error: ' + e.message, 'err'); }
}

function quickConnectAndroid(ip) {
  // fill the connect form and jump to android page
  document.getElementById('devIp').value   = ip;
  document.getElementById('devPort').value = 5555;
  showPage('android');
  toast(`Target set → ${ip}. Hit CONNECT.`, 'ok');
}

function mirrorTarget(ip) {
  document.getElementById('mirrorIp').value   = ip;
  document.getElementById('mirrorPort').value = 5555;
  showPage('mirror');
}

// ══════════════════════════════════════════════════════
// ROUTER
// ══════════════════════════════════════════════════════
async function doRouterLogin() {
  routerIp = document.getElementById('rIp').value.trim() || '192.168.8.1';
  const pass = document.getElementById('rPass').value;
  if (!pass) { toast('Enter router password', 'warn'); return; }

  const btn = document.getElementById('rLoginBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'CONNECTING…'; }
  document.getElementById('rBadge').textContent = 'CONNECTING…';
  setStatus('ROUTER', 'Connecting to ' + routerIp);

  try {
    const r = await wfc.routerLogin(routerIp, pass);
    if (r.ok) {
      routerSid = r.sessionId;
      routerTok = r.token;
      document.getElementById('rBadge').textContent = 'CONNECTED ✓';
      document.getElementById('rBadge').className   = 'badge green';
      const rp = document.getElementById('routerPanels');
      if (rp) rp.style.display = 'block';
      const rb = document.getElementById('routerBadge');
      if (rb) { rb.textContent = 'ROUTER: OK'; rb.className = 'badge green'; }
      toast('Router connected ✓', 'ok');
      setStatus('ROUTER ONLINE', routerIp);
      loadRouterStatus();
      loadRouterDevices();
    } else {
      document.getElementById('rBadge').textContent = 'FAILED';
      document.getElementById('rBadge').className   = 'badge red';
      toast('Login failed — ' + (r.error || 'wrong password?'), 'err');
    }
  } catch (e) {
    toast('Router error: ' + e.message, 'err');
    document.getElementById('rBadge').textContent = 'ERROR';
    document.getElementById('rBadge').className   = 'badge red';
  }
  if (btn) { btn.disabled = false; btn.textContent = 'CONNECT'; }
}

async function loadRouterStatus() {
  if (!routerSid) { toast('Connect to router first', 'warn'); return; }
  try {
    const r = await wfc.routerStatus(routerIp, routerSid, routerTok);
    if (!r.ok) { toast('Status failed: ' + r.error, 'err'); return; }
    const bars = parseInt(r.signal) || 0;
    const el = document.getElementById('rStatGrid');
    if (!el) return;
    el.innerHTML = `
      <div class="sc"><small>SIGNAL</small><b>${'█'.repeat(bars)}${'░'.repeat(Math.max(0,5-bars))} ${bars}/5</b></div>
      <div class="sc"><small>NETWORK TYPE</small><b>${r.networkType || 'N/A'}</b></div>
      <div class="sc"><small>OPERATOR</small><b>${r.operator || 'N/A'}</b></div>
      <div class="sc"><small>WAN IP</small><b>${r.wanIp || 'N/A'}</b></div>
      <div class="sc"><small>DOWNLOAD</small><b>${fmtSpeed(r.downloadSpeed)}</b></div>
      <div class="sc"><small>UPLOAD</small><b>${fmtSpeed(r.uploadSpeed)}</b></div>
      <div class="sc"><small>TOTAL DOWN</small><b>${fmtBytes(r.totalDownload)}</b></div>
      <div class="sc"><small>TOTAL UP</small><b>${fmtBytes(r.totalUpload)}</b></div>
      <div class="sc"><small>FIRMWARE</small><b>${r.swVersion || 'N/A'}</b></div>
      <div class="sc"><small>DEVICE</small><b>${r.deviceName || 'N/A'}</b></div>`;
    const hd = document.getElementById('hDown');
    const hu = document.getElementById('hUp');
    if (hd) hd.textContent = fmtSpeed(r.downloadSpeed);
    if (hu) hu.textContent = fmtSpeed(r.uploadSpeed);
  } catch (e) { toast('Status error: ' + e.message, 'err'); }
}

async function loadRouterDevices() {
  if (!routerSid) { toast('Connect to router first', 'warn'); return; }
  const grid = document.getElementById('rDevGrid');
  if (!grid) return;
  grid.innerHTML = '<div class="empty">Loading…</div>';
  try {
    const r = await wfc.routerDevices(routerIp, routerSid, routerTok);
    if (!r.ok) { grid.innerHTML = `<div class="empty">Failed: ${r.error}</div>`; return; }
    if (!r.devices || !r.devices.length) { grid.innerHTML = '<div class="empty">No devices from router</div>'; return; }
    grid.innerHTML = '';
    for (const d of r.devices) {
      const card = document.createElement('div');
      card.className = 'dev-card';
      card.innerHTML = `
        <div class="dc-head"><div class="dc-icon">📱</div>
          <div class="dc-dot" style="${d.active ? '' : 'background:var(--danger)'}"></div></div>
        <div class="dc-ip">${d.ip || 'N/A'}</div>
        <div class="dc-mac">${d.mac || 'N/A'}</div>
        <div class="dc-name">${d.hostname || 'Unknown'}</div>
        <div class="dc-ping">${d.active ? '● Active' : '○ Inactive'}</div>
        <div class="dc-acts">
          ${d.mac ? `<button class="blk" onclick="routerBlockDev('${d.mac}','${d.ip||''}')">🚫 Block</button>` : ''}
          ${d.mac ? `<button onclick="routerUnblockDev('${d.mac}')">✓ Unblock</button>` : ''}
          ${d.ip  ? `<button onclick="quickConnectAndroid('${d.ip}')">🤖 Control</button>` : ''}
        </div>`;
      grid.appendChild(card);
    }
  } catch (e) {
    grid.innerHTML = `<div class="empty">Error: ${e.message}</div>`;
  }
}

async function routerBlockDev(mac, ip) {
  if (!mac) { toast('No MAC address', 'warn'); return; }
  if (!routerSid) { toast('Connect to router first', 'warn'); return; }
  confirmAction('Block Device', `Block <b>${ip || mac}</b> from WiFi?`, async () => {
    try {
      const r = await wfc.routerBlock(routerIp, routerSid, routerTok, mac);
      toast(r.ok ? `${ip || mac} blocked ✓` : 'Block failed: ' + (r.error||''), r.ok ? 'ok' : 'err');
      setTimeout(loadRouterDevices, 800);
    } catch (e) { toast('Block error: ' + e.message, 'err'); }
  });
}

async function routerUnblockDev(mac) {
  if (!mac) { toast('No MAC address', 'warn'); return; }
  try {
    const r = await wfc.routerUnblock(routerIp, routerSid, routerTok, mac);
    toast(r.ok ? 'Unblocked ✓' : 'Unblock failed', r.ok ? 'ok' : 'err');
    setTimeout(loadRouterDevices, 800);
  } catch (e) { toast('Unblock error: ' + e.message, 'err'); }
}

async function doRouterReboot() {
  confirmAction('Reboot Router', 'This will drop all WiFi connections for ~30 seconds.', async () => {
    try {
      await wfc.routerReboot(routerIp, routerSid, routerTok);
      toast('Router rebooting… WiFi drops for ~30s', 'warn');
      routerSid = null; routerTok = null;
      const rp = document.getElementById('routerPanels');
      const rb = document.getElementById('routerBadge');
      if (rp) rp.style.display = 'none';
      if (rb) { rb.textContent = 'ROUTER: --'; rb.className = 'badge'; }
      document.getElementById('rBadge').textContent = 'NOT CONNECTED';
      document.getElementById('rBadge').className   = 'badge';
    } catch (e) { toast('Reboot error: ' + e.message, 'err'); }
  });
}

async function changeWifiPass() {
  const ssid = document.getElementById('rSSID').value.trim();
  const np   = document.getElementById('rNewPass').value;
  if (!ssid || !np) { toast('Enter SSID and new password', 'warn'); return; }
  if (np.length < 8) { toast('Password must be 8+ characters', 'warn'); return; }
  confirmAction('Change WiFi Password', `Change password for <b>${ssid}</b>?<br>⚠ All devices will disconnect.`, async () => {
    try {
      const r = await wfc.routerWifiPass(routerIp, routerSid, routerTok, ssid, np);
      toast(r.ok ? 'WiFi password changed ✓ — reconnect!' : 'Change failed: ' + (r.error||''), r.ok ? 'ok' : 'err');
    } catch (e) { toast('Error: ' + e.message, 'err'); }
  });
}

// ══════════════════════════════════════════════════════
// USB SETUP — switches USB device to TCP mode
// ══════════════════════════════════════════════════════
async function usbSetup() {
  const btn = document.getElementById('usbSetupBtn');
  const status = document.getElementById('usbSetupStatus');

  if (btn) { btn.disabled = true; btn.textContent = '🔌 Switching to WiFi mode…'; }
  if (status) { status.style.display = 'block'; status.style.color = 'var(--text2)'; status.textContent = 'Checking for USB connected device…'; }

  try {
    const r = await wfc.adbUsbSetup();

    if (!r.ok) {
      if (status) {
        status.style.color = 'var(--danger)';
        status.innerHTML = `❌ ${r.error}<br><small style="color:var(--text3)">Plug phone in via USB → unlock phone → tap <b>Allow</b> when it asks for USB debugging</small>`;
      }
      toast('USB setup failed: ' + r.error, 'err');
    } else {
      const dev = r.devices[0];
      const ip  = dev?.phoneIp;

      if (status) {
        status.style.color = 'var(--success)';
        status.innerHTML = `✅ WiFi ADB enabled on port 5555!<br>` +
          (ip ? `📱 Phone IP detected: <b style="color:var(--accent)">${ip}</b> — unplug cable, then hit AUTO-DISCOVER` : `Phone IP not auto-detected — unplug cable, hit AUTO-DISCOVER`) +
          `<br><small style="color:var(--text3)">You can now unplug the USB cable</small>`;
      }

      if (ip) {
        document.getElementById('devIp').value   = ip;
        document.getElementById('devPort').value = 5555;
      }

      toast(ip ? `USB setup done ✓ — unplug cable, device IP: ${ip}` : 'USB setup done ✓ — unplug cable, then AUTO-DISCOVER', 'ok');
    }
  } catch (e) {
    if (status) { status.style.color = 'var(--danger)'; status.textContent = 'Error: ' + e.message; }
    toast('USB setup error: ' + e.message, 'err');
  }

  if (btn) { btn.disabled = false; btn.textContent = '🔌 USB SETUP — plug in cable, click this, unplug'; }
}

// ══════════════════════════════════════════════════════
// ADB AUTO-DISCOVER  ← the real one that actually works
// ══════════════════════════════════════════════════════
async function adbAutoDiscover() {
  const subnet = document.getElementById('subnetIn').value.trim() || '192.168.8';
  const btn    = document.getElementById('autoDiscoverBtn');
  const list   = document.getElementById('autoDiscoverList');

  if (btn) { btn.disabled = true; btn.textContent = '🔍 Scanning for Android devices…'; }
  if (list) { list.style.display = 'block'; list.innerHTML = `<div style="color:var(--text2);padding:14px;text-align:center">Scanning ${subnet}.x for Android devices on port 5555…<br><small>Make sure <b>Wireless Debugging</b> is ON on the phone</small></div>`; }
  setStatus('DISCOVERING', subnet);

  try {
    const results = await wfc.adbAutoDiscover(subnet);
    if (btn) { btn.disabled = false; btn.textContent = '🔍 AUTO-DISCOVER ANDROID DEVICES'; }

    if (!results || results.length === 0) {
      if (list) list.innerHTML = `<div style="color:var(--warn);padding:14px;text-align:center">
        No Android devices found on ${subnet}.x<br>
        <small>• Enable <b>Wireless Debugging</b> in Settings → Developer Options<br>
        • Make sure the phone is on the same WiFi<br>
        • Try entering the IP manually and hit CONNECT</small></div>`;
      toast('No Android devices found', 'warn');
      setStatus('READY', 'No devices found');
      return;
    }

    if (list) {
      list.innerHTML = results.map(d => `
        <div class="autodiscover-item" onclick="selectDiscovered('${d.ip}', ${d.port})">
          <span style="font-size:22px">📱</span>
          <div style="flex:1;min-width:0">
            <div style="font-weight:700;color:${d.connected ? 'var(--success)' : 'var(--text)'}">
              ${d.model || 'Android Device'}
            </div>
            <div style="font-family:var(--mono);font-size:12px;color:var(--accent)">${d.ip}:${d.port}</div>
            <div style="font-size:10px;color:var(--text3)">${d.source === 'already-connected' ? 'Already in ADB device list' : 'Found via network scan'}</div>
          </div>
          <button onclick="event.stopPropagation();selectDiscovered('${d.ip}',${d.port})"
            style="background:var(--accent);color:#000;border:none;border-radius:6px;padding:6px 14px;font-weight:700;cursor:pointer;flex-shrink:0">
            ${d.connected ? '✔ USE' : '→ CONNECT'}
          </button>
        </div>`).join('');
    }

    toast(`Found ${results.length} device(s) — click one to connect`, 'ok');
    setStatus('DISCOVER DONE', `${results.length} found`);

    // Auto-select if only one and already connected
    const autoConn = results.filter(d => d.connected);
    if (autoConn.length === 1 && results.length === 1) {
      setTimeout(() => selectDiscovered(autoConn[0].ip, autoConn[0].port), 400);
    }
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = '🔍 AUTO-DISCOVER ANDROID DEVICES'; }
    if (list) list.innerHTML = `<div style="color:var(--danger);padding:14px">Discovery error: ${e.message}</div>`;
    toast('Discovery failed: ' + e.message, 'err');
  }
}

function selectDiscovered(ip, port) {
  document.getElementById('devIp').value   = ip;
  document.getElementById('devPort').value = port;
  const dl = document.getElementById('autoDiscoverList');
  if (dl) dl.style.display = 'none';
  // Auto-connect
  adbConnect();
}

// ══════════════════════════════════════════════════════
// ADB CONNECT / DISCONNECT
// ══════════════════════════════════════════════════════
async function adbConnect() {
  const ip   = document.getElementById('devIp').value.trim();
  const port = parseInt(document.getElementById('devPort').value) || 5555;

  if (!ip) { toast('Enter device IP address', 'warn'); return; }

  const btn = document.getElementById('adbConnBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'CONNECTING…'; }
  setStatus('CONNECTING', `${ip}:${port}`);
  toast(`Connecting to ${ip}:${port}…`, 'warn');

  try {
    const r = await wfc.adbConnect(ip, port);
    if (r.ok) {
      // *** THE FIX: activeDevice = "ip:port" — this is the ADB serial ***
      activeDevice = `${ip}:${port}`;
      activeIp     = ip;
      activePort   = port;

      // Sync mirror form
      const mi = document.getElementById('mirrorIp');
      const mp = document.getElementById('mirrorPort');
      if (mi) mi.value = ip;
      if (mp) mp.value = port;

      // Update badges + UI
      setConnectedUI(ip, port, true);
      toast(`Connected to ${ip}:${port} ✓`, 'ok');
      setStatus('ADB ONLINE', activeDevice);
    } else {
      toast(`Connect failed — check: Wireless Debugging ON? Same WiFi? Paired to this PC?`, 'err');
      setStatus('FAILED', 'ADB connect failed');
    }
  } catch (e) {
    toast('ADB error: ' + e.message, 'err');
    setStatus('ERROR', e.message);
  }
  if (btn) { btn.disabled = false; btn.textContent = 'CONNECT'; }
}

async function adbDisconnect() {
  if (!activeDevice) { toast('Not connected', 'warn'); return; }
  try { await wfc.adbDisconnect(activeDevice); } catch {}
  activeDevice = null; activeIp = null;
  setConnectedUI('--', 5555, false);
  toast('Disconnected', 'warn');
  setStatus('READY', 'Disconnected');
}

function setConnectedUI(ip, port, connected) {
  const adbSt  = document.getElementById('adbStatus');
  const adbBdg = document.getElementById('adbBadge');
  const hAndr  = document.getElementById('hAndroid');
  const dbIp   = document.getElementById('dbIp');
  const devBar = document.getElementById('deviceBar');
  const ctrl   = document.getElementById('androidControls');

  if (adbSt)  { adbSt.textContent = connected ? 'CONNECTED ✓' : 'DISCONNECTED'; adbSt.className = connected ? 'badge green' : 'badge'; }
  if (adbBdg) { adbBdg.textContent = connected ? `ADB: ${ip}` : 'ADB: --'; adbBdg.className = connected ? 'badge green' : 'badge'; }
  if (hAndr)  hAndr.textContent  = connected ? ip : '--';
  if (dbIp)   dbIp.textContent   = connected ? `${ip}:${port}` : '--';
  if (devBar) devBar.style.display  = connected ? 'flex' : 'none';
  if (ctrl)   ctrl.style.display    = connected ? 'block' : 'none';
}

async function refreshAdbDevices() {
  try {
    const devs = await wfc.adbDevices();
    const el = document.getElementById('adbDevList');
    if (!el) return;
    if (!devs || !devs.length) { el.innerHTML = '<div class="empty">No ADB devices found — connect one first</div>'; return; }
    el.innerHTML = devs.map(d => {
      const parts = d.serial.split(':');
      const dip   = parts[0];
      const dprt  = parseInt(parts[1]) || 5555;
      return `<div class="dev-row" style="display:flex;align-items:center;gap:10px;padding:10px;background:var(--card2);border-radius:8px;margin-bottom:8px">
        <span style="font-family:var(--mono);color:var(--accent);flex:1">${d.serial}</span>
        <span class="badge green">${d.state}</span>
        <button class="btn-sec sm" onclick="useDevice('${d.serial}','${dip}',${dprt})">USE</button>
      </div>`;
    }).join('');
  } catch (e) {
    toast('Error listing devices: ' + e.message, 'err');
  }
}

function useDevice(serial, ip, port) {
  activeDevice = serial;
  activeIp     = ip;
  activePort   = port;
  document.getElementById('devIp').value   = ip;
  document.getElementById('devPort').value = port;
  setConnectedUI(ip, port, true);
  toast(`Using ${serial} ✓`, 'ok');
}

// ══════════════════════════════════════════════════════
// ANDROID ACTIONS — all use activeDevice (ip:port)
// ══════════════════════════════════════════════════════
async function aa(action) {
  if (!needDevice()) return;
  const serial = activeDevice;  // "192.168.8.5:5555" — correct ADB serial

  try {
    switch (action) {

      case 'lock': {
        await wfc.adbLock(serial);
        toast('Screen locked ✓', 'ok');
        break;
      }
      case 'unlock': {
        const pin = document.getElementById('unlockPin')?.value || '';
        toast(pin ? 'Unlocking with PIN…' : 'Unlocking screen…', 'warn');
        const r = await wfc.adbUnlock(serial, pin);
        toast('Unlock sent ✓ [' + (r.steps || []).join(', ') + ']', 'ok');
        break;
      }
      case 'disable-lock': {
        const pin = document.getElementById('unlockPin')?.value || '';
        toast('Disabling lock screen permanently…', 'warn');
        const r2 = await wfc.adbDisableLock(serial, pin);
        const s = Object.entries(r2.results || {}).map(([k,v])=>`${k}:${v}`).join(' | ');
        toast('Lock screen disabled ✓ ' + s, 'ok');
        break;
      }
      case 'reboot': {
        confirmAction('Reboot Device', `Reboot <b>${serial}</b>?`, async () => {
          await wfc.adbReboot(serial);
          toast('Rebooting…', 'warn');
          setTimeout(adbDisconnect, 3000);
        });
        break;
      }
      case 'shutdown': {
        confirmAction('Shutdown Device', `Shut down <b>${serial}</b>?`, async () => {
          await wfc.adbShutdown(serial);
          toast('Shutting down…', 'warn');
          setTimeout(adbDisconnect, 3000);
        });
        break;
      }
      case 'mute': {
        await wfc.adbMute(serial);
        toast('Device muted ✓', 'ok');
        break;
      }
      case 'screenshot': {
        toast('Taking screenshot…', 'warn');
        const b64 = await wfc.adbScreenshot(serial);
        const w = window.open('');
        w.document.write(`<!DOCTYPE html><html><head><title>Screenshot — ${serial}</title></head>
          <body style="margin:0;background:#000;display:flex;align-items:center;justify-content:center;min-height:100vh">
          <img src="${b64}" style="max-width:100%;max-height:100vh"></body></html>`);
        toast('Screenshot opened ✓', 'ok');
        break;
      }
      case 'record': {
        toast('Recording 10s to /sdcard/wfc_rec.mp4…', 'warn');
        const r = await wfc.adbRecord(serial, 10);
        toast(r.ok ? 'Done → /sdcard/wfc_rec.mp4 ✓' : 'Record failed', r.ok ? 'ok' : 'err');
        break;
      }
      case 'volume': {
        const lvl = parseInt(document.getElementById('volLevel')?.value ?? 8);
        await wfc.adbVolume(serial, lvl);
        toast(`Volume → ${lvl}/15 ✓`, 'ok');
        break;
      }
      case 'brightness': {
        const lvl = parseInt(document.getElementById('brightness')?.value ?? 128);
        await wfc.adbBrightness(serial, lvl);
        toast(`Brightness → ${lvl}% ✓`, 'ok');
        break;
      }
      case 'send-text': {
        const txt = document.getElementById('sendText')?.value;
        if (!txt) { toast('Enter text to send', 'warn'); return; }
        await wfc.adbSendText(serial, txt);
        toast('Text sent ✓', 'ok');
        break;
      }
      case 'open-url': {
        let url = document.getElementById('openUrl')?.value.trim();
        if (!url) { toast('Enter a URL', 'warn'); return; }
        if (!url.startsWith('http')) url = 'https://' + url;
        await wfc.adbOpenUrl(serial, url);
        toast('URL opened on device ✓', 'ok');
        break;
      }
      case 'wifi-on':      { await wfc.adbWifiToggle(serial, true);  toast('WiFi ON ✓', 'ok');       break; }
      case 'wifi-off':     { await wfc.adbWifiToggle(serial, false); toast('WiFi OFF ✓', 'warn');    break; }
      case 'bt-on':        { await wfc.adbBtToggle(serial, true);    toast('Bluetooth ON ✓', 'ok'); break; }
      case 'bt-off':       { await wfc.adbBtToggle(serial, false);   toast('Bluetooth OFF ✓', 'warn'); break; }
      case 'airplane-on':  { await wfc.adbAirplane(serial, true);    toast('Airplane mode ON ✓', 'warn'); break; }
      case 'airplane-off': { await wfc.adbAirplane(serial, false);   toast('Airplane mode OFF ✓', 'ok'); break; }
      case 'install': {
        const r = await wfc.adbInstall(serial);
        toast(r.ok ? 'APK installed ✓' : (r.error || 'Install failed'), r.ok ? 'ok' : 'err');
        break;
      }
      case 'mirror': showPage('mirror'); break;

      default: toast('Unknown action: ' + action, 'warn');
    }
  } catch (e) {
    toast(`${action} failed: ${e.message}`, 'err');
  }
}

// Key events — also use serial
async function sendKey(code) {
  if (!needDevice()) return;
  try {
    await wfc.adbKey(activeDevice, code);
    toast(`Key ${code} ✓`, 'ok');
  } catch (e) { toast('Key error: ' + e.message, 'err'); }
}

// ── Apps ─────────────────────────────────────────────
async function loadApps(all = false) {
  if (!needDevice()) return;
  const el = document.getElementById('appList');
  if (el) el.innerHTML = '<div class="empty">Loading…</div>';
  toast('Loading apps…', 'warn');
  try {
    cachedApps = all ? await wfc.adbAllApps(activeDevice) : await wfc.adbApps(activeDevice);
    renderApps(cachedApps);
    toast(`${cachedApps.length} apps loaded ✓`, 'ok');
  } catch (e) {
    if (el) el.innerHTML = '<div class="empty">Error: ' + e.message + '</div>';
    toast('Failed to load apps: ' + e.message, 'err');
  }
}

function renderApps(apps) {
  const el = document.getElementById('appList');
  if (!el) return;
  if (!apps || !apps.length) { el.innerHTML = '<div class="empty">No apps — load first</div>'; return; }
  el.innerHTML = apps.map(pkg => `
    <div class="app-row">
      <span class="app-pkg">${pkg}</span>
      <div style="display:flex;gap:6px;flex-shrink:0">
        <button class="btn-sec sm" onclick="launchApp('${pkg}')">▶</button>
        <button class="btn-sec sm" onclick="killApp('${pkg}')">■</button>
        <button class="btn-danger sm" onclick="uninstallApp('${pkg}')">✕</button>
      </div>
    </div>`).join('');
}

async function launchApp(pkg) {
  if (!needDevice()) return;
  try {
    const r = await wfc.adbLaunch(activeDevice, pkg);
    toast(r.ok ? `${pkg} launched ✓` : 'Launch failed: ' + r.msg, r.ok ? 'ok' : 'err');
  } catch (e) { toast('Launch error: ' + e.message, 'err'); }
}

async function killApp(pkg) {
  if (!needDevice()) return;
  try {
    await wfc.adbKillApp(activeDevice, pkg);
    toast(`${pkg} killed ✓`, 'warn');
  } catch (e) { toast('Kill error: ' + e.message, 'err'); }
}

async function uninstallApp(pkg) {
  if (!needDevice()) return;
  confirmAction('Uninstall', `Remove <b>${pkg}</b>?`, async () => {
    try {
      const r = await wfc.adbUninstall(activeDevice, pkg);
      toast(r.ok ? `${pkg} uninstalled ✓` : r.msg, r.ok ? 'ok' : 'err');
      if (r.ok) { cachedApps = cachedApps.filter(a => a !== pkg); renderApps(cachedApps); }
    } catch (e) { toast('Uninstall error: ' + e.message, 'err'); }
  });
}

function filterApps() {
  const q = (document.getElementById('appSearch')?.value || '').toLowerCase();
  renderApps(cachedApps.filter(a => a.toLowerCase().includes(q)));
}

// ══════════════════════════════════════════════════════
// SCREEN MIRROR — In-App Interactive + Scrcpy External
// ══════════════════════════════════════════════════════
let phoneW = 1080, phoneH = 1920;  // real device resolution
let stealthActive = false;         // tracks if phone screen is off
let mirrorFrameCount = 0;
let mirrorFpsTimer = null;

// ── INTERACTIVE IN-APP MIRROR ──────────────────────────
async function startInteractiveMirror(stealth) {
  if (!needDevice()) return;
  const ip   = document.getElementById('mirrorIp')?.value.trim() || activeIp;
  const port = parseInt(document.getElementById('mirrorPort')?.value) || activePort || 5555;
  if (!ip) { toast('Set device IP first', 'warn'); return; }

  // Get real phone resolution
  try {
    const sz = await wfc.adbScreenSize(activeDevice);
    if (sz.ok) { phoneW = sz.w; phoneH = sz.h; }
    document.getElementById('mirrorResLabel').textContent = `${phoneW}×${phoneH}`;
  } catch {}

  // Show UI
  const img = document.getElementById('previewImg');
  const ph  = document.getElementById('mirrorPlaceholder');
  const kg  = document.getElementById('mirrorKeyGrid');
  if (img) img.style.display = 'block';
  if (ph)  ph.style.display  = 'none';
  if (kg)  kg.style.display  = 'grid';

  // Setup click-to-tap
  _setupMirrorClickHandlers(img);

  // Stealth — turn phone screen off
  if (stealth) {
    try { await wfc.adbScreenOff(activeDevice); } catch {}
    stealthActive = true;
    const btn = document.getElementById('stealthToggleBtn');
    if (btn) { btn.textContent = '🌑 SCREEN OFF'; btn.style.color = '#ff4466'; }
    toast('Stealth ON — their screen is black, you see everything', 'ok');
  } else {
    stealthActive = false;
    const btn = document.getElementById('stealthToggleBtn');
    if (btn) { btn.textContent = '🌑 STEALTH ON'; btn.style.color = ''; }
    toast('Mirror started — their screen is ON', 'ok');
  }

  // Start fast refresh loop
  stopLivePreview(); // clear any old timer
  const refreshMs = Math.max(100, parseInt(document.getElementById('mirrorRefreshMs')?.value) || 400);
  mirrorFrameCount = 0;
  previewTimer = setInterval(async () => {
    try {
      const b64 = await wfc.adbScreenshot(activeDevice);
      if (img && b64) { img.src = b64; mirrorFrameCount++; }
    } catch {}
  }, refreshMs);

  // FPS counter
  clearInterval(mirrorFpsTimer);
  mirrorFpsTimer = setInterval(() => {
    const fps = (mirrorFrameCount / 3).toFixed(1);
    mirrorFrameCount = 0;
    const el = document.getElementById('mirrorFps');
    if (el) el.textContent = fps + ' fps';
  }, 3000);
}

// ── CLICK-TO-TAP + DRAG-TO-SWIPE ──────────────────────
function _setupMirrorClickHandlers(img) {
  if (!img || img._wfcHandlersSet) return;
  img._wfcHandlersSet = true;

  let dragStart = null;

  img.addEventListener('mousedown', (e) => {
    e.preventDefault();
    dragStart = { x: e.offsetX, y: e.offsetY, t: Date.now() };
  });

  img.addEventListener('mouseup', async (e) => {
    if (!dragStart || !activeDevice) return;
    const dx = e.offsetX - dragStart.x;
    const dy = e.offsetY - dragStart.y;
    const dist = Math.sqrt(dx*dx + dy*dy);
    const held = Date.now() - dragStart.t;

    // Scale from displayed image coords to real phone coords
    const rect = img.getBoundingClientRect();
    const scaleX = phoneW / rect.width;
    const scaleY = phoneH / rect.height;

    if (dist < 8 && held < 500) {
      // TAP
      const px = Math.round(dragStart.x * scaleX);
      const py = Math.round(dragStart.y * scaleY);
      _showTapRipple(e.offsetX, e.offsetY);
      try { await wfc.adbTap(activeDevice, px, py); } catch {}
    } else if (dist >= 8) {
      // SWIPE
      const x1 = Math.round(dragStart.x * scaleX);
      const y1 = Math.round(dragStart.y * scaleY);
      const x2 = Math.round(e.offsetX * scaleX);
      const y2 = Math.round(e.offsetY * scaleY);
      const dur = Math.max(100, Math.min(held, 800));
      try { await wfc.adbSwipe(activeDevice, x1, y1, x2, y2, dur); } catch {}
    }
    dragStart = null;
  });

  img.addEventListener('contextmenu', e => e.preventDefault());
}

function _showTapRipple(x, y) {
  const ripple = document.getElementById('tapRipple');
  if (!ripple) return;
  const wrap = document.getElementById('mirrorScreenWrap');
  if (!wrap) return;
  const img = document.getElementById('previewImg');
  const imgRect = img.getBoundingClientRect();
  const wrapRect = wrap.getBoundingClientRect();
  const rx = imgRect.left - wrapRect.left + x;
  const ry = imgRect.top  - wrapRect.top  + y;
  ripple.style.left = rx + 'px';
  ripple.style.top  = ry + 'px';
  ripple.style.display = 'block';
  ripple.style.opacity = '1';
  ripple.style.transform = 'translate(-50%,-50%) scale(1)';
  ripple.style.transition = 'none';
  requestAnimationFrame(() => {
    ripple.style.transition = 'opacity .3s ease, transform .3s ease';
    ripple.style.opacity = '0';
    ripple.style.transform = 'translate(-50%,-50%) scale(2.5)';
  });
  setTimeout(() => { ripple.style.display = 'none'; }, 350);
}

// Toggle phone screen on/off while staying in mirror
async function toggleStealthScreen() {
  if (!needDevice()) return;
  const btn = document.getElementById('stealthToggleBtn');
  if (stealthActive) {
    try { await wfc.adbScreenOn(activeDevice); } catch {}
    stealthActive = false;
    if (btn) { btn.textContent = '🌑 STEALTH ON'; btn.style.color = ''; }
    toast('Phone screen turned ON', 'ok');
  } else {
    try { await wfc.adbScreenOff(activeDevice); } catch {}
    stealthActive = true;
    if (btn) { btn.textContent = '🌑 SCREEN OFF'; btn.style.color = '#ff4466'; }
    toast('Phone screen turned OFF (stealth)', 'ok');
  }
}

// Send keyevent from mirror key buttons
async function mirrorKey(code) {
  if (!activeDevice) return;
  try { await wfc.adbKey(activeDevice, code); } catch {}
}

// ── SCRCPY EXTERNAL WINDOW ─────────────────────────────
async function startScrcpyExternal(stealth) {
  const ip   = document.getElementById('mirrorIp')?.value.trim() || activeIp;
  const port = parseInt(document.getElementById('mirrorPort')?.value) || activePort || 5555;
  if (!ip) { toast('Set device IP first', 'warn'); return; }
  toast(stealth ? 'Stealth window launching — their screen goes black…' : 'Mirror window launching…', 'warn');
  try {
    const r = await wfc.scrcpyStart(ip, port, stealth);
    toast(r.ok ? (stealth ? '🌑 Stealth window open — their screen is OFF ✓' : '🖥 Mirror window open ✓') : 'scrcpy failed: ' + r.error, r.ok ? 'ok' : 'err');
  } catch (e) { toast('scrcpy error: ' + e.message, 'err'); }
}

async function stopScrcpyExternal() {
  const ip = document.getElementById('mirrorIp')?.value.trim() || activeIp;
  if (ip) { try { await wfc.scrcpyStop(ip); } catch {} }
  toast('scrcpy window closed', 'warn');
}

// Keep old names working (called from Android page + scan)
async function startMirrorStealth() { return startScrcpyExternal(true); }
async function startMirrorNormal()  { return startScrcpyExternal(false); }

async function stopMirror() {
  stopLivePreview();
  const ip = document.getElementById('mirrorIp')?.value.trim() || activeIp;
  if (ip) { try { await wfc.scrcpyStop(ip); } catch {} }
  if (stealthActive) {
    try { await wfc.adbScreenOn(activeDevice); } catch {}
    stealthActive = false;
  }
  const img = document.getElementById('previewImg');
  const ph  = document.getElementById('mirrorPlaceholder');
  const kg  = document.getElementById('mirrorKeyGrid');
  if (img) img.style.display = 'none';
  if (ph)  ph.style.display  = 'block';
  if (kg)  kg.style.display  = 'none';
  clearInterval(mirrorFpsTimer);
  toast('Mirror stopped', 'warn');
}

function startLivePreview() {
  // Legacy: just start interactive mirror without stealth
  startInteractiveMirror(false);
}

function stopLivePreview() {
  clearInterval(previewTimer); previewTimer = null;
  clearInterval(mirrorFpsTimer); mirrorFpsTimer = null;
}

// ══════════════════════════════════════════════════════
// FILE MANAGER
// ══════════════════════════════════════════════════════
async function browseFiles() {
  if (!needDevice()) return;
  const dir  = document.getElementById('filePath')?.value.trim() || '/sdcard/';
  const list = document.getElementById('fileList');
  if (list) list.innerHTML = '<div class="empty">Loading…</div>';

  try {
    const files = await wfc.adbFiles(activeDevice, dir);
    renderBreadcrumb(dir);
    if (!files || !files.length) {
      if (list) list.innerHTML = '<div class="empty">Empty or no permission</div>';
      return;
    }
    if (!list) return;
    list.innerHTML = files.map(f => {
      const parts = f.trim().split(/\s+/);
      const name  = parts[parts.length - 1];
      if (!name || name === '.' || name === '..') return '';
      const isDir = f.startsWith('d') || f.startsWith('l');
      const next  = dir.replace(/\/$/, '') + '/' + name + (isDir ? '/' : '');
      return `<div class="file-row">
        <span class="file-icon">${isDir ? '📁' : getFileIcon(name)}</span>
        <span class="file-name" title="${next}">${name}</span>
        ${isDir
          ? `<button class="btn-sec sm" onclick="navFile('${next}')">OPEN →</button>`
          : `<button class="btn-sec sm" onclick="pullFile('${next}')">⬇ PULL</button>`}
      </div>`;
    }).filter(Boolean).join('');
  } catch (e) {
    if (list) list.innerHTML = `<div class="empty">Error: ${e.message}</div>`;
  }
}

function navFile(path) {
  const fp = document.getElementById('filePath');
  if (fp) fp.value = path;
  browseFiles();
}

function renderBreadcrumb(path) {
  const bc = document.getElementById('fileBreadcrumb');
  if (!bc) return;
  const parts = path.split('/').filter(Boolean);
  let cur = '/';
  bc.innerHTML = `<span onclick="navFile('/')" style="cursor:pointer;color:var(--accent)">/</span>` +
    parts.map(p => { cur += p + '/'; const c = cur; return `<span onclick="navFile('${c}')" style="cursor:pointer;color:var(--accent);margin-left:4px">${p}/</span>`; }).join('');
}

async function pullFile(remotePath) {
  if (!needDevice()) return;
  toast('Pulling file…', 'warn');
  try {
    const local = await wfc.adbPull(activeDevice, remotePath);
    toast('Saved to: ' + local + ' ✓', 'ok');
  } catch (e) { toast('Pull failed: ' + e.message, 'err'); }
}

function getFileIcon(name) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  const m = { jpg:'🖼',jpeg:'🖼',png:'🖼',gif:'🖼',webp:'🖼',mp4:'🎬',mkv:'🎬',mp3:'🎵',aac:'🎵',wav:'🎵',pdf:'📄',apk:'📦',zip:'🗜',rar:'🗜',txt:'📝',json:'📝' };
  return m[ext] || '📄';
}

// ══════════════════════════════════════════════════════
// DEVICE INTEL
// ══════════════════════════════════════════════════════
async function loadIntel(type) {
  if (!needDevice()) return;
  const ids = { props:'intelProps', battery:'intelBattery', location:'intelLocation', contacts:'intelContacts', sms:'intelSms', calls:'intelCalls', cpu:'intelCpu', memory:'intelMemory', storage:'intelStorage', running:'intelRunning' };
  const el = document.getElementById(ids[type]);
  if (el) el.textContent = 'Loading…';

  try {
    let text = '';
    switch (type) {
      case 'props': {
        const p = await wfc.adbProps(activeDevice);
        const keys = ['ro.product.model','ro.product.brand','ro.product.manufacturer','ro.build.version.release','ro.product.cpu.abi','ro.product.name','ro.build.display.id'];
        text = keys.filter(k => p[k]).map(k => `${k.replace(/ro\.(product\.|build\.version\.|build\.)?/,'').toUpperCase()}: ${p[k]}`).join('\n');
        break;
      }
      case 'battery': {
        const b = await wfc.adbBattery(activeDevice);
        if (el) el.innerHTML = `<b>Level:</b> ${b.level != null ? b.level + '%' : 'N/A'}<br><b>Charging:</b> ${b.charging ? 'Yes ⚡' : 'No 🔋'}<br><b>Temp:</b> ${b.temp || 'N/A'}`;
        return;
      }
      case 'location':  text = await wfc.adbLocation(activeDevice)  || 'No GPS cache'; break;
      case 'contacts':  text = await wfc.adbContacts(activeDevice)  || 'No data / permission denied'; break;
      case 'sms':       text = await wfc.adbSms(activeDevice)       || 'No data / permission denied'; break;
      case 'calls':     text = await wfc.adbCalls(activeDevice)     || 'No data / permission denied'; break;
      case 'cpu':       text = await wfc.adbCpu(activeDevice);      break;
      case 'memory':    text = await wfc.adbMemory(activeDevice);   break;
      case 'storage':   text = await wfc.adbStorage(activeDevice);  break;
      case 'running': {
        const r = await wfc.adbRunning(activeDevice);
        text = Array.isArray(r) ? r.join('\n') : (r || 'No data');
        break;
      }
    }
    if (el) el.textContent = text || 'No data';
    toast(`${type} loaded ✓`, 'ok');
  } catch (e) {
    if (el) el.textContent = 'Error: ' + e.message;
    toast('Intel load failed: ' + e.message, 'err');
  }
}

async function loadAllIntel() {
  if (!needDevice()) return;
  toast('Loading all intel…', 'warn');
  for (const t of ['props','battery','location','contacts','sms','calls','cpu','memory','storage','running']) {
    try { await loadIntel(t); } catch {}
    await new Promise(r => setTimeout(r, 150));
  }
  toast('All intel loaded ✓', 'ok');
}

// ══════════════════════════════════════════════════════
// ADB TERMINAL
// ══════════════════════════════════════════════════════
const termHistory = [];
let termIdx = -1;

async function runTerm() {
  if (!needDevice()) return;
  const inp = document.getElementById('termCmd');
  const cmd = inp?.value.trim();
  if (!cmd) { toast('Enter a command', 'warn'); return; }

  termHistory.unshift(cmd);
  termIdx = -1;
  const out = document.getElementById('termOut');
  if (out) { out.textContent += `\n$ ${cmd}\n`; out.scrollTop = out.scrollHeight; }

  try {
    const r = await wfc.adbShell(activeDevice, cmd);
    if (out) {
      out.textContent += r.ok ? (r.output || '(no output)') : ('ERROR: ' + r.error);
      out.scrollTop = out.scrollHeight;
    }
  } catch (e) {
    if (out) { out.textContent += 'ERROR: ' + e.message; out.scrollTop = out.scrollHeight; }
  }
  if (inp) inp.value = '';
}

function setCmd(cmd) {
  const inp = document.getElementById('termCmd');
  if (inp) { inp.value = cmd; inp.focus(); }
}

function clearTerm() {
  const out = document.getElementById('termOut');
  if (out) out.textContent = '$ _';
}

document.addEventListener('keydown', e => {
  const inp = document.getElementById('termCmd');
  if (!inp || document.activeElement !== inp) return;
  if (e.key === 'Enter')     { e.preventDefault(); runTerm(); }
  if (e.key === 'ArrowUp')   { e.preventDefault(); termIdx = Math.min(termIdx + 1, termHistory.length - 1); inp.value = termHistory[termIdx] || ''; }
  if (e.key === 'ArrowDown') { e.preventDefault(); termIdx = Math.max(termIdx - 1, -1); inp.value = termIdx < 0 ? '' : termHistory[termIdx]; }
});

// ─── Settings ─────────────────────────────────────────
function saveSettings() {
  const sub = document.getElementById('cfgSubnet')?.value.trim();
  const rip = document.getElementById('cfgRouterIp')?.value.trim();
  if (sub) { document.getElementById('subnetIn').value = sub; }
  if (rip) { const rEl = document.getElementById('rIp'); if (rEl) rEl.value = rip; routerIp = rip; }
  toast('Settings saved ✓', 'ok');
}

// ─── Format helpers ───────────────────────────────────
function fmtSpeed(b) {
  if (!b || isNaN(b)) return 'N/A';
  const n = parseInt(b);
  if (n < 1024)    return n + ' B/s';
  if (n < 1048576) return (n/1024).toFixed(1) + ' KB/s';
  return (n/1048576).toFixed(2) + ' MB/s';
}
function fmtBytes(b) {
  if (!b || isNaN(b)) return 'N/A';
  const n = parseInt(b);
  if (n < 1024)       return n + ' B';
  if (n < 1048576)    return (n/1024).toFixed(1) + ' KB';
  if (n < 1073741824) return (n/1048576).toFixed(1) + ' MB';
  return (n/1073741824).toFixed(2) + ' GB';
}
