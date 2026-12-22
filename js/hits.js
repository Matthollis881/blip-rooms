// Blip hits: a hand-picked list of well-known songs [title, artist, original release year].
// Blip looks each one up on Spotify the first time and remembers the result.
export const entryKey = (e) => (String(e[0]) + '|' + String(e[1])).toLowerCase();

// Read extra-songs.csv: one song per line as  title,artist,year  (quotes allowed). Lines starting with # are ignored.
export function parseCsv(text) {
  const out = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const cells = []; let cur = ''; let q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
      else if (c === ',' && !q) { cells.push(cur.trim()); cur = ''; }
      else cur += c;
    }
    cells.push(cur.trim());
    if (cells[0].toLowerCase() === 'title') continue;          // header row
    const year = parseInt(cells[2], 10);
    if (cells[0] && cells[1]) out.push([cells[0], cells[1], Number.isFinite(year) ? year : 0]);
  }
  return out;
}

// Choose up to `limit` songs. Without weights the decades take turns (an even mix). With weights
// (decade -> relative share) each decade gets a share in proportion; a decade with too few songs
// hands its unused share to the others. Within a decade, earlier songs in the list come first.
export function pickLibrary(entries, limit, weights = null) {
  const seen = new Set(); const groups = new Map();
  for (const e of entries) {
    const k = entryKey(e); if (seen.has(k)) continue; seen.add(k);
    const d = e[2] ? Math.floor(e[2] / 10) * 10 : 0;
    if (!groups.has(d)) groups.set(d, []);
    groups.get(d).push(e);
  }
  const keys = [...groups.keys()].sort((a, b) => a - b);
  if (!weights) {
    const lists = keys.map((k) => groups.get(k)); const out = [];
    for (let i = 0; lists.some((l) => i < l.length) && out.length < limit; i++) {
      for (const l of lists) if (i < l.length && out.length < limit) out.push(l[i]);
    }
    return out;
  }
  const w = (k) => Math.max(weights[k] ?? 1, 0.0001);
  const quota = new Map(); let active = [...keys]; let left = limit;
  for (let again = true; again;) {          // fix any decade that is smaller than its share, then re-share
    again = false;
    const tw = active.reduce((s, k) => s + w(k), 0);
    for (const k of active) {
      if (groups.get(k).length <= left * w(k) / tw) { quota.set(k, groups.get(k).length); left -= groups.get(k).length; active = active.filter((x) => x !== k); again = true; break; }
    }
  }
  const tw = active.reduce((s, k) => s + w(k), 0);
  const shares = active.map((k) => ({ k, exact: left * w(k) / tw }));
  shares.forEach((s) => quota.set(s.k, Math.floor(s.exact)));
  let rest = left - shares.reduce((s, x) => s + Math.floor(x.exact), 0);
  for (const s of shares.sort((a, b) => (b.exact % 1) - (a.exact % 1))) { if (rest-- > 0) quota.set(s.k, quota.get(s.k) + 1); }
  return keys.flatMap((k) => groups.get(k).slice(0, quota.get(k) ?? 0));
}

export const HITS = [
  // 1960s
  ['Hey Jude', 'The Beatles', 1968], ['(I Can\'t Get No) Satisfaction', 'The Rolling Stones', 1965],
  ['Respect', 'Aretha Franklin', 1967], ['My Girl', 'The Temptations', 1964],
  ['Good Vibrations', 'The Beach Boys', 1966], ['Like a Rolling Stone', 'Bob Dylan', 1965],
  ['Oh, Pretty Woman', 'Roy Orbison', 1964],
  // 1970s
  ['Bohemian Rhapsody', 'Queen', 1975], ['Stayin\' Alive', 'Bee Gees', 1977],
  ['Dancing Queen', 'ABBA', 1976], ['Hotel California', 'Eagles', 1976],
  ['Imagine', 'John Lennon', 1971], ['Stairway to Heaven', 'Led Zeppelin', 1971],
  ['Superstition', 'Stevie Wonder', 1972], ['I Will Survive', 'Gloria Gaynor', 1978],
  ['We Will Rock You', 'Queen', 1977], ['Go Your Own Way', 'Fleetwood Mac', 1977],
  ['Smoke on the Water', 'Deep Purple', 1972], ['Let It Be', 'The Beatles', 1970],
  ['Hot Stuff', 'Donna Summer', 1979], ['Another Brick in the Wall, Pt. 2', 'Pink Floyd', 1979],
  ['September', 'Earth, Wind & Fire', 1978], ['Rocket Man', 'Elton John', 1972],
  ['Take Me Home, Country Roads', 'John Denver', 1971],
  // 1980s
  ['Billie Jean', 'Michael Jackson', 1982], ['Thriller', 'Michael Jackson', 1982],
  ['Like a Virgin', 'Madonna', 1984], ['Livin\' on a Prayer', 'Bon Jovi', 1986],
  ['Sweet Child O\' Mine', 'Guns N\' Roses', 1987], ['Don\'t Stop Believin\'', 'Journey', 1981],
  ['Take On Me', 'a-ha', 1985], ['Africa', 'Toto', 1982],
  ['Every Breath You Take', 'The Police', 1983], ['Girls Just Want to Have Fun', 'Cyndi Lauper', 1983],
  ['Eye of the Tiger', 'Survivor', 1982], ['Wake Me Up Before You Go-Go', 'Wham!', 1984],
  ['Never Gonna Give You Up', 'Rick Astley', 1987], ['Purple Rain', 'Prince', 1984],
  ['Sweet Dreams (Are Made of This)', 'Eurythmics', 1983], ['Total Eclipse of the Heart', 'Bonnie Tyler', 1983],
  ['Walk Like an Egyptian', 'The Bangles', 1986], ['Another One Bites the Dust', 'Queen', 1980],
  ['Back In Black', 'AC/DC', 1980], ['Under Pressure', 'Queen', 1981],
  ['With or Without You', 'U2', 1987], ['Don\'t You (Forget About Me)', 'Simple Minds', 1985],
  // 1990s
  ['Smells Like Teen Spirit', 'Nirvana', 1991], ['Wonderwall', 'Oasis', 1995],
  ['Wannabe', 'Spice Girls', 1996], ['...Baby One More Time', 'Britney Spears', 1998],
  ['No Scrubs', 'TLC', 1999], ['Losing My Religion', 'R.E.M.', 1991],
  ['Creep', 'Radiohead', 1992], ['Livin\' la Vida Loca', 'Ricky Martin', 1999],
  ['I Want It That Way', 'Backstreet Boys', 1999], ['Genie in a Bottle', 'Christina Aguilera', 1999],
  ['Gangsta\'s Paradise', 'Coolio', 1995], ['Waterfalls', 'TLC', 1994],
  ['Torn', 'Natalie Imbruglia', 1997], ['My Heart Will Go On', 'Celine Dion', 1997],
  ['Bitter Sweet Symphony', 'The Verve', 1997], ['Zombie', 'The Cranberries', 1994],
  ['Black Hole Sun', 'Soundgarden', 1994], ['Don\'t Look Back in Anger', 'Oasis', 1995],
  ['Mambo No. 5 (A Little Bit of...)', 'Lou Bega', 1999], ['Smooth', 'Santana', 1999],
  // 2000s
  ['Mr. Brightside', 'The Killers', 2003], ['Crazy in Love', 'Beyoncé', 2003],
  ['Hey Ya!', 'Outkast', 2003], ['Seven Nation Army', 'The White Stripes', 2003],
  ['Toxic', 'Britney Spears', 2003], ['Yeah!', 'Usher', 2004],
  ['Hips Don\'t Lie', 'Shakira', 2006], ['Umbrella', 'Rihanna', 2007],
  ['Rehab', 'Amy Winehouse', 2006], ['Viva La Vida', 'Coldplay', 2008],
  ['Clocks', 'Coldplay', 2002], ['Lose Yourself', 'Eminem', 2002],
  ['In Da Club', '50 Cent', 2003], ['Since U Been Gone', 'Kelly Clarkson', 2004],
  ['Boulevard of Broken Dreams', 'Green Day', 2004], ['American Idiot', 'Green Day', 2004],
  ['Take Me Out', 'Franz Ferdinand', 2004], ['Chasing Cars', 'Snow Patrol', 2006],
  ['Dani California', 'Red Hot Chili Peppers', 2006], ['Poker Face', 'Lady Gaga', 2008],
  ['Single Ladies (Put a Ring on It)', 'Beyoncé', 2008], ['I Gotta Feeling', 'Black Eyed Peas', 2009],
  ['Use Somebody', 'Kings of Leon', 2008], ['Valerie', 'Mark Ronson', 2007],
  ['Fix You', 'Coldplay', 2005], ['Feel Good Inc.', 'Gorillaz', 2005],
  // 2010s
  ['Rolling in the Deep', 'Adele', 2010], ['Someone Like You', 'Adele', 2011],
  ['Uptown Funk', 'Mark Ronson', 2014], ['Happy', 'Pharrell Williams', 2013],
  ['Shake It Off', 'Taylor Swift', 2014], ['Blinding Lights', 'The Weeknd', 2019],
  ['Shape of You', 'Ed Sheeran', 2017], ['Thinking Out Loud', 'Ed Sheeran', 2014],
  ['Someone You Loved', 'Lewis Capaldi', 2018], ['Despacito', 'Luis Fonsi', 2017],
  ['bad guy', 'Billie Eilish', 2019], ['Old Town Road', 'Lil Nas X', 2019],
  ['Get Lucky', 'Daft Punk', 2013], ['Royals', 'Lorde', 2013],
  ['Counting Stars', 'OneRepublic', 2013], ['Stay With Me', 'Sam Smith', 2014],
  ['Thrift Shop', 'Macklemore', 2012], ['Gangnam Style', 'PSY', 2012],
  ['Call Me Maybe', 'Carly Rae Jepsen', 2012], ['Somebody That I Used to Know', 'Gotye', 2011],
  ['Party Rock Anthem', 'LMFAO', 2011], ['Firework', 'Katy Perry', 2010],
  ['Dance Monkey', 'Tones And I', 2019], ['Sunflower', 'Post Malone', 2018],
  ['God\'s Plan', 'Drake', 2018], ['Havana', 'Camila Cabello', 2017],
  ['Closer', 'The Chainsmokers', 2016], ['Can\'t Stop the Feeling!', 'Justin Timberlake', 2016],
  ['Hello', 'Adele', 2015], ['Cheap Thrills', 'Sia', 2016],
  ['Girls Like You', 'Maroon 5', 2018], ['Radioactive', 'Imagine Dragons', 2012],
  ['Watermelon Sugar', 'Harry Styles', 2019], ['Don\'t Start Now', 'Dua Lipa', 2019],
  // 2020s
  ['As It Was', 'Harry Styles', 2022], ['Levitating', 'Dua Lipa', 2020],
  ['Flowers', 'Miley Cyrus', 2023], ['drivers license', 'Olivia Rodrigo', 2021],
  ['good 4 u', 'Olivia Rodrigo', 2021], ['Anti-Hero', 'Taylor Swift', 2022],
  ['Heat Waves', 'Glass Animals', 2020], ['STAY', 'The Kid LAROI', 2021],
  ['Save Your Tears', 'The Weeknd', 2020], ['vampire', 'Olivia Rodrigo', 2023],
  ['Espresso', 'Sabrina Carpenter', 2024], ['Die With A Smile', 'Lady Gaga', 2024],
  ['Peaches', 'Justin Bieber', 2021], ['INDUSTRY BABY', 'Lil Nas X', 2021],
  ['Shivers', 'Ed Sheeran', 2021], ['Unholy', 'Sam Smith', 2022],
  ['Kill Bill', 'SZA', 2022], ['Cruel Summer', 'Taylor Swift', 2019],
];
