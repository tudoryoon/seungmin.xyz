import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { meetingAPI, verifyMeetingOwner } from '../lib/meeting-api.js';

const db = new DatabaseSync(':memory:');
db.exec(await readFile(new URL('../lib/meeting-schema.sql', import.meta.url), 'utf8'));
const store = {
  prepare: sql => ({ bind: (...args) => ({
    first: () => db.prepare(sql).get(...args),
    all: () => ({ results: db.prepare(sql).all(...args) }),
    run: () => db.prepare(sql).run(...args)
  }) }),
  batch: statements => statements.map(statement => statement.all())
};
const endpoint = 'https://example.test/api/meeting-notes', date = '?day=2026-11-29';
const fixturePin = '037418';
const env = { MEETING_DB: store, MEETING_PIN: fixturePin };
const verifyOwner = authorization => ({
  'Bearer test.owner.one': 'session-a', 'Bearer test.owner.two': 'session-b'
})[authorization] ?? null;
const now = Date.UTC(2026, 10, 29);

function call(method, { query = date, body, cookie, auth = 'Bearer test.owner.one', origin = 'https://example.test', time = now } = {}) {
  const headers = { Origin: origin };
  if (auth) headers.Authorization = auth;
  if (cookie) headers.Cookie = cookie;
  if (body) headers['Content-Type'] = 'application/json';
  return meetingAPI(new Request(endpoint + query, { method, headers, body: body && JSON.stringify(body) }), env, { now: time, verifyOwner });
}

const login = auth => call('POST', { body: { password: fixturePin }, auth });
const session = result => result.headers.get('set-cookie').split(';')[0];
assert.equal((await call('GET', { auth: null })).status, 401);
assert.equal((await login('Bearer test.wrong.user')).status, 401);
assert.equal((await call('GET')).status, 401);
assert.equal((await call('POST', { body: { password: '000000' } })).status, 401);
const first = await login();
assert.equal(first.status, 200);
assert.match(first.headers.get('set-cookie'), /HttpOnly; SameSite=Strict; Secure/);
const cookie = session(first);
assert.equal((await call('GET', { cookie, auth: 'Bearer test.owner.two' })).status, 401);
const otherCookie = session(await login('Bearer test.owner.two'));
const note = { route: '만난 곳 → 산책', memo: '테스트 메모', revision: null };
assert.equal((await call('PUT', { cookie, body: note, origin: 'https://other.test' })).status, 403);
assert.equal((await call('PUT', { cookie, body: note, query: '?day=2026-02-30' })).status, 400);
const stored = await call('PUT', { cookie, body: note });
assert.equal(stored.status, 200);
const { revision } = await stored.json();
const restored = await call('GET', { cookie: otherCookie, auth: 'Bearer test.owner.two' });
assert.equal(restored.headers.get('cache-control'), 'private, no-store');
assert.deepEqual(await restored.json(), { note: { ...note, revision }, days: ['2026-11-29'] });
assert.equal((await call('PUT', { cookie, body: note })).status, 409);
assert.equal((await call('DELETE', { cookie, body: { revision } })).status, 200);
assert.deepEqual(await (await call('GET', { cookie })).json(), { note: null, days: [] });
assert.equal((await call('DELETE', { cookie, query: '?action=lock' })).status, 200);
assert.equal((await call('GET', { cookie })).status, 401);
assert.equal((await call('GET', { cookie: otherCookie, auth: 'Bearer test.owner.two', time: now + 8 * 3600000 })).status, 401);
for (let i = 0; i < 9; i++) assert.equal((await call('POST', { body: { password: '000000' } })).status, 401);
assert.equal((await login()).status, 429);
assert.equal((await call('POST', { body: { password: fixturePin }, time: now + 15 * 60000 })).status, 200);

const sessionID = 'c7ec9aa7-9852-4cc5-a135-a7f4747929fc';
const jwt = 'Bearer fixture.' + Buffer.from(JSON.stringify({ session_id: sessionID })).toString('base64url') + '.fixture';
assert.equal(await verifyMeetingOwner(jwt, async () => new Response(null, { status: 401 })), null);
assert.equal(await verifyMeetingOwner(jwt, async () => Response.json({ email: 'other@example.test', email_confirmed_at: 'today' })), null);
assert.equal(await verifyMeetingOwner(jwt, async (url, options) => {
  assert.equal(new URL(url).pathname, '/auth/v1/user');
  assert.equal(options.headers.Authorization, jwt);
  assert.equal(options.redirect, 'manual');
  return Response.json({ email: 'tmdals2008@gmail.com', email_confirmed_at: 'today' });
}), sessionID);
console.log('PASS: account and PIN, leading zero, session binding, date validation, privacy headers, storage, edit conflicts, deletion, revocation, and shared throttling.');
