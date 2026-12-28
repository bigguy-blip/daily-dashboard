// Sample data shown until a real account is connected, so every widget can be tried right away.
import { addDays } from './classifier.js';

export function sampleEmails() {
  const h = (n) => new Date(Date.now() - n * 36e5).toISOString();
  const mk = (i, from, subject, snippet, hrs, extra = {}) => ({ id: `sample:${i}`, source: 'sample', from, subject, snippet, date: h(hrs), unread: hrs < 10, labels: [], ...extra });
  return [
    mk(1, 'Prof. Rivera <rivera@state.edu>', 'Lab report due Friday', 'Reminder: the lab report for Chem 201 is due Friday at 11:59pm on Canvas.', 1),
    mk(2, 'Canvas <notifications@instructure.com>', 'New assignment: Problem Set 7', 'Problem Set 7 has been posted for MATH 241. Due 12/30.', 3),
    mk(3, 'Jordan Lee <jordan@acme.co>', 'Action required: approve Q1 budget', 'Can you approve the Q1 budget doc before our meeting tomorrow?', 4, { important: true }),
    mk(4, 'Acme HR <hr@acme.co>', 'Timesheet reminder', 'Please submit your timesheet by end of day Monday.', 6),
    mk(5, 'Chase <no-reply@chase.com>', 'Your statement is ready', 'Your credit card statement for December is now available.', 9),
    mk(6, 'Venmo <venmo@venmo.com>', 'You paid Sam $24.00', 'Pizza night. Transaction complete.', 12),
    mk(7, 'Instagram <no-reply@mail.instagram.com>', 'sam_k mentioned you in a comment', 'sam_k mentioned you: "this is so you"', 15, { labels: ['CATEGORY_SOCIAL'] }),
    mk(8, 'Nike <nike@official.nike.com>', '40% off ends tonight', 'Shop now. Limited time deals on your favorites. Free shipping.', 20, { labels: ['CATEGORY_PROMOTIONS'] }),
    mk(9, 'Amazon <shipment-tracking@amazon.com>', 'Your order has shipped', 'Your package is on the way. Track your order.', 26, { labels: ['CATEGORY_UPDATES'] }),
    mk(10, 'Mom <mom@example.com>', 'Dinner Sunday?', 'Are you free for dinner on Sunday? Grandma is visiting.', 30),
    mk(11, 'The Morning Brew <crew@morningbrew.com>', 'Your daily digest', 'Markets, tech and more in this newsletter.', 34),
    mk(12, 'GitHub <noreply@github.com>', 'Security alert: new sign-in', 'A new sign-in to your account was detected.', 40),
  ];
}

export function sampleChats() {
  const mk = (i, kind, app, place, name, count, text = '', when = '') => ({ id: `sample:c${i}`, kind, app, place, name, count, text, when, link: '' });
  return [
    mk(1, 'dm', 'Slack', 'Acme', 'Maya Chen', 2),
    mk(2, 'dm', 'Microsoft Teams', '', 'Sam Ortiz', 0, 'Can you look at the slides before 3?', '10:42 AM'),
    mk(3, 'mention', 'Slack', 'Acme', '#launch-plan', 1),
    mk(4, 'channel', 'Slack', 'Acme', '#general', 0),
  ];
}

export function sampleEvents() {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const at = (day, h, m = 0) => { const d = addDays(today, day); d.setHours(h, m); return d.toISOString(); };
  const mk = (i, title, start, end, extra = {}) => ({ id: `sample:e${i}`, source: 'sample', calendar: 'Sample', title, start, end, allDay: false, location: '', ...extra });
  return [
    mk(1, 'Team standup', at(0, 9, 30), at(0, 9, 45), { color: '#0b8a8a' }),
    mk(2, 'Chem 201 lecture', at(0, 13), at(0, 14, 15), { color: '#8e4ec6', location: 'Science Hall 104' }),
    mk(3, 'Gym', at(0, 18), at(0, 19), { color: '#d6409f' }),
    mk(4, 'Budget review', at(1, 11), at(1, 12), { color: '#0b8a8a' }),
    mk(5, 'Study group', at(2, 16), at(2, 18), { color: '#8e4ec6' }),
    mk(6, 'Dinner with family', at(5, 18, 30), at(5, 20), { color: '#d6409f' }),
    mk(7, 'Dentist', at(8, 10), at(8, 11), { color: '#3e63dd' }),
  ];
}
