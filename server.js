const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const DEFAULT_ROUNDS = 3;
const MAX_ROUNDS = 50;
const ICONS = 8;
const WORDS = ['cat', 'house', 'tree', 'pizza', 'rocket', 'fish', 'guitar', 'snowman', 'bicycle', 'castle', 'banana', 'robot', 'umbrella', 'dragon', 'sandwich', 'airplane', 'flower', 'ghost', 'moon', 'boat', 'spider', 'volcano', 'penguin', 'bridge'];
const COLOR_RE = /^#[0-9a-f]{6}$/i;
const PUBLIC = path.join(__dirname, 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
};
const rooms = new Map();

let webpush = null;
let vapid = null;
try {
  webpush = require('web-push');
  const keyFile = path.join(__dirname, 'vapid.json');
  try {
    vapid = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
  } catch {
    vapid = webpush.generateVAPIDKeys();
    fs.writeFileSync(keyFile, JSON.stringify(vapid));
  }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:doodle@example.com', vapid.publicKey, vapid.privateKey);
} catch {
  webpush = null;
  console.warn('web-push not installed: push notifications are off. Run "npm install" to enable them.');
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => {
      data += chunk;
      if (data.length > 200000) {
        req.destroy();
        reject(new HttpError(413, 'Request too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        reject(new HttpError(400, 'Bad JSON'));
      }
    });
    req.on('error', reject);
  });
}

function clamp01(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
}

function cleanName(name) {
  const n = String(name || '').trim().slice(0, 16);
  if (!n) throw new HttpError(400, 'Name required');
  return n;
}

function makeCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code;
  do {
    code = Array.from({ length: 4 }, () => letters[Math.floor(Math.random() * letters.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function getRoom(code) {
  const room = rooms.get(String(code || '').toUpperCase());
  if (!room) throw new HttpError(404, 'Room not found');
  return room;
}

function getPlayer(room, playerId) {
  const player = room.players.find(p => p.id === playerId);
  if (!player) throw new HttpError(403, 'Not in room');
  return player;
}

function pickIcon(room, wanted) {
  const taken = new Set(room.players.map(p => p.icon));
  let icon = Number.isInteger(wanted) && wanted >= 0 && wanted < ICONS ? wanted : 0;
  for (let i = 0; i < ICONS && taken.has(icon); i++) icon = (icon + 1) % ICONS;
  return icon;
}

function cleanAvatar(avatar) {
  if (!avatar || !Array.isArray(avatar.strokes)) return null;
  const strokes = avatar.strokes.slice(0, 40).map(s => {
    const points = (Array.isArray(s.p) ? s.p.slice(0, 30) : [])
      .filter(pt => Array.isArray(pt))
      .map(pt => [clamp01(pt[0]), clamp01(pt[1])]);
    return {
      c: COLOR_RE.test(s.c) ? s.c : '#151516',
      w: Math.min(0.06, Math.max(0.003, Number(s.w) || 0.012)),
      p: points,
    };
  }).filter(s => s.p.length);
  return strokes.length ? { strokes } : null;
}

function addPlayer(room, name, wantedIcon, avatar) {
  const player = { id: crypto.randomUUID(), name, icon: pickIcon(room, wantedIcon), avatar: cleanAvatar(avatar), score: 0, guessed: room.phase === 'drawing', subs: [] };
  room.players.push(player);
  return player;
}

function parseRounds(value) {
  if (value === null || value === 0 || value === 'infinite') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > MAX_ROUNDS) throw new HttpError(400, 'Bad round count');
  return n;
}

function validSubscription(sub) {
  return sub && typeof sub.endpoint === 'string' && sub.endpoint.startsWith('https://') && sub.endpoint.length < 1000
    && sub.keys && typeof sub.keys.p256dh === 'string' && typeof sub.keys.auth === 'string';
}

function notifyDrawer(room, drawer) {
  if (!webpush || !drawer) return;
  const payload = JSON.stringify({
    title: 'Doodle Friends',
    body: `Your turn to draw in room ${room.code}!`,
    url: `/?room=${room.code}`,
    tag: `${room.code}-turn`,
  });
  for (const sub of [...drawer.subs]) {
    webpush.sendNotification(sub, payload, { TTL: 60 * 60 * 4 }).catch(err => {
      if (err.statusCode === 404 || err.statusCode === 410) {
        drawer.subs = drawer.subs.filter(s => s.endpoint !== sub.endpoint);
      }
    });
  }
}

function notifyGuessers(room, drawer) {
  if (!webpush) return;
  const payload = JSON.stringify({
    title: 'Doodle Friends',
    body: `${drawer.name} finished drawing. Time to guess!`,
    url: `/?room=${room.code}`,
    tag: `${room.code}-guess`,
  });
  for (const player of room.players) {
    if (player === drawer || player.guessed) continue;
    for (const sub of [...player.subs]) {
      webpush.sendNotification(sub, payload, { TTL: 60 * 60 * 12 }).catch(err => {
        if (err.statusCode === 404 || err.statusCode === 410) {
          player.subs = player.subs.filter(s => s.endpoint !== sub.endpoint);
        } else {
          console.warn('Push failed:', err.statusCode || err.message);
        }
      });
    }
  }
}

function addLog(room, entry) {
  room.log.push(entry);
  if (room.log.length > 100) room.log.shift();
}

function pickWords(n, exclude = []) {
  const pool = WORDS.filter(w => !exclude.includes(w));
  const out = [];
  while (out.length < n && pool.length) out.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  return out;
}

function startTurn(room) {
  room.word = null;
  room.wordOptions = pickWords(3);
  room.strokes = [];
  room.revealed = null;
  room.done = false;
  room.players.forEach(p => { p.guessed = false; });
  room.phase = 'drawing';
  notifyDrawer(room, room.players[room.drawerIndex]);
}

function endTurn(room) {
  room.revealed = room.word;
  room.word = null;
  room.phase = 'reveal';
}

function nextTurn(room) {
  if (room.skipIncrement) {
    room.skipIncrement = false;
  } else {
    room.drawerIndex++;
  }
  if (room.drawerIndex >= room.players.length) {
    room.drawerIndex = 0;
    room.round++;
  }
  if (room.rounds !== null && room.round > room.rounds) {
    finishGame(room);
    return;
  }
  startTurn(room);
}

function finishGame(room) {
  room.phase = 'finished';
  room.word = null;
  room.done = false;
}

function applyAction(room, playerId, a) {
  const me = getPlayer(room, playerId);
  const drawer = room.players[room.drawerIndex];
  const drawing = room.phase === 'drawing';
  const isDrawer = drawing && drawer && drawer.id === playerId;
  const isHost = room.hostId === playerId;

  switch (a.type) {
    case 'start': {
      if (!isHost) throw new HttpError(403, 'Only host can start');
      if (room.phase !== 'lobby' && room.phase !== 'finished') throw new HttpError(400, 'Game already running');
      if (room.players.length < 2) throw new HttpError(400, 'Need 2 players');
      if (room.phase === 'finished') room.players.forEach(p => { p.score = 0; });
      room.drawerIndex = 0;
      room.round = 1;
      room.log = [];
      startTurn(room);
      addLog(room, { type: 'system', text: 'Game started!' });
      break;
    }
    case 'setRounds': {
      if (!isHost) throw new HttpError(403, 'Only host can change rounds');
      if (room.phase !== 'lobby' && room.phase !== 'finished') throw new HttpError(400, 'Game already running');
      room.rounds = parseRounds(a.rounds);
      break;
    }
    case 'endGame': {
      if (!isHost) throw new HttpError(403, 'Only host can end the game');
      if (room.phase !== 'drawing' && room.phase !== 'reveal') throw new HttpError(400, 'No game running');
      addLog(room, { type: 'system', text: 'The host ended the game.' });
      finishGame(room);
      break;
    }
    case 'done': {
      if (!isDrawer) throw new HttpError(403, 'Not drawing');
      if (room.done) break;
      if (!room.word) throw new HttpError(400, 'Pick a word first');
      if (!room.strokes.length) throw new HttpError(400, 'Draw something first');
      room.done = true;
      addLog(room, { type: 'system', text: `${me.name} finished drawing. Time to guess!` });
      notifyGuessers(room, drawer);
      break;
    }
    case 'chooseWord': {
      if (!isDrawer) throw new HttpError(403, 'Not drawing');
      if (room.word) throw new HttpError(400, 'Word already chosen');
      if (!room.wordOptions || !room.wordOptions.includes(a.word)) throw new HttpError(400, 'Unknown word');
      room.word = a.word;
      room.wordOptions = null;
      break;
    }
    case 'shuffleWords': {
      if (!isDrawer) throw new HttpError(403, 'Not drawing');
      if (room.word) throw new HttpError(400, 'Word already chosen');
      room.wordOptions = pickWords(3, room.wordOptions || []);
      break;
    }
    case 'stroke': {
      if (!isDrawer) throw new HttpError(403, 'Not drawing');
      if (room.done) throw new HttpError(400, 'Drawing is finished');
      if (!room.word) throw new HttpError(400, 'Pick a word first');
      const points = (Array.isArray(a.p) ? a.p.slice(0, 1000) : [])
        .filter(pt => Array.isArray(pt))
        .map(pt => [clamp01(pt[0]), clamp01(pt[1])]);
      if (points.length) {
        const w = Math.min(0.06, Math.max(0.003, Number(a.w) || 0.012));
        room.strokes.push({ c: COLOR_RE.test(a.c) ? a.c : '#111111', w, p: points });
      }
      break;
    }
    case 'clear': {
      if (!isDrawer) throw new HttpError(403, 'Not drawing');
      if (room.done) throw new HttpError(400, 'Drawing is finished');
      if (!room.word) throw new HttpError(400, 'Pick a word first');
      room.strokes = [];
      break;
    }
    case 'guess': {
      if (!drawing) throw new HttpError(400, 'No active turn');
      const text = String(a.text || '').trim().slice(0, 40);
      if (!text) break;
      if (isDrawer || me.guessed) throw new HttpError(400, 'Cannot guess now');
      if (!room.done) throw new HttpError(400, `Wait until ${drawer.name} finishes drawing`);
      if (text.toLowerCase() === room.word) {
        me.guessed = true;
        me.score += 10;
        drawer.score += 5;
        addLog(room, { type: 'system', text: `${me.name} guessed the word!` });
        if (room.players.every(p => p === drawer || p.guessed)) {
          addLog(room, { type: 'system', text: `Word was: ${room.word}` });
          endTurn(room);
        }
      } else {
        addLog(room, { type: 'chat', name: me.name, text });
      }
      break;
    }
    case 'leave': {
      const idx = room.players.indexOf(me);
      room.players.splice(idx, 1);
      addLog(room, { type: 'system', text: `${me.name} left` });
      if (room.hostId === playerId) room.hostId = room.players[0] ? room.players[0].id : null;
      if (idx < room.drawerIndex) room.drawerIndex--;
      if (drawing && drawer && drawer.id === playerId) {
        room.skipIncrement = true;
        addLog(room, { type: 'system', text: room.word ? `Word was: ${room.word}` : 'No word was chosen' });
        endTurn(room);
      }
      if (room.drawerIndex >= room.players.length) room.drawerIndex = 0;
      if (!room.players.length) rooms.delete(room.code);
      break;
    }
    case 'endTurn': {
      if (!drawing || (!isDrawer && !isHost)) throw new HttpError(403, 'Cannot end turn');
      addLog(room, { type: 'system', text: room.word ? `Word was: ${room.word}` : 'No word was chosen' });
      endTurn(room);
      break;
    }
    case 'nextTurn': {
      if (!isHost || room.phase !== 'reveal') throw new HttpError(400, 'Cannot advance');
      nextTurn(room);
      break;
    }
    default:
      throw new HttpError(400, 'Unknown action');
  }
}

function publicState(room, playerId) {
  const drawing = room.phase === 'drawing';
  const drawer = room.players[room.drawerIndex];
  const isDrawer = drawing && drawer && drawer.id === playerId;
  return {
    code: room.code,
    phase: room.phase,
    round: room.round,
    rounds: room.rounds,
    done: room.done,
    hostId: room.hostId,
    drawerId: drawing ? drawer.id : null,
    players: room.players.map(p => ({ id: p.id, name: p.name, icon: p.icon, avatar: p.avatar, score: p.score, guessed: p.guessed })),
    word: isDrawer ? room.word : null,
    wordOptions: isDrawer && !room.word ? room.wordOptions : null,
    wordLength: drawing && room.word ? room.word.length : null,
    revealed: room.phase === 'reveal' ? room.revealed : null,
    strokes: room.strokes,
    log: room.log,
  };
}

async function handleApi(req, url) {
  if (req.method === 'GET' && url.pathname === '/api/room') {
    const room = getRoom(url.searchParams.get('code'));
    return { taken: room.players.map(p => p.icon) };
  }

  if (req.method === 'GET' && url.pathname === '/api/push/key') {
    return { key: vapid ? vapid.publicKey : null };
  }

  if (req.method === 'GET' && url.pathname === '/api/state') {
    const room = getRoom(url.searchParams.get('code'));
    const playerId = url.searchParams.get('playerId');
    getPlayer(room, playerId);
    return publicState(room, playerId);
  }

  if (req.method !== 'POST') throw new HttpError(404, 'Not found');
  const body = await readBody(req);

  switch (url.pathname) {
    case '/api/create': {
      const name = cleanName(body.name);
      const room = {
        code: makeCode(),
        hostId: null,
        players: [],
        phase: 'lobby',
        rounds: DEFAULT_ROUNDS,
        done: false,
        round: 0,
        drawerIndex: 0,
        word: null,
        revealed: null,
        strokes: [],
        log: [],
      };
      rooms.set(room.code, room);
      const host = addPlayer(room, name, body.icon, body.avatar);
      room.hostId = host.id;
      return { code: room.code, playerId: host.id };
    }
    case '/api/join': {
      const name = cleanName(body.name);
      const room = getRoom(body.code);
      const player = addPlayer(room, name, body.icon, body.avatar);
      addLog(room, { type: 'system', text: `${name} joined` });
      return { code: room.code, playerId: player.id };
    }
    case '/api/push/subscribe': {
      if (!webpush) throw new HttpError(503, 'Push is not enabled on this server');
      const room = getRoom(body.code);
      const player = getPlayer(room, body.playerId);
      if (!validSubscription(body.subscription)) throw new HttpError(400, 'Bad subscription');
      const sub = { endpoint: body.subscription.endpoint, keys: { p256dh: body.subscription.keys.p256dh, auth: body.subscription.keys.auth } };
      player.subs = [...player.subs.filter(s => s.endpoint !== sub.endpoint), sub].slice(-5);
      return { ok: true };
    }
    case '/api/action': {
      const room = getRoom(body.code);
      applyAction(room, body.playerId, body.action || {});
      try {
        getPlayer(room, body.playerId);
      } catch {
        return { left: true };
      }
      return publicState(room, body.playerId);
    }
    default:
      throw new HttpError(404, 'Not found');
  }
}

function serveStatic(url, res) {
  const requested = url.pathname === '/' ? '/index.html' : url.pathname;
  const file = path.normalize(path.join(PUBLIC, decodeURIComponent(requested)));
  if (!file.startsWith(PUBLIC)) return send(res, 403, { error: 'Forbidden' });
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, { error: 'Not found' });
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) {
      send(res, 200, await handleApi(req, url));
    } else {
      serveStatic(url, res);
    }
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    if (status === 500) console.error(err);
    send(res, status, { error: status === 500 ? 'Server error' : err.message });
  }
});

server.listen(PORT, () => {
  console.log(`Doodle Friends running on port ${PORT}. On your phone use http://<your-PC-IP>:${PORT}`);
});
