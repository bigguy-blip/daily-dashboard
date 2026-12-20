// Google: Gmail, Google Calendar, Google Tasks, and Drive app storage for device sync.
// Uses Google Identity Services in the browser. Needs a free OAuth Client ID (see README).
import { getState, update } from '../store.js';

const SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/drive.appdata',   // a hidden folder only this app can see
].join(' ');
let gisLoaded;
let refreshing = null;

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
      login_hint: getState().connections.google?.email || undefined,
      callback: (r) => (r.error ? reject(new Error(r.error_description || r.error)) : resolve(r)),
      error_callback: (e) => reject(new Error(e.message || e.type || 'Google sign-in was closed')),
    });
    client.requestAccessToken();
  });
}

const expired = () => { const c = getState().connections.google; return !c || Date.now() > c.expires; };

async function api(url, opts = {}) {
  const conn = getState().connections.google;
  if (expired()) throw Object.assign(new Error('Google sign-in needs a refresh. Tap anywhere on the page.'), { reconnect: true });
  const res = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${conn.token}`, ...(opts.headers || {}) } });
  if (res.status === 401) {
    update((s) => { if (s.connections.google) s.connections.google.expires = 0; }, { fromSync: true });
    throw Object.assign(new Error('Google sign-in needs a refresh. Tap anywhere on the page.'), { reconnect: true });
  }
  if (res.status === 403) {
    const j = await res.json().catch(() => ({}));
    throw new Error(j.error?.message?.includes('has not been used') || j.error?.message?.includes('disabled')
      ? 'An API is not turned on in your Google Cloud project. See the setup steps in Connections.'
      : j.error?.message || 'Google refused access. Tap Reconnect.');
  }
  if (!res.ok) throw new Error(`Google API error ${res.status}`);
  return res.status === 204 ? null : res.json();
}

function saveToken(r, extra = {}) {
  update((s) => {
    s.connections.google = { ...(s.connections.google || {}), ...extra, token: r.access_token,
      expires: Date.now() + (r.expires_in - 60) * 1000, scopes: r.scope };
  }, { fromSync: true });
}

export const google = {
  id: 'google',
  name: 'Google',
  isConnected: () => !!getState().connections.google,
  needsRefresh: () => !!getState().connections.google && expired(),

  async connect(silent = false) {
    const r = await requestToken(silent ? '' : 'consent');
    let email = getState().connections.google?.email || '';
    if (!email) {
      try {
        const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', { headers: { Authorization: `Bearer ${r.access_token}` } });
        email = (await res.json()).emailAddress || '';
      } catch { /* label is optional */ }
    }
    saveToken(r, { email });
  },

  // Google browser sign-ins last one hour. Browsers only allow the silent renewal during a tap or click,
  // so the app calls this on the next tap after the hour is up.
  refreshOnGesture() {
    if (refreshing || !this.needsRefresh()) return null;
    refreshing = requestToken('').then((r) => saveToken(r)).finally(() => { refreshing = null; });
    return refreshing;
  },

  disconnect() {
    const conn = getState().connections.google;
    if (conn && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(conn.token, () => {});
    update((s) => {
      s.connections.google = null;
      delete s.cache.emails.google; delete s.cache.events.google; delete s.cache.tasks.google;
      if (s.settings.syncVia === 'google') s.settings.syncVia = 'off';
    }, { fromSync: true });
  },

  // Each part syncs on its own, so one switched-off API doesn't block the others.
  parts: {
    async emails() {
      const list = await api('https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=40&q=in:inbox');
      const msgs = await Promise.all((list.messages || []).map((m) => api(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`,
      ).catch(() => null)));
      return msgs.filter(Boolean).map((m) => {
        const h = Object.fromEntries((m.payload?.headers || []).map((x) => [x.name.toLowerCase(), x.value]));
        return {
          id: `google:${m.id}`, source: 'google', from: h.from || '', subject: h.subject || '(no subject)',
          snippet: decodeEntities(m.snippet || ''), date: new Date(+m.internalDate).toISOString(),
          unread: (m.labelIds || []).includes('UNREAD'), important: (m.labelIds || []).includes('IMPORTANT'),
          labels: m.labelIds || [], link: `https://mail.google.com/mail/u/0/#inbox/${m.id}`,
        };
      });
    },
    async events({ from, to }) {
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
      return events;
    },
    async tasks() {
      const lists = await api('https://tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=100');
      const out = [];
      await Promise.all((lists.items || []).map(async (l) => {
        const r = await api(`https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(l.id)}/tasks?showCompleted=false&showHidden=false&maxResults=100`).catch(() => ({ items: [] }));
        for (const t of r.items || []) {
          if (!t.title?.trim()) continue;
          out.push({ id: `google:${t.id}`, source: 'google', remoteId: t.id, listId: l.id, list: l.title,
            title: t.title, notes: t.notes || '', due: t.due ? t.due.slice(0, 10) : '', time: '', done: false,
            priority: 2, category: categoryFromList(l.title), link: t.webViewLink || 'https://tasks.google.com/' });
        }
      }));
      return out;
    },
  },

  async completeTask(t) {
    await api(`https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(t.listId)}/tasks/${encodeURIComponent(t.remoteId)}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'completed' }),
    });
  },

  // Device sync storage: one JSON file in Drive's hidden app-data folder.
  cloud: {
    fileId: null,
    async find() {
      if (this.fileId) return this.fileId;
      const q = new URLSearchParams({ spaces: 'appDataFolder', q: "name='dashboard-sync.json'", fields: 'files(id)' });
      const r = await api(`https://www.googleapis.com/drive/v3/files?${q}`);
      this.fileId = r.files?.[0]?.id || null;
      return this.fileId;
    },
    async read() {
      const id = await this.find();
      if (!id) return null;
      return api(`https://www.googleapis.com/drive/v3/files/${id}?alt=media`);
    },
    async write(doc) {
      const id = await this.find();
      const body = JSON.stringify(doc);
      if (id) {
        await api(`https://www.googleapis.com/upload/drive/v3/files/${id}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body });
        return;
      }
      const form = new FormData();
      form.append('metadata', new Blob([JSON.stringify({ name: 'dashboard-sync.json', parents: ['appDataFolder'] })], { type: 'application/json' }));
      form.append('file', new Blob([body], { type: 'application/json' }));
      const r = await api('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', body: form });
      this.fileId = r.id;
    },
  },
};

export function categoryFromList(name = '') {
  if (/school|class|course|homework|hw|assign|study|uni|college|exam/i.test(name)) return 'assignment';
  if (/work|job|office|team|project|client/i.test(name)) return 'work';
  return 'personal';
}
const localDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).toISOString(); };
function decodeEntities(s) {
  const t = document.createElement('textarea'); t.innerHTML = s; return t.value;
}
