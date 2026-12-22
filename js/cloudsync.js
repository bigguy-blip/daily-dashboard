// Keeps tasks, reminders, events, rules, calendar links and settings identical on every device.
// The data is stored as one small file in the user's OWN cloud storage: a hidden app-only folder
// in Google Drive, or the app folder in OneDrive. Free, and no server of ours is involved.
import { getState, update, onUserChange, SYNCED, syncedSettings } from './store.js';
import { google } from './integrations/google.js';
import { microsoft } from './integrations/microsoft.js';

const backends = { google: google.cloud, microsoft: microsoft.cloud };
const TOMBSTONE_DAYS = 60;
let running = null;
let again = false;
let onStatus = () => {};

export const syncTargets = () => Object.keys(backends).filter((k) => getState().connections[k]);

function snapshot(s) {
  const doc = { v: 1, settings: syncedSettings(s.settings), settingsUpdated: s.settingsUpdated, apple: s.apple, ext: s.ext, done: s.done, tombstones: s.tombstones };
  for (const c of SYNCED) doc[c] = s[c];
  return doc;
}

export function mergeDocs(a, b) {
  const out = { v: 1 };
  const cutoff = Date.now() - TOMBSTONE_DAYS * 864e5;
  out.tombstones = {};
  for (const t of [a.tombstones || {}, b.tombstones || {}]) {
    for (const [id, ts] of Object.entries(t)) if (ts > cutoff && ts > (out.tombstones[id] || 0)) out.tombstones[id] = ts;
  }
  for (const c of SYNCED) {
    const byId = new Map();
    for (const item of [...(a[c] || []), ...(b[c] || [])]) {
      const cur = byId.get(item.id);
      if (!cur || (item.updated || 0) > (cur.updated || 0)) byId.set(item.id, item);
    }
    out[c] = [...byId.values()].filter((x) => !(out.tombstones[x.id] >= (x.updated || 0))).sort((x, y) => (x.id < y.id ? -1 : 1));
  }
  const newer = (b.settingsUpdated || 0) > (a.settingsUpdated || 0) ? b : a;
  out.settings = newer.settings; out.settingsUpdated = newer.settingsUpdated || 0;
  out.apple = (b.apple?.updated || 0) > (a.apple?.updated || 0) ? b.apple : (a.apple || { items: [], updated: 0 });
  out.ext = {};
  for (const e of [a.ext || {}, b.ext || {}]) {
    for (const [key, v] of Object.entries(e)) if (v.updated > (out.ext[key]?.updated || 0) && !(out.tombstones[`ext:${key}`] >= v.updated)) out.ext[key] = v;
  }
  out.done = { ...(a.done || {}), ...(b.done || {}) };
  for (const [id, ts] of Object.entries(out.done)) if (ts < cutoff) delete out.done[id];
  return out;
}

// Stable JSON (sorted keys) so the same data always compares equal.
const canon = (v) => (Array.isArray(v) ? `[${v.map(canon).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`
    : JSON.stringify(v ?? null));

export async function cloudSync() {
  const via = getState().settings.syncVia;
  const backend = backends[via];
  if (!backend || !getState().connections[via]) return;
  if (running) { again = true; return running; }
  running = (async () => {
    onStatus(true);
    try {
      const remote = await backend.read();
      const local = snapshot(getState());
      const merged = remote ? mergeDocs(local, remote) : mergeDocs(local, {});
      update((s) => {
        for (const c of SYNCED) s[c] = merged[c];
        s.settings = { ...s.settings, ...merged.settings };
        s.settingsUpdated = merged.settingsUpdated;
        s.apple = merged.apple; s.ext = merged.ext; s.done = merged.done; s.tombstones = merged.tombstones;
        s.cloud = { lastSync: Date.now(), error: '' };
      }, { fromSync: true });
      if (!remote || canon(merged) !== canon(mergeDocs(remote, {}))) await backend.write(merged);
    } catch (err) {
      update((s) => { s.cloud = { ...s.cloud, error: err.message }; }, { fromSync: true });
    } finally {
      running = null;
      onStatus(false);
      if (again) { again = false; cloudSync(); }
    }
  })();
  return running;
}

export function startCloudSync(statusCb) {
  onStatus = statusCb;
  let t;
  onUserChange(() => { clearTimeout(t); t = setTimeout(cloudSync, 3000); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) cloudSync(); });
  window.addEventListener('online', cloudSync);
  setInterval(() => { if (!document.hidden) cloudSync(); }, 2 * 60 * 1000);
  cloudSync();
}
