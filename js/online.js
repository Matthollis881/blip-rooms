// Online team game, host side: this screen plays the clips and shows the scores; players guess on their phones.
import { STEPS, PTS, KO_STEPS, LOOP_PAUSE_MS } from './config.js';
import './avatar.js';
import * as sfx from './sfx.js';
import { getToken } from './auth.js';

let X = null;   // { app, esc, src, songs, mode, catalog, onExit, confetti }
let R = null;   // the running room: { round, step, phase, timer, view, tok, error, busy }
const steps = () => (X.ko ? KO_STEPS : STEPS);
const hearts = (n) => [0, 1, 2].map((i) => `<i class="hrt ${i < n ? 'on' : ''}">♥</i>`).join('');
// Knockout is over when one player is left standing (or the songs run out).
const gameOver = () => R.round + 1 >= X.songs.length || (X.ko && (R.view?.alive <= 1 || R.view?.humans === 0));

// Guessing on this screen (playing alone against the CPU).
const norm = (s) => String(s).normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f'\u2019]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
function search(text) {
  const q = norm(text);
  if (!q) return [];
  const rank = ([t, a]) => { const nt = norm(t), na = norm(a); return nt.startsWith(q) ? 0 : (' ' + nt).includes(' ' + q) ? 1 : na.startsWith(q) ? 2 : (nt + ' ' + na).includes(q) ? 3 : 9; };
  return R.songs.map((s) => [rank(s), s]).filter(([r]) => r < 9).sort((a, b) => a[0] - b[0]).slice(0, 6).map(([, s]) => s);
}
async function guess(title, artist) {
  await api({ action: 'guess', round: R.round, step: R.step, title, artist }).catch(() => {});
  try { const s = await api(); if (R && s.open) { R.view = s; update(); } } catch { /* the next check fills it in */ }
}
// The guess box is only rebuilt when something changes, so typing is never interrupted.
function mine(current) {
  const el = document.getElementById('mine');
  if (!el) return;
  const me = R.view?.me;
  if (!me) return;
  const state = R.busy ? 'loading' : !me.lives ? 'out' : current && me.correct ? 'got' : current && me.locked ? 'locked' : 'open';
  const key = state + (current ? me.last : '');
  if (el.blipKey === key) return;
  el.blipKey = key;
  if (state !== 'open') {
    el.innerHTML = `<div class="card"><p>${state === 'loading' ? 'Get ready…' : state === 'got' ? '<b class="good">Got it! You are safe.</b>' : state === 'out' ? 'You are out.' : X.esc(me.last || 'Locked in')}</p></div>`;
    return;
  }
  el.innerHTML = `${current && me.last ? `<p class="note">${X.esc(me.last)}</p>` : ''}<input class="pname" id="myq" placeholder="Type the song or artist" autocomplete="off" spellcheck="false"><div class="mylist" id="mylist"></div><button class="play sec" id="mypass">Pass</button>`;
  const q = document.getElementById('myq'), list = document.getElementById('mylist');
  let found = [];
  q.oninput = () => { found = search(q.value); list.innerHTML = found.map(([t, a], i) => `<button type="button" class="opt" data-i="${i}"><b>${X.esc(t)}</b><small>${X.esc(a)}</small></button>`).join(''); };
  q.onkeydown = (e) => { if (e.key === 'Enter' && found.length) guess(...found[0]); };
  list.onclick = (e) => { const b = e.target.closest('[data-i]'); if (b) guess(...found[+b.dataset.i]); };
  document.getElementById('mypass').onclick = () => guess('', '');
  q.focus();
}
const LOOKS = ['0-0-1-1-0-0', '1-0-0-0-1-0', '0-2-2-4-3-0', '1-3-4-1-2-0', '0-1-3-0-5-0', '1-2-1-3-4-1', '0-3-0-2-2-2', '1-4-2-4-0-0'];
const look = (code, cls) => globalThis.BlipAvatar.svg(code, cls);

const api = async (body) => {
  // On the website the host proves who they are with their Spotify login; on a PC it is ignored.
  const token = await getToken().catch(() => null);
  const headers = { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  const r = await fetch('/api/room', body ? { method: 'POST', headers, body: JSON.stringify(body) } : { cache: 'no-store', headers });
  if (!r.ok) {
    const said = (await r.json().catch(() => ({}))).error;
    throw new Error(said || (r.status === 404 ? 'Restart the Blip server to use online games.' : `The Blip server said ${r.status}.`));
  }
  return r.json();
};

export async function startOnline(deps) {
  X = deps;
  R = { round: 0, step: 0, phase: 'lobby', view: null, tok: 0, error: '', busy: false, auto: null, heard: {} };
  X.src.activate();   // allowed because this runs from a click
  const run0 = R;
  const pool = [...(X.catalog || []), ...X.songs].map((s) => [s.title, s.artist]);
  const seen = new Set();
  const songs = pool.filter(([t, a]) => { const k = (t + '|' + a).toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
  run0.songs = songs;
  try {
    const made = await api({ action: 'create', songs, total: X.songs.length, ko: !!X.ko, solo: !!X.solo, name: X.name });
    Object.assign(R, { code: made.code, url: made.url, qr: made.qr });
  } catch (e) {
    R.error = e.message; return draw();
  }
  draw();
  const run = R;
  R.timer = setInterval(async () => {
    if (R !== run) return clearInterval(run.timer);
    try { const s = await api(); if (R === run && s.open) { R.view = s; update(); } } catch { /* try again */ }
  }, 800);
}

export function leaveOnline() {
  if (!R) return;
  clearInterval(R.timer); clearTimeout(R.auto); R.tok++;
  sfx.hush();
  X.src.stop();
  api({ action: 'close' }).catch(() => {});
  R = null;
}

function qrSvg(grid) {
  const n = grid.length + 8;
  let d = '';
  grid.forEach((row, y) => row.forEach((v, x) => { if (v) d += `M${x + 4} ${y + 4}h1v1h-1z`; }));
  return `<svg class="qr" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" role="img" aria-label="QR code to join"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}

// The join card: the public link when it is ready, otherwise the Wi-Fi one while the public link is made.
function joinBox() {
  const link = R.view?.link || { state: 'starting' };
  const up = link.state === 'up';
  const note = up ? 'Works from anywhere: any Wi-Fi or mobile data.'
    : link.state === 'starting' ? 'Making your online link… for now, phones must be on the same Wi-Fi.'
    : 'Phones must be on the same Wi-Fi as this PC.';
  const shown = up ? link.url : R.url;
  return `${qrSvg(up ? link.qr : R.qr)}<p>or open <b>${X.esc(shown.replace(/^https?:\/\//, ''))}</b> on your phone</p><p class="note">${note}</p>${up && !link.cloud ? `<p class="note">Same Wi-Fi as this PC? ${X.esc(R.url.replace(/^https?:\/\//, ''))}</p>` : ''}`;
}

// The leaderboard: place, avatar, name, how this song is going, score.
const playerRows = () => (R.view?.players || []).map((p, i) => {
  const out = X.ko && !p.lives;
  const now = R.phase === 'playing' ? (out ? '' : p.correct ? '✅' : p.locked ? '✖' : '…') : R.phase !== 'reveal' ? '' : X.ko ? (p.lost ? '💔' : '') : p.gained ? '+' + p.gained : '';
  return `<div class="br ${out ? 'out' : ''}"><span class="rk">${i + 1}</span><span class="face">${look(p.avatar, p.correct && R.phase !== 'final' ? 'cheer' : '')}</span><span class="nm">${X.esc(p.name)}${p.away ? ' <small>(away)</small>' : ''}</span><b class="dt">${now}</b><b class="${X.ko ? 'lives' : ''}">${X.ko ? hearts(p.lives) : p.score}</b></div>`;
}).join('');
// The graphics drawn over a player: a glowing medal ring with stars for right, two sharp blades for wrong.
const STAR = 'M0-10C1.5-3 3-1.500 10 0C3 1.500 1.500 3 0 10C-1.500 3-3 1.500-10 0C-3-1.500-1.500-3 0-10Z';
const star = (x, y, s, delay) => `<g transform="translate(${x} ${y}) scale(${s})"><path class="star" style="animation-delay:${delay}s" d="${STAR}"/></g>`;
// A plain, chunky X: two equal bars with rounded ends. White edges go underneath both bars so they join cleanly.
const CROSS = ['M29 29L91 91', 'M91 29L29 91'];
const bars = (cls, extra = '') => CROSS.map((d, i) => `<path class="bar b${i} ${cls}" pathLength="100" d="${d}" ${extra}/>`).join('');
const FX = {
  right: `<svg class="fx" viewBox="0 0 120 120" aria-hidden="true"><defs><linearGradient id="fx-green" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#eaffb0"/><stop offset=".45" stop-color="#3dea7c"/><stop offset="1" stop-color="#00a9a0"/></linearGradient></defs>
    <circle class="wave" cx="60" cy="60" r="46"/><g class="medal"><circle class="dash" cx="60" cy="60" r="55"/><circle class="rim" cx="60" cy="60" r="46"/><circle class="ring" cx="60" cy="60" r="46" stroke="url(#fx-green)"/><circle class="inner" cx="60" cy="60" r="41.500"/><path class="shine" d="M27 41A38 38 0 0 1 60 22"/></g>
    ${star(104, 20, 1.3, 0.3)}${star(14, 34, 0.8, 0.55)}${star(100, 98, 0.9, 0.75)}</svg>`,
  wrong: `<svg class="fx" viewBox="0 0 120 120" aria-hidden="true"><defs><linearGradient id="fx-red" gradientUnits="userSpaceOnUse" x1="60" y1="24" x2="60" y2="96"><stop offset="0" stop-color="#ff9aa8"/><stop offset=".45" stop-color="#ff2d50"/><stop offset="1" stop-color="#a80028"/></linearGradient></defs>
    <circle class="wave" cx="60" cy="60" r="46"/><g class="cross">${bars('edge')}${bars('red', 'stroke="url(#fx-red)"')}<path class="bar b0 gleam" pathLength="100" d="M29 26.500L47 44.500"/><path class="bar b1 gleam" pathLength="100" d="M88.500 26.500L70.500 44.500"/></g></svg>`,
};
// Knockout: everyone in a row, in the order they joined, with their hearts underneath.
const koPlayers = () => [...(R.view?.players || [])].sort((a, b) => a.seat - b.seat).map((p) => {
  const mark = p.correct ? 'right' : p.wrong && p.locked ? 'wrong' : '';
  const word = mark === 'right' ? '<em>✓ Correct</em>' : mark === 'wrong' ? '<em>✕ Wrong!</em>' : p.lost ? '💔' : p.locked && p.lives && R.phase === 'playing' ? 'Passed' : '';
  const lives = hearts(p.lives);
  return `<div class="koP ${mark} ${p.lives ? '' : 'out'}"><span class="koFace">${look(p.avatar, p.correct ? 'cheer' : '')}${FX[mark] || ''}</span><span class="koName">${X.esc(p.name)}</span><span class="koLives" aria-label="${p.lives} lives">${lives}</span><span class="koWord">${word}</span></div>`;
});
// Only the players who changed are redrawn, so one answer does not replay everyone else's animation.
function paintPlayers(el) {
  const cards = koPlayers();
  while (el.children.length > cards.length) el.lastElementChild.remove();
  cards.forEach((html, i) => {
    const old = el.children[i];
    if (old?.blipHtml === html) return;
    const box = document.createElement('div');
    box.innerHTML = html;
    const card = box.firstElementChild;
    card.blipHtml = html;
    if (old) old.replaceWith(card); else el.appendChild(card);
  });
}
const koRow = () => '<div class="koRow" id="onplayers"></div>';
const side = () => `<div class="board livelb"><div class="bh"><span class="nm">Leaderboard</span><b class="dt"></b><b class="${X.ko ? 'lives' : ''}">${X.ko ? 'Lives' : 'Score'}</b></div><div id="onplayers"></div></div>`;
const tiles = () => (R.view?.players || []).map((p) => `<div class="tile ${p.local ? 'mineTile' : ''}" ${p.local ? 'title="Click to change your look"' : ''}><span>${look(p.avatar)}</span>${X.esc(p.name)}${p.bot ? `<small>${LEVELS[p.bot]}</small>` : ''}${p.local ? '<small>change look</small>' : ''}</div>`).join('');
const LEVELS = { easy: 'Shower Singer', medium: 'Playlist Pro', hard: 'Headliner', expert: 'GOAT' };
const cpuRow = () => (X.ko ? `<div class="cpurow"><span>Add a CPU player:</span>${Object.entries(LEVELS).map(([k, name]) => `<button class="chip" data-cpu="${k}">${name}</button>`).join('')}<button class="chip" data-cpu="">Remove</button></div><p class="note">From easiest to toughest.</p>` : '');
function draw() {
  const esc = X.esc;
  if (R.phase === 'lobby') document.body.classList.add('party');   // the stage show runs behind the lobby too
  const top = `<div class="top"><button class="link" data-act="onexit">← End game</button><span class="pill">${X.ko ? 'Knockout' : 'Online'} · ${X.mode === 'intro' ? 'Intro' : 'Preview'}</span><span class="stat">${R.code && !X.solo ? 'Code ' + R.code : ''}</span></div>`;
  const err = R.error ? `<div class="errbox">${esc(R.error)}</div>` : '';
  let body = '';
  if (R.phase === 'lobby') {
    body = !R.code ? err : X.solo ? `<div class="card"><div class="big">You against the CPU</div><p>3 lives each. Last one standing wins.</p></div>
      <p class="joined" id="oncount"></p><div class="tiles" id="onplayers"></div>${cpuRow()}
      <div class="stack"><button class="play" data-act="onstart" id="onstart" disabled>Start game</button></div>` : `<div class="card"><div class="big">Scan to join</div><div id="joinbox">${joinBox()}</div></div>
      <p class="joined" id="oncount"></p><div class="tiles" id="onplayers"></div>${cpuRow()}
      <div class="stack"><button class="play" data-act="onstart" id="onstart" disabled>Start game</button></div>`;
  } else if (R.phase === 'playing' && X.ko) {
    body = `<div class="koHead"><h2>Song ${R.round + 1}</h2><p>Clip ${R.step + 1} of ${steps().length} · ${steps()[R.step]}s</p>
      <div class="koRing" id="koring"><span id="kotime"></span></div><p id="konote"></p></div>${err}
      ${koRow()}
      ${X.solo ? '<div class="stack" id="mine"></div>' : ''}
      <div class="koBtns"><button class="play" data-act="onreplay" ${R.busy ? 'disabled' : ''}>${R.busy ? 'Loading song…' : '▶ Play ' + steps()[R.step] + 's again'}</button>
      ${R.step < steps().length - 1 ? `<button class="play sec" data-act="onmore" id="komore">Longer clip (${steps()[R.step + 1]}s)</button>` : ''}
      <button class="play sec" data-act="onreveal">Reveal answer</button></div>`;
  } else if (R.phase === 'playing') {
    body = `<div class="card"><div class="big">Song ${R.round + 1} of ${X.songs.length}</div>
      <div class="pts">${PTS[R.step]}</div><p>points for a right answer · ${STEPS[R.step]}s clip</p></div>${err}
      <div class="stack"><button class="play" data-act="onreplay" ${R.busy ? 'disabled' : ''}>${R.busy ? 'Loading song…' : '▶ Play ' + STEPS[R.step] + 's again'}</button>
      ${R.step < STEPS.length - 1 ? `<button class="play sec" data-act="onmore">Longer clip (${STEPS[R.step + 1]}s)</button>` : ''}
      <button class="play sec" data-act="onreveal">Reveal answer</button></div>
      ${side()}`;
  } else if (R.phase === 'reveal') {
    const s = X.songs[R.round];
    body = `<div class="card reveal">${s.cover ? `<img class="cover" src="${esc(s.cover)}" alt="">` : ''}<h2>${esc(s.title)}</h2><p>${esc(s.artist)}${s.year ? ' · ' + s.year : ''}</p>${X.solo && R.view?.me ? `<p><b>${R.view.me.lost ? 'You lost a life 💔' : R.view.me.correct ? 'You got it!' : 'No life lost'}</b></p>` : ''}</div>
      ${err}<p class="note" id="musictrail"></p><div class="stack"><button class="play" data-act="onnext">${!gameOver() ? 'Next song' : X.ko ? 'See the winner' : 'Final standings'}</button></div>
      ${X.ko ? koRow() : side()}`;
  } else {
    const list = R.view?.players || [];
    const top1 = list.filter((p) => (X.ko ? p.lives === list[0]?.lives : p.score === list[0]?.score));
    const winners = top1.map((p) => esc(p.name));
    body = `<div class="card"><div class="big">${winners.length > 1 ? "It's a tie!" : 'Winner'}</div><div class="faces">${top1.map((p) => `<span>${look(p.avatar, 'cheer')}</span>`).join('')}</div><div class="pname-big">${winners.join(' &amp; ')}</div><p>${X.ko && R.view?.humans === 0 ? (X.solo ? 'You are out. The CPU wins!' : 'Every player is out. The CPU wins!') : X.ko ? (winners.length > 1 ? 'Still standing when the songs ran out' : 'Last one standing') : `${list[0]?.score ?? 0} points out of ${X.songs.length * PTS[0]}`}</p></div>
      <div class="board"><div class="bh"><span class="rk"></span><span class="face"></span><span class="nm">Player</span><b class="dt"></b><b class="${X.ko ? 'lives' : ''}">${X.ko ? 'Lives' : 'Total'}</b></div><div id="onplayers"></div></div>
      <div class="stack"><button class="play" data-act="onagain">Play again</button><button class="play sec" data-act="onexit">Home</button></div>`;
  }
  X.app.innerHTML = `<div class="wrap">${top}${body}</div>`;
  X.app.querySelectorAll('[data-cpu]').forEach((b) => { b.onclick = () => act(b.dataset.cpu ? { action: 'addcpu', level: b.dataset.cpu } : { action: 'removecpu' }); });
  const list = document.getElementById('onplayers');
  if (list && R.phase === 'lobby') list.onclick = (e) => {
    const me = R.view?.players.find((p) => p.local);
    if (me && e.target.closest('.mineTile')) act({ action: 'look', avatar: LOOKS[(LOOKS.indexOf(me.avatar) + 1) % LOOKS.length] });
  };
  update();
}

async function act(body) {
  await api(body).catch(() => {});
  try { const s = await api(); if (R && s.open) { R.view = s; update(); } } catch { /* the next check fills it in */ }
}

// Sound once for each new right or wrong answer, whoever gave it.
function sounds() {
  const v = R.view;
  if (R.phase !== 'playing' || !v || v.round !== R.round) return;
  let right = false, wrong = false;
  for (const p of v.players) {
    const tag = p.correct ? 'right' + v.round : p.wrong && p.locked ? 'wrong' + v.round + '.' + v.step : '';
    if (!tag || R.heard[p.name] === tag) continue;
    R.heard[p.name] = tag;
    if (p.correct) right = true; else wrong = true;
  }
  if (right) sfx.right(); else if (wrong) sfx.wrong();
}

function update() {
  sounds();
  const box = document.getElementById('joinbox');
  if (box) { const html = joinBox(); if (box.blipHtml !== html) { box.innerHTML = html; box.blipHtml = html; } }
  const el = document.getElementById('onplayers');
  const players = R.view?.players || [];
  if (el && X.ko && (R.phase === 'playing' || R.phase === 'reveal')) paintPlayers(el);
  else if (el) {
    const html = R.phase === 'lobby' ? tiles() : playerRows();
    if (el.blipHtml !== html) { el.innerHTML = html; el.blipHtml = html; }
  }
  if (R.phase === 'lobby') {
    const c = document.getElementById('oncount'); if (c) c.textContent = `${players.length} joined`;
    const b = document.getElementById('onstart'); if (b) b.disabled = players.length < (X.ko ? 2 : 1) || players.every((p) => p.bot);
  }
  const current = R.phase === 'playing' && R.view?.round === R.round && R.view?.step === R.step;
  if (X.ko && R.phase === 'playing') countdown(current);
  if (X.solo && R.phase === 'playing') mine(current);
  // Move on by itself once every phone has answered this clip, or the knockout clock runs out.
  const timeUp = X.ko && R.view?.left === 0;
  if (current && !R.busy && !R.auto && (R.view.allAnswered || timeUp)) {
    const tok = R.tok;
    R.auto = setTimeout(() => {
      if (!R || tok !== R.tok) return;
      R.auto = null;
      const done = X.ko ? R.view.got > 0 : R.view.allCorrect;
      if (done || R.step >= steps().length - 1) reveal(); else longer();
    }, 1500);
  }
}

function countdown(current) {
  const time = document.getElementById('kotime'), note = document.getElementById('konote');
  if (!time) return;
  const left = current ? R.view.left : null, got = current ? R.view.got : 0;
  time.textContent = left ?? '♪';
  document.getElementById('koring').style.setProperty('--left', (left ?? 30) / 30);
  note.textContent = got ? `${got} got it! Everyone else: beat the clock or lose a life` : left === null ? 'Listen…' : '';
  const more = document.getElementById('komore'); if (more) more.hidden = !!got;
}

// Plays the clip, pauses, and repeats until the game moves on. Pressing the play button restarts the loop.
async function play() {
  const run = R, tok = R.tok, loop = R.loop = (R.loop || 0) + 1;
  const current = () => R === run && tok === R.tok && loop === R.loop && R.phase === 'playing';
  while (current()) {
    try { await X.src.play(X.songs[R.round], X.mode, steps()[R.step]); }
    catch (e) { if (current()) { R.error = e.message || String(e); draw(); } return; }
    if (!current()) return;
    // The knockout clock starts once the clip has first finished (the server ignores later calls).
    if (X.ko) api({ action: 'timer' }).catch(() => {});
    await new Promise((r) => setTimeout(r, LOOP_PAUSE_MS));
  }
}

async function beginRound(round) {
  clearTimeout(R.auto);
  const tok = ++R.tok; const run = R;
  Object.assign(R, { heard: {}, round, step: 0, phase: 'playing', busy: true, error: '', auto: null, view: R.view && { ...R.view, allAnswered: false } });
  X.src.stop(); draw();
  const s = X.songs[round];
  try {
    await X.src.cue?.(s, X.mode);
    if (R !== run || tok !== R.tok) return;
    await api({ action: 'round', round, title: s.title, artist: s.artist, cover: s.cover || '' });
  } catch (e) {
    if (R === run && tok === R.tok) { R.busy = false; R.error = (e.message || String(e)) + ' Press Reveal to skip this song.'; draw(); }
    return;
  }
  if (R !== run || tok !== R.tok) return;
  R.busy = false; draw(); play();
}

async function longer() {
  if (R.phase !== 'playing' || R.busy || R.step >= steps().length - 1 || (X.ko && R.view?.got)) return;
  clearTimeout(R.auto); R.auto = null; R.tok++;
  X.src.stop(); R.step++; R.view = R.view && { ...R.view, allAnswered: false, left: null };
  await api({ action: 'step', step: R.step }).catch(() => {});
  draw(); play();
}

async function reveal() {
  if (R.phase !== 'playing') return;
  clearTimeout(R.auto); R.auto = null; const tok = ++R.tok; const run = R;
  X.src.stop();
  R.phase = 'reveal'; R.error = '';
  await api({ action: 'reveal' }).catch(() => {});
  try { const s = await api(); if (R === run && s.open) R.view = s; } catch { /* the next check fills it in */ }
  if (R !== run || tok !== R.tok) return;
  draw();
  if (R.view?.players.some((p) => p.gained)) X.confetti();
  // If the reveal music cannot start, say why on screen instead of staying silent.
  Promise.resolve(X.src.playOpen?.(X.songs[R.round])).catch((e) => {
    console.warn('Reveal music failed:', e);
    if (R === run && tok === R.tok && R.phase === 'reveal') { R.error = 'Reveal music: ' + (e.message || e); draw(); }
  });
  // While this is being tracked down: a small line of what the reveal music did, shown on the reveal screen.
  for (const wait of [1500, 4500]) setTimeout(() => {
    const el = document.getElementById('musictrail'); const t = X.src.trail;
    if (el && t && R === run && tok === R.tok && location.hash === '#debug') el.textContent = 'Music: ' + t.join(' > ');
  }, wait);
}

export async function onlineClick(act, newSongs) {
  if (!R) return;
  if (act === 'onstart' && R.phase === 'lobby') beginRound(0);
  else if (act === 'onreplay') play();
  else if (act === 'onmore') longer();
  else if (act === 'onreveal') reveal();
  else if (act === 'onnext' && R.phase === 'reveal') {
    if (!gameOver()) return beginRound(R.round + 1);
    X.src.stop(); R.tok++; R.phase = 'final';
    await api({ action: 'final' }).catch(() => {});
    draw(); X.confetti(); sfx.victory(X.src);
  } else if (act === 'onagain') {
    sfx.hush();
    X.songs = newSongs(X.songs.length);
    X.src.stop(); R.tok++; R.phase = 'lobby'; R.step = 0; R.round = 0;
    await api({ action: 'restart' }).catch(() => {});
    draw();
  } else if (act === 'onexit') {
    if (R.phase !== 'final' && R.view?.players.length && !confirm('End the online game for everyone?')) return;
    const done = X.onExit; leaveOnline(); done();
  }
}
