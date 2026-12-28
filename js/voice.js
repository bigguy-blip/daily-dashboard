// The talking flower: listens through the browser's own speech recognition, passes what it hears to
// the assistant, and reads the reply out loud with the device's own voice.
//
// Hands-free mode keeps the microphone on and waits for "Hey" and the assistant's name. It uses on-device recognition
// where the browser has it (Chrome 139+ on a computer). Otherwise everything the microphone hears goes
// to the browser maker's speech service, so that needs a separate yes (settings.voiceOnline).
import { afterWake, cleanName, nameWarning, DEFAULT_NAME, HELP } from './assistant.js';

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const LANG = /^en\b/i.test(navigator.language) ? navigator.language : 'en-US';
const PHONE = matchMedia('(hover: none) and (pointer: coarse)').matches;
const SETTLE = 1800;       // words that stop changing for this long count as finished
const ANSWER_TIME = 9000;  // how long to wait for a command after a tap or the wake phrase

const petal = (n) => `<g transform="rotate(${n * 45})"><path d="M0-13C-13-22-10-37 0-43C10-37 13-22 0-13Z"/><path class="vein" d="M0-15C-2-24-1-32 0-38M0-20l-4-6M0-20l4-6"/></g>`;
const FLOWER = `<svg viewBox="-48 -48 96 96" aria-hidden="true" fill="none" stroke-linecap="round" stroke-linejoin="round"><g class="petals">${[0, 1, 2, 3, 4, 5, 6, 7].map(petal).join('')}</g>
  <circle class="heart" r="13"/><g class="mic"><rect x="-3" y="-8" width="6" height="10" rx="3"/><path d="M-6-1a6 6 0 0 0 12 0M0 5v3"/></g></svg>`;

export function createVoice({ app, assistant, settings, save }) {
  app.insertAdjacentHTML('afterend', `<section class="voice" aria-label="Voice assistant">
    <div class="vcard" id="vcard" hidden>
      <header><h2 class="vname"></h2><button type="button" class="icon" data-v="close" aria-label="Close the assistant">✕</button></header>
      <p class="vyou" hidden></p>
      <p class="vsay" aria-live="polite"></p>
      <form class="quick"><input id="voice-text" autocomplete="off" placeholder="Or type it here" aria-label="Type to the assistant"><button class="btn primary">Send</button></form>
      <div class="vset">
        <label class="check"><input type="checkbox" id="voice-hands"> <span>Listen for “Hey <span class="vname"></span>”</span></label>
        <p class="vnote muted"></p>
        <button type="button" class="btn small" data-v="online" hidden>Turn it on anyway</button>
        <details><summary>Name and voice</summary>
          <label class="vfield" for="voice-name">What you call it</label>
          <input id="voice-name" maxlength="24" autocomplete="off" aria-describedby="voice-name-note">
          <p class="vnote" id="voice-name-note" aria-live="polite"></p>
          <label class="vfield" for="voice-id">How it sounds</label>
          <div class="row"><select id="voice-id"></select><button type="button" class="btn" data-v="hear">Hear it</button></div>
          <p class="vnote muted" id="voice-id-note"></p>
          <label class="check"><input type="checkbox" id="voice-talk"> Answer out loud</label>
        </details>
      </div>
    </div>
    <button type="button" class="vbud" aria-expanded="false" aria-controls="vcard">${FLOWER}<span class="vlbl"></span></button>
  </section>`);
  const box = app.parentElement.querySelector('.voice');
  const q = (s) => box.querySelector(s);
  const card = q('.vcard'), bud = q('.vbud'), you = q('.vyou'), say = q('.vsay'), note = q('.vnote'), online = q('[data-v="online"]'), hands = q('#voice-hands'), nameBox = q('#voice-name'), voices = q('#voice-id');

  let rec = null;        // the running recognition session
  let turn = false;      // the next words are a command
  let speaking = null;   // the reply being read out
  let blocked = '';      // why the microphone can't be used
  let local = null;      // on-device recognition: available | downloadable | downloading | unavailable
  let phrases = true;
  let retry = 0, fails = 0, turnTimer = 0, settle = 0, foldTimer = 0;

  // ---------- look ----------
  const name = () => settings().voiceName || DEFAULT_NAME;
  const waiting = () => settings().voiceHandsFree && !blocked && !document.hidden;
  function paint() {
    const mode = speaking ? 'speaking' : turn ? 'listening' : rec && waiting() ? 'waiting' : 'off';
    box.dataset.mode = mode;
    const label = { speaking: 'Tap to stop', listening: 'Listening…', waiting: `Say “Hey ${name()}”`, off: 'Talk' }[mode];
    q('.vlbl').textContent = label;
    bud.setAttribute('aria-label', mode === 'waiting' ? `Talk to ${name()}. The microphone is on, waiting for Hey ${name()}` : mode === 'off' ? `Talk to ${name()}` : label);
    hands.checked = settings().voiceHandsFree;
    box.querySelectorAll('.vname').forEach((el) => { el.textContent = name(); });
    if (document.activeElement !== nameBox) { nameBox.value = name(); warn(name()); }
    q('#voice-talk').checked = settings().voiceTalk;
  }
  function warn(n) {
    const w = nameWarning(n);
    q('#voice-name-note').textContent = w || `Say “Hey ${n}” to start.`;
    q('#voice-name-note').className = `vnote ${w ? 'warn' : 'muted'}`;
  }
  function open(on) {
    clearTimeout(foldTimer);
    card.hidden = !on;
    bud.setAttribute('aria-expanded', on);
  }
  function show(heard, reply) {
    open(true);
    if (heard !== null) { you.hidden = !heard; you.textContent = heard ? `“${heard}”` : ''; }
    if (reply !== null) say.textContent = reply;
  }
  // Clears the card away once the answer has been given, unless it's being used.
  function fold(wait) {
    clearTimeout(foldTimer);
    foldTimer = setTimeout(() => { if (!turn && !speaking && !card.matches(':hover, :focus-within')) open(false); }, wait);
  }
  function explain(text, offerOnline = false) { note.textContent = text; online.hidden = !offerOnline; }
  function describe() {
    if (!SR) return explain('This browser can’t listen, so type instead. Chrome can.');
    if (PHONE) return explain('Phones stop listening on their own, so tap the flower to talk here. Hands-free works in Chrome on a computer.');
    if (!settings().voiceHandsFree) return explain('Off until you turn it on. The microphone then stays on while the dashboard is on screen.');
    explain(`The microphone is on while the dashboard is on screen. ${useLocal() ? 'Your voice stays on this computer.' : 'What it hears goes to your browser company’s speech service.'}`);
  }

  // ---------- listening ----------
  const useLocal = () => local === 'available';
  async function checkLocal() {
    // A page shown inside another one usually may not use on-device recognition.
    if (!SR?.available || document.featurePolicy?.allowsFeature?.('on-device-speech-recognition') === false) return (local = 'unavailable');
    try { local = await SR.available({ langs: [LANG], processLocally: true }); } catch { local = 'unavailable'; }
    return local;
  }

  function stopRec() {
    clearTimeout(retry); clearTimeout(settle);
    const r = rec;
    rec = null; // its late events are ignored
    try { r?.abort(); } catch { /* already stopped */ }
  }

  function listen() {
    clearTimeout(retry);
    if (!SR || rec || speaking || !(turn || waiting())) return paint();
    // Hands-free never falls back to the online service by itself.
    if (!turn && !useLocal() && !settings().voiceOnline) return paint();
    const r = new SR();
    r.lang = LANG;
    r.interimResults = true;
    r.continuous = !PHONE;
    if (useLocal()) {
      r.processLocally = true;
      if (phrases && window.SpeechRecognitionPhrase && 'phrases' in r) {
        try { r.phrases = [new SpeechRecognitionPhrase(`hey ${name()}`, 5), new SpeechRecognitionPhrase(name(), 3)]; } catch { phrases = false; }
      }
    }
    let used = 0; // results already acted on
    let failed = false;
    r.onresult = (ev) => {
      if (rec !== r) return;
      fails = 0;
      clearTimeout(settle);
      for (let i = Math.max(used, ev.resultIndex); i < ev.results.length; i++) {
        const text = ev.results[i][0].transcript.trim();
        const rest = afterWake(text, name());
        const command = turn ? rest ?? text : rest;
        if (command === null) { if (ev.results[i].isFinal) used = i + 1; continue; }
        if (!turn) startTurn(); else holdTurn();
        show(command, command ? '' : 'I’m listening.');
        const finish = () => {
          if (rec !== r) return;
          used = i + 1;
          if (command) hear(command);
        };
        if (ev.results[i].isFinal) finish(); else settle = setTimeout(finish, SETTLE);
        if (rec !== r) return;
      }
    };
    r.onerror = (ev) => {
      if (rec !== r) return;
      if (ev.error === 'phrases-not-supported') { phrases = false; return; }
      if (ev.error === 'no-speech' || ev.error === 'aborted') return;
      failed = true;
      if (ev.error === 'network') { fails++; if (turn) endTurn('I can’t reach the speech service. Check your internet, or type instead.'); return; }
      blocked = {
        'audio-capture': 'I can’t find a microphone. Check that one is connected, or type instead.',
        'language-not-supported': 'Speech recognition isn’t available in your language here, so type instead.',
      }[ev.error] || (PHONE ? 'The microphone is blocked here, so type instead.' : 'The microphone is blocked for this page. Allow it from the icon by the address bar, then tap the flower again. You can type instead.');
      const asked = turn;
      turn = false;
      if (asked) show('', blocked);
      explain(blocked);
    };
    r.onend = () => {
      if (rec !== r) return;
      rec = null;
      clearTimeout(settle);
      // Browsers end long sessions on their own. Start again, waiting longer after each failure.
      if (turn || waiting()) retry = setTimeout(listen, failed ? Math.min(30000, 1000 * 2 ** fails) : 250);
      paint();
    };
    rec = r;
    try { r.start(); } catch { rec = null; retry = setTimeout(listen, 1000); }
    paint();
  }

  function holdTurn() {
    clearTimeout(turnTimer);
    turnTimer = setTimeout(() => endTurn(assistant.waiting ? 'I didn’t hear anything, so I left it.' : 'I didn’t hear anything. Tap the flower to try again.'), ANSWER_TIME);
  }
  function startTurn() { turn = true; typed = false; holdTurn(); paint(); }
  function endTurn(message) {
    clearTimeout(turnTimer);
    turn = false;
    assistant.reset();
    if (message) show('', message);
    stopRec();
    listen();
  }

  function hear(text) {
    clearTimeout(turnTimer);
    turn = false;
    stopRec(); // so it doesn't hear its own reply
    const r = assistant.handle(text);
    if (r.off && settings().voiceHandsFree) { save({ voiceHandsFree: false }); describe(); }
    show(text, r.say);
    speak(r.say, () => { if (r.ask && SR && !blocked && !typed) startTurn(); listen();
      if (turn) return;
      if (r.opened && matchMedia('(max-width: 1000px)').matches) open(false); // it would cover what was just opened
      else if (waiting()) fold(8000);
    });
  }

  // ---------- talking ----------
  const synth = window.speechSynthesis;
  const tag = (v) => v.lang.replace('_', '-');
  const english = () => (synth?.getVoices() || []).filter((v) => /^en\b/i.test(tag(v)));
  function voiceFor() {
    const all = english();
    return all.find((v) => v.voiceURI === settings().voiceId)
      || all.find((v) => v.localService && tag(v) === LANG) || all.find((v) => v.localService) || null; // null: the browser's default
  }
  // Voices differ by device and often load late, so the list is rebuilt when they change.
  function listVoices() {
    const all = english().sort((a, b) => (tag(b) === LANG) - (tag(a) === LANG) || a.name.localeCompare(b.name));
    const regions = new Intl.DisplayNames(['en'], { type: 'region' });
    const label = (v) => {
      const place = tag(v).split('-')[1];
      const short = v.name.replace(/^Microsoft\s+/, '').replace(/\s+-\s+.*$/, '').replace(/\s+Online \(Natural\)/, ' (natural)');
      let where = '';
      try { where = place ? regions.of(place.toUpperCase()) : ''; } catch { /* not a country code */ }
      return `${short}${where && !v.name.startsWith('Google') ? `, ${where}` : ''}${v.localService ? '' : ' (online)'}`;
    };
    voices.replaceChildren(new Option('Automatic', ''), ...all.map((v) => new Option(label(v), v.voiceURI)));
    voices.value = all.some((v) => v.voiceURI === settings().voiceId) ? settings().voiceId : '';
    noteVoice();
  }
  function noteVoice() {
    const all = english();
    q('#voice-id-note').textContent = !all.length ? 'This browser hasn’t offered any English voices.'
      : voiceFor()?.localService === false ? 'Online voices send the words they read to the company that makes them.' : 'These are the voices on this device. Other devices have different ones.';
  }

  function speak(text, then, always = false) {
    if (!(settings().voiceTalk || always) || !synth) { paint(); return then(); }
    const u = new SpeechSynthesisUtterance(text);
    u.lang = LANG;
    u.voice = voiceFor();
    let over = false;
    const done = () => {
      if (over) return;
      over = true;
      clearTimeout(limit);
      if (speaking?.u === u) speaking = null;
      setTimeout(then, 250); // let the speakers go quiet first
      paint();
    };
    const limit = setTimeout(() => { synth.cancel(); done(); }, 4000 + text.length * 110); // some browsers never report the end
    u.onend = done;
    u.onerror = done;
    synth.cancel();
    speaking = { u, done };
    synth.speak(u);
    paint();
  }
  function hush() { const s = speaking; synth?.cancel(); s?.done(); }

  // ---------- controls ----------
  let typed = false; // the last message was typed, so don't open the microphone for the answer
  bud.addEventListener('click', () => {
    if (speaking) return hush();
    if (turn) { open(false); return endTurn(''); }
    typed = false;
    blocked = '';
    describe();
    if (!SR) { show('', HELP); q('#voice-text').focus(); return; }
    show('', 'I’m listening. Try “what’s due today” or “add a task, essay draft due Friday”.');
    startTurn();
    if (!rec) listen();
  });
  q('form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const input = q('#voice-text');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    typed = true;
    if (speaking) hush();
    hear(text);
  });
  q('[data-v="close"]').addEventListener('click', () => { open(false); if (speaking) hush(); if (turn) endTurn(''); bud.focus(); });
  card.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); q('[data-v="close"]').click(); } });
  q('#voice-talk').addEventListener('change', (ev) => { save({ voiceTalk: ev.target.checked }); if (!ev.target.checked && speaking) hush(); });

  nameBox.addEventListener('input', () => warn(cleanName(nameBox.value)));
  nameBox.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') nameBox.blur(); });
  nameBox.addEventListener('blur', () => {
    const n = cleanName(nameBox.value);
    nameBox.value = n;
    warn(n);
    if (n === settings().voiceName) return;
    save({ voiceName: n });
    if (rec && !turn) { stopRec(); listen(); } // listen for the new name
  });
  voices.addEventListener('change', () => { save({ voiceId: voices.value }); noteVoice(); sample(); });
  q('[data-v="hear"]').addEventListener('click', () => sample());
  function sample() {
    if (speaking) hush();
    clearTimeout(turnTimer);
    turn = false;
    stopRec();
    speak(`Hi, I’m ${name()}. This is how I sound.`, listen, true);
  }
  synth?.addEventListener?.('voiceschanged', listVoices);

  function handsFree(on) {
    typed = false;
    blocked = '';
    save({ voiceHandsFree: on });
    if (!on) { if (!turn) stopRec(); } else listen();
    describe();
    paint();
  }
  hands.addEventListener('change', async () => {
    if (!hands.checked) return handsFree(false);
    if (local === null) await checkLocal();
    if (local === 'downloadable' || local === 'downloading') {
      hands.disabled = true;
      explain('Downloading speech recognition so your voice can stay on this computer. This happens once.');
      try { local = await SR.install({ langs: [LANG], processLocally: true }) ? 'available' : 'unavailable'; } catch { local = 'unavailable'; }
      hands.disabled = false;
    }
    if (useLocal() || settings().voiceOnline) return handsFree(true);
    hands.checked = false;
    explain('Your voice can’t be recognized on this device here. If you turn this on, everything the microphone hears while the dashboard is on screen goes to your browser company’s speech service (Google, for Chrome).', true);
  });
  online.addEventListener('click', () => { save({ voiceOnline: true }); handsFree(true); });

  // The microphone is off whenever the dashboard isn't on screen.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (turn) { clearTimeout(turnTimer); turn = false; assistant.reset(); } stopRec(); paint(); } else listen();
  });

  if (!SR || PHONE) hands.closest('label').hidden = true;
  listVoices();
  describe();
  paint();
  checkLocal().then(() => { describe(); if (SR && !PHONE) listen(); });

  return {
    refresh: paint,
    // Reads a reminder out loud, only for people using hands-free.
    announce(text) {
      if (!waiting() || turn || speaking) return;
      stopRec();
      show('', text);
      speak(text, () => { listen(); fold(8000); });
    },
  };
}
