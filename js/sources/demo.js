// Demo audio source: simple public-domain tunes played by a synth. No Spotify needed.
const NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const midi = (n) => { const m = /^([A-G])(#?)(\d)$/.exec(n); return 12 * (+m[3] + 1) + NOTE[m[1]] + (m[2] ? 1 : 0); };
function parse(str) {
  let t = 0;
  const notes = str.trim().split(/\s+/).map((k) => {
    const [n, d] = k.split('/');
    const o = { f: n === 'R' ? 0 : 440 * 2 ** ((midi(n) - 69) / 12), s: t, d: +d };
    t += +d;
    return o;
  });
  return { notes, total: t };
}

const RAW = [
  ['Twinkle Twinkle Little Star', 'Traditional', 100, 14, 'C4/1 C4/1 G4/1 G4/1 A4/1 A4/1 G4/2 F4/1 F4/1 E4/1 E4/1 D4/1 D4/1 C4/2 G4/1 G4/1 F4/1 F4/1 E4/1 E4/1 D4/2 G4/1 G4/1 F4/1 F4/1 E4/1 E4/1 D4/2'],
  ['Ode to Joy', 'Beethoven', 110, 8, 'E4/1 E4/1 F4/1 G4/1 G4/1 F4/1 E4/1 D4/1 C4/1 C4/1 D4/1 E4/1 E4/1.5 D4/.5 D4/2 E4/1 E4/1 F4/1 G4/1 G4/1 F4/1 E4/1 D4/1 C4/1 C4/1 D4/1 E4/1 D4/1.5 C4/.5 C4/2'],
  ['Jingle Bells', 'Pierpont', 140, 16, 'E4/1 E4/1 E4/2 E4/1 E4/1 E4/2 E4/1 G4/1 C4/1.5 D4/.5 E4/4 F4/1 F4/1 F4/1.5 F4/.5 F4/1 E4/1 E4/1 E4/.5 E4/.5 E4/1 D4/1 D4/1 E4/1 D4/2 G4/2'],
  ['Happy Birthday', 'Traditional', 110, 12, 'G4/.75 G4/.25 A4/1 G4/1 C5/1 B4/2 G4/.75 G4/.25 A4/1 G4/1 D5/1 C5/2 G4/.75 G4/.25 G5/1 E5/1 C5/1 B4/1 A4/1 F5/.75 F5/.25 E5/1 C5/1 D5/1 C5/2'],
  ['Frère Jacques', 'Traditional', 120, 8, 'C4/1 D4/1 E4/1 C4/1 C4/1 D4/1 E4/1 C4/1 E4/1 F4/1 G4/2 E4/1 F4/1 G4/2 G4/.5 A4/.5 G4/.5 F4/.5 E4/1 C4/1 G4/.5 A4/.5 G4/.5 F4/.5 E4/1 C4/1 C4/1 G3/1 C4/2 C4/1 G3/1 C4/2'],
  ['Mary Had a Little Lamb', 'Traditional', 120, 8, 'E4/1 D4/1 C4/1 D4/1 E4/1 E4/1 E4/2 D4/1 D4/1 D4/2 E4/1 G4/1 G4/2 E4/1 D4/1 C4/1 D4/1 E4/1 E4/1 E4/1 E4/1 D4/1 D4/1 E4/1 D4/1 C4/4'],
  ['Row, Row, Row Your Boat', 'Traditional', 110, 8, 'C4/1 C4/1 C4/.75 D4/.25 E4/1 E4/.75 D4/.25 E4/.75 F4/.25 G4/2 C5/.33 C5/.33 C5/.34 G4/.33 G4/.33 G4/.34 E4/.33 E4/.33 E4/.34 C4/.33 C4/.33 C4/.34 G4/.75 F4/.25 E4/.75 D4/.25 C4/2'],
  ['Amazing Grace', 'Newton', 85, 9, 'G4/1 C5/2 E5/.5 C5/.5 E5/2 D5/1 C5/2 A4/1 G4/2 G4/1 C5/2 E5/.5 C5/.5 E5/2 D5/1 G5/3 E5/1 G5/2 G5/.5 E5/.5 G5/2 E5/1 C5/2 A4/1 G4/2 G4/1 C5/2 E5/.5 C5/.5 E5/2 D5/1 C5/3'],
  ['Für Elise', 'Beethoven', 135, 11, 'E5/.5 D#5/.5 E5/.5 D#5/.5 E5/.5 B4/.5 D5/.5 C5/.5 A4/1.5 R/.5 C4/.5 E4/.5 A4/.5 B4/1.5 R/.5 E4/.5 G#4/.5 B4/.5 C5/1.5 R/.5 E4/.5 E5/.5 D#5/.5 E5/.5 D#5/.5 E5/.5 B4/.5 D5/.5 C5/.5 A4/1.5 R/.5 C4/.5 E4/.5 A4/.5 B4/1.5 R/.5 E4/.5 C5/.5 B4/.5 A4/2'],
  ['Greensleeves', 'Traditional', 150, 8, 'A4/.5 C5/1 D5/.5 E5/.75 F5/.25 E5/.5 D5/1 B4/.5 G4/.75 A4/.25 B4/.5 C5/1 A4/.5 A4/.75 G#4/.25 A4/.5 B4/1 G#4/.5 E4/1.5 A4/.5 C5/1 D5/.5 E5/.75 F5/.25 E5/.5 D5/1 B4/.5 G4/.75 A4/.25 B4/.5 C5/.75 B4/.25 A4/.5 G#4/.75 F#4/.25 G#4/.5 A4/2.5'],
  ['Yankee Doodle', 'Traditional', 130, 12, 'C4/1 C4/1 D4/1 E4/1 C4/1 E4/1 D4/1 G3/1 C4/1 C4/1 D4/1 E4/1 C4/2 B3/2 C4/1 C4/1 D4/1 E4/1 F4/1 E4/1 D4/1 C4/1 B3/1 G3/1 A3/1 B3/1 C4/2 C4/2'],
  ['When the Saints Go Marching In', 'Traditional', 120, 12, 'C4/1 E4/1 F4/1 G4/4 C4/1 E4/1 F4/1 G4/4 C4/1 E4/1 F4/1 G4/2 E4/2 C4/2 E4/2 D4/6'],
  ['Old MacDonald Had a Farm', 'Traditional', 130, 4, 'C4/1 C4/1 C4/1 G3/1 A3/1 A3/1 G3/2 E4/1 E4/1 D4/1 D4/1 C4/4'],
  ['London Bridge Is Falling Down', 'Traditional', 120, 8, 'G4/1.5 A4/.5 G4/1 F4/1 E4/1 F4/1 G4/2 D4/1 E4/1 F4/2 E4/1 F4/1 G4/2 G4/1.5 A4/.5 G4/1 F4/1 E4/1 F4/1 G4/2 D4/2 G4/2 E4/1 C4/3'],
  ['Joy to the World', 'Handel', 120, 6, 'C5/1.5 B4/.5 A4/1 G4/1.5 F4/.5 E4/1 D4/1 C4/2 G4/1 A4/2 A4/1 B4/2 B4/1 C5/3'],
];

export const DEMO_SONGS = RAW.map(([title, artist, bpm, hook, seq], i) => ({
  id: 'demo' + i, title, artist, bpm, hook, year: null, p: parse(seq),
}));

export class DemoSource {
  kind = 'demo';
  ctx = null;
  cur = null;

  async cue() {}

  // Reveal music: the recognisable part of the tune, for a while.
  playOpen(song) {
    const done = this.play(song, 'preview', 20);
    document.body.classList.add('party');
    const mine = this.cur;
    return done.then(() => { if (this.cur === mine) document.body.classList.remove('party'); });
  }

  stop() {
    document.body.classList.remove('party');
    if (!this.cur) return;
    this.cur.oscs.forEach((o) => { try { o.stop(); } catch { /* already stopped */ } });
    this.cur.master.disconnect();
    this.cur = null;
  }

  activate() {
    this.ctx = this.ctx || new (window.AudioContext || window.webkitAudioContext)();
    this.ctx.resume();
  }

  play(song, mode, len, onTick) {
    this.stop();
    this.activate();
    const ctx = this.ctx;
    const { notes, total } = song.p;
    const sp = 60 / song.bpm;
    let startBeat = 0;
    if (mode === 'preview') {
      const h = song.hook % total;
      const n = notes.find((x) => x.s >= h - 1e-6 && x.f);
      startBeat = n ? n.s : 0;
    }
    const t0 = ctx.currentTime + 0.06;
    const end = t0 + len;
    const master = ctx.createGain();
    master.gain.value = 0.5;
    master.connect(ctx.destination);
    const oscs = [];
    let done = false;
    for (let l = 0; l < 30 && !done; l++) {
      for (const n of notes) {
        const bs = n.s + l * total - startBeat;
        if (bs < -1e-9) continue;
        const t = t0 + bs * sp;
        if (t >= end - 0.002) { done = true; break; }
        if (!n.f) continue;
        const ne = Math.min(t + n.d * sp * 0.93, end);
        if (ne < t + 0.012) continue;
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'triangle';
        o.frequency.value = n.f;
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(0.8, t + 0.008);
        const rel = Math.max(t + 0.009, ne - 0.03);
        g.gain.setValueAtTime(0.8, rel);
        g.gain.linearRampToValueAtTime(0, ne);
        o.connect(g);
        g.connect(master);
        o.start(t);
        o.stop(ne + 0.01);
        oscs.push(o);
      }
    }
    const me = { oscs, master };
    this.cur = me;
    return new Promise((resolve) => {
      const tick = () => {
        if (this.cur !== me) return resolve();
        const e = Math.min(Math.max(ctx.currentTime - t0, 0), len);
        onTick?.(e);
        if (ctx.currentTime >= end + 0.05) { onTick?.(len); return resolve(); }
        requestAnimationFrame(tick);
      };
      tick();
    });
  }
}
