// Stargazer desktop app: one window showing the web UI, and the telescope server in a child process.
import { type ChildProcess, fork } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, dialog, Menu, powerMonitor, powerSaveBlocker, session } from 'electron';
import type { FromServer, ToServer } from './messages.ts';

/** Stopping and verifying takes up to ~10 s when the telescope answers badly. */
const SHUTDOWN_TIMEOUT_MS = 15_000;
const UNPLUG = 'If the telescope is still moving, unplug its power cable.';

app.setName('Stargazer');
if (process.env.STARGAZER_USER_DATA) app.setPath('userData', path.resolve(process.env.STARGAZER_USER_DATA));

let win: BrowserWindow | null = null;
let server: ChildProcess | null = null;
let telescopeConnected = false;
let quitting = false;
let sleepBlocker: number | null = null;

const tell = (m: ToServer) => { if (server?.connected) server.send(m); };

function openLog(): number {
  const file = path.join(app.getPath('userData'), 'stargazer.log');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file) && fs.statSync(file).size > 2e6) fs.renameSync(file, `${file}.1`);
  return fs.openSync(file, 'a');
}

function startServer(): Promise<number> {
  const log = openLog();
  const resources = app.isPackaged ? process.resourcesPath : path.join(__dirname, 'resources');
  server = fork(path.join(__dirname, 'server.cjs'), [resources, app.getPath('userData')], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: ['ignore', log, log, 'ipc'],
    // Windows kills ordinary child processes together with their parent. This one must outlive a crash long enough
    // to stop the telescope; it exits by itself when the IPC channel closes.
    detached: true,
    windowsHide: true,
  });
  return new Promise((resolve, reject) => {
    server!.on('message', (m: FromServer) => {
      if (m.type === 'ready') resolve(m.port);
      if (m.type === 'telescope') onTelescope(m.connected);
    });
    server!.once('exit', (code) => {
      server = null;
      reject(new Error(`the telescope service stopped (code ${code})`));
      if (!quitting && win) void onServerCrash();
    });
  });
}

/** Keep the computer awake while a telescope is connected: tracking needs it. */
function onTelescope(connected: boolean) {
  telescopeConnected = connected;
  if (connected && sleepBlocker === null) sleepBlocker = powerSaveBlocker.start('prevent-app-suspension');
  if (!connected && sleepBlocker !== null) { powerSaveBlocker.stop(sleepBlocker); sleepBlocker = null; }
}

async function onServerCrash() {
  quitting = true;
  const { response } = await dialog.showMessageBox(win!, {
    type: 'error', title: 'Stargazer', message: 'Stargazer stopped working', detail: `${UNPLUG}\n\nYou can then start Stargazer again.`,
    buttons: ['Start again', 'Close'], defaultId: 0, cancelId: 1, noLink: true,
  });
  if (response === 0) app.relaunch();
  app.exit(0);
}

/** Ask the server to stop the telescope and exit. False: no confirmation that it stopped. */
function stopServer(): Promise<boolean> {
  const s = server;
  if (!s?.connected) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => { s.kill(); resolve(false); }, SHUTDOWN_TIMEOUT_MS);
    const done = (ok: boolean) => { clearTimeout(timer); resolve(ok); };
    s.on('message', (m: FromServer) => { if (m.type === 'stopped') done(m.ok); });
    s.once('exit', () => done(false));
    tell({ type: 'shutdown' });
  });
}

async function closeApp() {
  if (quitting || !win) return;
  if (telescopeConnected) {
    const { response } = await dialog.showMessageBox(win, {
      type: 'question', title: 'Stargazer', message: 'Close Stargazer?', detail: 'The telescope will stop following the sky.',
      buttons: ['Stop the telescope and close', 'Cancel'], defaultId: 0, cancelId: 1, noLink: true,
    });
    if (response !== 0 || quitting) return;
  }
  quitting = true;
  const wasConnected = telescopeConnected;
  const ok = await stopServer();
  if (wasConnected && !ok) {
    await dialog.showMessageBox(win, { type: 'warning', title: 'Stargazer', message: 'Could not check that the telescope stopped', detail: UNPLUG, buttons: ['OK'] });
  }
  app.exit(0);
}

function createWindow(port: number) {
  const origin = `http://127.0.0.1:${port}`;
  // Only our own page, and only the permissions it uses.
  const allowed = new Set(['geolocation', 'geolocation-approximate', 'clipboard-sanitized-write']);
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(allowed.has(permission) && wc.getURL().startsWith(`${origin}/`)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission, from) => allowed.has(permission) && from.replace(/\/$/, '') === origin);

  win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 1000, minHeight: 640, title: 'Stargazer', backgroundColor: '#04060c', show: false,
    // no throttling: the page sends the press-and-hold heartbeat that keeps a manual move going
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, devTools: !app.isPackaged },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => { if (!e.url.startsWith(`${origin}/`)) e.preventDefault(); });
  win.webContents.on('render-process-gone', () => win?.reload());
  win.on('close', (e) => { e.preventDefault(); void closeApp(); });
  win.once('ready-to-show', () => { win!.maximize(); win!.show(); });
  void win.loadURL(`${origin}/`);
}

if (!app.requestSingleInstanceLock()) {
  app.exit(0);
} else {
  app.on('second-instance', () => { if (win?.isMinimized()) win.restore(); win?.focus(); });
  app.on('before-quit', (e) => { if (!quitting && win) { e.preventDefault(); void closeApp(); } });
  void app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    powerMonitor.on('suspend', () => tell({ type: 'halt' }));
    try {
      createWindow(await startServer());
    } catch (e) {
      dialog.showErrorBox('Stargazer could not start', `${(e as Error).message}\n\nDetails are in ${path.join(app.getPath('userData'), 'stargazer.log')}`);
      app.exit(1);
    }
  });
}
