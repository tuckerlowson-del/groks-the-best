const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('wfc', {
  // Window controls
  minimize: () => ipcRenderer.send('window-minimize'),
  maximize: () => ipcRenderer.send('window-maximize'),
  close: () => ipcRenderer.send('window-close'),

  // ADB
  adbDevices: () => ipcRenderer.invoke('adb-devices'),
  adbConnect: (ip) => ipcRenderer.invoke('adb-connect', ip),
  adbDisconnect: (serial) => ipcRenderer.invoke('adb-disconnect', serial),
  adbShell: (serial, cmd) => ipcRenderer.invoke('adb-shell', serial, cmd),
  adbInstall: (serial, apkPath) => ipcRenderer.invoke('adb-install', serial, apkPath),
  adbPush: (serial, local, remote) => ipcRenderer.invoke('adb-push', serial, local, remote),
  adbPull: (serial, remote, local) => ipcRenderer.invoke('adb-pull', serial, remote, local),
  adbScreenshot: (serial) => ipcRenderer.invoke('adb-screenshot', serial),
  adbReboot: (serial) => ipcRenderer.invoke('adb-reboot', serial),

  // scrcpy
  scrcpyStart: (serial, opts) => ipcRenderer.invoke('scrcpy-start', serial, opts),
  scrcpyStop: (serial) => ipcRenderer.invoke('scrcpy-stop', serial),
  scrcpyList: () => ipcRenderer.invoke('scrcpy-list'),

  // Network / router
  scanNetwork: () => ipcRenderer.invoke('scan-network'),
  getArp: () => ipcRenderer.invoke('get-arp'),
  pingHost: (host) => ipcRenderer.invoke('ping-host', host),
  routerLogin: (creds) => ipcRenderer.invoke('router-login', creds),
  routerGetInfo: () => ipcRenderer.invoke('router-get-info'),
  routerSetWifi: (settings) => ipcRenderer.invoke('router-set-wifi', settings),
  routerReboot: () => ipcRenderer.invoke('router-reboot'),

  // System
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  selectFile: (opts) => ipcRenderer.invoke('select-file', opts),
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  checkUpdate: () => ipcRenderer.invoke('check-update'),

  // Events from main
  on: (channel, cb) => {
    const valid = ['adb-device-changed', 'scrcpy-status', 'update-available', 'update-downloaded', 'log'];
    if (valid.includes(channel)) {
      ipcRenderer.on(channel, (e, ...args) => cb(...args));
    }
  },
  off: (channel) => ipcRenderer.removeAllListeners(channel),
});
