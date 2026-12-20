// Microsoft: Outlook / Hotmail / Microsoft 365 mail + calendar via Microsoft Graph, read-only.
// Uses the standard OAuth "authorization code + PKCE" flow for single-page apps. No server needed.
import { getState, update } from '../store.js';

const AUTH = 'https://login.microsoftonline.com/common/oauth2/v2.0';
const SCOPES = 'openid profile offline_access User.Read Mail.Read Calendars.Read';
const redirectUri = () => location.origin + location.pathname;

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function tokenRequest(body) {
  const res = await fetch(`${AUTH}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: getState().settings.msClientId.trim(), scope: SCOPES, ...body }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j.error_description?.split('\r')[0] || 'Microsoft sign-in failed');
  return j;
}
function saveTokens(j, extra = {}) {
  update((s) => {
    s.connections.microsoft = { ...(s.connections.microsoft || {}), ...extra, token: j.access_token,
      refresh: j.refresh_token || s.connections.microsoft?.refresh, expires: Date.now() + (j.expires_in - 60) * 1000 };
  });
}
async function accessToken() {
  const c = getState().connections.microsoft;
  if (!c) throw new Error('Outlook is not connected.');
  if (Date.now() < c.expires) return c.token;
  try {
    saveTokens(await tokenRequest({ grant_type: 'refresh_token', refresh_token: c.refresh }));
    return getState().connections.microsoft.token;
  } catch {
    throw Object.assign(new Error('Outlook sign-in expired. Tap Reconnect.'), { reconnect: true });
  }
}
async function graph(path, headers = {}) {
  const res = await fetch(`https://graph.microsoft.com/v1.0${path}`, { headers: { Authorization: `Bearer ${await accessToken()}`, ...headers } });
  if (res.status === 401) throw Object.assign(new Error('Outlook sign-in expired. Tap Reconnect.'), { reconnect: true });
  if (!res.ok) throw new Error(`Microsoft Graph error ${res.status}`);
  return res.json();
}

export const microsoft = {
  id: 'microsoft',
  name: 'Microsoft',
  provides: ['Outlook mail', 'Outlook calendar'],
  isConnected: () => !!getState().connections.microsoft,
  needsSetup: () => !getState().settings.msClientId.trim(),

  async connect() {
    if (!getState().settings.msClientId.trim()) throw new Error('Add your Microsoft Application (client) ID in Connections first.');
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const state = b64url(crypto.getRandomValues(new Uint8Array(12)));
    sessionStorage.setItem('ms.pkce', JSON.stringify({ verifier, state }));
    const q = new URLSearchParams({ client_id: getState().settings.msClientId.trim(), response_type: 'code', redirect_uri: redirectUri(),
      scope: SCOPES, code_challenge: challenge, code_challenge_method: 'S256', state, prompt: 'select_account' });
    location.assign(`${AUTH}/authorize?${q}`);
  },

  // Called on page load: finishes the sign-in when Microsoft sends the user back here.
  async handleRedirect() {
    const p = new URLSearchParams(location.search);
    const saved = JSON.parse(sessionStorage.getItem('ms.pkce') || 'null');
    if (!saved || !p.get('state') || p.get('state') !== saved.state) return false;
    history.replaceState(null, '', redirectUri());
    sessionStorage.removeItem('ms.pkce');
    if (p.get('error')) throw new Error(p.get('error_description') || p.get('error'));
    const j = await tokenRequest({ grant_type: 'authorization_code', code: p.get('code'), redirect_uri: redirectUri(), code_verifier: saved.verifier });
    saveTokens(j);
    try { const me = await graph('/me?$select=mail,userPrincipalName'); update((s) => { s.connections.microsoft.email = me.mail || me.userPrincipalName; }); } catch { /* optional */ }
    return true;
  },

  disconnect() {
    update((s) => { s.connections.microsoft = null; delete s.cache.emails.microsoft; delete s.cache.events.microsoft; });
  },

  async sync({ from, to }) {
    const mail = await graph('/me/mailFolders/inbox/messages?$top=40&$orderby=receivedDateTime desc'
      + '&$select=id,subject,from,receivedDateTime,bodyPreview,isRead,importance,webLink,inferenceClassification');
    const emails = (mail.value || []).map((m) => ({
      id: `microsoft:${m.id}`, source: 'microsoft',
      from: m.from?.emailAddress ? `${m.from.emailAddress.name} <${m.from.emailAddress.address}>` : '',
      subject: m.subject || '(no subject)', snippet: m.bodyPreview || '', date: m.receivedDateTime,
      unread: !m.isRead, important: m.importance === 'high',
      labels: m.inferenceClassification === 'other' ? ['CATEGORY_UPDATES'] : [], link: m.webLink,
    }));
    const q = new URLSearchParams({ startDateTime: from.toISOString(), endDateTime: to.toISOString(), $top: '250',
      $select: 'id,subject,start,end,isAllDay,location,webLink,isCancelled' });
    const cal = await graph(`/me/calendarView?${q}`, { Prefer: 'outlook.timezone="UTC"' });
    const events = (cal.value || []).filter((e) => !e.isCancelled).map((e) => ({
      id: `microsoft:${e.id}`, source: 'microsoft', calendar: 'Outlook', title: e.subject || '(busy)',
      location: e.location?.displayName || '', allDay: e.isAllDay, link: e.webLink,
      start: e.isAllDay ? floating(e.start.dateTime) : `${e.start.dateTime.slice(0, 19)}Z`,
      end: e.isAllDay ? floating(e.end.dateTime) : `${e.end.dateTime.slice(0, 19)}Z`,
    }));
    return { emails, events };
  },
};
// All-day events are dates, not instants: keep them on the same calendar day locally.
const floating = (s) => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d).toISOString(); };
