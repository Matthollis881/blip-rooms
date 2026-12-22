// Spotify login using Authorization Code with PKCE (no client secret needed).
import { CLIENT_ID, SCOPES } from './config.js';

const KEY = 'blip-spotify-token';
const redirectUri = () => location.origin + '/callback';

const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const rand = (n) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return b64(a); };

const load = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
const save = (t) => localStorage.setItem(KEY, JSON.stringify(t));

export const isLoggedIn = () => !!load()?.refresh_token;
export const logout = () => localStorage.removeItem(KEY);

export async function login() {
  const verifier = rand(64);
  const challenge = b64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const state = rand(16);
  sessionStorage.setItem('blip-pkce', JSON.stringify({ verifier, state }));
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: 'code',
    redirect_uri: redirectUri(),
    code_challenge_method: 'S256',
    code_challenge: challenge,
    state,
    scope: SCOPES.join(' '),
  });
  location.href = 'https://accounts.spotify.com/authorize?' + params;
}

async function tokenRequest(body) {
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, ...body }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error_description || j.error || 'token request failed');
  return j;
}

// Call on page load. Returns null if this isn't the login return page.
export async function handleCallback() {
  if (location.pathname !== '/callback') return null;
  const q = new URL(location.href).searchParams;
  history.replaceState({}, '', '/');
  if (q.get('error')) return { error: q.get('error') };
  const saved = JSON.parse(sessionStorage.getItem('blip-pkce') || 'null');
  sessionStorage.removeItem('blip-pkce');
  if (!saved || saved.state !== q.get('state')) return { error: 'login check failed, please try again' };
  try {
    const j = await tokenRequest({
      grant_type: 'authorization_code',
      code: q.get('code'),
      redirect_uri: redirectUri(),
      code_verifier: saved.verifier,
    });
    save({ access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + j.expires_in * 1000 });
    return { ok: true };
  } catch (e) {
    return { error: e.message };
  }
}

export async function getToken() {
  const t = load();
  if (!t) return null;
  if (Date.now() < t.expires_at - 60000) return t.access_token;
  const j = await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh_token });
  save({
    access_token: j.access_token,
    refresh_token: j.refresh_token || t.refresh_token,
    expires_at: Date.now() + j.expires_in * 1000,
  });
  return j.access_token;
}
