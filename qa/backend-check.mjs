import assert from 'node:assert/strict';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createD1 } from './d1-adapter.mjs';
import { createApp } from '../worker/index.js';

// In-process identity headers below model values already supplied by trusted
// Sites dispatch. They are not evidence that a public caller cannot forge them;
// that boundary must also be checked at the real deployed origin.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'https://campaign.example.test';
const CONSENT = '2026-11-23-v1';
const productIds = ['futures', 'spot', 'earn', 'vvip', 'ai', 'referral'];
const products = productIds.map(id => ({
  id, name: { en: id === 'ai' ? 'MEXC AI' : id, zh: id === 'referral' ? '人人代理' : id },
  team: { en: `The MEXC ${id} Team`, zh: `MEXC ${id} 团队` }, approved: true, copyVersion: `qa-${id}-v1`,
  letter: {
    en: { headline: `Server ${id} heading`, paragraphs: [`Server-selected ${id} paragraph one.`, `Server-selected ${id} paragraph two.`] },
    zh: { headline: `服务器选择的${id}标题`, paragraphs: [`这是服务器选择的${id}感谢信正文。`, '这是第二段正式示例内容。'] },
  },
}));
const migrations=(await readdir(resolve(root,'drizzle'))).filter(name=>/^\d.*\.sql$/.test(name)).sort();
const DB = createD1({ sql: (await Promise.all(migrations.map(name=>readFile(resolve(root,'drizzle',name),'utf8')))).join('\n') });
const app = createApp({ assets: {}, products });
const env = { DB, ADMIN_AUTH_MODE: 'chatgpt', ADMIN_EMAILS: 'owner@example.test', ADMIN_AUTH_READY: 'true' };
const ownerHeaders = { 'oai-authenticated-user-id': 'site-owner-fixture', 'oai-authenticated-user-email': 'owner@example.test' };
const pending = [];
const ctx = { waitUntil(promise) { pending.push(Promise.resolve(promise)); } };
const checks = [], failures = [];

class Client {
  constructor(headers = {}) { this.jar = new Map(); this.headers = headers; }
  async request(path, { method = 'GET', body, headers = {}, literalBody } = {}) {
    const requestHeaders = new Headers(this.headers);
    for (const [name, value] of Object.entries(headers)) requestHeaders.set(name, value);
    if (this.jar.size) requestHeaders.set('cookie', [...this.jar].map(([key, value]) => `${key}=${value}`).join('; '));
    if (!['GET', 'HEAD'].includes(method)) {
      if (!requestHeaders.has('origin')) requestHeaders.set('origin', ORIGIN);
      if (!requestHeaders.has('content-type')) requestHeaders.set('content-type', 'application/json');
    }
    const response = await app.fetch(new Request(new URL(path, ORIGIN), {
      method, headers: requestHeaders,
      ...(!['GET', 'HEAD'].includes(method) ? { body: literalBody === undefined ? JSON.stringify(body ?? {}) : literalBody } : {}),
    }), env, ctx);
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(';')[0], divider = pair.indexOf('=');
      if (divider < 0) continue;
      const name = pair.slice(0, divider), value = pair.slice(divider + 1);
      if (/max-age=0(?:;|$)/i.test(cookie)) this.jar.delete(name); else this.jar.set(name, value);
    }
    const text = await response.text(); let data;
    try { data = JSON.parse(text); } catch {}
    if (pending.length) await Promise.all(pending.splice(0));
    return { status: response.status, headers: response.headers, text, data };
  }
  post(path, body, headers) { return this.request(path, { method: 'POST', body, headers }); }
}

async function test(name, fn) {
  try { await fn(); checks.push(name); console.log('PASS', name); }
  catch (error) { failures.push({ name, error: error.stack ?? String(error) }); console.error('FAIL', name, error.message); }
}
function success(response, statuses = [200, 201]) {
  assert.ok(statuses.includes(response.status), `Expected ${statuses.join('/')} but got ${response.status}: ${response.text.slice(0, 600)}`);
  return response.data;
}
function rows(response) {
  const data = success(response); assert.ok(Array.isArray(data.rows), 'rows must be an array');
  assert.ok(Array.isArray(data.columns), 'columns must be returned');
  assert.equal(typeof data.total, 'number'); return data;
}
function parseCSV(input) {
  const text = input.replace(/^\uFEFF/, ''), output = []; let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false; else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); output.push(row); row = []; field = '';
    } else field += c;
  }
  if (field || row.length) { row.push(field); output.push(row); }
  assert.equal(quoted, false, 'CSV quoted cell was not closed'); return output;
}

const owner = new Client(ownerHeaders), alice = new Client(), bob = new Client();
let aliceId, bobId, ownBottleId;
const receiptIds = [];

try {
 await test('anonymous sessions use opaque secure cookies and resume the same participant', async () => {
  const response = await alice.post('/api/session', {}); aliceId = success(response).participantId;
  assert.equal(typeof aliceId, 'string'); assert.ok(aliceId.length >= 16);
  const cookie = response.headers.getSetCookie().join('; ');
  assert.match(cookie, /HttpOnly/i); assert.match(cookie, /Secure/i); assert.match(cookie, /SameSite=(Lax|Strict)/i); assert.match(cookie, /Path=\//i);
  assert.ok(![...alice.jar.values()].includes(aliceId), 'Participant ID was used directly as a credential');
  assert.equal(success(await alice.post('/api/session', {})).participantId, aliceId);
  bobId = success(await bob.post('/api/session', {})).participantId; assert.notEqual(bobId, aliceId);
  const stats = success(await alice.request('/api/stats'));
  assert.equal(typeof stats.participants, 'number'); assert.equal(stats.submittedBottles, 0); assert.equal(stats.publishedBottles, 0); assert.equal(stats.opened, 0);
 });

 await test('admin routes fail closed for anonymous and other signed-in visitors', async () => {
  for (const path of ['/api/admin/me', '/api/admin/summary', '/api/admin/rows?dataset=bottles', '/api/admin/export?dataset=bottles']) {
    assert.equal((await new Client().request(path)).status, 401, `Anonymous ${path}`);
    assert.equal((await new Client({ 'oai-authenticated-user-id': 'site-other-fixture', 'oai-authenticated-user-email': 'other@example.test' }).request(path)).status, 403, `Non-admin ${path}`);
  }
  const html = await new Client().request('/admin'); assert.ok([302, 303].includes(html.status)); assert.match(html.headers.get('location'), /\/signin-with-chatgpt\?return_to=/);
  const me = success(await owner.request('/api/admin/me')); assert.equal(me.authorized, true); assert.equal(me.email, 'owner@example.test');
  assert.equal(success(await new Client().request('/api/auth/status')).authenticated, false);
  assert.equal(success(await owner.request('/api/auth/status')).authenticated, true);
  const locked = await app.fetch(new Request(ORIGIN + '/api/admin/rows?dataset=bottles', { headers: ownerHeaders }), { ...env, ADMIN_AUTH_READY: 'false' }, ctx);
  assert.equal(locked.status, 503, 'An unverified deployment exposed admin rows');
  assert.equal((await locked.json()).error.code, 'ADMIN_LOCKED');
  const noConfig = await app.fetch(new Request(ORIGIN + '/api/admin/rows?dataset=bottles', { headers: ownerHeaders }), { DB }, ctx);
  assert.ok([401, 403, 503].includes(noConfig.status), 'Missing admin configuration granted access');
 });

 await test('six letter records use server-selected copy and retry IDs do not duplicate data', async () => {
  for (const product of products) {
    const id = randomUUID(), locale = product.id === 'referral' ? 'zh' : 'en'; receiptIds.push(id);
    const body = { id, product: product.id, nickname: `Snapshot-${product.id}`, locale };
    const first = success(await alice.post('/api/letters', body)); assert.equal(first.id, id); assert.ok(first.createdAt);
    success(await alice.post('/api/letters', body));
  }
  const data = rows(await owner.request('/api/admin/rows?dataset=letters&limit=100'));
  assert.equal(data.total, 6, 'Retry generated duplicate letter receipts');
  for (const id of productIds) {
    assert.equal(data.rows.find(row => row.product_id === id).copy_version, `qa-${id}-v1`, 'Receipt did not retain its product copy version');
    const serialized = JSON.stringify(data.rows);
    assert.ok(serialized.includes(id));
    assert.ok(serialized.includes(id === 'referral' ? `服务器选择的${id}标题` : `Server ${id} heading`), 'Server copy snapshot missing ' + id);
  }
  assert.equal((await alice.post('/api/letters', { id: randomUUID(), product: 'dex', nickname: 'No retired product', locale: 'en' })).status, 400);
  assert.equal((await alice.post('/api/letters', { id: randomUUID(), product: 'spot', nickname: 'A'.repeat(25), locale: 'en' })).status, 400);
 });

 await test('bottles require consent and valid text then stay pending and private to their author', async () => {
  const body = { id: randomUUID(), text: 'Thank you for the little moments that made this year brighter.', sender: 'Angie', recipient: 'Lilia', locale: 'en', consent: true, consentVersion: CONSENT };
  ownBottleId = body.id;
  assert.equal((await alice.post('/api/bottles', { ...body, consent: false })).status, 400);
  assert.equal((await alice.post('/api/bottles', { ...body, consentVersion: 'old' })).status, 400);
  assert.equal((await alice.post('/api/bottles', { ...body, text: 'short' })).status, 400);
  assert.equal((await alice.post('/api/bottles', { ...body, text: '<script>untrusted markup</script>' })).status, 400);
  const created = success(await alice.post('/api/bottles', body)).bottle;
  assert.equal(created.id, body.id); assert.equal(created.status, 'pending'); assert.equal(created.source, 'server'); assert.equal(created.text, body.text);
  success(await alice.post('/api/bottles', body));
  assert.equal(success(await alice.request('/api/bottles/' + ownBottleId)).bottle.text, body.text);
  const denied = await bob.request('/api/bottles/' + ownBottleId); assert.equal(denied.status, 404); assert.equal(denied.data.error.code, 'NOT_PUBLISHED');
  assert.equal(success(await bob.request('/api/bottles?q=Angie')).total, 0);
  assert.equal(success(await bob.request('/api/bottles/random')).bottle, null);
  const data = rows(await owner.request('/api/admin/rows?dataset=bottles&limit=100'));
  assert.equal(data.total, 1); const serialized = JSON.stringify(data.rows);
  assert.ok(serialized.includes(aliceId)); assert.ok(serialized.includes('Angie')); assert.ok(serialized.includes('Lilia'));
 });

 await test('participant ownership comes from the cookie rather than supplied IDs', async () => {
  const attempted = await bob.post('/api/letters', { id: randomUUID(), product: 'spot', nickname: 'OwnershipFixture', locale: 'en', participantId: aliceId, participant_id: aliceId });
  if (attempted.status === 400) return;
  success(attempted);
  const data = rows(await owner.request('/api/admin/rows?dataset=letters&q=OwnershipFixture'));
  assert.equal(data.total, 1); assert.ok(JSON.stringify(data.rows[0]).includes(bobId)); assert.ok(!JSON.stringify(data.rows[0]).includes(aliceId));
 });

 await test('moderation controls global discovery, preserves content and writes an audit trail', async () => {
  const published = success(await owner.post(`/api/admin/bottles/${ownBottleId}/status`, { status: 'published', note: 'Reviewed campaign message' })).bottle;
  assert.equal(published.status, 'published');
  assert.equal(success(await bob.request('/api/bottles/' + ownBottleId)).bottle.sender, 'Angie');
  assert.equal(success(await bob.request('/api/bottles?q=aNgIe&page=1&limit=10')).total, 1);
  assert.equal(success(await bob.request('/api/bottles/random')).bottle.id, ownBottleId);
  assert.equal(success(await bob.request('/api/bottles/random?exclude=' + ownBottleId)).bottle, null);
  assert.equal((await alice.post(`/api/admin/bottles/${ownBottleId}/status`, { status: 'hidden' })).status, 401);
  assert.equal((await owner.post(`/api/admin/bottles/${ownBottleId}/status`, { status: 'not-a-status' })).status, 400);
  success(await owner.post(`/api/admin/bottles/${ownBottleId}/status`, { status: 'hidden' }));
  assert.equal((await bob.request('/api/bottles/' + ownBottleId)).status, 404);
  assert.equal(success(await bob.request('/api/bottles?q=Lilia')).total, 0);
  success(await owner.post(`/api/admin/bottles/${ownBottleId}/status`, { status: 'published' }));
  const audit = rows(await owner.request('/api/admin/rows?dataset=audit&limit=100'));
  assert.ok(audit.total >= 3, 'Moderation changes were not audited'); assert.ok(JSON.stringify(audit.rows).includes('site-owner-fixture'));
 });

 await test('events are idempotent, validate entity IDs and distinguish clicks from actual posts', async () => {
  const event = { id: randomUUID(), type: 'bottle_open', entityId: ownBottleId, locale: 'en' };
  success(await bob.post('/api/events', event)); success(await bob.post('/api/events', event));
  assert.equal(success(await bob.request('/api/stats')).opened, 1, 'Retry double-counted a bottle opening');
  success(await bob.post('/api/events', { ...event, id: randomUUID() }));
  assert.equal(success(await bob.request('/api/stats')).opened, 2, 'A deliberate new opening did not count');
  assert.ok([400, 404].includes((await bob.post('/api/events', { ...event, id: randomUUID(), entityId: randomUUID() })).status));
  assert.equal((await bob.post('/api/events', { id: randomUUID(), type: 'posted_successfully', locale: 'en' })).status, 400);
  assert.equal((await bob.post('/api/events', { id: randomUUID(), type: 'letter_share_click', entityId: receiptIds[0], productId: 'futures', locale: 'en' })).status, 403, 'Another browser recorded a private receipt interaction');
  success(await alice.post('/api/events', { id: randomUUID(), type: 'letter_share_click', entityId: receiptIds[0], productId: 'futures', locale: 'en' }));
  const events = rows(await owner.request('/api/admin/rows?dataset=events&limit=100'));
  assert.ok(JSON.stringify(events.rows).includes('letter_share_click'));
 });

 await test('origin, JSON type, body size and per-session write rates are enforced', async () => {
  assert.equal((await alice.post('/api/letters', { id: randomUUID(), product: 'spot', nickname: 'BadOrigin', locale: 'en' }, { origin: 'https://untrusted.example' })).status, 403);
  assert.ok([400, 415].includes((await alice.request('/api/letters', { method: 'POST', literalBody: '{}', headers: { 'content-type': 'text/plain' } })).status));
  assert.equal((await alice.post('/api/letters', { id: randomUUID(), product: 'spot', nickname: 'Large', locale: 'en', pad: 'x'.repeat(17000) })).status, 413);
  const limited = new Client(); success(await limited.post('/api/session', {}));
  let rejected = 0;
  for (let i = 0; i < 65; i++) { const r = await limited.post('/api/events', { id: randomUUID(), type: 'ocean_enter', locale: 'en' }); if (r.status === 429) rejected++; else success(r); }
  assert.ok(rejected > 0, 'More than 60 writes per minute were accepted for one session');
 });

 await test('admin lists paginate/filter full rows while withholding credentials and raw network identifiers', async () => {
  for (const dataset of ['participants', 'letters', 'bottles', 'events', 'audit']) {
    const response = await owner.request('/api/admin/rows?dataset=' + dataset + '&page=1&limit=2'); const data = rows(response);
    assert.ok(data.rows.length <= 2); assert.equal(data.page, 1); assert.equal(data.limit, 2);
    assert.match(response.headers.get('cache-control') || '', /no-store/i);
    const keys = data.columns.map(column => typeof column === 'string' ? column : column.key).join(' ');
    assert.ok(!/secret|token|session_hash|ip_address|user_agent/i.test(keys), `Sensitive ${dataset} columns exposed`);
    const serialized = JSON.stringify(data.rows); for (const token of alice.jar.values()) assert.ok(!serialized.includes(token), 'Raw cookie leaked in admin rows');
  }
  const letters = rows(await owner.request('/api/admin/rows?dataset=letters&product=vvip'));
  assert.ok(letters.total >= 1); assert.ok(letters.rows.every(row => JSON.stringify(row).includes('vvip')));
  const oneParticipant = rows(await owner.request('/api/admin/rows?dataset=participants&participant_id=' + aliceId));
  assert.equal(oneParticipant.total, 1); assert.equal(oneParticipant.rows[0].id, aliceId);
  assert.ok(rows(await owner.request('/api/admin/rows?dataset=letters&q=' + encodeURIComponent('Server-selected'))).total >= 1, 'Full letter body was not searchable');
  assert.ok(rows(await owner.request('/api/admin/rows?dataset=audit&q=' + encodeURIComponent('published'))).total >= 1, 'Moderation details were not searchable');
  assert.equal((await owner.request('/api/admin/rows?dataset=sqlite_master')).status, 400);
  assert.equal((await owner.request('/api/admin/rows?dataset=__proto__')).status, 400);
  assert.equal(rows(await owner.request('/api/admin/rows?dataset=bottles&q=%25')).total, 0, 'Literal SQL wildcard broadened search');
  assert.equal(rows(await owner.request('/api/admin/rows?dataset=bottles&q=%27%20OR%201%3D1--')).total, 0, 'Search value affected SQL structure');
  assert.equal((await owner.request('/api/admin/rows?dataset=bottles&page=-1')).status, 400);
  const status = rows(await owner.request('/api/admin/rows?dataset=bottles&status=published'));
  assert.ok(status.rows.every(row => JSON.stringify(row).includes('published')));
  const summary = success(await owner.request('/api/admin/summary'));
  for (const key of ['participants', 'letters', 'bottles', 'events', 'pending', 'published', 'opened', 'shareClicks']) assert.equal(typeof summary.counts[key], 'number', 'Summary count absent: ' + key);
  assert.ok(summary.products.some(product => product.product_id === 'vvip' && product.count === 1));
 });

 await test('CSV exports the complete filtered set beyond one page and escapes formulas, Unicode, quotes and newlines', async () => {
  for (let batch = 0; batch < 2; batch++) {
    const writer = new Client(); success(await writer.post('/api/session', {}));
    for (let i = batch * 33; i < (batch + 1) * 33; i++) {
      success(await writer.post('/api/bottles', { id: randomUUID(), text: `=1+1,\n谢谢 "朋友"，这是 CSVfixture 完整导出 ${i}`, sender: '=SUM(1,2)', recipient: '+Lilia', locale: 'zh', consent: true, consentVersion: CONSENT }));
    }
  }
  const listing = rows(await owner.request('/api/admin/rows?dataset=bottles&q=CSVfixture&limit=10'));
  assert.equal(listing.total, 66); assert.equal(listing.rows.length, 10);
  const second = rows(await owner.request('/api/admin/rows?dataset=bottles&q=CSVfixture&limit=10&page=2'));
  assert.equal(second.rows.length, 10); assert.notDeepEqual(listing.rows, second.rows);
  const exported = await owner.request('/api/admin/export?dataset=bottles&q=CSVfixture');
  assert.equal(exported.status, 200); assert.match(exported.headers.get('content-type') || '', /text\/csv/i); assert.match(exported.headers.get('cache-control') || '', /no-store/i);
  const csv = parseCSV(exported.text); assert.equal(csv.length, 67, 'CSV silently exported only the visible page');
  assert.ok(csv.slice(1).every(row => row.length === csv[0].length), 'CSV quoting changed field counts');
  for (const row of csv.slice(1)) {
    const body = row.find(cell => cell.includes('CSVfixture')); assert.ok(body?.startsWith("'="), 'Formula-like message was not neutralized'); assert.ok(body.includes('\n谢谢 "朋友"'), 'Unicode, quote or newline was damaged');
    assert.ok(row.includes("'=SUM(1,2)")); assert.ok(row.includes("'+Lilia"));
  }
  assert.ok(!/secret|token|session_hash|ip_address|user_agent/i.test(csv[0].join(' ')), 'Export leaked credential/network fields');
 });

 await test('complete CSV streaming traverses more than one 500-row chunk without gaps or duplicates', async () => {
  const at = '2026-11-01T00:00:00.000Z', ids = [];
  for (let start = 0; start < 505; start += 50) {
    const statements = [];
    for (let index = start; index < Math.min(start + 50, 505); index++) {
      const bid = randomUUID(); ids.push(bid);
      statements.push(DB.prepare('INSERT INTO bottles(id,participant_id,text,sender,recipient,locale,consent_version,consented_at,status,created_at,updated_at,published_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,NULL)').bind(bid, aliceId, 'CSVstreamfixture message ' + index, '', '', 'en', CONSENT, at, 'pending', at, at));
    }
    await DB.batch(statements);
  }
  const exported = await owner.request('/api/admin/export?dataset=bottles&q=CSVstreamfixture'); assert.equal(exported.status, 200);
  const csv = parseCSV(exported.text); assert.equal(csv.length, 506);
  const idColumn = csv[0].findIndex(value => /\(id\)$/.test(value)); assert.ok(idColumn >= 0);
  const actual = csv.slice(1).map(row => row[idColumn]); assert.equal(new Set(actual).size, 505);
  assert.deepEqual(actual.sort(), ids.sort(), 'Chunk cursor omitted or repeated records sharing timestamps');
 });
} finally {
 const report = { result: failures.length ? 'FAIL' : 'PASS', checks, failures, limitation: 'In-process platform identity fixtures do not verify live dispatch header stripping. Live anonymous header-spoof requests must be tested separately.' };
 await writeFile(resolve(root, 'qa/backend-results.json'), JSON.stringify(report, null, 2));
 console.log(JSON.stringify({ ...report, failures: failures.map(({ name, error }) => ({ name, error: error.split('\n')[0] })) }, null, 2));
 DB.close();
 if (failures.length) process.exitCode = 1;
}
