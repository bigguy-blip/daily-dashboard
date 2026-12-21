const HOLDINGS_PAGE = 'https://robinhood.com/account/investing';
const main = document.getElementById('main');
const title = document.getElementById('title');
const money = (n) => n.toLocaleString(undefined, { style: 'currency', currency: 'USD' });

// Page text is only ever added as text, never as HTML.
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const show = (heading, ...kids) => { title.textContent = heading; main.replaceChildren(...kids); };
const p = (s, className = '') => el('p', { textContent: s, className });
const button = (label, onclick, className = '') => el('button', { textContent: label, onclick, className });
const list = (hs) => el('ul', {}, ...hs.map((h) => el('li', {}, el('b', { textContent: h.symbol }),
  el('span', { textContent: `${h.shares.toLocaleString(undefined, { maximumFractionDigits: 8 })} ${h.kind === 'crypto' ? 'coins' : 'shares'}` }), el('span', { textContent: money(h.shares * h.price) }))));
const count = (n) => `${n} holding${n === 1 ? '' : 's'}`;
const openRobinhood = () => button('Open my Robinhood holdings', () => { chrome.tabs.create({ url: HOLDINGS_PAGE }); });

const isRobinhood = (u) => u?.protocol === 'https:' && /(^|\.)robinhood\.com$/.test(u.hostname);
const origins = (url) => ['https://robinhood.com/*', `${new URL(url).origin}/*`];
const allowed = (url) => chrome.permissions.contains({ origins: origins(url) });

async function send(target, btn) {
  btn.disabled = true;
  btn.textContent = 'Sending…';
  const r = await chrome.runtime.sendMessage({ type: 'deliver', ...target });
  if (r.ok) show('Sent', p('Check the list in your dashboard and confirm it there. Nothing changes until you do.'));
  else { btn.disabled = false; btn.textContent = 'Try again'; btn.before(p(r.error, 'bad')); }
}

const WHY = {
  'no-table': 'No holdings table on this page. Open your Investing page, wait for the list to load, then click this icon again.',
  'no-rows': 'The holdings table is empty. If you do have holdings, wait for the list to load and try again.',
  'only-options': 'Only options are listed here, and those can\u2019t be brought in yet.',
  unreadable: 'The table is there but its numbers couldn\u2019t be read reliably, so nothing was taken. Robinhood may have changed its page. The CSV import in Finances still works.',
};

async function onRobinhood(tab) {
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['reader.js'] });
  if (!result?.ok) return show('Nothing to bring in yet', p(WHY[result?.reason] || WHY['no-table']), openRobinhood());
  const { holdings, skipped, options } = result;
  await chrome.storage.local.set({ pending: { id: crypto.randomUUID(), broker: 'robinhood', holdings, skipped, readAt: Date.now() } });
  const { dashboard } = await chrome.storage.local.get('dashboard');
  const linked = dashboard && await allowed(dashboard);
  show(`Found ${count(holdings.length)}`, list(holdings),
    ...(skipped.length ? [p(`Couldn\u2019t read ${skipped.join(', ')}, so ${skipped.length === 1 ? 'it is' : 'they are'} left out.`, 'bad')] : []),
    ...(options ? [p('Options aren\u2019t included.', 'soft')] : []),
    linked ? button('Send to my dashboard', (ev) => send({ url: dashboard }, ev.target)) : p('Now open your dashboard in this browser and click this icon there.'),
    p('Read from this page only. The extension sends nothing outside your browser.', 'soft'));
}

async function onDashboard(tab, url) {
  const address = url.origin + url.pathname;
  const { pending } = await chrome.storage.local.get('pending');
  const { dashboard } = await chrome.storage.local.get('dashboard');
  const linked = dashboard === address && await allowed(address);
  const kids = [];
  if (pending) kids.push(p(`${count(pending.holdings.length)} ready to bring in.`), list(pending.holdings), button('Bring them in', (ev) => send({ tabId: tab.id }, ev.target)));
  else kids.push(p(linked ? 'Automatic updates are on. Whenever you look at your Robinhood holdings in this browser, your dashboard updates by itself.' : 'Open your Robinhood holdings and click this icon there.'), openRobinhood());
  if (!linked) {
    kids.push(button('Update automatically from now on', async () => {
      // Saved first: Chrome can close this popup while its permission question is open.
      await chrome.storage.local.set({ dashboard: address });
      if (await chrome.permissions.request({ origins: origins(address) })) onDashboard(tab, url);
    }, 'quiet'), p('After this, just opening your Robinhood holdings updates your dashboard. Chrome will ask you to allow robinhood.com and this dashboard.', 'soft'));
  } else {
    kids.push(button('Turn off automatic updates', async () => {
      await chrome.storage.local.remove(['dashboard', 'pending']);
      await chrome.permissions.remove({ origins: origins(address) });
      onDashboard(tab, url);
    }, 'quiet'));
  }
  show('Your dashboard', ...kids);
}

(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let url = null;
  try { url = new URL(tab.url); } catch { /* no address for this tab */ }
  const { problem } = await chrome.storage.session.get('problem');
  await chrome.storage.session.remove('problem');
  await chrome.action.setBadgeText({ text: '' });
  if (isRobinhood(url)) await onRobinhood(tab);
  else {
    let dash = false;
    if (/^https?:$/.test(url?.protocol)) {
      try {
        const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => !!document.querySelector('meta[name="daily-dashboard"][content~="holdings-v1"]') });
        dash = result;
      } catch { /* Chrome's own pages and its store can't be read */ }
    }
    if (dash) await onDashboard(tab, url);
    else show('Bring in your holdings', p('1. Open your Robinhood holdings and sign in.'), p('2. Click this icon there to read them.'), p('3. Check them in your dashboard and confirm.'), openRobinhood());
  }
  if (problem) main.prepend(p(problem, 'bad'));
})().catch((err) => show('Something went wrong', p(err.message, 'bad')));
