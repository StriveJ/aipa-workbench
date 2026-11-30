import { createServer } from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './store.mjs';
import { createRouter } from './router.mjs';
import { createDshAdapter } from '../adapters/dsh/client.mjs';
import { createWorkbuddyAdapter } from '../adapters/workbuddy/client.mjs';
import { createNotifier } from './notify.mjs';

const here = dirname(fileURLToPath(import.meta.url));

export function createApp({ dbPath = ':memory:', adapter = null, adapters = null, inflight = new Set(), notifier = null, artifactsDir = null } = {}) {
  const version = readFileSync(join(here, '..', 'VERSION'), 'utf8').trim();
  const store = new Store(dbPath);
  const runners = adapters || { dsh: adapter || createDshAdapter(), workbuddy: createWorkbuddyAdapter() };
  const notify = notifier || createNotifier({ root: join(here, '..') });
  const route = createRouter({ store, version, adapters: runners, inflight, notifier: notify, artifactsDir: artifactsDir || join(here, '..', 'data', 'artifacts'), webDir: join(here, '..', 'web') });
  const server = createServer((req, res) => {
    route(req, res).catch(error => {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: error.message }));
    });
  });
  return {
    server,
    store,
    version,
    listen(port = 0) {
      const host = process.env.HOST || '127.0.0.1';
      return new Promise(resolve => server.listen(port, host, () => {
        const address = server.address();
        resolve(process.env.WB_PUBLIC_URL || ('http://' + (host === '0.0.0.0' ? '127.0.0.1' : host) + ':' + address.port));
      }));
    },
    close() {
      return new Promise(resolve => server.close(() => { store.close(); resolve(); }));
    },
    async idle() { await Promise.allSettled([...inflight]); },
  };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const dataDir = join(here, '..', 'data');
  mkdirSync(dataDir, { recursive: true });
  const app = createApp({ dbPath: process.env.WB_DB || join(dataDir, 'workbench.db') });
  const port = Number(process.env.PORT || 4318);
  const url = await app.listen(port);
  console.log(JSON.stringify({ status: 'ready', url, version: app.version, db: process.env.WB_DB || join(dataDir, 'workbench.db') }));
}
