// Rule-based email categorization. Runs entirely on the device; no email content leaves it.
export const CATEGORIES = {
  action:   { label: 'Action needed', color: '#e5484d', weight: 3 },
  school:   { label: 'School',        color: '#8e4ec6', weight: 2 },
  work:     { label: 'Work',          color: '#0b8a8a', weight: 2 },
  finance:  { label: 'Finance',       color: '#2f9e44', weight: 2 },
  personal: { label: 'Personal',      color: '#d6409f', weight: 2 },
  social:   { label: 'Social',        color: '#3e63dd', weight: 1 },
  updates:  { label: 'Updates',       color: '#6e7781', weight: 1 },
  promos:   { label: 'Promotions',    color: '#f08c00', weight: 0 },
};

const KEYWORDS = {
  action: ['action required', 'action needed', 'please respond', 'please reply', 'response needed', 'asap', 'urgent',
    'due today', 'due tomorrow', 'deadline', 'overdue', 'past due', 'final notice', 'rsvp', 'sign by', 'approval needed',
    'verify your', 'expires', 'last chance to submit', 'reminder:'],
  school: ['.edu', 'canvas', 'blackboard', 'moodle', 'brightspace', 'd2l', 'gradescope', 'assignment', 'syllabus',
    'professor', 'prof.', 'lecture', 'course', 'quiz', 'exam', 'midterm', 'homework', 'registrar', 'financial aid',
    'semester', 'tuition', 'office hours', 'class'],
  work: ['meeting', 'standup', 'stand-up', 'project', 'client', 'proposal', 'quarterly', 'q1', 'q2', 'q3', 'q4',
    'jira', 'asana', 'trello', 'confluence', 'slack', 'teams', 'sprint', 'deliverable', 'invoice #', 'timesheet',
    'payroll', 'hr', 'onboarding', 'performance review', 'shift', 'schedule change'],
  finance: ['bank', 'statement', 'payment', 'paid', 'receipt', 'transaction', 'deposit', 'withdrawal', 'credit card',
    'paypal', 'venmo', 'zelle', 'cash app', 'chase', 'wells fargo', 'capital one', 'amex', 'discover', 'citi',
    'bill is ready', 'autopay', 'balance', 'tax', 'irs', '401k', 'invest'],
  social: ['facebook', 'instagram', 'linkedin', 'twitter', 'x.com', 'tiktok', 'snapchat', 'discord', 'reddit',
    'pinterest', 'youtube', 'tagged you', 'mentioned you', 'new follower', 'friend request', 'commented on'],
  promos: ['% off', 'sale', 'deal', 'discount', 'coupon', 'promo', 'limited time', 'free shipping', 'shop now',
    'new arrivals', 'exclusive offer', 'save up to', 'black friday', 'cyber monday', 'clearance', 'flash sale'],
  updates: ['newsletter', 'digest', 'weekly update', 'your order', 'has shipped', 'out for delivery', 'delivered',
    'tracking', 'security alert', 'sign-in', 'new login', 'password', 'subscription', 'renewal', 'confirm',
    'no-reply', 'noreply', 'do-not-reply', 'notifications@', 'updates@'],
};

const PROVIDER_HINTS = {          // Gmail labels / Outlook classifications
  CATEGORY_PROMOTIONS: 'promos',
  CATEGORY_SOCIAL: 'social',
  CATEGORY_UPDATES: 'updates',
  CATEGORY_FORUMS: 'updates',
};

// Whole-word matching, so "exam" does not match "example.com".
const reCache = new Map();
function wordRe(w) {
  if (!reCache.has(w)) {
    const body = w.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    reCache.set(w, new RegExp(`${/^\w/.test(w) ? '\\b' : ''}${body}${/\w$/.test(w.trim()) ? '\\b' : ''}`));
  }
  return reCache.get(w);
}
function countHits(text, words) {
  let n = 0;
  for (const w of words) if (wordRe(w).test(text)) n++;
  return n;
}

export function classify(email, rules = []) {
  const from = (email.from || '').toLowerCase();
  const subject = (email.subject || '').toLowerCase();
  const snippet = (email.snippet || '').toLowerCase();

  for (const r of rules) {
    const hay = r.field === 'from' ? from : r.field === 'subject' ? subject : `${from} ${subject} ${snippet}`;
    if (r.contains && hay.includes(r.contains.toLowerCase())) return { category: r.category, byRule: true };
  }

  const text = `${from} ${subject} ${snippet}`;
  const scores = {};
  for (const [cat, words] of Object.entries(KEYWORDS)) {
    // subject and sender matter more than body preview
    scores[cat] = countHits(`${from} ${subject}`, words) * 2 + countHits(snippet, words);
  }
  for (const label of email.labels || []) {
    const hint = PROVIDER_HINTS[label];
    if (hint) scores[hint] += 3;
  }
  if (email.important) scores.action += 1;

  // Action wins if there is any real signal, because it is time-sensitive.
  if (scores.action >= 2) return { category: 'action' };
  let best = null, bestScore = 0;
  for (const [cat, s] of Object.entries(scores)) if (s > bestScore) { best = cat; bestScore = s; }
  if (!best) best = /no-?reply|notification/.test(from) ? 'updates' : 'personal';
  return { category: best };
}

export function priority(email) {
  const base = CATEGORIES[email.category]?.weight ?? 1;
  return base + (email.unread ? 0.5 : 0) + (email.important ? 0.5 : 0);
}

// Pulls a likely due date out of an email ("due Friday", "by 12/5") for "Make task".
export function guessDue(text) {
  const t = text.toLowerCase();
  const now = new Date();
  const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  if (/\btoday\b|\btonight\b/.test(t)) return isoDate(now);
  if (/\btomorrow\b/.test(t)) return isoDate(addDays(now, 1));
  const m = t.match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
  if (m) {
    let y = m[3] ? +m[3] : now.getFullYear();
    if (y < 100) y += 2000;
    const d = new Date(y, +m[1] - 1, +m[2]);
    if (!m[3] && d < addDays(now, -1)) d.setFullYear(y + 1);
    if (!isNaN(d)) return isoDate(d);
  }
  for (let i = 0; i < 7; i++) {
    if (t.includes(days[i])) {
      const diff = (i - now.getDay() + 7) % 7 || 7;
      return isoDate(addDays(now, diff));
    }
  }
  return '';
}

export const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
export const isoDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
