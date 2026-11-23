import assert from 'node:assert/strict';

// Read-only production smoke checks. Never creates campaign records, imports
// local fixtures, or treats caller-supplied identity headers as authentication.
const origin = process.argv[2] || 'https://mexc-thanksgiving-notes.mollyyoo.chatgpt.site';
const forged = {
  'oai-authenticated-user-id': 'unauthenticated-spoof-probe',
  'oai-authenticated-user-email': 'spoof@invalid.example',
};
const checks = [];
async function get(path, headers = {}) {
  return fetch(new URL(path, origin), { headers, redirect: 'manual', signal: AbortSignal.timeout(20000) });
}
const health = await get('/api/health');
assert.equal(health.status, 200); assert.equal((await health.json()).storage, 'ready');
checks.push('live schema and durable storage are ready');
for (const headers of [{}, forged]) {
  for (const path of ['/api/admin/me', '/api/admin/rows?dataset=bottles', '/api/admin/export?dataset=bottles']) {
    const response = await get(path, headers);
    assert.equal(response.status, 401, 'Anonymous request reached an admin operation: ' + path);
    const body = await response.json(); assert.equal(body.error.code, 'SIGN_IN');
  }
}
checks.push('anonymous and forged-header callers cannot read or export admin records');
const admin = await get('/admin');
assert.equal(admin.status, 200); assert.match(await admin.text(), /admin-password/);
checks.push('admin page offers independent password sign-in');
const stats = await get('/api/stats');
assert.equal(stats.status, 200);
for (const value of Object.values(await stats.json())) assert.ok(Number.isSafeInteger(value) && value >= 0);
checks.push('public counters return real nonnegative server totals');
const site = await get('/'); assert.equal(site.status, 200);
assert.match(await site.text(), /api\.js/);
checks.push('public campaign serves the backend-connected client');
console.log(JSON.stringify({ result: 'PASS', origin, checks, limitation: 'This read-only script does not submit a password or create business records.' }, null, 2));
