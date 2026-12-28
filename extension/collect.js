// Runs in a tab the person has open and reads what is on the screen: an inbox, a calendar or a to-do list.
// Like reader.js it makes no requests, clicks nothing, and never touches cookies, sign-ins or message bodies.
// The value of the last expression is what chrome.scripting.executeScript returns.
(() => {
  const url = location.href;
  const clean = (s) => String(s || '').replace(/[\u202f\u00a0\s]+/g, ' ').replace(/[\u200b-\u200f\u202a-\u202e\ue000-\uf8ff]/g, '').trim();
  const text = (el) => clean(el?.textContent);
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const hash = (s) => { let h = 5381; for (const c of s) h = (h * 33 + c.charCodeAt(0)) | 0; return (h >>> 0).toString(36); };
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const day = (n) => { const d = new Date(today); d.setDate(d.getDate() + n); return d; };
  const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b\\.?';
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const month = (s) => MONTHS.indexOf(s.slice(0, 3).toLowerCase());
  const own = (el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('');
  // The pieces of visible text inside an element, in order.
  const leaves = (el) => [el, ...el.querySelectorAll('*')].filter((e) => !/^(SCRIPT|STYLE|SVG|TITLE)$/i.test(e.tagName) && !e.closest('svg') && clean(own(e))).map((e) => clean(own(e)));

  // "Tomorrow, 11:59 PM", "Friday", "Dec 22, 11:59pm", "12/22/2026" -> { due, time }, or null when it isn't a date.
  function readDue(raw) {
    const s = clean(raw).toLowerCase().replace(/^(due|by)[: ]+/, '');
    if (!s || s.length > 60) return null;
    let d = null;
    let m;
    if ((m = s.match(new RegExp(`\\b(${MONTH})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!:)(?:,?\\s+(\\d{4}))?`))) || (m = s.match(new RegExp(`\\b(\\d{1,2})\\s+(${MONTH})(?:,?\\s+(\\d{4}))?`)))) {
      const [mo, dd] = /^\d/.test(m[1]) ? [m[2], m[1]] : [m[1], m[2]];
      d = new Date(m[3] ? +m[3] : today.getFullYear(), month(mo), +dd);
      // Without a year, take the one that puts the date nearest to today.
      if (!m[3]) { if (d - today > 200 * 864e5) d.setFullYear(d.getFullYear() - 1); else if (today - d > 200 * 864e5) d.setFullYear(d.getFullYear() + 1); }
    } else if ((m = s.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/))) d = new Date(+(m[3].length === 2 ? `20${m[3]}` : m[3]), +m[1] - 1, +m[2]);
    else if (/^(today|tonight)\b/.test(s)) d = day(0);
    else if (/^tomorrow\b/.test(s)) d = day(1);
    else if (/^yesterday\b/.test(s)) d = day(-1);
    else if ((m = s.match(/^(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/)) && s.replace(/^[a-z]+,?\s*/, '').replace(/^\d{1,2}(:\d\d)?\s*[ap]\.?m\.?$/, '') === '') d = day((DAYS.indexOf(m[1]) - today.getDay() + 7) % 7);
    if (!d || isNaN(d)) return null;
    const t = readTime(s);
    return { due: iso(d), time: t ? `${pad(t[0])}:${pad(t[1])}` : '' };
  }
  function readTime(s) {
    const m = s.match(/\b(\d{1,2})(?::(\d\d))?\s*([ap])\.?m\b/i);
    if (m) return [(+m[1] % 12) + (/p/i.test(m[3]) ? 12 : 0), +(m[2] || 0)];
    const h = s.match(/\b([01]?\d|2[0-3]):(\d\d)\b/);
    return h ? [+h[1], +h[2]] : null;
  }
  // "8:30 AM", with the am/pm borrowed from the end time in "8:30 – 9am".
  const at = (d, s, ap) => { const t = readTime(/[ap]\.?m/i.test(s) || !ap ? s : `${s}${ap}`); if (!t) return null; const x = new Date(d); x.setHours(t[0], t[1]); return x; };
  const stamp = (s) => { const d = new Date(clean(s).replace(/ at /, ' ')); return isNaN(d) ? '' : d.toISOString(); };
  const LONG = new RegExp(`(${MONTH})\\s+(\\d{1,2}),?\\s+(\\d{4})`, 'i');
  const longDate = (s) => { const m = s.match(LONG); return m ? new Date(+m[3], month(m[1]), +m[2]) : null; };

  const event = (id, title, start, end, allDay, extra = {}) => ({ id, title, start: start.toISOString(), end: end.toISOString(), allDay, location: '', ...extra });
  const account = (re) => location.pathname.match(re)?.[1] || '0';
  const done = (site, label, key, part, items, extra = {}) => ({ ok: true, source: { key, site, label, [part]: items, ...extra } });
  const no = (reason) => ({ ok: false, reason });

  function gmail() {
    if (!/^#?(inbox(\/p\d+)?)?$/.test(location.hash.replace('#', '')) || /\/p[2-9]/.test(location.hash)) return no('not-inbox');
    const n = account(/\/u\/(\d+)/);
    const rows = [...document.querySelectorAll('tr.zA')];
    if (!rows.length) return no(document.querySelector('[role="main"]') && /no new mail|your primary tab is empty|inbox is empty/i.test(text(document.querySelector('[role="main"]'))) ? 'empty' : 'not-found');
    const emails = rows.map((r) => {
      const who = [...r.querySelectorAll('.yW [email]')].pop();
      const thread = r.querySelector('[data-legacy-last-message-id], [data-legacy-thread-id]');
      const id = thread?.dataset.legacyLastMessageId || thread?.dataset.legacyThreadId;
      const subject = text(r.querySelector('.bog'));
      const date = stamp(r.querySelector('.xW span[title]')?.title);
      if (!id || !who || !date) return null;
      return { id: `gmail:${id}`, from: `${who.getAttribute('name') || text(who)} <${who.getAttribute('email')}>`, subject: subject || '(no subject)',
        snippet: text(r.querySelector('.y2')).replace(/^[-–—\s]+/, '').slice(0, 200), date, unread: r.classList.contains('zE'),
        link: `https://mail.google.com/mail/u/${n}/#inbox/${thread.dataset.legacyThreadId || id}` };
    }).filter(Boolean);
    return emails.length * 2 >= rows.length ? done('gmail', 'Gmail', `gmail:${n}`, 'emails', emails) : no('unreadable');
  }

  function gcal() {
    const n = account(/\/u\/(\d+)/);
    // Each day column carries its date packed into a number: years since 1970, month and day.
    const days = [...document.querySelectorAll('[data-datekey]')].map((e) => +e.dataset.datekey).filter(Boolean).map((k) => new Date(1970 + (k >> 9), ((k >> 5) & 15) - 1, k & 31)).sort((a, b) => a - b);
    const chips = [...document.querySelectorAll('[data-eventid]')];
    if (!days.length && !chips.length) return no('not-found');
    const seen = new Map();
    let missed = 0;
    for (const c of chips) {
      // Every event has one full description for screen readers, ending in its date:
      // "10am to 11am, Dentist, Brady, Accepted, Location: 5 Main St, December 21, 2026"
      const full = [c, ...c.querySelectorAll('*')].map((e) => ({ e, s: clean(own(e)) || clean(e.getAttribute('aria-label')) })).find((x) => x.s.includes(', ') && LONG.test(x.s));
      if (/^tasks?_/.test(c.dataset.eventid)) continue;
      const ev = full && describe(full.s, full.e, c);
      if (!ev) { missed++; continue; }
      seen.set(`gcal:${c.dataset.eventid}`, event(`gcal:${c.dataset.eventid}`, ...ev, { calendar: 'Google Calendar', link: '' }));
    }
    if (!seen.size && missed) return no('unreadable');
    const events = [...seen.values()];
    const range = days.length ? { from: days[0].toISOString(), to: new Date(days[days.length - 1].getTime() + 864e5).toISOString() } : null;
    return done('gcal', 'Google Calendar', `gcal:${n}`, 'events', events, { range });
  }
  function describe(s, node, chip) {
    const dates = [...s.matchAll(new RegExp(`${MONTH}\\s+\\d{1,2}(?:,?\\s+\\d{4})?(?:\\s*[–-]\\s*(?:${MONTH}\\s+)?\\d{1,2},?\\s+\\d{4})?`, 'gi'))];
    const last = dates[dates.length - 1][0];
    const year = last.match(/\d{4}$/)[0];
    const ends = last.match(new RegExp(`^(${MONTH})\\s+(\\d{1,2})(?:,?\\s+(\\d{4}))?\\s*[–-]\\s*(${MONTH})?\\s*(\\d{1,2})`, 'i'));
    const first = ends ? new Date(+(ends[3] || year), month(ends[1]), +ends[2]) : longDate(last);
    const until = ends ? new Date(+year, month(ends[4] || ends[1]), +ends[5]) : first;
    // A timed event over several days starts with both dates: "December 24, 2026 at 9am to December 26, 2026 at 5pm, Trip, …"
    const span = s.match(new RegExp(`^(${MONTH}\\s+\\d{1,2},?\\s+\\d{4}),? at ([^,]+?) to (${MONTH}\\s+\\d{1,2},?\\s+\\d{4}),? at ([^,]+?), `, 'i'));
    const allDay = s.match(/^all day, /i);
    const times = s.match(/^([\d:]+\s*(?:[ap]\.?m\.?)?)\s*(?:to|–|-)\s*([\d:]+\s*(?:[ap]\.?m\.?)?), /i) || s.match(/^([\d:]+\s*[ap]\.?m\.?)(), /i);
    let start;
    let end;
    if (span) { start = at(longDate(span[1]), span[2]); end = at(longDate(span[3]), span[4]); }
    else if (allDay || (!times && ends)) { start = first; end = new Date(until); end.setDate(end.getDate() + 1); }
    else if (times) {
      const ap = times[2].match(/[ap]\.?m/i)?.[0];
      start = at(first, times[1], ap); end = times[2] ? at(until, times[2]) : start && new Date(+start + 36e5);
      if (start && end && end <= start) end.setDate(end.getDate() + 1);
    }
    if (!start || !end || !first) return null;
    const rest = s.slice((span || allDay || times || [''])[0].length);
    // The title can hold commas, so prefer the visible text that the description starts with.
    const shown = [...chip.querySelectorAll('*')].filter((e) => e !== node && !e.contains(node) && !node.contains(e)).map((e) => clean(own(e))).filter((t) => t && (rest.startsWith(`${t}, `) || rest === t)).sort((a, b) => b.length - a.length)[0];
    const title = shown || rest.split(', ')[0];
    if (LONG.test(title)) return null;
    return [title, start, end, !!(allDay || (!times && !span))];
  }

  function outcal() {
    const events = new Map();
    let missed = 0;
    for (const el of document.querySelectorAll('[role="button"][aria-label], [role="gridcell"] [aria-label]')) {
      const s = clean(el.getAttribute('aria-label'));
      // "Dentist, 8:30 AM to 9:00 AM, Monday, December 21, 2026, 5 Main St, Busy" or "Holiday, all day event, Friday, December 25, 2026"
      const m = s.match(/^(.*?), (all day(?: event)?|[\d:]+\s*(?:[ap]m)?\s*(?:to|–|-)\s*[\d:]+\s*(?:[ap]m)?), (?:[a-z]+day, )?(.*)$/i);
      const date = m && longDate(m[3]);
      if (!date || !m[1]) { if (/all day|\d\s*[ap]m to /i.test(s)) missed++; continue; }
      const allDay = /^all/i.test(m[2]);
      let start = date;
      let end = new Date(+date); end.setDate(end.getDate() + 1);
      if (!allDay) {
        const [a, b] = m[2].split(/\s*(?:to|–|-)\s*/i);
        start = at(date, a, b.match(/[ap]m/i)?.[0]); end = at(date, b);
        if (!start || !end) { missed++; continue; }
        if (end <= start) end.setDate(end.getDate() + 1);
      }
      const id = `outcal:${hash(`${m[1]}|${+start}`)}`;
      events.set(id, event(id, m[1], start, end, allDay, { calendar: 'Outlook', link: '' }));
    }
    if (!events.size) return no(missed ? 'unreadable' : 'not-found');
    const list = [...events.values()];
    const all = list.map((e) => e.start).sort();
    return done('outcal', 'Outlook Calendar', `outcal:${location.hostname}`, 'events', list, { range: { from: all[0], to: list.map((e) => e.end).sort().pop() } });
  }

  function outlook() {
    if (/\/mail\/(\d+\/)?(?!inbox|$)[a-z]+/i.test(location.pathname) && !/\/inbox/i.test(location.pathname)) return no('not-inbox');
    const rows = [...document.querySelectorAll('[role="option"][data-convid]')];
    if (!rows.length) return no('not-found');
    const emails = rows.map((r) => {
      const who = [...r.querySelectorAll('[title]')].find((e) => /\S+@\S+\.\S+/.test(e.title));
      const when = [...r.querySelectorAll('[title]')].find((e) => /\d{1,2}\/\d{1,2}\/\d{4}/.test(e.title));
      const date = when && stamp(when.title.replace(/^[a-z]+,?\s+/i, ''));
      if (!who || !date) return null;
      const name = text(who);
      const words = leaves(r).filter((t) => t !== name && t !== text(when) && t.length > 1);
      return { id: `outlook:${r.dataset.convid}`, from: `${name} <${who.title.match(/[^\s<;,]+@[^\s>;,]+/)[0]}>`, subject: words[0] || '(no subject)', snippet: (words.slice(1).pop() || '').slice(0, 200),
        date, unread: /^unread\b/i.test(clean(r.getAttribute('aria-label'))), link: `${location.origin}/mail/0/inbox/id/${encodeURIComponent(r.dataset.convid)}` };
    }).filter(Boolean);
    return emails.length * 2 >= rows.length ? done('outlook', 'Outlook mail', `outlook:${location.hostname}`, 'emails', emails) : no('unreadable');
  }

  // Google Tasks and Microsoft To Do: every open task has a round "mark complete" button beside it.
  function checklist(site, label, key, link) {
    const boxes = [...document.querySelectorAll('button, [role="checkbox"], [role="button"], input[type="checkbox"]')].filter((b) => /\b(mark|set)\b.*\bcomplete(d)?\b|^complete task/i.test(clean(b.getAttribute('aria-label') || b.title)) && !/not complete|incomplete/i.test(b.getAttribute('aria-label') || '') && b.getAttribute('aria-checked') !== 'true' && !b.checked);
    if (!boxes.length) return no('not-found');
    const tasks = new Map();
    for (const b of boxes) {
      let row = b;
      while (row.parentElement && row.parentElement !== document.body && boxes.every((o) => o === b || !row.parentElement.contains(o))) row = row.parentElement;
      const words = leaves(row).filter((t) => !b.contains(row) && t.length > 1 && !/^(mark|set) /i.test(t));
      const field = [...row.querySelectorAll('input:not([type="checkbox"]), textarea')].map((i) => clean(i.value)).find(Boolean);
      const title = field || words[0];
      if (!title) continue;
      const when = words.filter((t) => t !== title).map(readDue).find(Boolean) || { due: '', time: '' };
      const id = `${site}:${hash(`${title}|${when.due}`)}`;
      tasks.set(id, { id, title, ...when, list: label, link });
    }
    return tasks.size ? done(site, label, key, 'tasks', [...tasks.values()]) : no('unreadable');
  }

  // School lists: each assignment is a link, with its class and due date in the same row.
  function assignments(site, label, key, links, idOf) {
    const tasks = new Map();
    for (const a of links) {
      const id = idOf(a);
      if (!id || tasks.has(id)) continue;
      let row = a;
      while (row.parentElement && row.parentElement !== document.body && links.every((o) => idOf(o) === id || !row.parentElement.contains(o))) row = row.parentElement;
      const words = leaves(row);
      const heading = clean(a.getAttribute('aria-label')) || '';
      const inLink = leaves(a).filter((t) => !readDue(t));
      const title = inLink[0] || heading;
      if (!title) continue;
      const when = words.map(readDue).find(Boolean) || readDue(clean([...row.querySelectorAll('time')][0]?.dateTime)) || { due: '', time: '' };
      const course = words.find((t) => t !== title && !readDue(t) && t.length > 2 && !/^(posted|no due date|due|assignment|quiz|material|\d+ (points?|pts))\b/i.test(t)) || '';
      tasks.set(id, { id: `${site}:${id}`, title, ...when, list: course || label, link: a.href.split('#')[0] });
    }
    return tasks.size ? done(site, label, key, 'tasks', [...tasks.values()]) : no('not-found');
  }
  function classroom() {
    const m = location.pathname.match(/\/a\/(not-turned-in|missing)/);
    if (!m) return no('not-list');
    const idOf = (a) => (a.getAttribute('href') || '').match(/\/c\/([^/]+)\/(?:a|sa|mc)\/([^/?#]+)/)?.slice(1).join('-');
    return assignments('classroom', 'Google Classroom', `classroom:${account(/\/u\/(\d+)/)}:${m[1]}`, [...document.querySelectorAll('a[href*="/c/"]')].filter(idOf), idOf);
  }
  function canvas() {
    const area = [...document.querySelectorAll('#planner-todosidebar-item-list, #dashboard-planner, .todo-list, .PlannerApp, #right-side, #right-side-wrapper')];
    const idOf = (a) => (a.getAttribute('href') || '').match(/\/courses\/(\d+)\/(?:assignments|quizzes|discussion_topics|gradebook\/speed_grader\?assignment_id=)\/?(\d+)/)?.slice(1).join('-');
    const links = [...new Set(area.flatMap((x) => [...x.querySelectorAll('a[href*="/courses/"]')]))].filter(idOf);
    return area.length ? assignments('canvas', 'Canvas', `canvas:${location.hostname}`, links, idOf) : no('not-list');
  }

  const number = (el) => +(text(el).match(/\d+/)?.[0] || 0);

  // Slack's sidebar: unread conversations are bold, and the ones meant for the person carry a number.
  // Only names and counts are there. Conversations are never opened, so nothing gets marked as read.
  function slack() {
    const team = location.pathname.match(/^\/client\/([A-Z0-9]+)/)?.[1];
    const rows = [...document.querySelectorAll('.p-channel_sidebar__channel[data-qa-channel-sidebar-channel-id]')];
    if (!team || !rows.length) return no('not-found');
    // The tab reads "general (Channel) - Acme - 2 new items - Slack".
    const place = clean(document.title).split(' - ').slice(1).filter((x) => !/^\d+ new item/i.test(x) && x !== 'Slack').pop() || '';
    const chats = new Map();
    for (const r of rows) {
      const { qaChannelSidebarChannelId: id, qaChannelSidebarChannelType: type, qaChannelSidebarChannelIsMuted: muted } = r.dataset;
      if (!r.classList.contains('p-channel_sidebar__channel--unread') || r.classList.contains('p-channel_sidebar__channel--muted') || muted === 'true') continue;
      const name = text(r.querySelector('.p-channel_sidebar__name'));
      if (!id || !name) continue;
      const count = number(r.querySelector('.p-channel_sidebar__badge'));
      const direct = /^(im|mpim)$/.test(type);
      chats.set(id, { id: `slack:${team}:${id}`, kind: direct ? 'dm' : count ? 'mention' : 'channel', name: direct ? name : `#${name.replace(/^#/, '')}`, place, count, text: '', when: '', link: `https://app.slack.com/client/${team}/${id}` });
    }
    return done('slack', 'Slack', `slack:${team}`, 'chats', [...chats.values()]);
  }

  // Teams' chat list: name, start of the last message and time. Unread rows are labelled "unread" for screen readers.
  function teams() {
    const titles = [...document.querySelectorAll('[id^="title-chat-list-item_"], [id^="title-channel-list-item-"]')];
    if (!titles.length) return no('not-found');
    const chats = new Map();
    for (const t of titles) {
      const row = t.closest('[role="treeitem"]');
      const id = t.id.replace(/^title-(chat-list-item_|channel-list-item-)/, '');
      const name = text(t);
      if (!row || !id || !name || !(/unread/i.test(row.getAttribute('aria-labelledby') || '') || row.querySelector('[data-tid="unread"], [id*="unread" i]'))) continue;
      const part = (what) => text(row.querySelector(`[id^="${what}-chat-list-item_"]`));
      const chat = t.id.startsWith('title-chat');
      const mention = !!row.querySelector('[data-tid*="mention" i], [id*="mention" i]');
      chats.set(id, { id: `teams:${id}`, kind: chat ? 'dm' : mention ? 'mention' : 'channel', name, place: '', count: 0, text: part('message-preview').slice(0, 200), when: part('time'),
        link: chat ? `${location.origin}/l/chat/${encodeURIComponent(id)}/conversations` : `${location.origin}/v2/` });
    }
    // Mentions and replies in channels are counted on the Activity button.
    const activity = [...document.querySelectorAll('button[aria-label^="Activity" i]')].find((b) => b.querySelector('.fui-Badge'));
    const news = activity && number(activity.querySelector('.fui-Badge'));
    if (news) chats.set('activity', { id: 'teams:activity', kind: 'mention', name: 'Activity', place: '', count: news, text: 'Mentions, replies and other activity', when: '', link: `${location.origin}/v2/` });
    return done('teams', 'Microsoft Teams', 'teams:0', 'chats', [...chats.values()]);
  }

  const host = location.hostname;
  if (host === 'mail.google.com') return gmail();
  if (host === 'calendar.google.com') return gcal();
  if (host === 'tasks.google.com') return checklist('gtasks', 'Google Tasks', 'gtasks:0', 'https://tasks.google.com/');
  if (host === 'classroom.google.com') return classroom();
  if (/^outlook\./.test(host)) return /\/calendar/.test(url) ? outcal() : outlook();
  if (/^to-do\./.test(host)) return checklist('todo', 'Microsoft To Do', 'todo:0', `${location.origin}/tasks/planned`);
  if (host === 'app.slack.com') return slack();
  if (/^teams\./.test(host)) return teams();
  if (/\.instructure\.com$/.test(host)) return canvas();
  return no('not-supported');
})();
