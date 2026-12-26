// Minimal fetch wrapper for the Studio API. Every call carries the session
// token from location.hash (#t=...) as x-studio-token; base is same-origin.

export class ApiError extends Error {
  constructor(message, status = 0, info = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.info = info;
  }
}

let tokenOverride = null;

export function readToken() {
  if (tokenOverride !== null) return tokenOverride;
  const h = (location.hash || '').replace(/^#/, '');
  if (!h) return '';
  const q = new URLSearchParams(h);
  return q.get('t') || q.get('token') || '';
}

export function setToken(t) { tokenOverride = t || ''; }

export async function api(path, { method = 'GET', body, contentType, raw = false } = {}) {
  const headers = { 'x-studio-token': readToken() };
  let payload;
  if (body !== undefined) {
    if (typeof body === 'string') {
      payload = body;
      headers['content-type'] = contentType || 'text/plain; charset=utf-8';
    } else {
      payload = JSON.stringify(body);
      headers['content-type'] = 'application/json';
    }
  }
  let res;
  try {
    res = await fetch(path, { method, headers, body: payload, cache: 'no-store' });
  } catch (e) {
    throw new ApiError('Hub unreachable — check your connection', 0);
  }
  const ct = res.headers.get('content-type') || '';
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText || 'error'}`;
    let info = null;
    try {
      if (ct.includes('json')) {
        info = await res.json();
        if (info && info.error) msg = info.error;
      } else {
        const t = await res.text();
        if (t) msg = t.slice(0, 240);
      }
    } catch { /* keep status text */ }
    throw new ApiError(msg, res.status, info);
  }
  if (raw) return res;
  if (ct.includes('json')) return res.json();
  return res.text();
}
