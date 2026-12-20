// Checks reminders and task deadlines while the dashboard is open and shows alerts.
// For alerts while the app is closed, each reminder can also be saved to the device's own calendar (.ics with an alarm).
import { getState, update } from './store.js';

let onFire = () => {};
export function startReminderLoop(cb) {
  onFire = cb;
  check();
  setInterval(check, 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
}

export async function askPermission() {
  if (!('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'default') return Notification.requestPermission();
  return Notification.permission;
}

function next(at, repeat) {
  const d = new Date(at);
  const now = Date.now();
  do {
    if (repeat === 'daily') d.setDate(d.getDate() + 1);
    else if (repeat === 'weekly') d.setDate(d.getDate() + 7);
    else if (repeat === 'monthly') d.setMonth(d.getMonth() + 1);
    else if (repeat === 'weekdays') { do d.setDate(d.getDate() + 1); while (d.getDay() === 0 || d.getDay() === 6); }
    else return null;
  } while (+d <= now);
  return d.toISOString();
}

function check() {
  const now = Date.now();
  const due = getState().reminders.filter((r) => !r.done && +new Date(r.at) <= now);
  if (!due.length) return;
  update((s) => {
    for (const r of s.reminders) {
      if (r.done || +new Date(r.at) > now) continue;
      notify(r.title, 'Reminder');
      const n = next(r.at, r.repeat);
      if (n) r.at = n; else r.done = true;
    }
  });
}

async function notify(title, body) {
  onFire(title);
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) reg.showNotification(title, { body, icon: 'icons/icon-192.png', tag: title });
    else new Notification(title, { body });
  } catch { /* in-app toast already shown */ }
}
