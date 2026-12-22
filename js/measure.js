// Measuring page logic: plays the first seconds of each song and logs the player's clock.
// A separate recorder script (tools/record_loopback.py) listens to the PC's output loudness.
// Together they let tools/analyze_onsets.py find where each song's sound really begins.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const MEASURE_MS = 4500;   // how long to play each song

export async function measureOne(src, song, run) {
  await src.cue(song, 'calib');                       // loads the song paused at 0:00, silently
  await src.player.setVolume(src.vol);
  const samples = [];                                 // [wallClockMs, playerPositionMs]
  const tResume = Date.now();
  await src.player.resume();
  const end = performance.now() + MEASURE_MS;
  while (performance.now() < end) {
    const s = await src.player.getCurrentState();
    if (s && !s.paused) samples.push([Date.now(), Math.round(s.position)]);
    await sleep(8);
  }
  await src.player.pause();
  const body = { run, id: song.id, title: song.title, artist: song.artist, tResume, samples };
  const r = await fetch('/api/measure', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error('Could not save the measurement (' + r.status + ')');
  return samples.length;
}
