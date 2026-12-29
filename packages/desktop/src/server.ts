// The Stargazer server inside the desktop app. Runs as its own Node process (forked by main.ts), so a busy or
// crashed window can't stall telescope control, and so the mount is stopped if the app itself goes away.
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { SERVER_PORT } from '@stargazer/shared/api.ts';
import { buildApp } from '../../server/src/app.ts';
import { loadConfig } from '../../server/src/config.ts';
import { Mount } from '../../server/src/mount.ts';
import { StateStore } from '../../server/src/persist.ts';
import type { FromServer, ToServer } from './messages.ts';

const [resources, userData] = process.argv.slice(2) as [string, string];
const post = (m: FromServer) => { if (process.connected) process.send!(m, undefined, undefined, () => {}); };

const config = loadConfig({
  STARGAZER_STATE_FILE: path.join(userData, 'state.json'),
  STARGAZER_PACKET_LOG: path.join(userData, 'packets.log'),
  STARGAZER_WEB_DIST: path.join(resources, 'web'),
  STARGAZER_DATA_DIR: path.join(resources, 'data'),
  ...process.env,
});
const mount = new Mount({ config, store: new StateStore(config.stateFile!) });

let connected: boolean | null = null;
const reportConnection = () => {
  const now = mount.isConnected;
  if (now !== connected) post({ type: 'telescope', connected: (connected = now) });
};
mount.on('change', reportConnection);

/** Stop the telescope (verified) and let go of it. Resolves to false if the stop could not be confirmed. */
let stopping: Promise<boolean> | null = null;
const shutdown = () => (stopping ??= (async () => {
  let ok = true;
  if (mount.isConnected) {
    try {
      await mount.stop();
      ok = !mount.getState().health?.stopFailed;
    } catch (e) {
      console.error('[desktop] stop failed:', e);
      ok = false;
    }
  }
  await mount.dispose().catch(() => {});
  return ok;
})());

process.on('message', (m: ToServer) => {
  if (m.type === 'halt') void mount.stop().catch((e) => console.error('[desktop] halt failed:', e));
  if (m.type === 'shutdown') {
    void shutdown().then((ok) => {
      post({ type: 'stopped', ok });
      setTimeout(() => process.exit(0), 100);
    });
  }
});
// The app crashed or was killed: don't leave the telescope moving.
process.on('disconnect', () => void shutdown().finally(() => process.exit(0)));
const fatal = (e: unknown) => {
  console.error('[desktop] fatal:', e);
  void shutdown().finally(() => process.exit(1));
};
process.on('uncaughtException', fatal);
process.on('unhandledRejection', fatal);

// This computer only: anyone who can reach the server can move the telescope (and no firewall prompt).
// A fixed port keeps the window's saved settings; the next ones are for when something else uses it.
async function listen(): Promise<number> {
  for (const port of [...Array.from({ length: 10 }, (_, i) => (config.serverPort || SERVER_PORT) + i), 0]) {
    const app = await buildApp(config, mount);
    try {
      await app.listen({ port, host: '127.0.0.1' });
      return (app.server.address() as AddressInfo).port;
    } catch (e) {
      await app.close();
      console.warn(`[desktop] port ${port}: ${(e as Error).message}`);
    }
  }
  throw new Error('no free port');
}
void listen().then((port) => {
  console.log(`[desktop] listening on 127.0.0.1:${port}`);
  post({ type: 'ready', port });
  reportConnection();
}, fatal);
