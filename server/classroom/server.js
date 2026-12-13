const http = require('node:http');
const { randomBytes } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { fileURLToPath, pathToFileURL } = require('node:url');
const { WebSocketServer, WebSocket } = require('ws');

const BUILD = 'ltt-classroom-v1';
const DEFAULTS = Object.freeze({
  host: '127.0.0.1',
  port: 4180,
  maxMessageBytes: 4096,
  maxRooms: 100,
  maxSockets: 1000,
  capacity: 6,
  seatGraceMs: 60_000,
  idleRoomMs: 15 * 60_000,
  maxRoomAgeMs: 2 * 60 * 60_000,
  heartbeatMs: 30_000,
  rateLimitPerMinute: 120,
  maxBufferedBytes: 256 * 1024,
  actionCacheSize: 128,
});

const ALIAS_RE = /^[\p{L}\p{N}][\p{L}\p{N} ._\-]{0,17}$/u;
const ID_RE = /^[A-Za-z0-9_.:-]{1,96}$/;
const EPISODE_RE = /^[A-Za-z0-9_-]{1,64}$/;
const CODE_RE = /^[A-Z2-9]{6}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{43,128}$/;
const ACTION_RE = /^[A-Za-z0-9_.:-]{1,96}$/;
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function numberEnv(name, fallback, min, max) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function configFromEnv() {
  const allowedOrigins = String(process.env.ALLOWED_ORIGINS || '')
    .split(',').map((origin) => origin.trim()).filter(Boolean);
  return {
    ...DEFAULTS,
    host: process.env.HOST || DEFAULTS.host,
    port: numberEnv('PORT', DEFAULTS.port, 1, 65535),
    maxMessageBytes: numberEnv('MAX_MESSAGE_BYTES', DEFAULTS.maxMessageBytes, 256, 65536),
    rateLimitPerMinute: numberEnv('RATE_LIMIT_PER_MINUTE', DEFAULTS.rateLimitPerMinute, 1, 10000),
    allowedOrigins,
    allowMissingOrigin: process.env.ALLOW_MISSING_ORIGIN === '1',
  };
}

function normalizeAlias(value) {
  if (typeof value !== 'string') return null;
  const alias = value.normalize('NFKC').trim().replace(/[\u0000-\u001F\u007F]/g, '');
  return alias && [...alias].length <= 18 && ALIAS_RE.test(alias) ? alias : null;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function jsonSize(value) {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

function safeEpisodeId(value) {
  return typeof value === 'string' && EPISODE_RE.test(value) ? value : null;
}

function safePlaceId(value) {
  return typeof value === 'string' && ID_RE.test(value) ? value : null;
}

function actionId(value) {
  return value === undefined ? undefined : (typeof value === 'string' && ACTION_RE.test(value) ? value : null);
}

function makeCode() {
  const bytes = randomBytes(6);
  let code = '';
  for (const byte of bytes) code += ROOM_CODE_ALPHABET[byte % ROOM_CODE_ALPHABET.length];
  return code;
}

function makeToken() {
  return randomBytes(32).toString('base64url');
}

function episodeFileUrl(episodeId) {
  // Resolve from this file with URL semantics; the source folder is intentionally outside this server folder.
  return new URL(`../../src/expansion/episodes/${episodeId}.json`, pathToFileURL(__filename));
}

async function loadAuthoredEpisode(episodeId) {
  const id = safeEpisodeId(episodeId);
  if (!id) return null;
  try {
    const filename = fileURLToPath(episodeFileUrl(id));
    const raw = await readFile(filename, 'utf8');
    return parseEpisode(raw, id);
  } catch {
    return null;
  }
}

function parseEpisode(raw, episodeId) {
  const source = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!isPlainObject(source)) throw new Error('episode must be an object');
  let candidates = source.places ?? source.nodes ?? source.locations ?? source.scenes;
  if (Array.isArray(candidates)) {
    candidates = Object.fromEntries(candidates.map((place) => [place && place.id, place]));
  }
  if (!isPlainObject(candidates)) throw new Error('episode has no places');
  const places = new Map();
  for (const [key, value] of Object.entries(candidates)) {
    if (!isPlainObject(value)) continue;
    const id = safePlaceId(value.id || key);
    const puzzle = isPlainObject(value.puzzle) ? value.puzzle : value;
    const choices = Array.isArray(puzzle.choices) ? puzzle.choices : (Array.isArray(puzzle.options) ? puzzle.options : null);
    const rawIndex = puzzle.correctIndex ?? puzzle.answerIndex ?? puzzle.correctChoiceIndex;
    const correctIndex = Number.isInteger(rawIndex) ? rawIndex : (Number.isInteger(puzzle.answer) ? puzzle.answer : null);
    if (!id || !choices || choices.length === 0 || !Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= choices.length) continue;
    const reason = typeof puzzle.reason === 'string' && puzzle.reason.length <= 2000 ? puzzle.reason : undefined;
    places.set(id, { id, choiceCount: choices.length, correctIndex, reason });
  }
  if (!places.size) throw new Error(`episode ${episodeId} has no valid answerable places`);
  return { episodeId, places };
}

function stateFor(room) {
  return {
    code: room.code,
    episodeId: room.episodeId,
    revision: room.revision,
    players: [...room.seats.values()].map((seat) => ({ id: seat.id, name: seat.name, connected: seat.connected })),
    visited: [...room.visited],
    solved: [...room.solved],
    hints: Object.fromEntries(room.hints),
    contributions: Object.fromEntries(room.contributions),
  };
}

function createServer(options = {}) {
  const config = { ...configFromEnv(), ...(options.config || {}) };
  config.allowedOrigins = [...(options.config?.allowedOrigins || config.allowedOrigins || [])];
  const episodeLoader = options.episodeLoader || loadAuthoredEpisode;
  const rooms = new Map();
  const sockets = new Set();
  let closed = false;
  let cleanupTimer;
  let heartbeatTimer;

  function errorMessage(code, message, action) {
    const result = { type: 'error', code, message };
    if (action !== undefined) result.actionId = action;
    return result;
  }

  function send(ws, message) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    // Incoming actions stay at 4 KB; a bounded 100-place snapshot is naturally larger.
    if (jsonSize(message) > 64 * 1024) {
      try { ws.close(1009, 'message too large'); } catch {}
      return false;
    }
    if (ws.bufferedAmount > config.maxBufferedBytes) {
      try { ws.close(1009, 'backpressure'); } catch {}
      return false;
    }
    try { ws.send(JSON.stringify(message)); return true; } catch { return false; }
  }

  function broadcast(room, message) {
    for (const seat of room.seats.values()) if (seat.connected && seat.socket) send(seat.socket, message);
  }

  function broadcastState(room) {
    broadcast(room, { type: 'state', state: stateFor(room) });
  }

  function mutate(room) {
    room.revision += 1;
    room.lastActivity = Date.now();
    broadcastState(room);
  }

  function advanceMembership(room) {
    room.revision += 1;
    room.lastActivity = Date.now();
  }

  function cacheGet(seat, id) {
    return id === undefined ? undefined : seat.actions.get(id);
  }

  function cacheSet(seat, id, response) {
    if (id === undefined) return;
    seat.actions.delete(id);
    seat.actions.set(id, response);
    while (seat.actions.size > config.actionCacheSize) seat.actions.delete(seat.actions.keys().next().value);
  }

  function disconnectSeat(seat, keepGrace = true) {
    if (!seat.connected) return false;
    seat.connected = false;
    seat.socket = null;
    seat.disconnectedAt = Date.now();
    if (!keepGrace) seat.expireAt = Date.now();
    return true;
  }

  function dropSeat(room, seat) {
    if (!room.seats.has(seat.id)) return false;
    if (seat.socket) {
      const old = seat.socket;
      old._seat = null; old._room = null;
      try { old.close(1000, 'left'); } catch {}
    }
    room.seats.delete(seat.id);
    room.hints.delete(seat.id);
    room.contributions.delete(seat.id);
    return true;
  }

  function closeRoom(room) {
    if (!rooms.delete(room.code)) return;
    for (const seat of room.seats.values()) {
      if (seat.socket) {
        seat.socket._seat = null; seat.socket._room = null;
        try { seat.socket.close(1001, 'room expired'); } catch {}
      }
    }
    room.seats.clear();
  }

  function validOrigin(origin) {
    if (!origin) return config.allowMissingOrigin === true;
    return config.allowedOrigins.includes(origin);
  }

  function membership(ws) {
    const room = ws._room;
    const seat = ws._seat;
    return room && seat && seat.connected && seat.socket === ws && room.seats.get(seat.id) === seat ? { room, seat } : null;
  }

  async function loadForCreate(episodeId) {
    if (!safeEpisodeId(episodeId)) return null;
    try {
      const loaded = await episodeLoader(episodeId);
      if (!loaded) return null;
      if (loaded.places instanceof Map) return loaded;
      return parseEpisode(loaded, episodeId);
    } catch { return null; }
  }

  async function handleUnauth(ws, message) {
    if (!isPlainObject(message) || typeof message.type !== 'string') return send(ws, errorMessage('MALFORMED', 'رسالة JSON غير صالحة.'));
    if (message.type === 'create') {
      const name = normalizeAlias(message.name);
      const episodeId = safeEpisodeId(message.episodeId);
      if (!name) return send(ws, errorMessage('INVALID_NAME', 'الاسم المستعار غير صالح.'));
      if (!episodeId) return send(ws, errorMessage('INVALID_EPISODE', 'معرّف الحلقة غير صالح.'));
      if (rooms.size >= config.maxRooms) return send(ws, errorMessage('ROOM_LIMIT', 'لا يمكن إنشاء غرف إضافية الآن.'));
      const episode = await loadForCreate(episodeId);
      if (!episode) return send(ws, errorMessage('EPISODE_UNAVAILABLE', 'الحلقة غير متاحة على الخادم.'));
      if (ws.readyState !== WebSocket.OPEN || !sockets.has(ws)) return;
      if (rooms.size >= config.maxRooms) return send(ws, errorMessage('ROOM_LIMIT', 'لا يمكن إنشاء غرف إضافية الآن.'));
      let code;
      do { code = makeCode(); } while (rooms.has(code));
      const now = Date.now();
      const room = { code, episodeId, episode, createdAt: now, lastActivity: now, revision: 0, seats: new Map(), visited: new Set(), solved: new Set(), hints: new Map(), contributions: new Map() };
      rooms.set(code, room);
      attachSeat(ws, room, name);
      return;
    }
    if (message.type === 'join') {
      const name = normalizeAlias(message.name);
      const code = typeof message.code === 'string' ? message.code.toUpperCase() : '';
      if (!name) return send(ws, errorMessage('INVALID_NAME', 'الاسم المستعار غير صالح.'));
      if (!CODE_RE.test(code) || !rooms.has(code)) return send(ws, errorMessage('ROOM_NOT_FOUND', 'الغرفة غير موجودة.'));
      const room = rooms.get(code);
      if (room.seats.size >= config.capacity) return send(ws, errorMessage('ROOM_FULL', 'الغرفة ممتلئة.'));
      attachSeat(ws, room, name);
      return;
    }
    if (message.type === 'resume') {
      const code = typeof message.code === 'string' ? message.code.toUpperCase() : '';
      const token = typeof message.token === 'string' ? message.token : '';
      if (!CODE_RE.test(code) || !TOKEN_RE.test(token)) return send(ws, errorMessage('INVALID_CREDENTIALS', 'بيانات الاستئناف غير صالحة.'));
      const room = rooms.get(code);
      const seat = room && [...room.seats.values()].find((candidate) => candidate.token === token);
      if (!room || !seat || (seat.expireAt && seat.expireAt < Date.now()) || (!seat.connected && seat.disconnectedAt !== null && Date.now() - seat.disconnectedAt >= config.seatGraceMs)) return send(ws, errorMessage('INVALID_CREDENTIALS', 'بيانات الاستئناف غير صالحة.'));
      if (seat.socket && seat.socket !== ws) {
        const old = seat.socket;
        old._seat = null; old._room = null;
        try { old.close(4001, 'replaced by resume'); } catch {}
      }
      attachExistingSeat(ws, room, seat);
      return;
    }
    send(ws, errorMessage('NOT_AUTHENTICATED', 'أنشئ غرفة أو انضم إليها أو استأنف مقعداً أولاً.'));
  }

  function attachSeat(ws, room, name) {
    const id = randomBytes(9).toString('base64url');
    const seat = { id, name, token: makeToken(), connected: true, socket: ws, disconnectedAt: null, expireAt: null, actions: new Map() };
    room.seats.set(id, seat);
    ws._room = room; ws._seat = seat;
    advanceMembership(room);
    send(ws, { type: 'welcome', build: BUILD, token: seat.token, selfId: seat.id, state: stateFor(room) });
    broadcastState(room);
  }

  function attachExistingSeat(ws, room, seat) {
    seat.connected = true; seat.socket = ws; seat.disconnectedAt = null; seat.expireAt = null;
    ws._room = room; ws._seat = seat;
    advanceMembership(room);
    send(ws, { type: 'welcome', build: BUILD, token: seat.token, selfId: seat.id, state: stateFor(room) });
    broadcastState(room);
  }

  function requireRevision(room, value, action) {
    if (!Number.isInteger(value) || value !== room.revision) {
      send(action.ws, errorMessage('STALE_REVISION', 'الحالة قديمة؛ استخدم revision الحالي.', action.id));
      send(action.ws, { type: 'state', state: stateFor(room) });
      return false;
    }
    return true;
  }

  function handleAuthenticated(ws, message) {
    const member = membership(ws);
    if (!member) return send(ws, errorMessage('NOT_AUTHENTICATED', 'هذا الاتصال لم يعد يملك مقعداً صالحاً.'));
    const { room, seat } = member;
    if (!isPlainObject(message) || typeof message.type !== 'string') return send(ws, errorMessage('MALFORMED', 'رسالة JSON غير صالحة.'));
    if (message.type === 'leave') {
      dropSeat(room, seat);
      ws._seat = null; ws._room = null;
      try { ws.close(1000, 'left'); } catch {}
      room.revision += 1; room.lastActivity = Date.now(); broadcastState(room);
      return;
    }
    if (!['inspect', 'answer', 'hint'].includes(message.type)) return send(ws, errorMessage('UNKNOWN_ACTION', 'العملية غير معروفة.'));
    const id = actionId(message.actionId);
    if (id === null) return send(ws, errorMessage('INVALID_ACTION_ID', 'actionId غير صالح.', message.actionId));
    const cached = cacheGet(seat, id);
    if (cached) return send(ws, cached);
    const placeId = safePlaceId(message.placeId);
    if (!placeId || !room.episode.places.has(placeId)) return send(ws, errorMessage('UNKNOWN_PLACE', 'المكان غير موجود في هذه الحلقة.', id));
    const place = room.episode.places.get(placeId);
    const action = { ws, id };
    if (!requireRevision(room, message.revision, action)) return;

    if (message.type === 'inspect') {
      const changed = !room.visited.has(placeId);
      if (changed) { room.visited.add(placeId); mutate(room); }
      const response = { type: 'inspect', placeId, visited: true, revision: room.revision };
      if (id !== undefined) response.actionId = id;
      cacheSet(seat, id, response); send(ws, response);
      return;
    }

    if (message.type === 'hint') {
      const current = room.hints.get(placeId) || 0;
      if (current >= 2) {
        const response = { type: 'hint', placeId, hints: current, revision: room.revision };
        if (id !== undefined) response.actionId = id;
        cacheSet(seat, id, response); send(ws, response); return;
      }
      const next = current + 1; room.hints.set(placeId, next); mutate(room);
      const response = { type: 'hint', placeId, hints: next, revision: room.revision };
      if (id !== undefined) response.actionId = id;
      cacheSet(seat, id, response); send(ws, response); return;
    }

    if (!Number.isInteger(message.choice) || message.choice < 0 || message.choice >= place.choiceCount) {
      return send(ws, errorMessage('INVALID_CHOICE', 'الاختيار خارج نطاق هذا المكان.', id));
    }
    const correct = message.choice === place.correctIndex;
    const response = { type: 'answer', placeId, correct };
    if (correct || (room.hints.get(placeId) || 0) >= 2) if (place.reason) response.reason = place.reason;
    if (id !== undefined) response.actionId = id;
    if (correct) {
      if (!room.solved.has(placeId)) {
        room.solved.add(placeId);
        room.contributions.set(seat.id, (room.contributions.get(seat.id) || 0) + 1);
        mutate(room);
      }
    }
    cacheSet(seat, id, response); send(ws, response);
  }

  async function onMessage(ws, data, isBinary) {
    if (isBinary) return send(ws, errorMessage('MALFORMED', 'الرسالة يجب أن تكون نص JSON.'));
    const bytes = Buffer.byteLength(data, 'utf8');
    if (bytes > config.maxMessageBytes) return send(ws, errorMessage('MESSAGE_TOO_LARGE', 'الرسالة أكبر من الحد المسموح.'));
    const now = Date.now();
    if (now - ws._rateWindowStart >= 60_000) { ws._rateWindowStart = now; ws._rateCount = 0; }
    ws._rateCount += 1;
    if (ws._rateCount > config.rateLimitPerMinute) {
      send(ws, errorMessage('RATE_LIMIT', 'تم تجاوز معدل الرسائل.'));
      setTimeout(() => { try { ws.close(1008, 'rate limit'); } catch {} }, 10).unref?.();
      return;
    }
    let message;
    try { message = JSON.parse(data.toString()); } catch { return send(ws, errorMessage('MALFORMED', 'رسالة JSON غير صالحة.')); }
    if (jsonSize(message) > config.maxMessageBytes) return send(ws, errorMessage('MESSAGE_TOO_LARGE', 'الرسالة أكبر من الحد المسموح.'));
    if (ws._seat) return handleAuthenticated(ws, message);
    if (ws._authPending) return send(ws, errorMessage('BUSY', 'انتظر اكتمال الاتصال بالغرفة.'));
    ws._authPending = true;
    try { await handleUnauth(ws, message); } finally { ws._authPending = false; }
  }

  const httpServer = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      const body = JSON.stringify({ ok: true, build: BUILD });
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(body) });
      res.end(body); return;
    }
    res.writeHead(404, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ error: 'not_found' }));
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: config.maxMessageBytes, perMessageDeflate: false });

  httpServer.on('upgrade', (req, socket, head) => {
    let pathname;
    try { pathname = new URL(req.url, 'http://localhost').pathname; } catch { socket.destroy(); return; }
    const origin = req.headers.origin;
    if (pathname !== '/ws' || !validOrigin(origin)) { socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); socket.destroy(); return; }
    if (sockets.size >= config.maxSockets) { socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n'); socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  wss.on('connection', (ws) => {
    sockets.add(ws); ws._room = null; ws._seat = null; ws._rateWindowStart = Date.now(); ws._rateCount = 0; ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('message', (data, isBinary) => { onMessage(ws, data, isBinary).catch(() => send(ws, errorMessage('INTERNAL', 'حدث خطأ داخلي.'))); });
    ws.on('close', () => {
      sockets.delete(ws);
      const room = ws._room; const seat = ws._seat;
      if (room && seat && seat.socket === ws && seat.connected) {
        disconnectSeat(seat, true); room.revision += 1; room.lastActivity = Date.now(); broadcastState(room);
      }
      ws._room = null; ws._seat = null;
    });
    ws.on('error', () => {});
  });

  cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      if (now - room.createdAt >= config.maxRoomAgeMs || now - room.lastActivity >= config.idleRoomMs) { closeRoom(room); continue; }
      let changed = false;
      for (const seat of [...room.seats.values()]) if (!seat.connected && seat.expireAt === null) seat.expireAt = (seat.disconnectedAt || now) + config.seatGraceMs;
      for (const seat of [...room.seats.values()]) if (!seat.connected && seat.expireAt <= now) { room.seats.delete(seat.id); room.hints.delete(seat.id); room.contributions.delete(seat.id); changed = true; }
      if (changed) { room.revision += 1; room.lastActivity = now; broadcastState(room); }
    }
  }, 1000);
  heartbeatTimer = setInterval(() => {
    for (const ws of sockets) {
      if (ws.isAlive === false) { try { ws.terminate(); } catch {} } else { ws.isAlive = false; try { ws.ping(); } catch {} }
    }
  }, config.heartbeatMs);
  cleanupTimer.unref?.(); heartbeatTimer.unref?.();

  async function listen(port = config.port, host = config.host) {
    if (closed) throw new Error('server closed');
    await new Promise((resolve, reject) => { const onError = (error) => { httpServer.off('listening', onListen); reject(error); }; const onListen = () => { httpServer.off('error', onError); resolve(); }; httpServer.once('error', onError); httpServer.once('listening', onListen); httpServer.listen(port, host); });
    return httpServer.address();
  }

  async function close() {
    if (closed) return;
    closed = true; clearInterval(cleanupTimer); clearInterval(heartbeatTimer);
    for (const ws of sockets) { try { ws.close(1001, 'server closing'); } catch {} }
    for (const room of rooms.values()) closeRoom(room);
    await new Promise((resolve) => { try { httpServer.close(() => resolve()); } catch { resolve(); } });
    await new Promise((resolve) => { try { wss.close(() => resolve()); } catch { resolve(); } });
  }

  return { httpServer, wss, rooms, sockets, config, listen, close, loadAuthoredEpisode };
}

async function start() {
  const server = createServer();
  const address = await server.listen();
  const location = typeof address === 'string' ? address : `${address.address}:${address.port}`;
  console.log(`${BUILD} listening on ${location}; /health and /ws`);
  return server;
}

if (require.main === module) start().catch((error) => { console.error(error.message); process.exitCode = 1; });

module.exports = { BUILD, DEFAULTS, createServer, loadAuthoredEpisode, normalizeAlias, parseEpisode };
