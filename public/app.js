const $ = id => document.getElementById(id);
const PAPER = '#e6e3dc';
const COLORS = [
  '#151516', '#4d4d51', '#85858a', '#b9b8b4',
  '#b8463a', '#d9843b', '#e0c24f', '#6a9a55',
  '#3f8d8a', '#4a6fb0', '#7b57a3', '#cc6f93',
  '#7a5636', PAPER,
];
const profile = JSON.parse(localStorage.getItem('doodle-profile') || '{}');
let idol = Number.isInteger(profile.icon) && profile.icon >= 0 && profile.icon < IDOLS.length ? profile.icon : 0;
let idolMode = profile.avatar && Array.isArray(profile.avatar.strokes) && profile.avatar.strokes.length ? 'custom' : 'preset';
let avatarStrokes = idolMode === 'custom' ? profile.avatar : null;
let takenIdols = [];
const canvas = $('board');
const ctx = canvas.getContext('2d');
const inviteCode = (new URLSearchParams(location.search).get('room') || '').toUpperCase().slice(0, 4);
let sessions = JSON.parse(localStorage.getItem('doodle-sessions') || '[]');
if (!Array.isArray(sessions)) sessions = [];
{
  const legacy = JSON.parse(localStorage.getItem('doodle') || 'null');
  if (legacy && legacy.code && legacy.playerId && !sessions.some(s => s.code === legacy.code)) {
    sessions.push(legacy);
    localStorage.removeItem('doodle');
  }
}
let session = null;
{
  const wanted = inviteCode && sessions.find(s => s.code === inviteCode) ? inviteCode : localStorage.getItem('doodle-active');
  session = sessions.find(s => s.code === wanted) || sessions[0] || null;
}
const roomStates = new Map();
let state = null;

function saveSessions() {
  localStorage.setItem('doodle-sessions', JSON.stringify(sessions));
  if (session) localStorage.setItem('doodle-active', session.code);
  else localStorage.removeItem('doodle-active');
}
const SIZES = [
  { w: 0.004, d: 5 },
  { w: 0.012, d: 10 },
  { w: 0.024, d: 17 },
  { w: 0.045, d: 26 },
];
let color = COLORS[0];
let size = SIZES[1].w;
let current = null;
let pending = [];
let W = 0;
let H = 0;

const round3 = v => Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000;

function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id));
  if (id === 'game-screen') resizeCanvas();
}

async function api(path, body) {
  const res = await fetch(path, body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : {});
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.error || 'Request failed');
    err.status = res.status;
    throw err;
  }
  return data;
}

function forgetSession() {
  if (session) {
    sessions = sessions.filter(s => s.code !== session.code);
    roomStates.delete(session.code);
  }
  session = sessions[0] || null;
  state = session ? roomStates.get(session.code) || null : null;
  saveSessions();
  if (session) {
    render();
    refresh();
  } else {
    showScreen('join-screen');
  }
}

function switchRoom(code) {
  const s = sessions.find(x => x.code === code);
  if (!s || (session && s.code === session.code)) return;
  session = s;
  saveSessions();
  state = roomStates.get(code) || null;
  showScreen('game-screen');
  render();
  refresh();
}

async function enter(path, body) {
  try {
    const data = await api(path, body);
    session = { code: data.code, playerId: data.playerId };
    sessions = sessions.filter(s => s.code !== data.code).concat(session);
    saveSessions();
    state = await api(`/api/state?code=${session.code}&playerId=${session.playerId}`);
    roomStates.set(session.code, state);
    showScreen('game-screen');
    render();
    syncAllPush();
  } catch (e) {
    $('join-error').textContent = e.message;
  }
}

async function refresh() {
  if (!session) return;
  try {
    state = await api(`/api/state?code=${session.code}&playerId=${session.playerId}`);
    roomStates.set(session.code, state);
    render();
  } catch (e) {
    if (e.status === 403 || e.status === 404) forgetSession();
  }
}

async function refreshOthers() {
  for (const s of sessions) {
    if (session && s.code === session.code) continue;
    try {
      roomStates.set(s.code, await api(`/api/state?code=${s.code}&playerId=${s.playerId}`));
    } catch (e) {
      if (e.status === 403 || e.status === 404) {
        sessions = sessions.filter(x => x.code !== s.code);
        saveSessions();
      }
    }
  }
  renderRoomSelect();
}

async function act(action) {
  if (!session) return;
  try {
    const data = await api('/api/action', { code: session.code, playerId: session.playerId, action });
    if (data.left) {
      forgetSession();
      return;
    }
    state = data;
    roomStates.set(session.code, state);
    render();
  } catch (e) {
    $('status').textContent = e.message;
  }
}

function roomSummary(s) {
  const st = roomStates.get(s.code);
  if (!st) return s.code;
  const me = st.players.find(p => p.id === s.playerId);
  if (st.phase === 'lobby') return `${s.code} \u00b7 lobby`;
  if (st.phase === 'finished') return `${s.code} \u00b7 done`;
  if (st.phase === 'drawing' && st.drawerId === s.playerId) return `${s.code} \u00b7 \u270f\uFE0F your turn`;
  if (st.phase === 'drawing' && st.done && me && !me.guessed) return `${s.code} \u00b7 \u2753 guess now`;
  if (st.phase === 'drawing') {
    const d = st.players.find(p => p.id === st.drawerId);
    return `${s.code} \u00b7 ${d ? d.name : '?'} drawing`;
  }
  return `${s.code} \u00b7 reveal`;
}

function renderRoomSelect() {
  const sel = $('room-select');
  sel.replaceChildren(...sessions.map(s => {
    const o = document.createElement('option');
    o.value = s.code;
    o.textContent = roomSummary(s);
    return o;
  }));
  if (session) sel.value = session.code;
  $('leave-btn').classList.toggle('hidden', !session);
}

function statusText(me, isDrawer) {
  switch (state.phase) {
    case 'lobby':
      return `Waiting for players (${state.players.length}). Need 2 or more to start.`;
    case 'drawing': {
      if (isDrawer) return state.word
        ? (state.done ? `Waiting for guesses. Word: ${state.word}` : `Draw: ${state.word}`)
        : 'Pick a word below.';
      if (me.guessed) return 'Wait for the next turn.';
      if (!state.done) {
        const drawer = state.players.find(p => p.id === state.drawerId);
        const who = drawer ? drawer.name : 'Someone';
        if (state.wordLength == null) return `${who} is picking a word.`;
        return `${who} is drawing. You get a ping when it is time to guess.`;
      }
      return `Guess: ${Array.from({ length: state.wordLength }, () => '_').join(' ')}`;
    }
    case 'reveal':
      return state.revealed ? `The word was: ${state.revealed}` : 'No word was chosen.';
    case 'finished': {
      const top = [...state.players].sort((a, b) => b.score - a.score)[0];
      return `Game over. Winner: ${top.name} (${top.score})`;
    }
  }
  return '';
}

function render() {
  if (!state) return;
  const me = state.players.find(p => p.id === session.playerId);
  const isDrawer = state.drawerId === session.playerId;
  const isHost = state.hostId === session.playerId;
  const drawing = state.phase === 'drawing';

  $('round-info').textContent = state.phase === 'lobby'
    ? 'Lobby'
    : state.phase === 'finished'
      ? 'Finished'
      : state.rounds === null ? `Round ${state.round}` : `Round ${state.round} of ${state.rounds}`;
  renderRoomSelect();
  $('status').textContent = statusText(me, isDrawer);

  $('status').className = 'card'
    + (drawing && isDrawer && state.word && !state.done ? ' drawer-word' : '')
    + (drawing && !isDrawer && !me.guessed && state.done ? ' word-hint' : '');

  const choosing = drawing && isDrawer && !state.word;
  $('word-choice').classList.toggle('hidden', !choosing);
  if (choosing) {
    $('word-options').replaceChildren(...(state.wordOptions || []).map(w => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = w;
      b.onclick = () => act({ type: 'chooseWord', word: w });
      return b;
    }));
  }

  const lobbyLike = state.phase === 'lobby' || state.phase === 'finished';
  $('rounds-card').classList.toggle('hidden', !lobbyLike);
  $('rounds-label').textContent = isHost ? 'Rounds' : 'Rounds (the host decides)';
  document.querySelectorAll('.round-btn').forEach((b, i) => {
    b.disabled = !isHost;
    b.classList.toggle('active', ROUND_CHOICES[i] === state.rounds);
    b.setAttribute('aria-checked', String(ROUND_CHOICES[i] === state.rounds));
  });
  $('stage').classList.toggle('hidden', state.phase === 'lobby');
  updateNotifyCard();
  syncPushFor(session);

  $('players').replaceChildren(...state.players.map(p => {
    const li = document.createElement('li');
    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    avatar.innerHTML = avatarSvgFor(p);
    const label = document.createElement('span');
    label.textContent = p.name + (p.guessed ? ' \u2713' : '');
    const score = document.createElement('span');
    score.className = 'score';
    score.textContent = p.score;
    li.append(avatar, label, score);
    li.className = (p.id === state.drawerId ? 'drawer ' : '') + (p.guessed ? 'guessed' : '');
    return li;
  }));

  $('tools').classList.toggle('hidden', !(drawing && isDrawer && !state.done && state.word));
  $('done-btn').classList.toggle('hidden', !(drawing && isDrawer && !state.done && state.word));
  $('end-game-btn').classList.toggle('hidden', !(isHost && (drawing || state.phase === 'reveal')));
  $('guess-form').classList.toggle('hidden', !(drawing && !isDrawer && !me.guessed && state.done));
  $('start-btn').classList.toggle('hidden', !(isHost && (state.phase === 'lobby' || state.phase === 'finished')));
  $('start-btn').textContent = state.phase === 'finished' ? 'Play again' : 'Start game';
  $('end-turn-btn').classList.toggle('hidden', !(drawing && (isDrawer || isHost)));
  $('next-turn-btn').classList.toggle('hidden', !(isHost && state.phase === 'reveal'));

  renderLog();
}

function renderLog() {
  const box = $('log');
  box.replaceChildren(...state.log.slice(-4).map(entry => {
    const div = document.createElement('div');
    if (entry.type === 'system') {
      div.className = 'system';
      div.textContent = entry.text;
    } else {
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = entry.name + ': ';
      div.append(name, document.createTextNode(entry.text));
    }
    return div;
  }));
}

function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  const stage = $('stage');
  const sw = stage.clientWidth;
  const sh = stage.clientHeight;
  if (!sw || !sh) return;
  const nextW = Math.floor(Math.min(sw, (sh * 4) / 3));
  if (nextW === W && canvas.width === Math.round(W * dpr)) return;
  W = nextW;
  H = Math.round(W * 0.75);
  canvas.style.width = W + 'px';
  canvas.style.height = H + 'px';
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function drawStroke(s) {
  if (!s.p.length) return;
  ctx.strokeStyle = s.c;
  ctx.lineWidth = Math.max(1.5, W * (s.w || 0.012));
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(s.p[0][0] * W, s.p[0][1] * H);
  s.p.forEach(([x, y]) => ctx.lineTo(x * W, y * H));
  ctx.stroke();
}

function paint() {
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, W, H);
  if (state) state.strokes.forEach(drawStroke);
  pending.forEach(drawStroke);
  if (current) drawStroke(current);
  requestAnimationFrame(paint);
}

function canDraw() {
  return state && state.phase === 'drawing' && !state.done && !!state.word && state.drawerId === session.playerId;
}

function point(e) {
  const r = canvas.getBoundingClientRect();
  return [round3((e.clientX - r.left) / W), round3((e.clientY - r.top) / H)];
}

canvas.addEventListener('pointerdown', e => {
  if (!canDraw()) return;
  canvas.setPointerCapture(e.pointerId);
  current = { c: color, w: size, p: [point(e)] };
});

canvas.addEventListener('pointermove', e => {
  if (current) current.p.push(point(e));
});

function endStroke() {
  if (!current) return;
  const s = current;
  current = null;
  if (!s.p.length) return;
  pending.push(s);
  act({ type: 'stroke', c: s.c, w: s.w, p: s.p }).finally(() => {
    pending = pending.filter(x => x !== s);
  });
}

canvas.addEventListener('pointerup', endStroke);
canvas.addEventListener('pointercancel', endStroke);

COLORS.forEach((c, i) => {
  const b = document.createElement('button');
  b.className = 'swatch' + (i === 0 ? ' active' : '');
  b.style.background = c;
  b.onclick = () => {
    color = c;
    $('sizes').style.setProperty('--pen', c);
    document.querySelectorAll('.swatch').forEach(s => s.classList.toggle('active', s === b));
    b.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  };
  $('palette').appendChild(b);
});

SIZES.forEach(({ w, d }, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'size-btn' + (i === 1 ? ' active' : '');
  b.style.setProperty('--d', d + 'px');
  b.setAttribute('aria-label', `Thickness ${i + 1} of ${SIZES.length}`);
  b.onclick = () => {
    size = w;
    document.querySelectorAll('.size-btn').forEach(s => s.classList.toggle('active', s === b));
  };
  $('sizes').appendChild(b);
});

function avatarSvgFrom(strokes) {
  const paths = strokes.map(s => {
    const pts = s.p.map(([x, y]) => `${(x * 48).toFixed(1)},${(y * 48).toFixed(1)}`).join(' ');
    return `<polyline points="${pts}" fill="none" stroke="${s.c}" stroke-width="${Math.max(1.2, s.w * 48).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"/>`;
  }).join('');
  return `<svg viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="24" cy="24" r="23" fill="#e6e3dc"/>${paths}</svg>`;
}

function avatarSvgFor(p) {
  if (p.avatar && Array.isArray(p.avatar.strokes) && p.avatar.strokes.length) return avatarSvgFrom(p.avatar.strokes);
  return (IDOLS[p.icon] || IDOLS[0]).svg;
}

function saveProfile() {
  localStorage.setItem('doodle-profile', JSON.stringify({
    name: $('name').value.trim(),
    icon: idol,
    avatar: idolMode === 'custom' ? avatarStrokes : null,
  }));
}

function renderIdols() {
  document.querySelectorAll('.idol.preset').forEach((b, i) => {
    const taken = takenIdols.includes(i);
    b.disabled = taken;
    b.classList.toggle('taken', taken);
    b.classList.toggle('active', idolMode === 'preset' && i === idol);
    b.setAttribute('aria-checked', String(idolMode === 'preset' && i === idol));
  });
  const tile = $('draw-idol');
  const preview = tile.querySelector('.idol-preview');
  preview.innerHTML = avatarStrokes && avatarStrokes.strokes.length
    ? avatarSvgFrom(avatarStrokes.strokes)
    : '<svg viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="24" cy="24" r="20" fill="none" stroke="#151516" stroke-width="2.5" stroke-dasharray="4 5"/><path d="M24 14v20M14 24h20" stroke="#151516" stroke-width="2.5" stroke-linecap="round"/></svg>';
  tile.classList.toggle('active', idolMode === 'custom');
  tile.setAttribute('aria-checked', String(idolMode === 'custom'));
  tile.querySelector('.corner-edit').classList.toggle('hidden', !(avatarStrokes && avatarStrokes.strokes.length));
}

function chooseIdol(i) {
  idolMode = 'preset';
  idol = i;
  renderIdols();
}

IDOLS.forEach((d, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'idol preset';
  b.setAttribute('role', 'radio');
  b.setAttribute('aria-label', d.name);
  b.title = d.name;
  b.innerHTML = d.svg;
  b.onclick = () => chooseIdol(i);
  $('idols').appendChild(b);
});

{
  const tile = document.createElement('button');
  tile.type = 'button';
  tile.className = 'idol';
  tile.id = 'draw-idol';
  tile.setAttribute('role', 'radio');
  tile.setAttribute('aria-label', 'Draw your own avatar');
  tile.title = 'Draw your own avatar';
  tile.innerHTML = '<span class="idol-preview"></span><span class="corner-edit hidden" title="Edit avatar">&#9998;</span>';
  tile.onclick = () => {
    if (avatarStrokes && avatarStrokes.strokes.length) {
      idolMode = 'custom';
      renderIdols();
    } else {
      openAvatarModal();
    }
  };
  tile.querySelector('.corner-edit').onclick = e => {
    e.stopPropagation();
    openAvatarModal();
  };
  $('idols').appendChild(tile);
}

// avatar drawing modal
const avCanvas = $('avatar-canvas');
const avCtx = avCanvas.getContext('2d');
let avColor = COLORS[0];
let avWidth = SIZES[1].w;
let avDraft = [];
let avCurrent = null;

function avStrokeStyle(s) {
  avCtx.strokeStyle = s.c;
  avCtx.lineWidth = Math.max(1.5, avCanvas.clientWidth * s.w);
  avCtx.lineCap = 'round';
  avCtx.lineJoin = 'round';
}

function avDrawStroke(s) {
  if (!s.p.length) return;
  avStrokeStyle(s);
  avCtx.beginPath();
  avCtx.moveTo(s.p[0][0] * avCanvas.clientWidth, s.p[0][1] * avCanvas.clientWidth);
  s.p.forEach(([x, y]) => avCtx.lineTo(x * avCanvas.clientWidth, y * avCanvas.clientWidth));
  avCtx.stroke();
}

function avRepaint() {
  avCtx.fillStyle = PAPER;
  avCtx.fillRect(0, 0, avCanvas.clientWidth, avCanvas.clientWidth);
  avDraft.forEach(avDrawStroke);
  if (avCurrent) avDrawStroke(avCurrent);
}

function avResize() {
  const dpr = window.devicePixelRatio || 1;
  const w = avCanvas.clientWidth || 200;
  avCanvas.width = Math.round(w * dpr);
  avCanvas.height = Math.round(w * dpr);
  avCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  avRepaint();
}

function avPoint(e) {
  const r = avCanvas.getBoundingClientRect();
  return [round3((e.clientX - r.left) / r.width), round3((e.clientY - r.top) / r.height)];
}

avCanvas.addEventListener('pointerdown', e => {
  avCanvas.setPointerCapture(e.pointerId);
  avCurrent = { c: avColor, w: avWidth, p: [avPoint(e)] };
});

avCanvas.addEventListener('pointermove', e => {
  if (!avCurrent) return;
  const pt = avPoint(e);
  const prev = avCurrent.p[avCurrent.p.length - 1];
  if (avCurrent.p.length >= 30) {
    avDraft.push(avCurrent);
    avCurrent = null;
    return;
  }
  avCurrent.p.push(pt);
  avStrokeStyle(avCurrent);
  avCtx.beginPath();
  avCtx.moveTo(prev[0] * avCanvas.clientWidth, prev[1] * avCanvas.clientWidth);
  avCtx.lineTo(pt[0] * avCanvas.clientWidth, pt[1] * avCanvas.clientWidth);
  avCtx.stroke();
});

function avEnd() {
  if (avCurrent) {
    avDraft.push(avCurrent);
    avCurrent = null;
  }
}

avCanvas.addEventListener('pointerup', avEnd);
avCanvas.addEventListener('pointercancel', avEnd);

COLORS.forEach((c, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'swatch' + (i === 0 ? ' active' : '');
  b.style.background = c;
  b.setAttribute('aria-label', 'Avatar color');
  b.onclick = () => {
    avColor = c;
    $('avatar-palette').querySelectorAll('.swatch').forEach(s => s.classList.toggle('active', s === b));
  };
  $('avatar-palette').appendChild(b);
});

SIZES.forEach(({ w, d }, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'size-btn' + (i === 1 ? ' active' : '');
  b.style.setProperty('--d', d + 'px');
  b.setAttribute('aria-label', 'Avatar pen thickness');
  b.onclick = () => {
    avWidth = w;
    $('avatar-sizes').querySelectorAll('.size-btn').forEach(s => s.classList.toggle('active', s === b));
  };
  $('avatar-sizes').appendChild(b);
});

function openAvatarModal() {
  $('avatar-modal').classList.remove('hidden');
  avDraft = avatarStrokes ? JSON.parse(JSON.stringify(avatarStrokes.strokes)) : [];
  requestAnimationFrame(() => { avResize(); });
}

function closeAvatarModal() {
  $('avatar-modal').classList.add('hidden');
  avCurrent = null;
}

$('avatar-close').onclick = closeAvatarModal;
$('avatar-cancel').onclick = closeAvatarModal;
$('avatar-modal').addEventListener('click', e => {
  if (e.target === $('avatar-modal')) closeAvatarModal();
});
$('avatar-clear-btn').onclick = () => {
  avDraft = [];
  avRepaint();
};
$('avatar-save').onclick = () => {
  if (!avDraft.length) {
    toast('Draw something first');
    return;
  }
  avatarStrokes = { strokes: avDraft };
  idolMode = 'custom';
  saveProfile();
  renderIdols();
  closeAvatarModal();
  toast('Avatar saved!');
};

async function refreshTaken() {
  const code = $('code').value.trim().toUpperCase();
  takenIdols = [];
  if (code.length === 4) {
    try {
      takenIdols = (await api(`/api/room?code=${code}`)).taken;
    } catch {
      takenIdols = [];
    }
  }
  if (takenIdols.includes(idol)) {
    const free = IDOLS.findIndex((_, i) => !takenIdols.includes(i));
    if (free !== -1) idol = free;
  }
  renderIdols();
}

$('code').addEventListener('input', () => {
  $('code').value = $('code').value.toUpperCase();
  refreshTaken();
});

if (profile.name) $('name').value = profile.name;
renderIdols();

$('create-btn').onclick = () => {
  saveProfile();
  enter('/api/create', { name: $('name').value, icon: idol, avatar: idolMode === 'custom' ? avatarStrokes : null });
};
$('join-btn').onclick = () => {
  saveProfile();
  enter('/api/join', { name: $('name').value, icon: idol, avatar: idolMode === 'custom' ? avatarStrokes : null, code: $('code').value.trim().toUpperCase() });
};
$('start-btn').onclick = () => act({ type: 'start' });
$('end-turn-btn').onclick = () => act({ type: 'endTurn' });
$('done-btn').onclick = () => act({ type: 'done' });
$('end-game-btn').onclick = () => {
  if (confirm('End the game for everyone?')) act({ type: 'endGame' });
};

const ROUND_CHOICES = [1, 3, 5, 10, null];
ROUND_CHOICES.forEach(v => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'round-btn secondary';
  b.setAttribute('role', 'radio');
  b.textContent = v === null ? '\u221E' : String(v);
  b.setAttribute('aria-label', v === null ? 'Infinite rounds' : `${v} rounds`);
  b.onclick = () => act({ type: 'setRounds', rounds: v === null ? 0 : v });
  $('rounds').appendChild(b);
});

const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const iosBrowser = /iphone|ipad|ipod/i.test(navigator.userAgent) && !pushSupported;
let pushAvailable = null;
const pushSyncedIds = new Set();
let pushBusy = false;

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

function keyToBytes(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

async function loadPushKey() {
  if (pushAvailable !== null) return;
  try {
    pushAvailable = !!(await api('/api/push/key')).key;
  } catch {
    pushAvailable = false;
  }
}

function updateNotifyCard() {
  const card = $('notify-card');
  const inGame = !!session && !!state;
  if (iosBrowser) {
    $('notify-text').textContent = 'On iPhone: tap Share, then Add to Home Screen, to get notifications.';
    $('notify-btn').classList.add('hidden');
    card.classList.toggle('hidden', !inGame);
    return;
  }
  loadPushKey();
  const show = inGame && pushSupported && pushAvailable && Notification.permission === 'default';
  card.classList.toggle('hidden', !show);
}

async function syncPushFor(s) {
  if (!pushSupported || !s || pushBusy || pushSyncedIds.has(s.playerId)) return;
  if (Notification.permission !== 'granted') return;
  pushBusy = true;
  try {
    await loadPushKey();
    if (!pushAvailable) return;
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const { key } = await api('/api/push/key');
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(key) });
    }
    await api('/api/push/subscribe', { code: s.code, playerId: s.playerId, subscription: sub.toJSON() });
    pushSyncedIds.add(s.playerId);
  } catch {
    // Retry on the next render.
  } finally {
    pushBusy = false;
  }
}

async function syncAllPush() {
  if (!pushSupported || Notification.permission !== 'granted') return;
  for (const s of sessions) await syncPushFor(s);
}

$('notify-btn').onclick = async () => {
  const result = await Notification.requestPermission();
  updateNotifyCard();
  if (result === 'granted') {
    await syncAllPush();
    toast('Notifications on!');
  }
};

$('room-select').onchange = e => switchRoom(e.target.value);

$('shuffle-btn').onclick = () => act({ type: 'shuffleWords' });

function openLeave() {
  $('leave-code').textContent = session.code;
  $('leave-modal').classList.remove('hidden');
  $('leave-cancel').focus();
}

function closeLeave() {
  $('leave-modal').classList.add('hidden');
  $('leave-btn').focus();
}

$('leave-btn').onclick = openLeave;
$('leave-close').onclick = closeLeave;
$('leave-cancel').onclick = closeLeave;
$('leave-confirm').onclick = async () => {
  closeLeave();
  await act({ type: 'leave' });
};
$('leave-modal').addEventListener('click', e => {
  if (e.target === $('leave-modal')) closeLeave();
});
$('next-turn-btn').onclick = () => act({ type: 'nextTurn' });
$('clear-btn').onclick = () => act({ type: 'clear' });

$('guess-form').onsubmit = e => {
  e.preventDefault();
  const text = $('guess-input').value.trim();
  if (!text) return;
  $('guess-input').value = '';
  act({ type: 'guess', text });
};

function inviteLink() {
  return `${location.origin}/?room=${state ? state.code : session.code}`;
}

function inviteText() {
  return `Join my Doodle Friends game! Room code: ${state ? state.code : session.code}`;
}

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 2200);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    if (!ok) throw new Error('copy failed');
  }
}

$('copy-btn').onclick = async () => {
  try {
    await copyText(inviteLink());
    toast('Link copied!');
  } catch {
    prompt('Copy this link:', inviteLink());
  }
};

$('whatsapp-btn').onclick = () => {
  window.open(`https://wa.me/?text=${encodeURIComponent(inviteText() + '\n' + inviteLink())}`, '_blank', 'noopener');
};

$('share-btn').onclick = async () => {
  try {
    await navigator.share({ title: 'Doodle Friends', text: inviteText(), url: inviteLink() });
  } catch (e) {
    if (e.name !== 'AbortError') $('copy-btn').click();
  }
};

if (!navigator.share) $('share-btn').classList.add('hidden');

$('share-hint').classList.toggle('hidden', !['localhost', '127.0.0.1'].includes(location.hostname));

function openShare() {
  $('share-code').textContent = state ? state.code : session.code;
  $('share-link').value = inviteLink();
  $('share-modal').classList.remove('hidden');
  $('copy-btn').focus();
}

function closeShare() {
  $('share-modal').classList.add('hidden');
  $('open-share-btn').focus();
}

$('open-share-btn').onclick = openShare;
$('share-close').onclick = closeShare;
$('share-modal').addEventListener('click', e => {
  if (e.target === $('share-modal')) closeShare();
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (!$('share-modal').classList.contains('hidden')) closeShare();
  if (!$('leave-modal').classList.contains('hidden')) closeLeave();
  if (!$('avatar-modal').classList.contains('hidden')) closeAvatarModal();
});
$('share-link').addEventListener('focus', e => e.target.select());

if (inviteCode && !sessions.some(s => s.code === inviteCode)) {
  $('code').value = inviteCode;
  refreshTaken();
  $('invite-note').textContent = `You're invited to room ${inviteCode}. Enter your name and join.`;
  $('invite-note').classList.remove('hidden');
  $('name').focus();
}

$('name').addEventListener('keydown', e => {
  if (e.key === 'Enter') ($('code').value ? $('join-btn') : $('create-btn')).click();
});
$('code').addEventListener('keydown', e => {
  if (e.key === 'Enter') $('join-btn').click();
});

window.addEventListener('resize', resizeCanvas);
new ResizeObserver(resizeCanvas).observe($('stage'));

function buildScene() {
  const scene = $('scene');
  const rnd = (a, b) => a + Math.random() * (b - a);
  const sign = () => (Math.random() < 0.5 ? -1 : 1);
  const frag = document.createDocumentFragment();
  const add = (cls, vars) => {
    const el = document.createElement('span');
    el.className = cls;
    Object.entries(vars).forEach(([k, v]) => el.style.setProperty(k, v));
    frag.appendChild(el);
  };

  for (let i = 0; i < 5; i++) {
    add('glow', {
      '--s': `${rnd(180, 340)}px`, '--x': `${rnd(-5, 90)}%`, '--y': `${rnd(-5, 90)}%`,
      '--dur': `${rnd(18, 34)}s`, '--delay': `${-rnd(0, 30)}s`,
      '--dx': `${sign() * rnd(40, 120)}px`, '--dy': `${sign() * rnd(40, 120)}px`,
    });
  }
  for (let i = 0; i < 18; i++) {
    const s = rnd(14, 74);
    add('orb', {
      '--s': `${s}px`, '--x': `${rnd(0, 96)}%`, '--y': `${rnd(0, 96)}%`,
      '--dur': `${rnd(8, 20)}s`, '--delay': `${-rnd(0, 20)}s`,
      '--dx': `${sign() * rnd(24, 110)}px`, '--dy': `${sign() * rnd(24, 110)}px`,
      '--o': (0.45 + (s / 74) * 0.55).toFixed(2),
    });
  }
  for (let i = 0; i < 10; i++) {
    add('orb rise', {
      '--s': `${rnd(10, 50)}px`, '--x': `${rnd(0, 96)}%`,
      '--dur': `${rnd(22, 52)}s`, '--delay': `${-rnd(0, 52)}s`,
      '--sway': `${rnd(20, 80)}px`, '--o': rnd(0.5, 1).toFixed(2),
    });
  }
  for (let i = 0; i < 40; i++) {
    add('speck', {
      '--s': `${rnd(2, 4.5)}px`, '--x': `${rnd(0, 100)}%`, '--y': `${rnd(0, 100)}%`,
      '--dur': `${rnd(2.5, 7)}s`, '--delay': `${-rnd(0, 7)}s`,
    });
  }
  scene.appendChild(frag);
}

buildScene();
resizeCanvas();
paint();
if (session) showScreen('game-screen');
refresh();
refreshOthers();
setInterval(refresh, 800);
setInterval(refreshOthers, 4000);
