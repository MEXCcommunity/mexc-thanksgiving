import http from 'node:http';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createD1 } from '../qa/d1-adapter.mjs';
import { createApp } from '../worker/index.js';
import { assets, products } from '../worker/assets.generated.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PORT || 5173);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a valid local TCP port');
const databasePath = process.env.LOCAL_DB || resolve(root, '.local/backend.sqlite');
await mkdir(dirname(databasePath), { recursive: true });
const DB = createD1({ filename: databasePath });

// Local migrations are tracked separately from hosted D1 and applied once.
await DB.exec('CREATE TABLE IF NOT EXISTS __local_preview_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
for (const name of (await readdir(resolve(root, 'drizzle'))).filter(name => /^\d.*\.sql$/.test(name)).sort()) {
  if (await DB.prepare('SELECT name FROM __local_preview_migrations WHERE name = ?').bind(name).first()) continue;
  const sql = await readFile(resolve(root, 'drizzle', name), 'utf8');
  await DB.exec('BEGIN IMMEDIATE');
  try {
    await DB.exec(sql);
    await DB.prepare('INSERT INTO __local_preview_migrations(name, applied_at) VALUES (?, ?)').bind(name, new Date().toISOString()).run();
    await DB.exec('COMMIT');
  } catch (error) {
    await DB.exec('ROLLBACK');
    DB.close();
    throw error;
  }
}

let localAdmin = {};
try { localAdmin = JSON.parse(await readFile(resolve(root, '.local/private-admin/admin-secrets.json'), 'utf8')); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
const env = {
  DB,
  ADMIN_AUTH_MODE: process.env.ADMIN_AUTH_MODE || localAdmin.ADMIN_AUTH_MODE || 'password',
  ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH || localAdmin.ADMIN_PASSWORD_HASH || '',
  ADMIN_SESSION_SECRET: process.env.ADMIN_SESSION_SECRET || localAdmin.ADMIN_SESSION_SECRET || '',
  // These defaults apply only to this loopback preview process.
  ADMIN_EMAILS: process.env.ADMIN_EMAILS || 'owner@example.test',
  ADMIN_AUTH_READY: 'true',
};
const app = createApp({ assets, products });
const pending = new Set();
const ctx = { waitUntil(promise) { const tracked = Promise.resolve(promise).finally(() => pending.delete(tracked)); pending.add(tracked); } };
const server = http.createServer(async (incoming, outgoing) => {
  try {
    const chunks = []; let size = 0;
    for await (const chunk of incoming) {
      size += chunk.length;
      if (size > 1024 * 1024) { outgoing.writeHead(413); outgoing.end('Request too large'); return; }
      chunks.push(chunk);
    }
    const method = incoming.method || 'GET';
    const headers = new Headers();
    for (const [name, value] of Object.entries(incoming.headers)) {
      if (value === undefined) continue;
      for (const item of Array.isArray(value) ? value : [value]) headers.append(name, item);
    }
    const request = new Request(new URL(incoming.url || '/', `http://127.0.0.1:${port}`), {
      method, headers,
      ...(method !== 'GET' && method !== 'HEAD' ? { body: Buffer.concat(chunks) } : {}),
    });
    const response = await app.fetch(request, env, ctx);
    outgoing.statusCode = response.status;
    for (const [name, value] of response.headers) if (name.toLowerCase() !== 'set-cookie') outgoing.setHeader(name, value);
    const cookies = response.headers.getSetCookie();
    if (cookies.length) outgoing.setHeader('set-cookie', cookies);
    outgoing.end(method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error('Local preview request failed:', error);
    if (!outgoing.headersSent) outgoing.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    outgoing.end('Local preview request failed');
  }
});
server.listen(port, '127.0.0.1', () => {
  console.log(`Local: http://127.0.0.1:${port}`);
  console.log('Loopback development preview only. Tests may supply platform identity headers; no identity is injected automatically.');
});
let closing = false;
async function close() {
  if (closing) return; closing = true;
  server.close(async () => { await Promise.allSettled(pending); DB.close(); process.exit(0); });
}
process.on('SIGINT', close);
process.on('SIGTERM', close);
