// Small wrapper around the Spotify Web API.
import { getToken } from './auth.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function api(path, { method = 'GET', body } = {}, tries = 0) {
  const token = await getToken();
  const r = await fetch('https://api.spotify.com/v1' + path, {
    method,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 429) {
    const wait = +r.headers.get('Retry-After') || 2;
    // Short waits are retried quietly, waiting longer each time (Spotify's quota can stay used up if we keep pushing);
    // a long one means Spotify has paused us for a while, so say how long.
    const st = document.getElementById('st');   // show it on the loading screen so it doesn't look frozen
    if (st) st.textContent = `Spotify is limiting requests. Spotify says wait ${wait}s; waiting and retrying (attempt ${tries + 1} of 8)…`;
    if (wait <= 90 && tries < 8) { await sleep(Math.max(wait, 2 ** (tries + 1)) * 1000 + 300); return api(path, { method, body }, tries + 1); }
    const err = new Error(`429 Spotify asks us to wait ${wait >= 120 ? Math.round(wait / 60) + ' minutes' : wait + ' seconds'} (too many requests)`);
    err.status = 429; err.retryAfter = wait;
    throw err;
  }
  if (r.status === 204) return null;
  const text = await r.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not json */ }
  if (!r.ok) {
    const msg = json?.error?.message || r.statusText || 'request failed';
    const err = new Error(`${r.status} ${msg}`);
    err.status = r.status;
    throw err;
  }
  return json;
}

// Fetch up to `max` items from a paged list endpoint.
export async function pages(path, max = 200, limit = 50) {
  const out = [];
  let offset = 0;
  while (out.length < max) {
    const sep = path.includes('?') ? '&' : '?';
    const j = await api(`${path}${sep}limit=${limit}&offset=${offset}`);
    const items = j?.items || [];
    out.push(...items);
    if (items.length < limit || !j.next) break;
    offset += limit;
  }
  return out.slice(0, max);
}
