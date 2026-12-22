// Cartoon player avatars, drawn in code. Used by the phone page (plain script) and the big screen (imported).
// An avatar is six choices written as "look-hair-colour-skin-top-extra", for example "1-2-0-1-3-0".
(() => {
  const SKIN = ['#ffd9b8', '#f2bd8e', '#d9995f', '#a96b3c', '#6f4326'];
  const HAIR = [['Blonde', '#f4cd5a'], ['Brunette', '#7a4a26'], ['Black', '#231a17'], ['Ginger', '#d9622b'], ['Pink', '#ff6fb1'], ['Blue', '#3fa9f5']];
  const TOP = ['#c4ff5c', '#ff8fa3', '#5ce1e6', '#ffd84d', '#8b7bff', '#ff7a45'];
  const EXTRA = ['None', 'Headphones', 'Glasses', 'Shades', 'Cap'];
  const STYLES = [['Short', 'Spiky', 'Curly', 'Side part', 'Buzz'], ['Long', 'Bob', 'Ponytail', 'Buns', 'Curly']];   // boy, girl

  // Each hairstyle is [drawn behind the head, drawn in front of it].
  const BOY = [
    ['', '<path d="M27 42C24 20 40 13 52 14c15 0 25 9 21 30-4-10-7-13-10-15-9 6-24 7-32 5-2 2-3 5-4 8z"/>'],
    ['', '<path d="M27 42l-1-16 9 3 2-13 10 8 7-12 6 12 11-6-1 12 8 2-5 12c-3-7-6-10-9-12-9 4-22 5-31 2-3 2-5 5-6 8z"/>'],
    ['', '<g><circle cx="31" cy="31" r="9"/><circle cx="40" cy="23" r="10"/><circle cx="53" cy="20" r="11"/><circle cx="65" cy="25" r="10"/><circle cx="71" cy="35" r="8"/></g>'],
    ['', '<path d="M27 46c-6-26 14-34 28-32 14 1 22 12 18 30-3-12-8-16-12-18-8 9-20 11-31 10z"/>'],
    ['', '<path d="M28 39c0-17 10-24 22-24s22 7 22 24c-5-11-11-14-22-14s-17 3-22 14z" opacity=".85"/>'],
  ];
  const GIRL = [
    ['<path d="M24 40C22 18 36 12 50 12s28 6 26 28l4 42c-10 6-18 3-18 3H38s-8 3-18-3z"/>', '<path d="M27 42c0-20 11-27 24-27 12 0 22 8 22 27-8-5-13-10-15-16-7 10-19 15-31 16z"/>'],
    ['<path d="M23 42C22 19 36 13 50 13s28 6 27 29l2 24c-8 5-14 2-14 2H35s-6 3-14-2z"/>', '<path d="M27 40c1-18 11-25 23-25s22 7 23 25c-15-2-31-4-46 0z"/>'],
    ['<path d="M66 24c16-4 22 12 17 26-3 9-1 15 3 20-14 2-20-10-16-22 2-8 0-13-7-16z"/>', '<path d="M27 43c-2-21 10-29 24-29 13 0 23 8 21 29-4-10-7-14-10-17-9 8-22 10-31 9-2 2-3 5-4 8z"/>'],
    ['<g><circle cx="28" cy="20" r="11"/><circle cx="72" cy="20" r="11"/></g>', '<path d="M27 43c-1-20 10-28 23-28s24 8 23 28c-6-10-12-15-23-15s-17 5-23 15z"/>'],
    ['<g><circle cx="27" cy="34" r="13"/><circle cx="73" cy="34" r="13"/><circle cx="25" cy="52" r="11"/><circle cx="75" cy="52" r="11"/><circle cx="29" cy="68" r="9"/><circle cx="71" cy="68" r="9"/></g>', '<g><circle cx="34" cy="28" r="10"/><circle cx="45" cy="21" r="11"/><circle cx="58" cy="21" r="11"/><circle cx="68" cy="29" r="9"/></g>'],
  ];

  const LIMITS = [2, 5, HAIR.length, SKIN.length, TOP.length, EXTRA.length];
  const parse = (code) => { const p = String(code || '').split('-').map(Number); return LIMITS.map((n, i) => (Number.isInteger(p[i]) && p[i] >= 0 ? p[i] % n : 0)); };
  const random = () => LIMITS.map((n) => Math.floor(Math.random() * n)).join('-');

  function svg(code, cls = '') {
    const [look, style, colour, skinI, topI, extra] = parse(code);
    const skin = SKIN[skinI]; const hair = HAIR[colour][1]; const top = TOP[topI];
    const [back, front] = (look ? GIRL : BOY)[style];
    const lashes = look ? '<path d="M36 44l-3-2M64 44l3-2" stroke="#2b1a14" stroke-width="1.8" stroke-linecap="round"/>' : '';
    const lips = look ? '#d9486a' : '#8a3b32';
    const brow = colour === 2 ? '#231a17' : '#5a3a28';
    const extras = [
      '',
      '<path d="M25 48C22 8 78 8 75 48" fill="none" stroke="#221a3d" stroke-width="5"/><rect x="18" y="40" width="11" height="19" rx="5" fill="#c4ff5c"/><rect x="71" y="40" width="11" height="19" rx="5" fill="#c4ff5c"/>',
      '<g fill="none" stroke="#221a3d" stroke-width="2.4"><circle cx="40" cy="47" r="7.5"/><circle cx="60" cy="47" r="7.5"/><path d="M47.5 47h5"/></g>',
      '<g fill="#17102e"><path d="M31 42h17v5c0 9-17 9-17 0zM52 42h17v5c0 9-17 9-17 0z"/><path d="M47 43h6v2h-6z"/></g>',
      `<path d="M27 32C29 10 71 10 73 32z" fill="${top}"/><path d="M50 30h34c0 6-8 7-16 5H50z" fill="${top}"/><circle cx="50" cy="15" r="3" fill="#fff"/>`,
    ][extra];
    return `<svg class="av-svg ${cls}" viewBox="0 0 100 100" aria-hidden="true"><g class="av-bob">
      <g fill="${hair}">${back}</g>
      <path d="M16 100c2-20 16-27 34-27s32 7 34 27z" fill="${top}"/>
      <path d="M43 62h14v13c-3 5-11 5-14 0z" fill="${skin}"/>
      <circle cx="27" cy="50" r="5" fill="${skin}"/><circle cx="73" cy="50" r="5" fill="${skin}"/>
      <ellipse cx="50" cy="45" rx="23" ry="26" fill="${skin}"/>
      <g class="av-eyes"><ellipse cx="40" cy="47" rx="3.4" ry="4.2" fill="#2b1a14"/><ellipse cx="60" cy="47" rx="3.4" ry="4.2" fill="#2b1a14"/><circle cx="41.2" cy="45.5" r="1.2" fill="#fff"/><circle cx="61.2" cy="45.5" r="1.2" fill="#fff"/></g>
      ${lashes}<path d="M35 39q5-3 10 0M55 39q5-3 10 0" fill="none" stroke="${brow}" stroke-width="2" stroke-linecap="round"/>
      <circle cx="34" cy="56" r="4" fill="#ff7b8a" opacity=".35"/><circle cx="66" cy="56" r="4" fill="#ff7b8a" opacity=".35"/>
      <path d="M42 58q8 9 16 0" fill="none" stroke="${lips}" stroke-width="2.8" stroke-linecap="round"/>
      <g fill="${hair}">${front}</g>${extras}</g></svg>`;
  }

  if (!document.getElementById('av-style')) {
    const css = document.createElement('style'); css.id = 'av-style';
    css.textContent = `.av-svg{display:block;width:100%;height:100%;overflow:visible}
      .av-bob{animation:av-bob 2.4s ease-in-out infinite}
      .av-eyes{transform-origin:50px 47px;animation:av-blink 4.2s infinite}
      .av-svg.cheer .av-bob{animation:av-cheer .6s ease-in-out infinite}
      @keyframes av-bob{50%{transform:translateY(2px)}}
      @keyframes av-blink{0%,93%,100%{transform:scaleY(1)}96%{transform:scaleY(.1)}}
      @keyframes av-cheer{50%{transform:translateY(-6px)}}
      @media (prefers-reduced-motion:reduce){.av-bob,.av-eyes{animation:none!important}}`;
    document.head.appendChild(css);
  }

  globalThis.BlipAvatar = {
    svg, parse, random,
    rows: [
      { name: 'Who', labels: ['Boy', 'Girl'] },
      { name: 'Hairstyle', labels: (look) => STYLES[look] },
      { name: 'Hair colour', labels: HAIR.map((h) => h[0]) },
      { name: 'Skin', labels: SKIN.map((_, i) => `Tone ${i + 1}`) },
      { name: 'Top', labels: ['Lime', 'Pink', 'Aqua', 'Yellow', 'Purple', 'Orange'] },
      { name: 'Extra', labels: EXTRA },
    ],
  };
})();
