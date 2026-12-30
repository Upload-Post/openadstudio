#!/usr/bin/env node
// Stands in for server/cloud/person.mjs in the tests of the gateway: a person's process that does nothing but what it is
// told, so that a test can have it busy, slow, stopped halfway or asking to be woken, whenever it wants. It starts like the
// real one (the same flags, the same environment, the same socket), and what it is told is written in its folder, so a
// process that starts again goes on from there.
//
//   PUT  /api/test/now      { busy, wake_at, ads_on, who, down, empty, stays }   what it answers about itself from now on, and
//                                                           whether it lets go of its sign-ins; { email_now }
//                                                           is told to the server by itself, as the real one does, and
//                                                           { tickets } are the only ones it takes: any, when it is not told
//   GET  /api/test/seen     what it was asked, with the headers that got here
//   POST /api/test/slow     { ms }                          answers after that time; ?ms= when what is sent is no JSON
//   GET  /api/test/much?kb=…                                answers that much
//   POST /api/test/crash                                    stops in the middle of it
//   GET  /api/test/read?path=…                              tries to read a file, wherever it is, and says what came of it
//   POST /api/test/echo                                     answers what it was sent
//   GET  /api/test/node                                     the flags it was started with, and which modules of Node it has of the ones asked for in ?has=…
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';

const { OPENADSTUDIO_HOME: folder, OPENADSTUDIO_TOKEN: token, OPENADSTUDIO_PRIVATE: secret, OPENADSTUDIO_PERSON: person } = process.env;
const socket = process.env.OPENADSTUDIO_SOCKET || join(folder, 'panel.sock');
const file = join(folder, 'told.json');
const read = () => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return { starts: 0, due: 0, grants: 0, agents: [], seen: [] };
  }
};
/** Whole or not at all: whoever tries it reads this file while it is being written. */
const write = (patch) => {
  writeFileSync(`${file}.new`, JSON.stringify({ ...read(), ...patch }));
  renameSync(`${file}.new`, file);
};
write({ starts: read().starts + 1 });
const VIDEO = Buffer.from(`video of ${person} `.repeat(4000));

async function bodyOf(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

const server = http.createServer(async (req, res) => {
  const json = (status, value) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'set-cookie': 'never=goes-out' });
    res.end(JSON.stringify(value));
  };
  const { pathname, searchParams } = new URL(req.url, 'http://localhost');
  const route = `${req.method} ${pathname}`;
  if (req.headers.host !== 'localhost:80' || req.headers['x-openads-token'] !== token) return json(403, { error: 'Forbidden.' });
  // Cut on its way here: there is nobody to answer, and it goes on, as the real one does.
  const said = await bodyOf(req).catch(() => null);
  if (!said) return undefined;
  const body = /json/.test(req.headers['content-type'] ?? '') && said.length ? JSON.parse(said) : {};
  const now = read();
  if (pathname.startsWith('/api/private/')) {
    if (req.headers['x-openads-private'] !== secret) return json(403, { error: 'Forbidden.' });
    if (route === 'PUT /api/private/grant') {
      if (now.refuse) return json(400, { error: now.refuse });
      write({ email: body.email, plan: body.plan, grant: body.grant, grants: now.grants + 1 });
      return json(200, { ok: true });
    }
    if (route === 'GET /api/private/who') return now.down ? json(503, { error: 'Upload-Post does not answer right now. Try again in a minute.' }) : json(200, { email: now.who === undefined ? (now.email ?? null) : now.who, access: now.grant?.access_token });
    if (route === 'GET /api/private/empty') return json(200, { empty: now.empty === true });
    if (route === 'PUT /api/private/agents') return write({ agents: body.agents, guests: body.guests }), json(200, { ok: true });
    if (route === 'POST /api/private/due') return write({ due: now.due + 1, wake_at: now.next_wake ?? null }), json(200, { ok: true });
    if (route === 'POST /api/private/leave') return now.stays ? json(500, { error: 'Not now.' }) : (write({ left: true }), json(200, { ok: true }));
    return json(404, { error: 'Not found.' });
  }
  if (pathname.startsWith('/helper/') && now.tickets && !now.tickets.includes(req.headers['x-openads-ticket'])) return json(410, { error: 'That ticket is over.' });
  if (route === 'GET /api/panel') return json(200, { version: 'test', serves: 0, pid: process.pid, busy: now.busy === true, wake_at: now.wake_at ?? null, ads_on: now.ads_on === true });
  write({ seen: [...now.seen, { method: req.method, url: req.url, headers: req.headers }].slice(-20) });
  if (route === 'GET /') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'self'" });
    return res.end(`<!doctype html><head><meta name="openads-token" content="${token}" /></head><body>${person}</body>`);
  }
  if (route === 'GET /api/state') return json(200, { person, pid: process.pid, email: now.email, plan: now.plan, grant: now.grant, agents: now.agents, starts: now.starts, due: now.due });
  if (route === 'PUT /api/test/now') return write(body), body.email_now && process.send({ email: body.email_now, access: now.grant?.access_token }), json(200, { ok: true });
  if (route === 'GET /api/test/seen') return json(200, { seen: read().seen.slice(0, -1) });
  if (route === 'POST /api/test/slow') return setTimeout(() => (write({ slow: (read().slow ?? 0) + 1 }), json(200, { done: true, pid: process.pid })), body.ms ?? Number(searchParams.get('ms')));
  if (route === 'GET /api/test/much') return json(200, { much: 'x'.repeat(Number(searchParams.get('kb')) * 1024) });
  if (route === 'POST /api/test/crash') return setTimeout(() => process.exit(3), 20);
  if (route === 'POST /api/test/echo') return json(200, { type: req.headers['content-type'] ?? null, connection: req.headers.connection ?? null, bytes: said.length, sha256: createHash('sha256').update(said).digest('hex'), text: said.toString('utf8').slice(0, 200) });
  if (route === 'GET /api/test/node') return json(200, { flags: process.execArgv, has: searchParams.getAll('has').filter((name) => process.getBuiltinModule(name)) });
  if (route === 'GET /api/test/read') {
    const path = searchParams.get('path');
    try {
      return json(200, { text: searchParams.has('list') ? readdirSync(path) : readFileSync(path, 'utf8').slice(0, 300) });
    } catch (error) {
      return json(200, { code: error.code });
    }
  }
  if (req.method === 'GET' && /^\/creative\/[a-z]+\.mp4$/.test(pathname)) {
    const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '') ?? [];
    if (from === undefined) return res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': VIDEO.length }), res.end(VIDEO);
    const end = Math.min(to ? Number(to) : VIDEO.length - 1, VIDEO.length - 1);
    res.writeHead(206, { 'content-type': 'video/mp4', 'content-range': `bytes ${from}-${end}/${VIDEO.length}`, 'content-length': end - from + 1 });
    return res.end(VIDEO.subarray(Number(from), end + 1));
  }
  return json(404, { error: 'Not found.' });
});

rmSync(socket, { force: true });
server.listen(socket, () => process.send({ ready: true }));
const leave = () =>
  server.close(() => {
    write({ left_well: true });
    const end = () => process.exit(0);
    if (process.connected) process.send({ wake_at: read().wake_at ?? null, ads_on: read().ads_on === true }, end);
    else end();
  });
process.on('SIGTERM', leave);
process.on('disconnect', leave);
process.on('SIGINT', () => {});
