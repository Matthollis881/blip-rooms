// Right and wrong answer sounds, made on the spot so there are no sound files to load.
let ctx = null;

let band = null;   // the fanfare has its own volume control so it can be cut off early

function note(freq, at, len, type, volume, slideTo, out) {
  const t = ctx.currentTime + at;
  const osc = ctx.createOscillator(), gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (slideTo) osc.frequency.linearRampToValueAtTime(slideTo, t + len);
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(volume, t + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.001, t + len);
  osc.connect(gain).connect(out || ctx.destination);
  osc.start(t);
  osc.stop(t + len + 0.02);
}

function start() {
  try { ctx = ctx || new (window.AudioContext || window.webkitAudioContext)(); ctx.resume(); return true; } catch { return false; }
}

// A bright rising chime.
export function right() {
  if (!start()) return;
  [659, 880, 1319].forEach((f, i) => note(f, i * 0.09, 0.3, 'triangle', 0.3));
}

// A low falling buzz.
export function wrong() {
  if (!start()) return;
  note(196, 0, 0.18, 'sawtooth', 0.16, 165);
  note(147, 0.19, 0.34, 'sawtooth', 0.16, 98);
}

// Victory music for the final screen: a short original piece for brass, strings, drums and a cheering crowd,
// all built here with a concert-hall echo, so there are still no sound files to load.
const hz = (n) => 440 * 2 ** ((n - 69) / 12);   // n is a MIDI note number (60 = middle C)

export function orchestra(ac) {
  const out = ac.createGain();
  const comp = ac.createDynamicsCompressor();
  out.connect(comp).connect(ac.destination);
  // The hall: two seconds of fading noise used as an echo.
  const hall = ac.createConvolver(), wet = ac.createGain();
  const ir = ac.createBuffer(2, ac.sampleRate * 2, ac.sampleRate);
  for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3; }
  hall.buffer = ir;
  wet.gain.value = 0.3;
  hall.connect(wet).connect(out);
  const dry = ac.createGain();
  dry.connect(out); dry.connect(hall);

  const hiss = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
  const h = hiss.getChannelData(0); for (let i = 0; i < h.length; i++) h[i] = Math.random() * 2 - 1;
  const t0 = ac.currentTime + 0.05;

  const env = (at, attack, len, peak, release) => {
    const g = ac.createGain();
    g.gain.setValueAtTime(0, t0 + at);
    g.gain.linearRampToValueAtTime(peak, t0 + at + attack);
    g.gain.linearRampToValueAtTime(peak * 0.75, t0 + at + Math.max(len, attack + 0.01));
    g.gain.linearRampToValueAtTime(0, t0 + at + len + release);
    return g;
  };
  const filter = (type, freq, q = 0.7) => { const f = ac.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; return f; };

  // Several slightly out-of-tune players on each note is what makes it sound like a section.
  const section = (n, at, len, peak, attack, bright, release) => {
    const low = filter('lowpass', 500);
    low.frequency.setValueAtTime(500, t0 + at);
    low.frequency.linearRampToValueAtTime(bright, t0 + at + attack * 1.5);
    low.frequency.linearRampToValueAtTime(bright * 0.6, t0 + at + len + release);
    const g = env(at, attack, len, peak, release);
    low.connect(g).connect(dry);
    const vib = ac.createOscillator(), depth = ac.createGain();
    vib.frequency.value = 5.2; depth.gain.value = hz(n) * 0.004;
    vib.connect(depth); vib.start(t0 + at); vib.stop(t0 + at + len + release);
    [-9, 0, 8].forEach((cents) => {
      const o = ac.createOscillator();
      o.type = 'sawtooth'; o.frequency.value = hz(n); o.detune.value = cents;
      depth.connect(o.frequency);
      o.connect(low); o.start(t0 + at); o.stop(t0 + at + len + release);
    });
  };
  const brass = (n, at, len, peak = 0.09) => section(n, at, len, peak, 0.05, 2600, 0.18);
  const strings = (n, at, len, peak = 0.028) => section(n, at, len, peak, 0.35, 1800, 0.6);

  const noise = (at, len, peak, type, freq, attack = 0.005, q = 0.7) => {
    const s = ac.createBufferSource(); s.buffer = hiss; s.loop = true;
    const g = ac.createGain();
    g.gain.setValueAtTime(0, t0 + at);
    g.gain.linearRampToValueAtTime(peak, t0 + at + attack);
    g.gain.exponentialRampToValueAtTime(0.0005, t0 + at + len);
    s.connect(filter(type, freq, q)).connect(g).connect(dry);
    s.start(t0 + at, Math.random()); s.stop(t0 + at + len + 0.05);
  };
  const timpani = (n, at, peak = 0.5) => {
    const o = ac.createOscillator();
    o.frequency.setValueAtTime(hz(n) * 1.3, t0 + at);
    o.frequency.exponentialRampToValueAtTime(hz(n), t0 + at + 0.09);
    const g = env(at, 0.005, 0.1, peak, 0.9);
    o.connect(g).connect(dry); o.start(t0 + at); o.stop(t0 + at + 1.1);
    noise(at, 0.18, peak * 0.3, 'lowpass', 380);
  };
  const crash = (at, peak = 0.22) => noise(at, 2.6, peak, 'highpass', 4200);

  // Drum roll building into the first chord
  for (let i = 0; i < 16; i++) noise(i * 0.055, 0.09, 0.03 + i * 0.01, 'bandpass', 1900, 0.004, 0.9);
  const b = 0.5;          // one beat, in seconds
  const start = 0.9;
  const at = (beat) => start + beat * b;
  // Trumpets: the tune
  [[67, 0, 0.3], [67, 0.33, 0.3], [67, 0.66, 0.3], [72, 1, 1.8], [67, 3, 0.9], [76, 4, 1.4], [74, 5.5, 0.45], [72, 6, 0.9], [77, 7, 0.9],
    [76, 8, 0.9], [74, 9, 0.9], [79, 10, 4.5]].forEach(([n, a, l]) => brass(n, at(a), l * b));
  // Horns and trombones underneath
  [[[60, 64], 1, 2.8], [[60, 64], 4, 2.8], [[65, 69], 7, 0.9], [[64, 67], 8, 0.9], [[65, 67, 71], 9, 0.9], [[60, 64, 67, 72], 10, 4.5]]
    .forEach(([ns, a, l]) => ns.forEach((n) => brass(n, at(a), l * b, 0.045)));
  // Strings and bass
  [[[48, 55, 64, 76], 1, 2.9], [[45, 57, 64, 72], 4, 2.9], [[41, 57, 65, 77], 7, 0.9], [[43, 55, 64, 76], 8, 0.9], [[43, 55, 65, 74], 9, 0.9],
    [[36, 48, 55, 64, 72, 84], 10, 4.8]].forEach(([ns, a, l]) => ns.forEach((n) => strings(n, at(a), l * b)));
  [[36, 1], [43, 3], [45, 4], [41, 7], [43, 8], [43, 9], [36, 10]].forEach(([n, a]) => timpani(n, at(a)));
  crash(at(1)); crash(at(10), 0.3);
  for (let i = 0; i < 9; i++) timpani(36, at(10.25 + i * 0.25), 0.1 + i * 0.03);
  timpani(36, at(12.75), 0.55); crash(at(12.75), 0.2);

  // The crowd: a swelling roar with clapping
  noise(at(10), 4.5, 0.12, 'bandpass', 900, 1.1, 0.5);
  noise(at(10.4), 4, 0.06, 'bandpass', 2400, 1.3, 0.8);
  for (let i = 0; i < 420; i++) {
    const when = at(10) + Math.random() ** 0.8 * 4;
    noise(when, 0.03 + Math.random() * 0.02, 0.02 + Math.random() * 0.05, 'bandpass', 1100 + Math.random() * 1800, 0.002, 1.2);
  }
  return out;
}

// With Spotify connected the real record plays; demo mode, or any trouble, gets the orchestral piece.
export function victory(source) {
  hush();
  const fallback = () => { if (start()) band = orchestra(ctx); };
  if (!source?.playAnthem) return fallback();
  source.playAnthem().catch((e) => { console.warn('Victory song failed:', e); fallback(); });
}

export function hush() {
  band?.disconnect();
  band = null;
}

// ---------- title screen and lobby music ----------
// An upbeat loop at 124 beats a minute (Am, F, C, G): kick on every beat, claps, hi-hats, a driving bass, bright chord
// stabs and a sparkling arpeggio with an echo. It plays whenever the title screen, the menu or an online lobby is
// showing, and fades out when a game starts.
const CHORDS = [
  { bass: 45, tones: [57, 60, 64] },   // Am
  { bass: 41, tones: [57, 60, 65] },   // F
  { bass: 48, tones: [55, 60, 64] },   // C
  { bass: 43, tones: [55, 59, 62] },   // G
];
const BEAT = 60 / 124, EIGHTH = BEAT / 2;
const ARP = [0, 1, 2, 1, 2, 1, 0, 1];
const BASS_STEPS = [1, 0.55, 0.8, 0.55, 1, 0.55, 0.8, 0.7];     // how hard each eighth note is played
let menu = null;          // the running music: its volume control, timer and where it has scheduled up to
let muted = false;
let noise = null;
try { muted = localStorage.getItem('blip-music-off') === '1'; } catch { /* storage blocked */ }

function tone(freq, t, len, type, volume, out, attack = 0.01, cutoff = 0) {
  const osc = ctx.createOscillator(), gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.linearRampToValueAtTime(volume, t + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + len);
  let end = gain;
  if (cutoff) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = cutoff; osc.connect(f).connect(gain); } else osc.connect(gain);
  end.connect(out);
  osc.start(t);
  osc.stop(t + len + 0.05);
}

function kick(t, out) {
  const osc = ctx.createOscillator(), gain = ctx.createGain();
  osc.frequency.setValueAtTime(160, t);
  osc.frequency.exponentialRampToValueAtTime(42, t + 0.13);
  gain.gain.setValueAtTime(0.95, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
  osc.connect(gain).connect(out);
  osc.start(t); osc.stop(t + 0.35);
}

function hiss(t, len, volume, freq, kind, out) {
  noise = noise || (() => {
    const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  })();
  const src = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
  src.buffer = noise; src.loop = true;
  filter.type = kind; filter.frequency.value = freq; filter.Q.value = kind === 'bandpass' ? 0.9 : 0.5;
  gain.gain.setValueAtTime(volume, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + len);
  src.connect(filter).connect(gain).connect(out);
  src.start(t, Math.random()); src.stop(t + len + 0.02);
}

function scheduleBar(m, index) {
  const chord = CHORDS[index % CHORDS.length], t0 = m.next;
  for (let beat = 0; beat < 4; beat++) {
    const t = t0 + beat * BEAT;
    kick(t, m.out);
    if (beat % 2 === 1) hiss(t, 0.22, 0.34, 1900, 'bandpass', m.out);          // clap on 2 and 4
    hiss(t + EIGHTH, 0.05, 0.13, 7500, 'highpass', m.out);                      // open hat between the beats
    hiss(t, 0.03, 0.05, 8500, 'highpass', m.out);
  }
  for (let i = 0; i < 8; i++) {
    const t = t0 + i * EIGHTH;
    const octave = i === 3 || i === 7 ? 12 : 0;
    tone(hz(chord.bass + octave), t, EIGHTH * 0.9, 'sawtooth', 0.2 * BASS_STEPS[i], m.out, 0.008, 420);
    tone(hz(chord.tones[ARP[i] % 3] + 12), t, 0.5, 'triangle', 0.075, m.send, 0.005);
    tone(hz(chord.tones[(ARP[i] + 1) % 3] + 24), t + EIGHTH * 0.5, 0.25, 'sine', 0.03, m.send, 0.005);
  }
  for (const step of [0, 3, 6]) {                                              // chord stabs on a push rhythm
    for (const n of chord.tones) tone(hz(n + 12), t0 + step * EIGHTH, EIGHTH * 1.4, 'sawtooth', 0.04, m.send, 0.006, 2600);
  }
  m.next += BEAT * 4;
}

function startMenu() {
  if (menu || !start() || ctx.state !== 'running') return;
  const out = ctx.createGain(), send = ctx.createGain(), delay = ctx.createDelay(1), feedback = ctx.createGain();
  const comp = ctx.createDynamicsCompressor();      // keeps the drums punchy without clipping
  comp.threshold.value = -16; comp.ratio.value = 4; comp.attack.value = 0.005; comp.release.value = 0.15;
  delay.delayTime.value = EIGHTH * 1.5; feedback.gain.value = 0.3;
  send.connect(out); send.connect(delay); delay.connect(feedback).connect(delay); delay.connect(out);
  out.connect(comp).connect(ctx.destination);
  out.gain.setValueAtTime(0.0001, ctx.currentTime);
  out.gain.linearRampToValueAtTime(0.85, ctx.currentTime + 1.2);
  const m = menu = { out, send, filter: comp, next: ctx.currentTime + 0.1, bar: 0, timer: 0 };
  m.timer = setInterval(() => { while (m.next < ctx.currentTime + 1) scheduleBar(m, m.bar++); }, 200);
}
function stopMenu() {
  const m = menu; menu = null;
  if (!m) return;
  clearInterval(m.timer);
  m.out.gain.cancelScheduledValues(ctx.currentTime);
  m.out.gain.setValueAtTime(m.out.gain.value, ctx.currentTime);
  m.out.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + 0.6);
  setTimeout(() => { try { m.filter.disconnect(); m.out.disconnect(); } catch { /* already gone */ } }, 900);
}

// Call once. Watches which screen is showing and starts or stops the music to suit.
export function menuMusic() {
  const button = document.createElement('button');
  button.id = 'musicbtn'; button.type = 'button';
  button.addEventListener('click', () => {
    muted = !muted;
    try { localStorage.setItem('blip-music-off', muted ? '1' : '0'); } catch { /* ignore */ }
    check();
  });
  document.body.appendChild(button);
  const check = () => {
    const onMenu = !!document.querySelector('.logo, #onstart');
    button.hidden = !onMenu;
    const waiting = onMenu && !muted && (!ctx || ctx.state !== 'running');   // no click or tap yet, so the browser is holding the sound back
    button.textContent = waiting ? '\u266A Tap for music' : muted ? '\u266A\u0338' : '\u266A';
    button.title = muted ? 'Turn the music on' : 'Turn the music off';
    button.classList.toggle('off', muted);
    button.classList.toggle('wait', waiting);
    if (onMenu && !muted) startMenu(); else stopMenu();
  };
  // Browsers only allow sound after a click or key press, so the music begins with the first one.
  // Phones and tablets only count a finished tap (touchend or click), so listen for all of them, and play a
  // silent blip inside the tap, which is what unlocks sound on iPhones and iPads.
  const unlock = () => {
    if (start() && !unlock.done) {
      try { const s = ctx.createBufferSource(); s.buffer = ctx.createBuffer(1, 1, 22050); s.connect(ctx.destination); s.start(0); unlock.done = true; } catch { /* fine */ }
    }
    check();
  };
  for (const ev of ['pointerdown', 'touchend', 'click', 'keydown']) addEventListener(ev, () => { if (ctx?.state !== 'running') unlock(); }, { capture: true });
  setInterval(check, 400);
  check();
}