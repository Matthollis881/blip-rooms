// Spotify audio source: loads the player's songs and plays precise clips through the Web Playback SDK.
import { getToken } from '../auth.js';
import { api, pages } from '../spotify-api.js';
import { PREVIEW_PCT, PAUSE_LEAD_MS, INTRO_SKIP_MS, CLIP_LAG_MS, LIBRARY_LIMIT, DECADE_WEIGHTS } from '../config.js';
import { HITS, parseCsv, pickLibrary, entryKey } from '../hits.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const plain = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, '').trim();

function loadSdk() {
  return new Promise((resolve, reject) => {
    if (window.Spotify) return resolve();
    window.onSpotifyWebPlaybackSDKReady = resolve;
    const s = document.createElement('script');
    s.src = 'https://sdk.scdn.co/spotify-player.js';
    s.onerror = () => reject(new Error('Could not load the Spotify player'));
    document.head.appendChild(s);
  });
}

// "Song - 2011 Remaster" -> "Song"
const cleanTitle = (t) => String(t)
  .replace(/\s+-\s+(\d{4}\s+)?(remaster(ed)?|mono|stereo|single|radio edit|live|version).*$/i, '')
  .replace(/\s*\((\d{4}\s+)?(remaster(ed)?|feat\.?|with|from|live)[^)]*\)/ig, '')
  .trim();

export function toSong(t) {
  if (!t || t.type !== 'track' || !t.id || t.is_local || !t.duration_ms || t.duration_ms < 30000) return null;
  const year = parseInt((t.album?.release_date || '').slice(0, 4), 10) || null;
  return {
    id: t.id,
    uri: t.uri,
    title: cleanTitle(t.name),
    artist: t.artists?.[0]?.name || '',
    year,
    dur: t.duration_ms,
    cover: t.album?.images?.[0]?.url || t.album?.images?.[1]?.url || '',
  };
}

function dedupe(list) {
  const seen = new Set();
  return list.filter((s) => {
    if (!s) return false;
    const k = (s.title + '|' + s.artist).toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// The victory song on the final screen, started just before its first chorus.
const ANTHEM = ['We Are The Champions', 'Queen'];
const ANTHEM_FROM_MS = 37000;

export class SpotifySource {
  kind = 'spotify';
  player = null;
  deviceId = null;
  cued = null;
  vol = 0.8;
  runId = 0;

  // ----- song pools -----
  // Remember what Spotify sent back, so an empty result can be explained.
  note(items, pick = (i) => i) {
    const first = pick(items[0]);
    this.lastRaw = `Spotify sent ${items.length} items; first track fields: ${first ? Object.keys(first).join(', ') : 'none'}`;
  }

  async loadLiked() {
    const items = await pages('/me/tracks', 300);
    this.note(items, (i) => i?.track);
    return dedupe(items.map((i) => toSong(i.track)));
  }

  async loadTop() {
    const out = [];
    let seen = 0;
    for (const range of ['medium_term', 'long_term', 'short_term']) {
      const items = await pages(`/me/top/tracks?time_range=${range}`, 50);
      seen += items.length;
      if (!this.lastRaw || items.length) this.note(items);
      out.push(...items.map(toSong));
    }
    this.lastRaw = `Spotify sent ${seen} top tracks in total. ` + this.lastRaw;
    return dedupe(out);
  }

  // The saved library (library.json, kept by the local server): which list entries were found on Spotify.
  async readLibrary() {
    // Only a real "no such file" means there is no library yet. A dropped request must never be read as
    // an empty library, or hundreds of songs get looked up on Spotify again.
    let problem;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const r = await fetch('/library.json', { cache: 'no-store' });
        if (r.status === 404) return { entries: {}, songs: {} };
        if (r.ok) { const j = await r.json(); return { entries: j.entries || {}, songs: j.songs || {} }; }
        problem = new Error('library.json: ' + r.status);
      } catch (err) { problem = err; }
      await new Promise((res) => setTimeout(res, 400 * (attempt + 1)));
    }
    throw new Error('Could not read the song library. Is the Blip server running? (' + problem.message + ')');
  }

  // The built-in hits list plus extra-songs.csv, trimmed to LIBRARY_LIMIT. New songs are looked up on
  // Spotify once and saved, so weekly additions only cost a few searches.
  async loadHits(onProgress) {
    let extra = [];
    try { const r = await fetch('/extra-songs.csv', { cache: 'no-store' }); if (r.ok) extra = parseCsv(await r.text()); } catch { /* no extras */ }
    // Everything we know about (not just the songs in the game): used for the guess box suggestions.
    this.catalog = [...HITS, ...extra].map((e) => ({ id: 'x:' + entryKey(e), title: e[0], artist: e[1], year: e[2] || null }));
    const keySet = async (file) => {
      try { const r = await fetch(file, { cache: 'no-store' }); if (r.ok) return new Set((await r.json()).keys || []); } catch { /* none */ }
      return new Set();
    };
    const removed = await keySet('/excluded.json');   // songs ticked "remove" on the song list (songs.html)
    const approved = await keySet('/approved.json');  // songs ticked "add" on the suggestions tab
    const lib = await this.readLibrary();
    const seenKeys = new Set();   // a song can be in both lists: keep the first (the one with a year)
    const catalogue = [...HITS, ...extra].filter((e) => { const k = entryKey(e); if (removed.has(k) || seenKeys.has(k)) return false; seenKeys.add(k); return true; });
    // Once a library exists it only changes when you add or remove songs; nothing is added by itself.
    // (The first ever run has no library yet, so it picks a starting set.)
    const wanted = Object.keys(lib.entries).length
      ? catalogue.filter((e) => approved.has(entryKey(e)) || entryKey(e) in lib.entries)
      : pickLibrary(catalogue, LIBRARY_LIMIT, DECADE_WEIGHTS);
    const todo = wanted.filter((e) => !(entryKey(e) in lib.entries));
    const newEntries = {}; const newSongs = {};
    let next = 0; let done = 0; let failed = 0; let lastErr = null;
    // Save as we go, so a Spotify block or a closed window never loses the songs already found.
    let pendingE = {}; let pendingS = {};
    const save = async () => {
      if (!Object.keys(pendingE).length) return;
      const body = JSON.stringify({ entries: pendingE, songs: pendingS });
      pendingE = {}; pendingS = {};
      try { await fetch('/api/library', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }); } catch { /* library still works for this session */ }
    };
    const worker = async () => {
      while (next < todo.length) {
        const e = todo[next++];
        if (lastErr?.status === 429) return;                  // still refused after all the retries: stop, keep what we have
        try {
          const s = await this.findTrack(e[0], e[1], e[2]);
          newEntries[entryKey(e)] = s ? s.id : null;          // null = searched, not on Spotify
          if (s) newSongs[s.id] = s;
          pendingE[entryKey(e)] = s ? s.id : null; if (s) pendingS[s.id] = s;
          if (Object.keys(pendingE).length >= 10) await save();
        } catch (err) { failed++; lastErr = err; }            // not saved, so it is retried next time
        onProgress?.(++done, todo.length);
        await new Promise((r) => setTimeout(r, 600));
      }
    };
    await worker();   // one at a time, with a short pause: Spotify's limit is easy to hit and slow to clear
    if (todo.length && !Object.keys(newEntries).length && lastErr) throw lastErr;
    if (Object.keys(newEntries).length) {
      try {
        await fetch('/api/library', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entries: newEntries, songs: newSongs }) });
      } catch { /* library still works for this session */ }
    }
    const saved = await this.readLibrary();
    const songs = wanted.map((e) => saved.songs[saved.entries[entryKey(e)]] || newSongs[newEntries[entryKey(e)]]).filter(Boolean);
    this.lastRaw = `Library: ${songs.length} of ${wanted.length} songs found on Spotify (${todo.length} new lookups, ${failed} failed).`;
    return songs;
  }

  // Free-text search of the whole Spotify catalogue, for the guess box (Spotify allows 10 results at most).
  async searchSongs(text) {
    const j = await api(`/search?type=track&limit=10&q=${encodeURIComponent(text)}`);
    return (j?.tracks?.items || []).map(toSong).filter(Boolean);
  }

  async findTrack(title, artist, year) {
    const q = encodeURIComponent(`track:"${title}" artist:"${artist}"`);
    const j = await api(`/search?type=track&limit=5&q=${q}`);
    const items = j?.tracks?.items || [];
    const na = plain(artist);
    const t = items.find((x) => x.artists?.some((a) => { const n = plain(a.name); return n && (n.includes(na) || na.includes(n)); }));
    const s = toSong(t);
    return s ? { ...s, title, artist, year: year || s.year } : null;   // no year in the list: use Spotify's release year
  }

  async listPlaylists() {
    const items = await pages('/me/playlists', 100);
    return items.filter(Boolean).map((p) => ({ id: p.id, name: p.name }));
  }

  async loadPlaylist(id) {
    const items = await pages(`/playlists/${encodeURIComponent(id)}/items`, 300, 50);
    this.note(items, (i) => i?.track || i?.item);
    return dedupe(items.map((i) => toSong(i.track || i.item)));
  }

  // ----- player -----
  async init() {
    await this.loadOffsets();
    await loadSdk();
    this.player = new window.Spotify.Player({
      name: 'Blip',
      getOAuthToken: (cb) => getToken().then(cb),
      volume: this.vol,
    });
    const ready = new Promise((resolve, reject) => {
      this.player.addListener('ready', ({ device_id }) => { this.deviceId = device_id; resolve(); });
      this.player.addListener('initialization_error', ({ message }) => reject(new Error('This browser cannot play Spotify here: ' + message)));
      this.player.addListener('authentication_error', ({ message }) => reject(new Error('Spotify login problem: ' + message)));
      this.player.addListener('account_error', ({ message }) => reject(new Error('Spotify Premium is needed to play songs (' + message + ')')));
      setTimeout(() => reject(new Error('The Spotify player took too long to start')), 20000);
    });
    ready.catch(() => {});
    this.player.addListener('playback_error', ({ message }) => { this.lastError = message; });
    const ok = await this.player.connect();
    if (!ok) throw new Error('Could not connect the Spotify player');
    await ready;
    try { await api('/me/player', { method: 'PUT', body: { device_ids: [this.deviceId], play: false } }); } catch { /* play with device_id works anyway */ }
    this.findAnthem();   // no need to wait for it
  }

  // Must be called from a click so the browser allows audio.
  activate() { this.player?.activateElement?.(); }

  // Per-song start times (ms): where the sound really begins. Saved by the local server in offsets.json.
  shared = {};

  async loadOffsets() {
    try { const r = await fetch('/offsets.json', { cache: 'no-store' }); if (r.ok) this.shared = await r.json(); } catch { /* none yet */ }
    try {   // carry over adjustments made with the earlier skip button
      const old = JSON.parse(localStorage.getItem('blip-offsets')) || {};
      for (const [id, ms] of Object.entries(old)) if (this.shared[id] === undefined) this.shared[id] = INTRO_SKIP_MS + ms;
    } catch { /* nothing to carry over */ }
  }

  getOffset(song) { return this.shared[song.id] ?? null; }

  setOffset(song, ms) {
    ms = Math.max(0, Math.min(Math.round(ms), 15000));
    this.shared[song.id] = ms;
    this.cued = null;
    fetch('/api/offsets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: song.id, ms }) }).catch(() => {});
    return ms;
  }

  // Calibration: play from 0:00 and report the playback position.
  async calibStart(song) {
    await this.cue(song, 'calib');
    ++this.runId;
    await this.player.seek(0);
    await this.player.resume();
  }

  async position() {
    const s = await this.player.getCurrentState();
    return s ? s.position : 0;
  }

  startMs(song, mode) {
    if (mode === 'calib') return 0;
    if (mode === 'anthem') return ANTHEM_FROM_MS;
    if (mode !== 'preview') return this.getOffset(song) ?? INTRO_SKIP_MS;
    const s = Math.floor(song.dur * PREVIEW_PCT);
    return Math.max(0, Math.min(s, song.dur - 17000));
  }

  async waitFor(pred, ms) {
    const end = performance.now() + ms;
    while (performance.now() < end) {
      const s = await this.player.getCurrentState();
      if (pred(s)) return true;
      await sleep(40);
    }
    return false;
  }

  // Load the song and park it, paused, at the clip start (silently).
  async cue(song, mode) {
    this.runId++;
    await this.halting;
    await this.player.pause().catch(() => {});
    const start = this.startMs(song, mode);
    await this.player.setVolume(0);
    try {
      await api(`/me/player/play?device_id=${this.deviceId}`, { method: 'PUT', body: { uris: [song.uri], position_ms: start } });
      const ok = await this.waitFor((s) => s && s.track_window.current_track?.id === song.id && !s.paused, 8000);
      if (!ok) throw new Error(this.lastError || 'Spotify did not start the song. Check that Blip is the active device.');
      await this.player.pause();
      await this.waitFor((s) => s && s.paused, 3000);
      await this.player.seek(start);
      this.cued = { id: song.id, start };
    } finally {
      await this.player.setVolume(this.vol);
    }
  }

  // Play `len` seconds from the clip start. Resolves when the clip ends or is stopped.
  async play(song, mode, len, onTick) {
    await this.halting;
    const start = this.startMs(song, mode);
    if (!this.cued || this.cued.id !== song.id || this.cued.start !== start) await this.cue(song, mode);
    const run = ++this.runId;
    const lenMs = len * 1000 + CLIP_LAG_MS;
    await this.player.seek(start);
    if (run !== this.runId) return;
    await this.player.resume();
    const t0 = performance.now();
    while (run === this.runId) {
      const s = await this.player.getCurrentState();
      if (s && !s.paused) {
        const adv = s.position - start;
        onTick?.(Math.min(Math.max(adv - CLIP_LAG_MS, 0), len * 1000) / 1000);
        if (adv >= lenMs - PAUSE_LEAD_MS) break;
      }
      if (performance.now() - t0 > lenMs + 5000) break;
      await sleep(12);
    }
    if (run === this.runId) {
      await this.player.pause();
      onTick?.(len);
    }
  }

  // Reveal music: play the recognisable part of the song with a gentle fade-in, until stopped.
  async playOpen(song) {
    const log = this.trail = [];
    const mark = (m) => log.push(m);
    mark('start');
    await this.halting;
    mark('stop finished');
    const run = ++this.runId;
    const start = this.startMs(song, 'preview');
    this.cued = null;   // the song moves on; the next clip must re-cue
    await this.player.setVolume(0);
    mark('volume 0');
    // One request that starts this song at this place, whatever the player was doing before. Seeking and resuming
    // the parked clip proved unreliable when the answer arrived while a clip was still playing.
    await api(`/me/player/play?device_id=${this.deviceId}`, { method: 'PUT', body: { uris: [song.uri], position_ms: start } });
    mark('play sent');
    if (run !== this.runId) { mark('cancelled before it started'); return void this.player.pause().catch(() => {}); }
    const heard = await this.waitFor((s) => s && !s.paused && s.track_window.current_track?.id === song.id, 4000);
    if (run !== this.runId) { mark('cancelled while loading'); return; }
    if (!heard) { mark('never started'); throw new Error(this.lastError || 'Spotify would not play the song. Press Next song, or try again.'); }
    mark('playing');
    // Note anything that pauses the player from here on, and which function asked for it.
    const realPause = this.player.pause.bind(this.player);
    this.player.pause = (...a) => {
      const who = (new Error().stack || '').split('\n').slice(2, 5).map((l) => (l.match(/at (?:async )?([\w.<>]+)/) || [, '?'])[1]).join('<');
      mark('PAUSE asked by ' + who);
      return realPause(...a);
    };
    setTimeout(() => { this.player.pause = realPause; }, 6000);
    document.body.classList.add('party');
    for (let i = 1; i <= 8 && run === this.runId; i++) {
      await this.player.setVolume(this.vol * i / 8);
      await sleep(140);
    }
    mark(run === this.runId ? 'faded in' : 'cut off during fade');
    await sleep(2500);
    const s = await this.player.getCurrentState().catch(() => null);
    mark('after 3s: ' + (s ? (s.paused ? 'PAUSED' : 'playing') + ', volume ' + Math.round((await this.player.getVolume().catch(() => -1)) * 100) + '%' : 'no player state'));
  }
  // Look the victory song up ahead of time, so nothing has to be searched for on the final screen.
  async findAnthem() {
    try { this.anthem = this.anthem || await this.findTrack(ANTHEM[0], ANTHEM[1]); } catch { /* tried again when it is needed */ }
    return this.anthem;
  }

  // Play the victory song until something else stops the audio. One request starts it at the right place;
  // there is no loading it silently first, which is what made it slow.
  async playAnthem() {
    const asked = this.stops = (this.stops || 0);
    const song = this.anthem || await this.findAnthem();
    if (!song) throw new Error('Victory song not found on Spotify');
    if (asked !== this.stops) return;      // already left the screen
    ++this.runId;
    this.cued = null;
    await this.halting;
    await this.player.setVolume(this.vol);
    await api(`/me/player/play?device_id=${this.deviceId}`, { method: 'PUT', body: { uris: [song.uri], position_ms: ANTHEM_FROM_MS } });
    if (asked !== this.stops) return void this.player.pause();
    document.body.classList.add('party');
  }
  stop() {
    this.stops = (this.stops || 0) + 1;
    document.body.classList.remove('party');
    this.runId++;
    const p = this.player;
    if (!p) return;
    // Whatever plays next waits for this to finish, or its pause could land after the next song has started.
    this.halting = Promise.race([
      Promise.resolve(p.pause()).catch(() => {}).then(() => p.setVolume(this.vol)).catch(() => {}),
      sleep(1500),     // never let a slow answer from Spotify hold up the next song
    ]);
  }
}
