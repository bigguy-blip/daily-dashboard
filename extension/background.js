// Reads the pages the person turned on and hands what it finds to the dashboard tab. This lives here and
// not in the popup because the popup closes, and its code stops, as soon as another tab comes to the front.
importScripts('sites.js');

// Waiting to be handed over, all in chrome.storage.local:
//   pending  the latest Robinhood reading
//   items    { key: latest reading of one inbox, calendar or list }
//   add      tasks the person saved from a page

// Runs inside the dashboard page and resolves once the dashboard says it has the data.
function handOver(type, payload) {
  return new Promise((resolve) => {
    const done = (r) => { clearInterval(again); clearTimeout(stop); removeEventListener('message', answer); resolve(r); };
    const answer = (ev) => {
      if (ev.source !== window || ev.data?.source !== 'daily-dashboard' || ev.data.type !== `${type}-received`) return;
      done(ev.data.error ? { ok: false, error: String(ev.data.error) } : { ok: true });
    };
    const send = () => window.postMessage({ source: 'daily-dashboard-extension', type, v: 1, ...payload }, location.origin);
    addEventListener('message', answer);
    // The dashboard may still be starting, so ask again until it answers. It ignores repeats by id.
    const again = setInterval(send, 500);
    const stop = setTimeout(() => done({ ok: false, error: 'The dashboard didn\u2019t answer. Refresh it to get the latest version, then try again.' }), 8000);
    send();
  });
}

// What the open dashboard understands: "holdings-v1 items-v1", or '' when the page isn't the dashboard.
const abilities = () => document.querySelector('meta[name="daily-dashboard"]')?.content || '';
const TOO_OLD = 'Your dashboard is an older version that can only take Robinhood, so your other apps were not brought in. Refresh the dashboard and try again. What was read is kept here until it works.';
const NO_CHATS = 'Your dashboard needs an update before it can show Slack and Teams. Refresh it and try again. Your other apps are up to date.';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bare = (url) => (url || '').split(/[?#]/)[0];
const get = async (key) => (await chrome.storage.local.get(key))[key];
const allowed = (origins) => chrome.permissions.contains({ origins });
const originOf = (url) => `${new URL(url).origin}/*`;

// Changes to stored readings run one at a time, so two pages read at once can't undo each other.
let queue = Promise.resolve();
const inTurn = (fn) => { const p = queue.then(fn); queue = p.catch(() => {}); return p; };

const loaded = (tabId) => new Promise((resolve) => {
  const finish = () => { chrome.tabs.onUpdated.removeListener(watch); clearTimeout(timer); resolve(); };
  const watch = (id, info) => { if (id === tabId && info.status === 'complete') finish(); };
  const timer = setTimeout(finish, 15000);
  chrome.tabs.onUpdated.addListener(watch);
  chrome.tabs.get(tabId).then((t) => { if (t.status === 'complete') finish(); }, finish);
});

// The dashboard, if the person linked it and Chrome still allows it.
async function dashboardUrl() {
  const url = await get('dashboard');
  return url && await allowed([originOf(url)]) ? url : null;
}
const dashboardTab = async (url) => (await chrome.tabs.query({ url: originOf(url) })).find((t) => bare(t.url) === url);

// ---------- handing over ----------
// quiet: an automatic update. It only uses a dashboard tab that is already open and never brings it to the front.
let delivering = Promise.resolve();
const deliver = (opts) => { const p = delivering.then(() => deliverNow(opts)); delivering = p.catch(() => {}); return p; };

async function deliverNow({ tabId, url, quiet }) {
  const { pending, items = {}, add = [] } = await chrome.storage.local.get(['pending', 'items', 'add']);
  const sources = Object.values(items);
  if (!pending && !sources.length && !add.length) return { ok: false, nothing: true, error: 'There is nothing to send yet.' };
  let tab;
  if (tabId) tab = await chrome.tabs.get(tabId);
  else {
    tab = await dashboardTab(url);
    if (!tab && quiet) return { ok: false, waiting: true };
    tab ||= await chrome.tabs.create({ url, active: false });
  }
  await loaded(tab.id);
  const can = (await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: abilities }))[0].result.split(' ');
  // A dashboard from before Slack and Teams would refuse everything if they were in it, so they wait here.
  const ready = can.includes('chats-v1') ? sources : sources.filter((s) => !s.chats);
  const held = ready.length < sources.length;
  const send = async (type, payload) => (await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: handOver, args: [type, { ...payload, auto: !!quiet }] }))[0].result
    || { ok: false, error: 'The dashboard couldn\u2019t be reached.' };
  let result = { ok: true };
  if (ready.length || add.length) {
    result = can.includes('holdings-v1') && !can.includes('items-v1') ? { ok: false, error: TOO_OLD } : await send('items', { id: crypto.randomUUID(), sources: ready, add });
    if (result.ok) {
      await inTurn(async () => {
        // Newer readings may have arrived while these were being handed over; keep those.
        const now = await chrome.storage.local.get(['items', 'add']);
        for (const s of ready) if (now.items?.[s.key]?.readAt === s.readAt) delete now.items[s.key];
        const sent = new Set(add.map((t) => t.id));
        await chrome.storage.local.set({ items: now.items || {}, add: (now.add || []).filter((t) => !sent.has(t.id)) });
      });
    }
  }
  if (pending) {
    const r = await send('holdings', pending);
    if (r.ok) await inTurn(async () => { if ((await get('pending'))?.id === pending.id) await chrome.storage.local.remove('pending'); });
    else if (result.ok) result = r;
  }
  if (result.ok && held) result = { ok: false, error: NO_CHATS };
  if (result.ok && !quiet) {
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  }
  return { ...result, items: ready.length + add.length, holdings: !!pending };
}

// ---------- reading ----------
async function readOnce(tabId, site) {
  // A page that Chrome has paused never answers.
  const asleep = sleep(5000).then(() => [{ result: { ok: false, reason: 'asleep' } }]);
  const [{ result }] = await Promise.race([chrome.scripting.executeScript({ target: { tabId }, files: [site.id === 'robinhood' ? 'reader.js' : 'collect.js'] }), asleep]);
  return result;
}
// What has to stay the same for a reading to count as settled. Prices move, so they are left out.
const shapeOf = (site, r) => JSON.stringify(site.id === 'robinhood' ? [r.holdings.map((h) => [h.symbol, h.shares, h.cost]), r.skipped] : r.source);

function keep(site, r, url) {
  return inTurn(async () => {
    if (site.id === 'robinhood') {
      await chrome.storage.local.set({ pending: { id: crypto.randomUUID(), broker: 'robinhood', holdings: r.holdings, skipped: r.skipped, readAt: Date.now() } });
      return;
    }
    const { items = {}, homes = {}, seen = {} } = await chrome.storage.local.get(['items', 'homes', 'seen']);
    items[r.source.key] = { ...r.source, readAt: Date.now() };
    // Remembers which Canvas or Outlook address the person uses, for "Update everything now".
    if (url && ['canvas', 'outlook', 'outcal', 'todo', 'classroom', 'teams'].includes(site.id)) homes[site.id] = bare(url);
    // The workspace without the channel, so no conversation is opened on purpose.
    if (url && site.id === 'slack') homes.slack = url.match(/^https:\/\/app\.slack\.com\/client\/[A-Z0-9]+/)?.[0] || site.open;
    seen[site.id] = Date.now();
    await chrome.storage.local.set({ items, homes, seen });
  });
}

// Pages fill in after they load, so wait for two readings in a row that agree.
async function readSettled(tabId, site) {
  let last = '';
  let r;
  for (const wait of [1500, 1500, 2000, 3000, 4000, 6000]) {
    await sleep(wait);
    r = await readOnce(tabId, site);
    if (r?.reason === 'asleep') return r;
    if (!r?.ok) { last = ''; continue; }
    const shape = shapeOf(site, r);
    if (shape === last) return r;
    last = shape;
  }
  return r?.ok ? { ok: false, reason: 'not-settled' } : r;
}

// ---------- automatic updates ----------
// Pages the person has open are read where they are. The rest are visited in the tab behind the dot, further down.
const reading = new Set();
async function readQuietly(tabId, site) {
  if (reading.has(tabId)) return;
  reading.add(tabId);
  try {
    const r = await readSettled(tabId, site);
    const { url } = await chrome.tabs.get(tabId);
    if (r?.ok && siteFor(url)?.id === site.id) await keep(site, r, url);
  } finally { reading.delete(tabId); }
  const dash = await dashboardUrl();
  if (dash) await deliver({ url: dash, quiet: true });
}

// An inbox can stay open all day without loading again, so open tabs are read again now and then.
async function refreshOpenTabs() {
  const dash = await dashboardUrl();
  if (!dash || !(await dashboardTab(dash))) return;
  for (const site of SITES) {
    if (site.id === 'robinhood' || !(await allowed(site.origins))) continue;
    for (const tab of await chrome.tabs.query({ url: site.origins })) {
      if (tab.discarded || tab.status !== 'complete' || siteFor(tab.url)?.id !== site.id || reading.has(tab.id) || opened.has(tab.id)) continue;
      const r = await readOnce(tab.id, site).catch(() => null);
      if (r?.ok) await keep(site, r, tab.url);
    }
  }
  await deliver({ url: dash, quiet: true });
}

chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  // tab.url is only filled in for sites the person allowed.
  if (!tab.url || !(info.url || info.status === 'complete') || opened.has(tabId)) return;
  const dash = await dashboardUrl();
  if (!dash) return;
  try {
    const site = siteFor(tab.url);
    if (site && await allowed(site.origins)) await readQuietly(tabId, site);
    else if (info.status === 'complete' && bare(tab.url) === dash) {
      await chrome.storage.session.remove(['rest', 'trouble']);
      await deliver({ tabId, quiet: true });
      await refreshOpenTabs();
      await round();
    }
  } catch { /* the tab was closed or moved on; the next visit tries again */ }
});
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const dash = await dashboardUrl();
  const tab = dash && await chrome.tabs.get(tabId).catch(() => null);
  if (tab && tab.status === 'complete' && bare(tab.url) === dash) refreshOpenTabs().catch(() => {});
});
chrome.runtime.onInstalled.addListener(() => chrome.alarms.create('refresh', { periodInMinutes: 5 }));
chrome.runtime.onStartup.addListener(() => chrome.alarms.create('refresh', { periodInMinutes: 5 }));
chrome.alarms.onAlarm.addListener(() => { refreshOpenTabs().then(() => round()).catch(() => {}); });

// ---------- the tab behind the dot ----------
// One tab in a collapsed, unnamed tab group visits the apps that aren't open anyway, one after another.
// chrome.storage.session: hidden { tab, group }, visited { app: time }, rest (the person closed it), trouble { app: reason }
const EVERY = 15 * 60e3;
const PARKED = chrome.runtime.getURL('parked.html');
const opened = new Set();
const session = async (key) => (await chrome.storage.session.get(key))[key];
const mark = (key, id, value) => inTurn(async () => { const all = (await session(key)) || {}; if (value) all[id] = value; else delete all[id]; await chrome.storage.session.set({ [key]: all }); });

async function hiddenTab() {
  const { tab: id, group } = (await session('hidden')) || {};
  const tab = id && await chrome.tabs.get(id).catch(() => null);
  return tab && tab.groupId === group ? tab : null;
}
async function closeHidden() {
  const tab = await hiddenTab();
  await chrome.storage.session.remove('hidden');
  if (tab && !tab.active) await chrome.tabs.remove(tab.id).catch(() => {});
}
async function openHidden(windowId) {
  const have = await hiddenTab();
  if (have) return have;
  // Chrome brings tabs back after a restart, under new ids.
  const old = (await chrome.tabs.query({ url: PARKED })).filter((t) => !t.active);
  if (old.length) await chrome.tabs.remove(old.map((t) => t.id));
  const tab = await chrome.tabs.create({ url: PARKED, active: false, ...(windowId && { windowId }) });
  const group = await chrome.tabs.group({ tabIds: [tab.id], ...(windowId && { createProperties: { windowId } }) });
  await chrome.tabGroups.update(group, { collapsed: true, title: '', color: 'grey' });
  await chrome.tabs.update(tab.id, { autoDiscardable: false });
  await chrome.storage.session.set({ hidden: { tab: tab.id, group } });
  return chrome.tabs.get(tab.id);
}

// Chrome pauses pages in a collapsed group, except pages that hold a lock. So each page takes one while it is read.
const stayAwake = () => { if (!window.dashboardAwake) { window.dashboardAwake = true; navigator.locks?.request('daily-dashboard-reading', () => new Promise(() => {})); } };
const wake = (tabId) => chrome.scripting.executeScript({ target: { tabId }, func: stayAwake, injectImmediately: true }).catch(() => {});
function goTo(tabId, url) {
  return new Promise((resolve) => {
    let started = false;
    const finish = () => { chrome.tabs.onUpdated.removeListener(watch); clearTimeout(timer); resolve(); };
    const watch = (id, info) => {
      if (id !== tabId || !info.status) return;
      if (info.status === 'loading') started = true;
      wake(tabId);
      if (started && info.status === 'complete') finish();
    };
    const timer = setTimeout(finish, 20000);
    chrome.tabs.onUpdated.addListener(watch);
    chrome.tabs.update(tabId, { url }).catch(finish);
  });
}
async function visit(tab, site, url) {
  await goTo(tab.id, url);
  const now = await chrome.tabs.get(tab.id);
  // Sent somewhere else, usually to a sign-in page.
  if (siteFor(now.url)?.id !== site.id) return { ok: false, reason: 'sign-in' };
  await wake(tab.id);
  let r = await readSettled(tab.id, site);
  if (r?.reason === 'asleep') {
    await chrome.tabGroups.update(now.groupId, { collapsed: false });
    r = await readSettled(tab.id, site);
    await chrome.tabGroups.update(now.groupId, { collapsed: true });
  }
  if (r?.ok) await keep(site, r, now.url);
  return r?.ok ? { ok: true } : { ok: false, reason: r?.reason || 'not-found' };
}

// all: the person pressed "Update everything now". Otherwise only apps that are due and not open in a tab.
let rounds = Promise.resolve();
const round = (all) => { const p = rounds.then(() => roundNow(all)); rounds = p.catch(() => {}); return p; };
async function roundNow(all) {
  const dash = await dashboardUrl();
  const home = dash && await dashboardTab(dash);
  const on = (await get('background')) !== false;
  if (!all && (!home || !on || await session('rest'))) { if (!home || !on) await closeHidden(); return []; }
  const homes = (await get('homes')) || {};
  const report = [];
  let tab;
  try {
    for (const site of SITES) {
      if (site.id === 'robinhood' || !(await allowed(site.origins))) continue;
      const hidden = await hiddenTab();
      const open = (await chrome.tabs.query({ url: site.origins })).find((t) => t.id !== hidden?.id && !t.discarded && siteFor(t.url)?.id === site.id);
      const [visited, trouble] = [(await session('visited')) || {}, (await session('trouble')) || {}];
      if (!all && (open || trouble[site.id] === 'sign-in' || Date.now() - (visited[site.id] || 0) < EVERY)) continue;
      const url = homes[site.id] || site.open;
      let r;
      try {
        if (open) { r = await readSettled(open.id, site); if (r?.ok) await keep(site, r, open.url); }
        else if (!url) r = { ok: false, reason: 'visit-once' };
        else {
          tab = await openHidden(home?.windowId);
          if (tab.active) return report; // the person is looking at it
          opened.add(tab.id);
          await chrome.storage.session.set({ now: site.name });
          await mark('visited', site.id, Date.now());
          r = await visit(tab, site, url);
        }
      } catch { r = { ok: false, reason: 'not-found' }; }
      await mark('trouble', site.id, r?.ok ? null : r?.reason || 'not-found');
      report.push(r?.ok ? { name: site.name, ok: true } : { name: site.name, reason: r?.reason || 'not-found' });
      if (tab && !(await hiddenTab())) break; // closed or taken out of the group in the meantime
    }
  } finally {
    await chrome.storage.session.remove('now');
    if (tab) {
      if (on && await hiddenTab()) await goTo(tab.id, PARKED);
      else await closeHidden();
      opened.delete(tab.id);
    }
  }
  if (dash && report.some((r) => r.ok)) await deliver({ url: dash, quiet: true });
  return report;
}
async function updateAll() {
  const report = await round(true);
  const dash = await dashboardUrl();
  return { report, sent: dash ? await deliver({ url: dash, quiet: true }) : { ok: false } };
}

chrome.tabs.onRemoved.addListener(async (tabId, { isWindowClosing }) => {
  const hidden = await session('hidden');
  if (hidden?.tab === tabId) {
    await chrome.storage.session.remove('hidden');
    // Closing it means "not now". It comes back when the dashboard is opened again.
    if (!isWindowClosing) await chrome.storage.session.set({ rest: true });
  } else if (hidden) {
    const dash = await dashboardUrl();
    if (!dash || !(await dashboardTab(dash))) await closeHidden();
  }
});

chrome.runtime.onMessage.addListener((msg, _from, reply) => {
  if (msg?.type === 'update-all') { updateAll().then(reply, (err) => reply({ report: [], sent: { ok: false, error: err.message } })); return true; }
  if (msg?.type === 'refresh') { refreshOpenTabs().then(() => round()).then(() => reply({}), () => reply({})); return true; }
  if (msg?.type !== 'deliver') return false;
  deliver(msg).catch((err) => ({ ok: false, error: err.message })).then(async (r) => {
    // Kept so the popup can show it if it was closed in the meantime.
    if (!r.ok) await chrome.storage.session.set({ problem: r.error });
    await chrome.action.setBadgeText({ text: r.ok ? '' : '!' });
    reply(r);
  });
  return true;
});
