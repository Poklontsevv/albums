// Attribution keeps the article, never a guest invitation, auth callback,
// profile identifier or third-party referring path.
const KEY = 'albums_first_touch';
const fields = new Set(['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']);

function source(raw) {
  try {
    const url = new URL(raw);
    if (!['https:', 'http:'].includes(url.protocol) || url.hostname === location.hostname ||
      url.hostname.endsWith('.albums.ink') || url.hostname === 'albums.ink') return '';
    return url.origin.slice(0, 200);
  } catch { return ''; }
}

function landing(raw) {
  const path = (raw || '/').split(/[?#]/, 1)[0];
  if (/^\/(?:[a-z]{2}(?:-[A-Z]{2})?\/)?guides\/(?:[a-z0-9-]+\/?)?(?:index\.html)?$/.test(path)) return path.slice(0, 300);
  if (/^\/[a-z]{2}(?:-[A-Z]{2})?\/(?:qr\/|personal\/|pricing\/|privacy\/|terms\/|refunds\/|wedding-photo-challenge\/)?$/.test(path)) return path;
  if (/^\/(?:[a-z0-9-]+(?:\.html|\/)?)?$/.test(path)) return path;
  return '/';
}

function campaigns(entries) {
  const clean = {};
  for (const [key, value] of entries) {
    const k = key.toLowerCase();
    if (fields.has(k) && typeof value === 'string' && /^[\p{L}\p{N} ._-]{1,80}$/u.test(value)) clean[k] = value;
  }
  return clean;
}

function write(v) {
  try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* unavailable */ }
}

function read() {
  try {
    const ft = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!ft || typeof ft.landing !== 'string') return null;
    return {
      ref: source(ft.ref), landing: landing(ft.landing), utm: campaigns(Object.entries(ft.utm || {})),
      sent: ft.sent === true, stored: ft.stored === true,
    };
  } catch { return null; }
}

export function captureFirstTouch() {
  try {
    // Rewrite old unsent attribution before it can reach a profile.
    write(read() || {
      ref: source(document.referrer), landing: landing(location.pathname),
      utm: campaigns(new URLSearchParams(location.search)), sent: false,
    });
  } catch { /* Attribution must never block navigation. */ }
}

export async function sendFirstTouch(sb) {
  try {
    const ft = read();
    if (!ft || ft.sent) return;
    const { data, error } = await sb.rpc('set_signup_source', {
      p_referrer: ft.ref || null,
      p_utm: Object.keys(ft.utm).length ? ft.utm : null,
      p_landing: ft.landing || null,
    });
    if (!error) write({ ...ft, sent: true, stored: data === true });
  } catch { /* retry on a later visit */ }
}

captureFirstTouch();
