const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { WebSocket } = require('ws');
const { createServer, parseEpisode } = require('./server');

const FIXTURE = {
  places: [
    { id: 'p01', puzzle: { choices: ['خطأ', 'صحيح'], answer: 1, reason: 'الدليل يطابق المكان.' } },
    { id: 'p02', puzzle: { choices: ['صحيح', 'خطأ'], answer: 0, reason: 'الإجابة من السجل.' } },
  ],
};

test('reads the actual nested expedition puzzle schema, not only a flat fixture', () => {
  const parsed = parseEpisode(FIXTURE, 'exp01');
  assert.equal(parsed.places.size, 2);
  assert.equal(parsed.places.get('p01').correctIndex, 1);
  assert.equal(parsed.places.get('p02').correctIndex, 0);
});

async function makeServer(overrides = {}) {
  const server = createServer({
    config: { allowedOrigins: ['https://allowed.test'], allowMissingOrigin: true, heartbeatMs: 60_000, ...overrides.config },
    episodeLoader: async (episodeId) => episodeId === 'exp01' ? FIXTURE : null,
  });
  const address = await server.listen(0, '127.0.0.1');
  return { server, url: `ws://127.0.0.1:${address.port}/ws`, http: `http://127.0.0.1:${address.port}` };
}

function client(url, options = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, options);
    const messages = [];
    const waiters = [];
    let closedResolve;
    const closed = new Promise((resolve) => { closedResolve = resolve; });
    ws.on('message', (data) => {
      const message = JSON.parse(data.toString()); messages.push(message);
      for (let i = waiters.length - 1; i >= 0; i--) if (waiters[i].predicate(message)) { const waiter = waiters.splice(i, 1)[0]; waiter.resolve(message); }
    });
    ws.once('close', (code, reason) => closedResolve({ code, reason: reason.toString() }));
    ws.once('open', () => resolve({ ws, messages, closed, next(predicate = () => true, timeout = 1500) { const existing = messages.find(predicate); if (existing) return Promise.resolve(existing); return new Promise((resolveNext, rejectNext) => { const timer = setTimeout(() => { const index = waiters.findIndex((w) => w.resolve === resolveNext); if (index >= 0) waiters.splice(index, 1); rejectNext(new Error('timeout waiting for message')); }, timeout); waiters.push({ predicate, resolve: (message) => { clearTimeout(timer); resolveNext(message); }, reject: rejectNext }); }); }, send(message) { ws.send(JSON.stringify(message)); }, close() { if (ws.readyState < WebSocket.CLOSING) ws.close(); } }));
    ws.once('error', reject);
  });
}

async function closeAll(server, clients) {
  for (const c of clients) c?.close();
  await server.close();
}

async function createRoom(c, episodeId = 'exp01', name = 'المعلم') {
  c.send({ type: 'create', name, episodeId });
  const welcome = await c.next((m) => m.type === 'welcome');
  await c.next((m) => m.type === 'state' && m.state.code === welcome.state.code);
  return welcome;
}

test('create/join synchronize two isolated clients and health is live', async () => {
  const { server, url, http } = await makeServer(); const clients = [];
  try {
    const a = clients.push(await client(url)) && clients.at(-1); const welcome = await createRoom(a);
    const b = clients.push(await client(url)) && clients.at(-1);
    b.send({ type: 'join', code: welcome.state.code, name: 'طالبة' });
    const joined = await b.next((m) => m.type === 'welcome');
    assert.equal(joined.state.players.length, 2); assert.equal(joined.state.episodeId, 'exp01');
    const state = await a.next((m) => m.type === 'state' && m.state.players.length === 2);
    assert.equal(state.state.players.some((p) => p.name === 'طالبة'), true);
    const health = await new Promise((resolve, reject) => httpGet(http, resolve, reject));
    assert.equal(health.status, 200); assert.equal(health.body.ok, true); assert.equal(health.body.build, 'ltt-classroom-v1');
  } finally { await closeAll(server, clients); }
});

test('server authority handles wrong, malformed, correct and duplicate answers once', async () => {
  const { server, url } = await makeServer(); const clients = [];
  try {
    const a = clients.push(await client(url)) && clients.at(-1); const welcome = await createRoom(a);
    a.send({ type: 'answer', placeId: 'p01', choice: 0, revision: welcome.state.revision, actionId: 'wrong' });
    const wrong = await a.next((m) => m.type === 'answer' && m.actionId === 'wrong'); assert.equal(wrong.correct, false); assert.equal(wrong.reason, undefined);
    a.send({ type: 'answer', placeId: 'p01', choice: 99, revision: welcome.state.revision, actionId: 'bad-choice' });
    assert.equal((await a.next((m) => m.type === 'error' && m.actionId === 'bad-choice')).code, 'INVALID_CHOICE');
    a.send({ type: 'answer', placeId: 'missing', choice: 0, revision: welcome.state.revision, actionId: 'unknown' });
    assert.equal((await a.next((m) => m.type === 'error' && m.actionId === 'unknown')).code, 'UNKNOWN_PLACE');
    a.send({ type: 'answer', placeId: 'p01', choice: 1, revision: welcome.state.revision, actionId: 'right' });
    const right = await a.next((m) => m.type === 'answer' && m.actionId === 'right'); assert.equal(right.correct, true); assert.equal(right.reason, 'الدليل يطابق المكان.');
    const solved = await a.next((m) => m.type === 'state' && m.state.solved.includes('p01')); assert.deepEqual(solved.state.contributions, { [welcome.selfId]: 1 });
    a.send({ type: 'answer', placeId: 'p01', choice: 1, revision: solved.state.revision, actionId: 'right' });
    assert.deepEqual(await a.next((m) => m.type === 'answer' && m.actionId === 'right'), right);
    assert.equal((await a.next((m) => m.type === 'state' && m.state.revision > solved.state.revision, 250).catch(() => null)), null);
  } finally { await closeAll(server, clients); }
});

test('stale revisions are rejected and hints reveal reason only at two', async () => {
  const { server, url } = await makeServer(); const clients = [];
  try {
    const a = clients.push(await client(url)) && clients.at(-1); const welcome = await createRoom(a);
    a.send({ type: 'inspect', placeId: 'p01', revision: welcome.state.revision, actionId: 'inspect' });
    const inspected = await a.next((m) => m.type === 'state' && m.state.visited.includes('p01'));
    a.send({ type: 'hint', placeId: 'p01', revision: welcome.state.revision, actionId: 'stale' });
    assert.equal((await a.next((m) => m.type === 'error' && m.actionId === 'stale')).code, 'STALE_REVISION');
    a.send({ type: 'hint', placeId: 'p01', revision: inspected.state.revision, actionId: 'h1' });
    const h1 = await a.next((m) => m.type === 'hint' && m.actionId === 'h1'); assert.equal(h1.hints, 1);
    const s2 = await a.next((m) => m.type === 'state' && m.state.hints.p01 === 1);
    a.send({ type: 'answer', placeId: 'p01', choice: 0, revision: s2.state.revision, actionId: 'hidden' });
    assert.equal((await a.next((m) => m.type === 'answer' && m.actionId === 'hidden')).reason, undefined);
    const current = await a.next((m) => m.type === 'state' && m.state.revision >= s2.state.revision, 250).catch(() => null);
    const revision = current?.state?.revision || s2.state.revision;
    a.send({ type: 'hint', placeId: 'p01', revision, actionId: 'h2' });
    const h2 = await a.next((m) => m.type === 'hint' && m.actionId === 'h2'); assert.equal(h2.hints, 2);
    const s3 = await a.next((m) => m.type === 'state' && m.state.hints.p01 === 2);
    a.send({ type: 'answer', placeId: 'p01', choice: 0, revision: s3.state.revision, actionId: 'revealed' });
    assert.equal((await a.next((m) => m.type === 'answer' && m.actionId === 'revealed')).reason, 'الدليل يطابق المكان.');
  } finally { await closeAll(server, clients); }
});

test('room and token isolation plus resume revokes the old socket authority', async () => {
  const { server, url } = await makeServer(); const clients = [];
  try {
    const a = clients.push(await client(url)) && clients.at(-1); const wa = await createRoom(a, 'exp01', 'أ');
    const b = clients.push(await client(url)) && clients.at(-1); const wb = await createRoom(b, 'exp01', 'ب');
    const stranger = clients.push(await client(url)) && clients.at(-1);
    stranger.send({ type: 'resume', code: wa.state.code, token: wb.token });
    assert.equal((await stranger.next((m) => m.type === 'error')).code, 'INVALID_CREDENTIALS');
    const replacement = clients.push(await client(url)) && clients.at(-1);
    replacement.send({ type: 'resume', code: wa.state.code, token: wa.token });
    const resumed = await replacement.next((m) => m.type === 'welcome'); assert.equal(resumed.selfId, wa.selfId);
    assert.equal((await a.closed).code, 4001);
    assert.equal(a.ws.readyState === WebSocket.CLOSED || a.ws.readyState === WebSocket.CLOSING, true);
  } finally { await closeAll(server, clients); }
});

test('origin, capacity and rate limits are enforced', async () => {
  const { server, url } = await makeServer({ config: { capacity: 1, rateLimitPerMinute: 2 } }); const clients = [];
  try {
    await assert.rejects(() => client(url, { origin: 'https://blocked.test' }));
    const a = clients.push(await client(url)) && clients.at(-1); const welcome = await createRoom(a);
    const b = clients.push(await client(url)) && clients.at(-1); b.send({ type: 'join', code: welcome.state.code, name: 'ب' });
    assert.equal((await b.next((m) => m.type === 'error')).code, 'ROOM_FULL');
    a.send({ type: 'x' }); a.send({ type: 'y' }); a.send({ type: 'z' });
    assert.equal((await a.next((m) => m.type === 'error' && m.code === 'RATE_LIMIT')).code, 'RATE_LIMIT');
  } finally { await closeAll(server, clients); }
});

test('missing authored episode is rejected safely', async () => {
  const { server, url } = await makeServer({}); server.config.allowedOrigins = []; const clients = [];
  try {
    const a = clients.push(await client(url)) && clients.at(-1); a.send({ type: 'create', name: 'اختبار', episodeId: 'does-not-exist' });
    assert.equal((await a.next((m) => m.type === 'error')).code, 'EPISODE_UNAVAILABLE');
  } finally { await closeAll(server, clients); }
});

function httpGet(url, resolve, reject) {
  http.get(url + '/health', (res) => { let data = ''; res.on('data', (chunk) => { data += chunk; }); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) })); }).on('error', reject);
}

test('a full100-place snapshot stays connected beyond the4KB input limit', async () => {
  const places = Array.from({ length: 100 }, (_, i) => ({
    id: `exp01-p${String(i + 1).padStart(3, '0')}`,
    puzzle: { choices: ['صحيح', 'بديل', 'آخر'], answer: 0, reason: 'دليل مقروء يدعم الاختيار الأول.' },
  }));
  const server = createServer({
    config: { allowMissingOrigin: true, rateLimitPerMinute: 10000, heartbeatMs: 60000 },
    episodeLoader: async () => ({ places }),
  });
  const address = await server.listen(0, '127.0.0.1'); const clients = [];
  try {
    const a = await client(`ws://127.0.0.1:${address.port}/ws`); clients.push(a);
    const welcome = await createRoom(a); let revision = welcome.state.revision;
    for (const place of places) {
      for (const type of ['inspect', 'hint', 'answer']) {
        const actionId = `${place.id}-${type}`;
        a.send({ type, placeId: place.id, choice: 0, revision, actionId });
        const ack = await a.next(m => m.type === type && m.actionId === actionId);
        assert.notEqual(ack.correct, false);
        revision = a.messages.filter(m => m.type === 'state').at(-1).state.revision;
      }
    }
    const state = a.messages.filter(m => m.type === 'state').at(-1).state;
    assert.equal(state.solved.length, 100); assert.equal(state.visited.length, 100);
    assert.equal(Object.keys(state.hints).length, 100);
    assert.ok(Buffer.byteLength(JSON.stringify({ type: 'state', state })) > 4096);
    assert.equal(a.ws.readyState, WebSocket.OPEN);
  } finally { await closeAll(server, clients); }
});

test('async episode loading cannot race room limits or create two seats on one socket', async () => {
  let release; const gate = new Promise(resolve => { release = resolve; });
  const server = createServer({
    config: { allowMissingOrigin: true, maxRooms: 1, heartbeatMs: 60000 },
    episodeLoader: async () => { await gate; return FIXTURE; },
  });
  const address = await server.listen(0, '127.0.0.1'); const clients = [];
  try {
    const a = await client(`ws://127.0.0.1:${address.port}/ws`); clients.push(a);
    const b = await client(`ws://127.0.0.1:${address.port}/ws`); clients.push(b);
    a.send({ type: 'create', name: 'ألف', episodeId: 'exp01' });
    a.send({ type: 'create', name: 'باء', episodeId: 'exp01' });
    b.send({ type: 'create', name: 'جيم', episodeId: 'exp01' });
    await a.next(m => m.type === 'error' && m.code === 'BUSY');
    release();
    await a.next(m => m.type === 'welcome');
    await b.next(m => m.type === 'error' && m.code === 'ROOM_LIMIT');
    assert.equal(server.rooms.size, 1);
    assert.equal([...server.rooms.values()][0].seats.size, 1);
  } finally { release(); await closeAll(server, clients); }
});
