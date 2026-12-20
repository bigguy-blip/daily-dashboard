// Google: Gmail + Google Calendar, read-only, using Google Identity Services in the browser.
// Needs a free OAuth Client ID (see README). Tokens stay on this device.
import { getState, update } from '../store.js';

const SCOPES = 'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/calendar.readonly';
let gisLoaded;

function loadGIS() {
  gisLoaded ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = resolve;
    s.onerror = () => { gisLoaded = null; reject(new Error('Could not load Google sign-in (offline or blocked).')); };
    document.head.appendChild(s);
  });
  return gisLoaded;
}

async function requestToken(prompt) {
  const clientId = getState().settings.googleClientId.trim();
  if (!clientId) throw new Error('Add your Google Client ID in Connections first.');
  await loadGIS();
  return new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPES,
      prompt,
      callback: (r) => (r.error ? reject(new Error(r.error_description || r.error)) : resolve(r)),
      error_callback: (e) => reject(new Error(e.message || e.type || 'Google sign-in was closed')),
    });
    client.requestAccessToken();
  });
}

async function api(url) {
  const conn = getState().connections.google;
  if (!conn || Date.now() > conn.expires) throw Object.assign(new Error('Google sign-in expired. Tap Reconnect.'), { reconnect: true });
  const res = await fetch(url, { headers: { Authorization: `Bearer ${conn.token}` } });
  if (res.status === 401) throw Object.assign(new Error('Google sign-in expired. Tap Reconnect.'), { reconnect: true });
  if (!res.ok) throw new Error(`Google API error ${res.status}`);
  return res.json();
}

export const google = {
  id: 'google',
  name: 'Google',
  provides: ['Gmail', 'Google Calendar'],
  isConnected: () => !!getState().connections.google,
  needsSetup: () => !getState().settings.googleClientId.trim(),

  async connect(silent = false) {
    const r = await requestToken(silent ? '' : 'consent');
    let email = '';
    try {
      const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', { headers: { Authorization: `Bearer ${r.access_token}` } });
      email = (await res.json()).emailAddress || '';
    } catch { /* label is optional */ }
    update((s) => { s.connections.google = { token: r.access_token, expires: Date.now() + (r.expires_in - 60) * 1000, email }; });
  },

  disconnect() {
    const conn = getState().connections.google;
    if (conn && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(conn.token, () => {});
    update((s) => { s.connections.google = null; delete s.cache.emails.google; delete s.cache.events.google; });
  },

  async sync({ from, to }) {
    const list = await api('https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=40&q=in:inbox');
    const ids = (list.messages || []).map((m) => m.id);
    const msgs = await Promise.all(ids.map((id) => api(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`,
    ).catch(() => null)));
    const emails = msgs.filter(Boolean).map((m) => {
      const h = Object.fromEntries((m.payload?.headers || []).map((x) => [x.name.toLowerCase(), x.value]));
      return {
        id: `google:${m.id}`, source: 'google', from: h.from || '', subject: h.subject || '(no subject)',
        snippet: decodeEntities(m.snippet || ''), date: new Date(+m.internalDate).toISOString(),
        unread: (m.labelIds || []).includes('UNREAD'), important: (m.labelIds || []).includes('IMPORTANT'),
        labels: m.labelIds || [], link: `https://mail.google.com/mail/u/0/#inbox/${m.id}`,
      };
    });

    const cals = await api('https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=reader');
    const events = [];
    await Promise.all((cals.items || []).filter((c) => c.selected !== false).map(async (c) => {
      const q = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250' });
      const r = await api(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(c.id)}/events?${q}`).catch(() => ({ items: [] }));
      for (const e of r.items || []) {
        if (e.status === 'cancelled') continue;
        const allDay = !!e.start?.date;
        events.push({
          id: `google:${e.id}`, source: 'google', calendar: c.summaryOverride || c.summary, color: c.backgroundColor,
          title: e.summary || '(busy)', location: e.location || '', allDay, link: e.htmlLink,
          start: allDay ? localDate(e.start.date) : e.start.dateTime, end: allDay ? localDate(e.end.date) : e.end.dateTime,
        });
      }
    }));
    return { emails, events };
  },
};

const localDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).toISOString(); };
function decodeEntities(s) {
  const t = document.createElement('textarea'); t.innerHTML = s; return t.value;
}
