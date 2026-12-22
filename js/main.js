// Blip: game UI and flow. Audio comes from a "source" (Spotify or demo tunes).
import { STEPS, PTS, ROUNDS, REACTION_MS, LOOP_PAUSE_MS } from './config.js';
import * as auth from './auth.js';
import { api } from './spotify-api.js';
import { SpotifySource } from './sources/spotify.js';
import { DemoSource, DEMO_SONGS } from './sources/demo.js';
import { measureOne } from './measure.js';
import * as sfx from './sfx.js';
import { startOnline, onlineClick } from './online.js';

const app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (s) => (s < 1 ? s.toFixed(1) : s) + 's';
const norm = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, '');
const shuffle = (a) => { const x = [...a]; for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [x[i], x[j]] = [x[j], x[i]]; } return x; };
const decadeOf = (y) => Math.floor(y / 10) * 10;

// ---------- state ----------
const S = {
  kind: null,        // 'spotify' | 'demo' | null (not connected)
  src: null,
  user: null,
  player: 'idle',    // idle | loading | ready | error
  playerErr: '',
  pool: [],
  poolKey: 'hits',   // hits | liked | top | playlist
  playlists: null,
  playlistId: '',
  off: new Set(),    // decades switched off
  modal: null,       // 'solo' | 'team' | 'teamsetup' pop-up on the home screen
  team: { names: ['', ''] },   // player names typed in the team set-up pop-up
  pick: { mode: 'intro', n: 10, name: '' },   // choices in the solo pop-up
  lb: { mode: 'intro', n: 10 },               // leaderboard page filters
  loading: false,
  msg: '',
};
let G = null;        // current game (one player's run)
let T = null;        // offline team game: { mode, total, songs, players:[{name,results}], cur, done }
let playTok = 0;

const filtered = () => S.pool.filter((s) => !s.year || !S.off.has(decadeOf(s.year)));
const decades = () => [...new Set(S.pool.filter((s) => s.year).map((s) => decadeOf(s.year)))].sort();
const getBest = () => { try { return JSON.parse(localStorage.getItem('blip-best')) || {}; } catch { return {}; } };
const setBest = (m, v) => { try { const b = getBest(); if (!(b[m] >= v)) { b[m] = v; localStorage.setItem('blip-best', JSON.stringify(b)); } } catch { /* storage unavailable */ } };

// ---------- timeline helpers ----------
function posFor(t) {
  let prev = 0;
  for (let i = 0; i < STEPS.length; i++) {
    if (t <= STEPS[i] + 1e-9) return (i + (t - prev) / (STEPS[i] - prev)) / STEPS.length;
    prev = STEPS[i];
  }
  return 1;
}
function setFill(t) { const f = document.getElementById('fill'); if (f) f.style.width = (posFor(t) * 100) + '%'; }

// ---------- audio control ----------
function stopAudio() { playTok++; S.src?.stop(); sfx.hush(); }
async function playClip(len) {
  const g = G; const tok = ++playTok;
  try {
    // Repeat until something else stops the audio (a guess, skip, reveal or leaving).
    while (tok === playTok && G === g) {
      await S.src.play(g.songs[g.round], g.mode, len, (t) => { if (tok === playTok) setFill(t); });
      await new Promise((r) => setTimeout(r, LOOP_PAUSE_MS));
      if (tok === playTok) setFill(0);
    }
  } catch (e) {
    if (tok === playTok) { g.error = e.message || String(e); game(); }
  }
}

// ---------- screens ----------
// The logo with each letter hopping in turn, and the dot pulsing.
const logoHtml = () => `<div class="logo">${[...'blip'].map((c, i) => `<i style="--i:${i}">${c}</i>`).join('')}<span>.</span></div>`;
function busy(text) { app.innerHTML = `<div class="wrap">${logoHtml()}<p class="tag">${esc(text)}</p></div>`; }

function connect() {
  document.body.classList.add('party');   // the stage show (swinging spotlights, dancing figures) runs behind the title
  const bars = Array.from({ length: 11 }, (_, i) => `<b style="--i:${i};--d:${(0.7 + (i % 4) * 0.17).toFixed(2)}s"></b>`).join('');
  app.innerHTML = `<div class="wrap">${logoHtml()}
  <p class="tag">Name that tune. The fewer seconds you need, the more you score.</p>
  <div class="eq" aria-hidden="true">${bars}</div>
  <div class="stack"><button class="play" data-act="login">Log in with Spotify</button>
  <button class="play sec" data-act="demo">Try with demo tunes</button></div>
  ${S.msg ? `<div class="errbox">${esc(S.msg)}</div>` : ''}
  <p class="note" style="margin-top:22px">Songs play through your Spotify Premium account. Blip never sees your password.</p></div>`;
}

const LENGTHS = [5, 10, 15, 25, 50];

// Pop-up on the home screen: pick Intro or Preview and how many songs, then start.
function modalHtml(poolSize) {
  const P = S.pick;
  if (S.modal === 'teamsetup') {
    const names = S.team.names;
    const inputs = names.map((nm, i) => `<div class="prow"><input class="pname" data-pname="${i}" value="${esc(nm)}" placeholder="Player ${i + 1} name" maxlength="16" autocomplete="off" spellcheck="false">${names.length > 2 ? `<button class="xbtn" data-act="premove" data-i="${i}" aria-label="Remove player ${i + 1}">✕</button>` : ''}</div>`).join('');
    const lens = LENGTHS.map((n) => `<button class="chip ${P.n === n ? 'on' : ''}" data-pn="${n}" ${n > poolSize ? 'disabled' : ''}>${n}</button>`).join('');
    return `<div class="overlay" data-act="closemodal"><div class="modal" role="dialog" aria-label="Offline team game"><h3>Offline team game</h3>
      <p class="mnote">Enter each player's name. You'll pass this device around: each player plays a full game, one after another, and the leaderboard tracks everyone.</p>
      <div class="sect">Players</div>${inputs}
      ${names.length < 8 ? '<button class="addp" data-act="padd"><span class="plus">+</span> Add player</button>' : ''}
      <div class="sect">Mode</div>
      <div class="opts">
        <button class="opt ${P.mode === 'intro' ? 'on' : ''}" data-pmode="intro"><b>Intro</b><small>From the very start. Harder.</small></button>
        <button class="opt ${P.mode === 'preview' ? 'on' : ''}" data-pmode="preview"><b>Preview</b><small>A well-known part. Easier.</small></button>
      </div>
      <div class="sect">Songs per player</div><div class="chips">${lens}</div>
      <div class="mrow"><button class="play sec" data-act="closemodal">Cancel</button><button class="play" data-act="teambegin">Start</button></div></div></div>`;
  }
  if (S.modal === 'onlinesetup') {
    const lens = LENGTHS.map((n) => `<button class="chip ${P.n === n ? 'on' : ''}" data-pn="${n}" ${n > poolSize ? 'disabled' : ''}>${n}</button>`).join('');
    return `<div class="overlay" data-act="closemodal"><div class="modal" role="dialog" aria-label="${S.ko ? 'Knockout' : 'Online team'} game"><h3>${S.ko ? 'Knockout' : 'Online team game'}</h3>
      <p class="mnote">${S.ko && S.where === 'screen' ? 'Play on your own: the music plays and you type your guesses here.' : 'Music plays from this screen. Players scan a QR code and guess on their phones, on the same Wi-Fi as this PC.'}</p>
      <div class="sect">Mode</div>
      <div class="opts">
        <button class="opt ${P.mode === 'intro' ? 'on' : ''}" data-pmode="intro"><b>Intro</b><small>From the very start. Harder.</small></button>
        <button class="opt ${P.mode === 'preview' ? 'on' : ''}" data-pmode="preview"><b>Preview</b><small>A well-known part. Easier.</small></button>
      </div>
      ${S.ko ? `<div class="sect">Where</div><div class="opts"><button class="opt ${S.where !== 'screen' ? 'on' : ''}" data-where="phones"><b>On phones</b><small>Friends join by QR code. You can add CPU players.</small></button><button class="opt ${S.where === 'screen' ? 'on' : ''}" data-where="screen"><b>On this screen</b><small>Just you against the CPU.</small></button></div>${S.where === 'screen' ? `<div class="sect">Your name</div><input class="pname" data-sname value="${esc(P.name || savedName() || '')}" placeholder="Enter your name" maxlength="16" autocomplete="off">` : ''}` : ''}
      ${S.ko ? '<p class="mnote">Everyone has 3 lives. You get 30 seconds per clip. Once someone gets it, anyone who does not loses a life. Last one standing wins.</p>' : `<div class="sect">Songs</div><div class="chips">${lens}</div>`}
      <div class="mrow"><button class="play sec" data-act="closemodal">Cancel</button><button class="play" data-act="onlinebegin">${S.ko && S.where === 'screen' ? 'Choose opponents' : 'Open the lobby'}</button></div></div></div>`;
  }
  if (S.modal === 'team') {
    return `<div class="overlay" data-act="closemodal"><div class="modal" role="dialog" aria-label="Team game"><h3>Team game</h3>
      <div class="opts one">
        <button class="opt" data-act="teamoffline"><b>Offline</b><small>One device, passed around. Each player takes their turn on this screen.</small></button>
        <button class="opt" data-act="teamonline"><b>Online</b><small>This screen plays the music. Everyone joins on their own phone by scanning a QR code.</small></button>
        <button class="opt" data-act="teamko"><b>Knockout</b><small>Three lives each. Miss a song someone else gets and you lose one. Played on phones.</small></button>
      </div>
      <div class="mrow"><button class="play sec" data-act="closemodal">Cancel</button></div></div></div>`;
  }
  const lens = LENGTHS.map((n) => `<button class="chip ${P.n === n ? 'on' : ''}" data-pn="${n}" ${n > poolSize ? 'disabled' : ''}>${n}</button>`).join('');
  return `<div class="overlay" data-act="closemodal"><div class="modal" role="dialog" aria-label="Solo game"><h3>Solo game</h3>
    <div class="sect">Your name</div>
    <input class="pname" id="sname" data-sname value="${esc(P.name)}" placeholder="Enter your name" maxlength="20" autocomplete="off" spellcheck="false">
    <div class="sect">Mode</div>
    <div class="opts">
      <button class="opt ${P.mode === 'intro' ? 'on' : ''}" data-pmode="intro"><b>Intro</b><small>From the very start of the song. Harder.</small></button>
      <button class="opt ${P.mode === 'preview' ? 'on' : ''}" data-pmode="preview"><b>Preview</b><small>A well-known part of the song. Easier.</small></button>
    </div>
    <div class="sect">Number of songs</div>
    <div class="chips">${lens}</div>
    <div class="mrow"><button class="play sec" data-act="closemodal">Cancel</button><button class="play" data-act="begin">Start</button></div></div></div>`;
}

function home() {
  stopAudio(); G = null; T = null;
  document.body.classList.add('party');   // the title and menu get the stage show too
  const spot = S.kind === 'spotify';
  const pool = filtered();
  const ready = spot ? (S.player === 'ready' && pool.length >= ROUNDS) : true;
  let setup = '';
  if (spot) {
    let status;
    if (S.player === 'error') status = `<div class="errbox">${esc(S.playerErr)}</div>`;
    else if (S.loading) status = `<div class="status" id="st">${S.poolKey === 'hits' ? 'Finding the hits on Spotify (first time only)…' : 'Loading your songs…'}</div>`;
    else if (S.msg) status = `<div class="status err">${esc(S.msg)}</div>`;
    else if (S.player !== 'ready') status = `<div class="status">Connecting the Spotify player…</div>`;
    else if (pool.length < ROUNDS) status = `<div class="status err">Only ${pool.length} songs match. Need at least ${ROUNDS}. Add more songs to the library.</div>`;
    else status = `<div class="status">${pool.length} songs ready</div>`;
    setup = `<div class="hello"><span>Hi <b>${esc(S.user?.display_name || 'there')}</b></span><button class="link small" data-act="logout">Log out</button></div>
    ${status}`;
    // Song sources (liked / top / playlists) and decade toggles are hidden while there is one master list.
    // The code behind them is still in loadPool() and the click handlers, ready to bring back.
  }
  app.innerHTML = `<div class="wrap">${logoHtml()}
  <p class="tag">Name that tune. The fewer seconds you need, the more you score.</p>
  ${setup}
  <div class="modes" style="margin-top:18px">
    <button class="mode" data-act="solo" ${ready ? '' : 'disabled'}><b>Play Solo Game</b><small>Name the tune as fast as you can.</small></button>
    <button class="mode" data-act="team" ${ready ? '' : 'disabled'}><b>Play Team Game</b><small>Take turns or compete with friends.</small></button>
  </div>
  <button class="lbbtn" data-act="lb"><span>🏆</span> Leaderboards</button>
  ${S.modal ? modalHtml(pool.length) : ''}
  ${spot && S.pool.length ? `<p class="note">Library: ${S.pool.length} songs · ${S.pool.filter((s) => S.src.getOffset(s) !== null).length} calibrated${ADMIN() ? ' · <button class="link small" data-act="library">Library details</button>' : ''}</p>` : ''}
  ${spot ? '' : '<p class="note">Demo: tunes played by a synth. <button class="link small" data-act="login">Log in with Spotify</button> for real songs.</p>'}</div>`;
}

function game() {
  const g = G; const song = g.songs[g.round]; const rev = g.phase === 'reveal';
  const N = STEPS.length; const at = (i) => `left:${((i + 1) / N) * 100}%`;
  const st = (i) => (rev || i < g.step ? 'done' : i === g.step ? 'cur' : '');
  const dots = STEPS.map((_, i) => `<i class="dot ${st(i)}" style="${at(i)}"></i>`).join('');
  const labels = STEPS.map((s, i) => `<span class="${st(i)}" style="${at(i)}">${fmt(s)}<small>${PTS[i]}</small></span>`).join('');
  const reach = rev ? 100 : ((g.step + 1) / N) * 100;
  let body;
  if (g.error) {
    body = `<div class="errbox">${esc(g.error)}</div><div class="stack"><button class="play sec" data-act="retry">Try again</button><button class="play sec" data-act="home">Back</button></div>`;
  } else if (!rev) {
    const last = g.step >= STEPS.length - 1;
    const slots = g.guesses.map((h) => (h.skip ? '<div class="h s">Skipped</div>' : `<div class="h x"><span class="gt">${esc(h.t)}</span>${h.a ? `<small class="ga">${esc(h.a)}</small>` : ''}</div>`)).join('');
    body = `<div class="gcols"><div class="avail">Guess now for <b>${PTS[g.step]}</b> pts</div>
    <div class="ctrl">
      <button class="play" id="playbtn" data-act="play" ${g.cueing ? 'disabled' : ''}>${g.cueing ? 'Loading song…' : '▶ Play ' + fmt(STEPS[g.step])}</button>
      ${last ? '' : `<button class="skipb" data-act="skip" aria-label="Skip and hear ${fmt(STEPS[g.step + 1])}">Skip<small>+ ${fmt(STEPS[g.step + 1])}</small></button>`}
    </div>
    <div class="inwrap"><input id="q" placeholder="Search for the song…" autocomplete="off" spellcheck="false"><ul class="sug" id="sug"></ul></div>
    ${g.guesses.length ? `<div class="hist">${slots}</div>` : ''}
    <button class="giveup" data-act="giveup">Give up</button></div>`;
  } else {
    const r = g.results[g.round]; const lastRound = g.round === g.total - 1; const win = r.pts > 0;
    const link = S.kind === 'spotify' ? `<p><a href="https://open.spotify.com/track/${encodeURIComponent(song.id)}" target="_blank" rel="noopener">Open in Spotify</a></p>` : '';
    const cover = /^https:\/\//.test(song.cover || '') ? `<img src="${esc(song.cover)}" alt="Cover art for ${esc(song.title)}">` : '<div class="ph"></div>';
    const cheer = ['Legendary!', 'Incredible!', 'Nailed it!', 'Nice one!', 'Well played!', 'Got there!', 'Just in time!'][r.step];
    body = `<div class="reveal ${win ? 'win' : 'lose'}">
      <div class="congrats">${win ? cheer : 'So close!'}</div>
      <div class="cover">${cover}</div>
      <h2>${esc(song.title)}</h2><p>${esc(song.artist)}${song.year ? ' · ' + song.year : ''}</p>
      <div class="pts">${win ? '+' + r.pts : '0'}</div>
      <div class="subpts">${win ? 'Guessed with ' + fmt(STEPS[r.step]) + ' of music' : 'Better luck with the next one'}</div>
      ${link}</div>
    <div class="stack"><button class="play sec" data-act="full">↻ Replay the best bit</button>
    <button class="play" data-act="next">${lastRound ? 'See results' : 'Next song'}</button></div>`;
  }
  app.innerHTML = `<div class="wrap"><div class="top"><button class="link" data-act="home">blip<span style="color:var(--acc)">.</span></button><span class="pill">${T ? esc(T.players[T.cur].name) + ' · ' : ''}${g.mode === 'intro' ? 'Intro' : 'Preview'}</span><span class="stat">Song ${g.round + 1}/${g.total} · <b>${g.score}</b> pts</span></div>
  <div class="prog"><div class="track"><div class="reach" style="width:${reach}%"></div><div class="fill" id="fill"></div>${dots}</div><div class="plabels">${labels}</div></div>${body}${T ? teamBoard(g.results.length) : ''}</div>`;
  if (rev) { const f = document.getElementById('fill'); if (f) f.style.width = '100%'; } else setFill(STEPS[g.step]);
  if (!rev && !g.error) document.getElementById('q')?.focus({ preventScroll: true });
}

// ---------- offline team game (one device, passed around) ----------
const sumPts = (list, k = list.length) => list.slice(0, k).reduce((a, r) => a + r.pts, 0);

// Live leaderboard. "After song k" compares everyone at the same point; "Total" is each player's score so far.
function teamBoard(k, final = false) {
  const rows = T.players.map((p, i) => ({ i, name: p.name, at: p.results.length >= k && k > 0 ? sumPts(p.results, k) : null, total: sumPts(p.results), played: p.results.length }));
  rows.sort(final ? (a, b) => b.total - a.total : (a, b) => (b.at ?? -1) - (a.at ?? -1) || b.total - a.total);
  let rank = 0; let prev = null; let shown = 0;
  const key = (r) => (final ? r.total : r.at);
  const body = rows.map((r) => {
    shown++; if (key(r) === null) { prev = null; } else if (key(r) !== prev) { rank = shown; prev = key(r); }
    const rk = key(r) === null && !final ? '·' : rank;
    return `<div class="br ${!final && r.i === T.cur && !T.done ? 'me' : ''}"><span class="rk">${rk}</span><span class="nm">${esc(r.name)}${r.played < T.total && !final ? `<i> ${r.played}/${T.total}</i>` : ''}</span><b>${final ? r.total : (r.at ?? '–')}</b>${final ? '' : `<b class="tot">${r.total}</b>`}</div>`;
  }).join('');
  const head = final ? '<span class="rk"></span><span class="nm">Final standings</span><b>Total</b>'
    : `<span class="rk"></span><span class="nm">Leaderboard</span><b title="${k > 0 ? 'Score after song ' + k + ' (same point for everyone)' : 'Score at the same song for everyone'}">${k > 0 ? 'Song ' + k : 'Song –'}</b><b class="tot" title="Total score so far">Tot</b>`;
  return `<div class="board${final ? '' : ' livelb'}"><div class="bh">${head}</div>${body}</div>`;
}

function passScreen(note = '') {
  stopAudio(); G = null;
  const p = T.players[T.cur];
  app.innerHTML = `<div class="wrap"><div class="top"><button class="link" data-act="home">blip<span style="color:var(--acc)">.</span></button><span class="pill">Team · ${T.mode === 'intro' ? 'Intro' : 'Preview'}</span><span class="stat">Player ${T.cur + 1} of ${T.players.length}</span></div>
  <div class="card pass">${note ? `<p class="mnote">${note}</p>` : ''}<div class="big">Pass the device to</div><div class="pname-big">${esc(p.name)}</div><p>${T.total} songs · ${T.mode === 'intro' ? 'Intro' : 'Preview'}</p></div>
  <div class="stack"><button class="play" data-act="teamgo">${esc(p.name)} is ready</button></div>
  ${T.cur > 0 ? teamBoard(T.total) : teamBoard(0)}</div>`;
}

function teamGo() {
  S.src.activate();   // runs from a click, so audio is allowed
  const p = T.players[T.cur];
  G = { mode: T.mode, total: T.total, songs: T.lists[T.cur], round: 0, step: 0, guesses: [], score: 0, results: p.results, phase: 'guess', cueing: false, error: '' };
  beginRound();
}

// After a player's last song: show their own results first, then move on.
function teamTurnDone() {
  stopAudio(); G = null;
  const p = T.players[T.cur]; const total = sumPts(p.results);
  const last = T.cur >= T.players.length - 1;
  const rows = p.results.map((r) => `<div class="rrow"><span>${esc(r.song.title)}</span>${r.pts ? `<b class="g">+${r.pts} · ${fmt(STEPS[r.step])}</b>` : '<b class="m">missed</b>'}</div>`).join('');
  app.innerHTML = `<div class="wrap"><div class="top"><button class="link" data-act="home">blip<span style="color:var(--acc)">.</span></button><span class="pill">Team · ${T.mode === 'intro' ? 'Intro' : 'Preview'}</span><span class="stat">Player ${T.cur + 1} of ${T.players.length}</span></div>
  <div class="card"><div class="big">${esc(p.name)}'s score</div><div class="pts">${total}</div><p>out of ${T.total * PTS[0]}</p></div>
  <div class="res">${rows}</div>
  <div class="stack"><button class="play" data-act="teamnext">${last ? 'See final standings' : 'Pass to ' + esc(T.players[T.cur + 1].name)}</button></div>
  ${teamBoard(T.total)}</div>`;
}

function teamNext() {
  if (T.cur < T.players.length - 1) { T.cur++; return passScreen(); }
  teamFinal();
}

function teamFinal() {
  stopAudio();
  T.done = true; G = null;
  const rows = T.players.map((q) => ({ name: q.name, total: sumPts(q.results) })).sort((a, b) => b.total - a.total);
  const top = rows[0].total; const winners = rows.filter((r) => r.total === top).map((r) => esc(r.name));
  app.innerHTML = `<div class="wrap"><div class="top"><button class="link" data-act="home">blip<span style="color:var(--acc)">.</span></button><span class="pill">Team · ${T.mode === 'intro' ? 'Intro' : 'Preview'}</span></div>
  <div class="card"><div class="big">${winners.length > 1 ? "It's a tie!" : 'Winner'}</div><div class="pname-big">${winners.join(' & ')}</div><p>${top} points out of ${T.total * PTS[0]}</p></div>
  ${teamBoard(T.total, true)}
  <div class="stack"><button class="play" data-act="teamagain">Play again</button><button class="play sec" data-act="home">Home</button></div></div>`;
  confetti();
  sfx.victory(S.src);
}

function startTeam() {
  stopAudio();
  const { mode, n } = S.pick;
  // Every player gets their own random songs. Songs are dealt without repeats across players while the
  // library lasts; if there aren't enough, the deck is reshuffled (a player never gets the same song twice).
  const pool = filtered(); const count = Math.min(n, pool.length);
  let deck = shuffle(pool); const lists = [];
  for (let i = 0; i < S.team.names.length; i++) {
    const mine = [];
    while (mine.length < count) {
      if (!deck.length) deck = shuffle(pool);
      const j = deck.findIndex((s) => !mine.includes(s));
      if (j === -1) { deck = shuffle(pool); continue; }
      mine.push(deck.splice(j, 1)[0]);
    }
    lists.push(mine);
  }
  const songs = lists[0];
  const seen = new Set();
  const players = S.team.names.map((nm, i) => {
    let name = nm.trim().slice(0, 16) || `Player ${i + 1}`;
    while (seen.has(name.toLowerCase())) name += ` ${i + 1}`;
    seen.add(name.toLowerCase());
    return { name, results: [] };
  });
  T = { mode, total: songs.length, lists, players, cur: 0, done: false };
  passScreen();
}

function results() {
  if (T) return teamTurnDone();
  const g = G; stopAudio(); const bk = `${g.mode}-${g.total}`; setBest(bk, g.score); const b = getBest();
  const rows = g.results.map((r) => `<div class="rrow"><span>${esc(r.song.title)}</span>${r.pts ? `<b class="g">+${r.pts} · ${fmt(STEPS[r.step])}</b>` : '<b class="m">missed</b>'}</div>`).join('');
  app.innerHTML = `<div class="wrap"><div class="top"><button class="link" data-act="home">blip<span style="color:var(--acc)">.</span></button><span class="pill">${g.mode === 'intro' ? 'Intro' : 'Preview'}</span></div>
  <div class="card"><div class="big">${esc(g.name)}'s final score</div><div class="pts">${g.score}</div><p>out of ${g.total * PTS[0]} · best for ${g.total} songs: ${b[bk]}</p><p class="lbnote" id="lbnote"></p></div>
  <div class="res">${rows}</div>
  <div class="stack"><button class="play" data-act="again">Play again</button><button class="play sec" data-act="lbgame">Leaderboard</button><button class="play sec" data-act="home">Home</button></div></div>`;
  recordScore(g);
  sfx.victory(S.src);
}

// ---------- overall leaderboard (solo games), kept in scores.json by the local server ----------
const savedName = () => { try { return (localStorage.getItem('blip-name') || '').trim(); } catch { return ''; } };
const LB_LENGTHS = [5, 10, 15, 25, 50];

async function fetchScores() {
  try {
    const r = await fetch('/scores.json', { cache: 'no-store' });
    if (r.ok) return (await r.json()).scores || [];
  } catch { /* fall through */ }
  return [];
}

const ranked = (all, mode, n) => all.filter((s) => s.mode === mode && s.n === n)
  .sort((a, b) => b.score - a.score || (a.t || 0) - (b.t || 0));

async function recordScore(g) {
  const entry = { name: g.name, mode: g.mode, n: g.total, score: g.score };
  let saved = false;
  if (LB_LENGTHS.includes(entry.n)) {
    try {
      const r = await fetch('/api/scores', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(entry) });
      saved = r.ok;
    } catch { /* offline */ }
  }
  const note = document.getElementById('lbnote'); if (!note || !saved) return;
  const list = ranked(await fetchScores(), g.mode, g.total);
  const pos = list.findIndex((s) => s.name === g.name && s.score === g.score) + 1;
  if (pos) note.textContent = `Saved to the leaderboard · #${pos} of ${list.length} for ${g.total} songs (${g.mode === 'intro' ? 'Intro' : 'Preview'})`;
}

async function leaderboardScreen() {
  const { mode, n } = S.lb;
  app.innerHTML = `<div class="wrap"><div class="top"><button class="link" data-act="home">← Back</button><span class="pill">Leaderboards</span></div>
  <div class="sect">Number of songs</div>
  <div class="chips">${LB_LENGTHS.map((x) => `<button class="chip ${x === n ? 'on' : ''}" data-lbn="${x}">${x}</button>`).join('')}</div>
  <div class="sect">Mode</div>
  <div class="chips"><button class="chip ${mode === 'intro' ? 'on' : ''}" data-lbm="intro">Intro</button><button class="chip ${mode === 'preview' ? 'on' : ''}" data-lbm="preview">Preview</button></div>
  <div class="board lbtable" id="lbtable"><div class="bh"><span class="rk"></span><span class="nm">Loading…</span></div></div></div>`;
  const list = ranked(await fetchScores(), mode, n);
  if (S.lb.mode !== mode || S.lb.n !== n) return;   // filters changed while loading
  const me = (S.pick.name || savedName() || S.user?.display_name || '').trim().toLowerCase();
  const medal = ['🥇', '🥈', '🥉'];
  const rows = list.slice(0, 20).map((s, i) => `<div class="br ${s.name.toLowerCase() === me ? 'me' : ''}"><span class="rk">${medal[i] || i + 1}</span><span class="nm">${esc(s.name)}</span><b class="dt">${esc(s.date || '')}</b><b>${s.score}</b></div>`).join('');
  const el = document.getElementById('lbtable');
  if (el) el.innerHTML = `<div class="bh"><span class="rk"></span><span class="nm">${n} songs · ${mode === 'intro' ? 'Intro' : 'Preview'}</span><b class="dt">Date</b><b>Score</b></div>${rows || '<div class="br"><span class="nm">No scores yet. Play a solo game to get on the board.</span></div>'}`;
}

// ---------- game flow ----------
function start(mode, n = ROUNDS) {
  S.src.activate();   // allowed because this runs from a click
  const songs = shuffle(filtered()).slice(0, n);
  const name = (S.pick.name || '').trim().slice(0, 20) || S.user?.display_name || 'Player';
  G = { mode, name, total: songs.length, songs, round: 0, step: 0, guesses: [], score: 0, results: [], phase: 'guess', cueing: false, error: '' };
  beginRound();
}

async function beginRound() {
  const g = G; const r = g.round;
  g.cueing = true; g.error = ''; game();
  try { await S.src.cue(g.songs[r], g.mode); } catch (e) { g.error = e.message || String(e); }
  if (G !== g || g.round !== r) return;
  g.cueing = false;
  if (g.error) return game();
  const btn = document.getElementById('playbtn');
  if (btn) { btn.disabled = false; btn.textContent = '▶ Play ' + fmt(STEPS[g.step]); }
  playClip(STEPS[g.step]);
}

function advance(text, skip, artist = '') {
  const g = G; stopAudio();
  g.guesses.push(skip ? { skip: true } : { t: text, a: artist });
  if (g.step >= STEPS.length - 1) return finish(0);
  g.step++; game(); playClip(STEPS[g.step]);
}
function finish(pts) {
  const g = G; stopAudio();
  g.score += pts; g.results.push({ pts, song: g.songs[g.round], step: g.step }); g.phase = 'reveal'; game();
  if (pts > 0) confetti();
  playReveal();
}

// Reveal music: the recognisable part of the song, playing behind the congrats screen.
function playReveal() {
  const g = G; const tok = ++playTok;
  Promise.resolve(S.src.playOpen?.(g.songs[g.round])).catch((e) => { if (tok === playTok) console.warn('Reveal music failed:', e); });
}

function confetti() {
  const cols = ['#c4ff5c', '#ff8fa3', '#7dffb0', '#ffffff', '#8b7bff', '#ffd84d'];
  for (let i = 0; i < 80; i++) {
    const d = document.createElement('div'); d.className = 'conf';
    d.style.left = Math.random() * 100 + 'vw'; d.style.background = cols[i % cols.length];
    d.style.animationDuration = (2.2 + Math.random() * 2.2) + 's'; d.style.animationDelay = (Math.random() * 0.7) + 's';
    document.body.appendChild(d); setTimeout(() => d.remove(), 6000);
  }
}
function guess(id) {
  const g = G; const song = g.songs[g.round];
  clearTimeout(sugTimer); sugTok++;
  const picked = sugSongs.get(id) || S.pool.find((s) => s.id === id) || DEMO_SONGS.find((s) => s.id === id);
  // Another release of the same song (remaster, single version...) still counts: same base title and artist.
  const base = (t) => norm(String(t).replace(/\s+-\s.*$|\s*[([][^)\]]*[)\]]\s*$/, '')) || norm(t);
  const sameArtist = (x, y) => { const a = norm(x); const b = norm(y); return a && b && (a === b || a.includes(b) || b.includes(a)); };
  const same = picked && (picked.id === song.id || (base(picked.title) === base(song.title) && sameArtist(picked.artist, song.artist)));
  if (same) sfx.right(); else sfx.wrong();
  if (same) finish(PTS[g.step]); else advance(picked ? picked.title : '?', false, picked ? picked.artist : '');
}
function next() {
  const g = G; stopAudio();
  if (g.round === g.total - 1) return results();
  g.round++; g.step = 0; g.guesses = []; g.phase = 'guess'; beginRound();
}

// Suggestions come from the whole Spotify catalogue, not just the songs in the game, so the list
// gives nothing away. Demo mode (or a failed search) falls back to the local songs.
let sugTok = 0; let sugTimer = 0;
const sugSongs = new Map();   // id -> song, for songs currently offered as suggestions

function showSugs(list) {
  const ul = document.getElementById('sug'); if (!ul) return;
  ul.innerHTML = ''; sugSongs.clear();
  const seen = new Set(); let n = 0;
  for (const s of list) {
    if (n >= 8) break;
    const k = norm(s.title + '|' + s.artist); if (seen.has(k)) continue; seen.add(k);
    sugSongs.set(s.id, s);
    const li = document.createElement('li'); li.dataset.id = s.id; if (n === 0) li.className = 'act';
    const a = document.createElement('span'); a.textContent = s.title;
    const b = document.createElement('small'); b.textContent = s.artist;
    li.append(a, b); ul.appendChild(li); n++;
  }
}

// Middle ground: suggestions come first from a wide list of well-known songs (the hits list plus
// extra-songs.csv, about 1,100 songs, far more than the game uses), best matches first. Only when that
// finds very little do we also ask Spotify, so obscure songs can still be guessed.
const wordStarts = (s, q) => s.split(' ').some((w) => w.startsWith(q));
function localMatches(q) {
  const base = S.src?.catalog ? [...filtered(), ...S.src.catalog] : filtered();
  const scored = [];
  for (const s of base) {
    const t = norm(s.title); const a = norm(s.artist);
    const sc = t.startsWith(q) ? 0 : wordStarts(t, q) ? 1 : a.startsWith(q) ? 2 : wordStarts(a, q) ? 3 : (t.includes(q) || a.includes(q)) ? 4 : -1;
    if (sc >= 0) scored.push([sc, scored.length, s]);
  }
  return scored.sort((x, y) => x[0] - y[0] || x[1] - y[1]).map((r) => r[2]);
}

function sugList() {
  const raw = document.getElementById('q').value.trim(); const q = norm(raw);
  const tok = ++sugTok; clearTimeout(sugTimer);
  if (!q) return showSugs([]);
  const local = localMatches(q);
  showSugs(local);
  const sparse = new Set(local.map((s) => norm(s.title + '|' + s.artist))).size < 4;
  if (S.kind !== 'spotify' || !S.src.searchSongs || !sparse || q.length < 3) return;
  sugTimer = setTimeout(async () => {
    try {
      const res = await S.src.searchSongs(raw);
      if (tok === sugTok) showSugs([...local, ...res]);
    } catch { /* keep the local suggestions */ }
  }, 260);
}

// ---------- calibration: press when you first hear the song ----------
const C = { on: false, list: [], i: 0, state: 'idle', tok: 0, timer: 0 };

function calibrate() {
  S.src.activate();
  C.list = [...S.pool].sort((a, b) => (S.src.getOffset(a) !== null) - (S.src.getOffset(b) !== null));
  C.i = 0; C.on = true; showCalib();
}

async function showCalib() {
  clearTimeout(C.timer);
  const song = C.list[C.i];
  if (!song) { C.on = false; return home(); }
  const tok = ++C.tok; C.state = 'loading';
  const done = S.pool.filter((s) => S.src.getOffset(s) !== null).length;
  app.innerHTML = `<div class="wrap"><div class="top"><button class="link" data-act="calibstop">← Done</button><span class="pill">Calibrate</span><span class="stat">${done} of ${S.pool.length} set</span></div>
  <div class="card"><div class="big">Press the moment you hear sound</div><h2>${esc(song.title)}</h2><p>${esc(song.artist)}</p></div>
  <div class="stack"><button class="play" id="heard" data-act="heard" disabled>Loading…</button>
  <div class="row2"><button class="skip" data-act="calibinstant">Instant start</button><button class="skip" data-act="calibskip">Skip song</button></div></div>
  <p class="note" style="margin-top:14px">Tip: press the space bar instead of clicking. After each press a one-second check clip plays from the start time you set.</p></div>`;
  try { await S.src.calibStart(song); } catch (e) {
    if (tok !== C.tok) return;
    return void (app.querySelector('.stack').insertAdjacentHTML('beforebegin', `<div class="errbox">${esc(e.message || e)}</div>`));
  }
  if (tok !== C.tok) return;
  C.state = 'listening';
  const btn = document.getElementById('heard'); if (btn) { btn.disabled = false; btn.textContent = 'I hear it!'; }
  C.timer = setTimeout(() => {   // nothing heard for a long time: stop and let them skip
    if (tok !== C.tok || C.state !== 'listening') return;
    C.state = 'idle'; S.src.stop();
    const b = document.getElementById('heard'); if (b) { b.disabled = true; b.textContent = 'Very quiet start. Skip this one.'; }
  }, 15000);
}

async function calibHeard() {
  if (!C.on || C.state !== 'listening') return;
  C.state = 'saving'; clearTimeout(C.timer);
  const song = C.list[C.i];
  const pos = await S.src.position();
  const ms = S.src.setOffset(song, Math.max(0, pos - REACTION_MS));
  S.src.stop();
  const b = document.getElementById('heard'); if (b) { b.disabled = true; b.textContent = `Saved ${(ms / 1000).toFixed(2)}s · checking…`; }
  try { await S.src.play(song, 'intro', 1); } catch { /* the check clip is optional */ }
  if (!C.on) return;
  C.i++; showCalib();
}

function calibNext(ms) {
  if (!C.on) return;
  C.tok++; clearTimeout(C.timer); S.src.stop();
  if (ms !== undefined) S.src.setOffset(C.list[C.i], ms);
  C.i++; showCalib();
}

function calibStop() { C.on = false; C.tok++; clearTimeout(C.timer); S.src.stop(); home(); }

// ---------- admin tools (private): open the page with #admin ----------
const ADMIN = () => /admin|measure|autocal/.test(location.hash);

function libraryScreen() {
  const waiting = S.pool.filter((s) => S.src.getOffset(s) === null);
  const rows = waiting.slice(0, 60).map((s) => `<div class="rrow"><span>${esc(s.title)} · ${esc(s.artist)}</span><b>${esc(s.added || '')}</b></div>`).join('');
  app.innerHTML = `<div class="wrap"><div class="top"><button class="link" data-act="home">← Back</button><span class="pill">Library</span></div>
  <div class="card"><div class="big">Calibration</div><div class="pts">${S.pool.length - waiting.length}/${S.pool.length}</div><p>songs calibrated · ${waiting.length} waiting</p></div>
  <div class="sect">Waiting to be calibrated</div>
  <div class="res">${rows || '<div class="rrow"><span>Everything is calibrated.</span></div>'}${waiting.length > 60 ? `<div class="rrow"><span>…and ${waiting.length - 60} more</span></div>` : ''}</div>
  <div class="stack"><button class="play sec" data-act="measuremode" ${waiting.length ? '' : 'disabled'}>Auto-measure waiting songs</button><button class="play sec" data-act="calib">Calibrate by hand</button></div>
  <p class="note" style="margin-top:14px">Unattended runs: double-click tools\\calibrate-new.bat. Add songs in extra-songs.csv.</p></div>`;
}

// ---------- auto-measure (private tool) ----------
const M = { on: false, i: 0, list: [], run: 0, stop: false, failed: 0 };

function measureScreen(msg = '', running = false) {
  const n = M.list.length;
  app.innerHTML = `<div class="wrap"><div class="top"><button class="link" data-act="measurestop">← Back</button><span class="pill">Measure song starts</span></div>
  <div class="card"><div class="big">Auto-measure</div><h2>${running ? `${M.i} / ${n}` : `${n} songs to measure`}</h2><p>${esc(msg || 'Plays the first seconds of each song, quietly logging timings.')}</p></div>
  <div class="errbox" style="margin-top:16px">Before you start: run <b>tools\\record-loopback.bat</b> in a separate window, close other sounds (music, notifications), and set your PC volume to about 50-100%. Keep this tab open and in front.</div>
  <div class="stack">${running ? '<button class="play sec" data-act="measurestop">Stop</button>' : `<button class="play" data-act="measurego" ${n ? '' : 'disabled'}>Start measuring (${n} songs)</button>`}</div></div>`;
}

async function startMeasure() {
  S.src.activate(); M.on = true; M.stop = false; M.i = 0; M.failed = 0; M.run = Date.now();
  while (M.i < M.list.length && !M.stop) {
    const song = M.list[M.i];
    measureScreen(`${song.title} · ${song.artist}`, true);
    try { await measureOne(S.src, song, M.run); } catch (e) { M.failed++; console.warn('Measure failed for', song.title, e); }
    M.i++;
  }
  S.src.stop(); M.on = false;
  measureScreen(M.stop ? 'Stopped.' : `Finished. ${M.failed ? M.failed + ' failed. ' : ''}Now stop the recorder (Ctrl+C) and run tools\\analyze-onsets.bat.`);
}

// ---------- spotify setup ----------
async function loadPool() {
  S.loading = true; S.msg = ''; S.pool = []; home();
  try {
    if (S.poolKey === 'hits') {
      S.pool = await S.src.loadHits((d, n) => { const el = document.getElementById('st'); if (el) el.textContent = `Finding the hits on Spotify (first time only)… ${d}/${n}`; });
    } else if (S.poolKey === 'liked') S.pool = await S.src.loadLiked();
    else if (S.poolKey === 'top') S.pool = await S.src.loadTop();
    else if (S.playlistId) S.pool = await S.src.loadPlaylist(S.playlistId);
  } catch (e) { S.msg = 'Could not load songs: ' + (e.message || e); }
  if (!S.pool.length && !S.msg) S.msg = 'No songs found. ' + (S.src.lastRaw || '');
  S.loading = false; home();
}

async function loadPlaylists() {
  try { S.playlists = await S.src.listPlaylists(); } catch (e) { S.playlists = []; S.msg = 'Could not load playlists: ' + (e.message || e); }
  home();
}

async function enterSpotify() {
  S.kind = 'spotify'; S.src = new SpotifySource(); S.player = 'loading'; busy('Connecting to Spotify…');
  try { S.user = await api('/me'); } catch (e) {
    auth.logout(); S.kind = null; S.msg = 'Could not reach Spotify (' + (e.message || e) + '). Please log in again.'; return connect();
  }
  home();
  const playerP = S.src.init().then(() => { S.player = 'ready'; home(); return true; })
    .catch((e) => { S.player = 'error'; S.playerErr = e.message || String(e); home(); return false; });
  const poolP = loadPool();
  if (location.hash === '#autocal') Promise.all([playerP, poolP]).then(([ok]) => autoCal(ok));
}

// Unattended run (started by tools\calibrate-new.bat): measure every uncalibrated song, then report back.
async function autoCal(playerOk) {
  const report = (body) => fetch('/api/autocal-done', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});
  if (!playerOk) return report({ error: 'Spotify player failed: ' + S.playerErr });
  if (!S.pool.length) return report({ error: 'No songs loaded. ' + S.msg });
  M.list = S.pool.filter((s) => S.src.getOffset(s) === null);
  if (!M.list.length) return report({ measured: 0, failed: 0, note: 'Every song is already calibrated.' });
  await startMeasure();
  report({ measured: M.i - M.failed, failed: M.failed, run: M.run, note: M.i < M.list.length ? `Stopped early: ${M.list.length - M.i} songs still to do.` : '' });
}

function enterDemo() {
  S.kind = 'demo'; S.src = new DemoSource(); S.pool = DEMO_SONGS; S.off = new Set(); home();
}

// ---------- events ----------
app.addEventListener('click', (e) => {
  if (e.target.closest('.modal') && !e.target.closest('button')) return;      // clicks inside the pop-up that miss a button
  const lm = e.target.closest('[data-lbm]'); if (lm) { S.lb.mode = lm.dataset.lbm; return leaderboardScreen(); }
  const ln = e.target.closest('[data-lbn]'); if (ln) { S.lb.n = +ln.dataset.lbn; return leaderboardScreen(); }
  const pw = e.target.closest('[data-where]'); if (pw) { S.where = pw.dataset.where; return home(); }
  const pm = e.target.closest('[data-pmode]'); if (pm) { S.pick.mode = pm.dataset.pmode; return home(); }
  const pn = e.target.closest('[data-pn]'); if (pn && !pn.disabled) { S.pick.n = +pn.dataset.pn; return home(); }
  const li = e.target.closest('.sug li'); if (li) return guess(li.dataset.id);
  const pl = e.target.closest('[data-pool]');
  if (pl) {
    S.poolKey = pl.dataset.pool;
    if (S.poolKey === 'playlist') { if (!S.playlists) loadPlaylists(); S.pool = []; return home(); }
    return loadPool();
  }
  const dc = e.target.closest('[data-dec]');
  if (dc) { const d = +dc.dataset.dec; S.off.has(d) ? S.off.delete(d) : S.off.add(d); return home(); }
  const a = e.target.closest('[data-act]'); if (!a) return;
  switch (a.dataset.act) {
    case 'lb': leaderboardScreen(); break;
    case 'lbgame': if (G && LB_LENGTHS.includes(G.total)) S.lb = { mode: G.mode, n: G.total }; leaderboardScreen(); break;
    case 'solo': { if (!S.pick.name) S.pick.name = savedName() || S.user?.display_name || 'Player'; const size = filtered().length; if (S.pick.n > size) S.pick.n = Math.max(...LENGTHS.filter((n) => n <= size), ROUNDS); S.modal = 'solo'; home(); break; }
    case 'team': S.modal = 'team'; home(); break;
    case 'teamoffline': { const size = filtered().length; if (S.pick.n > size) S.pick.n = Math.max(...LENGTHS.filter((n) => n <= size), ROUNDS); S.modal = 'teamsetup'; home(); break; }
    case 'teamko': S.ko = true; S.modal = 'onlinesetup'; home(); break;
    case 'teamonline': { S.ko = false; const size = filtered().length; if (S.pick.n > size) S.pick.n = Math.max(...LENGTHS.filter((n) => n <= size), ROUNDS); S.modal = 'onlinesetup'; home(); break; }
    case 'onlinebegin': {
      S.modal = null; T = null; G = null; stopAudio();
      const pick = (n) => shuffle(filtered()).slice(0, n);
      startOnline({ app, esc, src: S.src, mode: S.pick.mode, songs: pick(S.ko ? 60 : S.pick.n), ko: S.ko, solo: S.ko && S.where === 'screen', name: S.pick.name || savedName(), catalog: S.src.catalog, onExit: home, confetti });
      break;
    }
    case 'onstart': case 'onreplay': case 'onmore': case 'onreveal': case 'onnext': case 'onagain': case 'onexit':
      onlineClick(a.dataset.act, (n) => shuffle(filtered()).slice(0, n)); break;
    case 'padd': S.team.names.push(''); home(); break;
    case 'premove': S.team.names.splice(+a.dataset.i, 1); home(); break;
    case 'teambegin': S.modal = null; startTeam(); break;
    case 'teamgo': teamGo(); break;
    case 'teamnext': teamNext(); break;
    case 'teamagain': { const names = T.players.map((p) => p.name); S.team.names = names; startTeam(); break; }
    case 'closemodal': S.modal = null; home(); break;
    case 'begin': { const { mode, n } = S.pick; S.modal = null; start(mode, n); break; }
    case 'login': auth.login(); break;
    case 'logout': auth.logout(); S.src?.stop(); S.kind = null; S.user = null; S.pool = []; S.msg = ''; connect(); break;
    case 'demo': enterDemo(); break;
    case 'library': libraryScreen(); break;
    case 'measuremode': M.list = S.pool.filter((s) => S.src.getOffset(s) === null); measureScreen(); break;
    case 'measurego': startMeasure(); break;
    case 'measurestop': M.stop = true; if (!M.on) home(); break;
    case 'calib': calibrate(); break;
    case 'calibstop': calibStop(); break;
    case 'heard': calibHeard(); break;
    case 'calibinstant': calibNext(0); break;
    case 'calibskip': calibNext(); break;
    case 'home': if (T && !T.done && !confirm('Leave the team game? Scores so far will be lost.')) break; home(); break;
    case 'play': playClip(STEPS[G.step]); break;
    case 'full': playReveal(); break;
    case 'skip': advance('', true); break;
    case 'giveup': finish(0); break;
    case 'next': next(); break;
    case 'again': start(G.mode, G.total); break;
    case 'retry': G.error = ''; if (G.phase === 'guess') beginRound(); else game(); break;
  }
});
app.addEventListener('change', (e) => {
  if (e.target.id === 'pl') { S.playlistId = e.target.value; if (S.playlistId) loadPool(); else { S.pool = []; home(); } }
});
app.addEventListener('input', (e) => {
  if (e.target.id === 'q') sugList();
  if (e.target.dataset?.pname !== undefined) S.team.names[+e.target.dataset.pname] = e.target.value;
  if (e.target.dataset?.sname !== undefined) { S.pick.name = e.target.value; try { localStorage.setItem('blip-name', e.target.value); } catch { /* storage unavailable */ } }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && S.modal) { S.modal = null; home(); }
  if (C.on && e.code === 'Space' && !e.repeat) { e.preventDefault(); calibHeard(); }
});
app.addEventListener('keydown', (e) => {
  if (e.target.id !== 'q') return;
  const items = [...document.querySelectorAll('#sug li')]; if (!items.length) return;
  let i = items.findIndex((x) => x.classList.contains('act'));
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[i]?.classList.remove('act'); i = (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; items[i].classList.add('act'); }
  else if (e.key === 'Enter') { e.preventDefault(); guess(items[Math.max(i, 0)].dataset.id); }
});

// ---------- boot ----------
sfx.menuMusic();
(async function boot() {
  if (location.hostname === 'localhost') { location.replace(location.href.replace('localhost', '127.0.0.1')); return; }
  const cb = await auth.handleCallback();
  if (cb?.error) S.msg = 'Spotify login did not finish: ' + cb.error;
  if (auth.isLoggedIn()) enterSpotify();
  else {
    connect();
    if (location.hash === '#autocal') fetch('/api/autocal-done', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Not logged in to Spotify in this browser profile. Run tools\\calibrate-new.bat --setup first.' }) }).catch(() => {});
  }
})();
