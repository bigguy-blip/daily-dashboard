// Local-first state store. Everything lives in localStorage on this device.
// Every change is stamped (item.updated, tombstones for deletes) so devices can be merged safely.
const KEY = 'dash.v1';

export const WIDGETS = {
  today: 'Overview',
  focus: "Today's priorities",
  tasks: 'Tasks',
  calendar: 'Calendar',
  inbox: 'Inbox',
  reminders: 'Reminders',
  finance: 'Finances',
};

// Collections that are synced between devices, merged item by item.
export const SYNCED = ['tasks', 'reminders', 'events', 'rules', 'ics', 'accounts', 'holdings', 'bills', 'spend'];
// Settings that stay on this device only.
const LOCAL_SETTINGS = ['syncVia', 'view', 'hideMoney', 'extAuto', 'voiceHandsFree', 'voiceOnline', 'voiceTalk', 'voiceId'];

const defaults = () => ({
  settings: {
    name: '',
    palette: 'golden',      // one of PALETTES in app.js
    weekStart: 0,           // 0 = Sunday, 1 = Monday
    clock24: false,
    showSamples: true,
    order: ['today', 'focus', 'tasks', 'calendar', 'inbox', 'reminders'],
    hidden: [],
    wide: ['inbox', 'calendar'],
    googleClientId: '',
    msClientId: '',
    corsProxy: '',
    syncVia: 'off',         // off | google | microsoft
    view: 'dashboard',      // dashboard | today
    finnhubKey: '',         // free key for live stock prices
    monthlyBudget: 0,
    hideMoney: false,       // blur amounts on this device
    extAuto: false,         // the browser extension may update holdings without asking
    voiceHandsFree: false,  // listen for "Hey" and its name while the dashboard is on screen
    voiceOnline: false,     // hands-free may use the browser's online speech service
    voiceName: 'Dashboard', // what the assistant is called: "Hey Dashboard"
    voiceId: '',            // which of this device's voices it speaks with ('' = automatic)
    voiceTalk: true,        // the assistant answers out loud
    rhImported: 0,          // last Robinhood report import
    rhGuide: { step: 1, updating: false, requested: 0 }, // where the user is in the Robinhood import guide
  },
  settingsUpdated: 0,
  tasks: [],
  reminders: [],
  events: [],               // events created inside the dashboard
  rules: [],                // user email rules {id, field, contains, category}
  ics: [],                  // calendar links/files {id, name, url|text, color}
  accounts: [],             // {id, name, type, balance}
  holdings: [],             // {id, symbol, shares, cost (avg per share), price (last known), kind, account}
  bills: [],                // {id, name, amount, day, autopay, paid: 'YYYY-MM'}
  spend: [],                // {id, date, amount, category, note}
  apple: { items: [], updated: 0 },  // Apple Reminders imported through Shortcuts
  ext: {},                  // read by the browser extension: key -> {site, tasks|events, updated}
  done: {},                 // id -> time, for imported tasks completed here (Apple)
  tombstones: {},           // id -> time deleted
  connections: { google: null, microsoft: null },
  cache: { emails: {}, events: {}, tasks: {}, chats: {}, synced: {}, quotes: {}, quotesAt: 0, quoteError: '' }, // keyed by source id
  cloud: { lastSync: 0, error: '' },
});

function merge(base, saved) {
  const out = { ...base, ...saved };
  out.settings = { ...base.settings, ...(saved.settings || {}) };
  out.connections = { ...base.connections, ...(saved.connections || {}) };
  out.cache = { ...base.cache, ...(saved.cache || {}) };
  // v1 kept calendar links under connections.ics
  if (saved.connections?.ics?.length && !saved.ics) out.ics = saved.connections.ics;
  delete out.connections.ics;
  // add any widget introduced after the user saved their layout
  for (const w of Object.keys(WIDGETS)) {
    if (out.settings.order.includes(w)) continue;
    const after = w === 'focus' ? out.settings.order.indexOf('today') + 1 : out.settings.order.length;
    out.settings.order.splice(after || 0, 0, w);
  }
  out.settings.order = out.settings.order.filter((w) => WIDGETS[w]);
  return out;
}

let state;
try {
  state = merge(defaults(), JSON.parse(localStorage.getItem(KEY) || '{}'));
} catch {
  state = defaults();
}

// ---- change tracking ----
const strip = ({ updated, ...rest }) => JSON.stringify(rest);
export const syncedSettings = (s) => Object.fromEntries(Object.entries(s).filter(([k]) => !LOCAL_SETTINGS.includes(k)));
let snap;
function takeSnapshot() {
  snap = { settings: JSON.stringify(syncedSettings(state.settings)), apple: JSON.stringify(state.apple.items), done: JSON.stringify(state.done), ext: JSON.stringify(state.ext) };
  for (const c of SYNCED) snap[c] = new Map(state[c].map((x) => [x.id, strip(x)]));
}
function stamp() {
  const now = Date.now();
  let changed = false;
  for (const c of SYNCED) {
    const before = snap[c];
    const ids = new Set();
    for (const item of state[c]) {
      ids.add(item.id);
      if (before.get(item.id) !== strip(item)) { item.updated = now; changed = true; }
    }
    for (const id of before.keys()) if (!ids.has(id)) { state.tombstones[id] = now; changed = true; }
  }
  if (JSON.stringify(syncedSettings(state.settings)) !== snap.settings) { state.settingsUpdated = now; changed = true; }
  if (JSON.stringify(state.apple.items) !== snap.apple) { state.apple.updated = now; changed = true; }
  if (JSON.stringify(state.done) !== snap.done || JSON.stringify(state.ext) !== snap.ext) changed = true;
  return changed;
}
takeSnapshot();

const listeners = new Set();
const changeListeners = new Set();
export const getState = () => state;
export const subscribe = (fn) => listeners.add(fn);
// Called when the user changed something that should be synced to other devices.
export const onUserChange = (fn) => changeListeners.add(fn);

let saveTimer;
export function update(mutator, { fromSync = false } = {}) {
  mutator(state);
  const changed = fromSync ? false : stamp();
  takeSnapshot();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 150);
  listeners.forEach((fn) => fn(state));
  if (changed) changeListeners.forEach((fn) => fn());
}
export function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch (e) {
    // Storage full: drop cached remote data first, it can be re-synced.
    state.cache = defaults().cache;
    localStorage.setItem(KEY, JSON.stringify(state));
  }
}
window.addEventListener('pagehide', save);

export function exportData() {
  const copy = JSON.parse(JSON.stringify(state));
  copy.connections = defaults().connections;   // never export sign-ins
  copy.cache = defaults().cache;
  return JSON.stringify(copy, null, 2);
}
export function importData(text) {
  const parsed = JSON.parse(text);
  if (typeof parsed !== 'object' || !parsed.settings) throw new Error('Not a dashboard backup file');
  const keep = state.connections;
  state = merge(defaults(), parsed);
  state.connections = keep;
  update(() => {});
}
export function resetAll() {
  state = defaults();
  takeSnapshot();
  save();
  listeners.forEach((fn) => fn(state));
}

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
