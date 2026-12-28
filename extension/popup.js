const main = document.getElementById('main');
const title = document.getElementById('title');
const money = (n) => n.toLocaleString(undefined, { style: 'currency', currency: 'USD' });

// Page text is only ever added as text, never as HTML.
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const show = (heading, ...kids) => { title.textContent = heading; main.replaceChildren(...kids.filter(Boolean)); };
const p = (s, className = '') => el('p', { textContent: s, className });
const button = (label, onclick, className = '') => el('button', { textContent: label, onclick, className });
const row = (a, b, c = '') => el('li', {}, el('b', { textContent: a }), el('span', { textContent: b }), el('span', { textContent: c }));
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const read = (keys) => chrome.storage.local.get(keys);
const allowed = (origins) => chrome.permissions.contains({ origins });
const originOf = (url) => `${new URL(url).origin}/*`;
const PRIVATE = 'Read from pages you are signed in to. The extension sends nothing outside your browser.';

const holdingRows = (hs) => hs.map((h) => row(h.symbol, `${h.shares.toLocaleString(undefined, { maximumFractionDigits: 8 })} ${h.kind === 'crypto' ? 'coins' : 'shares'}`, money(h.shares * h.price)));
const partOf = (s) => (s.chats ? [s.chats, 'unread chat'] : s.emails ? [s.emails, 'email'] : s.events ? [s.events, 'event'] : [s.tasks, 'task']);
const sourceRow = (s) => { const [list, word] = partOf(s); return row(plural(list.length, word), s.label); };

async function send(target, btn) {
  btn.disabled = true;
  btn.textContent = 'Sending…';
  const r = await chrome.runtime.sendMessage({ type: 'deliver', ...target });
  if (r.ok) show(r.items ? 'Your apps are in' : 'Sent', p(r.holdings ? 'If your dashboard asks about Robinhood, check the list and confirm it there.' : 'They are in your dashboard now.'));
  else { btn.disabled = false; btn.textContent = 'Try again'; btn.before(p(r.error, 'bad')); }
}
async function sendButton() {
  const { dashboard } = await read('dashboard');
  return dashboard && await allowed([originOf(dashboard)])
    ? button('Send to my dashboard', (ev) => send({ url: dashboard }, ev.target))
    : p('Now open your dashboard in this browser and click this icon there.');
}

const WHY_RH = {
  'no-table': 'No holdings table on this page. Open your Investing page, wait for the list to load, then click this icon again.',
  'no-rows': 'The holdings table is empty. If you do have holdings, wait for the list to load and try again.',
  'only-options': 'Only options are listed here, and those can\u2019t be brought in yet.',
  unreadable: 'The table is there but its numbers couldn\u2019t be read reliably, so nothing was taken. Robinhood may have changed its page. The CSV import in Finances still works.',
};
const WHY = {
  'not-inbox': 'Open your inbox, then click this icon again.',
  'not-list': 'Open your to-do list, then click this icon again.',
  empty: 'This inbox is empty.',
  'not-found': 'Nothing to read here yet. Wait for the page to finish loading and try again.',
  'not-settled': 'The page was still loading.',
  unreadable: 'This page couldn\u2019t be read reliably, so nothing was taken. It may have changed, or be in a language other than English.',
  'sign-in': 'Sign in first.',
  asleep: 'Chrome had paused this page. It will be tried again.',
  'visit-once': 'Open it once, so the extension knows your school\u2019s address.',
};

async function onRobinhood(tab) {
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['reader.js'] });
  if (!result?.ok) return show('Nothing to bring in yet', p(WHY_RH[result?.reason] || WHY_RH['no-table']), button('Open my Robinhood holdings', () => { chrome.tabs.create({ url: SITES[0].home }); }));
  const { holdings, skipped, options } = result;
  await chrome.storage.local.set({ pending: { id: crypto.randomUUID(), broker: 'robinhood', holdings, skipped, readAt: Date.now() } });
  show(`Found ${plural(holdings.length, 'holding')}`, el('ul', {}, ...holdingRows(holdings)),
    skipped.length && p(`Couldn\u2019t read ${skipped.join(', ')}, so ${skipped.length === 1 ? 'it is' : 'they are'} left out.`, 'bad'),
    options && p('Options aren\u2019t included.', 'soft'), await sendButton(), p(PRIVATE, 'soft'));
}

async function onSite(tab, site) {
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['collect.js'] });
  if (!result?.ok) return show(site.name, p(WHY[result?.reason] || WHY['not-found']));
  const s = result.source;
  const { items = {} } = await read('items');
  items[s.key] = { ...s, readAt: Date.now() };
  await chrome.storage.local.set({ items });
  const [list, word] = partOf(s);
  const when = (x) => (x.start || x.date ? new Date(x.start || x.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : x.due ? new Date(`${x.due}T12:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '');
  show(`Found ${plural(list.length, word)}`, el('ul', { className: 'wide' }, ...list.slice(0, 50).map((x) => el('li', {}, el('span', { textContent: x.title || x.subject || x.name }), el('span', { textContent: x.name ? x.count || '' : when(x) })))),
    await sendButton(), p(PRIVATE, 'soft'));
}

// Each app is a switch. Turning one on is Chrome's own permission question for that site.
async function onDashboard(tab, url) {
  const address = url.origin + url.pathname;
  const { pending, items = {}, dashboard, seen = {}, background = true } = await read(['pending', 'items', 'dashboard', 'seen', 'background']);
  const { trouble = {} } = await chrome.storage.session.get('trouble');
  const linked = dashboard === address && await allowed([originOf(address)]);
  const waiting = [...(pending ? [row(plural(pending.holdings.length, 'holding'), 'Robinhood')] : []), ...Object.values(items).map(sourceRow)];
  const on = new Map(await Promise.all(SITES.map(async (s) => [s.id, linked && await allowed(s.origins)])));
  const ask = async (sites) => {
    // Saved first: Chrome can close this popup while its permission question is open.
    await chrome.storage.local.set({ dashboard: address });
    if (await chrome.permissions.request({ origins: [...new Set([originOf(address), ...sites.flatMap((s) => s.origins)])] })) { chrome.runtime.sendMessage({ type: 'refresh' }); onDashboard(tab, url); }
  };
  const off = async (site) => {
    // Outlook mail and calendar share one address, so they turn off together.
    await chrome.permissions.remove({ origins: site.origins });
    const { items: left = {}, pending: held } = await read(['items', 'pending']);
    for (const k of Object.keys(left)) if (left[k].site === site.id) delete left[k];
    await chrome.storage.local.set({ items: left });
    if (site.id === 'robinhood' && held) await chrome.storage.local.remove('pending');
    onDashboard(tab, url);
  };
  const switches = el('ul', { className: 'sites' }, ...SITES.map((s) => {
    const box = el('input', { type: 'checkbox', checked: on.get(s.id), onchange: () => { if (box.checked) { box.checked = false; ask([s]); } else off(s); } });
    const last = on.get(s.id) && seen[s.id] ? `, read ${new Date(seen[s.id]).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : '';
    const problem = on.get(s.id) && ['sign-in', 'visit-once'].includes(trouble[s.id]) ? WHY[trouble[s.id]] : '';
    return el('li', {}, el('label', {}, box, el('span', { textContent: s.name }), el('small', { textContent: problem || s.what + last, className: problem && 'bad' })));
  }));
  const anyOn = [...on].some(([id, yes]) => yes && id !== 'robinhood');
  const status = el('div');
  const update = button('Update everything now', async () => {
    update.disabled = true; update.textContent = 'Reading your apps…';
    const now = (changes) => { if (changes.now?.newValue) update.textContent = `Reading ${changes.now.newValue}…`; };
    chrome.storage.session.onChanged.addListener(now);
    const { report, sent } = await chrome.runtime.sendMessage({ type: 'update-all' });
    chrome.storage.session.onChanged.removeListener(now);
    update.disabled = false; update.textContent = 'Update everything now';
    status.replaceChildren(...report.map((r) => p(r.ok ? `${r.name}: updated` : `${r.name}: ${WHY[r.reason] || WHY['not-found']}`, r.ok ? 'soft' : 'bad')), ...(sent.error && !sent.nothing ? [p(sent.error, 'bad')] : []));
  });
  const steady = el('input', { type: 'checkbox', checked: background, onchange: async () => { await chrome.storage.local.set({ background: steady.checked }); chrome.runtime.sendMessage({ type: 'refresh' }); } });
  const refresh = el('ul', { className: 'sites' }, el('li', {}, el('label', {}, steady, el('span', { textContent: 'Refresh in the background' }), el('small', { textContent: 'Every 15 minutes' }))));
  show('Your dashboard',
    waiting.length && el('ul', {}, ...waiting), waiting.length && button('Bring them in', (ev) => send({ tabId: tab.id }, ev.target)),
    p(anyOn ? 'Apps that are on stay up to date while your dashboard is open.' : 'Turn on the apps you use. You only need to be signed in to them in this browser. No keys or passwords.'),
    switches, ![...on.values()].every(Boolean) && button('Turn on all', () => ask(SITES), 'quiet'),
    anyOn && refresh, anyOn && update, status, p(PRIVATE, 'soft'));
}

// Any other page: save it as a task.
async function onOther(tab) {
  let picked = '';
  try { [{ result: picked }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => String(getSelection()).trim().slice(0, 500) }); } catch { return show('Daily Dashboard', p('This page can\u2019t be read. Open one of your apps, your dashboard or any website, and click this icon there.')); }
  const name = el('input', { type: 'text', value: (picked.split('\n')[0] || tab.title || '').slice(0, 200), maxLength: 200 });
  const due = el('input', { type: 'date' });
  const save = button('Save to my dashboard', async (ev) => {
    if (!name.value.trim()) { name.focus(); return; }
    const { add = [] } = await read('add');
    await chrome.storage.local.set({ add: [...add, { id: `web-${crypto.randomUUID()}`, title: name.value.trim(), due: due.value, link: tab.url.split('#')[0], notes: picked === name.value ? '' : picked }] });
    const { dashboard } = await read('dashboard');
    if (dashboard && await allowed([originOf(dashboard)])) await chrome.runtime.sendMessage({ type: 'deliver', url: dashboard, quiet: true }).catch(() => {});
    show('Saved', p('It will be in Tasks the next time your dashboard is open.'));
  });
  show('Save this page as a task', el('label', {}, 'Task', name), el('label', {}, 'Due (optional)', due), save,
    p('The extension can\u2019t read this site by itself. Select text on the page first to use it as the task.', 'soft'));
}

(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let url = null;
  try { url = new URL(tab.url); } catch { /* no address for this tab */ }
  const { problem } = await chrome.storage.session.get('problem');
  await chrome.storage.session.remove('problem');
  await chrome.action.setBadgeText({ text: '' });
  const site = url && siteFor(url.href);
  if (url?.protocol === 'https:' && /(^|\.)robinhood\.com$/.test(url.hostname)) await onRobinhood(tab);
  else if (site) await onSite(tab, site);
  else {
    let dash = false;
    if (/^https?:$/.test(url?.protocol)) {
      try {
        const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => !!document.querySelector('meta[name="daily-dashboard"][content~="holdings-v1"]') });
        dash = result;
      } catch { /* Chrome's own pages and its store can't be read */ }
    }
    if (dash) await onDashboard(tab, url);
    else await onOther(tab);
  }
  if (problem) main.prepend(p(problem, 'bad'));
})().catch((err) => show('Something went wrong', p(err.message, 'bad')));
