import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { onRequest as substackFeed } from './functions/api/substack.js';
import { onRequest as research } from './functions/api/research.js';
import { onRequest as meetingNotes } from './functions/api/meeting-notes.js';
const root = new URL('./', import.meta.url);
const meetingPin = process.env.MEETING_PIN;
let meetingDB;
if (meetingPin) {
  const { DatabaseSync } = await import('node:sqlite');
  const sqlite = new DatabaseSync(process.env.MEETING_DB_FILE || ':memory:');
  sqlite.exec(await readFile(new URL('lib/meeting-schema.sql', root), 'utf8'));
  meetingDB = {
    prepare: sql => ({ bind: (...args) => ({
      first: () => sqlite.prepare(sql).get(...args) ?? null,
      all: () => ({ results: sqlite.prepare(sql).all(...args) }),
      run: () => sqlite.prepare(sql).run(...args)
    }) }),
    batch: statements => {
      sqlite.exec('BEGIN');
      try {
        const results = statements.map(statement => statement.all());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    }
  };
}
const types = { js:'text/javascript', mjs:'text/javascript', css:'text/css', html:'text/html', wav:'audio/wav', webp:'image/webp', png:'image/png', svg:'image/svg+xml', ico:'image/x-icon', webmanifest:'application/manifest+json' };
const server = createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (path === '/api/meeting-notes' || path === '/api/meeting-notes/') {
      const body = ['POST', 'PUT', 'DELETE'].includes(req.method) ? { body: req, duplex: 'half' } : {};
      const request = new Request('http://' + req.headers.host + req.url, { method: req.method, headers: req.headers, ...body });
      const response = await meetingNotes({ request, env: { MEETING_PIN: meetingPin, MEETING_DB: meetingDB } });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    if (path === '/api/research' || path === '/api/research/') {
      const request = new Request('http://' + req.headers.host + req.url, { method:req.method, headers:req.headers, ...(req.method === 'POST' ? {body:req,duplex:'half'} : {}) });
      const secret = process.env.RESEARCH_SECRET_FILE ? (await readFile(process.env.RESEARCH_SECRET_FILE,'utf8')).trim() : process.env.RESEARCH_SECRET;
      const token = process.env.NOTION_TOKEN_FILE ? (await readFile(process.env.NOTION_TOKEN_FILE,'utf8')).trim() : process.env.NOTION_TOKEN;
      const response = await research({request,env:{RESEARCH_SECRET:secret,RESEARCH_PASSWORD:process.env.RESEARCH_PASSWORD,NOTION_TOKEN:token}});
      res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));return;
    }
    if (path === '/api/substack' || path === '/api/substack/') {
      const response = await substackFeed({request:new Request('http://localhost'+req.url,{method:req.method}),waitUntil:promise=>promise.catch(()=>{})});
      res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));return;
    }
    const file = new URL('.' + (path === '/' ? '/index.html' : path), root);
    if (!file.href.startsWith(root.href) || path.includes('/.')) throw new Error('Invalid path');
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[file.pathname.split('.').pop()] || 'application/octet-stream', 'Cache-Control':'no-store' });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch { res.writeHead(404); res.end('Not found'); }
});
server.listen(Number(process.argv[2] || 4173), '127.0.0.1', () => {
  console.log('Preview: http://127.0.0.1:' + server.address().port);
});
