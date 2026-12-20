// Local-first state store. Everything lives in localStorage on this device.
const KEY = 'dash.v1';

export const WIDGETS = {
  today: 'Today',
  tasks: 'Tasks',
  calendar: 'Calendar',
  inbox: 'Inbox',
  reminders: 'Reminders',
};

const defaults = () => ({
  settings: {
    name: '',
    theme: 'auto',          // auto | light | dark
    accent: '#4f6bff',
    weekStart: 0,           // 0 = Sunday, 1 = Monday
    clock24: false,
    showSamples: true,
    order: ['today', 'tasks', 'calendar', 'inbox', 'reminders'],
    hidden: [],
    wide: ['inbox', 'calendar'],
    googleClientId: '',
    msClientId: '',
    corsProxy: '',
  },
  tasks: [],
  reminders: [],
  events: [],               // events created inside the dashboard
  rules: [],                // user email rules {id, field, contains, category}
  connections: { google: null, microsoft: null, ics: [] },
  cache: { emails: {}, events: {}, synced: {} }, // keyed by source id
});

function merge(base, saved) {
  const out = { ...base, ...saved };
  out.settings = { ...base.settings, ...(saved.settings || {}) };
  out.connections = { ...base.connections, ...(saved.connections || {}) };
  out.cache = { ...base.cache, ...(saved.cache || {}) };
  // add any widget introduced after the user saved their layout
  for (const w of Object.keys(WIDGETS)) if (!out.settings.order.includes(w)) out.settings.order.push(w);
  out.settings.order = out.settings.order.filter((w) => WIDGETS[w]);
  return out;
}

let state;
try {
  state = merge(defaults(), JSON.parse(localStorage.getItem(KEY) || '{}'));
} catch {
  state = defaults();
}

const listeners = new Set();
export const getState = () => state;
export const subscribe = (fn) => listeners.add(fn);

let saveTimer;
export function update(mutator) {
  mutator(state);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 150);
  listeners.forEach((fn) => fn(state));
}
export function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch (e) {
    // Storage full: drop cached remote data first, it can be re-synced.
    state.cache = { emails: {}, events: {}, synced: {} };
    localStorage.setItem(KEY, JSON.stringify(state));
  }
}

export function exportData() {
  const copy = JSON.parse(JSON.stringify(state));
  copy.connections.google = null;       // never export tokens
  copy.connections.microsoft = null;
  copy.cache = defaults().cache;
  return JSON.stringify(copy, null, 2);
}
export function importData(text) {
  const parsed = JSON.parse(text);
  if (typeof parsed !== 'object' || !parsed.settings) throw new Error('Not a dashboard backup file');
  state = merge(defaults(), parsed);
  save();
  listeners.forEach((fn) => fn(state));
}
export function resetAll() {
  state = defaults();
  save();
  listeners.forEach((fn) => fn(state));
}

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
