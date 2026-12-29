// End-to-end test of the desktop app: the real Electron window, driven through the simple guided UI against the
// simulator, then the ways it can end. The telescope must never be left moving.
//
//   npm run e2e:desktop                                  (bundles packages/desktop and runs it from there)
//   APP="C:\...\Stargazer.exe" npm run e2e:desktop       (an installed or unpacked build, e.g. on Windows)
//
// Uses simulator ports 2000/2001 and a temporary user-data folder. Screenshots: e2e-output/desktop.
import { type ChildProcess, execFileSync, fork, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer, { type Browser, type Page } from 'puppeteer-core';
import type { ClientMessage, MountState, ServerMessage } from '../packages/shared/src/api.ts';
import { sunAltitude } from '../packages/shared/src/astro.ts';
import { startSimulator } from '../packages/simulator/src/server.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DESKTOP = path.join(ROOT, 'packages/desktop');
const OUT = path.join(ROOT, 'e2e-output/desktop');
const USER_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'stargazer-e2e-'));
const DEBUG_PORT = 9333;
const SIM = 'http://127.0.0.1:2001';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (...a: unknown[]) => console.log('[desktop]', ...a);
function check(ok: boolean, what: string) {
  if (!ok) throw new Error(`FAILED: ${what}`);
  log('ok:', what);
}
async function until<T>(f: () => Promise<T | null | undefined | false> | T | null | undefined | false, what: string, ms = 15_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await Promise.resolve().then(f).catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
}

// GoTo needs a dark sky, so observe from wherever it is night right now.
const TOWNS = [
  { name: 'Tampere', lat: 61.5, lon: 23.8 }, { name: 'Honolulu', lat: 21.3, lon: -157.9 }, { name: 'Tokyo', lat: 35.7, lon: 139.7 },
  { name: 'Denver', lat: 39.7, lon: -105 }, { name: 'Perth', lat: -31.9, lon: 115.9 }, { name: 'Lisbon', lat: 38.7, lon: -9.1 },
];
const town = TOWNS.find((t) => sunAltitude({ ...t, elevation: 0, source: 'city' }, Date.now()) < -12);
if (!town) throw new Error('no test town is dark right now');

type SimStatus = { az: { velocity: number }; alt: { velocity: number } };
const simSpeed = async () => {
  const s = (await (await fetch(`${SIM}/status`)).json()) as SimStatus;
  return Math.max(Math.abs(s.az.velocity), Math.abs(s.alt.velocity));
};

let app = null as ChildProcess | null;
let browser = null as Browser | null;
let state: MountState | null = null;

async function launch(): Promise<Page> {
  const exe = process.env.APP ?? (createRequire(import.meta.url)('electron') as unknown as string);
  app = spawn(exe, [...(process.env.APP ? [] : [DESKTOP]), `--remote-debugging-port=${DEBUG_PORT}`], {
    env: { ...process.env, TELESCOPE_HOST: '127.0.0.1', STARGAZER_USER_DATA: USER_DATA, STARGAZER_GOTO_MAX_RATE: '10' }, stdio: 'inherit',
  });
  browser = await until(() => puppeteer.connect({ browserURL: `http://127.0.0.1:${DEBUG_PORT}`, defaultViewport: null }), 'the app window');
  const page = await until(async () => (await browser!.pages()).find((p) => p.url().startsWith('http://127.0.0.1')), 'the page');
  await until(() => page.$('.guide'), 'the guide');
  const ws = new WebSocket(page.url().replace(/^http/, 'ws').replace(/\/(\?.*)?$/, '/ws'));
  ws.onmessage = (e) => { const m = JSON.parse(String(e.data)) as ServerMessage; if (m.type === 'state') state = m.state; };
  return page;
}
const step = (page: Page, name: string, ms?: number) => until(() => page.$(`.guide[data-step=${name}]`), `step "${name}"`, ms);
async function click(page: Page, selector: string) {
  await until(async () => {
    const h = await page.$(selector);
    if (!h || !(await h.evaluate((e) => !(e as HTMLButtonElement).disabled))) return false;
    await h.click();
    return true;
  }, `clickable ${selector}`);
}
const shot = async (page: Page, name: string) => { await sleep(900); await page.screenshot({ path: path.join(OUT, `${name}.png`) }); };
const exitCode = (p: ChildProcess) => until(() => (p.exitCode !== null || p.signalCode !== null ? { code: p.exitCode } : null), 'the app to exit', 20_000);

/** Closing while connected: the server's shutdown message stops the mount and confirms it. */
async function testShutdown(): Promise<void> {
  const own = await startSimulator({ auxPort: 0, http: false, log: () => {} });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stargazer-e2e-'));
  const server = fork(path.join(DESKTOP, 'out/server.cjs'), [path.join(DESKTOP, 'out/resources'), dir], {
    env: { ...process.env, TELESCOPE_HOST: '127.0.0.1', TELESCOPE_PORT: String(own.auxPort), SERVER_PORT: '8180' }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  try {
    const inbox: { type: string; ok?: boolean; port?: number }[] = [];
    server.on('message', (m) => inbox.push(m as (typeof inbox)[number]));
    const ready = await until(() => inbox.find((m) => m.type === 'ready'), 'server ready');
    const ws = new WebSocket(`ws://127.0.0.1:${ready.port}/ws`);
    let st = null as MountState | null;
    ws.onmessage = (e) => { const m = JSON.parse(String(e.data)) as ServerMessage; if (m.type === 'state') st = m.state; };
    await until(() => ws.readyState === 1, 'socket');
    const send = (m: ClientMessage) => ws.send(JSON.stringify(m));
    send({ type: 'connect' });
    await until(() => st?.connection === 'connected', 'connection');
    send({ type: 'setLocation', location: { ...town!, elevation: 0, source: 'city' } });
    send({ type: 'alignHome', azDeg: 180, altDeg: 40 });
    await until(() => st?.alignment.quality === 'rough', 'Home');
    send({ type: 'setTracking', enabled: true });
    await until(() => own.sim.az.guideRate !== 0, 'tracking');
    server.send({ type: 'shutdown' });
    check((await until(() => inbox.find((m) => m.type === 'stopped'), 'stop confirmation')).ok === true, 'shutdown confirms the stop');
    check(own.sim.az.guideRate === 0 && own.sim.alt.guideRate === 0, 'and tracking is off');
    check((await exitCode(server)).code === 0, 'and the server exits');
  } finally {
    if (server.exitCode === null) server.kill('SIGKILL');
    await own.close();
  }
}

fs.mkdirSync(OUT, { recursive: true });
if (!process.env.APP && !process.env.E2E_NO_BUILD) execFileSync(process.execPath, [path.join(DESKTOP, 'bundle.mjs')], { stdio: 'inherit' });
// This tests the app, not the mechanics (scripts/e2e.ts does): motors three times faster than an Astro Fi's.
const sim = await startSimulator({ log: () => {}, maxRateDeg: 10, accelDeg: 9 });
let failed = false;
const shutdownTest = process.env.APP ? Promise.resolve() : testShutdown();
shutdownTest.catch(() => {}); // reported below
try {
  // ---- first start: the guide from beginning to end
  let page = await launch();
  await page.setViewport({ width: 1366, height: 690 }); // a common small Windows laptop, minus title and task bar
  check(!(await page.$('.tabs')), 'starts in the simple view');
  await until(() => state, 'server state');
  if (!(await page.$('.guide[data-step=location]'))) {
    await click(page, 'button::-p-text(More)');
    await click(page, 'button::-p-text(Change my location)');
  }
  await step(page, 'location');
  await page.type('.g-field input', town.name.slice(0, 6));
  await shot(page, '1-location');
  await click(page, `.g-row::-p-text(${town.name})`);
  await step(page, 'connect');
  await shot(page, '2-connect');
  await click(page, 'button::-p-text(Connect)');
  await step(page, 'level');
  await shot(page, '3-level');
  await click(page, 'button::-p-text(It is level)');
  await step(page, 'stars');
  for (let n = 1; n <= 2; n++) {
    await until(async () => (await page.$$('.guide .g-row')).length > 0, 'star suggestions');
    await shot(page, `4-star-${n}`);
    await click(page, '.guide .g-row');
    await click(page, 'button::-p-text(Move to)');
    if (n === 1) await shot(page, '5-keep-clear');
    await click(page, '.modal button::-p-text(Slew)');
    await until(() => page.$('button::-p-text(is in the middle)'), 'arrival', 90_000);
    if (n === 1) await shot(page, '6-centre');
    await click(page, 'button::-p-text(is in the middle)');
    await until(() => state?.alignment.points.length === n, `star ${n} recorded`);
  }
  await step(page, 'explore');
  await click(page, '.g-target .btn');
  await click(page, '.modal button::-p-text(Slew)');
  await until(() => state?.slew.startsWith('goto'), 'GoTo start');
  await until(() => state?.tracking && state.slew === 'idle', 'arrival at the target', 90_000);
  await shot(page, '7-explore');
  await click(page, 'button::-p-text(Night colours)');
  await shot(page, '8-night');
  await click(page, 'button::-p-text(Night colours)');

  // ---- the app is killed while the telescope moves: the server process must stop it
  const up = await page.$('.pad-up');
  const box = (await up!.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await until(() => state?.slew === 'manual', 'manual motion');
  await page.mouse.up();
  await until(() => state?.slew === 'idle', 'stop on release');
  await click(page, '.g-target:nth-child(3) .btn');
  await click(page, '.modal button::-p-text(Slew)');
  await until(async () => (await simSpeed()) > 0.05, 'GoTo motion');
  await browser!.disconnect();
  app!.kill('SIGKILL');
  await until(async () => (await simSpeed()) === 0, 'the telescope to stop after a crash', 10_000);
  await sleep(1500);
  check((await simSpeed()) === 0, 'killing the app stops the telescope');

  // ---- second start: remembers everything; disconnect, then close the window
  await sleep(1000);
  state = null;
  page = await launch();
  await step(page, 'connect');
  await click(page, 'button::-p-text(Connect)');
  await step(page, 'explore');
  check(state!.alignment.points.length === 2, 'location and alignment survive a restart');
  await click(page, 'button::-p-text(Stop and disconnect)');
  await step(page, 'connect');
  await click(page, 'button::-p-text(Practise)');
  await until(() => page.$('.badge::-p-text(PRACTICE)'), 'practice mode');
  await click(page, 'button::-p-text(More)');
  await click(page, 'button::-p-text(Leave practice)');
  await until(async () => !(await page.$('.badge::-p-text(PRACTICE)')) && (await page.$('.guide[data-step=connect]')), 'leaving practice');
  const proc = app!;
  await page.evaluate(() => window.close());
  check((await exitCode(proc)).code === 0, 'closing the window exits the app');

  await shutdownTest;
  log('all good; screenshots in', path.relative(ROOT, OUT));
} catch (e) {
  failed = true;
  console.error(e);
  const pages = browser?.connected ? await browser.pages() : [];
  await pages[0]?.screenshot({ path: path.join(OUT, 'failure.png') }).catch(() => {});
  const logFile = path.join(USER_DATA, 'stargazer.log');
  if (fs.existsSync(logFile)) console.error(fs.readFileSync(logFile, 'utf8').split('\n').slice(-30).join('\n'));
} finally {
  if (app?.exitCode === null) app.kill('SIGKILL');
  await sleep(500);
  await sim.close();
}
process.exit(failed ? 1 : 0);
