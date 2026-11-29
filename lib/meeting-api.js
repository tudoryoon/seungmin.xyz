const cookieName = 'meeting_access';
const sessionSeconds = 8 * 60 * 60;
const attemptWindow = 15 * 60 * 1000;
const encoder = new TextEncoder();
const authURL = 'https://rciahwtvrsysxqvjjtuu.supabase.co/auth/v1/user';
const publishableKey = 'sb_publishable__pbxu1HGVdOKSR0QEBG4AQ_JXqHbXS5';
const ownerEmail = 'tmdals2008@gmail.com';

export async function verifyMeetingOwner(authorization, fetchRequest = (...args) => globalThis.fetch(...args)) {
  const response = await fetchRequest(authURL, {
    headers: { Authorization: authorization, apikey: publishableKey },
    signal: AbortSignal.timeout(5000), redirect: 'manual', cache: 'no-store'
  });
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error('Account verification unavailable');
  const user = await response.json();
  if (user.email?.toLowerCase() !== ownerEmail || !user.email_confirmed_at || user.is_anonymous) return null;
  // The Auth server has already verified this JWT. Session IDs survive token
  // refresh and change on a new sign-in, which requires a new note unlock.
  try {
    const encoded = authorization.split('.')[1].replaceAll('-', '+').replaceAll('_', '/');
    const session = JSON.parse(atob(encoded)).session_id;
    return typeof session === 'string' && /^[a-f0-9-]{36}$/.test(session) ? session : null;
  } catch { return null; }
}

async function hash(value) {
  const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

function validDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day < '1900-01-01' || day > '2100-12-31') return false;
  const date = new Date(day + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

function reply(status, body, headers = {}) {
  return Response.json(body, { status, headers: {
    'Cache-Control': 'private, no-store', Vary: 'Cookie', 'X-Robots-Tag': 'noindex, nofollow',
    'X-Content-Type-Options': 'nosniff', ...headers
  } });
}

function cookie(url, value, maxAge) {
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return `${cookieName}=${value}; Path=/api/meeting-notes; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure}`;
}

async function readJSON(request, maxBytes) {
  if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json') return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  let bytes = 0, text = '';
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(text + decoder.decode());
      bytes += value.length;
      if (bytes > maxBytes) { await reader.cancel(); return null; }
      text += decoder.decode(value, { stream: true });
    }
  } catch { return null; }
}

export async function meetingAPI(request, { MEETING_DB: db, MEETING_PIN: pin } = {}, { now = Date.now(), verifyOwner = verifyMeetingOwner } = {}) {
  const method = request.method, url = new URL(request.url), params = url.searchParams;
  if (!['GET', 'POST', 'PUT', 'DELETE'].includes(method)) return reply(405, { error: 'method' }, { Allow: 'GET, POST, PUT, DELETE' });
  if (method !== 'GET' && request.headers.get('Origin') !== url.origin) return reply(403, { error: 'origin' });
  const authorization = request.headers.get('Authorization');
  if (!authorization || authorization.length > 8192 || !/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(authorization)) {
    return reply(401, { error: 'account' });
  }
  const query = (sql, ...values) => db.prepare(sql).bind(...values);

  try {
    const session = await verifyOwner(authorization);
    if (!session) return reply(401, { error: 'account' });
    if (!db || !/^\d{6}$/.test(pin ?? '')) return reply(503, { error: 'unconfigured' });
    const sessionHash = token => hash(pin + ':' + session + ':' + token);
    if (method === 'POST') {
      const input = await readJSON(request, 256);
      if (typeof input?.password !== 'string' || !/^\d{6}$/.test(input.password)) return reply(400, { error: 'invalid' });
      // A shared database counter applies across all IPs and Cloudflare instances.
      const attempt = await query(`
        INSERT INTO meeting_attempts (id, until_at, count) VALUES (1, ?, 1)
        ON CONFLICT(id) DO UPDATE SET
          count = CASE WHEN until_at <= ? THEN 1 ELSE count + 1 END,
          until_at = CASE WHEN until_at <= ? THEN excluded.until_at ELSE until_at END
        WHERE until_at <= ? OR count < 12 RETURNING count`,
      now + attemptWindow, now, now, now).first();
      if (!attempt) return reply(429, { error: 'limited' }, { 'Retry-After': '900' });
      const key = await crypto.subtle.importKey('raw', encoder.encode(await hash(pin)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
      const context = encoder.encode('meeting-notebook');
      const signature = await crypto.subtle.sign('HMAC', key, context);
      const supplied = await crypto.subtle.importKey('raw', encoder.encode(await hash(input.password)), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
      if (!await crypto.subtle.verify('HMAC', supplied, signature, context)) return reply(401, { error: 'password' });
      const token = crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
      await db.batch([
        query('DELETE FROM meeting_sessions WHERE expires_at <= ?', now),
        query('INSERT INTO meeting_sessions (token_hash, expires_at) VALUES (?, ?)', await sessionHash(token), now + sessionSeconds * 1000)
      ]);
      return reply(200, { ok: true }, { 'Set-Cookie': cookie(url, token, sessionSeconds) });
    }

    const token = request.headers.get('Cookie')?.split(';').map(value => value.trim()).find(value => value.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
    const tokenHash = token && /^[a-f0-9]{64}$/.test(token) ? await sessionHash(token) : null;
    if (method === 'DELETE' && params.get('action') === 'lock') {
      if (tokenHash) await query('DELETE FROM meeting_sessions WHERE token_hash = ?', tokenHash).run();
      return reply(200, { ok: true }, { 'Set-Cookie': cookie(url, '', 0) });
    }
    if (!tokenHash || !await query('SELECT 1 FROM meeting_sessions WHERE token_hash = ? AND expires_at > ?', tokenHash, now).first()) {
      return reply(401, { error: 'locked' });
    }

    const day = params.get('day');
    if (!validDay(day)) return reply(400, { error: 'invalid' });
    if (method === 'GET') {
      const [notes, dates] = await db.batch([
        query('SELECT route, memo, revision FROM meeting_notes WHERE day = ?', day),
        query('SELECT day FROM meeting_notes ORDER BY day DESC')
      ]);
      return reply(200, { note: notes.results[0] ?? null, days: dates.results.map(row => row.day) });
    }

    const input = await readJSON(request, 64 * 1024);
    const revision = input?.revision;
    if (revision !== null && (typeof revision !== 'string' || !/^[a-f0-9-]{36}$/.test(revision))) return reply(400, { error: 'invalid' });
    if (method === 'DELETE') {
      if (!revision) return reply(400, { error: 'invalid' });
      const result = await query('DELETE FROM meeting_notes WHERE day = ? AND revision = ? RETURNING day', day, revision).first();
      return result ? reply(200, { ok: true }) : reply(409, { error: 'conflict' });
    }

    const { route, memo } = input;
    if (typeof route !== 'string' || typeof memo !== 'string' || route.length > 4000 || memo.length > 4000 || !(route.trim() || memo.trim())) {
      return reply(400, { error: 'invalid' });
    }
    const nextRevision = crypto.randomUUID();
    const result = revision
      ? await query('UPDATE meeting_notes SET route = ?, memo = ?, revision = ? WHERE day = ? AND revision = ? RETURNING revision', route, memo, nextRevision, day, revision).first()
      : await query('INSERT INTO meeting_notes (day, route, memo, revision) VALUES (?, ?, ?, ?) ON CONFLICT(day) DO NOTHING RETURNING revision', day, route, memo, nextRevision).first();
    return result ? reply(200, { revision: nextRevision }) : reply(409, { error: 'conflict' });
  } catch {
    return reply(503, { error: 'unavailable' });
  }
}
