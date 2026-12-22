// Spotify Client ID (public, safe to keep in the code). Never put a client secret here.
export const CLIENT_ID = '1c22ec00486a46c6a8cd1f479536ccba';

export const SCOPES = [
  'streaming',
  'user-read-email',
  'user-read-private',
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-library-read',
  'user-top-read',
  'playlist-read-private',
];

// Game settings
export const STEPS = [0.1, 1, 2, 4, 7, 11, 15];      // clip lengths in seconds
export const PTS = [100, 80, 60, 40, 25, 15, 10];    // points for guessing at each step
export const KO_STEPS = [2, 5, 10, 20];               // knockout clip lengths
export const LOOP_PAUSE_MS = 3000;                     // the clip repeats after this much quiet
export const ROUNDS = 5;

// Library size. Blip uses this many songs from the hits list plus extra-songs.csv, spread evenly across decades.
// Raise it (e.g. 1000, or Infinity for everything) as you add songs and calibrate them.
export const LIBRARY_LIMIT = 300;

// How much of the library each decade gets (relative, they don't have to add up to anything).
// Songs from the "most-streamed" list have no year until Spotify is asked, so they count as key 0
// (mostly recent hits). A decade with too few songs just gives up its share to the others.
// Set every value to 1 for an even spread.
export const DECADE_WEIGHTS = { 1950: 1, 1960: 1, 1970: 2, 1980: 7, 1990: 9, 2000: 11, 2010: 15, 2020: 17, 0: 14 };

// Spotify tuning
export const PREVIEW_PCT = 0.38;   // Preview mode starts this far into the song (we can't find the chorus)
export const PAUSE_LEAD_MS = 50;   // pause slightly early to cover the delay of the pause command
export const INTRO_SKIP_MS = 250;  // Intro mode starts this far in, to skip the usual silence at the start of a track
export const REACTION_MS = 220;    // calibration: subtract this from the moment you press, to allow for reaction time
export const CLIP_LAG_MS = 120;   // extra play time per clip, because sound starts a moment after the player says it has
