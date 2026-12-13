'use strict';
/* MTG Scanner — scan, price and track Magic cards. Data: Scryfall API. OCR: Tesseract.js. */

// ---------------------------------------------------------------- utilities
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => '$' + (Number(n) || 0).toFixed(2);
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '');

function levRatio(a, b) {
  a = norm(a); b = norm(b);
  if (!a.length || !b.length) return 0;
  const m = a.length, n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return 1 - prev[n] / Math.max(m, n);
}

let toastTimer;
let stickyToast = null; // a pending "new version is ready" toast: normal toasts must not lose it for good
function toast(msg, actionLabel, action, opts = {}) {
  const t = $('#toast');
  const sticky = !!opts.sticky;
  t.innerHTML = esc(msg) + (actionLabel ? ` <button>${esc(actionLabel)}</button>` : '') + (sticky ? ` <button aria-label="Dismiss">×</button>` : '');
  const hide = () => { if (sticky) stickyToast = null; t.classList.remove('show'); };
  if (actionLabel) t.querySelector('button').onclick = () => { hide(); action(); };
  if (sticky) t.querySelector('button[aria-label="Dismiss"]').onclick = hide;
  t.classList.toggle('sticky', sticky);
  t.classList.add('show');
  clearTimeout(toastTimer);
  if (sticky) { stickyToast = { msg, actionLabel, action }; return; } // stays until tapped or dismissed
  toastTimer = setTimeout(() => {
    t.classList.remove('show');
    const s = stickyToast;
    if (s) toast(s.msg, s.actionLabel, s.action, { sticky: true }); // bring the sticky notice back
  }, actionLabel ? 4500 : 2200);
}

let audioCtx;
function beep(freq = 880) {
  if (!state.settings.sound) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = freq; o.type = 'sine';
    g.gain.setValueAtTime(0.15, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.15);
    o.connect(g).connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime + 0.16);
  } catch {}
  try { navigator.vibrate && navigator.vibrate(40); } catch {}
}

// ---------------------------------------------------------------- storage
const STORE_KEY = 'mtgscan.v1';
// Bump SCHEMA when the saved data's shape changes, and add a step to MIGRATIONS that upgrades
// version n-1 data to n. Data is backed up before any upgrade and is never overwritten if it
// can't be read, so app updates can't wipe a collection.
const SCHEMA = 2;
const MIGRATIONS = {
  // 2 (release 19): every collection copy gets a condition and language — what you own today is Near Mint
  // and English. Scans that went to the collection remember the same, so Undo / Review find that copy.
  2: (d) => {
    (d.collection || []).forEach((e) => { if (e && typeof e === 'object') { e.cond = e.cond || 'NM'; e.lang = e.lang || 'en'; } });
    (d.recent || []).forEach((e) => {
      if (e && typeof e === 'object' && (e.dest === 'collection' || e.alsoColl)) { e.cond = e.cond || 'NM'; e.lang = e.lang || 'en'; }
    });
    return d;
  },
};
/** Bring saved data (local, or a restored backup) up to SCHEMA, step by step. */
function migrate(data) {
  const from = Number(data.schema) || 1;
  for (let v = from + 1; v <= SCHEMA; v++) data = (MIGRATIONS[v] || ((d) => d))(data);
  data.schema = SCHEMA;
  return data;
}
const BACKUP_PREFIX = 'mtgscan.safety.';
let saveBlocked = null; // reason string when saving is paused to protect data we couldn't read
const defaultState = () => ({
  schema: SCHEMA,
  cards: {},          // scryfall id -> slim card data (cache)
  // {cardId, foil, qty, added, cond, lang, trade?} — one entry per copy kind: printing + finish + condition
  // (NM/LP/MP/HP/DMG) + language (en, ja, …); trade: copies of this entry for trade (0..qty, key absent when 0)
  collection: [],
  // {id, name, format, created, cards:[{cardId, foil, qty, board, added?}]} — added (release 25): when the card
  // went into the deck; absent on cards added before then (they sort last by time). Additive, so no SCHEMA bump
  decks: [],
  // {cardId, foil, t, dest, alsoColl?, destLost?, collLost?, cond?, lang?, check?} — optional flags, absent = false;
  // cond/lang: the collection copy the scan added (when it went to the collection); check (release 26): Exact
  // printing couldn't confirm the printing (a number-only match, or the name's default printing), so it's
  // listed under Check printings until changed or kept. Additive, so no SCHEMA bump
  recent: [],
  // cond/lang: what new collection copies are (Settings)
  // backupAt/backupSig/backupSnooze (release 21): when the last backup was saved, a fingerprint of
  // the data it holds, and don't remind before this time — additive keys, so no SCHEMA bump
  // camId/camLabel (release 23): the camera picked for scanning ('' = the default back camera); additive
  // jig/jigCamId/jigCamLabel/guide (release 24): scanning in the 3D-printed jig, the lens picked while in it, and
  // the guide's height in % of the camera view; additive
  settings: { dest: 'none', sound: true, exact: true, searchOwned: false, tradeOnly: false, oldCards: false, alsoCollection: false, cond: 'NM', lang: 'en', backupAt: 0, backupSig: '', backupSnooze: 0, camId: '', camLabel: '', jig: false, jigCamId: '', jigCamLabel: '', guide: 92 },
});
let state = defaultState();
function keepSafetyCopy(tag, raw) {
  try { localStorage.setItem(BACKUP_PREFIX + tag, raw); } catch (e) { console.warn('safety copy failed', e); }
}
function load() {
  let raw;
  try { raw = localStorage.getItem(STORE_KEY); } catch (e) { saveBlocked = 'storage unavailable'; return; }
  if (!raw) return; // first run
  let data;
  try {
    data = JSON.parse(raw);
    const from = Number(data.schema) || 1;
    if (from > SCHEMA) {
      // written by a newer version of the app (e.g. this copy is an older cached release): read-only
      saveBlocked = 'newer data';
    } else if (from < SCHEMA) {
      keepSafetyCopy('before-schema-' + (from + 1), raw);
      data = migrate(data);
    }
    validateBackup(data);
  } catch (e) {
    console.warn('load failed', e);
    keepSafetyCopy('unreadable-' + new Date().toISOString().slice(0, 10), raw);
    saveBlocked = 'unreadable';
    return;
  }
  state = Object.assign(defaultState(), data);
  state.settings = Object.assign(defaultState().settings, state.settings);
}
function warnIfBlocked() {
  if (saveBlocked === 'newer data') toast('This copy of the app is older than your data, so changes won\u2019t be saved until it updates.', 'Reload', () => location.reload());
  else if (saveBlocked) toast('Your saved data couldn\u2019t be read, so nothing will be overwritten. A copy is under Settings \u2192 Safety copies.', 'Settings', () => openSettings());
}
/** State minus cached cards nothing points at (search results, printing lists) — those are re-fetched when needed. */
function persistable() {
  const used = new Set([...state.collection, ...state.recent, ...state.decks.flatMap((d) => d.cards)].map((e) => e.cardId));
  const cards = {};
  used.forEach((id) => { if (state.cards[id]) cards[id] = state.cards[id]; });
  return { ...state, cards };
}
let saveTimer;
function save() {
  if (saveBlocked) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(persistable())); }
    catch (e) { toast('Could not save — storage full?'); }
  }, 150);
}
try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch {}

// ---------------------------------------------------------------- scryfall
const SF = 'https://api.scryfall.com';
let lastReq = 0;
async function sf(path, opts = {}) {
  const wait = lastReq + 110 - Date.now();   // Scryfall asks for <=10 req/s
  lastReq = Date.now() + Math.max(0, wait);
  if (wait > 0) await sleep(wait);
  const res = await fetch(path.startsWith('http') ? path : SF + path, {
    ...opts, headers: { Accept: 'application/json', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.details || res.statusText), { status: res.status, data });
  return data;
}

const LEGAL_FORMATS = ['commander', 'standard', 'pioneer', 'modern', 'legacy', 'vintage', 'pauper'];
const NUMBER_WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
/** "A deck can have up to nine cards named Nazgûl." -> 9 (null when the card has no own limit). */
function copyLimitOf(oracle) {
  const m = /deck can have up to (\w+) cards named/i.exec(oracle);
  return m ? NUMBER_WORDS[m[1].toLowerCase()] || Number(m[1]) || null : null;
}
/** How a commander may be paired with a second one: {kind, name?} or null. Kinds must match (see validPair in insights.js). */
function pairingOf(keywords, oracle, frontType) {
  const pw = /Partner with ([^\n(]+?)\s*(?:\(|\n|$)/.exec(oracle);
  if (pw) return { kind: 'partner-with', name: pw[1].trim() };
  if (keywords.includes('Partner')) return { kind: 'partner' };
  if (keywords.includes('Friends forever') || /Friends forever/i.test(oracle)) return { kind: 'friends' };
  if (/Choose a Background/i.test(oracle)) return { kind: 'choose-background' };
  if (/\bBackground\b/.test(frontType)) return { kind: 'background' };
  if (/Doctor.s companion/i.test(oracle)) return { kind: 'doctors-companion' };
  if (/\bTime Lord Doctor\b/.test(frontType)) return { kind: 'doctor' };
  return null;
}

/** True when some sentence has YOU discarding ("Draw two cards, then discard a card."), not another player
    ("…unless they discard a card", "Target player discards…"), since only your discards fill your graveyard. */
function youDiscard(text) {
  return String(text || '').split(/[.;\n]/).some((s) => /\bdiscard (a|an|one|two|three|x|\d+|your|that|this|it)\b/i.test(s)
    && !/\b(they|opponents?|players?)\b[^.]*\bdiscard\b/i.test(s));
}

/** Deck themes worth spotting in rules text: which cards make the thing, which reward it.
    One table so the patterns are easy to tune; `thing` is how a hint names the theme. */
const SYNERGY_RULES = {
  tokens: {
    name: 'Tokens', thing: 'tokens',
    desc: 'Token makers and cards that reward them.',
    make: [/\bcreate[s]? [^\n]* token/i],
    pay: [/\bwhenever [^\n]* token/i, /tokens you control/i, /creatures you control get \+\d+\/\+\d+/i],
    makeKw: [], payKw: [],
  },
  sacrifice: {
    name: 'Sacrifice', thing: 'sacrifices',
    desc: 'Sacrificing your own permanents, and cards that trigger when things die.',
    costsOnly: true, // "Sacrifice a creature:" is a cost you choose to pay; a "Whenever…" trigger is not
    make: [/\bsacrifice (a|another|an|one|two|three|x|\d+) (creature|artifact|permanent|noncreature)/i],
    pay: [/\bwhenever [^\n]* creature( you control)? dies/i, /\bwhenever you sacrifice/i],
    makeKw: [], payKw: [],
  },
  counters: {
    name: '+1/+1 counters', thing: '+1/+1 counters',
    desc: 'Putting +1/+1 counters on things, and cards that care about them.',
    make: [/\bput (a|one|two|three|x|that many|\d+) [^\n]*\+1\/\+1 counter/i],
    pay: [/\bwith (one or more|a|an|one|two|three|\d+) [^\n]*\+1\/\+1 counter/i, /\bfor each [^\n]*\+1\/\+1 counter/i, /\bwhenever [^\n]*\+1\/\+1 counters? (is|are) put/i],
    makeKw: ['Proliferate'], payKw: [],
  },
  graveyard: {
    name: 'Graveyard', thing: 'cards in your graveyard',
    desc: 'Filling your graveyard, and playing cards out of it.',
    // "discard a card" is you filling your own graveyard; "target player discards" (hand attack) is not
    make: [/\bmill\b/i, /\bsurveil\b/i, youDiscard],
    pay: [/from your graveyard/i],
    makeKw: ['Mill', 'Surveil'], payKw: ['Flashback', 'Unearth', 'Escape', 'Delve', 'Disturb', 'Embalm', 'Eternalize'],
  },
  spells: {
    name: 'Spells', thing: 'instant and sorcery spells',
    desc: 'Casting instants and sorceries, and cards that reward it.',
    make: [], // the instants and sorceries themselves enable this, counted by card type in synergies()
    pay: [/\bwhenever you cast (a|an) (instant|sorcery|noncreature)/i],
    makeKw: [], payKw: ['Prowess', 'Magecraft'],
  },
  lifegain: {
    name: 'Lifegain', thing: 'life gain',
    desc: 'Gaining life, and cards that reward it.',
    stripPay: true, // "Whenever you gain life" is a payoff, not this card gaining life
    make: [/\bgains? \d+ life/i, /\bgains? life\b/i],
    pay: [/\bwhenever you gain life/i, /\bif you gained life/i],
    makeKw: ['Lifelink'], payKw: [],
  },
  artifacts: {
    name: 'Artifacts', thing: 'artifacts',
    desc: 'Artifact decks, and cards that reward artifacts.',
    make: [], // the artifacts themselves enable this, counted by card type in synergies()
    pay: [/\bartifacts? you control/i, /\bwhenever (a|an|another|\d+) artifact/i],
    makeKw: [], payKw: ['Affinity', 'Improvise', 'Metalcraft'],
  },
  landfall: {
    name: 'Landfall', thing: 'lands entering',
    desc: 'Playing extra lands, and cards that trigger when lands enter.',
    make: [/\bsearch your library for [^\n]* land/i, /\bput [^\n]*land[^\n]* onto the battlefield/i, /\bplay an additional land/i],
    pay: [/\bwhenever a land( you control)? enters/i],
    makeKw: [], payKw: ['Landfall'],
  },
};
/** Lines that are not trigger clauses: costs and effects you choose ("Sacrifice a creature:"), not "Whenever…". */
function chosenLines(oracle) {
  return String(oracle || '').split('\n').filter((l) => !/^\s*(when|whenever|if|at)\b/i.test(l)).join('\n');
}
/** The oracle text without this theme's payoff wording, so a payoff is not also its own enabler. */
function withoutPay(oracle, rule) {
  return rule.pay.reduce((t, re) => t.replace(new RegExp(re.source, 'gi'), ''), String(oracle || ''));
}
/** Tags for the Synergies panel: "<theme>:make" / "<theme>:pay" strings, sorted (a card can have several, or none). */
function synergyTags(oracle, frontType, keywords) {
  const tags = [];
  const kw = keywords || [];
  const text = String(oracle || '');
  for (const [theme, rule] of Object.entries(SYNERGY_RULES)) {
    let source = text;
    if (rule.costsOnly) source = chosenLines(source);
    if (rule.stripPay) source = withoutPay(source, rule);
    if (rule.make.some((m) => (typeof m === 'function' ? m(source) : m.test(source))) || rule.makeKw.some((k) => kw.includes(k))) tags.push(theme + ':make');
    if (rule.pay.some((re) => re.test(text)) || rule.payKw.some((k) => kw.includes(k))) tags.push(theme + ':pay');
  }
  return tags.sort();
}
function slim(c) {
  const face = c.card_faces && c.card_faces[0];
  const img = c.image_uris || (face && face.image_uris) || {};
  const oracle = c.oracle_text ?? (c.card_faces || []).map((f) => f.oracle_text || '').join('\n');
  const frontType = (c.type_line || (face && face.type_line) || '').split(' // ')[0];
  const keywords = c.keywords || [];
  const legal = {};
  if (c.legalities) LEGAL_FORMATS.forEach((f) => { if (c.legalities[f]) legal[f] = c.legalities[f]; });
  return {
    keywords, produced: c.produced_mana || [], legal: c.legalities ? legal : undefined,
    canCommand: /\bLegendary\b/.test(frontType) && (/\bCreature\b/.test(frontType) || /can be your commander/i.test(oracle)),
    partner: keywords.includes('Partner') || /Partner with|Choose a Background/i.test(oracle) || /\bBackground\b/.test(frontType),
    anyNumber: /deck can have any number of cards named/i.test(oracle),
    copyLimit: copyLimitOf(oracle), pairing: pairingOf(keywords, oracle, frontType),
    tags: synergyTags(oracle, frontType, keywords),
    id: c.id, name: c.name, set: c.set, set_name: c.set_name, cn: c.collector_number,
    rarity: c.rarity, type: c.type_line || (face && face.type_line) || '',
    mana: c.mana_cost ?? (face && face.mana_cost) ?? '', cmc: c.cmc,
    colors: c.color_identity || [], oracle_id: c.oracle_id,
    img: img.normal || img.large || '', thumb: img.small || img.normal || '',
    prices: { usd: c.prices?.usd, usd_foil: c.prices?.usd_foil, usd_etched: c.prices?.usd_etched },
    finishes: c.finishes || ['nonfoil'], prints_uri: c.prints_search_uri, uri: c.scryfall_uri,
    updated: Date.now(),
  };
}
function cache(c) {
  const s = slim(c);
  const old = state.cards[s.id];
  if (old) {
    const P = (x, k) => x?.prices?.[k] ?? null; // a missing key and Scryfall's null are the same "no price"
    const moved = ['usd', 'usd_foil', 'usd_etched'].some((k) => P(old, k) !== P(s, k));
    // remember the last prices when they moved; keep the earlier change when they didn't
    s.prev = moved ? { prices: old.prices, at: old.updated } : old.prev;
  }
  state.cards[s.id] = s; save(); return s;
}
function unitPrice(card, foil) {
  if (!card) return 0;
  const p = card.prices || {};
  const v = foil ? (p.usd_foil || p.usd_etched || p.usd) : (p.usd || p.usd_foil || p.usd_etched);
  return Number(v) || 0;
}
/** Unit price change since the last refresh, in dollars (0 when unknown or not a change). */
function priceChange(card, foil) {
  if (!card?.prev) return 0;
  const now = unitPrice(card, foil), was = unitPrice({ prices: card.prev.prices }, foil);
  if (!now || !was) return 0; // a missing price is not a change
  return Math.round((now - was) * 100) / 100;
}
const frontName = (name) => String(name).split(' // ')[0];

/** How many of these cards' entries have a different unit price than before the refresh (ids are counted once). */
async function refreshPrices(ids) {
  ids = [...new Set(ids)];
  const finishes = new Map(); // cardId -> foil flags it's held in (one pass, not one scan per card)
  [...state.collection, ...state.decks.flatMap((d) => d.cards)].forEach((e) => {
    if (!finishes.has(e.cardId)) finishes.set(e.cardId, new Set());
    finishes.get(e.cardId).add(!!e.foil);
  });
  const before = new Map(); // cardId -> [price per foil flag, before the refresh]
  ids.forEach((id) => { const f = finishes.get(id); if (f) before.set(id, [...f].map((foil) => unitPrice(state.cards[id], foil))); });
  for (let i = 0; i < ids.length; i += 75) {
    const chunk = ids.slice(i, i + 75);
    const res = await sf('/cards/collection', { method: 'POST', body: JSON.stringify({ identifiers: chunk.map((id) => ({ id })) }) });
    res.data.forEach(cache);
  }
  let changed = 0;
  before.forEach((pricesBefore, id) => {
    const pricesAfter = [...finishes.get(id)].map((foil) => unitPrice(state.cards[id], foil));
    if (pricesBefore.some((p, i) => (p || pricesAfter[i]) && p !== pricesAfter[i])) changed++;
  });
  return changed;
}

// name lookups from OCR text, cached per session
const lookupCache = new Map();
const prefixCache = new Map(); // first word -> card names starting with it (Scryfall autocomplete)
async function identifyByName(text) {
  const key = norm(text);
  if (key.length < 3) return null;
  if (lookupCache.has(key)) return lookupCache.get(key);
  let card, netError = false;
  const tryFuzzy = async (q) => {
    try { return await sf('/cards/named?fuzzy=' + encodeURIComponent(q)); }
    catch (e) { if (e.status !== 404) netError = true; return null; }
  };
  card = await tryFuzzy(text);
  if (!card) {
    try {
      const ac = await sf('/cards/autocomplete?q=' + encodeURIComponent(text));
      if (ac.data && ac.data.length) card = await sf('/cards/named?exact=' + encodeURIComponent(ac.data[0]));
    } catch (e) { if (e.status !== 404) netError = true; }
  }
  if (!card) {
    const words = text.split(' ');
    if (words.length > 2) card = (await tryFuzzy(words.slice(1).join(' '))) || (await tryFuzzy(words.slice(0, -1).join(' ')));
  }
  // Fuzzy search isn't spelling distance: glare turned "Spectral Sliver" into "spectral Shiver", and fuzzy said
  // Spectral Shift. When the match is imperfect, list the names that start with the read's first long word and
  // take the closest spelling if it's clearly closer. The name list is cached per word, so the glare reads of
  // one card (which differ every frame but share "spectral") cost one extra request, not one per frame.
  let unsure = false; // the re-check failed on the network: return the fuzzy match, but don't cache it
  const fit = (name) => Math.max(levRatio(text, frontName(name)), levRatio(text, name));
  const first = text.split(' ').find((w) => w.replace(/[^A-Za-z]/g, '').length >= 4);
  if (card && first && fit(card.name) < 0.9) {
    try {
      const word = norm(first);
      if (!prefixCache.has(word)) prefixCache.set(word, (await sf('/cards/autocomplete?q=' + encodeURIComponent(first))).data || []);
      let best = null, bestFit = fit(card.name) + 0.05;
      for (const n of prefixCache.get(word)) if (fit(n) > bestFit) { best = n; bestFit = fit(n); }
      if (best) card = await sf('/cards/named?exact=' + encodeURIComponent(best));
    } catch (e) { if (e.status !== 404) unsure = true; }
  }
  const minRatio = key.length < 6 ? 0.8 : 0.6; // short reads must match closely
  if (card && levRatio(text, frontName(card.name)) < minRatio && levRatio(text, card.name) < minRatio) card = null;
  if (unsure) return card;
  if (card || !netError) lookupCache.set(key, card);
  else throw new Error('Can’t reach Scryfall — check your connection');
  return card;
}

// ---------------------------------------------------------------- OCR
let ocrWorkerPromise = null;
function getWorker() {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      for (let i = 0; i < 50 && !window.Tesseract; i++) await sleep(200);
      if (!window.Tesseract) throw new Error('OCR engine failed to load (are you online?)');
      const w = await Tesseract.createWorker('eng');
      return w;
    })();
    ocrWorkerPromise.catch(() => { ocrWorkerPromise = null; });
  }
  return ocrWorkerPromise;
}

/** One gray value per pixel. 'lum' is normal brightness; 'min' is the darkest of R, G and B, which keeps
    near-white text bright but makes a colored frame dark (old 1993–2003 frames print the name straight onto
    a mottled colored border, where brightness alone barely separates them). */
function grayOf(r, g, b, channel = 'lum') {
  return channel === 'min' ? Math.min(r, g, b) : (r * 0.299 + g * 0.587 + b * 0.114) | 0;
}
/** Box blur of a W×H gray array in place (every 4th value of an RGBA array), radius `rad`. Smooths photo
    grain and frame texture so it doesn't break letters apart before OCR. */
function boxBlur(d, W, H, rad, step = 4) {
  if (!(rad > 0)) return;
  const tmp = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    let acc = 0, cnt = 0;
    for (let x = -rad; x < W + rad; x++) {
      if (x + rad < W) { acc += d[(y * W + x + rad) * step]; cnt++; }
      if (x - rad - 1 >= 0) { acc -= d[(y * W + x - rad - 1) * step]; cnt--; }
      if (x >= 0 && x < W) tmp[y * W + x] = acc / cnt;
    }
  }
  for (let x = 0; x < W; x++) {
    let acc = 0, cnt = 0;
    for (let y = -rad; y < H + rad; y++) {
      if (y + rad < H) { acc += tmp[(y + rad) * W + x]; cnt++; }
      if (y - rad - 1 >= 0) { acc -= tmp[(y - rad - 1) * W + x]; cnt--; }
      if (y >= 0 && y < H) d[(y * W + x) * step] = Math.round(acc / cnt);
    }
  }
}

/** Crop a region (fractions of the card rect) from a source into a cleaned-up canvas for OCR.
    binarize: false (gray), true (Otsu, then wipe blobs touching the top/bottom edge), or 'plain' (Otsu only:
    on a mottled old frame the texture connects the letters to the edges, so the wipe would erase them).
    channel / smooth: see grayOf() and boxBlur(). */
function cropForOcr(src, card, r, targetW = 900, binarize = false, forceInvert = null, { channel = 'lum', smooth = 0 } = {}) {
  const c = grayCrop(src, card, r, targetW, forceInvert, { channel, smooth });
  if (binarize) thresholdCanvas(c, binarize);
  return c;
}
/** A copy of a canvas, so one gray crop can be thresholded without redoing the crop and blur. */
function copyCanvas(c) {
  const k = document.createElement('canvas');
  k.width = c.width; k.height = c.height;
  k.getContext('2d', { willReadFrequently: true }).drawImage(c, 0, 0);
  return k;
}
/** The gray half of cropForOcr: crop, gray channel, optional smoothing, contrast stretch and polarity. */
function grayCrop(src, card, r, targetW = 900, forceInvert = null, { channel = 'lum', smooth = 0 } = {}) {
  const sx = card.x + r.x * card.w, sy = card.y + r.y * card.h, sw = r.w * card.w, sh = r.h * card.h;
  const scale = targetW / sw;
  const c = document.createElement('canvas');
  c.width = Math.round(sw * scale); c.height = Math.round(sh * scale);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
  const im = g.getImageData(0, 0, c.width, c.height), d = im.data;
  for (let i = 0; i < d.length; i += 4) d[i] = grayOf(d[i], d[i + 1], d[i + 2], channel);
  boxBlur(d, c.width, c.height, smooth);
  const hist = new Uint32Array(256); let sum = 0;
  for (let i = 0; i < d.length; i += 4) { const v = d[i]; hist[v]++; sum += v; }
  const n = d.length / 4, mean = sum / n;
  const pct = (p) => { let acc = 0; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n * p) return v; } return 255; };
  const lo = pct(0.02), hi = pct(0.98), span = Math.max(1, hi - lo);
  const invert = forceInvert ?? mean < 115; // light text on a dark bar
  for (let i = 0; i < d.length; i += 4) {
    let v = ((d[i] - lo) * 255) / span; v = v < 0 ? 0 : v > 255 ? 255 : v;
    if (invert) v = 255 - v;
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  g.putImageData(im, 0, 0);
  return c;
}
/** The threshold half of cropForOcr, in place on a gray canvas: Otsu, then (unless 'plain') wipe blobs touching the edges. */
function thresholdCanvas(c, binarize) {
  const g = c.getContext('2d', { willReadFrequently: true });
  const im = g.getImageData(0, 0, c.width, c.height), d = im.data, n = d.length / 4;
  // Otsu threshold
  const h2 = new Uint32Array(256); for (let i = 0; i < d.length; i += 4) h2[d[i] | 0]++;
  let sumAll = 0; for (let v = 0; v < 256; v++) sumAll += v * h2[v];
  let wB = 0, sB = 0, best = 0, thr = 128;
  for (let v = 0; v < 256; v++) { wB += h2[v]; if (!wB) continue; const wF = n - wB; if (!wF) break; sB += v * h2[v];
    const mB = sB / wB, mF = (sumAll - sB) / wF, between = wB * wF * (mB - mF) ** 2; if (between > best) { best = between; thr = v; } }
  const W = c.width, H = c.height, dark = new Uint8Array(W * H);
  for (let p = 0; p < W * H; p++) dark[p] = d[p * 4] < thr ? 1 : 0;
  // flood-fill dark regions connected to the edges (borders, crowns, frame lines); 'plain' skips it
  if (binarize !== 'plain') {
    const stack = [];
    for (let x = 0; x < W; x++) { stack.push(x, (H - 1) * W + x); }
    for (let y = 0; y < H; y++) { stack.push(y * W, y * W + W - 1); }
    while (stack.length) {
      const p = stack.pop(); if (!dark[p]) continue; dark[p] = 0;
      const x = p % W;
      if (x > 0) stack.push(p - 1); if (x < W - 1) stack.push(p + 1);
      if (p >= W) stack.push(p - W); if (p < W * (H - 1)) stack.push(p + W);
    }
  }
  for (let p = 0; p < W * H; p++) { const v = dark[p] ? 0 : 255; d[p * 4] = d[p * 4 + 1] = d[p * 4 + 2] = v; }
  g.putImageData(im, 0, 0);
  return c;
}

const NAME_ZONE = { x: 0.05, y: 0.025, w: 0.75, h: 0.095 };
const SET_ZONE = { x: 0.03, y: 0.89, w: 0.47, h: 0.085 };
// Pre-2015 cards print no set code: "347/350" and "™ & © 1993-2002 Wizards…" sit in the full-width
// bottom strip, centred or to the right, so the left-half SET zone usually misses them.
const OLD_SET_ZONE = { x: 0.06, y: 0.88, w: 0.88, h: 0.105 };
const NAME_VARIANTS = [
  { zone: NAME_ZONE, bin: false },
  { zone: NAME_ZONE, bin: true },
  { zone: { x: 0.06, y: 0.035, w: 0.74, h: 0.07 }, bin: true },
  { zone: { x: 0.04, y: 0.015, w: 0.78, h: 0.12 }, bin: true },
  // Old frames (1993–2003): light name text printed straight onto a mottled colored border. Tried only after
  // the modern-frame crops fail: darkest RGB channel, light text, grain smoothed, tight crop without the border.
  { zone: { x: 0.06, y: 0.035, w: 0.74, h: 0.07 }, bin: false, invert: true, channel: 'min', smooth: 3 },
  { zone: { x: 0.06, y: 0.035, w: 0.74, h: 0.07 }, bin: 'plain', invert: true, channel: 'min', smooth: 3 },
];

function cleanName(text) {
  const lines = String(text).split('\n').map((l) => l.replace(/[^A-Za-z',\- ]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
  let best = lines.sort((a, b) => b.replace(/[^A-Za-z]/g, '').length - a.replace(/[^A-Za-z]/g, '').length)[0] || '';
  const toks = best.split(' ');
  while (toks.length > 1 && toks[0].replace(/[^A-Za-z]/g, '').length <= 1) toks.shift();
  while (toks.length > 1 && toks[toks.length - 1].replace(/[^A-Za-z]/g, '').length <= 1) toks.pop();
  return toks.join(' ').replace(/^[',\- ]+|[',\- ]+$/g, '');
}

function parseSetLine(text) {
  const t = String(text).toUpperCase().replace(/[|]/g, 'I');
  const num = (t.match(/\b0*(\d{1,4})\s*\/\s*\d{1,4}\b/) || t.match(/\b[CURMLST]\s+0*(\d{1,4})\b/) || t.match(/\b0*(\d{1,4})\b/) || [])[1];
  // An older card's bottom-left line is "Illus. <artist>" and a Wizards copyright, not a set code: its words
  // would only make bogus /cards/<word>/<year> lookups. Modern lines keep working without the "•" or "EN"
  // (OCR often drops them, and non-English printings say JA, DE, ...).
  const hasCode = !/ILLUS|WIZARDS/.test(t);
  const sets = !hasCode ? [] : [...t.matchAll(/\b([A-Z0-9]{3,5})\b\s*[•·*.-]?\s*(?:EN|EM|FN|ENG)?\b/g)].map((m) => m[1]).filter((s) => /[A-Z]/.test(s) && !['EN', 'ENG', 'TM'].includes(s));
  return { num, sets };
}

/** The bottom strip of a card printed before set codes (about 1997–2014): a collector number and a
    copyright year. `num` is the first half of an N/M pair (leading zeros dropped), `year` the LAST
    4-digit year 1993–2030 in the text — a range "1993-2002" means 2002, when this printing was made. */
function parseOldLine(text) {
  const t = String(text);
  const num = (t.match(/\b0*(\d{1,3})\s*\/\s*\d{1,3}\b/) || [])[1]; // "2002/350" is a misread year, not a number
  const years = [...t.matchAll(/\b(\d{4})\b/g)].map((m) => Number(m[1])).filter((y) => y >= 1993 && y <= 2030);
  return { num, year: years.length ? years[years.length - 1] : undefined };
}

/** Find the right printing of a card whose bottom line has a collector number and/or copyright year but no
    set code: one search by name, number (when read) and year (when read). Keeps same-oracle, non-digital
    printings and prefers the one released in that year; with a year alone it picks only a single match. A 404 or a network error returns null (the name
    match stays), never throws. Cached per name|num|year for the session, so the second, confirming frame
    of auto-scan makes no new request and both frames pick the same printing. */
const printingCache = new Map();
async function printingByNumber(card, num, year) {
  const key = `${card.name}|${num}|${year || ''}`;
  if (printingCache.has(key)) return printingCache.get(key);
  let printing = null;
  try {
    const q = `!"${card.name}"` + (num ? ` cn:${num}` : '') + (year ? ` year>=${year - 1} year<=${year}` : '');
    const res = await sf('/cards/search?unique=prints&q=' + encodeURIComponent(q));
    const rows = (res.data || []).filter((p) => p.oracle_id === card.oracle_id && !p.digital);
    const inYear = year ? rows.filter((p) => Number(String(p.released_at || '').slice(0, 4)) === year) : [];
    // with a number: the printing from that year, else the first; with only a year (the tiny number was
    // unreadable): only when exactly one paper printing came out that year, never a guess between several
    // with a number: that year's printing, else the only one with that number (a number alone can match modern
    // reprints too, so never pick between several); with only a year: only when exactly one came out that year
    // two printings sharing the number and the year are as ambiguous as none: no pick either way
    const one = (list) => (list.length === 1 ? list[0] : null);
    printing = num ? (inYear.length ? one(inYear) : one(rows)) : one(inYear);
  } catch (e) {
    if (e.status !== 404) return null; // a network hiccup: keep the name match now, but don't remember "none"
  }
  printingCache.set(key, printing);
  return printing;
}

/** Does an OCR read look like a card name rather than texture noise? Names are a few mostly-long words;
    noise is many 1–2 letter scraps ("me SE BRO oer iy YE ZR gag"). Skipping noise saves Scryfall round trips,
    which were most of the time spent on a failed frame. */
function looksLikeName(text) {
  const words = String(text).split(' ').filter(Boolean);
  const letters = (w) => w.replace(/[^A-Za-z]/g, '').length;
  const all = words.reduce((s, w) => s + letters(w), 0), long = words.reduce((s, w) => s + (letters(w) >= 3 ? letters(w) : 0), 0);
  return all >= 3 && words.length <= 7 && long / all >= 0.6;
}

// The crop that read the last card: tried first next time, since cards in one session (and the second,
// confirming frame of auto-scan) usually look alike. Saves the other attempts on most frames.
let lastNameVariant = 0;

/**
 * Run the full identify pipeline on an image source with the card at `card` (pixel rect).
 * Returns {card (scryfall object), text} or {card:null, text}.
 */
async function identifyFrom(src, rect, { exact = state.settings.exact, oldFrame = true } = {}) {
  const w = await getWorker();
  let card = null, text = '', firstText = '';
  // gray crops by zone + settings: a thresholded variant reuses its gray twin instead of redoing crop and blur
  const grays = new Map();
  const order = [lastNameVariant, ...NAME_VARIANTS.keys()].filter((i, k, all) => all.indexOf(i) === k && NAME_VARIANTS[i]);
  // a few crop/cleanup variants; stop at the first one that matches a real card
  for (const vi of order) {
    const v = NAME_VARIANTS[vi];
    if (v.channel === 'min' && !oldFrame) continue; // old-frame crops: skipped when the caller wants a quick pass
    await w.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',- " });
    const key = JSON.stringify([v.zone, v.invert ?? null, v.channel || 'lum', v.smooth || 0]);
    if (!grays.has(key)) grays.set(key, grayCrop(src, rect, v.zone, 900, v.invert ?? null, { channel: v.channel, smooth: v.smooth }));
    const crop = v.bin ? copyCanvas(grays.get(key)) : grays.get(key);
    if (v.bin) thresholdCanvas(crop, v.bin);
    const { data } = await w.recognize(crop);
    text = cleanName(data.text);
    // old-frame crops read texture as short junk on an empty table: only look up longer reads from them
    if (text.replace(/[^A-Za-z]/g, '').length < (v.channel === 'min' ? 6 : 3)) continue;
    if (!looksLikeName(text)) continue; // noise: no Scryfall lookup, and not reported as "read something"
    firstText = firstText || text;
    card = await identifyByName(text);
    // promote this crop only on a clean read: one lucky match from a loose, noisy crop shouldn't lead from now on
    if (card) { if (levRatio(text, frontName(card.name)) >= 0.8) lastNameVariant = vi; break; }
  }
  if (!card) return { card: null, text: firstText };
  // check: Exact printing is on but couldn't confirm the printing (set code + number, or an old card's number)
  let check = false;
  if (exact) {
    check = true;
    try {
      await w.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/•· ' });
      const setCanvas = cropForOcr(src, rect, SET_ZONE, 700);
      const r2 = await w.recognize(setCanvas);
      const { num, sets } = parseSetLine(r2.data.text);
      let matched = false;
      if (num) {
        for (const s of sets.slice(0, 3)) {
          try {
            const p = await sf(`/cards/${s.toLowerCase()}/${num}`);
            if (p.oracle_id === card.oracle_id) { card = p; matched = true; check = false; break; }
          } catch {}
        }
      }
      // A modern line ("176/274", "C 0176") whose set code misread: find the printing by name and number
      // alone. Picked only when one printing has that number, and still flagged for a check.
      if (!matched && num && modernNumber(r2.data.text)) {
        const p = await printingByNumber(card, num);
        if (p) { card = p; matched = true; }
      }
      // No set code (or none of them matched): an older card prints just its collector number and a
      // copyright year across the full-width bottom strip. One extra OCR pass and at most one request.
      if (!matched) {
        await w.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/•·- ' });
        const oldCanvas = cropForOcr(src, rect, OLD_SET_ZONE, 900);
        const r3 = await w.recognize(oldCanvas);
        const { num: oldNum, year } = parseOldLine(r3.data.text);
        // set codes are printed since 2015 (M15): a later copyright year means a modern card whose set code just
        // didn't read, and its year would pick some other printing, so only older years are used
        if ((oldNum || year) && !(year >= 2015)) {
          const p = await printingByNumber(card, oldNum, year);
          if (p) { card = p; if (oldNum) check = false; } // a year alone is a weaker match: still check it
        }
      }
    } catch (e) { console.warn('set ocr failed', e); }
  }
  return { card, text, check };
}
/** Does a bottom-left read hold a modern collector number ("176/274", or a rarity letter and number as
    in "C 0176")? An older card's "Illus." / Wizards line doesn't, so its stray digits aren't used. */
function modernNumber(text) {
  const t = String(text).toUpperCase().replace(/[|]/g, 'I');
  return !/ILLUS|WIZARDS/.test(t) && /\b\d{1,4}\s*\/\s*\d{1,4}\b|\b[CURMLST]\s+\d{1,4}\b/.test(t);
}

/** Edge strength profiles of a gray W×H image: col[x] sums |left-right| change over the middle rows (vertical
    edges), row[y] sums |up-down| change over the middle columns (horizontal edges). Pure, for testing. */
function edgeProfiles(L, W, H) {
  const col = new Float32Array(W), row = new Float32Array(H);
  for (let y = Math.round(H * 0.2); y < H * 0.8; y++) for (let x = 1; x < W - 1; x++) col[x] += Math.abs(L[y * W + x + 1] - L[y * W + x - 1]);
  for (let x = Math.round(W * 0.2); x < W * 0.8; x++) for (let y = 1; y < H - 1; y++) row[y] += Math.abs(L[(y + 1) * W + x] - L[(y - 1) * W + x]);
  return { col, row };
}
/** The strongest pair of edges in a profile whose distance is `size` (±6%): {a, b, s} or null. */
function edgePair(arr, size) {
  let max = 0, sum = 0; for (const v of arr) { max = Math.max(max, v); sum += v; }
  if (!(max > 2.5 * (sum / arr.length))) return null; // nothing stands out (flat or evenly busy): no card edges
  const peaks = []; for (let i = 1; i < arr.length - 1; i++) if (arr[i] >= arr[i - 1] && arr[i] >= arr[i + 1] && arr[i] >= max * 0.3) peaks.push(i);
  let best = null;
  for (const a of peaks) for (const b of peaks) if (b > a && Math.abs((b - a) / size - 1) < 0.06 && (!best || arr[a] + arr[b] > best.s)) best = { a, b, s: arr[a] + arr[b] };
  return best;
}
/**
 * Find the card's real edges near the guide (a card that isn't lined up exactly): straight edges a card's
 * height apart (`sizes`: 70–125% of the guide by default), then a pair a card's width apart. Both pairs must
 * exist, so a single strong line (a desk seam, a deck box) isn't taken for a card. Returns a source-pixel rect
 * inside the source, or null when nothing card-shaped stands out or the card runs off the image.
 */
function findCardEdges(src, guide, srcW, srcH, { sizes = [0.7, 1.25] } = {}) {
  const ar = 63 / 88, pad = 0.15;
  const x0 = Math.max(0, guide.x - guide.w * pad), y0 = Math.max(0, guide.y - guide.h * pad);
  const rw = Math.min(srcW, guide.x + guide.w * (1 + pad)) - x0, rh = Math.min(srcH, guide.y + guide.h * (1 + pad)) - y0;
  if (!(rw > 0 && rh > 0)) return null;
  const W = 200, H = Math.max(2, Math.round((W * rh) / rw)), k = rw / W;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(src, x0, y0, rw, rh, 0, 0, W, H);
  const d = g.getImageData(0, 0, W, H).data, L = new Float32Array(W * H);
  for (let p = 0; p < W * H; p++) L[p] = grayOf(d[p * 4], d[p * 4 + 1], d[p * 4 + 2]);
  const { col, row } = edgeProfiles(L, W, H);
  let tb = null;
  for (let f = sizes[0]; f <= sizes[1] + 1e-9; f += 0.02) { const p = edgePair(row, (guide.h * f) / k); if (p && (!tb || p.s > tb.s)) tb = p; }
  if (!tb) return null;
  const hN = tb.b - tb.a, lr = edgePair(col, hN * ar);
  if (!lr) return null; // no matching side edges: not clearly a card
  const r = { x: x0 + lr.a * k, y: y0 + tb.a * k, w: (lr.b - lr.a) * k, h: hN * k };
  // stay inside the image: a box that runs off it would darken the crop and cut the name
  return r.x >= 0 && r.y >= 0 && r.x + r.w <= srcW && r.y + r.h <= srcH ? r : null;
}
/**
 * Read the card in `guide`, and if that fails, look for the card's real edges and read again there, but only
 * when they're noticeably off the guide. Lining the card up costs nothing extra; a card that's a bit off, too
 * small or too big in the guide gets a second chance. Returns identifyFrom's result plus the rect that worked.
 */
async function identifyNearGuide(src, guide, srcW, srcH, opts = {}, { retry = true, sizes } = /** @type {{ retry?: boolean, sizes?: number[] }} */ ({})) {
  const first = await identifyFrom(src, guide, opts);
  if (first.card || !retry) return first;
  const found = findCardEdges(src, guide, srcW, srcH, { sizes });
  const off = found && (Math.abs(found.y - guide.y) > guide.h * 0.03 || Math.abs(found.h - guide.h) > guide.h * 0.05
    || Math.abs(found.x - guide.x) > guide.w * 0.04);
  if (!off) return first;
  const again = await identifyFrom(src, found, opts);
  // keep the retry's text when the guide read nothing, so "Couldn't match…" and the glare hint still see it
  return again.card || !first.text ? again : first;
}

// ---------------------------------------------------------------- camera
const cam = { stream: null, running: false, auto: false, busy: false, lastSeen: null, lastAdded: null, gap: true, wake: null, misses: 0, foundAt: 0, motionGen: 0, switchedAt: 0, moves: 0 };

/** How the video is laid into the camera box (object-fit: cover): its scale and offset, or null before it plays. */
function videoFit() {
  const v = $('#video'), vw = v.videoWidth, vh = v.videoHeight;
  if (!vw) return null;
  const box = $('#camera').getBoundingClientRect();
  const scale = Math.max(box.width / vw, box.height / vh);
  return { box, scale, offX: (box.width - vw * scale) / 2, offY: (box.height - vh * scale) / 2 };
}
function guideRectInVideo() {
  const f = videoFit(); if (!f) return null;
  const { box, scale, offX, offY } = f, gr = $('#guide').getBoundingClientRect();
  return { x: (gr.left - box.left - offX) / scale, y: (gr.top - box.top - offY) / scale, w: gr.width / scale, h: gr.height / scale };
}

// ---------------------------------------------------------------- scan jig (release 24)
// The 3D-printed jig (jig/README.md on the scan-jig branch) holds the phone camera-down 66 mm over a card well,
// lit from the sides by LEDs, with the Auto lens. Jig mode keeps its own lens choice, keeps the torch off, starts
// auto-scan with the camera, and treats a card sliding in down the chute as a new card.
const JIG_HEIGHT = 66; // mm from the lens to the card: what a size error converts to in spacers
const JIG_LENSES = ['back triple camera', 'back dual wide camera']; // the "Auto" lenses that switch to macro up close
const GUIDE_SIZES = [[92, 'Full (92%)'], [75, 'Large (75%)'], [60, 'Medium (60%)'], [50, 'Small (50%): Ultra wide in the jig']];
const guideSize = () => (GUIDE_SIZES.some(([g]) => g === state.settings.guide) ? state.settings.guide : 92);
function applyGuide() { $('#camera').style?.setProperty?.('--guide-h', guideSize() + '%'); }
/** The saved lens's settings keys: the jig has its own, so moving the phone in and out of it undoes neither choice. */
const camKeys = () => (state.settings.jig ? ['jigCamId', 'jigCamLabel'] : ['camId', 'camLabel']);
function savedCam() {
  const [ik, lk] = camKeys();
  let id = state.settings[ik], label = state.settings[lk];
  // first time in the jig: the Auto lens (wide framing, macro focus up close), when the phone has one
  if (state.settings.jig && !label) label = camList.find((d) => JIG_LENSES.includes(String(d.label).trim().toLowerCase()))?.label || '';
  return { id, label };
}
const isMulti = () => $('#multiControls').classList.contains('hidden') === false;
function setScanMode(multi) {
  $$('.seg-btn').forEach((x) => x.classList.toggle('active', (x.dataset.mode === 'multi') === multi));
  $('#singleControls').classList.toggle('hidden', multi); $('#multiControls').classList.toggle('hidden', !multi);
  if (!multi) { stopAuto(); stopCalibrate(); }
  $('#scanResult').innerHTML = '';
}
function renderJig() {
  const on = !!state.settings.jig;
  $('#jigToggle').checked = on;
  $('#calBtn').classList.toggle('hidden', !on);
}
async function setJig(on) {
  state.settings.jig = !!on; save();
  renderJig();
  if (on) setScanMode(true); else stopCalibrate();
  // a running camera moves to this mode's lens now (the hand-held default needs a restart: there's no label to find)
  if (cam.stream) await withCamLock(restoreSavedCam);
  if (cam.stream) await torchOff(cam.stream);
  // only on the Scan tab, and only if Single wasn't picked while the lens changed
  if (on && cam.stream && !cam.auto && isMulti() && $('#view-scan').classList.contains('active')) startAuto();
  else if (on && cam.auto) watchMotion(); // hand-held auto-scan already running: add the chute watcher
}
async function torchOff(stream) {
  if (!state.settings.jig) return;
  try {
    const track = camTrack(stream);
    if (track?.getCapabilities?.().torch) await track.applyConstraints({ advanced: [{ torch: false }] });
  } catch {}
}

/** Lining the jig up: how far the found card (source px) is off the guide, in mm and %, and which shims/spacers
    fix it. The picture's top is uphill (the chute end), so a card high in the picture needs the phone moved uphill:
    thicker end shims. A card bigger than the guide means the phone is too low: more spacers. Pure, for testing. */
function calibAdvice(found, guide) {
  const mmPx = 88 / found.h; // the card's real length sets the scale
  const dy = (found.y + found.h / 2 - (guide.y + guide.h / 2)) * mmPx; // + = toward the back wall
  const dx = (found.x + found.w / 2 - (guide.x + guide.w / 2)) * mmPx; // + = right
  const size = found.h / guide.h, spacer = (size - 1) * JIG_HEIGHT;
  const r = (n) => Math.max(1, Math.round(Math.abs(n)));
  const lines = [
    Math.abs(dy) < 1 ? 'Ends ✓' : dy < 0 ? `Card is ${r(dy)} mm toward the chute: add ${r(dy)} mm to both end shims` : `Card is ${r(dy)} mm toward the back wall: take ${r(dy)} mm off both end shims`,
    Math.abs(dx) < 1 ? 'Sides ✓' : `Card is ${r(dx)} mm ${dx < 0 ? 'left' : 'right'}: move the phone ${r(dx)} mm ${dx < 0 ? 'left' : 'right'} (side shim)`,
    Math.abs(size - 1) < 0.015 ? 'Height ✓' : `Card is ${Math.round(size * 100)}% of the guide: ${size > 1 ? 'add' : 'take off'} about ${r(spacer)} mm of spacers on each pillar`,
  ];
  return { dx, dy, size, spacer, ok: lines.every((l) => l.endsWith('✓')), lines };
}
const cal = { on: false, timer: 0 };
async function startCalibrate() {
  cal.on = true; // first, so the jig's camera start doesn't begin auto-scan
  if (!cam.stream && !(await startCamera())) { cal.on = false; return; }
  if (!cal.on) return; // tapped again (stopped) while the camera was starting
  stopAuto();
  $('#calBtn').textContent = 'Stop calibrating';
  setStatus('Calibrating: put one card in the well');
  calibrateTick();
}
function stopCalibrate() {
  if (!cal.on) return;
  cal.on = false; clearTimeout(cal.timer);
  $('#calBtn').textContent = 'Calibrate';
  $('#calBox').classList.add('hidden');
  $('#scanResult').innerHTML = ''; setStatus('');
}
function calibrateTick() {
  if (!cal.on) return;
  const v = $('#video'), guide = guideRectInVideo(), f = videoFit();
  const found = guide && cam.stream && findCardEdges(v, guide, v.videoWidth, v.videoHeight);
  const box = $('#calBox');
  if (!found) {
    box.classList.add('hidden');
    $('#scanResult').innerHTML = '<div class="cal-info"><b>No card edges found.</b> Put one card in the well, with the LEDs on.</div>';
  } else {
    const a = calibAdvice(found, guide);
    Object.assign(box.style || {}, { left: found.x * f.scale + f.offX + 'px', top: found.y * f.scale + f.offY + 'px', width: found.w * f.scale + 'px', height: found.h * f.scale + 'px' });
    box.classList.remove('hidden');
    $('#scanResult').innerHTML = `<div class="cal-info${a.ok ? ' ok' : ''}">${a.ok ? '<b>Lined up ✓</b> Ready to scan.<br>' : ''}${a.lines.map(esc).join('<br>')}</div>`;
  }
  cal.timer = setTimeout(calibrateTick, 400);
}

/** A small gray thumbnail of the guide, for spotting a card sliding in (jig mode). */
function guideThumb(src, rect) {
  const W = 12, H = 16, c = document.createElement('canvas'); c.width = W * 4; c.height = H * 4;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(src, rect.x, rect.y, rect.w, rect.h, 0, 0, W * 4, H * 4);
  const d = g.getImageData(0, 0, W * 4, H * 4).data, t = new Float32Array(W * H);
  // 4×4 blocks averaged: a flickering light or sensor noise mostly cancels out, a moving card doesn't
  for (let y = 0; y < H * 4; y++) for (let x = 0; x < W * 4; x++) { const p = (y * W * 4 + x) * 4; t[((y >> 2) * W) + (x >> 2)] += grayOf(d[p], d[p + 1], d[p + 2]) / 16; }
  return t;
}
const thumbDiff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };
const MOTION = 20; // mean gray change (0–255) between samples that counts as a card moving
/** While auto-scan runs in the jig, sample the guide every 100 ms: a card sliding in over the last one is a new
    card, even one with the same name (the OCR frames, ~1 s apart, can miss the slide entirely). */
function watchMotion() {
  let prev = null;
  const gen = ++cam.motionGen; // one watcher at a time: a newer one (or stopAuto) retires this one
  const tick = () => {
    if (gen !== cam.motionGen || !cam.auto || !state.settings.jig) return;
    const rect = guideRectInVideo();
    // a lens change (and the second after it) swaps the picture, not the card: start comparing afresh
    if (camSwitching || Date.now() - cam.switchedAt < 1500) prev = null;
    else if (rect && cam.stream) {
      try {
        const t = guideThumb($('#video'), rect);
        if (prev && thumbDiff(prev, t) > MOTION) { cam.gap = true; cam.lastSeen = null; cam.moves++; }
        prev = t;
      } catch {}
    }
    setTimeout(tick, 100);
  };
  tick();
}
/** Share of blown-out pixels in the name box: glare on a sleeve or foil, rather than a blurred or misplaced card. */
function nameGlare(src, rect) {
  const z = NAME_ZONE, W = 120, H = 16, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(src, rect.x + rect.w * z.x, rect.y + rect.h * z.y, rect.w * z.w, rect.h * z.h, 0, 0, W, H);
  const d = g.getImageData(0, 0, W, H).data;
  let n = 0; for (let p = 0; p < W * H; p++) if (Math.min(d[p * 4], d[p * 4 + 1], d[p * 4 + 2]) >= 250) n++;
  return n / (W * H);
}

/** Starting and switching the camera take turns: each waits for the one in progress (one camera open at a time). */
let camOp = null;
async function withCamLock(fn) {
  while (camOp) await camOp;
  let done;
  camOp = new Promise((r) => { done = r; });
  try { return await fn(); } finally { camOp = null; done(); }
}
function startCamera() { return withCamLock(startCameraNow); }
async function startCameraNow() {
  if (cam.stream) return true;
  try {
    cam.stream = await openCamStream();
    const v = $('#video'); v.srcObject = cam.stream; await v.play();
    $('#camera').scrollIntoView?.({ block: 'center', behavior: 'smooth' }); // bring the camera into view, clear of the top bar
    await keepFocus(cam.stream);
    // labels are readable now that the camera is allowed; finish any move to the saved lens before a scan starts
    await listCameras();
    await restoreSavedCam();
    if (!cam.stream) return false; // stopped meanwhile, or the saved lens and the way back both failed
    await torchOff(cam.stream);
    $('#camMsg').classList.add('hidden');
    getWorker().then(() => setStatus('Ready')).catch((e) => setStatus(e.message));
    setStatus('Loading scanner…');
    // in the jig, the camera starting is the start of a scanning session (startAuto doesn't need the lock: the camera is on)
    if (state.settings.jig && isMulti() && !cam.auto && !cal.on) startAuto();
    return true;
  } catch (e) {
    camUnavailable(e);
    return false;
  }
}
function camUnavailable(e) {
  $('#camMsg').innerHTML = `<p>Camera unavailable: ${esc(e?.message || e?.name || 'unknown error')}.<br>Allow camera access for this site, or use <b>Photo</b> / <b>Type</b> below.</p><button class="btn primary" id="startCamBtn2">Try again</button>`;
  $('#startCamBtn2').onclick = startCamera;
  $('#camMsg').classList.remove('hidden');
}
function stopCamera() {
  stopAuto(); stopCalibrate();
  if (cam.stream) cam.stream.getTracks?.().forEach((t) => t.stop());
  cam.stream = null;
  renderCamPicker();
  $('#camMsg').classList.remove('hidden');
}
// ---------------------------------------------------------------- camera choice
// iPhones list each back lens as its own camera (plus "virtual" ones that switch lenses by themselves, e.g. for
// close-ups). The picker over the camera lists them; the choice is saved as its device id and its label (an id
// can change after the site's data is cleared, and a restored backup carries another phone's ids).
let camList = []; // video inputs, back cameras first
let camSwitching = false; // scans wait while the lens changes (the old camera is already off)
const camFailed = new Set(); // lenses that wouldn't open this session: not retried by themselves
let camPickerHtml = '';
// [name in the list, the chip's short name]
const CAM_NAMES = {
  'back camera': ['Wide (1×)', '1×'], 'back ultra wide camera': ['Ultra wide (0.5×)', '0.5×'],
  'back telephoto camera': ['Telephoto', 'Tele'],
  'back dual camera': ['Auto (wide + telephoto)', 'Auto'], 'back dual wide camera': ['Auto (wide + ultra wide)', 'Auto'],
  'back triple camera': ['Auto (all lenses)', 'Auto'], 'front camera': ['Front', 'Front'], 'front truedepth camera': ['Front', 'Front'],
};
/** A name for a camera's label ("Back Ultra Wide Camera" → "Ultra wide (0.5×)"); other labels as they are. */
function camName(label, i) {
  const l = String(label || '').trim();
  return CAM_NAMES[l.toLowerCase()]?.[0] || l || 'Camera ' + (i + 1);
}
/** The chip's short name ("0.5×"), so it fits beside the name zone. */
function camShort(label, i) {
  return CAM_NAMES[String(label || '').trim().toLowerCase()]?.[1] || (isFrontCam(label) ? 'Front' : 'Cam ' + (i + 1));
}
const isFrontCam = (label) => /\bfront\b/i.test(label || ''); // "Front Camera", Android's "camera2 1, facing front"
function camConstraints(id) {
  const size = { width: { ideal: 1920 }, height: { ideal: 1440 } };
  return { audio: false, video: id ? { deviceId: { exact: id }, ...size } : { facingMode: { ideal: 'environment' }, ...size } };
}
function camTrack(stream = cam.stream) { return stream?.getVideoTracks?.()[0] || null; }
/** The device id of the camera in use ('' when the browser doesn't say). */
function currentCamId() { try { return camTrack()?.getSettings?.().deviceId || ''; } catch { return ''; } }
async function keepFocus(stream) {
  try {
    const track = camTrack(stream), caps = track?.getCapabilities?.() || {};
    if (caps.focusMode?.includes('continuous')) await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
  } catch {}
}
/** Open the saved camera, else the default back camera. A refused permission is passed on. */
async function openCamStream() {
  const md = navigator.mediaDevices, id = state.settings[camKeys()[0]];
  if (id) {
    try { return await md.getUserMedia(camConstraints(id)); }
    catch (e) {
      if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') throw e;
      camFailed.add(id); // gone or busy: use the default
    }
  }
  return md.getUserMedia(camConstraints(''));
}
/** Re-read the camera list (labels only appear once the camera is allowed) and redraw the picker. */
async function listCameras() {
  let all = [];
  try { all = (await navigator.mediaDevices?.enumerateDevices?.()) || []; } catch {}
  const vids = all.filter((d) => d.kind === 'videoinput' && d.deviceId);
  camList = [...vids.filter((d) => !isFrontCam(d.label)), ...vids.filter((d) => isFrontCam(d.label))];
  renderCamPicker();
}
function renderCamPicker() {
  const sel = $('#camSelect'), pick = $('#camPick');
  if (!sel || !pick) return;
  if (!cam.stream || camList.length < 2) { pick.classList.add('hidden'); return; }
  const cur = currentCamId(), at = camList.findIndex((d) => d.deviceId === cur);
  const html = camList.map((d, i) => `<option value="${esc(d.deviceId)}"${d.deviceId === cur ? ' selected' : ''}>${esc(camName(d.label, i))}</option>`).join('')
    + (at < 0 ? '<option value="" selected>Default camera</option>' : '');
  // rebuilt only when the list changed, so a devicechange doesn't close the picker while it's open
  if (html !== camPickerHtml) { sel.innerHTML = html; camPickerHtml = html; }
  const want = at < 0 ? '' : cur;
  if (sel.value !== want) sel.value = want; // after a failed switch, show the lens actually in use
  sel.disabled = camSwitching;
  $('#camShort').textContent = at < 0 ? 'Camera' : camShort(camList[at].label, at);
  pick.classList.remove('hidden');
}
/** Switch the running camera. The old one stops first: iPhones can't keep two cameras open. */
/** Open a camera by id, giving up after `ms` so a request that never answers can't hold the camera lock forever
 * (a stream that turns up late is closed). Only for switches: the first start may be waiting on the permission prompt. */
function openCamWithin(id, ms = 10000) {
  const p = navigator.mediaDevices.getUserMedia(camConstraints(id));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(Object.assign(new Error('The camera took too long to open'), { name: 'TimeoutError' }));
      p.then((s) => s.getTracks?.().forEach((t) => t.stop()), () => {});
    }, ms);
    p.then((s) => { clearTimeout(timer); resolve(s); }, (e) => { clearTimeout(timer); reject(e); });
  });
}
function switchCamera(id) { return withCamLock(() => switchCameraNow(id)); }
async function switchCameraNow(id) {
  if (!cam.stream || !id || id === currentCamId()) { renderCamPicker(); return; }
  const prev = currentCamId(), old = cam.stream;
  const [ik, lk] = camKeys(); // the mode this switch was for, even if Jig is toggled while the lens opens
  camSwitching = true; renderCamPicker();
  $('#shutterBtn').disabled = true;
  try {
    while (cam.busy) await sleep(50); // let a scan that's reading finish on the old lens (new ones wait: camSwitching)
    if (cam.stream !== old) return; // stopped meanwhile
    old.getTracks?.().forEach((t) => t.stop());
    let next, ok = true;
    try { next = await openCamWithin(id); }
    catch {
      ok = false; camFailed.add(id);
      // back to the one that worked (or the default back camera when the browser didn't say which that was)
      try { next = await openCamWithin(prev); }
      catch (e2) { if (cam.stream === old) { stopCamera(); camUnavailable(e2); } return; }
    }
    if (cam.stream !== old) { next.getTracks?.().forEach((t) => t.stop()); return; } // the camera was stopped meanwhile
    cam.stream = next;
    const v = $('#video'); v.srcObject = next;
    try { await v.play(); } catch {}
    keepFocus(next);
    // a new view: auto-scan needs two fresh frames to agree again (the "same card still in view" gap is kept, so a
    // card that stayed in front of the camera isn't added twice)
    cam.lastSeen = null; cam.misses = 0;
    if (ok) {
      const d = camList.find((c) => c.deviceId === id);
      Object.assign(state.settings, { [ik]: id, [lk]: d?.label || '' });
      save();
    } else toast('Couldn’t open that camera');
  } finally {
    camSwitching = false; cam.switchedAt = Date.now();
    $('#shutterBtn').disabled = cam.busy;
    renderCamPicker();
  }
}
/** After the default camera opened: if the saved one is still here under a new id (same label), switch to it. */
async function restoreSavedCam() {
  const { id: camId, label: camLabel } = savedCam();
  if (!camLabel || !cam.stream) return;
  const cur = currentCamId();
  if (cur && cur === camId) return;
  const match = camList.find((d) => d.label === camLabel);
  if (!match || match.deviceId === cur || camFailed.has(match.deviceId)) return;
  await switchCameraNow(match.deviceId); // inside startCamera's turn
}
/** The scan screen's status line. (Not `status`: that name is the browser's window.status.) */
function setStatus(msg) { $('#scanStatus').textContent = msg || ''; }

async function scanOnce() {
  if (cam.busy || camSwitching) return;
  if (!cam.stream && !(await startCamera())) return;
  const rect = guideRectInVideo(); if (!rect) return;
  cam.busy = true; $('#shutterBtn').disabled = true; setStatus('Reading card…');
  try {
    const v = $('#video'), { card, text, check } = await identifyNearGuide(v, rect, v.videoWidth, v.videoHeight);
    if (card) { beep(); showResult(cache(card), text, check); setStatus(''); }
    else { setStatus(text ? `Couldn't match "${text}" — try again, or tap Type` : 'No card name found — fill the frame & hold steady'); beep(300); }
  } catch (e) { setStatus('Error: ' + e.message); }
  finally { cam.busy = false; $('#shutterBtn').disabled = camSwitching; }
}

async function startAuto() {
  if (!cam.stream && !(await startCamera())) return;
  if (cam.auto) return; // the jig's camera start began it meanwhile
  stopCalibrate();
  cam.auto = true; cam.lastSeen = null; cam.gap = true; cam.misses = 0;
  $('#autoBtn').textContent = 'Stop auto-scan'; $('#autoBtn').classList.remove('primary');
  try {
    const wake = await navigator.wakeLock?.request('screen');
    if (cam.auto) cam.wake = wake; else wake?.release(); // stopped while the lock was on its way
  } catch {}
  if (!cam.auto) return;
  setStatus(state.settings.jig ? 'Jig auto-scan on — slide cards down the chute' : 'Auto-scan on — show cards one at a time');
  loopAuto();
  if (state.settings.jig) watchMotion();
}
/** Color the guide outline: 'seeing' (a card is read, hold still), 'found' (added), 'glare' (can't read the name), or none. */
function outline(mode) {
  const c = $('#camera').classList;
  for (const m of ['seeing', 'found', 'glare']) c.remove(m);
  if (mode) c.add(mode);
}
function stopAuto() {
  cam.auto = false; cam.motionGen++; outline(null);
  $('#autoBtn').textContent = 'Start auto-scan'; $('#autoBtn').classList.add('primary');
  try { cam.wake && cam.wake.release(); } catch {} cam.wake = null;
}
async function loopAuto() {
  while (cam.auto) {
    const rect = guideRectInVideo();
    if (!rect || cam.busy || camSwitching) { await sleep(300); continue; }
    cam.busy = true;
    try {
      // Old-frame crops add two OCR passes to every miss, so auto-scan only uses them when "Scanning old cards"
      // is on in Settings. The shutter and Photo buttons always try them.
      const moves = cam.moves; // a card that moves during the read makes this frame stale
      const v = $('#video'), { card, text, check } = await identifyNearGuide(v, rect, v.videoWidth, v.videoHeight, { exact: state.settings.exact, oldFrame: !!state.settings.oldCards },
        // edge retry on every other miss, so a busy table can't double every frame; the jig's black bed isn't busy,
        // and its stack height moves the card ±4%, so there it retries every miss
        { retry: !!state.settings.jig || (cam.misses || 0) % 2 === 0 });
      if (!cam.auto) break;
      if (cam.moves !== moves) continue; // read before the card slid in: neither a match nor a miss
      if (!card) {
        // one unreadable frame (a flicker, or a flaky old-frame read) is not an empty table: only two misses in a
        // row count as a gap, so a card that stays in view isn't added again
        cam.misses = (cam.misses || 0) + 1;
        if (cam.misses >= 2) cam.gap = true;
        cam.lastSeen = null;
        // text but no match, several frames running: usually glare across the name (foils, sleeves)
        const stuck = !!text && cam.misses >= 3;
        outline(stuck ? 'glare' : null);
        // in the jig the card can't be tilted, and its side lights shouldn't reflect: tell glare (blown-out pixels
        // on the name) from a card that's blurred or off the guide
        let msg = 'Can’t read the name — tilt the card a little to move the glare off it';
        if (stuck && state.settings.jig) {
          let glare = 0; try { glare = nameGlare(v, rect); } catch {}
          msg = glare > 0.03 ? 'Glare on the name — shade the jig from room lights, or try the card unsleeved'
            : 'Can’t read the name — push the card against the back wall, or tap Calibrate';
        }
        setStatus(stuck ? msg : text ? `Reading… "${text}"` : (state.settings.jig ? 'Waiting for a card — slide one down the chute' : 'Waiting for a card…'));
      } else {
        cam.misses = 0;
        // need the same card twice in a row; re-add the same name only after the frame changed
        // two frames must agree on the card (oracle id), not the printing: the printing comes from a small, noisy
        // bottom-line read on older cards and can differ between frames; the confirming frame's printing is added
        if (cam.lastSeen === card.oracle_id && (cam.gap || cam.lastAdded !== card.oracle_id)) {
          const s = cache(card); addScanned(s, { quiet: true, check }); beep();
          cam.lastAdded = card.oracle_id; cam.gap = false;
          outline('found'); setStatus(`✓ ${s.name} — ${money(unitPrice(s, foilOn()))}. Next card!`);
          const at = (cam.foundAt = Date.now()); // only this add's timer may clear its green
          setTimeout(() => cam.foundAt === at && $('#camera').classList.contains('found') && outline(null), 600);
        } else if (cam.lastAdded !== card.oracle_id || cam.gap) {
          outline('seeing'); setStatus(`Seeing ${card.name}… hold still`);
        } else if (!$('#camera').classList.contains('found')) {
          outline(null); // the card already added is still in view: nothing to hold still for
        }
        cam.lastSeen = card.oracle_id;
      }
    } catch (e) { setStatus('Error: ' + e.message); await sleep(800); }
    finally { cam.busy = false; }
    await sleep(150);
  }
}

async function scanPhoto(file) {
  const img = new Image(); img.src = URL.createObjectURL(file);
  await img.decode();
  const W = img.naturalWidth, H = img.naturalHeight, ar = 63 / 88;
  // assume the card roughly fills the photo; take the largest centered card-shaped box
  let w = W, h = W / ar; if (h > H) { h = H; w = H * ar; }
  const rect = { x: (W - w) / 2, y: (H - h) / 2, w, h };
  setStatus('Reading photo…');
  try {
    // the centered box spans the photo: look for a card 60–105% of its size (on a real photo of a card filling
    // ~79% of the frame this found it within 2%; going down to 35% picked up false edge pairs)
    const { card, text, check } = await identifyNearGuide(img, rect, W, H, {}, { sizes: [0.6, 1.05] });
    if (card) { beep(); showResult(cache(card), text, check); setStatus(''); }
    else setStatus(text ? `Couldn't match "${text}" — crop the photo to the card, or tap Type` : 'No card name found in photo');
  } catch (e) { setStatus('Error: ' + e.message); }
  URL.revokeObjectURL(img.src);
}

// ---------------------------------------------------------------- destinations
const foilOn = () => $('#foilToggle').checked;
function destLabel(dest) {
  if (dest === 'none') return 'Recent scans only';
  if (dest === 'collection') return 'Collection';
  const d = state.decks.find((x) => x.id === dest); return d ? d.name : 'Recent scans only';
}
function destOptions(selected, { includeNone = true } = {}) {
  let html = includeNone ? `<option value="none">Just scan — don't save</option>` : '';
  html += `<option value="collection">Collection</option>`;
  state.decks.forEach((d) => (html += `<option value="${esc(d.id)}">Deck: ${esc(d.name)}</option>`));
  html += `<option value="__new">+ New deck…</option>`;
  return html.replace(`value="${esc(selected)}"`, `value="${esc(selected)}" selected`);
}
function renderDestSelect() {
  if (state.settings.dest !== 'none' && state.settings.dest !== 'collection' && !state.decks.some((d) => d.id === state.settings.dest)) state.settings.dest = 'none';
  $('#destSelect').innerHTML = destOptions(state.settings.dest);
}
async function handleNewDeckOption(sel, onPick) {
  if (sel.value !== '__new') return onPick(sel.value);
  const name = prompt('Deck name?');
  if (name && name.trim()) { const d = createDeck(name.trim()); onPick(d.id); }
  else onPick(null);
}

// ---------------------------------------------------------------- copies: condition and language (release 19)
const CONDITIONS = [['NM', 'Near Mint'], ['LP', 'Lightly Played'], ['MP', 'Moderately Played'], ['HP', 'Heavily Played'], ['DMG', 'Damaged']];
const LANGS = [['en', 'English'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['it', 'Italian'], ['pt', 'Portuguese'],
  ['ja', 'Japanese'], ['ko', 'Korean'], ['ru', 'Russian'], ['zhs', 'Chinese (Simplified)'], ['zht', 'Chinese (Traditional)']];
const condOf = (e) => (CONDITIONS.some(([k]) => k === e?.cond) ? e.cond : 'NM');
const langOf = (e) => (LANGS.some(([k]) => k === e?.lang) ? e.lang : 'en');
/** What a new collection copy is when nothing says otherwise: Settings → New copies. */
const newCopy = () => ({ cond: condOf(state.settings), lang: langOf(state.settings) });
/** The collection entry for one kind of copy. With `copy` ({ cond, lang }) only that exact kind;
    without it (an older caller that only knows the printing and finish), the Near Mint English one
    first, else any copy of that printing and finish. */
function collectionEntry(cardId, foil, copy) {
  const same = (x) => x.cardId === cardId && !!x.foil === !!foil;
  if (copy) return state.collection.find((x) => same(x) && condOf(x) === condOf(copy) && langOf(x) === langOf(copy));
  return state.collection.find((x) => same(x) && condOf(x) === 'NM' && langOf(x) === 'en') || state.collection.find(same);
}

function addTo(dest, cardId, foil, qty = 1, board = 'main', copy = null) {
  if (dest === 'collection') {
    const kind = { cond: condOf(copy || newCopy()), lang: langOf(copy || newCopy()) };
    const e = collectionEntry(cardId, foil, kind);
    if (e) e.qty += qty; else state.collection.push({ cardId, foil: !!foil, qty, added: Date.now(), ...kind });
  } else {
    const d = state.decks.find((x) => x.id === dest); if (!d) return;
    const e = d.cards.find((x) => x.cardId === cardId && !!x.foil === !!foil && x.board === board);
    if (e) e.qty += qty; else d.cards.push({ cardId, foil: !!foil, qty, board, added: Date.now() });
  }
  save();
}
/** Take copies out of the collection or a deck. Returns true when one was removed, false when there was
    nothing to remove (no such deck, or no matching entry). */
function removeFrom(dest, cardId, foil, qty = 1, board = 'main', copy = null) {
  const list = dest === 'collection' ? state.collection : state.decks.find((x) => x.id === dest)?.cards;
  if (!list) return false;
  // a collection copy is one condition + language (exact when `copy` is given, see collectionEntry)
  const i = dest === 'collection' ? list.indexOf(collectionEntry(cardId, foil, copy))
    : list.findIndex((x) => x.cardId === cardId && !!x.foil === !!foil && x.board === board);
  if (i < 0) return false;
  list[i].qty -= qty;
  if (list[i].qty <= 0) list.splice(i, 1); // the last copy goes: the entry (and its trade count) goes with it
  else if (dest === 'collection' && (list[i].trade || 0) > list[i].qty) list[i].trade = list[i].qty; // never trade more than you own
  save();
  return true;
}
/** How many of one owned entry's copies are marked for trade (the trade binder). Clamped to 0..qty; 0 drops the key. */
function setTrade(cardId, foil, n, copy = null) {
  const e = collectionEntry(cardId, foil, copy);
  if (!e) return;
  const t = Math.max(0, Math.min(Math.round(Number(n) || 0), e.qty));
  if (t > 0) e.trade = t; else delete e.trade;
  save();
}

/** A scan happened: log it in recent, and add to the chosen destination. */
/** Settings → "When adding to a deck, also add to my collection": true when adding to dest should also add the
    same copies to the collection (a deck destination only; adding to the collection itself is unchanged). */
function alsoToCollection(dest) {
  return !!state.settings.alsoCollection && dest !== 'none' && dest !== 'collection' && state.decks.some((d) => d.id === dest);
}
function addScanned(card, { quiet, check } = /** @type {{ quiet?: boolean, check?: boolean }} */ ({})) {
  const foil = foilOn(), dest = state.settings.dest, also = alsoToCollection(dest);
  const entry = { cardId: card.id, foil, t: Date.now(), dest };
  if (check) entry.check = true; // the printing wasn't confirmed: listed under Check printings
  if (also) entry.alsoColl = true; // so Undo takes it out of the collection too
  // a scan into the collection remembers which copy it added (Settings → New copies), so Undo and Review
  // take out or change that copy and not another condition's
  const copy = dest === 'collection' || also ? newCopy() : null;
  if (copy) Object.assign(entry, copy);
  state.recent.unshift(entry); state.recent = state.recent.slice(0, 300);
  if (dest !== 'none') addTo(dest, card.id, foil, 1, 'main', copy);
  if (also) addTo('collection', card.id, foil, 1, 'main', copy);
  save(); renderRecent();
  const msg = dest === 'none' ? `${card.name} — ${money(unitPrice(card, foil))}` : `Added ${card.name} to ${destLabel(dest)}${also ? ' + Collection' : ''}`;
  if (!quiet || dest !== 'none') toast(msg, 'Undo', () => undoScan(entry));
}
function undoScan(entry) {
  // an entry already undone or cleared (an old toast's Undo after Review removed it) must not take out more copies
  const i = state.recent.indexOf(entry); if (i < 0) return;
  state.recent.splice(i, 1);
  // a destination that no longer had the copy when the scan was changed (destLost/collLost) isn't touched:
  // whatever is there now is the user's own copy, not this scan's
  const copy = scanCopy(entry);
  if (entry.dest !== 'none' && !entry.destLost) removeFrom(entry.dest, entry.cardId, entry.foil, 1, 'main', copy);
  if (entry.alsoColl && !entry.collLost) removeFrom('collection', entry.cardId, entry.foil, 1, 'main', copy);
  save(); renderAll();
}
/** The collection copy a recent scan added: its condition and language when it recorded them (release 19+);
    an older scan records none, so the Near Mint English copy is taken first (see collectionEntry). */
function scanCopy(entry) {
  return entry.cond || entry.lang ? { cond: condOf(entry), lang: langOf(entry) } : null;
}
/** Whether a printing comes in this finish (foil covers etched). A card with no finishes listed allows both. */
function hasFinish(card, foil) {
  const fin = card?.finishes;
  if (!fin || !fin.length) return true;
  return foil ? fin.some((f) => f === 'foil' || f === 'etched') : fin.includes('nonfoil');
}
/** Change a recent scan to another printing and/or finish, fixing the deck or collection it was added to:
    the old copy comes out and the new one goes in. A copy is only added where one was removed, so a card
    the user already moved or removed is never duplicated. Returns 'same' (nothing changed), 'moved' (every
    copy swapped) or 'recent-only' (a destination no longer had it, so only the recent entry changed). */
function changeScan(entry, { cardId = entry.cardId, foil = entry.foil } = {}) {
  if (!state.recent.includes(entry)) return 'gone'; // undone or cleared while a picker was open: change nothing
  // a printing only comes in the finishes it has: no foil → normal, foil/etched only → foil
  const card = state.cards[cardId];
  if (!hasFinish(card, foil) && hasFinish(card, !foil)) foil = !foil;
  if (cardId === entry.cardId && !!foil === !!entry.foil) return 'same';
  const oldId = entry.cardId, oldFoil = entry.foil;
  // the collection copy keeps its condition and language: only the printing or finish changes
  const scanned = scanCopy(entry);
  const swap = (dest) => {
    // the collection copy's trade count moves with it, so a swapped card stays in the trade binder
    const old = dest === 'collection' ? collectionEntry(oldId, oldFoil, scanned) : null;
    const copy = dest === 'collection' && old ? { cond: condOf(old), lang: langOf(old) } : scanned;
    const tradeBefore = old?.trade || 0;
    if (!removeFrom(dest, oldId, oldFoil, 1, 'main', scanned)) return false;
    addTo(dest, cardId, foil, 1, 'main', copy);
    const lost = tradeBefore - (old && state.collection.includes(old) ? old.trade || 0 : 0);
    if (lost > 0) {
      const now = collectionEntry(cardId, foil, copy);
      setTrade(cardId, foil, (now?.trade || 0) + lost, copy);
    }
    return true;
  };
  // each destination: true (swapped), false (it no longer had the copy, or its deck was deleted), null (none).
  // A destination that didn't have it is marked lost, so later changes and Remove leave whatever is there alone.
  const saved = entry.dest && entry.dest !== 'none';
  const deckOk = entry.dest === 'collection' || state.decks.some((d) => d.id === entry.dest);
  const inDest = saved ? (!entry.destLost && deckOk ? swap(entry.dest) : false) : null;
  const inColl = entry.alsoColl ? (!entry.collLost && swap('collection')) : null;
  if (inDest === false) entry.destLost = true;
  if (inColl === false) entry.collLost = true;
  if (cardId !== entry.cardId) delete entry.check; // a printing was picked: nothing left to check
  entry.cardId = cardId;
  entry.foil = !!foil;
  save(); renderAll();
  const results = [inDest, inColl].filter((r) => r !== null);
  if (results.every(Boolean)) return 'moved';
  if (!results.some(Boolean)) return 'recent-only';
  return inDest ? 'partial-collection' : 'partial-deck'; // one of deck/collection swapped, the other no longer had it
}

// ---------------------------------------------------------------- scan result (single)
function showResult(card, ocrText, check = false) {
  const foil = foilOn(), dest = state.settings.dest;
  const el = $('#scanResult');
  el.innerHTML = `<div class="result">
    <img src="${esc(card.thumb)}" alt="" data-open="${esc(card.id)}">
    <div class="info">
      <h3>${esc(card.name)}</h3>
      <div class="muted">${setSym(card)}${esc(card.set_name)} · #${esc(card.cn)} · ${esc(card.rarity)}</div>
      <div class="price">${money(unitPrice(card, foil))}${foil ? ' <span class="badge foil">FOIL</span>' : ''}</div>
      ${ocrText && norm(ocrText) !== norm(frontName(card.name)) ? `<div class="muted">Read as “${esc(ocrText)}”</div>` : ''}
      ${check ? '<div class="warn">Printing not confirmed — check it</div>' : ''}
      <div class="actions">
        <button class="btn primary small" id="resAdd">${dest === 'none' ? 'Keep in recent' : 'Add to ' + esc(destLabel(dest))}</button>
        <button class="btn small" id="resPrint">Other printing</button>
        <button class="btn small ghost" id="resNo">Wrong card</button>
      </div>
    </div></div>`;
  $('#resAdd').onclick = () => { addScanned(card, { check }); el.innerHTML = ''; };
  $('#resPrint').onclick = () => openCard(card.id, { afterAdd: () => (el.innerHTML = '') });
  $('#resNo').onclick = () => { el.innerHTML = ''; manualEntry(ocrText); };
}

function manualEntry(prefill = '') {
  showModal(`<h2>Find card</h2>
    <form id="manForm" class="row gap" autocomplete="off"><input type="search" id="manInput" class="grow" value="${esc(prefill)}" placeholder="Card name"><button class="btn primary">Go</button></form>
    <ul class="suggest" id="manSuggest"></ul>`);
  const inp = $('#manInput'); inp.focus();
  const go = async (name) => {
    inp._acCancel?.();
    try { const c = await sf('/cards/named?fuzzy=' + encodeURIComponent(name)); hideModal(); showResult(cache(c), ''); }
    catch { toast('No card found for "' + name + '"'); }
  };
  attachAutocomplete(inp, $('#manSuggest'), go);
  $('#manForm').onsubmit = (e) => { e.preventDefault(); go(inp.value); };
}

// ---------------------------------------------------------------- set symbols (release 27)
const SYM_RARITIES = ['common', 'uncommon', 'rare', 'mythic'];
/** A printing's set symbol in its rarity color: Scryfall's set SVG used as a CSS mask over the color, so it
    shows as on the card. Promo sets Scryfall has no symbol for simply show nothing. '' without a set code. */
function setSym(card) {
  const code = String(card?.set || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!code) return '';
  const r = SYM_RARITIES.includes(card.rarity) ? card.rarity : 'special';
  return `<i class="set-sym r-${r}" style="--sym:url(https://svgs.scryfall.io/sets/${code}.svg)" title="${esc(card.set_name || code.toUpperCase())} · ${esc(card.rarity || '')}" aria-hidden="true"></i>`;
}

// ---------------------------------------------------------------- recent list
function cardRow(entry, { qtyControls, extra = '', sub = '' } = /** @type {{ qtyControls?: boolean, extra?: string, sub?: string }} */ ({})) {
  const c = state.cards[entry.cardId];
  if (!c) return '';
  const unit = unitPrice(c, entry.foil), qty = Number(entry.qty ?? 1) || 0;
  return `<li data-id="${esc(c.id)}">
    <img src="${esc(c.thumb)}" alt="" loading="lazy" data-open="${esc(c.id)}">
    <div class="meta" data-open="${esc(c.id)}">
      <div class="n">${esc(c.name)}${entry.foil ? '<span class="badge foil">FOIL</span>' : ''}${extra}</div>
      <div class="s">${setSym(c)}${esc(c.set.toUpperCase())} #${esc(c.cn)} · ${esc(c.set_name)}${sub}</div>
    </div>
    ${qtyControls ? `<div class="qty"><button data-q="-1">−</button><b>${qty | 0}</b><button data-q="1">+</button></div>` : ''}
    <div class="p"><b>${money(unit * qty)}</b>${qty > 1 ? `<span>${money(unit)} ea</span>` : ''}${changeHtml(c, entry.foil)}</div>
  </li>`;
}
/** "▲ $0.40" under a row price: the change since the last refresh, when there is one. */
function changeHtml(card, foil) {
  const ch = priceChange(card, foil);
  if (!ch) return '';
  const dir = ch > 0 ? 'up' : 'down', sym = ch > 0 ? '▲' : '▼';
  const at = card.prev.at ? ' on ' + new Date(card.prev.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
  return `<span class="chg ${dir}" title="was ${money(unitPrice({ prices: card.prev.prices }, foil))}${esc(at)}">${sym} ${money(Math.abs(ch))}</span>`;
}
function renderRecent() {
  const list = state.recent.filter((r) => state.cards[r.cardId]);
  const total = list.reduce((s, r) => s + unitPrice(state.cards[r.cardId], r.foil), 0);
  $('#recentTotal').textContent = list.length ? `${list.length} · ${money(total)}` : '';
  const checks = list.filter((r) => r.check).length;
  $('#checkBtn').textContent = `Check printings (${checks})`;
  $('#checkBtn').classList.toggle('hidden', !checks);
  $('#recentList').innerHTML = list.length
    ? list.slice(0, 100).map((r) => cardRow(r, { sub: r.dest && r.dest !== 'none' ? ' · → ' + esc(destLabel(r.dest)) : '',
      extra: r.check ? ' <span class="badge check" title="Printing not confirmed">check</span>' : '' })).join('')
    : `<li class="empty">Scanned cards show up here with their prices.</li>`;
}

// ---------------------------------------------------------------- review scans
/** The Review scans screen (modal): the newest 50 cached scans, each fixable in place — another printing,
    foil on or off, or remove (which undoes the scan, copies and all). Each button's data-i points into the
    entries captured when the list was drawn, not into state.recent, so a scan added meanwhile (auto-scan, an
    Undo) can't shift a button onto another card; an entry no longer in recent is ignored. */
let reviewChecks = false; // the Review screen is showing only the scans to check (Check printings)
function openScanReview({ checks = reviewChecks } = {}) {
  ++modalSeq; // stops a printing list still loading from the picker this list replaces
  reviewChecks = checks;
  const rows = state.recent.filter((entry) => state.cards[entry.cardId] && (!checks || entry.check)).slice(0, checks ? 300 : 50)
    .map((entry, i) => ({ entry, i }));
  showModal(checks ? `<h2>Check printings</h2>
    <p class="muted">The scanner couldn’t confirm these printings. Tap Printing to pick the right one (the old copy is swapped for it), or Keep if it’s right.</p>
    <ul class="cards">${rows.map(reviewRowHtml).join('')}</ul>
    ${rows.length ? '' : '<p class="empty">All checked.</p>'}` : `<h2>Review scans</h2>
    <ul class="cards">${rows.map(reviewRowHtml).join('')}</ul>
    ${rows.length ? '' : '<p class="empty">No recent scans to review.</p>'}`);
  const at = (b) => { const e = rows[Number(b.dataset.i)]?.entry; return e && state.recent.includes(e) ? e : null; };
  $$('[data-rev-keep]').forEach((b) => (b.onclick = () => {
    const entry = at(b); if (!entry) return;
    delete entry.check; save(); renderRecent();
    openScanReview();
  }));
  $$('[data-rev-print]').forEach((b) => (b.onclick = () => { const entry = at(b); return entry ? openReviewPrinting(entry) : undefined; }));
  $$('[data-rev-foil]').forEach((b) => (b.onclick = () => {
    const entry = at(b); if (!entry) return;
    const foil = !entry.foil, r = changeScan(entry, { foil });
    scanChangeToast(r, entry, `Now ${foil ? 'foil' : 'normal'}`);
    openScanReview();
  }));
  $$('[data-rev-remove]').forEach((b) => (b.onclick = () => {
    const entry = at(b); if (!entry) return;
    const name = state.cards[entry.cardId]?.name || 'the scan';
    undoScan(entry);
    toast(`Removed ${name}`);
    openScanReview();
  }));
}
/** One review row: the card like a recent row, plus where the scan went and the three fix buttons wrapped
    under the info. The row doesn't open the card popup: that would replace the review list with no way back. */
function reviewRowHtml({ entry, i }) {
  const c = state.cards[entry.cardId], foil = !!entry.foil;
  // the toggle works when the other finish exists, or when the current one doesn't (a scan marked foil by mistake)
  const canToggle = hasFinish(c, !foil) || !hasFinish(c, foil);
  const gone = entry.dest && entry.dest !== 'none' && entry.dest !== 'collection' && !state.decks.some((d) => d.id === entry.dest);
  const coll = entry.alsoColl && !entry.collLost ? ' + Collection' : '';
  const dest = gone ? ' · its deck was deleted'
    : entry.destLost ? ` · no longer in ${esc(destLabel(entry.dest))}${coll ? ` → Collection` : ''}`
    : entry.dest && entry.dest !== 'none' ? ` → ${esc(destLabel(entry.dest))}${coll}` : ' · not saved';
  return `<li class="rev">
    <img src="${esc(c.thumb)}" alt="" loading="lazy">
    <div class="meta">
      <div class="n">${esc(c.name)}${foil ? '<span class="badge foil">FOIL</span>' : ''}${entry.check ? ' <span class="badge check">check</span>' : ''}</div>
      <div class="s">${setSym(c)}${esc(c.set.toUpperCase())} #${esc(c.cn)} · ${money(unitPrice(c, foil))}${dest}</div>
    </div>
    <div class="rev-actions">
      <button class="btn small ghost" data-rev-print data-i="${i}">Printing</button>
      ${entry.check ? `<button class="btn small ghost" data-rev-keep data-i="${i}">Keep</button>` : ''}
      <button class="btn small ghost" data-rev-foil data-i="${i}"${canToggle ? '' : ' disabled'}>${foil ? 'Normal' : 'Foil'}</button>
      <button class="btn small ghost danger" data-rev-remove data-i="${i}">Remove</button>
    </div>
  </li>`;
}
/** "Printing" on a review row: pick another printing in the modal (the same picker as the card popup), then
    go back to the list. */
async function openReviewPrinting(entry) {
  let c = state.cards[entry.cardId];
  if (!c) return openScanReview();
  if (!c.prints_uri) { // cached before its printings loaded: fetch the full card once
    const my = ++modalSeq;
    showModal('<p class="muted">Loading…</p>');
    try { c = cache(await sf('/cards/' + encodeURIComponent(entry.cardId))); }
    catch { if (my === modalSeq) { toast('Couldn’t load the card'); openScanReview(); } return; }
    if (my !== modalSeq) return;
  }
  showModal(`<h2>Change printing — ${esc(c.name)}</h2>
    <div class="print-big"><img id="printBigImg" src="${esc(c.img)}" alt="">
      <div class="muted" id="printBigCap">Now: ${printCaption(c)}</div>
      <button class="btn primary small hidden" id="printUse">Use this printing</button></div>
    <p class="muted print-hint">Tap a printing below to compare it with your card.</p>
    <div class="print-thumbs" id="printThumbs"></div>
    <label class="field"><span>Printing <small class="muted" id="printCount"></small></span>
      <input type="search" id="printFilter" placeholder="Find: set name, code, number or year" autocomplete="off" enterkeyhint="search">
      <select id="printSel"><option value="${esc(c.id)}">${esc(c.set_name)} (${esc(c.set.toUpperCase())}) #${esc(c.cn)}</option></select></label>
    <button class="btn" style="margin-top:12px" id="revPrintBack">Back</button>`);
  $('#revPrintBack').onclick = () => openScanReview();
  // a thumbnail only previews (big image + caption); "Use this printing" picks it, like the list does
  $('#printThumbs').onclick = (e) => {
    const b = /** @type {HTMLElement} */ (/** @type {HTMLElement} */ (e.target).closest('[data-pt]')), p = b && state.cards[b.dataset.pt];
    if (!p) return;
    $('#printBigImg').src = p.img || p.thumb;
    $('#printBigCap').innerHTML = (p.id === entry.cardId ? 'Now: ' : '') + printCaption(p);
    $('#printUse').dataset.id = p.id;
    $('#printUse').classList.toggle('hidden', p.id === entry.cardId && !entry.check);
    $('#printUse').textContent = p.id === entry.cardId ? 'Keep this printing' : 'Use this printing';
    $$('#printThumbs [data-pt]').forEach((x) => x.classList.toggle('on', x === b));
  };
  const pick = (id) => {
    if (id === entry.cardId && entry.check) { delete entry.check; save(); renderRecent(); toast('Kept this printing'); return openScanReview(); }
    const r = changeScan(entry, { cardId: id });
    const p = state.cards[id];
    scanChangeToast(r, entry, `Changed to ${p ? `${p.set_name} (${p.set.toUpperCase()}) #${p.cn}` : 'another printing'}`);
    openScanReview();
  };
  $('#printUse').onclick = () => { const id = $('#printUse').dataset.id; if (id) pick(id); };
  await wirePrintingPicker(c, ++modalSeq, { onPick: pick });
}
/** "<symbol> Set name (SET) #12 · 2020 · $1.50" for the printing preview. */
function printCaption(p) {
  const pr = p.prices?.usd ? money(p.prices.usd) : p.prices?.usd_foil ? money(p.prices.usd_foil) + ' foil'
    : p.prices?.usd_etched ? money(p.prices.usd_etched) + ' etched' : 'no price';
  return `${setSym(p)}${esc(p.set_name)} (${esc(String(p.set || '').toUpperCase())}) #${esc(p.cn)} · ${pr}`;
}
/** The toast after a review change: what changed and where — or that the destination no longer had the
    copy, so only the recent entry moved. */
function scanChangeToast(r, entry, what) {
  if (r === 'same') return;
  if (r === 'gone') return toast('That scan was already undone — nothing changed');
  const deck = entry.dest !== 'collection' && entry.dest !== 'none' && state.decks.find((d) => d.id === entry.dest);
  const where = entry.dest === 'none' ? 'recent scans' : entry.dest === 'collection' || deck ? destLabel(entry.dest) : null;
  if (r === 'partial-collection') return toast(`${what} in ${where} — the collection no longer had its copy`);
  if (r === 'partial-deck') return toast(`${what} in Collection — ${where ? `${where} no longer had it` : 'its deck was deleted'}`);
  toast(r === 'moved'
    ? `${what} in ${where}${entry.alsoColl ? ' + Collection' : ''}`
    : where ? `Changed in recent scans only — it wasn’t in ${where} any more` : 'Changed in recent scans only — its deck was deleted');
}

// ---------------------------------------------------------------- search
let searchNext = null;
let searchCards = []; // cards shown by the current search (every fetched page)
let searchSeq = 0;    // bumped by each new search so late responses from an older one are ignored
function attachAutocomplete(input, listEl, onPick) {
  let t, seq = 0;
  input._acCancel = () => { clearTimeout(t); seq++; listEl.innerHTML = ''; };
  input.addEventListener('input', () => {
    clearTimeout(t);
    const q = input.value.trim();
    if (q.length < 2 || /[:<>=]/.test(q)) { listEl.innerHTML = ''; return; }
    t = setTimeout(async () => {
      const my = ++seq;
      try {
        const r = await sf('/cards/autocomplete?q=' + encodeURIComponent(q));
        if (my !== seq) return;
        listEl.innerHTML = r.data.slice(0, 8).map((n) => `<li>${esc(n)}</li>`).join('');
        $$('li', listEl).forEach((li) => (li.onclick = () => { input.value = li.textContent; listEl.innerHTML = ''; onPick(li.textContent); }));
      } catch {}
    }, 220);
  });
}
async function runSearch(q, append = false) {
  const res = $('#searchResults');
  $('#searchInput')._acCancel?.();
  if (!append) { res.innerHTML = '<p class="muted">Searching…</p>'; searchNext = null; searchCards = []; }
  const my = append ? searchSeq : ++searchSeq; // later pages belong to the search that started them
  try {
    const r = await sf(append ? searchNext : '/cards/search?unique=cards&order=name&q=' + encodeURIComponent(q));
    if (my !== searchSeq) return; // a newer search started: drop this response
    if (!append) {
      const nq = norm(q), rank = (c) => (norm(c.name) === nq ? 0 : norm(c.name).startsWith(nq) ? 1 : 2);
      r.data.sort((a, b) => rank(a) - rank(b));
    }
    r.data.forEach(cache);
    searchCards.push(...r.data.map((c) => state.cards[c.id]));
    renderSearchResults();
    searchNext = r.has_more ? r.next_page : null;
    $('#moreBtn').classList.toggle('hidden', !searchNext);
    $('#searchHint').classList.add('hidden');
  } catch (e) {
    if (my !== searchSeq) return;
    res.innerHTML = `<p class="empty">${e.status === 404 ? 'No cards found.' : esc(e.message)}</p>`;
    $('#moreBtn').classList.add('hidden');
  }
}
/** oracle_id -> owned copies (any printing), in one pass over the collection. */
function ownedByOracle() {
  const owned = new Map();
  state.collection.forEach((e) => {
    const c = state.cards[e.cardId];
    if (c) owned.set(c.oracle_id, (owned.get(c.oracle_id) || 0) + (Number(e.qty) || 0));
  });
  return owned;
}
function renderSearchResults() {
  const res = $('#searchResults');
  const owned = ownedByOracle();
  const shown = state.settings.searchOwned ? searchCards.filter((c) => owned.get(c.oracle_id)) : searchCards;
  res.innerHTML = shown.map((c) => {
    const have = owned.get(c.oracle_id) || 0;
    return `<div class="gc" data-open="${esc(c.id)}"><img src="${esc(c.thumb)}" alt="${esc(c.name)}" loading="lazy"><div>${esc(c.name)}</div>${have ? `<div class="own">own ${have}</div>` : ''}<div class="gp">${unitPrice(c) ? money(unitPrice(c)) : '—'}</div></div>`;
  }).join('');
  if (!shown.length && searchCards.length) res.innerHTML = '<p class="empty">None of these results are in your collection.</p>';
}

/** This printing's copies in the collection, in a steady order: normal before foil, then by condition and language. */
function copiesOf(cardId) {
  const rank = (e) => CONDITIONS.findIndex(([k]) => k === condOf(e)) * 100 + LANGS.findIndex(([k]) => k === langOf(e));
  return state.collection.filter((x) => x.cardId === cardId).sort((a, b) => (Number(!!a.foil) - Number(!!b.foil)) || rank(a) - rank(b));
}
// short: just the code (NM, LP…), for the narrow Your copies rows
const condOptions = (sel, short = false) => CONDITIONS.map(([k, label]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${short ? k : `${k} — ${label}`}</option>`).join('');
const langOptions = (sel) => LANGS.map(([k, label]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${label}</option>`).join('');
/** The "Your copies" block in a card popup: one row per owned copy kind of this exact printing (finish,
    condition, language), each with its condition and language and how many are for trade. Empty when you
    own none. Rows are numbered (data-i) into copiesOf(c.id) as drawn. */
function tradeHtml(c) {
  const rows = copiesOf(c.id);
  if (!rows.length) return '';
  return `<div class="trade-block" id="copiesBlock"><h3>Your copies</h3>${rows.map((e, i) => `<div class="trade-row copy-row">
    <div class="copy-head"><span>${e.foil ? 'Foil' : 'Normal'}</span><span class="muted">own ${Number(e.qty) || 0}</span></div>
    <div class="copy-kind">
      <select data-copy-cond data-i="${i}" aria-label="Condition">${condOptions(condOf(e), true)}</select>
      <select data-copy-lang data-i="${i}" aria-label="Language">${langOptions(langOf(e))}</select>
    </div>
    <div class="copy-trade"><span class="muted">For trade</span>
      <div class="qty"><button data-trade="-1" data-i="${i}">−</button><b>${Number(e.trade) || 0}</b><button data-trade="1" data-i="${i}">+</button></div></div>
  </div>`).join('')}</div>`;
}
/** Change one collection copy's condition and/or language. When you already own a copy of that kind, the two
    become one entry (quantities add up, trade counts too, never more than owned). Recent scans that added this
    copy follow it, so Undo and Review still find it. */
function setCopyKind(e, cond, lang) {
  if (!state.collection.includes(e)) return;
  const kind = { cond: condOf({ cond }), lang: langOf({ lang }) };
  const was = { cond: condOf(e), lang: langOf(e) };
  if (was.cond === kind.cond && was.lang === kind.lang) return;
  const other = collectionEntry(e.cardId, e.foil, kind);
  if (other && other !== e) {
    other.qty += e.qty;
    if (e.added && (!other.added || e.added < other.added)) other.added = e.added; // keep the earlier "added" date
    const t = (other.trade || 0) + (e.trade || 0);
    if (t > 0) other.trade = Math.min(t, other.qty);
    state.collection.splice(state.collection.indexOf(e), 1);
  } else Object.assign(e, kind);
  state.recent.forEach((r) => {
    if (r.cardId === e.cardId && !!r.foil === !!e.foil && r.cond && condOf(r) === was.cond && langOf(r) === was.lang) Object.assign(r, kind);
  });
  save(); renderAll();
}
/** Wire the "Your copies" block of the card popup for card c (and redraw it in place after a change). */
function wireCopies(c) {
  const rows = copiesOf(c.id);
  const redraw = () => {
    const block = $('#copiesBlock');
    if (block) { block.outerHTML = tradeHtml(c) || '<div id="copiesBlock"></div>'; wireCopies(c); }
  };
  $$('#copiesBlock [data-trade]').forEach((b) => (b.onclick = () => {
    const e = rows[Number(b.dataset.i)];
    if (!e || !state.collection.includes(e)) return;
    setTrade(c.id, e.foil, (e.trade || 0) + Number(b.dataset.trade), e);
    b.parentElement.querySelector('b').textContent = e.trade || 0;
    renderAll();
  }));
  $$('#copiesBlock [data-copy-cond], #copiesBlock [data-copy-lang]').forEach((s) => (s.onchange = () => {
    const e = rows[Number(s.dataset.i)];
    if (!e) return;
    const row = s.closest('.copy-row');
    setCopyKind(e, row.querySelector('[data-copy-cond]').value, row.querySelector('[data-copy-lang]').value);
    redraw();
  }));
}

// ---------------------------------------------------------------- card detail
async function openCard(cardId, { afterAdd, defaultDest, printFilter } = /** @type {{ afterAdd?: Function, defaultDest?: string, printFilter?: string }} */ ({})) {
  const my = ++modalSeq; // a newer openCard or closing the popup makes this load stale
  let c = state.cards[cardId];
  showModal(`<p class="muted">Loading…</p>`);
  let full;
  try { full = await sf('/cards/' + encodeURIComponent(cardId)); c = cache(full); }
  catch { if (my !== modalSeq) return; if (!c) return showModal('<p>Could not load card.</p>'); }
  if (my !== modalSeq) return;
  const faces = full?.card_faces && !full.oracle_text ? full.card_faces : [full || {}];
  const oracle = faces.map((f) => [f.name && faces.length > 1 ? f.name + ' ' + (f.mana_cost || '') : '', f.type_line, f.oracle_text].filter(Boolean).join('\n')).join('\n\n');
  const owned = state.collection.filter((e) => state.cards[e.cardId]?.oracle_id === c.oracle_id).reduce((s, e) => s + e.qty, 0);
  const dest0 = defaultDest || (state.settings.dest === 'none' ? 'collection' : state.settings.dest);
  const hasFoil = c.finishes.includes('foil') || c.finishes.includes('etched');
  const hasNon = c.finishes.includes('nonfoil');
  showModal(`
    <h2>${esc(c.name)}</h2>
    <div class="muted" style="margin-bottom:8px">${esc(c.mana)} ${esc(c.type)}</div>
    <img class="detail-img" src="${esc(c.img)}" alt="">
    <div class="prices">
      <div class="stat hl"><b>${c.prices.usd ? money(c.prices.usd) : '—'}</b><span>Normal</span></div>
      <div class="stat hl"><b>${c.prices.usd_foil || c.prices.usd_etched ? money(c.prices.usd_foil || c.prices.usd_etched) : '—'}</b><span>Foil</span></div>
      <div class="stat"><b>${owned}</b><span>You own</span></div>
    </div>
    ${tradeHtml(c)}
    ${decksHtml(c)}
    <label class="field"><span>Printing <small class="muted" id="printCount"></small></span>
      <input type="search" id="printFilter" placeholder="Find: set name, code, number or year" autocomplete="off" enterkeyhint="search">
      <select id="printSel"><option value="${esc(c.id)}">${esc(c.set_name)} (${esc(c.set.toUpperCase())}) #${esc(c.cn)}</option></select></label>
    <div class="form-grid">
      <label class="field full"><span>Add to</span><select id="addDest">${destOptions(dest0, { includeNone: false })}</select></label>
      <label class="field"><span>Quantity</span><input type="number" id="addQty" value="1" min="1" inputmode="numeric"></label>
      <label class="field"><span>Board</span><select id="addBoard"><option value="main">Main</option><option value="side">Sideboard</option><option value="commander">Commander</option><option value="maybe">Maybe</option></select></label>
      <label class="field copy-field"><span>Condition</span><select id="addCond">${condOptions(newCopy().cond)}</select></label>
      <label class="field copy-field"><span>Language</span><select id="addLang">${langOptions(newCopy().lang)}</select></label>
      <label class="toggle full"><input type="checkbox" id="addFoil" ${(foilOn() && hasFoil) || !hasNon ? 'checked' : ''} ${!hasFoil || !hasNon ? 'disabled' : ''}> Foil</label>
    </div>
    <button class="btn primary big" style="width:100%" id="addBtn">Add</button>
    ${oracle.trim() ? `<p class="oracle">${esc(oracle)}</p>` : ''}
    <p class="center"><a class="muted" href="${esc(c.uri)}" target="_blank" rel="noopener">View on Scryfall ↗</a></p>`);
  const boardSel = $('#addBoard'), destSel = $('#addDest');
  // board is for decks; condition and language are for collection copies (the collection itself, or a deck
  // when "also add to my collection" is on)
  const syncBoard = () => {
    boardSel.disabled = destSel.value === 'collection';
    const coll = destSel.value === 'collection' || alsoToCollection(destSel.value);
    $$('.copy-field').forEach((f) => f.classList.toggle('hidden', !coll));
  };
  syncBoard();
  destSel.onchange = () => handleNewDeckOption(destSel, (id) => { destSel.innerHTML = destOptions(id || 'collection', { includeNone: false }); syncBoard(); });
  $('#addBtn').onclick = () => {
    if (!$('#printSel').value) return toast('Pick a printing from the list first');
    const id = $('#printSel').value, qty = Math.max(1, parseInt($('#addQty').value) || 1);
    const foil = $('#addFoil').checked, dest = destSel.value;
    const copy = { cond: $('#addCond').value, lang: $('#addLang').value };
    addTo(dest, id, foil, qty, boardSel.value, copy);
    const also = alsoToCollection(dest);
    if (also) addTo('collection', id, foil, qty, 'main', copy);
    hideModal(); toast(`Added ${qty}× ${state.cards[id].name} to ${destLabel(dest)}${also ? ' + Collection' : ''}`);
    renderAll(); afterAdd && afterAdd();
  };
  // Your copies: condition / language selects and for-trade steppers, updated in place (the popup stays open)
  wireCopies(c);
  // picking a printing reopens the popup on it; the filter text carries over so you can compare the next one
  await wirePrintingPicker(c, my, {
    initialFilter: printFilter,
    onPick: (id) => openCard(id, { afterAdd, defaultDest: destSel.value, printFilter: $('#printFilter').value }),
  });
}

/** Load and wire the printing picker — #printFilter + #printSel — in whatever modal is showing: the same
    session cache (printsCache), the same load-every-page loop, the same staleness check against `my` (a
    newer modal load makes this one stale) and the same debounced filter. `onPick(id)` runs when the user
    picks a printing (a non-empty value). */
async function wirePrintingPicker(c, my, { initialFilter, onPick } = /** @type {{ initialFilter?: string, onPick?: (id: string) => void }} */ ({})) {
  if (!c.prints_uri) return;
  // load printings: every page (basic lands have over a thousand), redrawing the list as pages arrive.
  // A complete list is kept for the session per card, so picking another printing doesn't load it all again.
  const key = c.oracle_id || c.id, cached = printsCache.get(key);
  const entry = cached || { list: [], done: false, failed: false };
  let timer;
  const draw = () => { if (my === modalSeq && $('#printSel') && $('#printFilter')) renderPrintings(entry, c.id); };
  $('#printSel').onchange = () => { const id = $('#printSel').value; if (id) onPick && onPick(id); };
  if (initialFilter) $('#printFilter').value = initialFilter;
  $('#printFilter').oninput = () => { clearTimeout(timer); timer = setTimeout(draw, 120); }; // not every keystroke
  draw();
  if (cached) return;
  try {
    let url = c.prints_uri;
    while (url && entry.list.length < 3000) {
      const r = await sf(url); if (my !== modalSeq) return; // popup closed or replaced: stop loading
      // hide digital-only versions, but always keep the one currently shown
      entry.list.push(...r.data.filter((p) => !p.digital || p.id === c.id)); url = r.has_more ? r.next_page : null;
      // cache new printings only: overwriting a cached card here would skip price-change tracking (cache())
      r.data.forEach((p) => { if (!state.cards[p.id]) state.cards[p.id] = slim(p); });
      draw();
    }
    entry.done = true; printsCache.set(key, entry);
    save();
  } catch { entry.failed = true; }
  draw();
}
const printsCache = new Map(); // oracle_id -> { list, done } of a card's printings, complete lists only, per session
/** Does a printing match every word of the filter? Words are matched against its set name and set code;
    a number must be the collector number or the year exactly ("onslaught", "ons 347", "#347", "2002"). */
function printMatches(p, q) {
  const text = `${p.set_name} ${p.set}`.toLowerCase(), cn = String(p.collector_number || '').toLowerCase().replace(/^0+/, '');
  const year = (p.released_at || '').slice(0, 4);
  return String(q).toLowerCase().split(/\s+/).map((w) => w.replace(/^#/, '')).filter(Boolean)
    .every((w) => (/^\d+$/.test(w) ? w.replace(/^0+/, '') === cn || w === year : text.includes(w)));
}
/** Fill the printing list from the loaded printings, filtered by #printFilter. The printing shown in the popup
    stays selected until you pick another: while pages load it's kept at the top even if not loaded yet, and
    when a filter hides it a "pick one" row is selected, so the popup never shows one printing and adds another. */
function renderPrintings(entry, currentId) {
  const sel = $('#printSel'), q = ($('#printFilter').value || '').trim();
  if (typeof document !== 'undefined' && document.activeElement === sel) return; // the list is open: don't yank it
  const list = entry.list, shown = q ? list.filter((p) => printMatches(p, q)) : list;
  const opt = (p) => {
    const s = state.cards[p.id]; if (!s) return '';
    const pr = s.prices.usd ? money(s.prices.usd) : s.prices.usd_foil ? money(s.prices.usd_foil) + ' foil' : 'no price';
    const year = (p.released_at || '').slice(0, 4);
    return `<option value="${esc(p.id)}" ${p.id === currentId ? 'selected' : ''}>${esc(s.set_name)} (${esc(s.set.toUpperCase())}) #${esc(s.cn)}${year ? ' · ' + esc(year) : ''} — ${pr}</option>`;
  };
  const loading = !entry.done && !entry.failed;
  let head = '';
  if (q && !shown.some((p) => p.id === currentId)) {
    head = `<option value="" selected disabled>${shown.length ? `Pick a printing (${shown.length} found)` : loading ? 'No match yet — still loading' : 'No printing matches'}</option>`;
  } else if (!q && !list.some((p) => p.id === currentId)) {
    head = opt({ id: currentId }); // the shown printing isn't on a loaded page yet: keep it selected
  }
  sel.innerHTML = head + shown.map(opt).join('');
  // the review picker's thumbnails: the first 60 shown (a filter narrows a long list, e.g. basic lands)
  const thumbs = $('#printThumbs');
  if (thumbs && typeof thumbs.onclick === 'function') {
    const previewed = $('#printUse')?.dataset?.id; // the printing being previewed keeps its highlight as pages load
    thumbs.innerHTML = shown.slice(0, 60).map((p) => {
      const s = state.cards[p.id]; if (!s) return '';
      const cls = [s.id === currentId ? 'current' : '', s.id === previewed ? 'on' : ''].filter(Boolean).join(' ');
      return `<button type="button" data-pt="${esc(s.id)}"${cls ? ` class="${cls}"` : ''}><img src="${esc(s.thumb)}" alt="" loading="lazy"><span>${setSym(s)}${esc(s.set.toUpperCase())} #${esc(s.cn)}</span></button>`;
    }).join('') + (shown.length > 60 ? `<span class="muted more">+${shown.length - 60} more — use Find</span>` : '');
  }
  const n = list.length, tail = loading ? ' — loading…' : entry.failed ? ' — couldn’t load them all' : '';
  const count = $('#printCount'); if (count) count.textContent = (q ? `${shown.length} of ${n}` : `${n} printing${n === 1 ? '' : 's'}`) + tail;
}

// ---------------------------------------------------------------- collection
function collectionTotals() {
  let cards = 0, value = 0, change = 0;
  const unique = new Set();
  state.collection.forEach((e) => { const c = state.cards[e.cardId]; if (!c) return; cards += e.qty; value += unitPrice(c, e.foil) * e.qty; change += priceChange(c, e.foil) * e.qty; unique.add(c.oracle_id); });
  return { cards, value, change, unique: unique.size };
}
/** Totals over the copies marked for trade: value, count and unique card identities. */
function tradeTotals() {
  let cards = 0, value = 0, change = 0;
  const unique = new Set();
  state.collection.forEach((e) => {
    const c = state.cards[e.cardId]; if (!c || !e.trade) return;
    cards += e.trade; value += unitPrice(c, e.foil) * e.trade; change += priceChange(c, e.foil) * e.trade; unique.add(c.oracle_id);
  });
  return { cards, value, change, unique: unique.size };
}
/** The trade binder's stat tiles: same shape as the collection's, over trade copies. */
function tradeStats(t) {
  return `<div class="stat hl"><b>${money(t.value)}</b><span>Trade value</span>${changeStat(t.change)}</div>
    <div class="stat"><b>${t.cards}</b><span>For trade</span></div><div class="stat"><b>${t.unique}</b><span>Unique</span></div>`;
}
/** Entries with copies marked for trade, sorted by name (one line each in the shareable list). */
function tradeEntries() {
  return state.collection.filter((e) => e.trade > 0 && state.cards[e.cardId])
    .sort((a, b) => state.cards[a.cardId].name.localeCompare(state.cards[b.cardId].name));
}
/** Shareable trade list: "2 Sol Ring (C21) 263 *F*" per line (Moxfield/Archidekt import format), then a total. */
function tradeText() {
  const line = (e) => `${e.trade} ${state.cards[e.cardId].name} (${state.cards[e.cardId].set.toUpperCase()}) ${state.cards[e.cardId].cn}${e.foil ? ' *F*' : ''}`;
  const sum = tradeEntries().reduce((s, e) => s + unitPrice(state.cards[e.cardId], e.foil) * e.trade, 0);
  return [...tradeEntries().map(line), '', `Total: ${money(sum)}`].join('\n');
}
function collectionStats(t) {
  return `<div class="stat hl"><b>${money(t.value)}</b><span>Total value</span>${changeStat(t.change)}</div>
    <div class="stat"><b>${t.cards}</b><span>Cards</span></div><div class="stat"><b>${t.unique}</b><span>Unique</span></div>`;
}
/** Extra change line for a value tile: the collection total or a deck's value. */
function changeStat(change) {
  change = Math.round(change * 100) / 100; // float sums like 0.1 + 0.2 - 0.3 leave a tiny residue: that's no change
  if (!change) return '';
  const dir = change > 0 ? 'up' : 'down', sym = change > 0 ? '▲' : '▼';
  return `<span class="chg ${dir}">${sym} ${money(Math.abs(change))}</span>`;
}
// ---------------------------------------------------------------- collection filters (release 18)
/** The Filters panel's choices, per session only — never saved, reset on reload. Changing the
    collection (scan, add, remove, import, restore) re-renders through renderAll, which re-applies
    them unchanged; filters only read, they never touch saved data. */
const collFilters = { colors: [], type: '', rarity: '', set: '', finish: '', cond: '', lang: '', min: '', max: '' };
const COLL_COLORS = [['W', 'W'], ['U', 'U'], ['B', 'B'], ['R', 'R'], ['G', 'G'], ['C', 'Colorless'], ['M', 'Multi']];
const COLL_TYPES = ['Creature', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Planeswalker', 'Land', 'Battle'];
const COLL_RARITIES = [['common', 'Common'], ['uncommon', 'Uncommon'], ['rare', 'Rare'], ['mythic', 'Mythic'], ['other', 'Other']];
const COLL_FINISHES = [['', 'Any'], ['foil', 'Foil'], ['normal', 'Normal']];
/** Sort ranks: the four rarities mythic → common, anything else (special, bonus) last; and the
    WUBRG colors. */
const RARITY_RANK = { mythic: 0, rare: 1, uncommon: 2, common: 3 };
const rarityRank = (r) => RARITY_RANK[r] ?? 4;
const COLOR_ORDER = ['W', 'U', 'B', 'R', 'G'];
/** A card's color sort rank: its first (only) color in WUBRG order; multicolor after the five,
    colorless last, an off-WUBRG color with the multicolors. */
const colorRank = (card) => {
  const colors = card?.colors || [];
  if (!colors.length) return COLOR_ORDER.length + 1; // colorless after multicolor
  if (colors.length > 1) return COLOR_ORDER.length;   // multicolor after the five
  const i = COLOR_ORDER.indexOf(colors[0]);
  return i === -1 ? COLOR_ORDER.length : i;
};
// ---------------------------------------------------------------- list sorting (release 25)
/** Card type sort: a card is the first of TYPE_PICK its front face has (an artifact creature is a
    creature, an artifact land a land), ranked in TYPE_RANK order; anything else last. */
const TYPE_PICK = ['Creature', 'Land', 'Planeswalker', 'Battle', 'Instant', 'Sorcery', 'Artifact', 'Enchantment'];
const TYPE_RANK = ['Creature', 'Planeswalker', 'Battle', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Land'];
const typeRank = (card) => {
  const front = String(card?.type || '').split(' // ')[0];
  const t = TYPE_PICK.find((x) => front.includes(x));
  return t ? TYPE_RANK.indexOf(t) : TYPE_RANK.length;
};
const TYPE_HEADS = ['Creatures', 'Planeswalkers', 'Battles', 'Instants', 'Sorceries', 'Artifacts', 'Enchantments', 'Lands', 'Other'];
/** Rows for the Card type sort, with a heading ("Creatures (12)") before each type group. rows: entries
    already sorted by type; C(e): the entry's card; row(e): its row HTML; n(e): the copies it counts. */
function withTypeHeads(rows, C, row, n) {
  const count = {};
  rows.forEach((e) => { const r = typeRank(C(e)); count[r] = (count[r] || 0) + (Number(n(e)) || 0); });
  let last = -1;
  return rows.map((e) => {
    const r = typeRank(C(e));
    const head = r === last ? '' : `<li class="type-head">${TYPE_HEADS[r]} (${count[r]})</li>`;
    last = r;
    return head + row(e);
  }).join('');
}
const SORT_LABELS = { recent: 'Newest', oldest: 'Oldest', name: 'Name', type: 'Card type', price: 'Price', change: 'Price change',
  cmc: 'Mana value', color: 'Color', rarity: 'Rarity', set: 'Set', qty: 'Quantity' };
const COLL_SORTS = ['recent', 'oldest', 'name', 'type', 'price', 'change', 'set', 'rarity', 'color', 'cmc', 'qty'];
const DECK_SORTS = ['name', 'type', 'recent', 'oldest', 'price', 'cmc', 'color', 'rarity', 'set'];
/** A sorted copy of collection or deck entries, for showing — the saved list and its order are never
    touched. C(e) is the entry's cached card. Newest / Oldest go by when the entry was added; entries
    saved without that time sort after the timed ones either way, in their saved order. */
function sortCards(list, sort, C) {
  const name = (a, b) => String(C(a).name).localeCompare(String(C(b).name));
  const time = (e) => Number(e.added) || 0;
  const untimed = (a, b) => (time(a) ? 0 : 1) - (time(b) ? 0 : 1);
  const cents = (e) => Math.round(Math.abs(priceChange(C(e), e.foil) * e.qty) * 100); // whole cents, so equal totals tie
  const by = {
    recent: (a, b) => untimed(a, b) || time(b) - time(a),
    oldest: (a, b) => untimed(a, b) || time(a) - time(b),
    name,
    type: (a, b) => typeRank(C(a)) - typeRank(C(b)) || name(a, b),
    price: (a, b) => unitPrice(C(b), b.foil) * b.qty - unitPrice(C(a), a.foil) * a.qty,
    change: (a, b) => cents(b) - cents(a) || name(a, b),
    set: (a, b) => String(C(a).set_name).localeCompare(String(C(b).set_name)) || String(C(a).cn).localeCompare(String(C(b).cn), undefined, { numeric: true }),
    rarity: (a, b) => rarityRank(C(a).rarity) - rarityRank(C(b).rarity) || name(a, b),
    color: (a, b) => colorRank(C(a)) - colorRank(C(b)) || name(a, b),
    cmc: (a, b) => (C(a).cmc || 0) - (C(b).cmc || 0) || name(a, b),
    qty: (a, b) => (Number(b.qty) || 0) - (Number(a.qty) || 0) || name(a, b),
  };
  return [...list].sort(by[sort] || by.recent);
}
// the sort picked for the collection and for decks: a per-device convenience, kept apart from the saved
// data (not in backups, never touches the collection or decks)
const SORT_KEY = 'mtgscan.sort';
const sortPicked = {}; // this session's picks, so a sort still applies when storage can't be written
function sortPrefs() {
  let p;
  try { p = JSON.parse(localStorage.getItem(SORT_KEY) || '{}'); } catch { p = null; }
  return { ...(p && typeof p === 'object' && !Array.isArray(p) ? p : {}), ...sortPicked };
}
/** The remembered sort for 'coll' or 'deck', when it is one of `allowed`; else `fallback`. */
function sortPref(view, allowed, fallback) {
  const v = sortPrefs()[view];
  return allowed.includes(v) ? v : fallback;
}
function setSortPref(view, value) {
  sortPicked[view] = value; // first, so a failed write below doesn't undo the choice
  try { localStorage.setItem(SORT_KEY, JSON.stringify({ ...sortPrefs(), [view]: value })); } catch {}
}
/** Does one collection entry pass every set filter? The color chips are any-of (C = colorless,
    M = two or more colors); type checks the front face's type line; "other" rarity is everything
    past the four; finish, set and the price range look at the entry itself (a foil entry prices
    at its foil price). Blank or non-number price bounds are no limit. */
function matchesCollFilters(entry, card, f = collFilters) {
  if (!card) return false;
  if (f.colors.length) {
    const colors = card.colors || [];
    const chip = (k) => (k === 'C' ? !colors.length : k === 'M' ? colors.length > 1 : colors.includes(k));
    if (!f.colors.some(chip)) return false;
  }
  if (f.type && !new RegExp(`\\b${f.type}\\b`).test(String(card.type || '').split(' // ')[0])) return false; // a whole word
  if (f.rarity) { // "other" = everything past the four (special, bonus)
    const other = !(card.rarity in RARITY_RANK);
    if (f.rarity === 'other' ? !other : card.rarity !== f.rarity) return false;
  }
  if (f.set && card.set !== f.set) return false;
  if (f.finish && (f.finish === 'foil') !== !!entry.foil) return false;
  if (f.cond && condOf(entry) !== f.cond) return false; // release 19: a copy's condition and language
  if (f.lang && langOf(entry) !== f.lang) return false;
  const price = unitPrice(card, entry.foil);
  const min = priceBound(f.min), max = priceBound(f.max);
  if ((min !== null || max !== null) && !price) return false; // no price: it can't be placed in a range
  if (min !== null && price < min) return false;
  if (max !== null && price > max) return false;
  return true;
}
/** A Min $ / Max $ box as a number, or null for no limit (blank or not a number). A comma decimal
    ("1,50", as some phones type it) reads as a point. */
function priceBound(v) {
  const t = String(v ?? '').trim().replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  return Number.isNaN(n) ? null : n;
}
/** How many of the seven filters are set (the color chips count as one) — the Filters label. */
function activeFilterCount(f = collFilters) {
  return (f.colors.length ? 1 : 0) + ['type', 'rarity', 'set', 'finish', 'cond', 'lang', 'min', 'max']
    .filter((k) => String(f[k] ?? '').trim() !== '').length; // a missing key is no filter
}
/** The Filters button: the active count rides in the label, the panel state in aria-expanded. */
function updateCollFiltersBtn() {
  const btn = $('#collFiltersBtn'), n = activeFilterCount();
  btn.textContent = n ? `Filters (${n})` : 'Filters';
  btn.setAttribute?.('aria-expanded', btn.ariaExpanded = String(!$('#collFilters').classList.contains('hidden')));
}
/** The Set select's options: every set in the collection by name, plus the chosen set when it has
    left the collection (kept until cleared, so results don't silently change). */
function collSetOptions(f = collFilters) {
  const sets = new Map(); // set code -> set name
  state.collection.forEach((e) => { const c = state.cards[e.cardId]; if (c && !sets.has(c.set)) sets.set(c.set, c.set_name); });
  if (f.set && !sets.has(f.set)) {
    const any = Object.values(state.cards).find((c) => c.set === f.set);
    sets.set(f.set, any ? any.set_name : f.set);
  }
  return '<option value="">Any set</option>' + [...sets.entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1])))
    .map(([code, name]) => `<option value="${esc(code)}"${f.set === code ? ' selected' : ''}>${esc(code.toUpperCase())} — ${esc(name)}</option>`).join('');
}
/** Fill the Filters panel: color chips in one wrapping row, the selects two per line, the price
    boxes side by side and Clear at the end. Rebuilt only when opened or cleared, so typing in a
    price box never loses focus. */
function renderCollFilters() {
  const f = collFilters;
  const sel = (on) => (on ? ' selected' : '');
  $('#collFilters').innerHTML = `
    <p class="muted filters-cap">Color identity</p>
    <div class="chips">${COLL_COLORS.map(([k, label]) => `<button type="button" class="chip${f.colors.includes(k) ? ' on' : ''}" data-color="${k}" aria-pressed="${f.colors.includes(k) ? 'true' : 'false'}">${label}</button>`).join('')}</div>
    <div class="form-grid">
      <label class="field"><span>Type</span><select id="fType"><option value="">Any type</option>${COLL_TYPES.map((t) => `<option value="${t}"${sel(f.type === t)}>${t}</option>`).join('')}</select></label>
      <label class="field"><span>Rarity</span><select id="fRarity"><option value="">Any rarity</option>${COLL_RARITIES.map(([k, label]) => `<option value="${k}"${sel(f.rarity === k)}>${label}</option>`).join('')}</select></label>
      <label class="field"><span>Set</span><select id="fSet">${collSetOptions()}</select></label>
      <label class="field"><span>Finish</span><select id="fFinish">${COLL_FINISHES.map(([k, label]) => `<option value="${k}"${sel(f.finish === k)}>${label}</option>`).join('')}</select></label>
      <label class="field"><span>Condition</span><select id="fCond"><option value="">Any condition</option>${CONDITIONS.map(([k, label]) => `<option value="${k}"${sel(f.cond === k)}>${k} — ${label}</option>`).join('')}</select></label>
      <label class="field"><span>Language</span><select id="fLang"><option value="">Any language</option>${LANGS.map(([k, label]) => `<option value="${k}"${sel(f.lang === k)}>${label}</option>`).join('')}</select></label>
      <label class="field"><span>Price</span><div class="row gap"><input type="text" class="grow" id="fMin" inputmode="decimal" placeholder="Min $" value="${esc(f.min)}"><input type="text" class="grow" id="fMax" inputmode="decimal" placeholder="Max $" value="${esc(f.max)}"></div></label>
      <button type="button" class="btn small ghost" id="fClear">Clear filters</button>
    </div>`;
  $$('#collFilters [data-color]').forEach((b) => (b.onclick = () => { // toggle the chip in place, no rebuild
    const k = b.dataset.color, pressed = !collFilters.colors.includes(k); // state decides, not the class
    collFilters.colors = pressed ? [...collFilters.colors, k] : collFilters.colors.filter((x) => x !== k);
    b.classList.toggle('on', pressed);
    b.setAttribute?.('aria-pressed', b.ariaPressed = pressed ? 'true' : 'false');
    renderCollection(); updateCollFiltersBtn();
  }));
  for (const [id, key] of [['#fType', 'type'], ['#fRarity', 'rarity'], ['#fSet', 'set'], ['#fFinish', 'finish'], ['#fCond', 'cond'], ['#fLang', 'lang']]) {
    $(id).onchange = (e) => { collFilters[key] = e.target.value; renderCollection(); updateCollFiltersBtn(); };
  }
  $('#fMin').oninput = (e) => { collFilters.min = e.target.value; renderCollection(); updateCollFiltersBtn(); };
  $('#fMax').oninput = (e) => { collFilters.max = e.target.value; renderCollection(); updateCollFiltersBtn(); };
  $('#fClear').onclick = () => {
    Object.assign(collFilters, { colors: [], type: '', rarity: '', set: '', finish: '', cond: '', lang: '', min: '', max: '' });
    renderCollFilters(); renderCollection(); updateCollFiltersBtn();
  };
}
function renderCollection() {
  const tradeOnly = !!state.settings.tradeOnly;
  $('#collStats').innerHTML = tradeOnly ? tradeStats(tradeTotals()) : collectionStats(collectionTotals()); // always the whole collection
  for (const id of ['#tradeCopy', '#tradeCsv']) $(id).classList.toggle('hidden', !tradeOnly); // trade sharing, only in trade view
  // the search box keeps digits (norm drops them): "c21" must find Commander 2021, not every set with a c
  const searchNorm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const f = searchNorm($('#collFilter').value), sort = $('#collSort').value;
  const C = (e) => state.cards[e.cardId];
  const inView = state.collection.filter((e) => C(e) && (!tradeOnly || e.trade > 0)); // before the text box and filters
  // name, type, set name or set code: each on its own, so a query can't match across two of them
  const text = (e) => !f || [C(e).name, C(e).type, C(e).set_name, C(e).set].some((v) => searchNorm(v).includes(f));
  const list = sortCards(inView.filter((e) => text(e) && matchesCollFilters(e, C(e))), sort, C);
  const ctx = sharedContext(); // once per render, not per row
  // the value of the shown copies: in trade view, the copies for trade (as the stats above count them)
  const shown = list.reduce((s, e) => s + unitPrice(C(e), e.foil) * (tradeOnly ? e.trade || 0 : e.qty), 0);
  // the open panel's Set list follows the collection (a scan or import can add a set); the rest isn't
  // rebuilt, so a price box being typed in keeps its focus
  if (!$('#collFilters').classList.contains('hidden') && $('#fSet')) $('#fSet').innerHTML = collSetOptions();
  // the summary sits above the list (a <p> can't live inside the <ul>), hidden when nothing filters
  const filtering = !!(f || activeFilterCount());
  // copies, not rows (two Sol Rings are 2), like the stats above; in trade view, the copies for trade
  const copies = (rows) => rows.reduce((s, e) => s + (Number(tradeOnly ? e.trade : e.qty) || 0), 0);
  $('#collShown').textContent = filtering ? `Showing ${copies(list)} of ${copies(inView)} · ${money(shown)}` : '';
  $('#collShown').classList.toggle('hidden', !filtering);
  const row = (e) => {
    const c = state.cards[e.cardId];
    const uses = c ? deckUses(c.oracle_id, ctx) : [];
    // the shared badge goes after the trade badge, on the same name line; its title lists the decks
    // condition and language badges only when they aren't the usual Near Mint / English, to keep rows short
    let extra = condOf(e) !== 'NM' ? ` <span class="badge cond" title="${esc(CONDITIONS.find(([k]) => k === condOf(e))[1])}">${condOf(e)}</span>` : '';
    if (langOf(e) !== 'en') extra += ` <span class="badge lang" title="${esc(LANGS.find(([k]) => k === langOf(e))[1])}">${langOf(e).toUpperCase()}</span>`;
    extra += e.trade > 0 ? ` <span class="badge trade" title="${e.trade} for trade">⇄ ${e.trade}</span>` : ''; // short, to fit at 375px
    if (uses.length && !isBasicLand(c.type)) extra += ` <span class="badge shared${sharedShortage(c.oracle_id, ctx).short > 0 ? ' short' : ''}" title="${esc(uses.map((u) => u.deck.name).join(', '))}">in ${uses.length} deck${uses.length === 1 ? '' : 's'}</span>`;
    // a badge by the name (like FOIL): the grey set line is truncated on phones and would hide it
    // data-cond / data-lang: the row's +/− change this copy, not another condition's
    return cardRow(e, { qtyControls: true, extra }).replace('<li ', `<li data-foil="${e.foil ? 1 : 0}" data-cond="${condOf(e)}" data-lang="${langOf(e)}" `);
  };
  const rows = sort === 'type' ? withTypeHeads(list, C, row, (e) => (tradeOnly ? e.trade : e.qty)) : list.map(row).join('');
  $('#collList').innerHTML = (list.length ? rows
    : `<li class="empty">${tradeOnly && !state.collection.some((e) => e.trade > 0) ? 'Nothing marked for trade yet. Open a card you own and set how many to trade.'
      : tradeOnly || state.collection.length ? 'Nothing matches.' : 'Your collection is empty. Scan cards with “Collection” selected, or add them from Search.'}</li>`);
}
// ---------------------------------------------------------------- set completion (release 20)
let setsPromise = null; // Scryfall's /sets data, fetched once per session (a failure is not cached: the next call retries)
/** Scryfall's /sets list, shared by the importer and the Sets screens: one fetch per session. */
function scryfallSets() {
  if (!setsPromise) setsPromise = sf('/sets').then((r) => r.data).catch((e) => { setsPromise = null; throw e; });
  return setsPromise;
}
/** Every set the collection has a cached card from: set code -> { name, cns (the distinct collector
    numbers owned — any finish, condition or language), copies (total copies) }. Collection entries
    whose card is not in the cache are skipped. Read off the collection at call time, never stored. */
function ownedBySet() {
  const by = new Map();
  state.collection.forEach((e) => {
    const c = state.cards[e.cardId];
    if (!c || !c.set) return;
    let s = by.get(c.set);
    if (!s) { s = { name: c.set_name || c.set, cns: new Set(), copies: 0 }; by.set(c.set, s); }
    if (c.cn !== undefined && c.cn !== null && String(c.cn) !== '') s.cns.add(String(c.cn)); // no number: can't count it
    s.copies += Number(e.qty) || 0;
  });
  return by;
}
/** Set completion rows for the owned sets: { code, name, have, total, pct, released }. total is the
    set's card_count from /sets (have itself when the set isn't in the list); have is the owned
    collector numbers, capped at total; pct is a whole percent, 0–100. Sorted: pct down, then name. */
function setProgress(owned, setsList) {
  const byCode = new Map((setsList || []).map((s) => [s.code, s]));
  const rows = [];
  owned.forEach((o, code) => {
    const s = byCode.get(code);
    const total = s ? Math.max(0, Math.round(Number(s.card_count) || 0)) : o.cns.size;
    const have = Math.min(o.cns.size, total);
    // rounded down, so 100% only when every card is owned (499 / 500 is 99%, not 100%)
    const pct = !total ? 0 : have >= total ? 100 : Math.min(99, Math.floor((have / total) * 100));
    rows.push({ code, name: s?.name || o.name, have, total, pct, released: s?.released_at || '' });
  });
  return rows.sort((a, b) => b.pct - a.pct || a.name.localeCompare(b.name));
}
let setSort = 'pct'; // the Sets list's sort: 'pct' (most complete), 'name' or 'released' (newest first) — session only
/** The Sets screen (modal): one row per owned set — name, code, have / total · pct% and a thin bar —
    sorted Most complete / Name / Newest. Tapping a row opens that set's detail. Counts come from the
    collection at open time, so reopening after adding cards shows the new numbers. */
async function openSetCompletion() {
  const my = ++modalSeq;
  const owned = ownedBySet();
  if (!owned.size) return showModal(`<h2>Set completion</h2><p class="empty">Add cards to your collection to see set completion.</p>`);
  showModal(`<h2>Set completion</h2><p class="muted">Loading sets…</p>`);
  let sets;
  try { sets = await scryfallSets(); }
  catch { if (my === modalSeq) setsLoadFailed(); return; }
  if (my !== modalSeq) return;
  renderSetRows(owned, sets, my);
}
/** /sets couldn't load: say so, and offer Retry (a failure isn't cached, so it refetches). */
function setsLoadFailed() {
  showModal(`<h2>Set completion</h2>
    <p class="empty">Couldn’t load the set list — check your connection.</p>
    <div class="center"><button class="btn primary" id="setsRetry">Retry</button></div>`);
  $('#setsRetry').onclick = () => openSetCompletion();
}
/** Draw the Sets list. Sorting only re-orders the loaded rows; /sets is never refetched. */
function renderSetRows(owned, sets, my) {
  if (my !== modalSeq) return;
  const rows = setProgress(owned, sets);
  if (setSort === 'name') rows.sort((a, b) => a.name.localeCompare(b.name));
  else if (setSort === 'released') rows.sort((a, b) => String(b.released).localeCompare(String(a.released)));
  const selected = (v) => (v === setSort ? ' selected' : '');
  showModal(`<h2>Set completion</h2>
    <label class="field"><span>Sort</span>
      <select id="setsSort">
        <option value="pct"${selected('pct')}>Most complete</option>
        <option value="name"${selected('name')}>Name</option>
        <option value="released"${selected('released')}>Newest</option>
      </select></label>
    <ul class="cards sets-list">${rows.map((r) => `<li><button class="set-row" data-set="${esc(r.code)}">
      <span class="sr-top"><span class="sr-name">${esc(r.name)} <span class="muted">${esc(r.code.toUpperCase())}</span></span>
        <span class="sr-count">${r.have} / ${r.total} · ${r.have && !r.pct ? '<1' : r.pct}%</span></span>
      <div class="bar"><span style="width:${r.pct}%"></span></div>
    </button></li>`).join('')}</ul>`);
  $('#setsSort').onchange = (e) => { setSort = e.target.value; renderSetRows(owned, sets, my); };
  $$('[data-set]').forEach((b) => (b.onclick = () => openSetDetail(b.dataset.set)));
}
/** One set's cards, every page, per session — in here, never in state.cards: a whole set must not be
    saved to the phone. `onpage(entry)` runs as each page arrives (a growing count); `stale()` stops the
    load. A partial or failed load is not cached, so Retry starts fresh. */
const setCardsCache = new Map(); // set code -> { list, done, failed }
async function loadSetCards(code, onpage, stale) {
  const cached = setCardsCache.get(code);
  if (cached) return cached;
  const entry = { list: [], done: false, failed: false };
  try {
    let url = `${SF}/cards/search?q=e:${encodeURIComponent(code)}&unique=prints&order=set&include_extras=true&include_variations=true`; // variations: rare alternate printings (107†)
    while (url) {
      const r = await sf(url);
      if (stale && stale()) return entry; // the modal changed: stop loading, cache nothing
      entry.list.push(...r.data);
      if (onpage) onpage(entry);
      url = r.has_more ? r.next_page : null;
    }
    entry.done = true;
    setCardsCache.set(code, entry);
  } catch (e) {
    // Scryfall answers a search with no results with a 404: that's an empty set, not a failure to retry
    if (e.status === 404 && !entry.list.length) { entry.done = true; setCardsCache.set(code, entry); }
    else entry.failed = true;
  }
  return entry;
}
const SET_RARITIES = [['', 'All'], ['common', 'Common'], ['uncommon', 'Uncommon'], ['rare', 'Rare'], ['mythic', 'Mythic']];
/** A raw (never-cached) card of a set search, as a set-detail row: image, name, number, rarity, price. */
function rawCardBits(raw) {
  const face = raw.card_faces && raw.card_faces[0];
  const img = raw.image_uris || (face && face.image_uris) || {};
  return {
    id: raw.id, name: raw.name || (face && face.name) || '', cn: raw.collector_number, rarity: raw.rarity,
    thumb: img.small || img.normal || '', price: raw.prices?.usd || raw.prices?.usd_foil || '',
  };
}
/** A cached card (state.cards) as the same row bits — the Owned tab. */
function cachedCardBits(c) {
  return {
    id: c.id, name: c.name, cn: c.cn, rarity: c.rarity, thumb: c.thumb,
    price: c.prices?.usd || c.prices?.usd_foil || '',
  };
}
/** One row of a set detail: thumbnail, name, #number, rarity, price (— without one); the Owned tab
    adds how many you own. Tapping opens the card popup, which caches just that card. */
function setCardRowHtml(b, qty = 0) {
  return `<li data-open="${esc(b.id)}">
    <img src="${esc(b.thumb)}" alt="" loading="lazy">
    <div class="meta"><div class="n">${esc(b.name)}</div><div class="s">#${esc(b.cn)} · ${esc(b.rarity)}</div></div>
    <div class="p"><b>${b.price ? money(b.price) : '—'}</b>${qty ? `<span>own ${qty}</span>` : ''}</div>
  </li>`;
}
/** One set's detail (modal): the Missing list — every card of the set whose collector number you don't
    own, in set order, with prices and what completing it costs — and the Owned list from the
    collection. A rarity chip row filters both. The set's cards load once per session and never enter
    saved data. */
async function openSetDetail(code) {
  const my = ++modalSeq; // a newer modal (or closing) makes this load stale
  const ownSet = ownedBySet().get(code) || { name: code, cns: new Set(), copies: 0 };
  showModal(`<div class="row gap"><button class="btn small ghost" id="setBack">‹ Sets</button></div>
    <h2>${esc(ownSet.name)}</h2><div id="setBody"><p class="muted">Loading cards…</p></div>`);
  $('#setBack').onclick = () => openSetCompletion();
  let sets = null;
  try { sets = await scryfallSets(); } catch {} // the shared /sets cache (the Sets screen loaded it); a failure falls back to owned-only counts
  if (my !== modalSeq) return;
  const setHead = setProgress(new Map([[code, ownSet]]), sets || [])[0];
  let tab = 'missing', rarityFilter = '';
  let entry = { list: [], done: false, failed: false };
  const draw = () => {
    if (my !== modalSeq) return;
    const body = $('#setBody');
    if (!body) return;
    const want = (r) => !rarityFilter || r.rarity === rarityFilter;
    const tabs = `<div class="seg deck-tabs" role="tablist" aria-label="Set cards">
      <button type="button" class="seg-btn${tab === 'missing' ? ' active' : ''}" data-set-tab="missing">Missing</button>
      <button type="button" class="seg-btn${tab === 'owned' ? ' active' : ''}" data-set-tab="owned">Owned</button></div>`;
    const chips = `<div class="chips">${SET_RARITIES.map(([k, label]) => `<button type="button" class="chip${rarityFilter === k ? ' on' : ''}" data-rarity="${k}" aria-pressed="${rarityFilter === k ? 'true' : 'false'}">${label}</button>`).join('')}</div>`;
    // once the set's cards are in, count against them, so "have / total" and "Missing N" always add up;
    // before that (or if /sets failed) the /sets numbers, or just how many you own
    const head = entry.done && entry.list.length
      ? `${entry.list.filter((raw) => ownSet.cns.has(String(raw.collector_number ?? ''))).length} / ${entry.list.length} owned`
      : sets ? `${setHead.have} / ${setHead.total} owned` : `${ownSet.cns.size} owned`;
    let html = `<p class="muted">${head}</p>`;
    // Owned comes from the collection, so it works even when the set's cards couldn't load
    if (tab !== 'owned' && entry.failed) {
      html += `${tabs}<p class="empty">Couldn’t load this set’s cards.</p>
        <div class="center"><button class="btn primary" id="setRetry">Retry</button></div>`;
    } else if (tab === 'owned') {
      const qty = new Map(); // cardId -> copies owned in this set (any finish, condition or language)
      state.collection.forEach((e) => {
        const c = state.cards[e.cardId];
        if (!c || c.set !== code || !want(c)) return;
        qty.set(c.id, (qty.get(c.id) || 0) + (Number(e.qty) || 0));
      });
      const owned = [...qty.keys()].map((id) => ({ c: state.cards[id], n: qty.get(id) }))
        .sort((x, y) => String(x.c.cn).localeCompare(String(y.c.cn), undefined, { numeric: true }));
      html += tabs + chips + (owned.length
        ? `<ul class="cards">${owned.map((r) => setCardRowHtml(cachedCardBits(r.c), r.n)).join('')}</ul>`
        : `<p class="empty">No owned cards${rarityFilter ? ' of this rarity' : ''}.</p>`);
    } else if (!entry.done) {
      html += `${tabs}<p class="muted">Loading cards… ${entry.list.length}</p>`;
    } else {
      const missing = entry.list.filter((raw) => want(raw) && !ownSet.cns.has(String(raw.collector_number ?? '')));
      let cost = 0, unpriced = 0;
      missing.forEach((raw) => { const p = Number(raw.prices?.usd || raw.prices?.usd_foil) || 0; p ? cost += p : unpriced++; });
      html += `${tabs}${chips}
        <p class="warn">Missing ${missing.length} card${missing.length === 1 ? '' : 's'} · ${money(cost)} to complete${unpriced ? ` <span class="muted">(${unpriced} without a price)</span>` : ''}</p>`
        + (missing.length ? `<ul class="cards">${missing.map((raw) => setCardRowHtml(rawCardBits(raw))).join('')}</ul>`
          : `<p class="empty">${rarityFilter ? `Nothing missing — you own every ${esc(rarityFilter)} card in this set.` : 'Nothing missing — you own every card in this set.'}</p>`);
    }
    body.innerHTML = html;
    $$('#setBody [data-set-tab]').forEach((b) => (b.onclick = () => { tab = b.dataset.setTab; draw(); }));
    $$('#setBody [data-rarity]').forEach((b) => (b.onclick = () => { rarityFilter = b.dataset.rarity; draw(); }));
    const retry = $('#setRetry');
    if (retry) retry.onclick = () => openSetDetail(code);
  };
  draw(); // the loading state; each page updates it as it arrives
  const loaded = await loadSetCards(code, (e) => { entry = e; draw(); }, () => my !== modalSeq);
  if (my !== modalSeq) return; // the modal changed mid-load
  entry = loaded;
  draw();
}

// ---------------------------------------------------------------- decks
let openDeckId = null;
function createDeck(name, format = 'commander') {
  const d = { id: uid(), name, format, created: Date.now(), cards: [] };
  state.decks.push(d); save(); renderAll(); return d;
}
function deckTotals(d) {
  let cards = 0, value = 0, change = 0;
  d.cards.forEach((e) => { const c = state.cards[e.cardId]; if (!c || e.board === 'maybe') return; cards += e.qty; value += unitPrice(c, e.foil) * e.qty; change += priceChange(c, e.foil) * e.qty; });
  return { cards, value, change };
}
function ownedCount(oracleId) {
  // read like sharedContext: no identity, nothing owned; a quantity is a number
  if (!oracleId) return 0;
  return state.collection.filter((e) => state.cards[e.cardId]?.oracle_id === oracleId).reduce((s, e) => s + (Number(e.qty) || 0), 0);
}

// ---------------------------------------------------------------- cards shared across decks (release 17)
/** Every deck that runs this card identity (any printing, matched by oracle_id): [{ deck, qty }]
    in state.decks order. qty sums the deck's main + side + commander copies; the maybe board
    doesn't count, and a deck running none is left out. Computed on render, never stored. */
function deckUses(oracleId, ctx = sharedContext()) {
  return ctx.uses.get(oracleId) || [];
}
/** Basic lands ("Basic Land — Forest", "Basic Snow Land — Forest", Wastes): every deck runs them, so
    they're never short and the shared-card list and badges leave them out. */
const isBasicLand = (type) => /^Basic\b[^—]*\bLand\b/.test(type || '');
/** One pass over every deck and the collection: oracle_id -> [{ deck, qty }] and oracle_id -> copies owned.
    A render builds it once and passes it to deckUses / sharedShortage for every row, so a big collection
    doesn't rescan every deck per row. */
function sharedContext() {
  const uses = new Map(), owned = new Map(), type = new Map();
  state.decks.forEach((d) => {
    const per = new Map();
    d.cards.forEach((e) => {
      const c = state.cards[e.cardId];
      if (!c?.oracle_id || e.board === 'maybe') return; // a card without an oracle_id has no identity to share
      per.set(c.oracle_id, (per.get(c.oracle_id) || 0) + (Number(e.qty) || 0));
      type.set(c.oracle_id, c.type || '');
    });
    per.forEach((qty, oid) => { if (qty > 0) { if (!uses.has(oid)) uses.set(oid, []); uses.get(oid).push({ deck: d, qty }); } });
  });
  state.collection.forEach((e) => {
    const c = state.cards[e.cardId];
    if (c?.oracle_id) owned.set(c.oracle_id, (owned.get(c.oracle_id) || 0) + (Number(e.qty) || 0));
  });
  return { uses, owned, type };
}
/** What all your decks need together vs what you own (any printing): how many copies short that
    is. Basic lands are never short — every deck runs Forests, and nobody wants a warning for them. */
function sharedShortage(oracleId, ctx = sharedContext()) {
  const need = deckUses(oracleId, ctx).reduce((s, u) => s + u.qty, 0);
  const own = ctx.owned.get(oracleId) || 0;
  const type = ctx.type.get(oracleId) || '';
  return { need, own, short: isBasicLand(type) ? 0 : Math.max(0, need - own) };
}
/** Every card identity that two or more decks run: which decks, and whether they together need
    more copies than you own. `card` is a cached printing for display (the first one found in a
    deck). Sorted: the largest shortage first, then by name. Computed on render, never stored. */
function sharedCards() {
  const ctx = sharedContext();
  const first = new Map(); // oracle_id -> a cached printing, for display
  state.decks.forEach((d) => d.cards.forEach((e) => {
    const c = state.cards[e.cardId];
    if (c?.oracle_id && !first.has(c.oracle_id)) first.set(c.oracle_id, c);
  }));
  const rows = [];
  first.forEach((card, oracleId) => {
    const uses = deckUses(oracleId, ctx);
    if (uses.length < 2 || isBasicLand(card.type)) return; // basics are in every deck: not worth a row
    const { need, own, short } = sharedShortage(oracleId, ctx);
    rows.push({ oracleId, card, uses, need, own, short });
  });
  return rows.sort((a, b) => b.short - a.short || a.card.name.localeCompare(b.card.name));
}
/** The "In decks" line of a card popup: the decks that run this card, and — when they together
    need more copies than you own — by how much. */
function decksHtml(c) {
  const ctx = sharedContext();
  const uses = deckUses(c.oracle_id, ctx);
  if (!uses.length) return '';
  const { need, own, short } = sharedShortage(c.oracle_id, ctx);
  return `<p class="muted" id="cardDecks">In decks: ${uses.map((u) => `${esc(u.deck.name)} ×${u.qty}`).join(' · ')}`
    + (short ? `<span class="warn"> — need ${need}, own ${own}</span>` : '') + '</p>';
}
/** The Shared cards modal (Decks view): every card in two or more decks, how many copies each deck
    runs, and what your decks together still need. */
function openSharedCards() {
  const rows = sharedCards();
  const shorts = rows.filter((r) => r.short > 0);
  const copies = shorts.reduce((s, r) => s + r.short, 0);
  showModal(`<h2>Shared cards</h2>
    <p class="muted">Cards in two or more decks. Short means your decks together need more copies than you own.</p>
    ${shorts.length ? `<p class="warn">${shorts.length} card${shorts.length === 1 ? '' : 's'} short — ${copies} cop${copies === 1 ? 'y' : 'ies'} to get</p>` : ''}
    ${rows.length ? `<ul class="cards">${rows.map((r) => `<li class="shared-row" data-open="${esc(r.card.id)}">
      <img src="${esc(r.card.thumb)}" alt="" loading="lazy">
      <div class="meta"><div class="n">${esc(r.card.name)}${r.short ? ` <span class="badge shared short">${r.short} short</span>` : ''}</div>
        <div class="s">need ${r.need} · own ${r.own}</div>
        <div class="s decks">${r.uses.map((u) => `${esc(u.deck.name)} ×${u.qty}`).join(' · ')}</div></div>
    </li>`).join('')}</ul>` : '<p class="empty">No card is in more than one deck yet.</p>'}`);
}
function renderDecks() {
  $('#deckList').innerHTML = state.decks.length ? state.decks.map((d) => {
    const t = deckTotals(d);
    return `<li data-deck="${esc(d.id)}"><div><div class="dn">${esc(d.name)}</div><div class="muted">${t.cards} cards · ${esc(d.format)}</div></div><div class="dv">${money(t.value)}</div></li>`;
  }).join('') : `<li class="empty" style="cursor:default;display:block">No decks yet.</li>`;
  $$('#deckList li[data-deck]').forEach((li) => (li.onclick = () => { openDeckId = li.dataset.deck; renderDeckDetail(); }));
  renderDeckDetail();
}
const BOARDS = [['commander', 'Commander'], ['main', 'Main deck'], ['side', 'Sideboard'], ['maybe', 'Maybe']];
function renderDeckDetail() {
  const d = state.decks.find((x) => x.id === openDeckId);
  $('#deckIndex').classList.toggle('hidden', !!d);
  $('#deckDetail').classList.toggle('hidden', !d);
  if (!d) return;
  const insights = typeof deckTabsHtml === 'function';
  const tab = insights ? (syncDeckTab(d), deckTab) : 'cards';
  const t = deckTotals(d);
  const side = d.cards.filter((e) => e.board === 'side' && state.cards[e.cardId]).reduce((s, e) => s + e.qty, 0);
  let missingValue = 0;
  const need = {};
  d.cards.forEach((e) => { const c = state.cards[e.cardId]; if (c && e.board !== 'maybe') need[c.oracle_id] = (need[c.oracle_id] || 0) + e.qty; });
  Object.entries(need).forEach(([oid, n]) => {
    const miss = Math.max(0, n - ownedCount(oid));
    if (miss) { const e = d.cards.find((x) => state.cards[x.cardId]?.oracle_id === oid); missingValue += miss * unitPrice(state.cards[e.cardId], e.foil); }
  });
  let html = `<div class="deck-head"><button class="icon-btn" id="deckBack" aria-label="Back">‹</button><h2>${esc(d.name)}</h2><button class="btn small ghost" id="deckMenu">Edit</button></div>
    <div class="stats"><div class="stat hl"><b>${money(t.value)}</b><span>Deck value</span>${changeStat(t.change)}</div><div class="stat"><b>${t.cards - side}</b><span>Cards${side ? ` + ${side} side` : ''}</span></div><div class="stat"><b>${money(missingValue)}</b><span>Not owned</span></div></div>
    <div class="row gap wrap">
      <button class="btn small primary" id="deckAdd">Add card</button>
      <button class="btn small" id="deckScan">Scan into deck</button>
      <button class="btn small" id="deckCsv">Export</button>
      <button class="btn small" id="deckText">Copy for Untap</button>
      <button class="btn small" id="deckSend">Send to PC</button>
      <button class="btn small" id="deckShop">Shopping list</button>
      <button class="btn small ghost" id="deckImport">Import list</button>
      <button class="btn small ghost" id="deckRefresh">Refresh prices</button>
    </div>${insights ? deckTabsHtml(d) : ''}`;
  if (tab === 'stats') html += statsHtml(d);
  else if (tab === 'hand') html += handHtml(d);
  const ctx = tab !== 'stats' && tab !== 'hand' ? sharedContext() : null; // once per render, for the card rows
  const deckSort = sortPref('deck', DECK_SORTS, 'name'); // one choice for every deck, on this device
  const sorting = ctx && d.cards.length;
  if (sorting) {
    html += `<div class="row gap deck-sort"><label for="deckSort" class="muted">Sort</label><select id="deckSort">${DECK_SORTS
      .map((k) => `<option value="${k}"${k === deckSort ? ' selected' : ''}>${SORT_LABELS[k]}</option>`).join('')}</select></div>`;
  }
  if (ctx) BOARDS.forEach(([b, label]) => {
    // sorted within each board; a copy, so the deck's saved order stays as it is
    const rows = sortCards(d.cards.filter((e) => e.board === b && state.cards[e.cardId]), deckSort, (e) => state.cards[e.cardId]);
    if (!rows.length) return;
    const n = rows.reduce((s, e) => s + e.qty, 0), v = rows.reduce((s, e) => s + e.qty * unitPrice(state.cards[e.cardId], e.foil), 0);
    html += `<div class="section-title"><span>${label} (${n})</span><span>${money(v)}</span></div><ul class="cards">`;
    const row = (e) => {
      const oid = state.cards[e.cardId].oracle_id;
      const own = ctx.owned.get(oid) || 0;
      const uses = deckUses(oid, ctx);
      // another badge by the name (like FOIL): the grey set line is truncated on phones and would hide it.
      // Only when this deck alone is covered (own >= its own need, so the row doesn't already say
      // "not owned"): a shared shortage it shares in gets the warning color and says so in the title.
      // not on maybe rows (the maybe board isn't counted, so the count would leave this deck out) nor basics
      const s = uses.length > 1 && b !== 'maybe' && !isBasicLand(state.cards[e.cardId].type) ? sharedShortage(oid, ctx) : null;
      const shortHere = s && s.short > 0 && own >= need[oid];
      const extra = s ? ` <span class="badge shared${shortHere ? ' short' : ''}" title="${esc(shortHere ? `Your decks need ${s.need}, you own ${s.own}` : `In ${uses.map((u) => u.deck.name).join(', ')}`)}">${uses.length} deck${uses.length === 1 ? '' : 's'}</span>` : '';
      // "not owned" is a badge button by the name (the grey line is cut off on phones): tapping it says you
      // own the card, it just isn't in the collection yet, and adds it there (with Undo)
      const fix = own ? '' : ' <button type="button" class="badge own-fix" data-own-fix title="Not in your collection — tap to add it">not owned ＋</button>';
      return cardRow(e, { qtyControls: true, extra: extra + fix, sub: own ? ` · own ${own}` : ' · <span class="warn">not owned</span>' })
        .replace('<li ', `<li data-foil="${e.foil ? 1 : 0}" data-board="${b}" `);
    };
    // type headings in every board but the commander's (one or two cards need no heading)
    html += (deckSort === 'type' && b !== 'commander' ? withTypeHeads(rows, (e) => state.cards[e.cardId], row, (e) => e.qty)
      : rows.map(row).join('')) + '</ul>';
  });
  if (!d.cards.length && tab === 'cards') html += `<p class="empty">Empty deck. Add cards from Search, scan them in, or import a list.</p>`;
  $('#deckDetail').innerHTML = html;
  if (insights) wireDeckTabs(d);
  if (sorting) $('#deckSort').onchange = (e) => { setSortPref('deck', e.target.value); renderDeckDetail(); };
  $('#deckBack').onclick = () => { openDeckId = null; if (insights) deckTabFor = null; renderDecks(); };
  $('#deckAdd').onclick = () => { setView('search'); state.settings.searchDest = d.id; $('#searchInput').focus(); toast(`Tap a card, then Add → ${d.name}`); };
  $('#deckScan').onclick = () => { state.settings.dest = d.id; save(); renderDestSelect(); setView('scan'); };
  $('#deckCsv').onclick = () => openExport(d.name, d.cards.map((e) => ({ ...e })), { deck: true });
  $('#deckText').onclick = () => copyText(deckText(d), 'Deck list copied — paste it into Untap’s deck import');
  $('#deckSend').onclick = () => sendDeckDialog(d);
  $('#deckShop').onclick = () => showShoppingList(d);
  $('#deckImport').onclick = () => importDialog(d.id);
  $('#deckRefresh').onclick = () => doRefresh(d.cards.map((e) => e.cardId));
  $('#deckMenu').onclick = () => editDeck(d);
}
/** Cards the deck needs more of (main + commander only), priced for the missing copies. */
function shoppingList(d) {
  const entries = d.cards.filter((e) => (e.board === 'main' || e.board === 'commander') && state.cards[e.cardId]);
  const need = {};
  entries.forEach((e) => { const c = state.cards[e.cardId]; need[c.oracle_id] = (need[c.oracle_id] || 0) + (Number(e.qty) || 0); });
  return Object.entries(need).map(([oid, n]) => {
    const have = ownedCount(oid), missing = n - have;
    if (missing <= 0) return null;
    const e = entries.find((x) => state.cards[x.cardId]?.oracle_id === oid); // same first entry missingValue uses
    const card = state.cards[e.cardId], unit = unitPrice(card, e.foil);
    return { cardId: e.cardId, name: card.name, foil: !!e.foil, need: n, have, missing, unit, total: unit * missing };
  }).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
}
/** "I own it": add the copies a deck needs of a card you don't have in the collection (main, side and
    commander count, as in "Not owned"; a maybe card adds one), as Settings → New copies, with Undo.
    Returns the copies added (0 when the deck or card is gone, or you already own enough). */
function ownDeckCard(deckId, cardId, foil) {
  const d = state.decks.find((x) => x.id === deckId), c = state.cards[cardId];
  if (!d || !c) return 0;
  const need = d.cards.filter((e) => e.board !== 'maybe' && state.cards[e.cardId]?.oracle_id === c.oracle_id)
    .reduce((s, e) => s + (Number(e.qty) || 0), 0);
  const n = Math.max(need ? 0 : 1, need - ownedCount(c.oracle_id));
  if (!n) return 0;
  const copy = newCopy();
  addTo('collection', cardId, foil, n, 'main', copy);
  renderAll();
  toast(`Added ${n} ${c.name} to Collection`, 'Undo', () => { removeFrom('collection', cardId, foil, n, 'main', copy); renderAll(); });
  return n;
}
/** "I own these" on the shopping list: add every missing copy to the collection in one go, with Undo. */
function ownShoppingList(rows) {
  const copy = newCopy();
  rows.forEach((r) => addTo('collection', r.cardId, r.foil, r.missing, 'main', copy));
  renderAll();
  const n = rows.reduce((s, r) => s + r.missing, 0);
  toast(`Added ${n} card${n === 1 ? '' : 's'} to Collection`, 'Undo', () => {
    rows.forEach((r) => removeFrom('collection', r.cardId, r.foil, r.missing, 'main', copy));
    renderAll();
  });
}
function shoppingText(rows) {
  return [...rows.map((r) => `${r.missing} ${r.name}`), '', `Total: ${money(rows.reduce((s, r) => s + r.total, 0))}`].join('\n');
}
function showShoppingList(d) {
  const rows = shoppingList(d);
  const sum = rows.reduce((s, r) => s + r.total, 0), copies = rows.reduce((s, r) => s + r.missing, 0);
  showModal(`<h2>Shopping list</h2>
    ${rows.length ? `<ul class="cards">${rows.map((r) => `<li><div class="meta"><div class="n">${r.missing}× ${esc(r.name)}${r.foil ? '<span class="badge foil">FOIL</span>' : ''}</div><div class="s">need ${r.need} · own ${r.have}</div></div><div class="p"><b>${money(r.total)}</b></div></li>`).join('')}
      <li class="shop-total"><div class="meta"><div class="n">Total</div><div class="s">${copies} card${copies === 1 ? '' : 's'} to buy</div></div><div class="p"><b>${money(sum)}</b></div></li></ul>
    <div class="row gap"><button class="btn grow" id="shopCopy">Copy list</button><button class="btn grow" id="shopCsv">Export CSV</button></div>
    <button class="btn ghost" id="shopOwn" style="width:100%">I own these — add to Collection</button>` : `<p class="empty">You own every card in this deck.</p>`}`);
  if (!rows.length) return;
  $('#shopOwn').onclick = () => { hideModal(); ownShoppingList(rows); };
  $('#shopCopy').onclick = () => copyText(shoppingText(rows), 'Shopping list copied');
  $('#shopCsv').onclick = () => downloadCsv(d.name + ' shopping list', rows.map((r) => ({ cardId: r.cardId, qty: r.missing, foil: r.foil })));
}
function editDeck(d) {
  showModal(`<h2>Edit deck</h2>
    <label class="field"><span>Name</span><input type="text" id="dName" value="${esc(d.name)}"></label>
    <label class="field" style="margin-top:8px"><span>Format</span><select id="dFormat">${['commander', 'standard', 'modern', 'pioneer', 'legacy', 'pauper', 'casual', 'limited'].map((f) => `<option ${f === d.format ? 'selected' : ''}>${f}</option>`).join('')}</select></label>
    <div class="row gap" style="margin-top:14px"><button class="btn primary grow" id="dSave">Save</button><button class="btn danger" id="dDel">Delete deck</button></div>`);
  $('#dSave').onclick = () => { d.name = $('#dName').value.trim() || d.name; d.format = $('#dFormat').value; save(); hideModal(); renderAll(); };
  $('#dDel').onclick = () => {
    if (!confirm(`Delete "${d.name}"? This can't be undone (your collection is not affected).`)) return;
    state.decks = state.decks.filter((x) => x !== d); openDeckId = null; save(); hideModal(); renderAll();
  };
}

// ---------------------------------------------------------------- export / import
function csvCell(v) { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
// condition and language in other apps' words, both ways (release 19)
const condName = (e) => CONDITIONS.find(([k]) => k === condOf(e))[1];
const langName = (e) => LANGS.find(([k]) => k === langOf(e))[1];
const ARCHIDEKT_COND = { NM: 'NM', LP: 'LP', MP: 'MP', HP: 'HP', DMG: 'D' };
// ManaBox grades like Cardmarket: excellent ≈ lightly played, good ≈ moderately played, played ≈ heavily played
const MANABOX_COND = { NM: 'near_mint', LP: 'excellent', MP: 'good', HP: 'played', DMG: 'poor' };
/** A condition cell from any app ("Near Mint", "NM", "near_mint", "Lightly Played", "excellent", "D", …) as
    NM / LP / MP / HP / DMG, or '' when it's blank or unknown (the copy is then Near Mint). */
function condFromText(v) {
  const t = String(v || '').trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  if (/^(nm|m|mt|mint|near mint)$/.test(t)) return 'NM';
  if (/^(lp|sp|ex|excellent|lightly played|slightly played)$/.test(t)) return 'LP';
  if (/^(mp|gd|good|moderately played)$/.test(t)) return 'MP';
  // ManaBox's "light_played" (Cardmarket's LP) ranks below "good": heavily played on the TCG scale
  if (/^(hp|pl|played|heavily played|light played)$/.test(t)) return 'HP';
  if (/^(d|dmg|po|poor|damaged)$/.test(t)) return 'DMG';
  return '';
}
/** A language cell ("English", "EN", "ja", "Japanese", "Chinese Simplified", "zh_CN", …) as one of LANGS'
    codes, or '' when it's blank or unknown (the copy is then English). */
function langFromText(v) {
  const t = String(v || '').trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/[()]/g, '').replace(/\s+/g, ' ');
  if (!t) return '';
  const codes = { en: 'en', es: 'es', sp: 'es', fr: 'fr', de: 'de', it: 'it', pt: 'pt', ja: 'ja', jp: 'ja', ko: 'ko', kr: 'ko', ru: 'ru',
    zhs: 'zhs', 'zh cn': 'zhs', 'zh hans': 'zhs', cs: 'zhs', zht: 'zht', 'zh tw': 'zht', 'zh hant': 'zht', ct: 'zht' };
  if (codes[t]) return codes[t];
  if (/^chinese.*simpl/.test(t)) return 'zhs';
  if (/^chinese.*trad/.test(t)) return 'zht';
  const named = LANGS.find(([, n]) => n.toLowerCase() === t);
  return named ? named[0] : '';
}
function toCsv(entries) {
  const head = ['Count', 'Name', 'Edition', 'Set Code', 'Collector Number', 'Foil', 'Board', 'Rarity', 'Type', 'Price (USD)', 'Total (USD)', 'Scryfall ID', 'Condition', 'Language'];
  const rows = entries.filter((e) => state.cards[e.cardId]).map((e) => {
    const c = state.cards[e.cardId], u = unitPrice(c, e.foil), q = e.qty ?? 1;
    // a collection copy's condition and language; deck cards have neither (blank)
    const copy = e.cond || e.lang ? [condOf(e), langName(e)] : ['', ''];
    return [q, c.name, c.set_name, c.set.toUpperCase(), c.cn, e.foil ? 'foil' : '', e.board || '', c.rarity, c.type, u.toFixed(2), (u * q).toFixed(2), c.id, ...copy];
  });
  return [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
}
/** Another app's export format — 'moxfield', 'archidekt', 'manabox' or 'text' — as the file's text.
    entries are deck cards ({ board }) or collection entries ({ trade? }); a card not in the cache is
    skipped, like toCsv. boards: the entries are a deck's, so the text list groups them by board. */
function exportText(format, entries, { boards } = /** @type {{ boards?: boolean }} */ ({})) {
  const rows = entries.filter((e) => state.cards[e.cardId]);
  if (format === 'text') {
    const line = (e) => {
      const c = state.cards[e.cardId];
      return `${e.qty ?? 1} ${c.name} (${c.set.toUpperCase()})${c.cn ? ' ' + c.cn : ''}${e.foil ? ' *F*' : ''}`;
    };
    if (!boards) return rows.map(line).join('\n'); // a collection has no board headings
    const groups = [['Commander', 'commander'], ['Deck', 'main'], ['Sideboard', 'side'], ['Maybeboard', 'maybe']]
      // an entry with no (or an unknown) board counts as main, as the importer reads it
      .map(([head, b]) => [head, rows.filter((e) => (['commander', 'side', 'maybe'].includes(e.board) ? e.board : 'main') === b).map(line)])
      .filter(([, lines]) => lines.length);
    return groups.map(([head, lines]) => [head, ...lines].join('\n')).join('\n\n');
  }
  const moxQuote = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const cell = format === 'moxfield' ? moxQuote : csvCell; // Moxfield quotes every cell, even the header
  const head = {
    moxfield: ['Count', 'Tradelist Count', 'Name', 'Edition', 'Condition', 'Language', 'Foil', 'Tags', 'Last Modified', 'Collector Number', 'Alter', 'Proxy', 'Purchase Price'],
    archidekt: ['Quantity', 'Name', 'Finish', 'Condition', 'Language', 'Edition Name', 'Edition Code', 'Scryfall ID', 'Collector Number', 'Category'],
    manabox: ['Name', 'Set code', 'Set name', 'Collector number', 'Foil', 'Rarity', 'Quantity', 'ManaBox ID', 'Scryfall ID', 'Purchase price', 'Misprint', 'Altered', 'Condition', 'Language', 'Purchase price currency'],
  }[format];
  const row = { // one entry → the format's cells; exact printing: set code + collector number (+ Scryfall ID)
    // condition and language come from the copy (deck cards have none: Near Mint, English)
    moxfield: (e) => { const c = state.cards[e.cardId]; return [e.qty ?? 1, e.trade || 0, c.name, c.set, condName(e), langName(e), e.foil ? 'foil' : '', '', '', c.cn, 'False', 'False', '']; },
    archidekt: (e) => { const c = state.cards[e.cardId]; return [e.qty ?? 1, c.name, e.foil ? 'Foil' : 'Normal', ARCHIDEKT_COND[condOf(e)], langOf(e).toUpperCase(), c.set_name, c.set, c.id, c.cn, { commander: 'Commander', side: 'Sideboard', maybe: 'Maybeboard' }[e.board] || '']; },
    manabox: (e) => { const c = state.cards[e.cardId]; return [c.name, c.set, c.set_name, c.cn, e.foil ? 'foil' : 'normal', c.rarity, e.qty ?? 1, '', c.id, '', 'false', 'false', MANABOX_COND[condOf(e)], langOf(e), '']; },
  }[format];
  return [head, ...rows.map(row)].map((r) => r.map(cell).join(',')).join('\r\n');
}
const fileBase = (name) => name.replace(/[^\w\- ]+/g, '').trim() || 'cards';
/** Share the file (a phone's share sheet) or download it: the one path every CSV export takes. */
async function saveFile(fname, text, type = 'text/csv') {
  const file = new File([text], fname, { type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: fname }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = fname;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function downloadCsv(name, entries) { await saveFile(fileBase(name) + '.csv', toCsv(entries)); }
/** The Export chooser's formats, in button order: key, label, one-line hint. */
const EXPORTS = [
  ['csv', 'Spreadsheet CSV', 'Every field and prices'],
  ['moxfield', 'Moxfield', 'For Moxfield’s collection import'],
  ['archidekt', 'Archidekt', 'For Archidekt’s import, with the board as Category'],
  ['manabox', 'ManaBox', 'For ManaBox’s CSV import'],
  ['text', 'Copy text list', 'Paste into Moxfield’s or Archidekt’s deck import'],
];
/** "Export CSV" grew into a chooser: which app is this list for? */
function openExport(name, entries, { deck } = /** @type {{ deck?: boolean }} */ ({})) {
  const expId = (k) => 'exp' + k[0].toUpperCase() + k.slice(1);
  showModal(`<h2>Export ${esc(name)}</h2>${EXPORTS.map(([k, label, hint]) => `
    <button class="btn export-btn" id="${expId(k)}" data-exp="${k}"><span>${label}</span><small>${hint}</small></button>`).join('')}`);
  EXPORTS.forEach(([k]) => ($('#' + expId(k)).onclick = async () => {
    hideModal();
    if (!entries.some((e) => state.cards[e.cardId])) return toast('Nothing to export'); // no header-only files
    if (k === 'csv') return downloadCsv(name, entries);
    if (k === 'text') {
      const text = exportText('text', entries, { boards: deck });
      return text ? copyText(text, 'Copied — paste it into your deck import') : toast('Nothing to export');
    }
    const app = { moxfield: 'Moxfield', archidekt: 'Archidekt', manabox: 'ManaBox' }[k];
    await saveFile(`${fileBase(name)} - ${app}.csv`, exportText(k, entries));
  }));
}
function deckText(d) {
  const line = (e) => `${e.qty} ${state.cards[e.cardId].name}`;
  const by = (b) => d.cards.filter((e) => e.board === b && state.cards[e.cardId]);
  let out = [];
  const cmd = by('commander'), main = by('main'), side = by('side');
  if (cmd.length) out.push(...cmd.map(line));
  out.push(...main.map(line));
  if (side.length) out.push('', 'Sideboard', ...side.map(line));
  return out.join('\n');
}
async function copyText(text, msg) {
  try { await navigator.clipboard.writeText(text); toast(msg); }
  catch { showModal(`<h2>Copy this list</h2><textarea readonly>${esc(text)}</textarea>`); }
}

// ---------------------------------------------------------------- deck links (release 29)
// A whole deck in a link: #deck=<base64url JSON>. The hash never reaches a server (GitHub Pages sees only
// the page), so the link needs no account and nothing is stored anywhere but in the link itself.
// Opened on another device it shows the list (Copy for Untap) and adds the deck there, or, when that
// device already has it (same deck id), updates it: send a new link after changes and the PC catches up.
const DECK_FORMATS = ['commander', 'standard', 'modern', 'pioneer', 'legacy', 'pauper', 'casual', 'limited'];
const BOARD_KEYS = ['commander', 'main', 'side', 'maybe'];
const b64url = (s) => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s) => atob(s.replace(/-/g, '+').replace(/_/g, '/'));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A Scryfall id (UUID) in 22 characters instead of 36: links stay short enough for a 100-card deck. */
function packId(id) {
  const hex = id.replace(/-/g, '');
  let bin = '';
  for (let i = 0; i < 32; i += 2) bin += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
  return b64url(bin);
}
function unpackId(s) {
  let bin;
  try { bin = unb64url(s); } catch { return null; } // not base64
  if (bin.length !== 16) return null;
  const hex = [...bin].map((ch) => ch.charCodeAt(0).toString(16).padStart(2, '0')).join('');
  const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return UUID_RE.test(id) ? id : null;
}
const LINK_MAX_ENTRIES = 1000, LINK_MAX_QTY = 999; // what parseDeckLink accepts
/** Why this deck can't go in a link ('' when it can): a link the other side would refuse, or one that left
    cards out, would save a shorter deck there. Every card goes, cached here or not (the receiver fetches it). */
function deckLinkProblem(d) {
  if (d.cards.length > LINK_MAX_ENTRIES) return `This deck has more than ${LINK_MAX_ENTRIES} different cards — too many for a link.`;
  const big = d.cards.find((e) => !(e.qty >= 1 && e.qty <= LINK_MAX_QTY));
  if (big) return `${state.cards[big.cardId]?.name || 'A card'} has ${big.qty} copies — a link holds up to ${LINK_MAX_QTY} of one card.`;
  if (d.cards.some((e) => !UUID_RE.test(e.cardId))) return 'This deck has a card without a Scryfall id, so it can’t go in a link.';
  return '';
}
function deckLink(d) {
  const c = d.cards.map((e) => {
    const b = BOARD_KEYS.indexOf(e.board);
    const r = [packId(e.cardId), e.qty, b < 0 ? 1 : b]; // no / unknown board: main, as the text export does
    if (e.foil) r.push(1);
    return r;
  });
  const json = JSON.stringify({ v: 1, id: d.id, n: d.name, f: d.format, c });
  return location.origin + location.pathname + '#deck=' + b64url(unescape(encodeURIComponent(json))); // UTF-8: names can have any letter
}
/** The deck a link holds, checked field by field (a link is outside data), or null when it isn't one. */
function parseDeckLink(hash) {
  const m = /^#deck=([A-Za-z0-9_-]+)$/.exec(hash || '');
  if (!m) return null;
  let o;
  try { o = JSON.parse(decodeURIComponent(escape(unb64url(m[1])))); } catch { return null; }
  if (!o || o.v !== 1 || !Array.isArray(o.c) || o.c.length > LINK_MAX_ENTRIES) return null;
  const cards = [];
  for (const r of o.c) {
    if (!Array.isArray(r)) return null;
    const cardId = typeof r[0] === 'string' ? unpackId(r[0]) : null;
    const qty = Math.round(Number(r[1]));
    if (!cardId || !(qty >= 1 && qty <= LINK_MAX_QTY)) return null;
    // only a real index picks a board ("length" or 9 would not): anything else is main
    const board = Number.isInteger(r[2]) && r[2] >= 0 && r[2] < BOARD_KEYS.length ? BOARD_KEYS[r[2]] : 'main';
    cards.push({ cardId, qty, board, foil: r[3] === 1 });
  }
  return {
    id: typeof o.id === 'string' && /^[a-z0-9]{4,24}$/.test(o.id) ? o.id : null,
    name: String(o.n || 'Shared deck').trim().slice(0, 100) || 'Shared deck',
    format: DECK_FORMATS.includes(o.f) ? o.f : 'commander',
    cards,
  };
}
/** The share sheet with this text / link, or a copy when the device has none (most PCs). */
async function shareOut(data, copied) {
  if (navigator.share) {
    try { await navigator.share(data); return; } catch (e) {
      if (e.name === 'AbortError') return; // closed the share sheet
      return shareFailed(data, e);
    }
  }
  copyText(data.url || data.text, copied);
}
/** The share sheet refused (seen on an iOS beta): say so with the error, show what was being sent (selectable),
    and offer another try with the link as plain text, which some share sheets take when a url field fails.
    The retry is a fresh tap: a second share right after the failed one would be refused for lack of a tap. */
function shareFailed(data, e) {
  const what = data.url || data.text;
  showModal(`<h2>The share menu didn't open</h2>
    <p class="muted">Your phone said: <code>${esc(e?.name || 'Error')}</code>${e?.message ? ` — ${esc(e.message)}` : ''}. Copy it below, or try again.</p>
    <textarea readonly id="shareFallback">${esc(what)}</textarea>
    <div class="stack"><button class="btn primary" id="shareCopy">Copy</button><button class="btn" id="shareRetry">Try the share menu again</button></div>`);
  $('#shareCopy').onclick = () => copyText(what, data.url ? 'Deck link copied' : 'Deck list copied');
  $('#shareRetry').onclick = async () => {
    try { await navigator.share({ text: what }); hideModal(); } catch (err) {
      if (err.name !== 'AbortError') toast(`Still no share menu (${err.name}) — use Copy`);
    }
  };
}
function sendDeckDialog(d) {
  const problem = deckLinkProblem(d);
  if (problem) {
    showModal(`<h2>Send “${esc(d.name)}” to your PC</h2><p class="warn">${esc(problem)}</p>
      <div class="stack"><button class="btn primary big" id="sendText">Share list (text for Untap)</button></div>`);
    $('#sendText').onclick = () => shareOut({ title: d.name, text: deckText(d) }, 'Deck list copied — paste it into Untap’s deck import');
    return;
  }
  showModal(`<h2>Send “${esc(d.name)}” to your PC</h2>
    <p class="muted">Send it to yourself (email, Discord, Notes…). The <b>link</b> opens this app on the PC with the deck ready to copy into Untap, and adds it there; send a new link after changes and the PC's copy updates.</p>
    <div class="stack">
      <button class="btn primary big" id="sendLink">Share deck link</button>
      <button class="btn" id="sendText">Share list (text for Untap)</button>
      <button class="btn ghost" id="sendCopyLink">Copy link</button>
    </div>`);
  const url = deckLink(d);
  $('#sendLink').onclick = () => shareOut({ title: d.name, url }, 'Deck link copied');
  $('#sendText').onclick = () => shareOut({ title: d.name, text: deckText(d) }, 'Deck list copied — paste it into Untap’s deck import');
  $('#sendCopyLink').onclick = () => copyText(url, 'Deck link copied');
}
/** A deck link was opened: load its cards, then show it with Copy for Untap and Add / Update. */
async function openDeckLink(hash) {
  const link = parseDeckLink(hash);
  if (!link) return false;
  history.replaceState(null, '', location.pathname + location.search); // a reload doesn't open it again
  const my = ++modalSeq;
  showModal(`<h2>${esc(link.name)}</h2><p class="muted">Loading ${link.cards.length} cards…</p>`);
  const need = [...new Set(link.cards.map((e) => e.cardId))].filter((id) => !state.cards[id]);
  try {
    for (let i = 0; i < need.length; i += 75) {
      const r = await sf('/cards/collection', { method: 'POST', body: JSON.stringify({ identifiers: need.slice(i, i + 75).map((id) => ({ id })) }) });
      r.data.forEach(cache);
    }
  } catch {
    if (my === modalSeq) showModal(`<h2>${esc(link.name)}</h2><p class="warn">Couldn't load the cards — check the connection, then open the link again.</p>`);
    return true;
  }
  if (my !== modalSeq) return true; // closed while loading
  const cards = link.cards.filter((e) => state.cards[e.cardId]);
  const lost = link.cards.length - cards.length;
  const have = link.id && state.decks.find((x) => x.id === link.id);
  const n = cards.filter((e) => e.board !== 'maybe').reduce((s, e) => s + e.qty, 0);
  const shown = { name: link.name, cards };
  showModal(`<h2>${esc(link.name)}</h2>
    <p class="muted">${n} cards · ${esc(link.format)}${lost ? ` · <span class="warn">${lost} card${lost === 1 ? '' : 's'} not found</span>` : ''}</p>
    <div class="stack">
      <button class="btn primary big" id="linkCopy">Copy for Untap</button>
      ${lost ? '' : `<button class="btn" id="linkSave">${have ? `Update “${esc(have.name)}” on this device` : 'Add deck to this device'}</button>`}
    </div>
    ${lost ? '<p class="muted">Some cards couldn’t be found, so the deck isn’t saved here (it would be missing them). You can still copy the rest.</p>'
      : have ? '<p class="muted">Updating replaces this device’s copy of the deck with the one in the link (you can Undo).</p>' : ''}`);
  $('#linkCopy').onclick = () => copyText(deckText(shown), 'Deck list copied — paste it into Untap’s deck import');
  if (!lost) $('#linkSave').onclick = () => { saveLinkedDeck(link, cards); hideModal(); };
  return true;
}
/** Add the linked deck, or replace this device's copy of it (same id). Undo puts back what was there. */
function saveLinkedDeck(link, cards) {
  const now = Date.now();
  const d = link.id && state.decks.find((x) => x.id === link.id);
  // entries keep their place in the link; one this device already had keeps its own added time
  const entries = (old) => cards.map((e, i) => {
    const was = old.find((x) => x.cardId === e.cardId && !!x.foil === e.foil && x.board === e.board);
    return { cardId: e.cardId, foil: e.foil, qty: e.qty, board: e.board, added: was?.added || now - (cards.length - i) };
  });
  if (d) {
    const before = { name: d.name, format: d.format, cards: d.cards };
    Object.assign(d, { name: link.name, format: link.format, cards: entries(d.cards) });
    save(); openDeckId = d.id; setView('decks'); renderAll();
    toast(`Updated ${d.name}`, 'Undo', () => { Object.assign(d, before); save(); renderAll(); });
    return d;
  }
  const nd = { id: link.id && !state.decks.some((x) => x.id === link.id) ? link.id : uid(), name: link.name, format: link.format, created: now, cards: entries([]) };
  state.decks.push(nd); save(); openDeckId = nd.id; setView('decks'); renderAll();
  toast(`Added ${nd.name}`, 'Undo', () => { state.decks = state.decks.filter((x) => x !== nd); if (openDeckId === nd.id) openDeckId = null; save(); renderAll(); });
  return nd;
}

function importDialog(dest) {
  showModal(`<h2>Import list</h2>
    <p class="muted">Paste a list — <code>4 Lightning Bolt</code>, <code>1 Sol Ring (C21) 263</code>, lines after “Sideboard” go to the sideboard — or choose a CSV export from Moxfield, Archidekt, ManaBox or Deckbox (exact printings, foil, and trade counts for the collection).</p>
    <textarea id="impText" placeholder="1 Sol Ring&#10;1 Arcane Signet&#10;..."></textarea>
    <div class="row gap" style="margin-top:10px"><label class="btn ghost">Choose file<input type="file" id="impFile" accept=".csv,.txt,text/*" hidden></label><button class="btn primary grow" id="impGo">Import to ${esc(destLabel(dest))}</button></div>
    <p class="muted" id="impStatus"></p>`);
  $('#impFile').onchange = async (e) => { const f = e.target.files[0]; if (f) $('#impText').value = await f.text(); };
  $('#impGo').onclick = async () => {
    $('#impGo').disabled = true;
    try { await importList($('#impText').value, dest, (m) => ($('#impStatus').textContent = m)); }
    finally { const b = $('#impGo'); if (b) b.disabled = false; }
  };
}
function splitCsv(l) { // one CSV line: "" inside quotes is a literal quote ("Set ""One""" -> Set "One")
  const r = []; let cur = '', q = false;
  for (let i = 0; i < l.length; i++) {
    const ch = l[i];
    if (ch === '"' && q && l[i + 1] === '"') { cur += '"'; i++; } // "" inside quotes: a literal quote
    else if (ch === '"') q = !q;
    else if (ch === ',' && !q) { r.push(cur); cur = ''; }
    else cur += ch;
  }
  r.push(cur);
  return r.map((s) => s.trim());
}
/** Which column holds a field: an exact header name wins, then one starting with it ("collector number" for "collector"). */
function colAt(cols, ...keys) {
  for (const k of keys) { const i = cols.findIndex((x) => x === k); if (i >= 0) return i; }
  for (const k of keys) { const i = cols.findIndex((x) => x.startsWith(k)); if (i >= 0) return i; }
  return -1;
}
const SET_CODE = /^[a-z0-9]{2,6}$/i, SCRYFALL_ID = /^[0-9a-f-]{36}$/i;
/** One of these apps' CSV exports, or null when the header row is just a plain list CSV (Count,Name). */
function csvFormatOf(cols) {
  const has = (...ks) => ks.every((k) => cols.includes(k));
  if (has('manabox id')) return 'ManaBox';
  if (has('tradelist count', 'edition', 'card number')) return 'Deckbox';
  if (has('tradelist count', 'edition')) return 'Moxfield';
  if (has('edition code') || has('category')) return 'Archidekt';
  return 'CSV';
}
function boardOfCell(v, fallback) {
  // a cell can hold several categories ("Ramp,Commander"): any board name among them decides
  const tags = String(v || '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (!tags.length) return fallback;
  if (tags.some((t) => /^commanders?$/.test(t))) return 'commander';
  if (tags.some((t) => /^(side|sideboard)$/.test(t))) return 'side';
  if (tags.some((t) => /^(maybeboard|maybe|considering)$/.test(t))) return 'maybe';
  return 'main';
}
function parseList(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/); // a BOM before the header is fine
  const out = []; let board = 'main';
  let csvCols = null, format = '', first = true;
  lines.forEach((raw) => {
    const l = raw.trim(); if (!l) return;
    const isFirst = first; first = false; // the header is the first non-empty line (blank lines before it are fine)
    if (isFirst && /name/i.test(l) && l.includes(',')) { // header row: which app's CSV is this?
      csvCols = splitCsv(l).map((s) => s.toLowerCase());
      format = csvFormatOf(csvCols);
      return;
    }
    if (/^(sideboard|side ?board:?|sb:?)$/i.test(l)) { board = 'side'; return; }
    if (/^(commander|commanders):?$/i.test(l)) { board = 'commander'; return; }
    if (/^(maybeboard|maybe|considering):?$/i.test(l)) { board = 'maybe'; return; }
    if (/^(deck|main ?deck|mainboard):?$/i.test(l)) { board = 'main'; return; }
    if (/^(\/\/|#)/.test(l)) return;
    if (csvCols) {
      const c = splitCsv(l);
      // an import only adds: a negative Count must not lower qty (and leave trade > qty)
      const get = (...ks) => { for (const k of ks) { const j = colAt(csvCols, ...k); if (j >= 0 && c[j]) return c[j]; } return ''; };
      const qty = Math.max(1, parseInt(get(['count', 'quantity', 'qty'])) || 1);
      let nameI = -1; // the card's name: a "card number" column is never the name
      for (const k of ['name', 'card name', 'card']) { const j = colAt(csvCols, k); if (j >= 0 && !/^card number/.test(csvCols[j])) { nameI = j; break; } }
      const name = nameI >= 0 ? (c[nameI] || '') : '';
      // set code columns by exact header; Deckbox's Edition and any "set name" column hold a set NAME
      // ("Mirage" would pass for a code), which importList turns into a code through Scryfall's set list
      const exact = (...ks) => { for (const k of ks) { const j = csvCols.indexOf(k); if (j >= 0 && c[j]) return c[j]; } return ''; };
      const codeCell = exact('set code', 'edition code', 'set', 'setcode', ...(format === 'Deckbox' ? [] : ['edition']));
      const setNameCell = exact('set name', 'edition name', ...(format === 'Deckbox' ? ['edition'] : []));
      const set = SET_CODE.test(codeCell) ? codeCell.toLowerCase() : '';
      const cn = get(['collector number', 'collector', 'card number']);
      const foilCell = get(['foil', 'finish', 'printing']).toLowerCase();
      const idCell = get(['scryfall id', 'scryfall_id']);
      const tradeCell = parseInt(get(['tradelist count', 'trade count', 'trade']), 10);
      const item = {
        qty, name, set,
        cn: String(cn || ''),
        // "foil", "etched", "Etched Foil", "yes", "true" — but not "nonfoil" / "non-foil"
        foil: !/^non-?foil$/.test(foilCell) && /foil|etched|^(yes|true)$/.test(foilCell),
        board: boardOfCell(get(['board', 'category', 'section']), board),
      };
      if (SCRYFALL_ID.test(idCell)) item.id = idCell;
      if (!set && (setNameCell || codeCell)) item.setName = setNameCell || codeCell; // resolved to a code on import
      if (Number.isInteger(tradeCell) && tradeCell > 0) item.trade = tradeCell;
      // condition and language (collection imports keep them; anything unknown stays Near Mint / English)
      // (only when it isn't the default: an item with neither is Near Mint, English)
      const cond = condFromText(get(['condition'])), lang = langFromText(get(['language', 'lang']));
      if (cond && cond !== 'NM') item.cond = cond;
      if (lang && lang !== 'en') item.lang = lang;
      out.push(item);
      return;
    }
    let m = l.match(/^(?:SB:\s*)?(\d+)\s*x?\s+(.+)$/i); let qty = 1, rest = l;
    if (m) { qty = +m[1]; rest = m[2]; }
    const foil = /\*F\*|\*E\*|\(foil\)/i.test(rest); rest = rest.replace(/\*F\*|\*E\*|\(foil\)/gi, '').trim();
    // Moxfield/Archidekt "copy as text": *E* is etched, and their trailing [Category] / ^tag,#color^ annotations
    rest = rest.replace(/(?:\s*\[[^\]\n]*\]|\s*\^[^^\n]*\^)+\s*$/, '').trim();
    // collector numbers: 263, 263a, ★, ELD-123, 1.5, 1† — any run without spaces or parentheses
    const pm = rest.match(/^(.*?)\s+\(([A-Za-z0-9]{2,6})\)\s*([^\s()]+)?\s*$/);
    const item = pm ? { qty, name: pm[1], set: pm[2].toLowerCase(), cn: pm[3] || '', foil, board } : { qty, name: rest, set: '', cn: '', foil, board };
    if (/^SB:/i.test(l)) item.board = 'side';
    out.push(item);
  });
  const items = out.filter((x) => x.name);
  return Object.assign(items, { format: format || 'text' }); // which app's export this was (the import report names it)
}
/** Whether a row's name is this card: accents and Æ folded ("Lim-Dul" is "Lim-Dûl"), and either face of a
    split or double-faced card ("Ice" is "Fire // Ice"). */
function sameCardName(cardName, rowName) {
  const fold = (s) => norm(String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/æ/gi, 'ae'));
  const want = fold(rowName);
  return fold(cardName) === want || String(cardName).split(' // ').some((f) => fold(f) === want || fold(f) === fold(frontName(rowName)));
}
/** How to look one parsed row up on Scryfall: the exact printing when the row carries it. */
function identifierOf(x) {
  if (x.id) return { id: x.id };
  if (x.set && x.cn) return { set: x.set, collector_number: x.cn };
  // Scryfall's name identifiers miss a full "Fire // Ice" but find its front face, "Fire"
  if (x.set) return { name: frontName(x.name), set: x.set };
  return { name: frontName(x.name) };
}
/** A set's code from its (lowercased) name — the shared /sets cache (see scryfallSets). */
async function setCodeOfName(name) {
  const sets = await scryfallSets();
  // the last set with that name wins, as before the shared cache (two sets can share a name)
  const want = String(name).trim().toLowerCase();
  return sets.filter((x) => x.name.toLowerCase() === want).pop()?.code || '';
}
async function importList(text, dest, report) {
  const items = parseList(text);
  if (!items.length) return report('Nothing to import.');
  const label = items.format === 'text' ? 'Imported' : items.format === 'CSV' ? 'CSV: imported' : items.format + ' CSV: imported';
  // Look everything up first; only add cards once every lookup has succeeded,
  // so a network failure part-way leaves the list untouched and a retry can't double-add.
  const plan = [], failed = [];
  const boardOf = (it) => (['main', 'side', 'commander', 'maybe'].includes(it.board) ? it.board : 'main');
  let namedOnly = 0;
  try {
    // rows that name their set (Deckbox) get its code, so set + collector number finds the exact printing
    for (const it of items) if (it.setName && !it.set) it.set = await setCodeOfName(it.setName);
    for (let i = 0; i < items.length; i += 75) {
      const chunk = items.slice(i, i + 75);
      const ids = chunk.map(identifierOf);
      report(`Looking up ${i + chunk.length} / ${items.length}…`);
      const r = await sf('/cards/collection', { method: 'POST', body: JSON.stringify({ identifiers: ids }) });
      const found = r.data.map(cache);
      // Scryfall returns found cards in order, omitting not_found ones — match them back up
      const nf = new Set((r.not_found || []).map((x) => JSON.stringify(x)));
      let fi = 0;
      const retry = [];
      chunk.forEach((it, k) => {
        if (nf.has(JSON.stringify(ids[k]))) { retry.push(it); return; }
        const c = found[fi++]; if (!c) return;
        // a set + number that points at a different card than the row names: trust the name instead
        // (a Scryfall id is exact, so it's never second-guessed by a tagged or localized Name cell)
        if (ids[k].set && ids[k].collector_number && it.name && !sameCardName(c.name, it.name)) { retry.push(it); return; }
        plan.push({ id: c.id, it });
        // the row said which printing (a number or a set we couldn't resolve) but was looked up by name alone
        if (ids[k].name && !ids[k].set && (it.cn || it.setName)) namedOnly++;
      });
      for (const it of retry) { // typos / odd spellings: let Scryfall's fuzzy match have a go
        try {
          plan.push({ id: cache(await sf('/cards/named?fuzzy=' + encodeURIComponent(it.name))).id, it });
          // the exact printing didn't match; the name did — the user may have meant a different printing
          if (it.set || it.cn || it.id) namedOnly++;
        } catch (e) { if (e.status === 404) failed.push(it.name); else throw e; }
      }
    }
  } catch (e) { report('Error: ' + e.message + ' — nothing was imported, try again.'); return; }
  let done = 0;
  plan.forEach(({ id, it }) => {
    // a row's condition and language (a file that has none means Near Mint, English — not Settings' default)
    const copy = { cond: it.cond || 'NM', lang: it.lang || 'en' };
    addTo(dest, id, it.foil, it.qty, boardOf(it), copy);
    done += it.qty;
    // trade binder counts come along (collection only): never more than the entry's own qty, so setTrade clamps
    if (dest === 'collection' && it.trade) {
      const e = collectionEntry(id, it.foil, copy);
      // a row marks at most its own copies for trade, never copies the collection already held
      if (e) setTrade(id, it.foil, (e.trade || 0) + Math.min(it.trade, it.qty), copy);
    }
  });
  // one import that added 20+ cards is a big change: the backup reminder can show right away, this session
  if (done >= 20) bigImports++;
  renderAll();
  const note = namedOnly ? ` ${namedOnly} matched by name only — check their printings.` : '';
  report(`${label} ${done} cards.${failed.length ? ' Not found: ' + failed.join(', ') : ''}${note}`);
  // the dialog stays open while its report has something to check (names not found, printings matched by name only)
  if (!failed.length && !namedOnly) { hideModal(); toast(`Imported ${done} cards into ${destLabel(dest)}`); }
}

async function doRefresh(ids) {
  if (!ids.length) return;
  toast('Refreshing prices…');
  try {
    const changed = await refreshPrices(ids);
    renderAll();
    toast(changed ? `Prices updated — ${changed} changed` : 'Prices updated — no changes');
  }
  catch (e) { toast('Price refresh failed: ' + e.message); }
}

// ---------------------------------------------------------------- settings / backup
function safetyKeys() {
  try { return Object.keys(localStorage).filter((k) => k.startsWith(BACKUP_PREFIX)).sort(); } catch { return []; }
}

// ---- the backup reminder (release 21): the data lives only on this phone, so offer a one-tap backup
/** A short fingerprint of what a backup protects: the collection and the decks. Not the card cache
    (re-fetchable), not settings, not recent scans — so "nothing changed" means exactly that. */
function dataSig() {
  const s = JSON.stringify({ c: state.collection, d: state.decks });
  let h = 5381; // djb2
  for (let i = 0; i < s.length; i++) h = (h * 33 + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
/** How many copies there are to protect: the collection plus every deck. */
function cardCount() {
  return [...state.collection, ...state.decks.flatMap((d) => d.cards)].reduce((n, e) => n + (Number(e.qty) || 0), 0);
}
// 20+ card imports this session (not saved), and how many of them the last backup's file includes: a big
// import the latest backup doesn't hold lets the reminder show right away
let bigImports = 0, bigImportsBackedUp = 0;
/** True when a backup is worth offering: something to protect, changed since the last one, not
    snoozed, saving works — and never backed up, 14+ days since, or a big change since. */
function backupDue(now = Date.now()) {
  const s = state.settings;
  // cheap checks first: this runs on every renderAll, and dataSig() serializes the whole collection
  // a clock that was wrong (set ahead, then fixed) mustn't silence the reminder: a snooze longer than
  // 3 days from now, or a backup "in the future", is ignored
  const snooze = s.backupSnooze > now + 3 * 864e5 ? 0 : s.backupSnooze;
  const at = s.backupAt > now ? 0 : s.backupAt;
  if (saveBlocked || now < snooze) return false;
  if (!(!at || now - at >= 14 * 864e5 || bigImports > bigImportsBackedUp)) return false;
  return cardCount() >= 10 && dataSig() !== s.backupSig;
}
/** How the banner and Settings word how long ago the last backup was. */
function lastBackupText(now = Date.now()) {
  const at = Number(state.settings.backupAt) || 0;
  if (!at) return 'Last backup: never';
  const days = Math.floor((now - at) / 864e5);
  return 'Last backup: ' + (days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`);
}
/** Share the backup file (a phone's share sheet) or download it. True when the file went out,
    false when the user cancelled the share sheet. Same file name and content as ever. */
let exporting = false; // a backup export is open (the share sheet): a second tap waits for it
async function exportBackup() {
  if (exporting) return null; // a double tap would make the share sheet fail and fall through to a download
  exporting = true;
  try {
    // the fingerprint of exactly what goes into the file, taken now (not after the share sheet closes)
    const sig = dataSig(), imports = bigImports; // what's in the file, as it's built
    const file = new File([JSON.stringify({ app: 'mtgscan', v: 1, at: new Date().toISOString(), ...persistable() })], `mtg-scanner-backup-${new Date().toISOString().slice(0, 10)}.json`, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return { how: 'shared', sig, imports }; } catch (e) { if (e.name === 'AbortError') return null; }
    }
    // no share sheet: a download, which can't be confirmed — the toast asks to check Files
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    return { how: 'downloaded', sig, imports };
  } finally { exporting = false; }
}
/** After an export: record it and say so (a download can't be confirmed, so it asks to check Files).
    `r` is exportBackup's result: { how, sig }, or null when nothing went out. */
function backupDone(r) {
  if (!r) return false;
  const how = r === true ? 'shared' : r.how; // (true: a test stub)
  recordBackup(Date.now(), r.sig, r.imports);
  toast(how === 'downloaded' ? 'Backup downloaded — check your Files' : 'Backup saved');
  return true;
}
/** A backup went out just now: remember when and what it holds, clear the snooze and any big-change
    flag, save, refresh the Settings line, and hide the reminder. */
function recordBackup(now = Date.now(), sig = dataSig(), imports = bigImports) {
  state.settings.backupAt = now;
  state.settings.backupSig = sig || dataSig(); // what the file holds (taken when it was built)
  state.settings.backupSnooze = 0;
  // only the big imports the file holds count as backed up (one made while the share sheet was open doesn't)
  bigImportsBackedUp = Math.max(bigImportsBackedUp, imports ?? bigImports);
  save();
  const line = $('#lastBackup');
  if (line) line.textContent = lastBackupText(now);
  renderBackupBanner(now);
}
/** The reminder banner at the top of the content (it scrolls away with the page and covers
    nothing): filled and shown only while a backup is due. */
let bannerText = ''; // what the banner says now: it's only rebuilt when that changes
function renderBackupBanner(now = Date.now()) {
  const b = $('#backupBanner');
  if (!backupDue(now)) { b.classList.add('hidden'); return; }
  const text = lastBackupText(now);
  b.classList.remove('hidden');
  // renderAll runs often: rebuilding the same banner would make VoiceOver re-read it (role="status")
  // and could swallow a tap that lands mid-rebuild
  if (text === bannerText && $('#backupNow')) return;
  bannerText = text;
  b.innerHTML = `<p>Your cards live only on this phone.</p>
    <p class="muted">${esc(text)}.</p>
    <div class="actions"><button class="btn small primary" id="backupNow">Back up now</button><button class="btn small ghost" id="backupLater">Later</button></div>`;
  // a cancelled share sheet keeps the banner: maybe next time
  $('#backupNow').onclick = async () => backupDone(await exportBackup());
  // 3 days from the tap (never before the render's time, so a test's fixed clock still works)
  $('#backupLater').onclick = () => { state.settings.backupSnooze = Math.max(now, Date.now()) + 3 * 864e5; save(); b.classList.add('hidden'); };
}
function openSettings() {
  const bytes = (localStorage.getItem(STORE_KEY) || '').length;
  showModal(`<h2>Settings & backup</h2>
    <label class="toggle"><input type="checkbox" id="setSound" ${state.settings.sound ? 'checked' : ''}> Beep when a card is recognized</label>
    <label class="toggle"><input type="checkbox" id="setAlsoColl" ${state.settings.alsoCollection ? 'checked' : ''}> When adding to a deck, also add to my collection</label>
    <p class="muted">Scans, Add in a card's popup, and “Add all to…” then put the same copies in your collection too (Undo on a scan takes it out of both). Importing a deck list never does.</p>
    <h3>New copies</h3>
    <div class="form-grid">
      <label class="field"><span>Condition</span><select id="setCond">${condOptions(newCopy().cond)}</select></label>
      <label class="field"><span>Language</span><select id="setLang">${langOptions(newCopy().lang)}</select></label>
    </div>
    <p class="muted">What scanned and added cards go into your collection as. Change one copy in its card popup (Your copies).</p>
    <label class="toggle"><input type="checkbox" id="setOldCards" ${state.settings.oldCards ? 'checked' : ''}> Scanning old cards (1993–2003)</label>
    <p class="muted">Auto-scan then also tries the old-card name reading on every frame. It's slower, so leave it off for newer cards. The shutter and Photo buttons always try it.</p>
    <p class="muted">“Exact printing” on the Scan tab also reads the set code / collector number at the bottom of newer cards (2015+) so the right version and price are picked. Turn it off for faster scanning.</p>
    <h3>Scan jig</h3>
    <label class="toggle"><input type="checkbox" id="setJig" ${state.settings.jig ? 'checked' : ''}> Scanning in the jig</label>
    <p class="muted">Same as “Jig” on the Scan tab: uses the jig’s own lens (Auto the first time), keeps the torch off, starts auto-scan with the camera, and counts a card sliding down the chute as a new card. “Calibrate” then shows which shims and spacers line the card up.</p>
    <label class="field"><span>Card guide size</span><select id="setGuide">${GUIDE_SIZES.map(([g, name]) => `<option value="${g}"${g === guideSize() ? ' selected' : ''}>${esc(name)}</option>`).join('')}</select></label>
    <p class="muted">Full fits a card held close, or the jig with the Auto lens. If Auto won’t focus in the jig, pick Ultra wide (0.5×) on the camera and Small here.</p>
    <h3>Backup</h3>
    <p class="muted">Your data lives only on this phone (${(bytes / 1024).toFixed(0)} KB). Export a backup now and then — it's one file you can save to iCloud Drive / Files.</p>
    <div class="row gap wrap"><button class="btn" id="bkExport">Export backup</button><label class="btn">Restore backup<input type="file" id="bkImport" accept=".json,application/json" hidden></label></div>
    <p class="muted" id="lastBackup">${esc(lastBackupText())}</p>
    ${safetyKeys().length ? `<h3>Safety copies</h3><p class="muted">Saved automatically before data upgrades, or when saved data couldn't be read. Download one, then use Restore backup to load it.</p><div class="row gap wrap">${safetyKeys().map((k) => `<button class="btn small" data-safety="${esc(k)}">${esc(k.slice(BACKUP_PREFIX.length))}</button>`).join('')}</div>` : ''}
    <h3>Export</h3>
    <div class="row gap wrap"><button class="btn" id="exAll">All decks + collection CSV</button></div>
    <h3>Danger zone</h3>
    <div class="row gap wrap"><button class="btn danger" id="clrCache">Clear unused card cache</button></div>
    <p class="muted">Card data & prices from <a class="muted" href="https://scryfall.com" target="_blank" rel="noopener">Scryfall</a>. Not affiliated with Wizards of the Coast.</p>`);
  $$('[data-safety]').forEach((b) => (b.onclick = () => {
    const raw = localStorage.getItem(b.dataset.safety) || '';
    let body = raw; try { body = JSON.stringify({ app: 'mtgscan', ...JSON.parse(raw) }); } catch {}
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
    a.download = 'mtg-scanner-' + b.dataset.safety.slice(BACKUP_PREFIX.length) + '.json'; a.click();
  }));
  $('#setSound').onchange = (e) => { state.settings.sound = e.target.checked; save(); };
  $('#setOldCards').onchange = (e) => { state.settings.oldCards = e.target.checked; save(); };
  $('#setJig').onchange = (e) => setJig(e.target.checked);
  $('#setGuide').onchange = (e) => { state.settings.guide = Number(e.target.value) || 92; save(); applyGuide(); };
  $('#setAlsoColl').onchange = (e) => { state.settings.alsoCollection = e.target.checked; save(); };
  $('#setCond').onchange = (e) => { state.settings.cond = condOf({ cond: e.target.value }); save(); };
  $('#setLang').onchange = (e) => { state.settings.lang = langOf({ lang: e.target.value }); save(); };
  $('#bkExport').onclick = async () => backupDone(await exportBackup());
  $('#bkImport').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (data.app !== 'mtgscan') throw new Error('Not an MTG Scanner backup');
      validateBackup(data);
      // a backup from a newer app can't be read safely by this one; an older one is upgraded like saved data
      if ((Number(data.schema) || 1) > SCHEMA) throw new Error('This backup is from a newer version of the app — update first');
      if (!confirm('Replace everything on this phone with this backup?')) return;
      const { app, v, at, ...rest } = migrate(data);
      state = Object.assign(defaultState(), rest);
      state.settings = Object.assign(defaultState().settings, state.settings);
      // you hold this backup's file, so it counts as your latest backup (its own backupAt/backupSig describe
      // the backup before it): no reminder right after a restore
      Object.assign(state.settings, { backupAt: Date.now(), backupSig: dataSig(), backupSnooze: 0 });
      bigImportsBackedUp = bigImports; // imports before the restore are gone with the data they changed
      saveBlocked = null; save(); hideModal(); renderAll(); toast('Backup restored');
    } catch (err) { toast('Restore failed: ' + err.message); }
  };
  $('#exAll').onclick = () => {
    const all = [...state.collection.map((e) => ({ ...e, board: 'collection' })), ...state.decks.flatMap((d) => d.cards.map((e) => ({ ...e, board: d.name + ' / ' + e.board })))];
    downloadCsv('mtg-everything', all);
  };
  $('#clrCache').onclick = () => {
    const keep = new Set([...state.collection, ...state.recent, ...state.decks.flatMap((d) => d.cards)].map((e) => e.cardId));
    const before = Object.keys(state.cards).length;
    Object.keys(state.cards).forEach((id) => { if (!keep.has(id)) delete state.cards[id]; });
    save(); toast(`Removed ${before - Object.keys(state.cards).length} cached cards`);
  };
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
function validateBackup(d) {
  const bad = (m) => { throw new Error('Backup looks damaged (' + m + ')'); };
  if (!d.cards || typeof d.cards !== 'object' || Array.isArray(d.cards)) bad('cards');
  for (const k of ['collection', 'decks', 'recent']) if (!Array.isArray(d[k])) bad(k);
  const entry = (e, needQty) => {
    if (!e || typeof e !== 'object' || !SAFE_ID.test(String(e.cardId))) bad('card id');
    if (needQty && !(Number.isFinite(e.qty) && e.qty > 0)) bad('quantity');
  };
  d.collection.forEach((e) => {
    entry(e, true);
    // trade (trade binder) is optional, but when present it must be a whole number from 0 to qty
    if ('trade' in e && !(Number.isInteger(e.trade) && e.trade >= 0 && e.trade <= e.qty)) bad('trade count');
    // condition and language (release 19) are optional short codes; anything unknown reads as NM / English
    for (const k of ['cond', 'lang']) if (k in e && !(typeof e[k] === 'string' && e[k].length <= 8)) bad(k === 'cond' ? 'condition' : 'language');
  });
  d.recent.forEach((e) => entry(e, false));
  d.decks.forEach((dk) => {
    if (!dk || !SAFE_ID.test(String(dk.id)) || typeof dk.name !== 'string' || !Array.isArray(dk.cards)) bad('deck');
    dk.cards.forEach((e) => entry(e, true));
  });
  Object.entries(d.cards).forEach(([k, c]) => { if (!SAFE_ID.test(k) || !c || c.id !== k) bad('card data'); });
}

// ---------------------------------------------------------------- modal & views
function showModal(html) {
  const body = $('#modalBody');
  body.innerHTML = html; body.scrollTop = 0; // a new screen starts at its top, under the close button
  $('#modal').classList.remove('hidden');
}
let modalSeq = 0;
function hideModal() { modalSeq++; $('#modal').classList.add('hidden'); $('#modalBody').innerHTML = ''; }
const TITLES = { scan: 'Scan', search: 'Search', collection: 'Collection', decks: 'Decks' };
function setView(v) {
  $$('.view').forEach((s) => s.classList.toggle('active', s.id === 'view-' + v));
  $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.view === v));
  $('#viewTitle').textContent = TITLES[v];
  if (v !== 'scan') stopAuto();
  if (v !== 'search') state.settings.searchDest = null;
  if (v === 'scan') renderDestSelect();
  window.scrollTo(0, 0);
}
function renderAll() { renderDestSelect(); renderRecent(); renderCollection(); renderDecks();
  $('#searchOwned').checked = !!state.settings.searchOwned; // stays in sync after a backup restore
  $('#tradeOnly').checked = !!state.settings.tradeOnly;
  applyGuide(); renderJig();
  if (searchCards.length) renderSearchResults();
  renderBackupBanner();
}

// qty buttons and card opening via delegation
document.addEventListener('click', (e) => {
  const q = /** @type {HTMLElement} */ (/** @type {HTMLElement} */ (e.target).closest('[data-q]'));
  if (q) {
    const li = q.closest('li'), id = li.dataset.id, foil = li.dataset.foil === '1', delta = +q.dataset.q;
    const inDeck = q.closest('#deckDetail'); const dest = inDeck ? openDeckId : 'collection';
    const copy = !inDeck && li.dataset.cond ? { cond: li.dataset.cond, lang: li.dataset.lang } : null; // a collection row's copy
    if (delta > 0) addTo(dest, id, foil, 1, li.dataset.board || 'main', copy); else removeFrom(dest, id, foil, 1, li.dataset.board || 'main', copy);
    renderAll(); return;
  }
  const fix = /** @type {HTMLElement} */ (e.target).closest('[data-own-fix]');
  if (fix) {
    const li = fix.closest('li');
    ownDeckCard(openDeckId, li.dataset.id, li.dataset.foil === '1');
    return;
  }
  const o = /** @type {HTMLElement} */ (e.target).closest('[data-open]');
  if (o) openFromEl(o);
});
// ---------------------------------------------------------------- hover preview (release 30)
// On a computer (a mouse that hovers), resting on a card's picture or name shows the card big beside the
// pointer, so a deck can be read without opening each card. Phones (no hover) never see it.
const HOVER_W = 260, HOVER_H = Math.round(HOVER_W * 680 / 488); // Scryfall's "normal" image shape
/** The big image for a card id: saved cards, then the current search results. */
function hoverImgOf(id) {
  const c = state.cards[id] || searchCards.find((x) => x.id === id);
  return c?.img || c?.thumb || '';
}
/** Where the preview goes: right of the pointer, or left of it near the right edge; kept inside the window. */
function hoverPos(x, y, w = window.innerWidth, h = window.innerHeight) {
  const left = x + 24 + HOVER_W <= w - 8 ? x + 24 : Math.max(8, x - 24 - HOVER_W);
  const top = Math.min(Math.max(8, y - HOVER_H / 2), Math.max(8, h - HOVER_H - 8));
  return { left, top };
}
function initHoverPreview() {
  if (!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) return;
  const box = document.createElement('img');
  box.className = 'hover-card'; box.alt = '';
  document.body.appendChild(box);
  let on = null;
  const hide = () => { on = null; box.classList.remove('show'); };
  const place = (e) => { const p = hoverPos(e.clientX, e.clientY); box.style.left = p.left + 'px'; box.style.top = p.top + 'px'; };
  document.addEventListener('mouseover', (e) => {
    const o = /** @type {HTMLElement} */ (/** @type {HTMLElement} */ (e.target).closest?.('[data-open]'));
    // not inside a popup: the popup already shows the card big
    if (!o || o.closest('#modal')) { if (on) hide(); return; }
    if (o === on) return;
    const src = hoverImgOf(o.dataset.open);
    if (!src) return hide();
    on = o; place(e);
    if (box.getAttribute('src') !== src) box.src = src;
    box.classList.add('show');
  });
  document.addEventListener('mousemove', (e) => { if (on) place(e); });
  document.addEventListener('mousedown', hide); // a click opens the card
  window.addEventListener('scroll', hide, true);
  window.addEventListener('blur', hide);
}

/** Open the card an element points at (data-open), adding to the open deck by default when in the Decks view. */
function openFromEl(o) {
  return openCard(o.dataset.open, { defaultDest: state.settings.searchDest || (openDeckId && $('#view-decks').classList.contains('active') ? openDeckId : undefined) });
}
// keyboard: Enter or Space on a focusable card link (role="button", e.g. Stats card names) opens it like a tap
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const o = /** @type {HTMLElement} */ (e.target).closest?.('[data-open][role="button"]');
  if (!o) return;
  e.preventDefault(); // Space would otherwise scroll the page
  openFromEl(o);
});

/** Sticky "a new release is waiting" notice: Reload swaps to it, or reloads directly if another tab already did. */
function offerUpdate(worker) {
  toast('A new version is ready', 'Reload', () => {
    worker.postMessage('SKIP_WAITING');
    if (worker.state === 'activated' || worker.state === 'redundant') location.reload();
  }, { sticky: true });
}

// ---------------------------------------------------------------- wire up
function init() {
  load();
  $('#collSort').value = sortPref('coll', COLL_SORTS, 'recent'); // before the first render
  renderAll();
  warnIfBlocked();
  renderBackupBanner(); // startup: show the reminder if a backup is due right after load
  $$('.tab').forEach((t) => (t.onclick = () => setView(t.dataset.view)));
  $('#settingsBtn').onclick = openSettings;
  $('#modalClose').onclick = hideModal;
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') hideModal(); });
  // Escape closes it too (a keyboard, or iOS's hardware keyboard)
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#modal').classList.contains('hidden')) hideModal(); });

  $('#destSelect').onchange = (e) => handleNewDeckOption(e.target, (id) => { state.settings.dest = id || 'none'; save(); renderDestSelect(); });
  $$('.seg-btn').forEach((b) => (b.onclick = () => setScanMode(b.dataset.mode === 'multi')));
  applyGuide(); renderJig();
  if (state.settings.jig) setScanMode(true);
  $('#jigToggle').onchange = (e) => setJig(e.target.checked);
  $('#calBtn').onclick = () => (cal.on ? stopCalibrate() : startCalibrate());
  $('#exactToggle').checked = state.settings.exact;
  $('#exactToggle').onchange = (e) => { state.settings.exact = e.target.checked; save(); };
  $('#startCamBtn').onclick = startCamera;
  $('#shutterBtn').onclick = scanOnce;
  $('#autoBtn').onclick = () => (cam.auto ? stopAuto() : startAuto());
  $('#photoInput').onchange = (e) => { const f = e.target.files[0]; if (f) scanPhoto(f); e.target.value = ''; };
  $('#manualBtn').onclick = () => manualEntry();
  $('#recentReviewBtn').onclick = () => openScanReview({ checks: false });
  $('#checkBtn').onclick = () => openScanReview({ checks: true });
  $('#recentClearBtn').onclick = () => { if (state.recent.length && confirm('Clear recent scans? (Cards already added to your collection or decks stay there.)')) { state.recent = []; save(); renderRecent(); } };
  $('#recentAddAllBtn').onclick = () => {
    const items = state.recent.filter((r) => state.cards[r.cardId] && (!r.dest || r.dest === 'none'));
    if (!items.length) return toast('No unsaved scans to add');
    showModal(`<h2>Add ${items.length} unsaved scans to…</h2><select id="bulkDest" style="width:100%">${destOptions('collection', { includeNone: false })}</select>
      <button class="btn primary big" style="width:100%;margin-top:12px" id="bulkGo">Add</button>`);
    $('#bulkDest').onchange = (e) => handleNewDeckOption(e.target, (id) => ($('#bulkDest').innerHTML = destOptions(id || 'collection', { includeNone: false })));
    $('#bulkGo').onclick = () => {
      const dest = $('#bulkDest').value;
      const also = alsoToCollection(dest);
      // like a scan: each entry remembers the collection copy it added, so Undo / Review change that copy
      const copy = dest === 'collection' || also ? newCopy() : null;
      items.forEach((r) => {
        addTo(dest, r.cardId, r.foil, 1, 'main', copy); r.dest = dest;
        if (also) { addTo('collection', r.cardId, r.foil, 1, 'main', copy); r.alsoColl = true; }
        if (copy) Object.assign(r, copy);
      });
      save(); hideModal(); renderAll(); toast(`Added ${items.length} cards to ${destLabel(dest)}${also ? ' + Collection' : ''}`);
    };
  };

  $('#searchOwned').checked = !!state.settings.searchOwned;
  $('#searchOwned').onchange = (e) => { state.settings.searchOwned = e.target.checked; save(); renderSearchResults(); };
  $('#tradeOnly').checked = !!state.settings.tradeOnly;
  $('#tradeOnly').onchange = (e) => { state.settings.tradeOnly = e.target.checked; save(); renderCollection(); };
  attachAutocomplete($('#searchInput'), $('#suggestList'), (name) => runSearch(`!"${name}"`));
  $('#searchForm').onsubmit = (e) => { e.preventDefault(); const q = $('#searchInput').value.trim(); if (q) runSearch(q); };
  $('#moreBtn').onclick = () => searchNext && runSearch('', true);

  $('#collFilter').oninput = renderCollection;
  $('#collSort').onchange = () => { setSortPref('coll', $('#collSort').value); renderCollection(); };
  $('#collFiltersBtn').onclick = () => { // the panel fills only when opened, so typing in it keeps focus
    const open = $('#collFilters').classList.contains('hidden');
    $('#collFilters').classList.toggle('hidden', !open);
    if (open) renderCollFilters();
    updateCollFiltersBtn();
  };
  $('#collRefreshBtn').onclick = () => doRefresh(state.collection.map((e) => e.cardId));
  $('#collCsvBtn').onclick = () => openExport('Collection', state.collection);
  $('#collImportBtn').onclick = () => importDialog('collection');
  $('#collSetsBtn').onclick = () => openSetCompletion();
  $('#tradeCopy').onclick = () => copyText(tradeText(), 'Trade list copied');
  $('#tradeCsv').onclick = () => downloadCsv('mtg-trade-binder', tradeEntries().map((e) => ({ cardId: e.cardId, foil: e.foil, qty: e.trade, cond: condOf(e), lang: langOf(e) })));
  $('#newDeckBtn').onclick = () => { const n = prompt('Deck name?'); if (n && n.trim()) { const d = createDeck(n.trim()); openDeckId = d.id; renderDecks(); } };
  $('#sharedBtn').onclick = openSharedCards; // the Shared cards modal, next to New deck

  document.addEventListener('visibilitychange', () => { if (document.hidden) stopCamera(); });
  $('#camSelect').onchange = (e) => switchCamera(e.target.value);
  navigator.mediaDevices?.addEventListener?.('devicechange', () => { if (cam.stream) listCameras(); });

  // auto-refresh prices older than a day, in the background
  const stale = Object.values(state.cards).filter((c) => Date.now() - (c.updated || 0) > 864e5).map((c) => c.id);
  const used = new Set([...state.collection, ...state.decks.flatMap((d) => d.cards)].map((e) => e.cardId));
  const todo = stale.filter((id) => used.has(id));
  if (todo.length && navigator.onLine) refreshPrices(todo).then(renderAll).catch(() => {});

  initHoverPreview();
  // a deck link (#deck=…): opened in a new tab, or pasted into this one while it's open
  openDeckLink(location.hash);
  window.addEventListener('hashchange', () => openDeckLink(location.hash));

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    // every open copy of the app reloads when a new release takes over, not just the one that tapped Reload
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloading) { reloading = true; location.reload(); } });
    navigator.serviceWorker.register('sw.js').then((reg) => {
      if (reg.waiting && navigator.serviceWorker.controller) offerUpdate(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w && w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offerUpdate(w); });
      });
    }).catch(() => {});
  }
}
init();

// exposed for testing in the console
window.__mtg = { cropForOcr, printMatches, findCardEdges, identifyNearGuide, grayOf, boxBlur, identifyFrom, cleanName, parseSetLine, parseOldLine, printingByNumber, parseList, toCsv, exportText, synergyTags, SYNERGY_RULES, ownedBySet, setProgress, scryfallSets, state: () => state };
