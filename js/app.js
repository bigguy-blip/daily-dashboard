import { getState, update, subscribe, uid, exportData, importData, resetAll } from './store.js';
import { CATEGORIES, classify, priority, guessDue, addDays, isoDate } from './classifier.js';
import { parseQuickAdd } from './quickadd.js';
import { buildICS } from './ics.js';
import { syncAll, syncStatus, providers, allEmails, allRemoteEvents, hasAnyConnection, externalTasks, completeExternal } from './sync.js';
import { cloudSync, startCloudSync, syncTargets } from './cloudsync.js';
import { apple } from './integrations/apple.js';
import { google } from './integrations/google.js';
import { APPS, readItems, applyItems, addSaved, browser } from './integrations/browser.js';
import { icsfeed } from './integrations/icsfeed.js';
import { sampleChats, sampleEmails, sampleEvents } from './samples.js';
import { startReminderLoop, askPermission } from './reminders.js';
import { createFlower, BUDS } from './flower.js';
import { createAssistant } from './assistant.js';
import { createVoice } from './voice.js';
import { ACCOUNT_TYPES, DEBT, SPEND_CATS, fmtMoney, num, portfolio, netWorth, refreshQuotes, readRobinhoodCSV, applyRobinhood, readExtensionHoldings, applyExtensionHoldings, RH_REPORTS, RH_HELP, nextDue, unpaidBills, markPaid, monthSpend } from './finance.js';

// ---------- helpers ----------
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^https:\/\//i.test(u || '') ? u : '');
const S = () => getState().settings;
const ui = { calMonth: new Date(new Date().getFullYear(), new Date().getMonth(), 1), calDay: isoDate(new Date()),
  inboxTab: 'all', inboxSort: 'priority', taskFilter: 'all', taskSort: 'due', showDone: false, finTab: 'overview' };

const timeFmt = () => new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', hour12: !S().clock24 });
const fmtTime = (d) => timeFmt().format(new Date(d));
const fmtDay = (d, opts = { weekday: 'short', month: 'short', day: 'numeric' }) => new Intl.DateTimeFormat(undefined, opts).format(new Date(d));
const sameDay = (a, b) => isoDate(new Date(a)) === isoDate(new Date(b));
const dayOf = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const senderName = (from) => (from.match(/^\s*"?([^"<]+?)"?\s*</)?.[1] || from.replace(/[<>]/g, '')).trim();

function relDue(task) {
  if (!task.due) return { text: 'No date', cls: '' };
  const due = dayOf(task.due);
  const today = dayOf(isoDate(new Date()));
  const diff = Math.round((due - today) / 864e5);
  const time = task.time ? ` ${fmtTime(new Date(`${task.due}T${task.time}`))}` : '';
  if (diff < 0) return { text: `Overdue · ${fmtDay(due, { month: 'short', day: 'numeric' })}`, cls: 'bad' };
  if (diff === 0) return { text: `Today${time}`, cls: 'warn' };
  if (diff === 1) return { text: `Tomorrow${time}`, cls: '' };
  if (diff < 7) return { text: `${fmtDay(due, { weekday: 'long' })}${time}`, cls: '' };
  return { text: fmtDay(due, { month: 'short', day: 'numeric' }) + time, cls: '' };
}

function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 5000);
}

function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------- data views ----------
const usingSamples = () => S().showSamples && !hasAnyConnection();

function emails() {
  const rules = getState().rules;
  const list = usingSamples() ? sampleEmails() : allEmails();
  return list.map((e) => {
    const c = classify(e, rules);
    const out = { ...e, category: c.category, byRule: c.byRule };
    out.score = priority(out);
    return out;
  });
}

function events() {
  const local = getState().events.map((e) => ({ ...e, source: 'local', calendar: 'Dashboard', color: 'var(--event)' }));
  return [...local, ...(usingSamples() ? sampleEvents() : allRemoteEvents())]
    .sort((a, b) => new Date(a.start) - new Date(b.start));
}

function eventsOn(day) {
  const start = dayOf(day), end = addDays(start, 1);
  return events().filter((e) => new Date(e.start) < end && new Date(e.end || e.start) > start
    || (!e.allDay && sameDay(e.start, start)));
}

const SOURCE_LABEL = { ...APPS, google: 'Google Tasks', microsoft: 'Microsoft To Do', apple: 'Apple Reminders' };
// Dashboard tasks plus tasks from connected task apps.
function allTasks() {
  return [...getState().tasks, ...externalTasks()];
}

// ---------- widgets ----------
const W = {};

W.today = () => {
  const now = new Date();
  const h = now.getHours();
  const greet = h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  const today = isoDate(now);
  const open = allTasks().filter((t) => !t.done);
  const dueToday = open.filter((t) => t.due === today).length;
  const overdue = open.filter((t) => t.due && t.due < today).length;
  const action = emails().filter((e) => e.category === 'action').length;
  const nextEv = events().find((e) => !e.allDay && new Date(e.start) > now);
  const nextRem = getState().reminders.filter((r) => !r.done).sort((a, b) => new Date(a.at) - new Date(b.at))[0];
  return `
    <div class="greet"><h2>${esc(greet)}${S().name ? `, ${esc(S().name)}` : ''}</h2>
      <p class="muted">${esc(fmtDay(now, { weekday: 'long', month: 'long', day: 'numeric' }))}</p></div>
    <div class="stats">
      <button class="stat" data-act="filter-tasks" data-v="today"><b>${dueToday}</b><span>due today</span></button>
      <button class="stat ${overdue ? 'bad' : ''}" data-act="filter-tasks" data-v="overdue"><b>${overdue}</b><span>overdue</span></button>
      <button class="stat ${action ? 'warn' : ''}" data-act="inbox-tab" data-v="action"><b>${action}</b><span>emails need action</span></button>
    </div>
    <ul class="mini">
      <li><span class="ico">📅</span>${nextEv ? `<span><b>${esc(nextEv.title)}</b> <span class="muted">${esc(sameDay(nextEv.start, now) ? fmtTime(nextEv.start) : `${fmtDay(nextEv.start)} ${fmtTime(nextEv.start)}`)}</span></span>` : '<span class="muted">No upcoming events</span>'}</li>
      <li><span class="ico">⏰</span>${nextRem ? `<span><b>${esc(nextRem.title)}</b> <span class="muted">${esc(fmtDay(nextRem.at))} ${esc(fmtTime(nextRem.at))}</span></span>` : '<span class="muted">No reminders set</span>'}</li>
    </ul>
    <form class="quick" data-form="quick-task">
      <input id="qa-today" name="q" placeholder="Quick add: Essay draft fri 5pm !high #school" autocomplete="off" aria-label="Quick add task">
      <button class="btn primary">Add</button>
    </form>`;
};

// Ranks everything that matters today: what's happening now, what's overdue, what's due, what needs a reply.
function rankToday() {
  const now = new Date();
  const today = isoDate(now);
  const tomorrow = isoDate(addDays(now, 1));
  const items = [];
  const mins = (d) => Math.round((new Date(d) - now) / 6e4);
  const until = (m) => (m < 60 ? `in ${m} min` : `in ${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`);

  for (const t of allTasks()) {
    if (t.done || !t.due) continue;
    const src = SOURCE_LABEL[t.source] || 'Task';
    const at = t.time ? new Date(`${t.due}T${t.time}`) : null;
    if (t.due < today) items.push({ kind: 'task', t, score: 100 + t.priority * 5, badge: 'Overdue', cls: 'bad', sub: `${src} · was due ${fmtDay(dayOf(t.due), { month: 'short', day: 'numeric' })}` });
    else if (t.due === today) {
      const m = at ? mins(at) : null;
      let score = 70 + t.priority * 5, badge = 'Due today', cls = 'warn';
      if (m !== null && m < 0) { score = 97; badge = 'Past due'; cls = 'bad'; }
      else if (m !== null && m <= 180) { score += 15; badge = `Due ${until(m)}`; }
      items.push({ kind: 'task', t, score, badge, cls, sub: `${src}${at ? ` · ${fmtTime(at)}` : ''}` });
    } else if ((t.due === tomorrow && t.priority === 3) || (t.category === 'assignment' && t.due <= isoDate(addDays(now, 2)))) {
      items.push({ kind: 'task', t, score: 45 + t.priority * 3, badge: t.due === tomorrow ? 'Tomorrow' : 'Soon', cls: '', sub: `${src} · get ahead` });
    }
  }
  for (const e of eventsOn(today)) {
    const start = new Date(e.start), end = new Date(e.end || e.start);
    if (e.allDay) { items.push({ kind: 'event', e, score: 35, badge: 'All day', cls: '', sub: e.calendar || '' }); continue; }
    if (end < now) continue;
    const m = mins(start);
    const sub = `${fmtTime(start)} – ${fmtTime(end)}${e.location ? ` · ${e.location}` : ''}`;
    if (start <= now) items.push({ kind: 'event', e, score: 98, badge: 'Now', cls: 'now', sub });
    else if (m <= 60) items.push({ kind: 'event', e, score: 92, badge: until(m), cls: 'warn', sub });
    else items.push({ kind: 'event', e, score: Math.max(40, 75 - (m / 60) * 3), badge: until(m), cls: '', sub });
  }
  for (const r of getState().reminders) {
    if (r.done || !sameDay(r.at, now)) continue;
    const m = mins(r.at);
    items.push({ kind: 'reminder', r, score: m <= 60 ? 85 : 60, badge: until(Math.max(m, 0)), cls: m <= 60 ? 'warn' : '', sub: `Reminder · ${fmtTime(r.at)}` });
  }
  for (const { b, days } of unpaidBills()) {
    if (days > 2 || (b.autopay && days !== 0)) continue;
    const amt = b.amount ? ` · ${fmtMoney(b.amount)}` : '';
    if (days < 0) items.push({ kind: 'bill', b, score: 99, badge: 'Bill overdue', cls: 'bad', sub: `Was due ${fmtDay(nextDue(b), { month: 'short', day: 'numeric' })}${amt}` });
    else if (days === 0) items.push({ kind: 'bill', b, score: b.autopay ? 30 : 88, badge: b.autopay ? 'Autopay today' : 'Bill due today', cls: b.autopay ? '' : 'warn', sub: `Bill${amt}` });
    else items.push({ kind: 'bill', b, score: 50, badge: days === 1 ? 'Bill tomorrow' : `Bill in ${days} days`, cls: '', sub: `Bill${amt}` });
  }
  const recent = now - 3 * 864e5;
  for (const m of emails()) {
    if (new Date(m.date) < recent) continue;
    if (m.category === 'action') items.push({ kind: 'mail', m, score: m.unread ? 78 : 55, badge: 'Reply', cls: m.unread ? 'warn' : '', sub: `${senderName(m.from)} · ${CATEGORIES.action.label}` });
    else if ((m.category === 'school' || m.category === 'work') && m.unread && now - new Date(m.date) < 864e5) {
      items.push({ kind: 'mail', m, score: 40, badge: CATEGORIES[m.category].label, cls: '', sub: senderName(m.from) });
    }
  }
  return items.sort((a, b) => b.score - a.score);
}

function focusRow(it) {
  const badge = `<span class="badge ${it.cls}">${esc(it.badge)}</span>`;
  if (it.kind === 'task') {
    return `<li class="prio"><input type="checkbox" data-act="toggle-task" data-id="${esc(it.t.id)}" aria-label="Mark done">
      <div class="grow" data-act="edit-task" data-id="${esc(it.t.id)}"><div class="title"><span class="pri p${it.t.priority}"></span>${esc(it.t.title)}</div><div class="meta"><span>${esc(it.sub)}</span></div></div>${badge}</li>`;
  }
  if (it.kind === 'event') {
    const title = safeUrl(it.e.link) ? `<a href="${esc(it.e.link)}" target="_blank" rel="noopener">${esc(it.e.title)}</a>` : esc(it.e.title);
    return `<li class="prio"><span class="ico">📅</span><span class="bar" style="background:${esc(it.e.color || 'var(--accent)')}"></span><div class="grow"><div class="title">${title}</div><div class="meta"><span>${esc(it.sub)}</span></div></div>${badge}</li>`;
  }
  if (it.kind === 'bill') {
    return `<li class="prio"><span class="ico">🧾</span><div class="grow"><div class="title">${esc(it.b.name)}</div><div class="meta"><span>${esc(it.sub)}</span><button class="link" data-act="bill-paid" data-id="${esc(it.b.id)}">Mark paid</button></div></div>${badge}</li>`;
  }
  if (it.kind === 'reminder') {
    return `<li class="prio"><span class="ico">⏰</span><div class="grow"><div class="title">${esc(it.r.title)}</div><div class="meta"><span>${esc(it.sub)}</span></div></div>${badge}</li>`;
  }
  const title = safeUrl(it.m.link) ? `<a href="${esc(it.m.link)}" target="_blank" rel="noopener">${esc(it.m.subject)}</a>` : esc(it.m.subject);
  return `<li class="prio"><span class="ico">✉️</span><div class="grow"><div class="title">${title}</div><div class="meta"><span>${esc(it.sub)}</span><button class="link" data-act="mail-task" data-id="${esc(it.m.id)}">Make task</button></div></div>${badge}</li>`;
}

W.focus = () => {
  const items = rankToday();
  const full = false;
  const shown = items;
  const list = `<ul class="list focus">${shown.map(focusRow).join('') || '<li class="empty">Nothing urgent today. Nice.</li>'}</ul>
    ${!full && items.length > shown.length ? `<button class="link more-link" data-act="view" data-v="today">See all ${items.length} in Today view</button>` : ''}`;
  if (!full) return list;
  const now = new Date();
  const sched = eventsOn(isoDate(now));
  return `<div class="today-split">
    <div><h3 class="sec">Ranked by priority</h3>${list}</div>
    <div><h3 class="sec">Schedule</h3><ul class="list timeline">${sched.map((e) => {
      const past = !e.allDay && new Date(e.end || e.start) < now;
      return `<li class="${past ? 'past' : ''}"><span class="time">${e.allDay ? 'All day' : esc(fmtTime(e.start))}</span><span class="bar" style="background:${esc(e.color || 'var(--accent)')}"></span><div class="grow"><div class="title">${esc(e.title)}</div><div class="meta">${e.allDay ? '' : `<span>until ${esc(fmtTime(e.end || e.start))}</span>`}${e.location ? `<span>${esc(e.location)}</span>` : ''}</div></div></li>`;
    }).join('') || '<li class="empty">No events today.</li>'}</ul></div></div>`;
};

W.tasks = () => {
  const today = isoDate(new Date());
  let list = allTasks().filter((t) => ui.showDone || !t.done);
  if (ui.taskFilter === 'today') list = list.filter((t) => t.due === today);
  else if (ui.taskFilter === 'overdue') list = list.filter((t) => t.due && t.due < today && !t.done);
  else if (ui.taskFilter !== 'all') list = list.filter((t) => t.category === ui.taskFilter);
  list.sort((a, b) => (a.done - b.done)
    || (ui.taskSort === 'priority' ? b.priority - a.priority : 0)
    || ((a.due || '9999') + (a.time || '')).localeCompare((b.due || '9999') + (b.time || ''))
    || b.priority - a.priority);
  const chips = [['all', 'All'], ['assignment', 'Assignments'], ['work', 'Work'], ['personal', 'Personal'], ['today', 'Today'], ['overdue', 'Overdue']];
  return `
    <form class="quick" data-form="quick-task">
      <input id="qa-tasks" name="q" placeholder="Add a task… try “Lab report fri !high #school”" autocomplete="off" aria-label="Add task">
      <button class="btn primary">Add</button>
    </form>
    <div class="toolbar">
      <div class="chips">${chips.map(([v, l]) => `<button class="chip ${ui.taskFilter === v ? 'on' : ''}" data-act="filter-tasks" data-v="${v}">${l}</button>`).join('')}</div>
      <div class="row">
        <select data-act="task-sort" aria-label="Sort tasks"><option value="due" ${ui.taskSort === 'due' ? 'selected' : ''}>By due date</option><option value="priority" ${ui.taskSort === 'priority' ? 'selected' : ''}>By priority</option></select>
        <label class="check"><input type="checkbox" data-act="show-done" ${ui.showDone ? 'checked' : ''}> Done</label>
      </div>
    </div>
    <ul class="list tasks">
      ${list.map((t) => { const d = relDue(t); return `
        <li class="${t.done ? 'done' : ''}">
          <input type="checkbox" data-act="toggle-task" data-id="${esc(t.id)}" ${t.done ? 'checked' : ''} aria-label="Mark done">
          <div class="grow" data-act="edit-task" data-id="${esc(t.id)}">
            <div class="title"><span class="pri p${t.priority}" title="Priority"></span>${esc(t.title)}</div>
            <div class="meta"><span class="due ${d.cls}">${esc(d.text)}</span><span class="tag ${t.category}">${esc({ assignment: 'Assignment', work: 'Work', personal: 'Personal' }[t.category])}</span>${SOURCE_LABEL[t.source] ? `<span class="src ${esc(t.source)}">${esc(SOURCE_LABEL[t.source])}${t.list ? ` · ${esc(t.list)}` : ''}</span>` : t.source ? '<span class="muted">from email</span>' : ''}</div>
          </div>
          ${SOURCE_LABEL[t.source] ? '' : `<button class="icon" data-act="del-task" data-id="${t.id}" aria-label="Delete task">✕</button>`}
        </li>`; }).join('') || '<li class="empty">Nothing here. Add a task above.</li>'}
    </ul>`;
};

W.calendar = () => {
  const m = ui.calMonth;
  const ws = S().weekStart;
  const first = addDays(m, -((m.getDay() - ws + 7) % 7));
  const today = isoDate(new Date());
  const tasks = allTasks().filter((t) => !t.done && t.due);
  const dows = [...Array(7)].map((_, i) => fmtDay(addDays(first, i), { weekday: 'narrow' }));
  let cells = '';
  for (let i = 0; i < 42; i++) {
    const d = addDays(first, i);
    const iso = isoDate(d);
    if (i === 35 && d.getMonth() !== m.getMonth()) break;
    const evs = eventsOn(iso);
    const tcount = tasks.filter((t) => t.due === iso).length;
    cells += `<button class="day ${d.getMonth() !== m.getMonth() ? 'out' : ''} ${iso === today ? 'today' : ''} ${iso === ui.calDay ? 'sel' : ''}" data-act="cal-day" data-v="${iso}">
      <span class="n">${d.getDate()}</span>
      <span class="pills">${evs.slice(0, 2).map((e) => `<span class="pill" style="--c:${esc(e.color || 'var(--accent)')}">${esc(e.title)}</span>`).join('')}${evs.length > 2 ? `<span class="more">+${evs.length - 2}</span>` : ''}</span>
      <span class="dots">${evs.slice(0, 3).map((e) => `<i style="background:${esc(e.color || 'var(--accent)')}"></i>`).join('')}${tcount ? '<i class="t"></i>' : ''}</span>
    </button>`;
  }
  const dayEvents = eventsOn(ui.calDay);
  const dayTasks = tasks.filter((t) => t.due === ui.calDay);
  return `
    <div class="calhead">
      <button class="icon" data-act="cal-prev" aria-label="Previous month">‹</button>
      <h3>${esc(fmtDay(m, { month: 'long', year: 'numeric' }))}</h3>
      <button class="icon" data-act="cal-next" aria-label="Next month">›</button>
      <button class="btn small" data-act="cal-today">Today</button>
      <button class="btn small primary" data-act="new-event">+ Event</button>
    </div>
    <div class="cal"><div class="dow">${dows.map((d) => `<span>${esc(d)}</span>`).join('')}</div><div class="grid">${cells}</div></div>
    <div class="agenda">
      <h4>${esc(fmtDay(dayOf(ui.calDay), { weekday: 'long', month: 'long', day: 'numeric' }))}</h4>
      <ul class="list">
        ${dayEvents.map((e) => `<li><span class="bar" style="background:${esc(e.color || 'var(--accent)')}"></span><div class="grow">
          <div class="title">${safeUrl(e.link) ? `<a href="${esc(e.link)}" target="_blank" rel="noopener">${esc(e.title)}</a>` : esc(e.title)}</div>
          <div class="meta"><span>${e.allDay ? 'All day' : `${esc(fmtTime(e.start))} – ${esc(fmtTime(e.end || e.start))}`}</span>${e.location ? `<span>${esc(e.location)}</span>` : ''}<span class="muted">${esc(e.calendar || '')}</span></div></div>
          ${e.source === 'local' ? `<button class="icon" data-act="del-event" data-id="${esc(e.id)}" aria-label="Delete event">✕</button>` : ''}</li>`).join('')}
        ${dayTasks.map((t) => `<li><span class="bar task"></span><div class="grow"><div class="title">☐ ${esc(t.title)}</div><div class="meta"><span>Task due${t.time ? ` ${esc(fmtTime(new Date(`${t.due}T${t.time}`)))}` : ''}</span></div></div></li>`).join('')}
        ${!dayEvents.length && !dayTasks.length ? '<li class="empty">Nothing scheduled.</li>' : ''}
      </ul>
    </div>`;
};

// Unread Slack and Teams chats from the browser extension. They disappear once they are read there.
const chatKind = (c) => (c.id === 'teams:activity' ? '' : c.kind === 'mention' ? 'Mentions you' : c.kind === 'channel' ? 'Channel' : c.app === 'Slack' ? 'Direct message' : 'Chat');
const chatsNow = () => (usingSamples() ? sampleChats() : browser.chats());
const directChats = () => chatsNow().filter((c) => c.kind !== 'channel').length;
function chatList() {
  const chats = chatsNow();
  if (!chats.length) return '';
  return `<h3 class="sec">Unread messages</h3><ul class="list mail chats">${chats.map((c) => `<li class="${c.kind === 'channel' ? '' : 'unread'}"><div class="grow">
      <div class="mtop"><b>${safeUrl(c.link) ? `<a href="${esc(c.link)}" target="_blank" rel="noopener">${esc(c.name)}</a>` : esc(c.name)}</b><span class="muted">${esc(c.when)}</span></div>
      ${c.text ? `<div class="snip">${esc(c.text)}</div>` : ''}
      <div class="meta"><span>${esc(c.app)}${c.place ? `, ${esc(c.place)}` : ''}</span>${chatKind(c) ? `<span>${chatKind(c)}</span>` : ''}</div></div>
      ${c.count ? `<span class="badge ${c.kind === 'channel' ? '' : 'now'}">${c.count} new</span>` : ''}</li>`).join('')}</ul><h3 class="sec">Email</h3>`;
}

W.inbox = () => {
  const all = emails();
  const counts = {};
  all.forEach((e) => { counts[e.category] = (counts[e.category] || 0) + 1; });
  let list = ui.inboxTab === 'all' ? all : all.filter((e) => e.category === ui.inboxTab);
  const sorters = {
    priority: (a, b) => b.score - a.score || new Date(b.date) - new Date(a.date),
    newest: (a, b) => new Date(b.date) - new Date(a.date),
    oldest: (a, b) => new Date(a.date) - new Date(b.date),
    sender: (a, b) => senderName(a.from).localeCompare(senderName(b.from)),
    unread: (a, b) => b.unread - a.unread || new Date(b.date) - new Date(a.date),
  };
  list = list.sort(sorters[ui.inboxSort]);
  const sources = Object.entries(syncStatus).filter(([k]) => k === 'google' || k === 'microsoft');
  const tabs = [['all', 'All', all.length], ...Object.entries(CATEGORIES).filter(([k]) => counts[k]).map(([k, c]) => [k, c.label, counts[k]])];
  const conn = getState().connections;
  return `
    ${chatList()}
    ${!usingSamples() && !all.length && !conn.google && !conn.microsoft ? '<p class="note">Connect Gmail or Outlook to sort your email here. <button class="link" data-act="open-connections">Connect</button></p>' : ''}
    ${sources.filter(([, s]) => s.error).map(([k, s]) => `<p class="note bad">${esc(providers[k].name)}: ${esc(s.error)} ${s.reconnect ? `<button class="link" data-act="reconnect" data-v="${k}">Reconnect</button>` : ''}</p>`).join('')}
    <div class="toolbar">
      <div class="chips scroll">${tabs.map(([k, l, n]) => `<button class="chip ${ui.inboxTab === k ? 'on' : ''}" data-act="inbox-tab" data-v="${k}" ${CATEGORIES[k] ? `style="--c:${CATEGORIES[k].color}"` : ''}>${esc(l)} <small>${n}</small></button>`).join('')}</div>
      <select data-act="inbox-sort" aria-label="Sort emails">
        ${[['priority', 'Most important'], ['newest', 'Newest'], ['oldest', 'Oldest'], ['unread', 'Unread first'], ['sender', 'Sender A–Z']].map(([v, l]) => `<option value="${v}" ${ui.inboxSort === v ? 'selected' : ''}>${l}</option>`).join('')}
      </select>
    </div>
    <ul class="list mail">
      ${list.map((e) => `<li class="${e.unread ? 'unread' : ''}">
        <div class="grow">
          <div class="mtop"><b>${esc(senderName(e.from))}</b><span class="muted">${esc(sameDay(e.date, new Date()) ? fmtTime(e.date) : fmtDay(e.date, { month: 'short', day: 'numeric' }))}</span></div>
          <div class="title">${safeUrl(e.link) ? `<a href="${esc(e.link)}" target="_blank" rel="noopener">${esc(e.subject)}</a>` : esc(e.subject)}</div>
          <div class="snip">${esc(e.snippet)}</div>
          <div class="meta">
            <select class="cat" style="--c:${CATEGORIES[e.category].color}" data-act="recat" data-from="${esc(e.from)}" aria-label="Category">
              ${Object.entries(CATEGORIES).map(([k, c]) => `<option value="${k}" ${k === e.category ? 'selected' : ''}>${c.label}</option>`).join('')}
            </select>
            ${e.byRule ? '<span class="muted">your rule</span>' : ''}
            <button class="link" data-act="mail-task" data-id="${esc(e.id)}">Make task</button>
          </div>
        </div></li>`).join('') || '<li class="empty">No emails in this category.</li>'}
    </ul>`;
};

W.reminders = () => {
  const list = getState().reminders.filter((r) => !r.done).sort((a, b) => new Date(a.at) - new Date(b.at));
  const perm = 'Notification' in window ? Notification.permission : 'unsupported';
  const def = new Date(Date.now() + 36e5); def.setMinutes(0, 0, 0);
  const local = `${isoDate(def)}T${String(def.getHours()).padStart(2, '0')}:00`;
  return `
    ${perm === 'default' ? '<p class="note">Turn on notifications so reminders can alert you. <button class="link" data-act="notif">Turn on</button></p>' : ''}
    ${perm === 'denied' ? '<p class="note">Notifications are blocked for this site, so reminders show inside the dashboard only. Use “Add to my calendar” for alerts when the app is closed.</p>' : ''}
    <form class="remform" data-form="reminder">
      <input name="title" placeholder="Remind me to…" required aria-label="Reminder">
      <input name="at" type="datetime-local" value="${local}" required aria-label="When">
      <select name="repeat" aria-label="Repeat"><option value="none">Once</option><option value="daily">Daily</option><option value="weekdays">Weekdays</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select>
      <button class="btn primary">Add</button>
    </form>
    <ul class="list">
      ${list.map((r) => `<li><span class="ico">⏰</span><div class="grow"><div class="title">${esc(r.title)}</div>
        <div class="meta"><span>${esc(fmtDay(r.at))} ${esc(fmtTime(r.at))}</span>${r.repeat !== 'none' ? `<span class="tag">${esc(r.repeat)}</span>` : ''}</div></div>
        <button class="icon" data-act="rem-ics" data-id="${r.id}" title="Add to my phone or computer calendar" aria-label="Add to my calendar">📲</button>
        <button class="icon" data-act="del-rem" data-id="${r.id}" aria-label="Delete reminder">✕</button></li>`).join('') || '<li class="empty">No reminders yet.</li>'}
    </ul>`;
};


// ---------- finances ----------
const pct = (x) => (x == null || !isFinite(x) ? '' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2)}%`);
const tone = (x) => (x > 0.005 ? 'ok' : x < -0.005 ? 'bad' : 'muted');
const signed = (x) => `${x >= 0 ? '+' : '−'}${fmtMoney(Math.abs(x))}`;
const billWhen = (days) => (days < 0 ? `${-days} day${days === -1 ? '' : 's'} overdue` : days === 0 ? 'Due today' : days === 1 ? 'Due tomorrow' : `Due in ${days} days`);

W.finance = () => {
  const tabs = [['overview', 'Overview'], ['invest', 'Investments'], ['bills', 'Bills'], ['spend', 'Spending']];
  const hide = S().hideMoney;
  const head = `<div class="toolbar"><div class="chips scroll">${tabs.map(([v, l]) => `<button class="chip ${ui.finTab === v ? 'on' : ''}" data-act="fin-tab" data-v="${v}">${l}</button>`).join('')}</div>
    <button class="icon" data-act="fin-hide" title="${hide ? 'Show amounts' : 'Hide amounts'}" aria-label="${hide ? 'Show amounts' : 'Hide amounts'}">${hide ? '🙈' : '👁️'}</button></div>`;
  return head + FIN[ui.finTab]();
};
const FIN = {};

FIN.overview = () => {
  const st = getState();
  const nw = netWorth();
  const p = portfolio();
  const sp = monthSpend();
  const bills = unpaidBills().filter((x) => x.days <= 14).slice(0, 4);
  const empty = !st.accounts.length && !st.holdings.length && !st.bills.length && !st.spend.length;
  return `
    ${empty ? '<p class="note">Add your accounts, bring in your Robinhood portfolio, and track bills and spending, all in one place. <button class="link" data-act="rh-import">Connect Robinhood</button> · <button class="link" data-act="edit-account">Add an account</button></p>' : ''}
    <div class="stats">
      <div class="stat"><b>${esc(fmtMoney(nw.total, false))}</b><span>net worth</span></div>
      <button class="stat" data-act="fin-tab" data-v="invest"><b>${esc(fmtMoney(p.value, false))}</b><span>invested${p.live ? `<br><em class="${tone(p.dayChange)}">${esc(signed(p.dayChange))} today</em>` : ''}</span></button>
      <button class="stat ${sp.budget && sp.left < 0 ? 'bad' : ''}" data-act="fin-tab" data-v="spend"><b>${esc(fmtMoney(sp.total, false))}</b><span>spent this month${sp.budget ? ` of ${esc(fmtMoney(sp.budget, false))}` : ''}</span></button>
    </div>
    <h3 class="sec">Accounts</h3>
    <ul class="list fin">
      ${p.value ? `<li data-act="fin-tab" data-v="invest" class="click"><span class="ico">📈</span><div class="grow"><div class="title">Investments</div><div class="meta"><span>${p.total} holding${p.total === 1 ? '' : 's'}</span></div></div><b class="amt">${esc(fmtMoney(p.value))}</b></li>` : ''}
      ${st.accounts.map((a) => `<li data-act="edit-account" data-id="${esc(a.id)}" class="click"><span class="ico">${{ cash: '🏦', savings: '🐖', invest: '💵', credit: '💳', loan: '📄', other: '💰' }[a.type] || '💰'}</span>
        <div class="grow"><div class="title">${esc(a.name)}</div><div class="meta"><span>${esc(ACCOUNT_TYPES[a.type])}</span>${a.asOf ? `<span>updated ${esc(fmtDay(a.asOf, { month: 'short', day: 'numeric' }))}</span>` : ''}</div></div>
        <b class="amt ${DEBT.includes(a.type) ? 'bad' : ''}">${DEBT.includes(a.type) ? '−' : ''}${esc(fmtMoney(Math.abs(a.balance)))}</b></li>`).join('')}
      ${!st.accounts.length && !p.value ? '<li class="empty">No accounts yet.</li>' : ''}
    </ul>
    <div class="actions left"><button class="btn small" data-act="edit-account">+ Account</button><button class="btn small" data-act="rh-import">${S().rhImported ? 'Update Robinhood' : 'Connect Robinhood'}</button></div>
    ${bills.length ? `<h3 class="sec">Upcoming bills</h3><ul class="list fin">${bills.map(billRow).join('')}</ul>` : ''}`;
};


// Step-by-step guide that walks the user through Robinhood's report screens and back.
function rhGuide() {
  const s = S();
  const g = s.rhGuide || { step: 1 };
  const step = g.step || 1;
  const cls = (n) => (n < step ? 'done' : n === step ? 'cur' : 'todo');
  const head = (n, title) => `<button class="rhnum" ${n < step ? `data-act="rh-step" data-v="${n}" title="Go back to this step"` : 'tabindex="-1"'}>${n < step ? '✓' : n}</button><b class="rhtitle">${title}</b>`;
  const waited = g.requested ? Math.round((Date.now() - g.requested) / 6e4) : 0;
  return `<div class="rhguide">
    <div class="rhtop"><b>${g.updating ? 'Update your Robinhood holdings' : 'Connect Robinhood'}</b><span class="muted small">Step ${step} of 3</span>
      ${g.updating ? '<button class="link small" data-act="rh-cancel">Cancel</button>' : ''}</div>
    <div class="meter rh"><span style="width:${((step - 1) / 3) * 100 + 8}%"></span></div>
    <ol class="rhsteps">
      <li class="${cls(1)}">${head(1, 'Open your Robinhood reports')}
        ${step === 1 ? `<div class="rhbody"><p>This button opens <b>Reports</b> in the Robinhood app on your phone, or on robinhood.com on a computer. Sign in if asked.</p>
          <div class="actions left"><button class="btn primary" data-act="rh-open" data-v="2">Open Robinhood reports ↗</button><button class="link small" data-act="rh-step" data-v="3">I already have the CSV file</button></div>
          <details><summary class="small">The button didn't open the right page?</summary><p class="small">In Robinhood tap <b>Account</b> → <b>Menu</b> (☰) → <b>Reports and statements</b> → <b>Reports</b>. On the website there's no Menu step. <a href="${RH_HELP}" target="_blank" rel="noopener">Robinhood's help page</a></p></details></div>` : ''}</li>
      <li class="${cls(2)}">${head(2, 'Ask Robinhood for your report')}
        ${step === 2 ? `<div class="rhbody"><p>Tap <b>Generate new report</b>, then fill in:</p>
          <ul class="rhfields"><li><span>Account</span><b>Your investing account</b></li><li><span>Start date</span><div><b>The earliest date it allows</b><br><small class="muted">the day you opened your account</small></div></li><li><span>End date</span><b>Today</b></li></ul>
          <p>Then tap <b>Generate report</b>. Starting from your first day matters, so the dashboard sees every buy and gets your share counts right.</p>
          <p class="muted small">Robinhood usually takes about 2 hours (up to 24) and notifies you when it's ready.</p>
          <div class="actions left"><button class="btn primary" data-act="rh-requested">Done, remind me in 2 hours</button><button class="btn" data-act="rh-open">Open Robinhood reports ↗</button></div></div>` : ''}</li>
      <li class="${cls(3)}">${head(3, 'Download it and bring it here')}
        ${step === 3 ? `<div class="rhbody">${g.requested ? `<p class="muted small">Requested ${waited < 1 ? 'just now' : waited < 60 ? `${waited} min ago` : `${Math.round(waited / 60)} h ago`}.${waited < 120 ? ' It may not be ready yet.' : ''}</p>` : ''}
          <p>When it's ready, open <b>Reports</b> again, tap your report and download the <b>CSV</b>. Then choose it below. On a phone it's usually in <b>Files → Downloads</b>.</p>
          <div class="actions left"><button class="btn" data-act="rh-open">Open Robinhood reports ↗</button></div>
          <label class="dropzone"><input type="file" accept=".csv,text/csv" data-act="rh-file" hidden><span class="big">📄</span><b>Choose the Robinhood CSV</b><span class="muted small">or drop it here</span></label>
          <p class="muted small">The file stays on this device. Crypto isn't in this report, so add coins with + Holding.</p></div>` : ''}</li>
    </ol></div>`;
}

FIN.invest = () => {
  const st = getState();
  const p = portfolio();
  const s = S();
  const stocks = st.holdings.some((h) => h.kind !== 'crypto');
  const age = st.cache.quotesAt ? Math.round((Date.now() - st.cache.quotesAt) / 6e4) : null;
  return `
    ${!s.rhImported || s.rhGuide?.updating ? rhGuide() : ''}
    ${st.cache.quoteError ? `<p class="note bad">${esc(st.cache.quoteError)} <button class="link" data-act="fin-setup">Fix</button></p>` : ''}
    ${stocks && !s.finnhubKey ? '<p class="note">Stock prices are from your last import. <button class="link" data-act="fin-setup">Turn on live prices</button> (free).</p>' : ''}
    ${p.total ? `<div class="stats">
      <div class="stat"><b>${esc(fmtMoney(p.value, false))}</b><span>total value</span></div>
      <div class="stat"><b class="${tone(p.dayChange)}">${p.live ? esc(signed(p.dayChange)) : '—'}</b><span>today</span></div>
      <div class="stat"><b class="${tone(p.gain)}">${p.total ? esc(signed(p.gain)) : '—'}</b><span>total gain ${esc(pct(p.gainPct))}</span></div>
    </div>` : ''}
    <ul class="list fin">
      ${p.rows.map((r) => `<li data-act="edit-holding" data-id="${esc(r.h.id)}" class="click">
        <div class="sym">${esc(r.h.symbol)}</div>
        <div class="grow"><div class="meta"><span>${esc(+r.h.shares.toFixed(4))} ${r.h.kind === 'crypto' ? '' : 'sh'} @ ${esc(fmtMoney(r.price))}</span>${r.h.account ? `<span class="tag">${esc(r.h.account)}</span>` : ''}</div>
          <div class="meta">${r.dayPct != null ? `<span class="${tone(r.dayPct)}">${esc(pct(r.dayPct))} today</span>` : ''}${r.gain != null ? `<span class="${tone(r.gain)}">${esc(signed(r.gain))} (${esc(pct(r.gainPct))}) total</span>` : ''}</div></div>
        <b class="amt">${esc(fmtMoney(r.value))}</b></li>`).join('') || (S().rhImported ? '<li class="empty">No holdings yet.</li>' : '<li class="empty">No holdings yet. Follow the steps above, or add one by hand.</li>')}
    </ul>
    <div class="actions left">
      <button class="btn small" data-act="edit-holding">+ Holding</button>
      ${st.holdings.length ? `<button class="btn small" data-act="fin-quotes">Refresh prices</button>` : ''}
      ${age != null && st.holdings.length ? `<span class="muted small">Prices ${age < 1 ? 'just now' : `${age} min ago`}</span>` : ''}
    </div>
    ${s.rhImported && !s.rhGuide?.updating ? `<p class="note rhdone">✓ Robinhood imported ${esc(fmtDay(s.rhImported, { month: 'short', day: 'numeric' }))}. After you buy or sell, <button class="link" data-act="rh-import">update your holdings</button>.</p>` : ''}`;
};

function billRow({ b, days }) {
  return `<li><span class="ico">🧾</span><div class="grow click" data-act="edit-bill" data-id="${esc(b.id)}"><div class="title">${esc(b.name)}</div>
    <div class="meta"><span class="due ${days < 0 ? 'bad' : days <= 2 ? 'warn' : ''}">${esc(billWhen(days))}</span><span>${esc(fmtDay(nextDue(b), { month: 'short', day: 'numeric' }))}</span>${b.autopay ? '<span class="tag">autopay</span>' : ''}</div></div>
    ${b.amount ? `<b class="amt">${esc(fmtMoney(b.amount))}</b>` : ''}<button class="btn small" data-act="bill-paid" data-id="${esc(b.id)}">Paid</button></li>`;
}

FIN.bills = () => {
  const list = unpaidBills();
  const monthly = getState().bills.reduce((n, b) => n + (+b.amount || 0), 0);
  return `
    ${list.length ? `<p class="muted small">${list.length} bill${list.length === 1 ? '' : 's'} · ${esc(fmtMoney(monthly))} a month. Bills due within 2 days show in Today's priorities.</p>` : ''}
    <ul class="list fin">${list.map(billRow).join('') || '<li class="empty">No bills yet. Add rent, phone, subscriptions and card payments to never miss one.</li>'}</ul>
    <div class="actions left"><button class="btn small primary" data-act="edit-bill">+ Bill</button></div>`;
};

FIN.spend = () => {
  const sp = monthSpend();
  const used = sp.budget ? Math.min(1, sp.total / sp.budget) : 0;
  const cats = Object.entries(sp.byCat).sort((a, b) => b[1] - a[1]);
  return `
    <form class="spendform" data-form="spend">
      <input id="fin-amt" name="amount" inputmode="decimal" placeholder="$0.00" required aria-label="Amount">
      <input id="fin-note" name="note" placeholder="What for?" aria-label="Note">
      <select name="category" aria-label="Category">${Object.entries(SPEND_CATS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
      <button class="btn primary">Add</button>
    </form>
    ${sp.budget ? `<div class="budget"><div class="row"><b>${esc(fmtMoney(sp.total))}</b><span class="muted">of ${esc(fmtMoney(sp.budget))} budget</span><span class="grow"></span>
      <span class="${sp.left < 0 ? 'bad' : 'muted'}">${sp.left < 0 ? `${esc(fmtMoney(-sp.left))} over` : `${esc(fmtMoney(sp.left))} left · ${esc(fmtMoney(sp.left / sp.daysLeft))}/day`}</span></div>
      <div class="meter"><span style="width:${(used * 100).toFixed(1)}%" class="${used >= 1 ? 'over' : used > 0.85 ? 'near' : ''}"></span></div></div>`
    : '<p class="note">Set a monthly budget to see how much you have left. <button class="link" data-act="fin-setup">Set budget</button></p>'}
    ${cats.length ? `<div class="chips catsum">${cats.map(([k, v]) => `<span class="chip">${esc(SPEND_CATS[k] || k)} <small>${esc(fmtMoney(v, false))}</small></span>`).join('')}</div>` : ''}
    <ul class="list fin">${sp.list.map((x) => `<li><span class="ico">${esc((SPEND_CATS[x.category] || '📦').split(' ')[0])}</span><div class="grow"><div class="title">${esc(x.note || (SPEND_CATS[x.category] || '').slice(2) || 'Spending')}</div>
      <div class="meta"><span>${esc(fmtDay(dayOf(x.date), { month: 'short', day: 'numeric' }))}</span></div></div><b class="amt">${esc(fmtMoney(x.amount))}</b>
      <button class="icon" data-act="del-spend" data-id="${esc(x.id)}" aria-label="Delete">✕</button></li>`).join('') || '<li class="empty">Nothing logged this month.</li>'}</ul>`;
};

// ---------- color palettes ----------
// The colors themselves are in css/styles.css.
const PALETTES = { golden: 'Golden', purple: 'Moody purple', pink: 'Vibrant pink', ember: 'Red and orange', blue: 'Calm blue' };

function applyPalette() {
  const id = PALETTES[S().palette] ? S().palette : 'golden';
  const root = document.documentElement;
  if (root.dataset.palette !== id || !applyPalette.done) {
    root.dataset.palette = id;
    // colors the browser's or phone's own bar around the page
    $('meta[name="theme-color"]').content = getComputedStyle(root).getPropertyValue('--bg').trim();
    applyPalette.done = true;
  }
  $(`#palette-menu [value="${id}"]`).checked = true;
}

function togglePalettes(open) {
  $('#palette-menu').hidden = !open;
  $('.top').classList.toggle('menu-open', open);
  $('#palette-btn').setAttribute('aria-expanded', open);
  if (open) $('#palette-menu :checked')?.focus();
}

$('#palette-menu').insertAdjacentHTML('beforeend', Object.entries(PALETTES).map(([id, name]) => `<label>
  <input type="radio" name="palette" value="${id}" data-setting="palette"><span class="swatch" data-palette="${id}" aria-hidden="true"><i></i><i></i><i></i></span><b>${name}</b></label>`).join(''));
document.addEventListener('click', (ev) => { if (!$('#palette-menu').hidden && !ev.target.closest('.palettes')) togglePalettes(false); });
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Escape' || $('#palette-menu').hidden) return;
  ev.stopImmediatePropagation(); // leave an open bloom open
  togglePalettes(false);
  $('#palette-btn').focus();
});

// ---------- render ----------
let cloudBusy = false;
let raf;
function render() {
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(doRender);
}
function doRender() {
  applyPalette();
  $('#clock').textContent = fmtTime(new Date());
  $('#today-date').textContent = fmtDay(new Date(), { weekday: 'long', month: 'long', day: 'numeric' });
  $('#banner').hidden = !usingSamples();

  const hidden = S().hidden.filter((w) => w !== 'today');
  flower.paintBuds(budCounts(), hidden);
  const shown = flower.current;
  $('#hint').hidden = !!shown;
  $('#whole').hidden = !shown;
  $('.awaybtn').hidden = !shown;

  const id = flower.shown;
  if (id) {
    $('#panel-title').textContent = PARTS[id].title;
    $('#panel-kick').textContent = PARTS[id].kick();
    const body = $('#panel-body');
    const html = panelHTML(id);
    if (body._html !== html) {
      const active = document.activeElement;
      const keep = active && body.contains(active) && active.id ? { id: active.id, value: active.value, start: active.selectionStart } : null;
      const scroll = [...body.querySelectorAll('.list')].map((l) => l.scrollTop);
      body.innerHTML = html;
      body._html = html;
      body.querySelectorAll('.list').forEach((l, n) => { l.scrollTop = scroll[n] || 0; });
      if (keep) { const el = document.getElementById(keep.id); if (el) { el.value = keep.value; el.focus(); try { el.setSelectionRange(keep.start, keep.start); } catch { /* not a text field */ } } }
    }
  }
  const busy = Object.values(syncStatus).some((x) => x.busy) || cloudBusy;
  $('#sync').classList.toggle('spin', busy);
  $('#sync-chip').textContent = syncChip(busy);
}

// ---------- the flower's parts ----------
const PARTS = {
  today: { title: 'Today', kick: () => fmtDay(new Date(), { weekday: 'long', month: 'long', day: 'numeric' }) },
  tasks: { title: 'Tasks', kick: () => countText(budCounts().tasks, 'open task', 'open tasks', 'Nothing open') },
  calendar: { title: 'Calendar', kick: () => countText(budCounts().calendar, 'event today', 'events today', 'No events today') },
  inbox: { title: 'Email', kick: () => [countText(emailsToDo(), 'email needs action', 'emails need action', chatsNow().length ? '' : 'Nothing needs action'), countText(chatsNow().length, 'unread chat', 'unread chats', '')].filter(Boolean).join(', ') },
  reminders: { title: 'Reminders', kick: () => countText(budCounts().reminders, 'reminder coming up', 'reminders coming up', 'No reminders set') },
  finance: { title: 'Finances', kick: () => 'Accounts, investments, bills and spending' },
  sync: { title: 'Sync and connections', kick: () => countText(budCounts().sync, 'source connected', 'sources connected', 'Nothing connected yet') },
};
const countText = (n, one, many, none) => (n ? `${n} ${n === 1 ? one : many}` : none);

function connectedCount() {
  const s = getState();
  return Object.values(providers).filter((p) => p.isConnected()).length + icsfeed.feeds().length + (s.apple.items.length ? 1 : 0) + browser.sources().filter((x) => !x.covered).length;
}

const emailsToDo = () => emails().filter((e) => e.category === 'action').length;
function budCounts() {
  const today = isoDate(new Date());
  return {
    tasks: allTasks().filter((t) => !t.done).length,
    inbox: emailsToDo() + directChats(),
    reminders: getState().reminders.filter((r) => !r.done).length,
    calendar: eventsOn(today).length,
    finance: unpaidBills().filter((x) => x.days <= 7).length,
    sync: connectedCount(),
  };
}

function syncChip(busy) {
  if (busy) return 'Syncing…';
  if (!hasAnyConnection()) return usingSamples() ? 'Showing sample data' : 'Nothing connected';
  const times = Object.values(getState().cache.synced || {});
  const last = times.length ? Math.max(...times) : 0;
  if (!last) return 'Not synced yet';
  const mins = Math.round((Date.now() - last) / 6e4);
  return mins < 1 ? 'Synced just now' : mins < 60 ? `Synced ${mins} min ago` : `Synced ${fmtTime(last)}`;
}

function panelHTML(id) {
  if (id === 'today') return `${W.today()}<h3 class="sec">Today's priorities</h3>${W.focus()}`;
  if (id === 'sync') return syncPanel();
  return W[id]();
}

// What is connected and how fresh it is. Only real connections appear here.
function syncPanel() {
  const s = getState();
  const rows = [];
  const line = (source, name, ok) => {
    const st = syncStatus[source] || {};
    const when = s.cache.synced[source];
    const sub = st.busy ? 'Syncing…' : st.error ? st.error : ok && when ? `Synced ${fmtDay(when, { month: 'short', day: 'numeric' })} ${fmtTime(when)}` : ok ? 'Connected' : 'Not connected';
    rows.push(`<li><div class="grow"><div class="title">${esc(name)}</div><div class="meta"><span class="${st.error ? 'bad' : ok ? 'ok' : 'muted'}">${esc(sub)}</span></div></div></li>`);
  };
  // With the extension doing the work, the sign-ins are optional, so they only show when used.
  const viaBrowser = browser.sources().length > 0;
  if (!viaBrowser || providers.google.isConnected()) line('google', 'Google (Gmail, Calendar, Tasks)', providers.google.isConnected());
  if (!viaBrowser || providers.microsoft.isConnected()) line('microsoft', 'Microsoft (Outlook, Calendar, To Do)', providers.microsoft.isConnected());
  for (const f of icsfeed.feeds()) line(`ics:${f.id}`, f.name || 'Calendar link', true);
  for (const x of browser.sources()) rows.push(`<li><div class="grow"><div class="title">${esc(x.name)}</div><div class="meta"><span class="${x.covered ? 'muted' : 'ok'}">${x.covered ? 'Not used, your sign-in covers it' : `From your browser, ${esc(fmtDay(x.updated, { month: 'short', day: 'numeric' }))} ${esc(fmtTime(x.updated))}`}</span></div></div></li>`);
  if (s.apple.items.length) rows.push(`<li><div class="grow"><div class="title">Apple Reminders</div><div class="meta"><span class="ok">${s.apple.items.length} imported${s.apple.updated ? ` ${esc(fmtDay(s.apple.updated, { month: 'short', day: 'numeric' }))}` : ''}</span></div></div></li>`);
  const via = s.settings.syncVia;
  const store = { google: 'Google Drive', microsoft: 'OneDrive' };
  const devices = via !== 'off' && s.connections[via]
    ? `<p class="${s.cloud.error ? 'bad' : 'ok'}">${esc(s.cloud.error || `Your devices stay in sync through your ${store[via]}`)}${!s.cloud.error && s.cloud.lastSync ? ` <span class="muted">· ${esc(fmtTime(s.cloud.lastSync))}</span>` : ''}</p>`
    : '<p class="muted">Device sync is off. Turn it on in Manage connections to share tasks and settings between your devices.</p>';
  return `<ul class="list">${rows.join('')}</ul>${devices}
    <div class="actions left"><button class="btn primary" data-act="sync">Sync now</button><button class="btn" data-act="open-connections">Manage connections</button></div>`;
}

const flower = createFlower({
  app: $('#app'), art: $('#art'), buds: $('#buds'), bloom: $('#bloom'),
  onOpen: () => { $('#panel-body')._html = ''; $('#panel').scrollTop = 0; doRender(); },
  onClose: () => doRender(),
});
// Opens a part of the dashboard, unless it is already open.
const openPart = (id) => { if (flower.current !== id) flower.open(id); };

// ---------- dialogs ----------
const dlg = () => $('#dlg');
function openDialog(title, html, onRendered) {
  $('#dlg-title').textContent = title;
  $('#dlg-body').innerHTML = html;
  if (!dlg().open) dlg().showModal();
  onRendered?.();
}

function taskDialog(task = {}) {
  openDialog(task.id ? 'Edit task' : 'New task', `
    <form data-form="task" data-id="${esc(task.id || '')}" data-source="${esc(task.source || '')}" class="stack">
      <label>Title<input name="title" value="${esc(task.title || '')}" required></label>
      <div class="row2"><label>Due date<input name="due" type="date" value="${esc(task.due || '')}"></label>
      <label>Time<input name="time" type="time" value="${esc(task.time || '')}"></label></div>
      <div class="row2"><label>Type<select name="category">${['assignment', 'work', 'personal'].map((c) => `<option value="${c}" ${task.category === c ? 'selected' : ''}>${c[0].toUpperCase() + c.slice(1)}</option>`).join('')}</select></label>
      <label>Priority<select name="priority">${[[3, 'High'], [2, 'Medium'], [1, 'Low']].map(([v, l]) => `<option value="${v}" ${(task.priority || 2) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
      <label>Notes<textarea name="notes" rows="3">${esc(task.notes || '')}</textarea></label>
      <label class="check"><input type="checkbox" name="remind" ${task.remind ? 'checked' : ''}> Remind me when it is due</label>
      <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary">Save</button></div>
    </form>`);
}

function eventDialog() {
  openDialog('New event', `
    <form data-form="event" class="stack">
      <label>Title<input name="title" required></label>
      <label>Date<input name="date" type="date" value="${esc(ui.calDay)}" required></label>
      <div class="row2"><label>Starts<input name="start" type="time" value="09:00"></label><label>Ends<input name="end" type="time" value="10:00"></label></div>
      <label class="check"><input type="checkbox" name="allDay"> All day</label>
      <label>Location<input name="location"></label>
      <label class="check"><input type="checkbox" name="ics"> Also save to my phone or computer calendar</label>
      <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary">Save</button></div>
    </form>`);
}


function financeSetupDialog() {
  const s = S();
  openDialog('Finances setup', `
    <section class="conn"><h3>Robinhood</h3>
      <p class="muted">Robinhood doesn't let outside apps read your account (its only API is for crypto trading, and its partners such as Plaid need a paid server). Instead, a 3-step guide takes you to Robinhood's report page and back, and the dashboard reads the file. Nothing is sent anywhere.</p>
      <div class="actions left"><button class="btn primary" data-act="rh-import">${s.rhImported ? 'Update Robinhood holdings' : 'Start the Robinhood guide'}</button></div>
    </section>
    <section class="conn"><h3>Live stock prices</h3>
      <p class="muted">Crypto prices update on their own. For live stock and ETF prices, get a free key at <a href="https://finnhub.io/register" target="_blank" rel="noopener">finnhub.io</a> (sign up, then copy the API key from the dashboard) and paste it here.</p>
      <label>Finnhub API key<input data-setting="finnhubKey" value="${esc(s.finnhubKey)}" placeholder="Paste your free key" autocomplete="off"></label>
    </section>
    <section class="conn"><h3>Budget</h3>
      <label>Monthly spending budget ($)<input data-setting="monthlyBudget" inputmode="decimal" value="${esc(s.monthlyBudget || '')}" placeholder="e.g. 800"></label>
    </section>`);
}

function rhPreviewDialog(result) {
  const total = result.holdings.reduce((n, h) => n + h.shares * h.price, 0);
  ui.rhPending = result;
  openDialog('Import Robinhood', `
    <p>Found <b>${result.holdings.length}</b> current holding${result.holdings.length === 1 ? '' : 's'} from ${result.trades} trades${result.from ? `, ${esc(fmtDay(result.from, { month: 'short', day: 'numeric', year: 'numeric' }))} to ${esc(fmtDay(result.to, { month: 'short', day: 'numeric', year: 'numeric' }))}` : ''}.
    ${result.dividends ? `You earned ${esc(fmtMoney(result.dividends))} in dividends in this period.` : ''}</p>
    <ul class="list fin">${result.holdings.map((h) => `<li><div class="sym">${esc(h.symbol)}</div><div class="grow"><div class="meta"><span>${esc(+h.shares.toFixed(4))} sh</span><span>avg cost ${esc(fmtMoney(h.cost))}</span></div></div><b class="amt">${esc(fmtMoney(h.shares * h.price))}</b></li>`).join('') || '<li class="empty">No open positions in this report.</li>'}</ul>
    <p class="muted small">Values use the last trade price in the report (${esc(fmtMoney(total))} total) until live prices load. If a holding is missing or its share count looks low, the report probably starts after your first buy: generate one from the day you opened the account.</p>
    <div class="actions"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-act="rh-apply">Replace my Robinhood holdings</button></div>`);
}

// After the first confirmed automatic update, later ones go straight in. A reading that would
// drop half the holdings or more still asks, because the page may not have finished loading.
function receiveExtension(msg) {
  const result = { ...readExtensionHoldings(msg), auto: msg.auto === true };
  const kinds = new Set(result.holdings.map((h) => h.kind));
  const gone = result.missing.filter((h) => kinds.has(h.kind));
  if (!result.auto || !S().extAuto || gone.length * 2 > result.holdings.length) {
    if (result.auto && dlg().open) throw new Error('The dashboard is busy.'); // don't replace what the user is typing
    return extPreviewDialog(result);
  }
  const key = (hs) => JSON.stringify(hs.map((h) => [h.symbol, h.shares, h.cost]).sort());
  const before = getState().holdings.filter((h) => h.id.startsWith('rh-'));
  applyExtensionHoldings({ ...result, missing: gone }, true);
  if (key(before) !== key(getState().holdings.filter((h) => h.id.startsWith('rh-')))) toast('Robinhood holdings updated');
}

// Mail, events and tasks from the extension. Turning an app on or pressing the button there was the yes,
// so nothing here asks again. A second question could be closed or replaced, and the reading was lost.
function receiveItems(msg) {
  const items = readItems(msg);
  const fresh = items.sources.filter((x) => !getState().ext[x.key]);
  applyItems(items);
  const saved = addSaved(items);
  const told = msg.auto === true ? fresh : items.sources;
  const count = (part, word) => { const n = told.reduce((sum, x) => sum + (x[part]?.length || 0), 0); return n ? `${n} ${word}${n === 1 ? '' : 's'}` : ''; };
  const parts = [count('emails', 'email'), count('events', 'event'), count('tasks', 'task'), count('chats', 'unread chat'), saved ? `${saved} saved page${saved === 1 ? '' : 's'}` : ''].filter(Boolean);
  if (parts.length) toast(`Brought in ${parts.join(', ')}`);
  else if (told.length) toast('Your apps are up to date. There was nothing in them to bring in.');
}

function extPreviewDialog(result) {
  const total = result.holdings.reduce((n, h) => n + h.shares * h.price, 0);
  const syms = result.missing.map((h) => h.symbol).join(', ');
  // Only offer to remove by default when that kind of holding was on the page at all.
  const kinds = new Set(result.holdings.map((h) => h.kind));
  const sold = result.missing.every((h) => kinds.has(h.kind));
  ui.extPending = result;
  openDialog('Bring in from Robinhood', `
    <p>The extension read <b>${result.holdings.length}</b> holding${result.holdings.length === 1 ? '' : 's'} worth <b>${esc(fmtMoney(total))}</b> from your Robinhood page.</p>
    <ul class="list fin">${result.holdings.map((h) => `<li><div class="sym">${esc(h.symbol)}</div><div class="grow"><div class="meta"><span>${esc(+h.shares.toFixed(8))} ${h.kind === 'crypto' ? 'coins' : 'sh'}</span><span>avg cost ${esc(fmtMoney(h.cost))}</span></div></div><b class="amt">${esc(fmtMoney(h.shares * h.price))}</b></li>`).join('')}</ul>
    ${result.skipped.length ? `<p class="note bad">Couldn't read ${esc(result.skipped.join(', '))}. Anything you already have for ${result.skipped.length === 1 ? 'it' : 'them'} stays as it is.</p>` : ''}
    ${syms ? `<label class="check"><input type="checkbox" id="ext-gone" ${sold ? 'checked' : ''}> Remove ${esc(syms)}, which ${result.missing.length === 1 ? "wasn't" : "weren't"} on the page</label>` : ''}
    ${result.auto && !S().extAuto ? '<p class="muted small">After you confirm this once, new updates from Robinhood come in on their own.</p>' : ''}
    <div class="actions"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-act="ext-apply">Update my holdings</button></div>`);
}

function accountDialog(a = {}) {
  openDialog(a.id ? 'Edit account' : 'New account', `
    <form data-form="account" data-id="${esc(a.id || '')}" class="stack">
      <label>Name<input name="name" value="${esc(a.name || '')}" placeholder="e.g. Chase checking" required></label>
      <div class="row2"><label>Type<select name="type">${Object.entries(ACCOUNT_TYPES).map(([k, l]) => `<option value="${k}" ${a.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>Balance ($)<input name="balance" inputmode="decimal" value="${esc(a.balance ?? '')}" placeholder="0.00" required></label></div>
      <p class="muted small">For credit cards and loans, enter what you owe. Update balances whenever you check your bank.</p>
      <div class="actions">${a.id ? `<button type="button" class="btn danger" data-act="del-account" data-id="${esc(a.id)}">Delete</button>` : ''}<button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary">Save</button></div>
    </form>`);
}

function holdingDialog(h = {}) {
  openDialog(h.id ? `Edit ${h.symbol}` : 'New holding', `
    <form data-form="holding" data-id="${esc(h.id || '')}" class="stack">
      <div class="row2"><label>Symbol<input name="symbol" value="${esc(h.symbol || '')}" placeholder="AAPL or BTC" required autocapitalize="characters"></label>
      <label>Type<select name="kind"><option value="stock">Stock / ETF</option><option value="crypto" ${h.kind === 'crypto' ? 'selected' : ''}>Crypto</option></select></label></div>
      <div class="row2"><label>Shares / coins<input name="shares" inputmode="decimal" value="${esc(h.shares ?? '')}" required></label>
      <label>Average cost per share ($)<input name="cost" inputmode="decimal" value="${esc(h.cost || '')}" placeholder="optional"></label></div>
      <div class="row2"><label>Account<input name="account" value="${esc(h.account || 'Robinhood')}"></label>
      <label>Price if not live ($)<input name="price" inputmode="decimal" value="${esc(h.price || '')}" placeholder="optional"></label></div>
      <div class="actions">${h.id ? `<button type="button" class="btn danger" data-act="del-holding" data-id="${esc(h.id)}">Delete</button>` : ''}<button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary">Save</button></div>
    </form>`);
}

function billDialog(b = {}) {
  openDialog(b.id ? 'Edit bill' : 'New bill', `
    <form data-form="bill" data-id="${esc(b.id || '')}" class="stack">
      <label>Name<input name="name" value="${esc(b.name || '')}" placeholder="e.g. Rent, Phone, Spotify" required></label>
      <div class="row2"><label>Amount ($)<input name="amount" inputmode="decimal" value="${esc(b.amount || '')}" placeholder="optional"></label>
      <label>Due on day of month<input name="day" type="number" min="1" max="31" value="${esc(b.day || new Date().getDate())}" required></label></div>
      <label class="check"><input type="checkbox" name="autopay" ${b.autopay ? 'checked' : ''}> Autopay is on (only remind me on the day)</label>
      <div class="actions">${b.id ? `<button type="button" class="btn danger" data-act="del-bill" data-id="${esc(b.id)}">Delete</button>` : ''}<button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary">Save</button></div>
    </form>`);
}

function connectionsDialog() {
  const s = getState();
  const c = s.connections;
  const statusLine = (id) => {
    const st = syncStatus[id] || {};
    const conn = c[id];
    if (st.busy) return '<span class="muted">Syncing…</span>';
    if (st.error) return `<span class="bad">${esc(st.error)}</span>`;
    if (conn) return `<span class="ok">Connected${conn.email ? ` as ${esc(conn.email)}` : ''}</span>${s.cache.synced[id] ? ` <span class="muted">· synced ${esc(fmtTime(s.cache.synced[id]))}</span>` : ''}`;
    return '<span class="muted">Not connected</span>';
  };
  const targets = syncTargets();
  const via = s.settings.syncVia;
  const store = { google: 'Google Drive', microsoft: 'OneDrive' };
  const oldGoogle = c.google && c.google.scopes && !c.google.scopes.includes('/auth/tasks');
  const syncCard = via !== 'off' && c[via]
    ? `<p><span class="ok">On, using your ${store[via]}</span> ${s.cloud.lastSync ? `<span class="muted">· last synced ${esc(fmtDay(s.cloud.lastSync, { month: 'short', day: 'numeric' }))} ${esc(fmtTime(s.cloud.lastSync))}</span>` : ''}</p>
       ${s.cloud.error ? `<p class="bad">${esc(s.cloud.error)}</p>` : ''}
       <div class="actions left"><button class="btn primary" data-act="cloud-sync">Sync now</button><button class="btn" data-act="enable-sync" data-v="off">Turn off</button></div>
       <p class="muted">Turn sync on with the same account on each of your devices. Tasks, reminders, events, email rules, calendar links, Apple Reminders and settings then match everywhere.</p>`
    : targets.length
      ? `<p class="muted">Keep tasks, reminders, events and settings the same on all your devices. Your data is saved as one small file in a private app folder in your own cloud storage, which is free and only this dashboard can see.</p>
         <div class="actions left">${targets.map((t) => `<button class="btn primary" data-act="enable-sync" data-v="${t}">Sync with ${store[t]}</button>`).join('')}</div>`
      : '<p class="muted">Connect Google or Microsoft below, then come back here to keep every device in sync. Your data is stored privately in your own Google Drive or OneDrive, for free.</p>';

  openDialog('Connections', `
    <p class="muted">Connect the apps you use. Your data only travels between this device and the services you connect. There is no other server.</p>

    <section class="conn">
      <header><span class="logo x">✿</span><div><h3>Browser extension</h3><p class="muted">The easy way. No keys: it reads the apps you are already signed in to in Chrome</p></div></header>
      ${browser.sources().length ? `<ul class="list">${browser.sources().map((x) => `<li><div class="grow"><div class="title">${esc(x.name)}</div><div class="meta"><span class="${x.covered ? 'muted' : 'ok'}">${x.covered ? 'Not used, because your sign-in below brings the same data' : `Updated ${esc(fmtDay(x.updated, { month: 'short', day: 'numeric' }))} ${esc(fmtTime(x.updated))}`}</span></div></div><button class="btn small" data-act="ext-remove" data-v="${esc(x.key)}">Remove</button></li>`).join('')}</ul>` : '<p class="muted">Gmail, Google Calendar, Google Tasks, Google Classroom, Outlook mail and calendar, Microsoft To Do, Slack, Microsoft Teams, Canvas and Robinhood.</p>'}
      <div class="actions left"><a class="btn ${browser.sources().length ? '' : 'primary'}" href="extension.zip" download="Daily-Dashboard-Importer.zip">Download the extension</a></div>
      <details><summary>Set it up (2 minutes, Chrome or Edge on a computer)</summary><ol>
        <li>Download it and unzip the file.</li>
        <li>Open <code>chrome://extensions</code>, turn on <b>Developer mode</b>, click <b>Load unpacked</b> and choose the unzipped <b>extension</b> folder.</li>
        <li>Come back to this page, click the extension's icon and turn on your apps.</li>
        <li>Click <b>Update everything now</b>. Your apps show up here.</li></ol>
        <p class="muted">Extensions don't run on phones. Your calendar and tasks reach your phone through device sync, which still needs the Google or Microsoft sign-in below. Mail and chats read by the extension stay on this computer. If a school or work account doesn't allow tools like this, leave that app off.</p></details>
    </section>

    <section class="conn">
      <header><span class="logo s">⇅</span><div><h3>Sync across devices</h3><p class="muted">Phone, tablet and computers stay identical</p></div></header>
      ${syncCard}
    </section>

    <section class="conn">
      <header><span class="logo g">G</span><div><h3>Google sign-in</h3><p class="muted">Optional. Works on phones too and turns on device sync, but needs a free key</p></div></header>
      <p>${statusLine('google')}</p>
      ${oldGoogle ? '<p class="note">Reconnect once to add Google Tasks and device sync.</p>' : ''}
      ${c.google ? `<div class="actions left"><button class="btn" data-act="reconnect" data-v="google">Reconnect</button><button class="btn danger" data-act="disconnect" data-v="google">Disconnect</button></div>` : `
        <label>Google OAuth Client ID<input data-setting="googleClientId" value="${esc(s.settings.googleClientId)}" placeholder="1234-abc.apps.googleusercontent.com"></label>
        <div class="actions left"><button class="btn primary" data-act="connect" data-v="google">Connect Google</button></div>`}
      <details><summary>How do I get a Client ID? (5 minutes, free)</summary><ol>
        <li>Open <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener">Google Cloud Console → Credentials</a> and create a project.</li>
        <li>Under “APIs &amp; Services → Library”, enable <b>Gmail API</b>, <b>Google Calendar API</b>, <b>Google Tasks API</b> and <b>Google Drive API</b>.</li>
        <li>Under “OAuth consent screen”, choose External and add your own email as a test user.</li>
        <li>Create credentials → OAuth client ID → <b>Web application</b>. Add <code>${esc(location.origin)}</code> as an Authorized JavaScript origin.</li>
        <li>Copy the Client ID and paste it above. Use the same Client ID on all your devices.</li></ol>
        <p class="muted">Google sign-ins in a web app last one hour. After that the dashboard renews it the next time you tap the page.</p></details>
    </section>

    <section class="conn">
      <header><span class="logo m">O</span><div><h3>Microsoft sign-in</h3><p class="muted">Optional. Works on phones too and turns on device sync, but needs a free key</p></div></header>
      <p>${statusLine('microsoft')}</p>
      ${c.microsoft ? `<div class="actions left"><button class="btn" data-act="reconnect-ms">Reconnect</button><button class="btn danger" data-act="disconnect" data-v="microsoft">Disconnect</button></div>` : `
        <label>Application (client) ID<input data-setting="msClientId" value="${esc(s.settings.msClientId)}" placeholder="00000000-0000-0000-0000-000000000000"></label>
        <div class="actions left"><button class="btn primary" data-act="connect" data-v="microsoft">Connect Microsoft</button></div>`}
      <details><summary>How do I get an Application ID? (5 minutes, free)</summary><ol>
        <li>Open <a href="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade" target="_blank" rel="noopener">Microsoft Entra → App registrations</a> and choose New registration.</li>
        <li>Supported account types: <b>Accounts in any organizational directory and personal Microsoft accounts</b>.</li>
        <li>Redirect URI: platform <b>Single-page application (SPA)</b>, value <code>${esc(location.origin + location.pathname)}</code>.</li>
        <li>Copy the Application (client) ID and paste it above. Permissions are requested when you sign in.</li></ol></details>
    </section>

    <section class="conn">
      <header><span class="logo r">✓</span><div><h3>Apple Reminders</h3><p class="muted">Through a free Apple Shortcut on your iPhone, iPad or Mac</p></div></header>
      <p>${s.apple.items.length ? `<span class="ok">${s.apple.items.length} reminders imported</span> <span class="muted">· ${esc(fmtDay(s.apple.updated, { month: 'short', day: 'numeric' }))} ${esc(fmtTime(s.apple.updated))}</span>` : '<span class="muted">Not set up</span>'}</p>
      <div class="actions left"><button class="btn primary" data-act="apple-paste">Paste reminders from Shortcut</button>${s.apple.items.length ? '<button class="btn danger" data-act="apple-clear">Remove</button>' : ''}</div>
      <details><summary>Set up the Shortcut (one time, about 3 minutes)</summary>
        <p class="muted">Apple doesn't let websites read Reminders, so a Shortcut hands them over. Run it whenever you want to refresh.</p><ol>
        <li>Open the <b>Shortcuts</b> app → <b>+</b> → name it “Reminders to Dashboard”.</li>
        <li>Add <b>Find Reminders</b>. Tap “Add Filter” → <b>Is Completed</b> is <b>false</b>.</li>
        <li>Add <b>Repeat with Each</b>.</li>
        <li>Inside the repeat, add <b>Text</b> and fill it with: <code>Repeat Item·Title | Repeat Item·Due Date | Repeat Item·List | Repeat Item·Priority</code>. Tap each variable to pick the property. For Due Date, choose Date Format <b>ISO 8601</b>.</li>
        <li>After “End Repeat”, add <b>Combine Text</b> (Repeat Results, New Lines), then <b>Copy to Clipboard</b>.</li>
        <li>Run it, open the dashboard and tap <b>Paste reminders from Shortcut</b>.</li></ol>
        <p class="muted">On a Mac, you can instead end with <b>URL Encode</b> and <b>Open URLs</b> using <code>${esc(location.origin + location.pathname)}#reminders=</code> followed by the encoded text. It imports automatically.</p>
        <p class="muted">Ticking an Apple reminder off here hides it on all your devices. Tick it off in Reminders too, because websites can't change Apple reminders.</p></details>
      <details><summary>Or paste the list by hand</summary>
        <form data-form="apple" class="stack"><textarea name="text" rows="4" placeholder="Buy groceries | 2026-12-22 | Personal | High"></textarea><div class="actions left"><button class="btn">Import</button></div></form></details>
    </section>

    <section class="conn">
      <header><span class="logo a"></span><div><h3>Apple Calendar and other calendars</h3><p class="muted">iCloud, Canvas, school or team calendars, or any .ics link or file</p></div></header>
      <ul class="list">${s.ics.map((f) => `<li><span class="bar" style="background:${esc(f.color)}"></span><div class="grow"><div class="title">${esc(f.name)}</div>
        <div class="meta">${f.url ? '<span>Live link</span>' : '<span>Imported file</span>'} ${syncStatus[`ics:${f.id}`]?.error ? `<span class="bad">${esc(syncStatus[`ics:${f.id}`].error)}</span>` : ''}</div></div>
        <button class="icon" data-act="del-feed" data-id="${esc(f.id)}" aria-label="Remove calendar">✕</button></li>`).join('')}</ul>
      <form data-form="feed" class="stack">
        <div class="row2"><label>Name<input name="name" placeholder="iCloud – Personal" required></label><label>Color<input name="color" type="color" value="#3e63dd"></label></div>
        <label>Calendar link (webcal:// or https://…ics)<input name="url" placeholder="webcal://p01-caldav.icloud.com/published/2/…"></label>
        <div class="actions left"><button class="btn primary">Add link</button><label class="btn">Import .ics file<input type="file" accept=".ics,text/calendar" data-act="ics-file" hidden></label></div>
      </form>
      <details><summary>Where do I find my Apple Calendar link?</summary><ol>
        <li><b>iPhone/iPad:</b> Calendar app → Calendars → tap ⓘ next to a calendar → turn on <b>Public Calendar</b> → Share Link → Copy.</li>
        <li><b>Mac:</b> Calendar app → right-click a calendar → Share Calendar → check <b>Public Calendar</b> → copy the link.</li>
        <li><b>Canvas:</b> Calendar → “Calendar Feed” at the bottom right.</li>
        <li><b>Google/Outlook:</b> calendar settings → “Secret address in iCal format” / “Publish calendar → ICS”.</li></ol>
        <p class="muted">Some hosts, including iCloud, block websites from reading their links directly. If adding a link fails, either import the .ics file, or set a CORS proxy below (for example your own Cloudflare Worker). Use <code>{url}</code> where the link should go.</p>
        <label>CORS proxy (optional)<input data-setting="corsProxy" value="${esc(s.settings.corsProxy)}" placeholder="https://my-proxy.example.workers.dev/?url={url}"></label></details>
    </section>`);
}

function customizeDialog() {
  const s = getState().settings;
  openDialog('Customize', `
    <div class="stack">
      <div class="row2"><label>Your name<input data-setting="name" value="${esc(s.name)}" placeholder="For the greeting"></label>
      <label>Week starts on<select data-setting="weekStart"><option value="0" ${s.weekStart == 0 ? 'selected' : ''}>Sunday</option><option value="1" ${s.weekStart == 1 ? 'selected' : ''}>Monday</option></select></label></div>
      <label class="check"><input type="checkbox" data-setting="clock24" ${s.clock24 ? 'checked' : ''}> 24-hour clock</label>
      <label class="check"><input type="checkbox" data-setting="showSamples" ${s.showSamples ? 'checked' : ''}> Show sample data until an account is connected</label>
    </div>
    <h3>Blooms</h3>
    <p class="muted">Choose which parts of the dashboard grow on the flower. Today and Sync are always there.</p>
    <ul class="list layout">${BUDS.filter((b) => !['today', 'sync'].includes(b.id)).map((b) => `<li>
      <label class="check grow"><input type="checkbox" data-act="toggle-widget" data-v="${b.id}" ${s.hidden.includes(b.id) ? '' : 'checked'}> ${esc(b.label)}</label></li>`).join('')}</ul>
    <h3>Email rules</h3>
    <p class="muted">Rules are created when you change an email's category. They always win over automatic sorting.</p>
    <ul class="list">${getState().rules.map((r) => `<li><div class="grow">Sender contains <b>${esc(r.contains)}</b> → ${esc(CATEGORIES[r.category]?.label)}</div><button class="icon" data-act="del-rule" data-id="${r.id}" aria-label="Delete rule">✕</button></li>`).join('') || '<li class="empty">No rules yet.</li>'}</ul>
    <h3>Backup</h3>
    <div class="actions left"><button class="btn" data-act="export">Export backup</button><label class="btn">Import backup<input type="file" accept=".json,application/json" data-act="import" hidden></label><button class="btn danger" data-act="reset">Reset everything</button></div>
    <p class="muted">Use a backup to move your tasks, reminders and settings to another device. Account sign-ins are not included.</p>`);
}

function refreshDialog() {
  const t = $('#dlg-title').textContent;
  if (!dlg().open) return;
  if (t === 'Connections') connectionsDialog();
  else if (t === 'Customize') customizeDialog();
  else if (t === 'Finances setup') financeSetupDialog();
}

// ---------- actions ----------
function addTaskFromQuick(q) {
  const p = parseQuickAdd(q);
  if (!p.title) return;
  update((s) => { s.tasks.push({ id: uid(), title: p.title, due: p.due, time: p.time, category: p.category, priority: p.priority, done: false, created: Date.now() }); });
  toast(`Added “${p.title}”${p.due ? ` · ${relDue(p).text}` : ''}`);
}

function syncReminderForTask(s, task) {
  s.reminders = s.reminders.filter((r) => r.taskId !== task.id);
  if (task.remind && task.due && !task.done) {
    const at = new Date(`${task.due}T${task.time || '09:00'}`);
    if (at > new Date()) s.reminders.push({ id: uid(), taskId: task.id, title: `Due: ${task.title}`, at: at.toISOString(), repeat: 'none', done: false });
  }
}

async function doSync() {
  await syncAll(() => { render(); refreshDialog(); });
}

const actions = {
  close: () => dlg().close(),
  palettes: () => togglePalettes($('#palette-menu').hidden),
  'filter-tasks': (el) => { ui.taskFilter = el.dataset.v; openPart('tasks'); },
  bud: (el) => flower.open(el.dataset.v),
  'bloom-close': () => flower.close(),
  'show-done': (el) => { ui.showDone = el.checked; },
  'toggle-task': (el) => {
    const ext = externalTasks().find((x) => x.id === el.dataset.id);
    if (ext) {
      completeExternal(ext).then(() => toast(ext.source === 'apple' ? `Done. Also tick it off in Reminders, since Apple doesn't let websites change reminders.` : APPS[ext.source] ? `Hidden here. Also finish it in ${APPS[ext.source]}.` : `Marked done in ${SOURCE_LABEL[ext.source]}`))
        .catch((err) => { toast(err.message, 'bad'); render(); });
      return;
    }
    update((s) => { const t = s.tasks.find((x) => x.id === el.dataset.id); if (!t) return; t.done = el.checked; syncReminderForTask(s, t); });
  },
  'del-task': (el) => update((s) => { s.tasks = s.tasks.filter((x) => x.id !== el.dataset.id); s.reminders = s.reminders.filter((r) => r.taskId !== el.dataset.id); }),
  'edit-task': (el) => {
    const t = getState().tasks.find((x) => x.id === el.dataset.id);
    if (t) return taskDialog(t);
    const ext = externalTasks().find((x) => x.id === el.dataset.id);
    if (ext && safeUrl(ext.link)) window.open(ext.link, '_blank', 'noopener');
    else if (ext) toast(`Edit this one in ${SOURCE_LABEL[ext.source]}.`);
  },
  'view': (el) => update((s) => { s.settings.view = el.dataset.v; }),
  'cloud-sync': () => { cloudSync().then(() => toast(getState().cloud.error ? getState().cloud.error : 'Devices in sync', getState().cloud.error ? 'bad' : '')); },
  'ext-remove': (el) => { browser.remove(el.dataset.v); connectionsDialog(); },
  'apple-clear': () => { apple.clear(); connectionsDialog(); },
  'apple-paste': async () => {
    try {
      const text = await navigator.clipboard.readText();
      const n = apple.import(text);
      toast(n ? `Imported ${n} reminders` : 'The clipboard has no reminders. Run the Shortcut first.', n ? '' : 'bad');
    } catch { toast('Your browser blocked reading the clipboard. Use “Or paste the list by hand”.', 'bad'); }
    connectionsDialog();
  },
  'reconnect-ms': () => providers.microsoft.connect().catch((err) => toast(err.message, 'bad')),
  'copy-link': async (el) => { try { await navigator.clipboard.writeText(el.dataset.v); toast('Copied'); } catch { toast(el.dataset.v); } },
  'new-task': () => taskDialog(),
  'fin-tab': (el) => { ui.finTab = el.dataset.v; if (ui.finTab === 'invest') refreshQuotes(); },
  'fin-hide': () => update((s) => { s.settings.hideMoney = !s.settings.hideMoney; }),
  'fin-setup': () => financeSetupDialog(),
  'fin-quotes': () => { refreshQuotes(true).then(() => { const e = getState().cache.quoteError; toast(e || 'Prices updated', e ? 'bad' : ''); }); },
  'rh-import': () => {
    if (dlg().open) dlg().close();
    ui.finTab = 'invest';
    update((s) => { s.settings.rhGuide = { step: 1, updating: !!s.settings.rhImported, requested: 0 }; s.settings.hidden = s.settings.hidden.filter((w) => w !== 'finance'); });
    openPart('finance');
  },
  'rh-open': (el) => {
    window.open(RH_REPORTS, '_blank', 'noopener');
    if (el.dataset.v) update((s) => { s.settings.rhGuide = { ...s.settings.rhGuide, step: +el.dataset.v }; });
  },
  'rh-step': (el) => update((s) => { s.settings.rhGuide = { ...s.settings.rhGuide, step: +el.dataset.v }; }),
  'rh-cancel': () => update((s) => { s.settings.rhGuide = { step: 1, updating: false, requested: 0 }; }),
  'rh-requested': () => {
    const at = new Date(Date.now() + 2 * 36e5);
    update((s) => {
      s.settings.rhGuide = { ...s.settings.rhGuide, step: 3, requested: Date.now() };
      s.reminders.push({ id: uid(), title: 'Download your Robinhood report and import it in Finances', at: at.toISOString(), repeat: 'none', done: false });
    });
    toast(`I'll remind you at ${fmtTime(at)}. Come back to step 3 when Robinhood says it's ready.`);
    if ('Notification' in window && Notification.permission === 'default') askPermission();
  },
  'rh-apply': () => { if (ui.rhPending) { applyRobinhood(ui.rhPending); toast(`Imported ${ui.rhPending.holdings.length} Robinhood holdings`); ui.rhPending = null; ui.finTab = 'invest'; } dlg().close(); },
  'ext-apply': () => {
    if (ui.extPending) {
      const { auto } = ui.extPending;
      applyExtensionHoldings(ui.extPending, !!$('#ext-gone')?.checked);
      toast(`Updated ${ui.extPending.holdings.length} Robinhood holdings`);
      ui.extPending = null; ui.finTab = 'invest';
      update((s) => { s.settings.hidden = s.settings.hidden.filter((w) => w !== 'finance'); if (auto) s.settings.extAuto = true; });
      openPart('finance');
    }
    dlg().close();
  },
  'edit-account': (el) => accountDialog(getState().accounts.find((x) => x.id === el.dataset.id)),
  'del-account': (el) => { update((s) => { s.accounts = s.accounts.filter((x) => x.id !== el.dataset.id); }); dlg().close(); },
  'edit-holding': (el) => holdingDialog(getState().holdings.find((x) => x.id === el.dataset.id)),
  'del-holding': (el) => { update((s) => { s.holdings = s.holdings.filter((x) => x.id !== el.dataset.id); }); dlg().close(); },
  'edit-bill': (el) => billDialog(getState().bills.find((x) => x.id === el.dataset.id)),
  'del-bill': (el) => { update((s) => { s.bills = s.bills.filter((x) => x.id !== el.dataset.id); }); dlg().close(); },
  'bill-paid': (el) => { const b = getState().bills.find((x) => x.id === el.dataset.id); markPaid(el.dataset.id); if (b) toast(`${b.name} marked paid. Next one ${fmtDay(nextDue(getState().bills.find((x) => x.id === b.id)), { month: 'short', day: 'numeric' })}.`); },
  'del-spend': (el) => update((s) => { s.spend = s.spend.filter((x) => x.id !== el.dataset.id); }),
  'cal-prev': () => { ui.calMonth = new Date(ui.calMonth.getFullYear(), ui.calMonth.getMonth() - 1, 1); },
  'cal-next': () => { ui.calMonth = new Date(ui.calMonth.getFullYear(), ui.calMonth.getMonth() + 1, 1); },
  'cal-today': () => { const n = new Date(); ui.calMonth = new Date(n.getFullYear(), n.getMonth(), 1); ui.calDay = isoDate(n); },
  'cal-day': (el) => { ui.calDay = el.dataset.v; const d = dayOf(el.dataset.v); if (d.getMonth() !== ui.calMonth.getMonth()) ui.calMonth = new Date(d.getFullYear(), d.getMonth(), 1); },
  'new-event': () => eventDialog(),
  'del-event': (el) => update((s) => { s.events = s.events.filter((e) => e.id !== el.dataset.id); }),
  'inbox-tab': (el) => { ui.inboxTab = el.dataset.v; if (flower.current === 'today') openPart('inbox'); },
  'mail-task': (el) => {
    const e = emails().find((x) => x.id === el.dataset.id);
    taskDialog({ title: e.subject, due: guessDue(`${e.subject} ${e.snippet}`), category: e.category === 'school' ? 'assignment' : e.category === 'work' ? 'work' : 'personal',
      priority: e.category === 'action' ? 3 : 2, notes: `From ${e.from}${safeUrl(e.link) ? `\n${e.link}` : ''}`, source: 'email' });
  },
  notif: async () => { const r = await askPermission(); if (r === 'granted') toast('Notifications on'); render(); },
  'del-rem': (el) => update((s) => { s.reminders = s.reminders.filter((r) => r.id !== el.dataset.id); }),
  'rem-ics': (el) => {
    const r = getState().reminders.find((x) => x.id === el.dataset.id);
    download(`${r.title.replace(/[^\w\- ]+/g, '').slice(0, 40) || 'reminder'}.ics`, buildICS({ title: r.title, start: r.at, repeat: r.repeat }), 'text/calendar');
    toast('Open the downloaded file to add it to your calendar with an alert.');
  },
  'open-connections': () => connectionsDialog(),
  'open-customize': () => customizeDialog(),
  connect: async (el) => {
    try { await providers[el.dataset.v].connect(); toast('Connected. Syncing…'); connectionsDialog(); await doSync(); } catch (err) { toast(err.message, 'bad'); }
  },
  reconnect: async (el) => {
    try { await providers[el.dataset.v].connect(true); await doSync(); toast('Reconnected'); } catch (err) { toast(err.message, 'bad'); }
  },
  disconnect: (el) => { providers[el.dataset.v].disconnect(); delete syncStatus[el.dataset.v]; connectionsDialog(); },
  'enable-sync': (el) => { update((s) => { s.settings.syncVia = el.dataset.v; }); connectionsDialog(); cloudSync().then(() => connectionsDialog()); },
  'del-feed': (el) => { icsfeed.remove(el.dataset.id); connectionsDialog(); },
  sync: () => { if (!hasAnyConnection()) { connectionsDialog(); return; } Promise.all([doSync(), cloudSync()]).then(() => toast('Up to date')); },
  'toggle-widget': (el) => update((s) => { s.settings.hidden = el.checked ? s.settings.hidden.filter((w) => w !== el.dataset.v) : [...s.settings.hidden, el.dataset.v]; }),
  'wide-widget': (el) => update((s) => { s.settings.wide = el.checked ? [...s.settings.wide, el.dataset.v] : s.settings.wide.filter((w) => w !== el.dataset.v); }),
  move: (el) => {
    update((s) => { const o = s.settings.order; const i = o.indexOf(el.dataset.v); const j = i + +el.dataset.d; [o[i], o[j]] = [o[j], o[i]]; });
    customizeDialog();
  },
  'del-rule': (el) => { update((s) => { s.rules = s.rules.filter((r) => r.id !== el.dataset.id); }); customizeDialog(); },
  export: () => download(`dashboard-backup-${isoDate(new Date())}.json`, exportData(), 'application/json'),
  reset: () => {
    if (prompt('Type RESET to erase all tasks, reminders, events, rules and connections on this device.') === 'RESET') { resetAll(); dlg().close(); toast('Dashboard reset'); }
  },
};

document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-act]');
  if (!el || el.tagName === 'SELECT' || (el.tagName === 'INPUT' && el.type === 'file')) return;
  const fn = actions[el.dataset.act];
  if (!fn) return;
  if (el.tagName !== 'INPUT') ev.preventDefault();
  fn(el);
  render();
});

document.addEventListener('change', async (ev) => {
  const el = ev.target;
  if (el.dataset.setting) {
    const key = el.dataset.setting;
    const v = el.type === 'checkbox' ? el.checked : key === 'weekStart' ? +el.value : key === 'monthlyBudget' ? Math.max(0, num(el.value)) : el.value;
    if (key === 'finnhubKey') { update((s) => { s.settings.finnhubKey = el.value.trim(); }); refreshQuotes(true); return; }
    update((s) => { s.settings[key] = v; });
    return;
  }
  const act = el.dataset.act;
  if (act === 'task-sort') { ui.taskSort = el.value; render(); }
  if (act === 'inbox-sort') { ui.inboxSort = el.value; render(); }
  if (act === 'recat') {
    const addr = (el.dataset.from.match(/<([^>]+)>/)?.[1] || el.dataset.from).toLowerCase().trim();
    update((s) => { s.rules = s.rules.filter((r) => !(r.field === 'from' && r.contains === addr)); s.rules.push({ id: uid(), field: 'from', contains: addr, category: el.value }); });
    toast(`Emails from ${addr} will now go to ${CATEGORIES[el.value].label}`);
  }
  if (act === 'ics-file' && el.files[0]) {
    try {
      const f = el.files[0];
      const form = el.closest('form');
      icsfeed.addFile(form.name.value || f.name.replace(/\.ics$/i, ''), await f.text(), form.color.value);
      toast('Calendar imported'); await doSync(); connectionsDialog();
    } catch (err) { toast(err.message, 'bad'); }
  }
  if (act === 'rh-file' && el.files[0]) {
    try { rhPreviewDialog(readRobinhoodCSV(await el.files[0].text())); } catch (err) { toast(err.message, 'bad'); }
    el.value = '';
  }
  if (act === 'import' && el.files[0]) {
    try { importData(await el.files[0].text()); toast('Backup restored'); dlg().close(); } catch (err) { toast(err.message, 'bad'); }
  }
});
// live text settings (name, client ids) save as you type
document.addEventListener('input', (ev) => {
  const el = ev.target;
  if (el.dataset.setting && el.type !== 'checkbox' && el.type !== 'color' && el.tagName !== 'SELECT') update((s) => { s.settings[el.dataset.setting] = el.value; });
});

document.addEventListener('submit', async (ev) => {
  const form = ev.target;
  const kind = form.dataset.form;
  if (!kind) return;
  ev.preventDefault();
  const f = Object.fromEntries(new FormData(form));
  if (kind === 'quick-task') { addTaskFromQuick(f.q); form.reset(); }
  if (kind === 'task') {
    update((s) => {
      let t = s.tasks.find((x) => x.id === form.dataset.id);
      if (!t) { t = { id: uid(), done: false, created: Date.now() }; s.tasks.push(t); }
      Object.assign(t, { title: f.title.trim(), due: f.due, time: f.time, category: f.category, priority: +f.priority, notes: f.notes, remind: !!f.remind });
      if (form.dataset.source) t.source = form.dataset.source;
      syncReminderForTask(s, t);
    });
    dlg().close();
  }
  if (kind === 'event') {
    const allDay = !!f.allDay;
    const start = allDay ? dayOf(f.date) : new Date(`${f.date}T${f.start || '09:00'}`);
    let end = allDay ? addDays(start, 1) : new Date(`${f.date}T${f.end || f.start || '10:00'}`);
    if (end <= start) end = new Date(+start + 36e5);
    update((s) => { s.events.push({ id: uid(), title: f.title.trim(), start: start.toISOString(), end: end.toISOString(), allDay, location: f.location }); });
    if (f.ics) download('event.ics', buildICS({ title: f.title, start, end, allDay, alarmMinutes: 15 }), 'text/calendar');
    dlg().close();
  }
  if (kind === 'reminder') {
    const at = new Date(f.at);
    if (at <= new Date() && f.repeat === 'none') { toast('Pick a time in the future', 'bad'); return; }
    update((s) => { s.reminders.push({ id: uid(), title: f.title.trim(), at: at.toISOString(), repeat: f.repeat, done: false }); });
    form.reset();
    if ('Notification' in window && Notification.permission === 'default') askPermission();
  }
  if (kind === 'account') {
    update((s) => {
      let a = s.accounts.find((x) => x.id === form.dataset.id);
      if (!a) { a = { id: uid() }; s.accounts.push(a); }
      Object.assign(a, { name: f.name.trim(), type: f.type, balance: Math.abs(num(f.balance)) * (num(f.balance) < 0 && !DEBT.includes(f.type) ? -1 : 1), asOf: Date.now() });
    });
    dlg().close();
  }
  if (kind === 'holding') {
    const symbol = f.symbol.trim().toUpperCase().replace(/[^A-Z0-9.\-]/g, '');
    if (!symbol || !(num(f.shares) > 0)) { toast('Enter a symbol and a number of shares', 'bad'); return; }
    update((s) => {
      let h = s.holdings.find((x) => x.id === form.dataset.id);
      if (!h) { h = { id: uid() }; s.holdings.push(h); }
      Object.assign(h, { symbol, kind: f.kind, shares: num(f.shares), cost: num(f.cost) || 0, price: num(f.price) || h.price || 0, account: f.account.trim() });
    });
    dlg().close();
    refreshQuotes(true);
  }
  if (kind === 'bill') {
    const day = Math.min(31, Math.max(1, Math.round(num(f.day)) || 1));
    update((s) => {
      let b = s.bills.find((x) => x.id === form.dataset.id);
      if (!b) {
        // a new bill whose day already passed this month is treated as paid for this month
        const now = new Date();
        b = { id: uid(), paid: day < now.getDate() ? `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}` : '' };
        s.bills.push(b);
      }
      Object.assign(b, { name: f.name.trim(), amount: num(f.amount) || 0, day, autopay: !!f.autopay });
    });
    dlg().close();
  }
  if (kind === 'spend') {
    const amount = Math.abs(num(f.amount));
    if (!amount) { toast('Enter an amount', 'bad'); return; }
    update((s) => { s.spend.push({ id: uid(), date: isoDate(new Date()), amount, category: f.category, note: f.note.trim(), created: Date.now() }); });
    form.reset();
    form.amount.focus();
  }
  if (kind === 'apple') {
    const n = apple.import(f.text || '');
    toast(n ? `Imported ${n} reminders` : 'Nothing to import', n ? '' : 'bad');
    connectionsDialog();
  }
  if (kind === 'feed') {
    if (!f.url) { toast('Paste a calendar link, or use Import .ics file', 'bad'); return; }
    const btn = form.querySelector('button'); btn.disabled = true; btn.textContent = 'Checking…';
    try { await icsfeed.addUrl(f.name, f.url, f.color); toast('Calendar added'); await doSync(); connectionsDialog(); } catch (err) { toast(err.message, 'bad'); btn.disabled = false; btn.textContent = 'Add link'; }
  }
  render();
});

// drag a Robinhood CSV onto the guide's drop zone
document.addEventListener('dragover', (ev) => { const z = ev.target.closest?.('.dropzone'); if (z) { ev.preventDefault(); z.classList.add('over'); } });
document.addEventListener('dragleave', (ev) => ev.target.closest?.('.dropzone')?.classList.remove('over'));
document.addEventListener('drop', async (ev) => {
  const z = ev.target.closest?.('.dropzone');
  if (!z) return;
  ev.preventDefault(); z.classList.remove('over');
  const f = ev.dataTransfer.files[0];
  if (!f) return;
  try { rhPreviewDialog(readRobinhoodCSV(await f.text())); } catch (err) { toast(err.message, 'bad'); }
});

// Holdings handed over by the browser extension. It repeats the message until it gets an answer.
let extSeen = '';
window.addEventListener('message', (ev) => {
  const m = ev.data;
  if (ev.source !== window || ev.origin !== location.origin || m?.source !== 'daily-dashboard-extension' || !['holdings', 'items'].includes(m.type)) return;
  let error = '';
  if (m.id !== extSeen) {
    try { (m.type === 'items' ? receiveItems : receiveExtension)(m); extSeen = m.id; } catch (err) { error = err.message; }
  }
  window.postMessage({ source: 'daily-dashboard', type: `${m.type}-received`, error }, location.origin);
});

// Google sign-ins expire hourly; the browser only allows a silent renewal during a tap, so use the next one.
document.addEventListener('click', () => {
  const p = google.refreshOnGesture();
  if (p) p.then(() => { doSync(); cloudSync(); }).catch(() => {});
}, true);

// keyboard: "n" new task, "/" focus quick add
document.addEventListener('keydown', (ev) => {
  if (ev.target.closest('input, textarea, select') || ev.metaKey || ev.ctrlKey || ev.altKey || dlg().open) return;
  if (ev.key === 'Escape' && flower.current) { ev.preventDefault(); flower.close(); }
  if (ev.key === 'n') { ev.preventDefault(); taskDialog(); }
  if (ev.key === '/') { ev.preventDefault(); ($('#qa-tasks') || $('#qa-today'))?.focus(); }
});

// ---------- voice assistant ----------
// What the assistant may read and change. The functions that add or finish something return an undo.
const addTo = (key, item) => {
  update((s) => { s[key].push(item); });
  return () => update((s) => { s[key] = s[key].filter((x) => x.id !== item.id); });
};
const setDone = (id, done) => update((s) => { const t = s.tasks.find((x) => x.id === id); if (!t) return; t.done = done; syncReminderForTask(s, t); });
const assistant = createAssistant({
  now: () => new Date(),
  time: fmtTime,
  name: () => S().voiceName,
  rename: (name) => update((s) => { s.settings.voiceName = name; }),
  tasks: allTasks,
  sourceName: (t) => SOURCE_LABEL[t.source] || '',
  eventsOn,
  nextEvent: () => events().find((e) => !e.allDay && new Date(e.start) > new Date()),
  emails: () => emails().sort((a, b) => b.score - a.score).map((e) => ({ ...e, sender: senderName(e.from) })),
  reminders: () => getState().reminders.filter((r) => !r.done).sort((a, b) => new Date(a.at) - new Date(b.at)),
  bills: () => unpaidBills().filter((x) => x.days <= 7).map(({ b, days, due }) => ({ name: b.name, days, due })),
  sample: () => (usingSamples() ? ' That includes sample data until you connect an account.' : ''),
  moneyHidden: () => S().hideMoney,
  netWorth: () => fmtMoney(netWorth().total, false),
  spending: () => { const m = monthSpend(); return { total: fmtMoney(m.total), left: m.budget && m.left > 0 ? fmtMoney(m.left) : '' }; },
  addTask: (p) => addTo('tasks', { id: uid(), title: p.title, due: p.due, time: p.time, category: p.category, priority: p.priority, done: false, created: Date.now() }),
  addReminder: ({ title, at, repeat }) => addTo('reminders', { id: uid(), title, at: at.toISOString(), repeat, done: false }),
  addEvent: ({ title, date, time }) => {
    const start = time ? new Date(`${date}T${time}`) : dayOf(date);
    return addTo('events', { id: uid(), title, start: start.toISOString(), end: (time ? new Date(+start + 36e5) : addDays(start, 1)).toISOString(), allDay: !time, location: '' });
  },
  addSpend: ({ amount, note, category }) => addTo('spend', { id: uid(), date: isoDate(new Date()), amount, category, note, created: Date.now() }),
  complete: (t) => {
    if (SOURCE_LABEL[t.source]) { completeExternal(t).catch((err) => { toast(err.message, 'bad'); render(); }); return null; }
    setDone(t.id, true);
    return () => setDone(t.id, false);
  },
  open: (id) => { if (dlg().open) dlg().close(); openPart(id); },
  close: () => { if (dlg().open) dlg().close(); flower.close(); },
  palette: (id) => update((s) => { s.settings.palette = id; }),
});
const voice = createVoice({ app: $('#app'), assistant, settings: S, save: (patch) => update((s) => { Object.assign(s.settings, patch); }) });

// ---------- start ----------
subscribe(render);
subscribe(() => voice.refresh()); // a new name can arrive from another device
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', render);
setInterval(render, 30000); // keep clock, "today" and overdue labels fresh

(async () => {
  try {
    if (await providers.microsoft.handleRedirect()) toast('Outlook connected');
  } catch (err) { toast(`Outlook: ${err.message}`, 'bad'); }
  try {
    const n = apple.handleLink();
    if (n !== null) toast(`Imported ${n} Apple reminders`);
  } catch (err) { toast(err.message, 'bad'); }
  render();
  startCloudSync((b) => { cloudBusy = b; render(); refreshDialog(); });
  startReminderLoop((title) => { toast(`⏰ ${title}`, 'remind'); voice.announce(`Reminder: ${title}`); });
  if (hasAnyConnection()) doSync();
  refreshQuotes();
  setInterval(() => { if (!document.hidden) refreshQuotes(); }, 60 * 1000);
  setInterval(() => { if (hasAnyConnection() && !document.hidden) doSync(); }, 10 * 60 * 1000);
})();

if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
