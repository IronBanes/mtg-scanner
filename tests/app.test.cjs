'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { app, card, json, ok, failure, saved, storageKey } = require('./harness.cjs');
/** Deck entries without their added time (release 25), which every new deck card carries. */
const untimed = (cards) => json(cards).map(({ added, ...e }) => { assert.equal(typeof added, 'number', 'new deck cards record when they were added'); return e; });

test('loads legacy data with default settings and persists only cards in use', () => {
  const cards = Object.fromEntries(['owned', 'scanned', 'decked', 'unused'].map((id) => [
    id, { id, name: 'Sol Ring', oracle_id: 'sol-ring-oracle', set: 'c21' },
  ]));
  const a = app({ raw: JSON.stringify(saved({
    cards, settings: { exact: false },
    collection: [{ cardId: 'owned', qty: 1 }],
    recent: [{ cardId: 'scanned' }],
    decks: [{ id: 'deck', name: 'My deck', cards: [{ cardId: 'decked', qty: 1, board: 'main' }] }],
  })) });
  assert.deepEqual(json(a.state().settings), { dest: 'none', sound: true, exact: false, searchOwned: false, tradeOnly: false, oldCards: false, alsoCollection: false, cond: 'NM', lang: 'en', backupAt: 0, backupSig: '', backupSnooze: 0, camId: '', camLabel: '', jig: false, jigCamId: '', jigCamLabel: '', guide: 92 });
  a.call('addTo', 'collection', 'owned', false, 2);
  a.flush();
  const data = JSON.parse(a.stored.get(storageKey));
  assert.equal(data.schema, 2);
  assert.equal(data.collection[0].qty, 3);
  assert.deepEqual(Object.keys(data.cards).sort(), ['decked', 'owned', 'scanned']);
  assert.ok(a.state().cards.unused);
});

for (const [label, raw] of [
  ['malformed JSON', '{'],
  ['invalid nested quantity', JSON.stringify(saved({
    decks: [{ id: 'deck', name: 'Deck', cards: [{ cardId: 'sol-ring', qty: 0 }] }],
  }))],
]) {
  test('preserves the original bytes and makes a safety copy for ' + label, () => {
    const a = app({ raw });
    a.call('addTo', 'collection', 'sol-ring', false);
    a.flush();
    assert.equal(a.stored.get(storageKey), raw);
    const copies = [...a.stored].filter(([key]) => /^mtgscan\.safety\.unreadable-/.test(key));
    assert.equal(copies.length, 1);
    assert.equal(copies[0][1], raw);
  });
}

test('a newer save can be read but cannot be overwritten by an older app', () => {
  const raw = JSON.stringify(saved({ schema: 3, collection: [{ cardId: 'sol-ring', qty: 3 }] }));
  const a = app({ raw });
  assert.equal(a.state().collection[0].qty, 3);
  a.call('addTo', 'collection', 'sol-ring', false);
  a.flush();
  assert.equal(a.stored.get(storageKey), raw);
  assert.match(a.element('#toast').innerHTML, /older than your data/);
});

test('storage that cannot be read is never written', () => {
  const a = app({ offlineStorage: true });
  a.call('addTo', 'collection', 'sol-ring', false);
  a.flush();
  assert.equal(a.stored.size, 0);
});

test('backup restore rejects damaged inputs and can recover a blocked save', async () => {
  const a = app({ raw: '{' });
  a.element('#settingsBtn').onclick();
  const restore = async (data) => {
    await a.element('#bkImport').onchange({ target: { files: [{ text: async () => JSON.stringify(data) }] } });
    a.flush();
  };
  await restore(saved());
  assert.equal(a.stored.get(storageKey), '{');
  assert.match(a.element('#toast').innerHTML, /Not an MTG Scanner backup/);
  await restore({ app: 'mtgscan', ...saved({ cards: { a: { id: 'b' } } }) });
  assert.equal(a.stored.get(storageKey), '{');
  assert.match(a.element('#toast').innerHTML, /card data/);
  await restore({ app: 'mtgscan', ...saved({ recent: [{ cardId: 'sol-ring' }] }) });
  assert.deepEqual(JSON.parse(a.stored.get(storageKey)).recent, [{ cardId: 'sol-ring' }]);
});

test('review: a backup with a bad trade count is rejected; an import Count is never negative', async () => {
  const a = app({ raw: '{' });
  a.element('#settingsBtn').onclick();
  const restore = async (data) => {
    await a.element('#bkImport').onchange({ target: { files: [{ text: async () => JSON.stringify(data) }] } });
    a.flush();
  };
  for (const trade of ['<img src=x onerror=alert(1)>', 3, -1, 1.5]) {
    await restore({ app: 'mtgscan', ...saved({ collection: [{ cardId: 'sol-ring', qty: 2, trade }] }) });
    assert.equal(a.stored.get(storageKey), '{', 'rejected: ' + trade);
    assert.match(a.element('#toast').innerHTML, /trade count/);
  }
  await restore({ app: 'mtgscan', ...saved({ collection: [{ cardId: 'sol-ring', qty: 2, trade: 2 }] }) });
  assert.equal(JSON.parse(a.stored.get(storageKey)).collection[0].trade, 2, 'a valid trade count restores');
  assert.deepEqual(json(a.call('parseList', 'Count,Name\n-1,Sol Ring\n0,Opt')).map((x) => x.qty), [1, 1]);
});

test('scan-only logs price checks; bulk add counts each scan once', () => {
  const a = app();
  const c = a.call('cache', card());
  a.element('#foilToggle').checked = true;
  a.call('addScanned', c);
  a.call('addScanned', c);
  assert.equal(a.state().collection.length, 0);
  assert.equal(a.element('#recentTotal').textContent, '2 · $10.00');
  a.element('#recentAddAllBtn').onclick();
  a.element('#bulkDest').value = 'collection';
  a.element('#bulkGo').onclick();
  a.element('#recentAddAllBtn').onclick();
  assert.deepEqual(json(a.state().collection).map(({ cardId, foil, qty }) => ({ cardId, foil, qty })), [
    { cardId: 'sol-ring', foil: true, qty: 2 },
  ]);
  assert.match(a.element('#toast').innerHTML, /No unsaved scans/);
});

test('scan undo removes only its own foil copy and recent entry', () => {
  const a = app();
  const c = a.call('cache', card());
  a.state().settings.dest = 'collection';
  a.call('addTo', 'collection', c.id, false, 2);
  a.element('#foilToggle').checked = true;
  a.call('addScanned', c);
  a.element('button').onclick();
  assert.equal(a.state().recent.length, 0);
  assert.equal(a.state().collection.length, 1);
  assert.equal(a.state().collection[0].foil, false);
  assert.equal(a.state().collection[0].qty, 2);
});

test('totals group printings by card identity and exclude Maybe from deck value', () => {
  const a = app();
  a.call('cache', card());
  a.call('cache', card('alternate', { prices: { usd_etched: '3.75' } }));
  a.call('addTo', 'collection', 'sol-ring', false, 2);
  a.call('addTo', 'collection', 'alternate', true);
  assert.deepEqual(json(a.call('collectionTotals')), { cards: 3, value: 8.75, change: 0, unique: 1 });
  assert.equal(a.call('ownedCount', 'sol-ring-oracle'), 3);
  const d = a.call('createDeck', 'Board tests');
  a.call('addTo', d.id, 'sol-ring', false, 2);
  a.call('addTo', d.id, 'sol-ring', false, 1, 'side');
  a.call('addTo', d.id, 'sol-ring', false, 4, 'maybe');
  a.call('addTo', d.id, 'sol-ring', true);
  a.call('removeFrom', d.id, 'sol-ring', false, 5, 'side');
  assert.deepEqual(json(a.call('deckTotals', d)), { cards: 3, value: 10, change: 0 });
  assert.equal(a.call('deckText', d), '2 Sol Ring\n1 Sol Ring');
  assert.equal(d.cards.find((entry) => entry.board === 'maybe').qty, 4);
});

test('deck text preserves commander and sideboard placement', () => {
  const a = app();
  a.call('cache', card());
  a.call('cache', card('opt', { name: 'Opt' }));
  a.call('cache', card('commander', { name: 'Alela, Artful Provocateur' }));
  const items = [
    { cardId: 'opt', qty: 1, board: 'side' },
    { cardId: 'sol-ring', qty: 2, board: 'main' },
    { cardId: 'commander', qty: 1, board: 'commander' },
    { cardId: 'opt', qty: 3, board: 'maybe' },
  ];
  assert.equal(a.call('deckText', { cards: items }), '1 Alela, Artful Provocateur\n2 Sol Ring\n\nSideboard\n1 Opt');
});

test('CSV quotes commas and escaped quotes and exports the selected finish price', () => {
  const a = app();
  a.call('cache', card('alela', { name: 'Alela, Artful Provocateur', set_name: 'Set "One"' }));
  const csv = a.call('toCsv', [{ cardId: 'alela', qty: 2, foil: true, board: 'side' }, { cardId: 'missing' }]);
  const [header, row, ...rest] = csv.split('\r\n');
  assert.match(header, /^Count,Name,Edition,Set Code,Collector Number,Foil,Board,/);
  // release 19: Condition and Language columns at the end, blank for a deck card
  assert.equal(row, '2,"Alela, Artful Provocateur","Set ""One""",C21,263,foil,side,uncommon,Artifact,5.00,10.00,alela,,');
  assert.deepEqual(rest, []);
  assert.deepEqual(json(a.call('parseList', csv)), [
    { qty: 2, name: 'Alela, Artful Provocateur', set: 'c21', cn: '263', foil: true, board: 'side' },
  ]);
});

test('exportText writes Moxfield collection CSV: every cell quoted, exact printing, trade counts', () => {
  const a = app();
  a.call('cache', card('alela', { name: 'Alela, Artful Provocateur' }));
  a.call('cache', card());
  const csv = a.call('exportText', 'moxfield', [
    { cardId: 'alela', qty: 2, foil: true, trade: 1 },
    { cardId: 'sol-ring', qty: 1 },
    { cardId: 'missing', qty: 5 },
  ]);
  const [head, foil, norm, ...rest] = csv.split('\r\n');
  assert.equal(head, '"Count","Tradelist Count","Name","Edition","Condition","Language","Foil","Tags","Last Modified","Collector Number","Alter","Proxy","Purchase Price"');
  assert.equal(foil, '"2","1","Alela, Artful Provocateur","c21","Near Mint","English","foil","","","263","False","False",""');
  assert.equal(norm, '"1","0","Sol Ring","c21","Near Mint","English","","","","263","False","False",""');
  assert.deepEqual(rest, [], 'a card not in the cache is skipped, like toCsv');
});

test('exportText writes Archidekt CSV: finish, condition, language, printing, board as Category', () => {
  const a = app();
  a.call('cache', card('alela', { name: 'Alela, Artful Provocateur' }));
  a.call('cache', card('opt', { name: 'Opt', set: 'm21', set_name: 'Core Set 2021', collector_number: '71', rarity: 'common' }));
  const csv = a.call('exportText', 'archidekt', [
    { cardId: 'alela', qty: 2, foil: true, board: 'commander' },
    { cardId: 'opt', qty: 3, board: 'side' },
    { cardId: 'opt', qty: 1, board: 'maybe' },
    { cardId: 'opt', qty: 4, board: 'main' },
  ]);
  const [head, cmd, side, maybe, main] = csv.split('\r\n');
  assert.equal(head, 'Quantity,Name,Finish,Condition,Language,Edition Name,Edition Code,Scryfall ID,Collector Number,Category');
  assert.equal(cmd, '2,"Alela, Artful Provocateur",Foil,NM,EN,Commander 2021,c21,alela,263,Commander');
  assert.equal(side, '3,Opt,Normal,NM,EN,Core Set 2021,m21,opt,71,Sideboard');
  assert.equal(maybe, '1,Opt,Normal,NM,EN,Core Set 2021,m21,opt,71,Maybeboard');
  assert.equal(main, '4,Opt,Normal,NM,EN,Core Set 2021,m21,opt,71,'); // main deck has no Category
});

test('exportText writes ManaBox CSV: set code and name, collector number, rarity, quantity', () => {
  const a = app();
  a.call('cache', card('alela', { name: 'Alela, Artful Provocateur' }));
  const csv = a.call('exportText', 'manabox', [
    { cardId: 'alela', qty: 2, foil: true },
    { cardId: 'alela', qty: 1 },
  ]);
  const [head, foil, norm, ...rest] = csv.split('\r\n');
  assert.equal(head, 'Name,Set code,Set name,Collector number,Foil,Rarity,Quantity,ManaBox ID,Scryfall ID,Purchase price,Misprint,Altered,Condition,Language,Purchase price currency');
  assert.equal(foil, '"Alela, Artful Provocateur",c21,Commander 2021,263,foil,uncommon,2,,alela,,false,false,near_mint,en,');
  assert.equal(norm, '"Alela, Artful Provocateur",c21,Commander 2021,263,normal,uncommon,1,,alela,,false,false,near_mint,en,');
  assert.deepEqual(rest, []);
});

test('exportText text list: printings and foil, grouped by board for a deck, plain for the collection', () => {
  const a = app();
  a.call('cache', card());
  a.call('cache', card('opt', { name: 'Opt', set: 'm21', set_name: 'Core Set 2021', collector_number: '71' }));
  const deck = [
    { cardId: 'sol-ring', qty: 1, board: 'commander' },
    { cardId: 'opt', qty: 2, board: 'main' },
    { cardId: 'opt', qty: 3, board: 'side', foil: true },
    { cardId: 'sol-ring', qty: 4, board: 'maybe' },
  ];
  assert.equal(a.call('exportText', 'text', deck, { boards: true }),
    'Commander\n1 Sol Ring (C21) 263\n\nDeck\n2 Opt (M21) 71\n\nSideboard\n3 Opt (M21) 71 *F*\n\nMaybeboard\n4 Sol Ring (C21) 263');
  assert.equal(a.call('exportText', 'text', [{ cardId: 'sol-ring', qty: 2, foil: true }]), '2 Sol Ring (C21) 263 *F*');
  assert.equal(a.call('exportText', 'text', []), '');
});

test('every export format imports back through parseList to the same cards', () => {
  const a = app();
  a.call('cache', card('alela', { name: 'Alela, Artful Provocateur' }));
  a.call('cache', card('opt', { name: 'Opt', set: 'm21', set_name: 'Core Set 2021', collector_number: '71' }));
  const deck = [
    { cardId: 'alela', qty: 2, foil: true, board: 'commander' },
    { cardId: 'opt', qty: 3, board: 'side' },
    { cardId: 'opt', qty: 1, board: 'maybe' },
    { cardId: 'opt', qty: 4, board: 'main' },
  ];
  const coll = [
    { cardId: 'alela', qty: 2, foil: true, trade: 1 },
    { cardId: 'opt', qty: 3 },
  ];
  const back = (format, entries, opts) => {
    const items = a.call('parseList', a.call('exportText', format, entries, opts));
    return json({
      format: items.format,
      items: items.map((x) => ({ qty: x.qty, name: x.name, set: x.set, cn: x.cn, foil: x.foil, board: x.board })),
      trades: items.map((x) => x.trade || 0), // only Moxfield exports a trade count
    });
  };
  const round = [
    { qty: 2, name: 'Alela, Artful Provocateur', set: 'c21', cn: '263', foil: true, board: 'main' },
    { qty: 3, name: 'Opt', set: 'm21', cn: '71', foil: false, board: 'main' },
  ];
  assert.deepEqual(back('moxfield', coll), { format: 'Moxfield', items: round, trades: [1, 0] });
  assert.deepEqual(back('archidekt', deck), { format: 'Archidekt', items: [
    { qty: 2, name: 'Alela, Artful Provocateur', set: 'c21', cn: '263', foil: true, board: 'commander' },
    { qty: 3, name: 'Opt', set: 'm21', cn: '71', foil: false, board: 'side' },
    { qty: 1, name: 'Opt', set: 'm21', cn: '71', foil: false, board: 'maybe' },
    { qty: 4, name: 'Opt', set: 'm21', cn: '71', foil: false, board: 'main' },
  ], trades: [0, 0, 0, 0] });
  assert.deepEqual(back('manabox', coll), { format: 'ManaBox', items: round, trades: [0, 0] });
  assert.deepEqual(back('text', deck, { boards: true }), { format: 'text', items: [ // regrouped Commander / Deck / Sideboard / Maybeboard
    { qty: 2, name: 'Alela, Artful Provocateur', set: 'c21', cn: '263', foil: true, board: 'commander' },
    { qty: 4, name: 'Opt', set: 'm21', cn: '71', foil: false, board: 'main' },
    { qty: 3, name: 'Opt', set: 'm21', cn: '71', foil: false, board: 'side' },
    { qty: 1, name: 'Opt', set: 'm21', cn: '71', foil: false, board: 'maybe' },
  ], trades: [0, 0, 0, 0] });
  assert.deepEqual(back('text', coll), { format: 'text', items: round, trades: [0, 0] }); // no board headings for a collection
});

test('parseList reads a Maybeboard heading (Moxfield and Archidekt text deck imports)', () => {
  const a = app();
  assert.deepEqual(json(a.call('parseList', 'Maybeboard\r\n1 Opt')), [
    { qty: 1, name: 'Opt', set: '', cn: '', foil: false, board: 'maybe' },
  ]);
  for (const h of ['Maybe:', 'Maybe', 'Considering', 'Maybeboard:']) {
    assert.equal(json(a.call('parseList', h + '\r\n1 Opt'))[0].board, 'maybe', h);
  }
  assert.equal(json(a.call('parseList', 'Deck\r\n1 Opt'))[0].board, 'main', 'a Deck heading switches back');
});

test('the deck Export chooser offers every format, names files after the app, and never saves', async () => {
  const a = app();
  a.call('cache', card());
  const d = a.call('createDeck', 'Burn');
  a.call('addTo', d.id, 'sol-ring', true, 2, 'commander');
  a.call('addTo', d.id, 'sol-ring', false, 3);
  a.eval(`openDeckId = ${JSON.stringify(d.id)}`);
  a.call('renderDeckDetail');
  a.flush();
  const stored = a.stored.get(storageKey);
  a.element('#deckCsv').onclick();
  const modal = a.element('#modalBody').innerHTML;
  assert.match(modal, /<h2>Export Burn<\/h2>/);
  assert.deepEqual([...modal.matchAll(/data-exp="([^"]+)"/g)].map((m) => m[1]), ['csv', 'moxfield', 'archidekt', 'manabox', 'text']);
  // Copy text list copies the deck's grouped text
  a.eval('navigator.clipboard = { writeText: async (t) => { __copied = t; } }');
  await a.element('#expText').onclick();
  assert.ok(a.element('#modal').classList.contains('hidden'), 'the chooser closes after a choice');
  assert.equal(a.eval('__copied'), a.call('exportText', 'text', d.cards.map((e) => ({ ...e })), { boards: true }));
  // a CSV choice hands saveFile a "<name> - <App>.csv" file of that format's text
  a.eval('saveFile = async (fname, text) => { __saved = { fname, text }; }');
  a.element('#deckCsv').onclick();
  await a.element('#expMoxfield').onclick();
  assert.deepEqual(json(a.eval('__saved')), { fname: 'Burn - Moxfield.csv', text: a.call('exportText', 'moxfield', d.cards.map((e) => ({ ...e }))) });
  // the spreadsheet CSV keeps its own name and header
  a.element('#deckCsv').onclick();
  await a.element('#expCsv').onclick();
  assert.equal(a.eval('__saved.fname'), 'Burn.csv');
  assert.equal(a.eval('__saved.text'), a.call('toCsv', d.cards.map((e) => ({ ...e }))));
  a.flush();
  assert.equal(a.stored.get(storageKey), stored, 'exporting only reads: no save()');
});

test('the collection Export chooser: Collection files, trade counts along, empty says so', async () => {
  const a = app();
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 2);
  a.call('setTrade', 'sol-ring', false, 1);
  a.flush();
  const stored = a.stored.get(storageKey);
  a.element('#collCsvBtn').onclick();
  assert.match(a.element('#modalBody').innerHTML, /<h2>Export Collection<\/h2>/);
  a.eval('saveFile = async (fname, text, type) => { __saved = { fname, text, type }; }');
  await a.element('#expManabox').onclick();
  assert.equal(a.eval('__saved.fname'), 'Collection - ManaBox.csv');
  assert.deepEqual(json(a.call('parseList', a.eval('__saved.text'))).map((x) => x.trade), [undefined], 'no trade column to read back');
  a.flush();
  assert.equal(a.stored.get(storageKey), stored);
});

test('review (Sonnet): an empty deck exports nothing — no header-only files — and says so', async () => {
  const a = app();
  const d = a.call('createDeck', 'Empty');
  a.eval(`openDeckId = ${JSON.stringify(d.id)}`);
  a.call('renderDeckDetail');
  a.element('#deckCsv').onclick();
  assert.equal([...a.element('#modalBody').innerHTML.matchAll(/data-exp=/g)].length, 5, 'the buttons are still there');
  a.eval('saveFile = async (fname, text) => { __saved = { fname, text }; }');
  a.eval('navigator.clipboard = { writeText: async (t) => { __copied = t; } }');
  for (const id of ['#expMoxfield', '#expCsv', '#expText']) {
    a.element('#deckCsv').onclick();
    await a.element(id).onclick();
    assert.match(a.element('#toast').innerHTML, /Nothing to export/);
  }
  assert.equal(a.eval('typeof __saved'), 'undefined', 'no file saved');
  assert.equal(a.eval('typeof __copied'), 'undefined', 'nothing copied');
});

test('review (Sonnet): odd collector numbers and board-less entries survive the text list round trip', () => {
  const a = app();
  a.call('cache', card('a', { name: 'Alpha Card', set: 'sld', collector_number: '1†' }));
  a.call('cache', card('b', { name: 'Beta Card', set: 'c21', collector_number: '1.5' }));
  a.call('cache', card('c', { name: 'Gamma Card', set: 'plst', collector_number: 'ELD-123' }));
  const text = a.call('exportText', 'text', [
    { cardId: 'a', qty: 1, foil: false, board: 'main' },
    { cardId: 'b', qty: 2, foil: true },
    { cardId: 'c', qty: 1, foil: false, board: 'side' },
  ], { boards: true });
  assert.deepEqual(json(a.call('parseList', text)).map(({ qty, name, set, cn, foil, board }) => [qty, name, set, cn, foil, board]), [
    [1, 'Alpha Card', 'sld', '1†', false, 'main'],
    [2, 'Beta Card', 'c21', '1.5', true, 'main'],
    [1, 'Gamma Card', 'plst', 'ELD-123', false, 'side'],
  ]);
});

test('plain list parser respects board headings, SB prefixes, and printing annotations', () => {
  const a = app();
  const input = '// deck notes\r\nCommander:\r\nAlela, Artful Provocateur\r\nDeck\r\n2x Sol Ring (C21) 263 *F*\r\nSB: 3 Opt\r\nSideboard\r\nNegate (foil)';
  assert.deepEqual(json(a.call('parseList', input)), [
    { qty: 1, name: 'Alela, Artful Provocateur', set: '', cn: '', foil: false, board: 'commander' },
    { qty: 2, name: 'Sol Ring', set: 'c21', cn: '263', foil: true, board: 'main' },
    { qty: 3, name: 'Opt', set: '', cn: '', foil: false, board: 'side' },
    { qty: 1, name: 'Negate', set: '', cn: '', foil: true, board: 'side' },
  ]);
});

test('import matches results around missing entries and reports unresolved names', async () => {
  const reports = [];
  const a = app({ route: (url, body) => {
    if (url.pathname === '/cards/collection') {
      assert.deepEqual(body.identifiers, [
        { set: 'c21', collector_number: '263' }, { name: 'Nonsense' }, { name: 'Opt' }, { name: 'Negat' },
      ]);
      return ok({ data: [card(), card('opt', { name: 'Opt' })], not_found: [{ name: 'Nonsense' }, { name: 'Negat' }] });
    }
    if (url.searchParams.get('fuzzy') === 'Negat') return ok(card('negate', { name: 'Negate' }));
    return failure(404);
  } });
  const d = a.call('createDeck', 'Import');
  await a.call('importList', '2 Sol Ring (C21) 263\n9 Nonsense\nSideboard\n3 Opt\n1 Negat (foil)', d.id, (m) => reports.push(m));
  assert.deepEqual(untimed(d.cards), [
    { cardId: 'sol-ring', qty: 2, foil: false, board: 'main' },
    { cardId: 'opt', qty: 3, foil: false, board: 'side' },
    { cardId: 'negate', qty: 1, foil: true, board: 'side' },
  ]);
  assert.equal(reports.at(-1), 'Imported 6 cards. Not found: Nonsense');
});

test('parseList reads ManaBox CSV (BOM, quoted name, foil, board, trade) and names the format', () => {
  const a = app();
  const csv = '\uFEFFName,Set code,Set name,Collector number,Foil,Rarity,Quantity,ManaBox ID,Scryfall ID\r\n'
    + '"Sol, Ring",c21,Commander 2021,263,normal,uncommon,2,mb-1,11111111-1111-1111-1111-111111111111\r\n'
    + 'Sol Ring,c21,Commander 2021,263,etched,uncommon,1,mb-2,22222222-2222-2222-2222-222222222222\r\n'
    + 'Opt,m21,M21,71,normal,common,3,mb-3,\r\n';
  const items = a.call('parseList', csv);
  assert.equal(items.format, 'ManaBox');
  assert.deepEqual(json(items), [
    { qty: 2, name: 'Sol, Ring', set: 'c21', cn: '263', foil: false, board: 'main', id: '11111111-1111-1111-1111-111111111111' },
    { qty: 1, name: 'Sol Ring', set: 'c21', cn: '263', foil: true, board: 'main', id: '22222222-2222-2222-2222-222222222222' },
    { qty: 3, name: 'Opt', set: 'm21', cn: '71', foil: false, board: 'main' },
  ]);
});

test('parseList reads Moxfield CSV: code Edition, etched foil, tradelist count', () => {
  const a = app();
  const csv = '"Count","Tradelist Count","Name","Edition","Condition","Language","Foil","Tags","Last Modified","Collector Number","Alter","Proxy","Purchase Price"\r\n'
    + '4,2,"Sol Ring",c21,Near Mint,English,,,"tag",263,,,\r\n'
    + '1,0,"Alela, Artful Provocateur",c21,Near Mint,English,etched,,2024,1,,,\r\n';
  const items = a.call('parseList', csv);
  assert.equal(items.format, 'Moxfield');
  assert.deepEqual(json(items), [
    { qty: 4, name: 'Sol Ring', set: 'c21', cn: '263', foil: false, board: 'main', trade: 2 },
    { qty: 1, name: 'Alela, Artful Provocateur', set: 'c21', cn: '1', foil: true, board: 'main' },
  ]);
});

test('parseList reads Archidekt CSV: category board (first of several wins), finish, scryfall id', () => {
  const a = app();
  const csv = 'Quantity,Name,Finish,Condition,Date Added,Language,Purchase Price,Tags,Edition Name,Edition Code,Multiverse Id,Scryfall ID,MTGO ID,Collector Number,Mtg Arena ID,Category\r\n'
    + '1,"Sol, Ring",Normal,Near Mint,2024-01-01,English,,,Commander 2021,c21,,33333333-3333-3333-3333-333333333333,,263,,Commander\r\n'
    + '2,Sol Ring,Foil,Near Mint,2024-01-01,English,,,Commander 2021,c21,,,,263,,Commander,Ramp\r\n'
    + '3,Opt,Normal,Near Mint,2024-01-01,English,,,Core Set 2021,m21,,,,71,,Maybeboard\r\n';
  const items = a.call('parseList', csv);
  assert.equal(items.format, 'Archidekt');
  assert.deepEqual(json(items), [
    { qty: 1, name: 'Sol, Ring', set: 'c21', cn: '263', foil: false, board: 'commander', id: '33333333-3333-3333-3333-333333333333' },
    { qty: 2, name: 'Sol Ring', set: 'c21', cn: '263', foil: true, board: 'commander' },
    { qty: 3, name: 'Opt', set: 'm21', cn: '71', foil: false, board: 'maybe' },
  ]);
});

test('parseList reads Deckbox CSV: full set name Edition gives no set; card number is not the name', () => {
  const a = app();
  const csv = 'Count,Tradelist Count,Name,Edition,Card Number,Condition,Language,Foil,Signed,Artist Proof,Altered Art,Misprint,Promo,Textless,My Price\r\n'
    + '2,1,Sol Ring,Commander 2021,263,Near Mint,English,,Gilberto Lopes,,,,,,\r\n'
    + '1,0,"Alela, Artful Provocateur",Commander 2021,1,Near Mint,English,foil,,,,,,, \r\n';
  const items = a.call('parseList', csv);
  assert.equal(items.format, 'Deckbox');
  assert.deepEqual(json(items), [
    { qty: 2, name: 'Sol Ring', set: '', cn: '263', foil: false, board: 'main', setName: 'Commander 2021', trade: 1 },
    { qty: 1, name: 'Alela, Artful Provocateur', set: '', cn: '1', foil: true, board: 'main', setName: 'Commander 2021' },
  ]);
  // a plain CSV export (ours) is still recognized as such, and its rows unchanged
  const plain = a.call('parseList', 'Count,Name\r\n2,Sol Ring');
  assert.equal(plain.format, 'CSV');
  assert.deepEqual(json(plain), [{ qty: 2, name: 'Sol Ring', set: '', cn: '', foil: false, board: 'main' }]);
  // a pasted text list keeps its shape and gets no format label
  const text = a.call('parseList', '1 Sol Ring (C21) 263 *E* [Ramp] ^Tag,#color^');
  assert.equal(text.format, 'text');
  assert.deepEqual(json(text), [{ qty: 1, name: 'Sol Ring', set: 'c21', cn: '263', foil: true, board: 'main' }]);
});

test('review: quotes inside a quoted cell, a code-like Deckbox set name, and "Etched Foil" finishes', () => {
  const a = app();
  assert.deepEqual(json(a.call('splitCsv', '1,"""Ach! Hans, Run!""",unf')), ['1', '"Ach! Hans, Run!"', 'unf']);
  const deckbox = 'Count,Tradelist Count,Name,Edition,Card Number,Foil\r\n1,0,Ornithopter,Mirage,1,\r\n';
  assert.equal(json(a.call('parseList', deckbox))[0].set, '', 'a set name that looks like a code is still a name');
  const fin = (f) => json(a.call('parseList', `Quantity,Name,Finish\r\n1,Opt,${f}`))[0].foil;
  assert.deepEqual(['Etched Foil', 'FOIL', 'Normal', 'nonfoil', 'Non-Foil', ''].map(fin), [true, true, false, false, false, false]);
});

test('review (Sonnet): Deckbox set names become codes, so rows import the exact printing', async () => {
  const reports = [];
  const a = app({ route: (url, body) => {
    if (url.pathname === '/sets') return ok({ data: [{ code: 'c21', name: 'Commander 2021' }, { code: 'mir', name: 'Mirage' }] });
    if (url.pathname === '/cards/collection') {
      assert.deepEqual(body.identifiers, [{ set: 'c21', collector_number: '263' }, { set: 'mir', collector_number: '1' }, { name: 'Opt' }]);
      return ok({ data: [card(), card('orni', { name: 'Ornithopter' }), card('opt', { name: 'Opt' })] });
    }
    return failure(404);
  } });
  const csv = 'Count,Tradelist Count,Name,Edition,Card Number,Foil\r\n2,0,Sol Ring,Commander 2021,263,\r\n1,0,Ornithopter,Mirage,1,\r\n1,0,Opt,Some Unknown Set,5,\r\n';
  await a.call('importList', csv, 'collection', (m) => reports.push(m));
  assert.equal(a.requests.filter((r) => r.url.pathname === '/sets').length, 1, 'the set list is fetched once');
  assert.equal(reports.at(-1), 'Deckbox CSV: imported 4 cards. 1 matched by name only — check their printings.', 'an unknown set name is flagged');
});

test('review (Sonnet): a row marks at most its own copies for trade; any category can name the board; a blank line before the header', async () => {
  const route = (url, body) => (url.pathname === '/cards/collection' ? ok({ data: body.identifiers.map(() => card()) }) : failure(404));
  const a = app({ route });
  a.call('addTo', 'collection', 'sol-ring', false, 5);
  await a.call('importList', 'Count,Tradelist Count,Name,Edition\r\n1,3,Sol Ring,c21\r\n', 'collection', () => {});
  assert.deepEqual([a.state().collection[0].qty, a.state().collection[0].trade], [6, 1]);
  assert.equal(json(a.call('parseList', 'Quantity,Name,Category\r\n1,Sol Ring,"Ramp,Commander"'))[0].board, 'commander');
  const items = a.call('parseList', '\r\n\r\nQuantity,Name,Edition Code\r\n2,Opt,m21');
  assert.equal(items.format, 'Archidekt');
  assert.deepEqual(json(items), [{ qty: 2, name: 'Opt', set: 'm21', cn: '', foil: false, board: 'main' }]);
});

test('review: a set and number that point at another card fall back to the row\'s name', async () => {
  const reports = [];
  const a = app({ route: (url) => {
    if (url.pathname === '/cards/collection') return ok({ data: [card('well', { name: 'Wellspring' }), card('fire', { name: 'Fire // Ice' })] });
    if (url.searchParams.get('fuzzy') === 'Ornithopter') return ok(card('orni', { name: 'Ornithopter' }));
    return failure(404);
  } });
  const csv = 'Quantity,Name,Set code,Collector number\r\n1,Ornithopter,mir,288\r\n1,Fire,mh2,290\r\n';
  await a.call('importList', csv, 'collection', (m) => reports.push(m));
  assert.deepEqual(json(a.state().collection.map((e) => e.cardId)).sort(), ['fire', 'orni'], 'not Wellspring; a split card matches its front name');
  assert.match(reports.at(-1), /1 matched by name only/);
});

test('review (Sonnet 2): split names look up by front face; folded accents and back faces still match; ids are trusted', async () => {
  const a = app({ route: (url, body) => {
    if (url.pathname === '/cards/collection') {
      assert.deepEqual(body.identifiers, [
        { name: 'Fire', set: 'dmr' }, { name: 'Fire' },
        { set: 'ice', collector_number: '1' }, { set: 'dmr', collector_number: '2' },
        { id: '44444444-4444-4444-4444-444444444444' },
      ]);
      return ok({ data: [
        card('fire1', { name: 'Fire // Ice' }), card('fire2', { name: 'Fire // Ice' }),
        card('limdul', { name: 'Lim-Dûl the Necromancer' }), card('fire3', { name: 'Fire // Ice' }),
        card('alt', { name: 'Sol Ring' }),
      ] });
    }
    return failure(404);
  } });
  const csv = 'Quantity,Name,Set code,Collector number,Scryfall ID\r\n'
    + '1,Fire // Ice,dmr,,\r\n1,Fire // Ice,,,\r\n'
    + '1,Lim-Dul the Necromancer,ice,1,\r\n1,Ice,dmr,2,\r\n'
    + '1,A-Sol Ring (tagged),,,44444444-4444-4444-4444-444444444444\r\n';
  const reports = [];
  await a.call('importList', csv, 'collection', (m) => reports.push(m));
  assert.deepEqual(json(a.state().collection.map((e) => e.cardId)), ['fire1', 'fire2', 'limdul', 'fire3', 'alt']);
  assert.equal(reports.at(-1), 'CSV: imported 5 cards.', 'none of these counts as matched by name only');
});

test('importList sends the exact printing for rows that carry one and falls back by name', async () => {
  const reports = [];
  const a = app({ route: (url, body) => {
    if (url.pathname === '/cards/collection') {
      assert.deepEqual(body.identifiers, [
        { id: '11111111-1111-1111-1111-111111111111' },
        { set: 'c21', collector_number: '263' },
        { name: 'Sol Ring' },
      ]);
      // found cards come back in order, not_found ones omitted — the { set, collector_number } row is missing
      return ok({ data: [card('mox', { name: 'Sol Ring' }), card('other', { name: 'Sol Ring' })], not_found: [{ set: 'c21', collector_number: '263' }] });
    }
    if (url.searchParams.get('fuzzy') === 'Sol Ring') return ok(card('sol-ring'));
    return failure(404);
  } });
  const d = a.call('createDeck', 'Import');
  const csv = 'Quantity,Name,Edition Code,Scryfall ID,Collector Number,Category\r\n'
    + '1,Sol Ring,c21,11111111-1111-1111-1111-111111111111,,Commander\r\n'
    + '2,Sol Ring,c21,,263,Commander\r\n'
    + '1,Sol Ring,,,,\r\n';
  a.call('showModal', '<h2>Import list</h2>'); // as importDialog leaves it
  await a.call('importList', csv, d.id, (m) => reports.push(m));
  assert.deepEqual(a.requests[0].body.identifiers[0], { id: '11111111-1111-1111-1111-111111111111' });
  assert.deepEqual(a.requests[0].body.identifiers[1], { set: 'c21', collector_number: '263' });
  // the retried row is added after the chunk's direct matches (its fuzzy lookup runs after the batch)
  assert.deepEqual(untimed(d.cards), [
    { cardId: 'mox', qty: 1, foil: false, board: 'commander' },
    { cardId: 'other', qty: 1, foil: false, board: 'main' },
    { cardId: 'sol-ring', qty: 2, foil: false, board: 'commander' },
  ]);
  assert.equal(reports.at(-1), 'Archidekt CSV: imported 4 cards. 1 matched by name only — check their printings.');
  // review: the dialog stays open so that note can be read (it used to close with a plain toast)
  assert.ok(!a.element('#modal').classList.contains('hidden'));
});

test('importList lands trade counts in the collection (clamped to qty) and ignores them for decks', async () => {
  const route = (url, body) => {
    if (url.pathname === '/cards/collection') return ok({ data: body.identifiers.map(() => card()) });
    return failure(404);
  };
  const mox = 'Count,Tradelist Count,Name,Edition,Foil,Collector Number\r\n4,3,Sol Ring,c21,,263\r\n';
  const coll = app({ route });
  await coll.call('importList', mox, 'collection', () => {});
  const entry = coll.state().collection[0];
  assert.equal(json({ ...entry, added: 0 }).added, 0); // added exists (a timestamp), trade rides along
  assert.deepEqual(json({ cardId: entry.cardId, foil: entry.foil, qty: entry.qty, trade: entry.trade }),
    { cardId: 'sol-ring', foil: false, qty: 4, trade: 3 });
  assert.equal(entry.trade, 3);
  // a trade count above the owned qty is clamped by setTrade
  const deckApp = app({ route });
  const d = deckApp.call('createDeck', 'Deck');
  await deckApp.call('importList', mox, d.id, () => {});
  assert.deepEqual(json(deckApp.state().collection), [], 'decks ignore trade counts');
  assert.deepEqual(untimed(d.cards), [{ cardId: 'sol-ring', foil: false, qty: 4, board: 'main' }]);
  const clamped = app({ route });
  await clamped.call('importList', 'Count,Tradelist Count,Name,Edition\r\n1,9,Sol Ring,c21\r\n', 'collection', () => {});
  assert.equal(clamped.state().collection[0].qty, 1);
  assert.equal(clamped.state().collection[0].trade, 1, 'never more for trade than owned');
  // two rows of one printing and finish merge into one entry, trades adding up
  const merge = app({ route });
  await merge.call('importList', 'Count,Tradelist Count,Name,Edition\r\n2,1,Sol Ring,c21\r\n3,2,Sol Ring,c21\r\n', 'collection', () => {});
  assert.equal(merge.state().collection.length, 1);
  assert.equal(merge.state().collection[0].qty, 5);
  assert.equal(merge.state().collection[0].trade, 3);
});

test('second batch failure leaves existing quantities intact and allows a safe retry', async () => {
  let fail = true;
  const reports = [];
  const a = app({ route: (_url, { identifiers }) => {
    if (identifiers.length === 1 && fail) return failure(503, 'offline');
    return ok({ data: identifiers.map(() => card()) });
  } });
  a.call('addTo', 'collection', 'sol-ring', false, 2);
  const input = Array(76).fill('Sol Ring').join('\n');
  const doImport = () => a.call('importList', input, 'collection', (m) => reports.push(m));
  await doImport();
  assert.equal(a.state().collection[0].qty, 2);
  assert.match(reports.at(-1), /nothing was imported/);
  fail = false;
  await doImport();
  assert.equal(a.state().collection[0].qty, 78);
  assert.deepEqual(a.requests.map(({ body }) => body.identifiers.length), [75, 1, 75, 1]);
});

test('OCR cleans names and reads both modern and fraction collector numbers', () => {
  const a = app();
  assert.equal(a.call('cleanName', "5\n| A   Gisa's Bidding 9 X\n##"), "Gisa's Bidding");
  assert.equal(a.call('cleanName', '12 | ###'), '');
  for (const [line, num, set] of [['U 0263 C21 • EN', '263', 'C21'], ['003/280\nMKM · EN', '3', 'MKM']]) {
    const result = a.call('parseSetLine', line);
    assert.equal(result.num, num);
    assert.ok(result.sets.includes(set));
  }
  assert.equal(a.call('parseSetLine', 'unreadable').num, undefined);
  // review: an old card's artist/copyright line has no language marker, so it yields no set codes to look up
  for (const line of ['Illus. Christopher Rush\n© 1993-1995 Wizards of the Coast', 'ILLUS. MARK POOLE 123/350 ©1999 WIZARDS']) {
    assert.deepEqual(json(a.call('parseSetLine', line).sets), [], line);
  }
  // review (Sonnet): modern lines still work when OCR drops the "•"/"EN", and for non-English printings
  for (const [line, set] of [['U 0263 C21 EN', 'C21'], ['R 0123\nCMR JA', 'CMR'], ['M 0045 NEO', 'NEO']]) {
    assert.ok(a.call('parseSetLine', line).sets.includes(set), line);
  }
});

test('review: exact mode makes no printing lookups for an old card without a set code', async () => {
  const a = app({
    ocr: ['Lightning Bolt', 'Illus. Christopher Rush\n© 1993-1995 Wizards of the Coast'],
    route: (url) => (url.pathname === '/cards/named' ? ok(card('bolt', { name: 'Lightning Bolt', oracle_id: 'bolt-oracle' })) : failure(404)),
  });
  const result = await a.call('identifyFrom', {}, { x: 0, y: 0, w: 200, h: 280 }, { exact: true });
  assert.equal(result.card.id, 'bolt');
  assert.deepEqual(a.requests.map(({ url }) => url.pathname), ['/cards/named'], 'no /cards/<set>/<num> guesses');
});

test('exact OCR skips a wrong oracle identity and accepts a matching printing', async () => {
  const a = app({
    ocr: ['12', 'Sol Ring', 'U 0263 C21 • EN\nC20 • EN'],
    route: (url) => {
      if (url.pathname === '/cards/named') return ok(card());
      if (url.pathname === '/cards/c21/263') return ok(card('unrelated', { oracle_id: 'elsewhere' }));
      if (url.pathname === '/cards/c20/263') return ok(card('matching-print'));
      return failure(404);
    },
  });
  const result = await a.call('identifyFrom', {}, { x: 0, y: 0, w: 200, h: 280 });
  assert.equal(result.card.id, 'matching-print');
  assert.equal(result.text, 'Sol Ring');
  assert.deepEqual(a.requests.map(({ url }) => url.pathname), ['/cards/named', '/cards/c21/263', '/cards/c20/263']);
});

test('old-frame crops run only after the four modern-frame crops fail, and can find the card', async () => {
  const a = app({
    // four modern-frame reads come back as noise, then the first old-frame crop reads the name
    ocr: ['ee', 'Te Se', '', 'xx', 'Lightning Bolt'],
    route: (url) => (url.pathname === '/cards/named' ? ok(card('bolt', { name: 'Lightning Bolt', oracle_id: 'bolt-oracle' })) : failure(404)),
  });
  const result = await a.call('identifyFrom', {}, { x: 0, y: 0, w: 200, h: 280 }, { exact: false });
  assert.equal(result.card.name, 'Lightning Bolt');
  assert.equal(result.text, 'Lightning Bolt');
  const variants = json(a.eval('NAME_VARIANTS'));
  assert.equal(variants.length, 6);
  assert.deepEqual(variants.slice(0, 4).map((v) => v.channel), [undefined, undefined, undefined, undefined], 'modern crops unchanged');
  assert.deepEqual(variants.slice(4).map((v) => [v.channel, v.invert, v.smooth, v.bin]), [['min', true, 3, false], ['min', true, 3, 'plain']]);
});

test('grayOf: the darkest channel keeps near-white text bright and makes a colored frame dark', () => {
  const a = app();
  const lum = (rgb) => a.call('grayOf', ...rgb), min = (rgb) => a.call('grayOf', ...rgb, 'min');
  const text = [240, 236, 228], greenFrame = [110, 140, 90];
  assert.ok(min(text) - min(greenFrame) > lum(text) - lum(greenFrame), 'more contrast between text and a colored frame');
  assert.equal(min(greenFrame), 90);
  assert.equal(lum([255, 255, 255]), 255);
});

test('review: the old-frame gray crop turns light text on a colored frame into dark text on light', () => {
  // a 10x10 crop: green frame everywhere, one row of near-white "text" at y = 5
  let last;
  const a = app({ pixels: (w, h) => {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let p = 0; p < w * h; p++) d.set(Math.floor(p / w) === 5 ? [240, 236, 228, 255] : [110, 140, 90, 255], p * 4);
    return (last = d);
  } });
  const gray = (opts, invert) => { a.call('grayCrop', {}, { x: 0, y: 0, w: 100, h: 100 }, { x: 0, y: 0, w: 1, h: 1 }, 10, invert, opts); return [last[5 * 40], last[0]]; };
  assert.deepEqual(gray({ channel: 'min', smooth: 0 }, true), [0, 255], 'text dark, frame light');
  // a mild blur leaves that order intact
  const [text, frame] = gray({ channel: 'min', smooth: 1 }, true);
  assert.ok(text < frame, `text ${text} stays darker than frame ${frame}`);
});

test('review: thresholdCanvas wipes blobs touching the edges, except in plain mode', () => {
  const a = app();
  // 10x6 gray image: a dark bar at x 0..2 touching top and bottom, a dark "letter" at x 5..6, y 2..3, light elsewhere
  const run = (mode) => json(a.eval(`(() => {
    const W = 10, H = 6, d = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = x <= 2 || (x >= 5 && x <= 6 && y >= 2 && y <= 3) ? 20 : 220; d.set([v, v, v, 255], (y * W + x) * 4); }
    d.set([24, 24, 24, 255], 0); // one slightly lighter dark pixel (in the bar), as a real image has: the Otsu cut lands above 20

    thresholdCanvas({ width: W, height: H, getContext: () => ({ getImageData: () => ({ data: d }), putImageData() {} }) }, ${JSON.stringify(mode)});
    return { bar: d[(3 * W + 1) * 4], letter: d[(2 * W + 5) * 4], bg: d[(0 * W + 8) * 4] };
  })()`));
  assert.deepEqual(run(true), { bar: 255, letter: 0, bg: 255 }, 'the edge bar is wiped, the letter kept');
  assert.deepEqual(run('plain'), { bar: 0, letter: 0, bg: 255 }, 'plain keeps everything dark');
});

test('review: short junk from an old-frame crop is not looked up on Scryfall', async () => {
  // four modern crops read nothing; the old-frame crops read 5- and 4-letter texture noise
  const a = app({ ocr: ['', '', '', '', 'Brrak', 'Weta'], route: () => ok(card()) });
  const result = await a.call('identifyFrom', {}, { x: 0, y: 0, w: 200, h: 280 }, { exact: false });
  assert.equal(result.card, null);
  assert.equal(a.requests.length, 0, 'no lookups for short old-frame reads');
});

test('review: oldFrame:false skips the two old-frame crops; thresholded variants reuse their gray crop', async () => {
  let crops = 0;
  const a = app({ ocr: ['', '', '', '', 'Lightning Bolt'], pixels: (w, h) => (crops++, new Uint8ClampedArray(w * h * 4)) });
  const result = await a.call('identifyFrom', {}, { x: 0, y: 0, w: 200, h: 280 }, { exact: false, oldFrame: false });
  assert.equal(result.card, null, 'only the four modern crops ran');
  assert.equal(a.eval('NAME_VARIANTS').length, 6);
  // 4 modern variants: 3 distinct gray crops (variants 1 and 2 share a zone) + 3 thresholded copies read back = 6 reads,
  // instead of 7 when every variant redid its own crop
  assert.equal(crops, 6);
});

test('boxBlur averages a gray channel in place and leaves radius 0 alone', () => {
  const a = app();
  // a 3x1 RGBA strip: gray values 0, 90, 0 (in the R slot)
  const strip = [0, 0, 0, 255, 90, 0, 0, 255, 0, 0, 0, 255];
  const blurred = json(a.eval(`(() => { const d = new Uint8ClampedArray(${JSON.stringify(strip)}); boxBlur(d, 3, 1, 1); return [...d]; })()`));
  assert.deepEqual([blurred[0], blurred[4], blurred[8]], [45, 30, 45], 'each pixel is the mean of its in-bounds neighbours');
  const same = json(a.eval(`(() => { const d = new Uint8ClampedArray(${JSON.stringify(strip)}); boxBlur(d, 3, 1, 0); return [...d]; })()`));
  assert.deepEqual(same, strip);
});

// ---------------------------------------------------------------- older printings (release 13)
test('parseOldLine reads a collector number and the last copyright year', () => {
  const a = app();
  const parsed = (line) => { const { num, year } = a.call('parseOldLine', line); return { num: num ?? null, year: year ?? null }; };
  assert.deepEqual(parsed('™ & © 1993-2002 Wizards of the Coast, Inc. 347/350'), { num: '347', year: 2002 },
    'a range ends in 2002, when this printing was made');
  assert.deepEqual(parsed('13/145'), { num: '13', year: null }, 'a number with no year');
  assert.deepEqual(parsed('003/350'), { num: '3', year: null }, 'leading zeros are dropped');
  assert.deepEqual(parsed('Illus. Glen Angus'), { num: null, year: null }, 'an artist line is nothing');
  assert.deepEqual(parsed('1234'), { num: null, year: null }, 'years outside 1993-2030 are ignored');
  // a modern set-code line has no 4-digit year, so it must not yield a bogus one
  assert.deepEqual(parsed('U 0263 C21 • EN'), { num: null, year: null });
});

test('exact mode finds an older printing by collector number and year, cached for the session', async () => {
  const ons = card('ons', { name: 'Forest', oracle_id: 'forest-oracle', set: 'ons', set_name: 'Onslaught', collector_number: '347', released_at: '2002-10-01' });
  const ody = card('ody', { name: 'Forest', oracle_id: 'forest-oracle', set: 'ody', set_name: 'Odyssey', collector_number: '347', released_at: '2001-09-01' });
  let searches = 0;
  const a = app({
    // name, SET_ZONE, OLD_SET_ZONE — twice: the second, confirming frame of auto-scan
    ocr: ['Forest', 'Illus. Christopher Rush\n©1993-2002 Wizards of the Coast', '™ & © 1993-2002 Wizards of the Coast, Inc. 347/350',
      'Forest', 'Illus. Christopher Rush\n©1993-2002 Wizards of the Coast', '™ & © 1993-2002 Wizards of the Coast, Inc. 347/350'],
    route: (url) => {
      if (url.pathname === '/cards/named') return ok(card('forest-any', { name: 'Forest', oracle_id: 'forest-oracle' }));
      if (url.pathname === '/cards/search') {
        searches++;
        assert.equal(url.searchParams.get('unique'), 'prints');
        assert.equal(url.searchParams.get('q'), '!"Forest" cn:347 year>=2001 year<=2002');
        return ok({ data: [ody, ons] }); // Odyssey first in the results: the year picks Onslaught
      }
      return failure(404);
    },
  });
  const first = await a.call('identifyFrom', {}, { x: 0, y: 0, w: 200, h: 280 }, { exact: true });
  assert.equal(first.card.id, 'ons', 'the Onslaught printing matches the copyright year');
  assert.equal(first.card.name, 'Forest');
  assert.equal(searches, 1);
  // auto-scan's second, confirming frame: the cache answers, no new request, same printing
  const second = await a.call('identifyFrom', {}, { x: 0, y: 0, w: 200, h: 280 }, { exact: true });
  assert.equal(second.card.id, 'ons');
  assert.equal(searches, 1, 'the session cache makes no new request');
});

test('"also add to my collection": scans into a deck add to both, Undo removes both, off changes nothing', () => {
  const a = app();
  a.call('cache', card());
  const d = a.call('createDeck', 'Burn');
  const deckQty = () => d.cards.reduce((s, e) => s + e.qty, 0), collQty = () => a.state().collection.reduce((s, e) => s + e.qty, 0);
  a.state().settings.dest = d.id;
  // off (default): deck only
  a.call('addScanned', a.state().cards['sol-ring']);
  assert.deepEqual([deckQty(), collQty()], [1, 0]);
  // on: deck and collection, and the toast says so
  a.state().settings.alsoCollection = true;
  a.call('addScanned', a.state().cards['sol-ring']);
  assert.deepEqual([deckQty(), collQty()], [2, 1]);
  assert.match(a.element('#toast').innerHTML, /to Burn \+ Collection/);
  // Undo takes it out of both
  a.call('undoScan', a.state().recent[0]);
  assert.deepEqual([deckQty(), collQty()], [1, 0]);
  // scanning straight into the collection isn't doubled
  a.state().settings.dest = 'collection';
  a.call('addScanned', a.state().cards['sol-ring']);
  assert.equal(collQty(), 1);
  // a recent entry saved before this setting existed (no alsoColl) still undoes from its deck only
  a.state().settings.dest = d.id; a.state().settings.alsoCollection = false;
  a.call('addScanned', a.state().cards['sol-ring']);
  a.call('undoScan', a.state().recent[0]);
  assert.deepEqual([deckQty(), collQty()], [1, 1]);
});

test('"also add to my collection" applies to Add in the card popup and to "Add all to…"', async () => {
  const a = app({ route: (url) => (url.pathname === '/cards/sol-ring' ? ok(card()) : failure(404)) });
  a.call('cache', card());
  const d = a.call('createDeck', 'Burn');
  a.state().settings.alsoCollection = true;
  await a.call('openCard', 'sol-ring');
  a.element('#printSel').value = 'sol-ring'; a.element('#addQty').value = '3'; a.element('#addDest').value = d.id; a.element('#addBoard').value = 'main';
  a.element('#addBtn').onclick();
  assert.equal(d.cards[0].qty, 3);
  assert.equal(a.state().collection[0].qty, 3, 'the same 3 copies went to the collection');
  assert.match(a.element('#toast').innerHTML, /\+ Collection/);
  // "Add all to…" a deck: two unsaved scans go to the deck and the collection
  a.state().recent.push({ cardId: 'sol-ring', foil: false, t: 1, dest: 'none' }, { cardId: 'sol-ring', foil: true, t: 2, dest: 'none' });
  a.element('#recentAddAllBtn').onclick();
  a.element('#bulkDest').value = d.id;
  a.element('#bulkGo').onclick();
  assert.equal(d.cards.reduce((s, e) => s + e.qty, 0), 5);
  assert.equal(a.state().collection.reduce((s, e) => s + e.qty, 0), 5);
});

test('review (Claude): with only a year read, a printing is picked only when it is the one paper printing that year', async () => {
  // real photos: the tiny "347/350" was unreadable but "2002" was
  const ess = card('lgn-ess', { name: 'Essence Sliver', oracle_id: 'ess-oracle', released_at: '2003-02-03' });
  const forests = [card('ons-f', { name: 'Forest', oracle_id: 'forest-oracle', released_at: '2002-10-07' }),
    card('jud-f', { name: 'Forest', oracle_id: 'forest-oracle', released_at: '2002-05-27' })];
  const a = app({ route: (url) => {
    const q = url.searchParams.get('q') || '';
    if (q.includes('cn:')) return failure(404);
    return ok({ data: q.includes('Essence') ? [ess] : forests });
  } });
  assert.equal((await a.call('printingByNumber', { name: 'Essence Sliver', oracle_id: 'ess-oracle' }, undefined, 2003)).id, 'lgn-ess');
  assert.equal(await a.call('printingByNumber', { name: 'Forest', oracle_id: 'forest-oracle' }, undefined, 2002), null, 'two Forests in 2002: no guess');
  assert.ok(!a.requests.some((r) => (r.url.searchParams.get('q') || '').includes('cn:undefined')));
});

test('review (Sonnet): printing picks stay safe: no number-only guesses, no modern years, no misread numbers', async () => {
  const a = app({ route: (url) => {
    const q = url.searchParams.get('q') || '';
    if (url.pathname === '/cards/search' && q.includes('cn:123')) {
      return ok({ data: [card('old-123', { name: 'Opt', oracle_id: 'opt-oracle', released_at: '1999-01-01' }), card('cmr-123', { name: 'Opt', oracle_id: 'opt-oracle', released_at: '2020-11-20' })] });
    }
    return failure(404);
  } });
  const opt = { name: 'Opt', oracle_id: 'opt-oracle' };
  assert.equal(await a.call('printingByNumber', opt, '123', undefined), null, 'two printings share #123 and no year was read: no guess');
  assert.equal(json(a.call('parseOldLine', '2002/350 Wizards')).num, undefined, 'a 4-digit "number" is a misread year');
  // a modern card whose set code didn't read: its "© 2021" line must not trigger a year-only pick
  const b = app({
    ocr: ['Sol Ring', 'nothing useful', 'TM & © 2021 Wizards of the Coast 0263'],
    route: (url) => (url.pathname === '/cards/named' ? ok(card()) : url.pathname === '/cards/search' ? ok({ data: [card('other-2021')] }) : failure(404)),
  });
  const r = await b.call('identifyFrom', {}, { x: 0, y: 0, w: 200, h: 280 }, { exact: true });
  assert.equal(r.card.id, 'sol-ring', 'kept the name match');
  assert.ok(!b.requests.some((x) => x.url.pathname === '/cards/search'), 'no printing search for a 2015+ year');
});

test('review (Claude): a scan whose deck was deleted says so in the review list and the toast', () => {
  const a = app();
  a.call('cache', card());
  a.call('cache', card('foil-ok', { finishes: ['nonfoil', 'foil'] }));
  a.state().recent.push({ cardId: 'foil-ok', foil: false, t: 1, dest: 'gone-deck' });
  a.call('openScanReview');
  assert.match(a.element('#modalBody').innerHTML, /its deck was deleted/);
  assert.ok(!a.element('#modalBody').innerHTML.includes('Recent scans only'));
  a.call('scanChangeToast', 'recent-only', a.state().recent[0], 'Now foil');
  assert.match(a.element('#toast').innerHTML, /its deck was deleted/);
});

test('review (CodeRabbit): two printings with the same number and year are ambiguous, so no pick', async () => {
  const a = app({ route: () => ok({ data: [
    card('p1', { name: 'Forest', oracle_id: 'forest-oracle', released_at: '2002-05-27' }),
    card('p2', { name: 'Forest', oracle_id: 'forest-oracle', released_at: '2002-10-07' }),
  ] }) });
  assert.equal(await a.call('printingByNumber', { name: 'Forest', oracle_id: 'forest-oracle' }, '347', 2002), null);
});

test('review (CodeRabbit): openFromEl opens the card a link points at (shared by tap and Enter/Space)', async () => {
  const a = app({ route: (url) => (url.pathname === '/cards/sol-ring' ? ok(card()) : failure(404)) });
  a.call('cache', card());
  await a.call('openFromEl', { dataset: { open: 'sol-ring' } });
  assert.match(a.element('#modalBody').innerHTML, /<h2>Sol Ring<\/h2>/);
});

test('review (Sonnet): auto-scan confirms by card, so two frames picking different printings still add it', async () => {
  // frame 1 picks printing A, frame 2 printing B of the same card (a noisy bottom-line read): added on frame 2
  let n = 0;
  const a = app({ mediaDevices: { getUserMedia: async () => ({ getVideoTracks: () => [] }) }, ocr: ['Sol Ring', 'Sol Ring'],
    route: () => ok(card(++n === 1 ? 'print-a' : 'print-b')) });
  Object.assign(a.state().settings, { exact: false, sound: false });
  Object.assign(a.element('#video'), { videoWidth: 200, videoHeight: 280, play: async () => {} });
  for (const s of ['#camera', '#guide']) a.element(s).getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 280 });
  // make each frame's lookup miss the name cache, so the route returns a different printing per frame
  a.eval('lookupCache.has = () => false');
  await a.element('#autoBtn').onclick();
  try { for (let f = 0; f < 2; f++) { if (f) a.advance(150); await new Promise((r) => setImmediate(r)); } }
  finally { a.element('#autoBtn').onclick(); a.flush(); }
  assert.equal(a.state().recent.length, 1, 'added on the second frame');
  assert.equal(a.state().recent[0].cardId, 'print-b', 'the confirming frame’s printing');
});

test('review (Sonnet): "also add to my collection" skips the collection when the deck no longer exists', () => {
  const a = app();
  a.call('cache', card());
  Object.assign(a.state().settings, { alsoCollection: true, dest: 'deleted-deck' });
  a.call('addScanned', a.state().cards['sol-ring']);
  assert.equal(a.state().collection.length, 0);
});

test('review (Claude): a network error in printingByNumber is not remembered, so the next scan retries', async () => {
  let down = true;
  const ons = card('ons-f', { name: 'Forest', oracle_id: 'forest-oracle', released_at: '2002-10-07' });
  const a = app({ route: (url) => (url.pathname === '/cards/search' ? (down ? failure(503) : ok({ data: [ons] })) : failure(404)) });
  const forest = { name: 'Forest', oracle_id: 'forest-oracle' };
  assert.equal(await a.call('printingByNumber', forest, '347', 2002), null, 'network trouble: no printing this time');
  down = false;
  assert.equal((await a.call('printingByNumber', forest, '347', 2002)).id, 'ons-f', 'retried, not served a cached "none"');
});

test('review: no year read still finds a printing by number, a 404 keeps the name match, digital printings are skipped', async () => {
  // no year: the search narrows by collector number only
  const noYear = app({
    ocr: ['Forest', '347/350', '347/350'],
    route: (url) => (url.pathname === '/cards/named' ? ok(card('forest-any', { name: 'Forest', oracle_id: 'forest-oracle' }))
      : url.pathname === '/cards/search' ? ok({ data: [card('mtga', { name: 'Forest', oracle_id: 'forest-oracle', digital: true }), card('ons', { name: 'Forest', oracle_id: 'forest-oracle' })] })
        : failure(404)),
  });
  const r = await noYear.call('identifyFrom', {}, { x: 0, y: 0, w: 200, h: 280 }, { exact: true });
  assert.equal(r.card.id, 'ons', 'the digital Arena printing is skipped');
  assert.equal(noYear.requests.filter(({ url }) => url.pathname === '/cards/search').length, 1);
  assert.equal(new URL(noYear.requests.find(({ url }) => url.pathname === '/cards/search').url).searchParams.get('q'), '!"Forest" cn:347', 'no year in the query');

  // another oracle id in the results: not a printing of this card, so nothing switches
  const wrongOracle = app({
    ocr: ['Forest', '347/350', '347/350'],
    route: (url) => (url.pathname === '/cards/named' ? ok(card('forest-any', { name: 'Forest', oracle_id: 'forest-oracle' }))
      : url.pathname === '/cards/search' ? ok({ data: [card('other-forest', { name: 'Forest', oracle_id: 'other-oracle' })] })
        : failure(404)),
  });
  const kept = await wrongOracle.call('identifyFrom', {}, { x: 0, y: 0, w: 200, h: 280 }, { exact: true });
  assert.equal(kept.card.id, 'forest-any', 'a different oracle identity never switches the printing');

  // a 404 (or network error) returns null and keeps the name match, never throws
  const missing = app({
    ocr: ['Forest', '347/350', '347/350'],
    route: (url) => (url.pathname === '/cards/named' ? ok(card('forest-any', { name: 'Forest', oracle_id: 'forest-oracle' })) : failure(404)),
  });
  const kept404 = await missing.call('identifyFrom', {}, { x: 0, y: 0, w: 200, h: 280 }, { exact: true });
  assert.equal(kept404.card.id, 'forest-any', 'a 404 keeps the name match');
});

test('review: exact mode off makes no old-strip OCR pass and no search', async () => {
  let searched = 0;
  const a = app({
    ocr: ['Forest'],
    route: (url) => {
      if (url.pathname === '/cards/search') searched++;
      return url.pathname === '/cards/named' ? ok(card('forest-any', { name: 'Forest', oracle_id: 'forest-oracle' })) : failure(404);
    },
  });
  const result = await a.call('identifyFrom', {}, { x: 0, y: 0, w: 200, h: 280 }, { exact: false });
  assert.equal(result.card.id, 'forest-any');
  assert.equal(a.requests.length, 1, 'one name lookup only');
  assert.equal(searched, 0, 'no /cards/search without exact mode');
});

test('review: a matched set code skips the old-strip pass entirely', async () => {
  // a modern card whose set code matched: no extra OCR read, no old-printing search
  let searches = 0;
  const a = app({
    ocr: ['Sol Ring', 'U 0263 C21 • EN'],
    route: (url) => {
      if (url.pathname === '/cards/search') searches++;
      if (url.pathname === '/cards/named') return ok(card('sol-any', { name: 'Sol Ring', oracle_id: 'sol-ring-oracle' }));
      if (url.pathname === '/cards/c21/263') return ok(card('matching-print'));
      return failure(404);
    },
  });
  const result = await a.call('identifyFrom', {}, { x: 0, y: 0, w: 200, h: 280 }, { exact: true });
  assert.equal(result.card.id, 'matching-print');
  assert.equal(searches, 0, 'the matched set code needed no old-printing search');
  assert.equal(a.requests.map(({ url }) => url.pathname).join(), '/cards/named,/cards/c21/263');
});

test('findCardEdges finds a card that sits off the guide, and nothing on a flat image', () => {
  // source 1000x1400, guide at (200,200) 600x838; the real card is 50 px right and 100 px lower
  // findCardEdges samples the guide plus 15% into a 200-px-wide canvas: x0 = 110, y0 ≈ 74.3, scale ≈ 3.9
  const guide = { x: 200, y: 200, w: 600, h: 838 };
  const a = app({ pixels: (w, h) => {
    const d = new Uint8ClampedArray(w * h * 4), k = 780 / w;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const sx = 110 + x * k, sy = 74.3 + y * k, inCard = sx >= 250 && sx < 850 && sy >= 300 && sy < 1138;
      const v = inCard ? 40 : 220; d.set([v, v, v, 255], (y * w + x) * 4);
    }
    return d;
  } });
  const r = json(a.call('findCardEdges', {}, guide, 1000, 1400));
  for (const [key, want] of Object.entries({ x: 250, y: 300, w: 600, h: 838 })) {
    assert.ok(Math.abs(r[key] - want) < 12, `${key} ${Math.round(r[key])} ≈ ${want}`);
  }
  assert.equal(app().call('findCardEdges', {}, guide, 1000, 1400), null, 'flat image: no card edges');
});

test('identifyNearGuide reads the guide first and only retries at detected edges when they are off', async () => {
  const opts = { exact: false, oldFrame: false };
  // flat pixels: no edges, so a failed guide read is final (4 reads, no second set)
  const a = app({ ocr: ['', '', '', ''], route: () => ok(card()) });
  assert.equal((await a.call('identifyNearGuide', {}, { x: 0, y: 0, w: 200, h: 280 }, 200, 280, opts)).card, null);
  // a read in the guide returns at once
  const b = app({ ocr: ['Sol Ring'], route: () => ok(card()) });
  assert.equal((await b.call('identifyNearGuide', {}, { x: 0, y: 0, w: 200, h: 280 }, 200, 280, opts)).card.name, 'Sol Ring');
  // review (Sonnet): the real retry. The card sits 50 px right and 100 px low of the guide; the guide read fails
  // (4 empty reads), the edges are found off the guide, and the read there finds the card
  const guide = { x: 200, y: 200, w: 600, h: 838 };
  const offset = (w, h) => {
    const d = new Uint8ClampedArray(w * h * 4), k = 780 / w;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const sx = 110 + x * k, sy = 74.3 + y * k, v = sx >= 250 && sx < 850 && sy >= 300 && sy < 1138 ? 40 : 220;
      d.set([v, v, v, 255], (y * w + x) * 4);
    }
    return d;
  };
  const c = app({ ocr: ['', '', '', '', 'Sol Ring'], route: () => ok(card()), pixels: offset });
  assert.equal((await c.call('identifyNearGuide', {}, guide, 1000, 1400, opts)).card.name, 'Sol Ring', 'found at the detected edges');
  // retry: false (auto-scan on alternate misses) stops after the guide read
  const d = app({ ocr: ['', '', '', '', 'Sol Ring'], route: () => ok(card()), pixels: offset });
  assert.equal((await d.call('identifyNearGuide', {}, guide, 1000, 1400, opts, { retry: false })).card, null);
});

test('review: findCardEdges rejects a card box that runs off the image', () => {
  // the same offset card, but the source is only 820 px wide, so its right edge (850) is off the image
  const a = app({ pixels: (w, h) => {
    const d = new Uint8ClampedArray(w * h * 4), rw = Math.min(820, 200 + 600 * 1.15) - 110, k = rw / w;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const sx = 110 + x * k, sy = 74.3 + y * k, v = sx >= 250 && sy >= 300 && sy < 1138 ? 40 : 220;
      d.set([v, v, v, 255], (y * w + x) * 4);
    }
    return d;
  } });
  assert.equal(a.call('findCardEdges', {}, { x: 200, y: 200, w: 600, h: 838 }, 820, 1400), null);
});

test('printMatches finds a printing by set name, code, number or year, all words required', () => {
  const a = app();
  const ons = { set_name: 'Onslaught', set: 'ons', collector_number: '347', released_at: '2002-10-07' };
  for (const q of ['onslaught', 'ONS', 'ons 347', '#347', '2002', 'slaught', '0347']) assert.ok(a.call('printMatches', ons, q), q);
  // review (Sonnet): numbers match the collector number or year exactly, so '7' or '34' don't match everything
  for (const q of ['ons 348', 'mirage', '2003', '7', '34']) assert.ok(!a.call('printMatches', ons, q), q);
});

test('the card popup loads every page of printings and the filter narrows the list', async () => {
  const forest = (id, set, setName, cn, year) => card(id, { name: 'Forest', oracle_id: 'forest-oracle', set, set_name: setName,
    collector_number: cn, released_at: `${year}-01-01`, prints_search_uri: 'https://api.scryfall.com/cards/search?q=forest&page=1' });
  const pages = {
    1: { data: [forest('f1', 'dmu', 'Dominaria United', '277', 2022), forest('f2', 'm21', 'Core Set 2021', '274', 2020)], has_more: true, next_page: 'https://api.scryfall.com/cards/search?q=forest&page=2' },
    2: { data: [forest('ons-f', 'ons', 'Onslaught', '347', 2002), forest('f4', '7ed', 'Seventh Edition', '347', 2001)], has_more: false },
  };
  const a = app({ route: (url) => {
    if (url.pathname === '/cards/f1') return ok(forest('f1', 'dmu', 'Dominaria United', '277', 2022));
    if (url.pathname === '/cards/search') return ok(pages[url.searchParams.get('page')]);
    return failure(404);
  } });
  await a.call('openCard', 'f1');
  const sel = () => a.element('#printSel').innerHTML;
  assert.equal((sel().match(/<option value="[^"]+"/g) || []).length, 4, 'both pages loaded (no 350 cap)');
  assert.match(a.element('#printCount').textContent, /4 printings/);
  // "ons": only the Onslaught Forest; the shown printing (f1) isn't in the results, so the list asks to pick one
  a.element('#printFilter').value = 'ons';
  a.element('#printFilter').oninput(); a.advance(120);
  assert.match(sel(), /<option value="" selected disabled>Pick a printing \(1 found\)/);
  assert.match(sel(), /value="ons-f"[^>]*>Onslaught \(ONS\) #347 · 2002/);
  assert.ok(!sel().includes('value="f2"'));
  assert.equal(a.element('#printCount').textContent, '1 of 4');
  // "347" matches both #347 printings; "zzz" matches none
  a.element('#printFilter').value = '347'; a.element('#printFilter').oninput(); a.advance(120);
  assert.match(sel(), /Pick a printing \(2 found\)/);
  a.element('#printFilter').value = 'zzz'; a.element('#printFilter').oninput(); a.advance(120);
  assert.match(sel(), /No printing matches/);
  // Add with the "pick one" row selected does nothing but say so
  a.element('#printSel').value = '';
  a.element('#addBtn').onclick();
  assert.match(a.element('#toast').innerHTML, /Pick a printing/);
  assert.equal(a.state().collection.length, 0);
});

test('review: the shown printing stays selected while later pages load; the list is cached; a failed load says so', async () => {
  const forest = (id, set, setName, cn, year) => card(id, { name: 'Forest', oracle_id: 'forest-oracle', set, set_name: setName,
    collector_number: cn, released_at: `${year}-01-01`, prints_search_uri: 'https://api.scryfall.com/cards/search?q=forest&page=1' });
  const ons = forest('ons-f', 'ons', 'Onslaught', '347', 2002);
  let page2 = 'ok', searches = 0;
  const a = app({ route: (url) => {
    if (url.pathname === '/cards/ons-f') return ok(ons);
    if (url.pathname === '/cards/f1') return ok(forest('f1', 'dmu', 'Dominaria United', '277', 2022));
    if (url.pathname === '/cards/search') {
      searches++;
      if (url.searchParams.get('page') === '1') return ok({ data: [forest('f1', 'dmu', 'Dominaria United', '277', 2022)], has_more: true, next_page: 'https://api.scryfall.com/cards/search?q=forest&page=2' });
      return page2 === 'ok' ? ok({ data: [ons], has_more: false }) : failure(503);
    }
    return failure(404);
  } });
  // a failed second page: the list says so, and the shown printing (Onslaught, on page 2) is still selected
  page2 = 'fail';
  await a.call('openCard', 'ons-f');
  const sel = () => a.element('#printSel').innerHTML;
  assert.match(sel(), /^<option value="ons-f" selected>Onslaught/, 'shown printing kept at the top, selected');
  assert.match(a.element('#printCount').textContent, /couldn’t load them all/);
  // a complete load is cached: reopening (picking another printing) makes no new search requests
  page2 = 'ok';
  await a.call('openCard', 'ons-f');
  const before = searches;
  await a.call('openCard', 'f1', { printFilter: 'ons' });
  assert.equal(searches, before, 'printings came from the session cache');
  assert.equal(a.element('#printFilter').value, 'ons', 'the filter text carried over');
  assert.match(sel(), /Pick a printing \(1 found\)/);
});

test('looksLikeName keeps card names and drops texture noise', () => {
  const a = app();
  for (const t of ['Sol Ring', 'Opt', 'Wrath of God', 'Swords to Plowshares', 'spectral Shiver fs', 'Circle of Protection Black']) assert.ok(a.call('looksLikeName', t), t);
  for (const t of ['me SE BRO oer iy YE ZR gag, Ds', 'TD A ol EA FAR BA Oe SPR Ba AFT RR Se', 'ab', '']) assert.ok(!a.call('looksLikeName', t), t);
});

test('a noisy read is not looked up on Scryfall', async () => {
  const a = app({ ocr: ['me SE BRO oer iy YE ZR gag, Ds', '', '', ''], route: () => ok(card()) });
  const result = await a.call('identifyFrom', {}, { x: 0, y: 0, w: 200, h: 280 }, { exact: false, oldFrame: false });
  assert.equal(result.card, null);
  assert.equal(a.requests.length, 0);
});

test('an imperfect fuzzy match is re-ranked by spelling among names with the same first word', async () => {
  // glare read "spectral Shiver": fuzzy says Spectral Shift, but Spectral Sliver is the closer spelling
  const sliver = card('sliver', { name: 'Spectral Sliver', oracle_id: 'sliver-oracle' });
  const a = app({ route: (url) => {
    if (url.pathname === '/cards/named' && url.searchParams.get('fuzzy')) return ok(card('shift', { name: 'Spectral Shift', oracle_id: 'shift-oracle' }));
    if (url.pathname === '/cards/autocomplete') return ok({ data: ['Spectral Lynx', 'Spectral Shift', 'Spectral Sliver', 'Spectral Shepherd'] });
    if (url.pathname === '/cards/named' && url.searchParams.get('exact') === 'Spectral Sliver') return ok(sliver);
    return failure(404);
  } });
  assert.equal((await a.call('identifyByName', 'spectral Shiver')).name, 'Spectral Sliver');
  assert.equal(a.requests[1].url.searchParams.get('q'), 'spectral', 'autocomplete on the first long word');
  // an exact read needs no re-check
  const b = app({ route: () => ok(card()) });
  await b.call('identifyByName', 'Sol Ring');
  assert.equal(b.requests.length, 1);
});

test('the crop that read the last card is tried first next time', async () => {
  // first scan: crops 1-2 read nothing, crop 3 reads the name; second scan: crop 3 goes first and reads it at once
  const a = app({ ocr: ['', '', 'Sol Ring', 'Sol Ring'], route: () => ok(card()) });
  const rect = { x: 0, y: 0, w: 200, h: 280 };
  assert.equal((await a.call('identifyFrom', {}, rect, { exact: false })).card.name, 'Sol Ring');
  assert.equal(a.eval('lastNameVariant'), 2);
  assert.equal((await a.call('identifyFrom', {}, rect, { exact: false })).card.name, 'Sol Ring', 'one OCR read was enough');
});

test('name lookup caches matches and definitive misses, but retries transient failures', async () => {
  let recover = false;
  const a = app({ route: (url) => {
    const name = url.searchParams.get('fuzzy');
    if (name === 'Sol Ring') return ok(card());
    if (name === 'Opt') return recover ? ok(card('opt', { name: 'Opt' })) : failure(503);
    if (name === 'Zap') return ok(card()); // An implausible fuzzy hit must be rejected.
    return url.pathname === '/cards/autocomplete' ? ok({ data: [] }) : failure(404);
  } });
  assert.equal((await a.call('identifyByName', 'Sol Ring')).id, 'sol-ring');
  assert.equal((await a.call('identifyByName', 'SOL RING!')).id, 'sol-ring');
  assert.equal(await a.call('identifyByName', 'Zap'), null);
  assert.equal(await a.call('identifyByName', 'zap!'), null);
  assert.equal(a.requests.length, 2);
  await assert.rejects(a.call('identifyByName', 'Opt'), /check your connection/);
  recover = true;
  assert.equal((await a.call('identifyByName', 'Opt')).id, 'opt');
});

test('search ranks an exact match first, appends pages, and shows an empty result on 404', async () => {
  const a = app({ route: (url) => {
    if (url.searchParams.get('page') === '2') return ok({ data: [card('last', { name: 'After' })], has_more: false });
    if (url.searchParams.get('q') === 'missing') return failure(404);
    return ok({
      data: [card('near', { name: 'Sol Ring Replica' }), card()],
      has_more: true, next_page: 'https://api.scryfall.com/cards/search?page=2',
    });
  } });
  const results = () => a.element('#searchResults').innerHTML;
  await a.call('runSearch', 'Sol Ring');
  assert.deepEqual([...results().matchAll(/data-open="([^"]+)"/g)].map((m) => m[1]), ['sol-ring', 'near']);
  await a.element('#moreBtn').onclick();
  assert.deepEqual([...results().matchAll(/data-open="([^"]+)"/g)].map((m) => m[1]), ['sol-ring', 'near', 'last']);
  await a.element('#moreBtn').onclick();
  assert.equal(a.requests.length, 2);
  await a.call('runSearch', 'missing');
  assert.match(results(), /No cards found/);
});

test('auto-scan needs consecutive reads and only adds the same card again after a gap', async () => {
  const a = app({
    mediaDevices: { getUserMedia: async () => ({ getVideoTracks: () => [] }) },
    // A failed read tries the four modern-frame crops (old-card mode is off by default in Settings).
    // One empty frame is only a flicker (no re-add); two in a row are a gap, after which the same card adds again.
    ocr: ['Sol Ring', 'Sol Ring', 'Sol Ring', ...Array(4).fill(''), 'Sol Ring', 'Sol Ring',
      ...Array(4).fill(''), ...Array(4).fill(''), 'Sol Ring', 'Sol Ring'],
    route: () => ok(card()),
  });
  a.state().settings.exact = false;
  a.state().settings.sound = false;
  Object.assign(a.element('#video'), { videoWidth: 200, videoHeight: 280, play: async () => {} });
  for (const selector of ['#camera', '#guide']) {
    a.element(selector).getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 280 });
  }
  const settleFrame = () => new Promise((resolve) => setImmediate(resolve));
  await a.element('#autoBtn').onclick();
  try {
    // frames: see, add, see, flicker, see, see (no re-add), miss, miss (gap), see, add again
    for (const [frame, count] of [0, 1, 1, 1, 1, 1, 1, 1, 1, 2].entries()) {
      if (frame) a.advance(150); // next scan loop iteration
      await settleFrame();
      assert.equal(a.state().recent.length, count, 'after frame ' + (frame + 1));
    }
    assert.equal(a.requests.length, 1);
  } finally {
    a.element('#autoBtn').onclick();
    a.flush();
  }
});

test('auto-scan uses the old-frame crops only with "Scanning old cards" on, and hints at glare after repeated misses', async () => {
  const run = async (oldCards, ocr, frames) => {
    const a = app({ mediaDevices: { getUserMedia: async () => ({ getVideoTracks: () => [] }) }, ocr, route: () => failure(404) });
    Object.assign(a.state().settings, { exact: false, sound: false, oldCards });
    Object.assign(a.element('#video'), { videoWidth: 200, videoHeight: 280, play: async () => {} });
    for (const s of ['#camera', '#guide']) a.element(s).getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 280 });
    await a.element('#autoBtn').onclick();
    try {
      for (let f = 0; f < frames; f++) { if (f) a.advance(150); await new Promise((r) => setImmediate(r)); }
      return { left: ocr.length, status: a.element('#scanStatus').textContent };
    } finally { a.element('#autoBtn').onclick(); a.flush(); }
  };
  // off (default): a missed frame is 4 OCR reads; 8 queued reads = exactly 2 frames
  const off = await run(false, Array(8).fill(''), 2);
  assert.equal(off.left, 0);
  assert.doesNotMatch(off.status, /Error/, 'six reads per frame would run out of queued reads and show an error');
  // on: 6 reads per missed frame; after 2 frames, 0 left of 12
  assert.equal((await run(true, Array(12).fill(''), 2)).left, 0);
  // three frames that read something but match nothing: tilt hint
  const glare = await run(false, Array(12).fill('Spectral Shiver'), 3);
  assert.match(glare.status, /tilt the card/);
  // review (Sonnet): an empty table that OCRs as noise is not glare; keep "Waiting for a card…"
  const empty = await run(false, Array(12).fill('me SE BRO oer iy YE ZR gag'), 3);
  assert.equal(empty.status, 'Waiting for a card…');
});

test('the guide outline shows amber while reading, red for glare, and clears on an empty frame', async () => {
  const a = app({ mediaDevices: { getUserMedia: async () => ({ getVideoTracks: () => [] }) },
    ocr: ['Sol Ring', ...Array(12).fill('Spectral Shiver'), '', '', '', ''],
    route: (url) => (url.searchParams.get('fuzzy') === 'Sol Ring' ? ok(card()) : failure(404)) });
  Object.assign(a.state().settings, { exact: false, sound: false });
  Object.assign(a.element('#video'), { videoWidth: 200, videoHeight: 280, play: async () => {} });
  for (const s of ['#camera', '#guide']) a.element(s).getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 280 });
  const cls = () => ['seeing', 'found', 'glare'].filter((c) => a.element('#camera').classList.contains(c)).join() || 'none';
  const seen = [];
  await a.element('#autoBtn').onclick();
  try {
    for (let f = 0; f < 5; f++) { if (f) a.advance(150); await new Promise((r) => setImmediate(r)); seen.push(cls()); }
  } finally { a.element('#autoBtn').onclick(); a.flush(); }
  // frame 1: Sol Ring read once (amber), frames 2-4: unreadable text (red from the 3rd), frame 5: empty
  assert.deepEqual(seen, ['seeing', 'none', 'none', 'glare', 'none']);
});

test('review: a failed re-rank returns the fuzzy match without caching it; the name list is cached per word', async () => {
  let acCalls = 0, acDown = true;
  const a = app({ route: (url) => {
    if (url.pathname === '/cards/named' && url.searchParams.get('fuzzy')) return ok(card('shift', { name: 'Spectral Shift', oracle_id: 'shift-oracle' }));
    if (url.pathname === '/cards/autocomplete') { acCalls++; return acDown ? failure(503) : ok({ data: ['Spectral Shift', 'Spectral Sliver'] }); }
    if (url.searchParams.get('exact') === 'Spectral Sliver') return ok(card('sliver', { name: 'Spectral Sliver', oracle_id: 'sliver-oracle' }));
    return failure(404);
  } });
  assert.equal((await a.call('identifyByName', 'spectral Shiver')).name, 'Spectral Shift', 'network trouble: fall back to fuzzy');
  acDown = false;
  assert.equal((await a.call('identifyByName', 'spectral Shiver')).name, 'Spectral Sliver', 'not cached, so the next read re-checks');
  assert.equal((await a.call('identifyByName', 'Spectral Slivor')).name, 'Spectral Sliver');
  assert.equal(acCalls, 2, 'the second glare read reuses the cached "spectral" name list');
});

test('shopping list counts only main and commander, groups printings, and prices the missing copies', () => {
  const a = app();
  a.call('cache', card());
  a.call('cache', card('alt-print', { prices: { usd: '1.00', usd_foil: '2.00' } }));
  a.call('cache', card('island', { name: 'Island', oracle_id: 'island-oracle', prices: { usd: '0.25', usd_foil: '0.50' } }));
  a.call('cache', card('opt', { name: 'Opt', oracle_id: 'opt-oracle', prices: { usd: '0.25', usd_foil: '0.75' } }));
  a.call('addTo', 'collection', 'alt-print', false, 1); // any printing counts toward the same card identity
  const d = a.call('createDeck', 'Shop');
  a.call('addTo', d.id, 'sol-ring', false, 2, 'main');   // first entry: nonfoil, prices the row
  a.call('addTo', d.id, 'alt-print', true, 1, 'main');  // same identity: need 2 + 1, have 1 -> 2 missing
  a.call('addTo', d.id, 'island', false, 3, 'commander'); // commander counts
  a.call('addTo', d.id, 'opt', false, 2, 'side');        // sideboard is ignored
  a.call('addTo', d.id, 'opt', false, 9, 'maybe');       // maybe is ignored
  a.call('addTo', d.id, 'island', true, 1, 'maybe');
  assert.deepEqual(json(a.call('shoppingList', d)), [
    { cardId: 'island', name: 'Island', foil: false, need: 3, have: 0, missing: 3, unit: 0.25, total: 0.75 },
    { cardId: 'sol-ring', name: 'Sol Ring', foil: false, need: 3, have: 1, missing: 2, unit: 2.5, total: 5 },
  ]);
  // the first entry's foil flag prices the row (foil $0.50, not normal $0.25)
  assert.deepEqual(json(a.call('shoppingList', { cards: [
    { cardId: 'island', foil: true, qty: 2, board: 'main' },
  ] })), [
    { cardId: 'island', name: 'Island', foil: true, need: 2, have: 0, missing: 2, unit: 0.5, total: 1 },
  ]);
  // owning everything (any printing) yields an empty list
  a.call('addTo', 'collection', 'sol-ring', true, 2);
  a.call('addTo', 'collection', 'island', false, 3);
  assert.deepEqual(json(a.call('shoppingList', d)), []);
  assert.equal(a.call('shoppingText', [
    { missing: 2, name: 'Sol Ring', total: 10 },
    { missing: 1, name: 'Island', total: 0.5 },
  ]), '2 Sol Ring\n1 Island\n\nTotal: $10.50');
});

test('the deck shopping-list modal copies a store-ready list and exports only the missing copies', () => {
  const a = app();
  a.call('cache', card());
  a.call('cache', card('opt', { name: 'Opt', oracle_id: 'opt-oracle', prices: { usd: '0.25', usd_foil: '0.75' } }));
  const d = a.call('createDeck', 'Buy these');
  a.call('addTo', d.id, 'sol-ring', false, 2);
  a.call('addTo', d.id, 'opt', true, 1);
  a.eval(`openDeckId = ${JSON.stringify(d.id)}`);
  a.call('renderDeckDetail');
  assert.ok(a.element('#deckDetail').innerHTML.includes('id="deckShop"'));
  a.element('#deckShop').onclick();
  const modal = a.element('#modalBody').innerHTML;
  assert.match(modal, /Shopping list/);
  assert.match(modal, /2× Sol Ring/);
  assert.match(modal, /need 2 · own 0/);
  assert.match(modal, /\$5\.00/); // 2 missing normal Sol Rings
  assert.match(modal, /1× Opt/);
  assert.match(modal, /need 1 · own 0/);
  assert.match(modal, /\$0\.75/); // the foil entry's price
  assert.match(modal, /Total/);
  assert.match(modal, /3 cards to buy/); // copies, not rows
  assert.match(modal, /\$5\.75/);
  a.eval('navigator.clipboard = { writeText: async (t) => { __copied = t; } }');
  a.element('#shopCopy').onclick();
  assert.equal(a.eval('__copied'), '1 Opt\n2 Sol Ring\n\nTotal: $5.75'); // sorted by name
  // Export CSV maps each row to { cardId, qty: missing, foil}: Count is what you must buy
  const csv = a.call('toCsv', a.call('shoppingList', d).map((r) => ({ cardId: r.cardId, qty: r.missing, foil: r.foil })));
  const [head, optRow, solRow] = csv.split('\r\n');
  assert.equal(head.split(',')[0], 'Count');
  assert.equal(optRow, '1,Opt,Commander 2021,C21,263,foil,,uncommon,Artifact,0.75,0.75,opt,,'); // no board (or condition) in a shopping row
  assert.equal(solRow, '2,Sol Ring,Commander 2021,C21,263,,,uncommon,Artifact,2.50,5.00,sol-ring,,');
});

test('a sticky toast has no auto-hide timer and comes back after a normal toast', () => {
  const a = app();
  const toast = () => a.element('#toast');
  a.call('offerUpdate', { postMessage: () => {}, state: 'installed' });
  assert.ok(toast().classList.contains('show'));
  assert.match(toast().innerHTML, /A new version is ready/);
  assert.match(toast().innerHTML, /aria-label="Dismiss"/);
  assert.ok(toast().classList.contains('sticky'), 'sticky notice sits under the top bar, clear of the scan buttons');
  assert.throws(() => a.advance(2200), /expected a pending timer/, 'a sticky toast leaves no auto-hide timer');
  a.call('toast', 'Added 1× Sol Ring'); // a normal toast replaces it on screen without losing it
  assert.match(toast().innerHTML, /Added 1× Sol Ring/);
  assert.ok(!toast().innerHTML.includes('A new version is ready'));
  assert.ok(!toast().classList.contains('sticky'), 'normal toasts stay at the bottom');
  a.advance(2200); // the normal toast's timer brings the sticky notice back
  assert.match(toast().innerHTML, /A new version is ready/);
  assert.ok(toast().classList.contains('show'));
  assert.throws(() => a.advance(2200), /expected a pending timer/, 'the restored sticky toast has no timer either');
  toast().querySelector('button[aria-label="Dismiss"]').onclick(); // × clears the pending sticky
  assert.ok(!toast().classList.contains('show'));
  a.call('toast', 'Added 1× Sol Ring');
  a.advance(2200);
  assert.ok(!toast().classList.contains('show'), 'no sticky toast is brought back after ×');
  a.call('offerUpdate', { postMessage: () => {}, state: 'installed' });
  assert.ok(toast().classList.contains('show'));
  a.element('button').onclick(); // the Reload action also clears the pending sticky
  assert.ok(!toast().classList.contains('show'));
  a.call('toast', 'Added 1× Sol Ring');
  a.advance(2200);
  assert.ok(!toast().classList.contains('show'));
});

test('tapping Reload posts SKIP_WAITING, or reloads directly once the worker is already active', () => {
  const posted = [];
  const a = app();
  a.call('offerUpdate', { postMessage: (m) => posted.push(m), state: 'installed' });
  a.element('button').onclick();
  assert.deepEqual(posted, ['SKIP_WAITING']);
  assert.equal(a.reloads(), 0, 'an installed worker is skipped, the controllerchange reload handles it');
  a.call('offerUpdate', { postMessage: (m) => posted.push(m), state: 'activated' });
  a.element('button').onclick();
  assert.deepEqual(posted, ['SKIP_WAITING', 'SKIP_WAITING']);
  assert.equal(a.reloads(), 1, 'another tab already switched: reload directly');
  a.call('offerUpdate', { postMessage: (m) => posted.push(m), state: 'redundant' });
  a.element('button').onclick();
  assert.equal(a.reloads(), 2);
});

test('owned-only search keeps fetched pages, shows own-N badges, and re-renders without a new request', async () => {
  const a = app({ route: (url) => {
    if (url.searchParams.get('q') === 'Tundra') {
      if (url.searchParams.get('page') === '2') return ok({ data: [card('tundra2', { name: 'Tundra', oracle_id: 'tundra-oracle' })], has_more: false });
      return ok({ data: [card('tundra1', { name: 'Tundra', oracle_id: 'tundra-oracle' })], has_more: true, next_page: 'https://api.scryfall.com/cards/search?page=2&q=Tundra' });
    }
    return ok({
      data: [card('near', { name: 'Sol Ring Replica', oracle_id: 'replica-oracle' }), card(), card('owned-print', { name: 'Sol Ring', oracle_id: 'sol-ring-oracle' })],
      has_more: true, next_page: 'https://api.scryfall.com/cards/search?page=2&q=Sol+Ring',
    });
  } });
  a.call('addTo', 'collection', 'owned-print', false, 3);
  const results = () => a.element('#searchResults').innerHTML;
  const shown = () => [...results().matchAll(/data-open="([^"]+)"/g)].map((m) => m[1]);
  await a.call('runSearch', 'Sol Ring');
  assert.deepEqual(shown(), ['sol-ring', 'owned-print', 'near']);
  assert.equal([...results().matchAll(/class="own">own (\d+)/g)].map((m) => m[1]).join(), '3,3', 'own 3 on each owned printing');
  // owned-only renders only owned cards, re-rendering the fetched results without a new request
  a.element('#searchOwned').checked = true;
  a.element('#searchOwned').onchange({ target: { checked: true } });
  assert.ok(a.state().settings.searchOwned);
  assert.deepEqual(shown(), ['sol-ring', 'owned-print']);
  assert.equal(a.requests.length, 1);
  a.element('#searchOwned').checked = false;
  a.element('#searchOwned').onchange({ target: { checked: false } });
  assert.ok(!a.state().settings.searchOwned);
  assert.deepEqual(shown(), ['sol-ring', 'owned-print', 'near']);
  assert.equal(a.requests.length, 1);
  // a search with no owned cards says so, while Load more stays available until Scryfall runs out
  a.element('#searchOwned').checked = true;
  a.element('#searchOwned').onchange({ target: { checked: true } });
  await a.call('runSearch', 'Tundra');
  assert.match(results(), /None of these results are in your collection/);
  assert.ok(!a.element('#moreBtn').classList.contains('hidden'), 'more pages exist');
  await a.element('#moreBtn').onclick(); // page 2: none of it is owned either
  assert.match(results(), /None of these results are in your collection/);
  assert.ok(a.element('#moreBtn').classList.contains('hidden'), 'no more pages: Load more hides');
  assert.equal(a.requests.length, 3);
});

test('review: an owned deck shows no shopping buttons, and search badges refresh after adding a card', async () => {
  const a = app({ route: () => ok({ data: [card()], has_more: false }) });
  a.call('cache', card());
  const d = a.call('createDeck', 'Owned');
  a.call('addTo', d.id, 'sol-ring', false, 1);
  a.call('addTo', 'collection', 'sol-ring', false, 1);
  a.call('showShoppingList', d);
  assert.match(a.element('#modalBody').innerHTML, /You own every card in this deck/);
  assert.ok(!a.element('#modalBody').innerHTML.includes('shopCopy'));
  await a.call('runSearch', 'Sol Ring');
  assert.match(a.element('#searchResults').innerHTML, /own 1/);
  a.call('addTo', 'collection', 'sol-ring', false, 2);
  a.call('renderAll');
  assert.match(a.element('#searchResults').innerHTML, /own 3/);
});

test('a late response from an older search cannot replace or extend newer results', async () => {
  let resolveOld;
  const old = new Promise((resolve) => { resolveOld = resolve; });
  const a = app({ route: (url) => (url.searchParams.get('q') === 'Old'
    ? old
    : ok({ data: [card()], has_more: false })) });
  const first = a.call('runSearch', 'Old');
  await a.call('runSearch', 'Sol Ring');
  resolveOld(ok({ data: [card('stale', { name: 'Stale', oracle_id: 'stale-oracle' })], has_more: true, next_page: 'https://api.scryfall.com/cards/search?page=2&q=Old' }));
  await first;
  const html = a.element('#searchResults').innerHTML;
  assert.match(html, /data-open="sol-ring"/);
  assert.ok(!html.includes('stale'));
  assert.equal(a.eval('searchNext'), null, 'the stale page cannot set Load more');
});

test('restoring state syncs the owned-only checkbox on the next render', () => {
  const a = app();
  a.element('#searchOwned').checked = false;
  a.state().settings.searchOwned = true;
  a.call('renderAll');
  assert.equal(a.element('#searchOwned').checked, true);
});

test('a late card detail response cannot replace a newer card modal', async () => {
  let resolveSlow;
  const slow = new Promise((resolve) => { resolveSlow = resolve; });
  const a = app({
    route: (url) => url.pathname === '/cards/sol-ring' ? slow : ok(card('opt', { name: 'Opt' })),
  });
  const first = a.call('openCard', 'sol-ring');
  await a.call('openCard', 'opt');
  assert.match(a.element('#modalBody').innerHTML, /<h2>Opt<\/h2>/);
  resolveSlow(ok(card()));
  await first;
  assert.match(a.element('#modalBody').innerHTML, /<h2>Opt<\/h2>/);
});

test('cache remembers the previous prices when they move, and only then', () => {
  const a = app();
  assert.equal(a.call('cache', card('fresh')).prev, undefined, 'a new card has no prev');
  const first = a.call('cache', card('sol-ring'));
  assert.equal(first.prev, undefined, 'the first fetch has nothing to compare against');
  a.call('cache', card('sol-ring', { prices: { usd: '3.00', usd_foil: '5.00' } }));
  const moved = a.state().cards['sol-ring'];
  assert.deepEqual(json(moved.prev), { prices: { usd: '2.50', usd_foil: '5.00' }, at: first.updated });
  // re-fetching an unchanged card keeps the last change instead of dropping it
  a.call('cache', card('sol-ring', { prices: { usd: '3.00', usd_foil: '5.00' } }));
  assert.deepEqual(json(a.state().cards['sol-ring'].prev), { prices: { usd: '2.50', usd_foil: '5.00' }, at: first.updated });
  // a foil-only move still counts as a change
  a.call('cache', card('sol-ring', { prices: { usd: '3.00', usd_foil: '4.00' } }));
  assert.deepEqual(json(a.state().cards['sol-ring'].prev.prices), { usd: '3.00', usd_foil: '5.00' });
  assert.ok(a.state().cards['sol-ring'].prev.at > first.updated, 'at moves to the newer refresh');
  // review: a missing price key and Scryfall's null are the same, not a move
  a.call('cache', card('etched', { prices: { usd: '1.00' } }));
  a.call('cache', card('etched', { prices: { usd: '1.00', usd_foil: null, usd_etched: null } }));
  assert.equal(a.state().cards.etched.prev, undefined);
});

test('priceChange: normal and foil entries, 0 without prev, 0 when a price is missing', () => {
  const a = app();
  assert.equal(a.call('priceChange', a.state().cards['nothing-there'], false), 0, 'no card, no change');
  a.call('cache', card('plain'));
  assert.equal(a.call('priceChange', a.state().cards.plain, false), 0, 'no prev yet');
  a.call('cache', card('moved', { prices: { usd: '2.50', usd_foil: '5.00' } }));
  a.call('cache', card('moved', { prices: { usd: '3.10', usd_foil: '4.00' } }));
  assert.equal(a.call('priceChange', a.state().cards.moved, false), 0.6);
  assert.equal(a.call('priceChange', a.state().cards.moved, true), -1);
  // a missing price is not a change, in either direction
  a.call('cache', card('gone', { prices: { usd: '2.50' } }));
  a.call('cache', card('gone', { prices: {} }));
  assert.equal(a.call('priceChange', a.state().cards.gone, false), 0);
  a.call('cache', card('arrived', { prices: {} }));
  a.call('cache', card('arrived', { prices: { usd: '2.50' } }));
  assert.equal(a.call('priceChange', a.state().cards.arrived, false), 0);
});

test('refreshPrices counts cards whose entry price changed; doRefresh toasts the count', async () => {
  let bump = false; // the last refresh moves a's normal price again
  const a = app({ route: (url, body) => {
    assert.equal(url.pathname, '/cards/collection');
    const prices = {
      a: bump ? { usd: '4.00', usd_foil: '5.00' } : { usd: '3.00', usd_foil: '5.00' },
      b: { usd: '2.50', usd_foil: '5.00' },
      c: { usd: '2.50', usd_foil: '4.00' },
    };
    return ok({ data: body.identifiers.map(({ id }) => ({ ...card(id), prices: prices[id] })) });
  } });
  a.call('cache', card('a', { prices: { usd: '2.50', usd_foil: '5.00' } }));
  a.call('cache', card('b', { prices: { usd: '2.50', usd_foil: '5.00' } }));
  a.call('cache', card('c', { prices: { usd: '2.50', usd_foil: '5.00' } }));
  a.call('addTo', 'collection', 'a', false, 2);
  a.call('addTo', 'collection', 'b', false, 1);
  const d = a.call('createDeck', 'Refresh');
  a.call('addTo', d.id, 'c', true, 1);
  assert.equal(await a.call('refreshPrices', ['a', 'b', 'c']), 2, 'a moved (normal), c moved (foil), b did not');
  assert.equal(await a.call('refreshPrices', ['a', 'b', 'c']), 0, 'nothing moves the second time');
  await a.call('doRefresh', ['a', 'b', 'c']);
  assert.match(a.element('#toast').innerHTML, /Prices updated — no changes/);
  a.call('cache', card('d', { prices: { usd: '9.00' } }));
  a.call('cache', card('d', { prices: { usd: '1.00' } }));
  assert.equal(await a.call('refreshPrices', ['d']), 0, 'a card nothing points at has no entry price to compare');
  bump = true;
  await a.call('doRefresh', ['a']);
  assert.match(a.element('#toast').innerHTML, /Prices updated — 1 changed/);
});

test('collection and deck changes sum per copy, and the deck skips Maybe', () => {
  const a = app();
  const cache2 = (id, prices, after) => { a.call('cache', card(id, { oracle_id: id + '-oracle', prices })); a.call('cache', card(id, { oracle_id: id + '-oracle', prices: after })); };
  cache2('a', { usd: '2.50', usd_foil: '5.00' }, { usd: '3.50', usd_foil: '5.00' }); // +1.00 normal
  cache2('b', { usd: '1.00', usd_foil: '2.00' }, { usd: '0.75', usd_foil: '2.00' }); // -0.25 normal
  cache2('c', { usd: '2.00', usd_foil: '5.00' }, { usd: '2.00', usd_foil: '4.50' }); // -0.50 foil only
  a.call('addTo', 'collection', 'a', false, 2);
  a.call('addTo', 'collection', 'b', false, 1);
  a.call('addTo', 'collection', 'c', true, 3);
  assert.deepEqual(json(a.call('collectionTotals')), { cards: 6, value: 21.25, change: 0.25, unique: 3 });
  const d = a.call('createDeck', 'Movers');
  a.call('addTo', d.id, 'a', false, 1);
  a.call('addTo', d.id, 'a', false, 4, 'maybe'); // skipped by the deck value
  a.call('addTo', d.id, 'b', false, 1, 'side');
  a.call('addTo', d.id, 'c', true, 1);
  assert.deepEqual(json(a.call('deckTotals', d)), { cards: 3, value: 8.75, change: 0.25 });
});

test('card rows and value tiles show the change under the price, and only when there is one', () => {
  const a = app();
  const cache2 = (id, name, prices, after) => {
    const base = { oracle_id: id + '-oracle', name, prices };
    a.call('cache', card(id, base));
    a.call('cache', card(id, { ...base, prices: after }));
  };
  cache2('up', 'Up', { usd: '2.50', usd_foil: '5.00' }, { usd: '2.90', usd_foil: '5.00' });   // +0.40 normal
  cache2('down', 'Down', { usd: '2.50', usd_foil: '5.00' }, { usd: '2.50', usd_foil: '4.00' }); // -1.00 foil
  cache2('same', 'Same', { usd: '2.50', usd_foil: '5.00' }, { usd: '2.50', usd_foil: '5.00' }); // no change
  a.call('addTo', 'collection', 'up', false, 2);
  a.call('addTo', 'collection', 'down', true, 1);
  a.call('addTo', 'collection', 'same', false, 1);
  const row = (id, foil = false) => a.call('cardRow', { cardId: id, foil, qty: 1 });
  assert.match(row('up'), /<span class="chg up" title="was \$2\.50[^"]*">▲ \$0\.40<\/span>/);
  assert.match(row('down', true), /class="chg down" title="was \$5\.00[^"]*">▼ \$1\.00</);
  assert.ok(!row('same').includes('chg'), 'an unchanged card shows no change line');
  assert.ok(!row('up', true).includes('chg'), 'the unchanged foil price of a moved card shows nothing');
  a.call('renderCollection');
  assert.ok(a.element('#collList').innerHTML.includes('▲ $0.40'), 'per copy, not per entry');
  assert.match(a.element('#collStats').innerHTML, /<span class="chg down">▼ \$0\.20<\/span>/, '2× +0.40 − 1.00');
  const d = a.call('createDeck', 'Mover deck');
  a.call('addTo', d.id, 'up', false, 1);
  a.call('addTo', d.id, 'down', true, 1, 'maybe'); // Maybe is not part of the deck value
  a.eval(`openDeckId = ${JSON.stringify(d.id)}`);
  a.call('renderDeckDetail');
  assert.match(a.element('#deckDetail').innerHTML, /<span class="chg up">▲ \$0\.40<\/span>/);
  assert.match(a.element('#deckDetail').innerHTML, /Deck value/);
});

test('the change sort orders by biggest absolute total change, ties by name', () => {
  const a = app();
  const mover = (id, name, from, to, qty) => {
    const base = { oracle_id: id + '-oracle', name, prices: { usd: from, usd_foil: from } };
    a.call('cache', card(id, base));
    a.call('cache', card(id, { ...base, prices: { usd: to, usd_foil: to } }));
    a.call('addTo', 'collection', id, false, qty);
  };
  mover('big', 'Big', '1.00', '2.00', 2);   // +2.00
  mover('mid', 'Mid', '1.00', '0.50', 2);   // -1.00
  mover('small', 'Small', '1.00', '0.70', 3); // -0.90
  mover('ann', 'Ann', '1.00', '1.50', 1);  // +0.50
  mover('zed', 'Zed', '1.00', '1.50', 1);  // +0.50, tied with Ann
  a.element('#collSort').value = 'change';
  a.call('renderCollection');
  const order = () => [...a.element('#collList').innerHTML.matchAll(/data-id="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(order(), ['big', 'mid', 'small', 'ann', 'zed']);
  // review: $0.10 x 3 and $0.30 x 1 are the same total in cents, so the name decides (0.1 * 3 > 0.3 in floats)
  mover('zz', 'Zz', '1.00', '1.10', 3);
  mover('aa', 'Aa', '1.00', '1.30', 1);
  a.call('renderCollection');
  assert.deepEqual(order().slice(-2), ['aa', 'zz']);
});

test('review: value tiles hide a total change that rounds to zero cents', () => {
  const a = app();
  assert.equal(a.call('changeStat', 0.1 + 0.2 - 0.3), '');
  assert.equal(a.call('changeStat', -0.004), '');
  assert.match(a.call('changeStat', 0.1 + 0.2), /▲ \$0\.30/);
});

test('a legacy save with no prev loads, renders and saves without adding one', () => {
  const legacy = JSON.stringify(saved({
    cards: { 'sol-ring': { id: 'sol-ring', name: 'Sol Ring', oracle_id: 'sol-ring-oracle', set: 'c21', cn: '263', prices: { usd: '2.50', usd_foil: '5.00' }, updated: 1 } },
    collection: [{ cardId: 'sol-ring', qty: 2, foil: false, added: 1 }],
    decks: [{ id: 'deck', name: 'Old deck', format: 'commander', created: 1, cards: [{ cardId: 'sol-ring', qty: 1, foil: false, board: 'main' }] }],
    recent: [{ cardId: 'sol-ring', foil: false, t: 1 }],
  }));
  const a = app({ raw: legacy });
  assert.equal(a.state().schema, 2);
  a.call('renderAll');
  assert.match(a.element('#collStats').innerHTML, /Total value/);
  assert.ok(!a.element('#collStats').innerHTML.includes('chg'), 'no change line without prev');
  a.call('addTo', 'collection', 'sol-ring', false, 1);
  a.flush();
  const data = JSON.parse(a.stored.get(storageKey));
  assert.equal(data.collection[0].qty, 3);
  assert.equal(data.schema, 2);
  for (const c of Object.values(data.cards)) assert.ok(!('prev' in c), 'no prev added to saved cards');
  // a save that already has prev loads it and works (the field is additive, same schema)
  const b = app({ raw: JSON.stringify(saved({
    cards: { 'sol-ring': { id: 'sol-ring', name: 'Sol Ring', oracle_id: 'sol-ring-oracle', set: 'c21', prices: { usd: '3.00' }, prev: { prices: { usd: '2.50' }, at: 1 } } },
    collection: [{ cardId: 'sol-ring', qty: 1 }],
  })) });
  assert.deepEqual(json(b.state().cards['sol-ring'].prev), { prices: { usd: '2.50' }, at: 1 });
  assert.equal(b.call('priceChange', b.state().cards['sol-ring'], false), 0.5);
  b.call('renderAll');
  assert.match(b.element('#collStats').innerHTML, /<span class="chg up">▲ \$0\.50<\/span>/);
});

test('synergyTags reads each theme out of real rules text (one make and one pay per theme)', () => {
  const a = app();
  const tags = (oracle, keywords = []) => json(a.call('synergyTags', oracle, 'Creature — Human', keywords));
  for (const [label, oracle, keywords, expected] of [
    ['tokens make', 'Create a 1/1 white Spirit creature token.', [], ['tokens:make']],
    ['tokens pay (tokens you control)', 'Creature tokens you control get +1/+1 and have vigilance.', [], ['tokens:pay']],
    ['tokens pay (anthem)', 'Creatures you control get +1/+1.', [], ['tokens:pay']],
    ['sacrifice make (cost)', 'Sacrifice a creature: Add one mana of any color.', [], ['sacrifice:make']],
    ['sacrifice pay (dies)', 'Whenever another creature you control dies, draw a card.', [], ['sacrifice:pay']],
    ['sacrifice pay (you sacrifice)', 'Whenever you sacrifice a permanent, put a +1/+1 counter on this creature.', [], ['counters:make', 'sacrifice:pay']],
    ['counters make (put)', 'Put two +1/+1 counters on target creature you control.', [], ['counters:make']],
    ['counters make (Proliferate)', 'Proliferate.', ['Proliferate'], ['counters:make']],
    ['counters pay (enters with)', 'This creature enters the battlefield with a +1/+1 counter on it.', [], ['counters:pay']],
    ['counters pay (for each)', 'This creature gets +1/+1 for each +1/+1 counter on it.', [], ['counters:pay']],
    ['graveyard make (mill)', 'Mill three cards, then draw a card.', [], ['graveyard:make']],
    ['graveyard make (surveil keyword)', 'Surveil 2.', ['Surveil'], ['graveyard:make']],
    ['graveyard pay (from your graveyard)', 'You may cast this card from your graveyard for its flashback cost.', ['Flashback'], ['graveyard:pay']],
    ['spells pay', 'Whenever you cast an instant or sorcery spell, put a +1/+1 counter on this creature.', [], ['counters:make', 'spells:pay']],
    ['spells pay (Prowess)', 'Prowess.', ['Prowess'], ['spells:pay']],
    ['lifegain make (N life)', 'Whenever this creature attacks, you gain 2 life.', [], ['lifegain:make']],
    ['lifegain make (Lifelink)', 'Lifelink', ['Lifelink'], ['lifegain:make']],
    ['lifegain pay', 'Whenever you gain life, put a +1/+1 counter on this creature.', [], ['counters:make', 'lifegain:pay']],
    ['artifacts pay', 'This creature gets +1/+0 for each artifact you control.', [], ['artifacts:pay']],
    ['artifacts pay (Metalcraft)', 'Metalcraft — This creature has trample as long as you control three or more artifacts.', ['Metalcraft'], ['artifacts:pay']],
    ['landfall make (search)', 'Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.', [], ['landfall:make']],
    ['landfall pay (Landfall)', 'Landfall — Whenever a land enters the battlefield under your control, you may gain 1 life.', ['Landfall'], ['landfall:pay', 'lifegain:make']],
  ]) {
    assert.deepEqual(tags(oracle, keywords), expected, label + ': ' + oracle.slice(0, 40) + '…');
  }
  // the wording, not just the letter case, must be what the patterns expect
  assert.deepEqual(tags('CREATE A 1/1 GOBLIN TOKEN.'), ['tokens:make'], 'matching is case-insensitive');
  assert.deepEqual(tags('Whenever you sacrifice a creature, draw a card.'), ['sacrifice:pay'], 'a "Whenever you sacrifice" trigger is a payoff, not a cost');
  assert.deepEqual(tags('Trample, vigilance'), [], 'a vanilla creature gets no tags');
  // review: discarding your own cards fills your graveyard; making an opponent discard does not
  assert.deepEqual(tags('Draw two cards, then discard a card.'), ['graveyard:make']);
  assert.deepEqual(tags('Target player reveals their hand. You choose a nonland card from it. That player discards that card.'), []);
  assert.deepEqual(tags('Whenever an opponent casts a spell, that player loses 5 life unless they discard a card.'), []);
  assert.deepEqual(tags('Each opponent loses 2 life. Then discard a card.'), ['graveyard:make'], 'your own discard in a later sentence still counts');
  assert.deepEqual(tags(''), [], 'no rules text, no tags');
  assert.deepEqual(json(a.call('synergyTags', undefined, 'Creature', undefined)), [], 'missing pieces are tolerated');
});

test('slim() saves tags on every card (empty when none), and SYNERGY_RULES covers the eight themes', () => {
  const a = app();
  const tagged = a.call('cache', card('burst', { name: 'Token Burst', type_line: 'Sorcery', oracle_text: 'Create two 1/1 green Saproling creature tokens.' }));
  assert.deepEqual(json(tagged.tags), ['tokens:make']);
  const plain = a.call('cache', card('grunt', { name: 'Grizzly Grunt', type_line: 'Creature — Bear', oracle_text: 'Trample' }));
  assert.deepEqual(json(plain.tags), [], 'a vanilla creature saves an empty array');
  const rules = a.eval('SYNERGY_RULES');
  assert.deepEqual(Object.keys(rules), ['tokens', 'sacrifice', 'counters', 'graveyard', 'spells', 'lifegain', 'artifacts', 'landfall']);
  for (const rule of Object.values(rules)) {
    for (const key of ['name', 'thing', 'desc', 'make', 'pay', 'makeKw', 'payKw']) assert.ok(key in rule, 'theme rule has ' + key);
  }
});

// ---------------------------------------------------------------- trade binder (release 9)
test('setTrade clamps to 0..qty, deletes the key at 0, and ignores missing entries', () => {
  const a = app();
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 2);
  a.call('setTrade', 'sol-ring', false, 5);
  assert.equal(a.state().collection[0].trade, 2, 'clamped up to qty');
  a.call('setTrade', 'sol-ring', false, -3);
  assert.ok(!('trade' in a.state().collection[0]), 'below 0 is 0, and 0 drops the key');
  a.call('setTrade', 'sol-ring', false, 1);
  a.call('setTrade', 'sol-ring', false, 0);
  assert.ok(!('trade' in a.state().collection[0]), '0 drops the key');
  a.call('setTrade', 'unknown-card', false, 3); // no such entry: nothing happens
  a.call('setTrade', 'sol-ring', true, 3);      // no foil entry either
  assert.equal(a.state().collection.length, 1);
  assert.ok(!('trade' in a.state().collection[0]), 'a missing entry gains no trade key');
});

test('lowering qty clamps trade; the last copy drops the entry and its trade count', () => {
  const a = app();
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 3);
  a.call('setTrade', 'sol-ring', false, 2);
  a.call('removeFrom', 'collection', 'sol-ring', false, 1); // the qty − button path: 3 → 2
  assert.equal(a.state().collection[0].qty, 2);
  assert.equal(a.state().collection[0].trade, 2, 'trade fits the new qty unchanged');
  a.call('removeFrom', 'collection', 'sol-ring', false, 1); // 2 → 1: trade clamps to 1
  assert.equal(a.state().collection[0].qty, 1);
  assert.equal(a.state().collection[0].trade, 1);
  a.call('removeFrom', 'collection', 'sol-ring', false, 1); // the last copy: the entry goes
  assert.deepEqual(json(a.state().collection), []);
});

test('scan undo clamps the trade count along with qty', () => {
  const a = app();
  const c = a.call('cache', card());
  a.state().settings.dest = 'collection';
  a.call('addTo', 'collection', c.id, false, 2);
  a.call('setTrade', c.id, false, 2);
  a.call('addScanned', c);             // qty 3
  a.call('setTrade', c.id, false, 3);  // all three marked
  a.element('button').onclick();       // Undo
  const e = a.state().collection[0];
  assert.equal(e.qty, 2);
  assert.equal(e.trade, 2, 'undo lowers qty, trade clamps with it');
  assert.equal(a.state().recent.length, 0);
});

test('tradeOnly filters the list to trade entries and swaps in the trade stat tiles', () => {
  const a = app();
  a.call('cache', card());
  a.call('cache', card('island', { name: 'Island', oracle_id: 'island-oracle', prices: { usd: '0.25', usd_foil: '0.50' } }));
  a.call('addTo', 'collection', 'sol-ring', false, 2);
  a.call('addTo', 'collection', 'sol-ring', true, 1);
  a.call('addTo', 'collection', 'island', false, 4);
  a.call('setTrade', 'sol-ring', false, 1);
  a.call('setTrade', 'sol-ring', true, 1);
  const ids = () => [...a.element('#collList').innerHTML.matchAll(/data-id="([^"]+)"/g)].map((m) => m[1]);
  a.call('renderCollection');
  assert.match(a.element('#collStats').innerHTML, /Total value/, 'usual tiles with the toggle off');
  assert.ok(a.element('#tradeCopy').classList.contains('hidden'), 'share buttons hidden');
  assert.deepEqual(ids(), ['island', 'sol-ring', 'sol-ring']); // recent sort: newest first
  a.state().settings.tradeOnly = true;
  a.call('renderCollection');
  assert.deepEqual(ids(), ['sol-ring', 'sol-ring'], 'only entries with trade > 0');
  assert.ok(!a.element('#tradeCopy').classList.contains('hidden') && !a.element('#tradeCsv').classList.contains('hidden'));
  const stats = a.element('#collStats').innerHTML;
  assert.match(stats, /Trade value/);
  // 1 normal ($2.50) + 1 foil ($5.00): $7.50, 2 copies, 1 identity
  assert.match(stats, /<b>\$7\.50<\/b><span>Trade value/);
  assert.match(stats, /<b>2<\/b><span>For trade/);
  assert.match(stats, /<b>1<\/b><span>Unique/);
  // the filter still applies in trade view
  a.element('#collFilter').value = 'island';
  a.call('renderCollection');
  // review: cards ARE marked for trade, the filter just hides them
  assert.match(a.element('#collList').innerHTML, /Nothing matches\./);
  a.element('#collFilter').value = 'sol';
  a.call('renderCollection');
  assert.deepEqual(ids(), ['sol-ring', 'sol-ring']);
});

test('tradeOnly with nothing marked shows the trade empty state, and off restores the list', () => {
  const a = app();
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 2);
  a.state().settings.tradeOnly = true;
  a.call('renderCollection');
  assert.match(a.element('#collList').innerHTML, /Nothing marked for trade yet\. Open a card you own and set how many to trade\./);
  a.state().settings.tradeOnly = false;
  a.call('renderCollection');
  assert.match(a.element('#collList').innerHTML, /data-id="sol-ring"/);
});

test('the For-trade-only toggle saves the setting, re-renders and stays in sync', () => {
  const a = app();
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 2);
  a.call('setTrade', 'sol-ring', false, 1);
  a.element('#tradeOnly').checked = true;
  a.element('#tradeOnly').onchange({ target: { checked: true } });
  assert.ok(a.state().settings.tradeOnly);
  a.flush();
  assert.equal(JSON.parse(a.stored.get(storageKey)).settings.tradeOnly, true, 'the setting persists');
  assert.match(a.element('#collStats').innerHTML, /For trade/, 'the tiles re-render');
  a.element('#tradeOnly').onchange({ target: { checked: false } });
  assert.ok(!a.state().settings.tradeOnly);
  assert.match(a.element('#collStats').innerHTML, /Total value/);
  // a restored state syncs the checkbox on the next render, like #searchOwned
  a.state().settings.tradeOnly = true;
  a.call('renderAll');
  assert.equal(a.element('#tradeOnly').checked, true);
});

test('the trade value tile keeps the price-change line, computed from trade copies', () => {
  const a = app();
  a.call('cache', card('up', { oracle_id: 'up-oracle', name: 'Up', prices: { usd: '2.50', usd_foil: '5.00' } }));
  a.call('cache', card('up', { oracle_id: 'up-oracle', name: 'Up', prices: { usd: '3.50', usd_foil: '5.00' } })); // +1.00 normal
  a.call('addTo', 'collection', 'up', false, 3);
  a.call('setTrade', 'up', false, 2);
  a.state().settings.tradeOnly = true;
  a.call('renderCollection');
  // 2 trade copies × +1.00 = +2.00, not the 3 owned copies' +3.00
  assert.match(a.element('#collStats').innerHTML, /<span class="chg up">▲ \$2\.00<\/span>/);
  assert.match(a.element('#collStats').innerHTML, /Trade value/);
});

test('collection rows badge the trade count by the card name', () => {
  const a = app();
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 2);
  a.call('addTo', 'collection', 'sol-ring', true, 1);
  a.call('setTrade', 'sol-ring', true, 1);
  a.call('renderCollection');
  const html = a.element('#collList').innerHTML;
  // review: a badge on the name line, since the grey set line is truncated on phones and hid it
  assert.match(html, /<div class="n">Sol Ring<span class="badge foil">FOIL<\/span> <span class="badge trade" title="1 for trade">⇄ 1<\/span><\/div>/, 'the marked entry is badged');
  assert.equal((html.match(/class="badge trade"/g) || []).length, 1, 'the unmarked entry is not');
});

test('the card popup stepper marks copies for trade without closing the popup', async () => {
  const num = () => ({ textContent: '' });
  const normal = num(), foil = num();
  // release 19: rows are numbered copies (data-i into copiesOf: the normal copy first, then the foil one)
  const step = (trade, f, n) => ({ dataset: { trade: String(trade), i: f ? '1' : '0' }, parentElement: { querySelector: () => n } });
  const buttons = [step(-1, false, normal), step(1, false, normal), step(-1, true, foil), step(1, true, foil)];
  const a = app({ route: () => ok(card()), all: { '#copiesBlock [data-trade]': buttons } });
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 2);
  a.call('addTo', 'collection', 'sol-ring', true, 1);
  await a.call('openCard', 'sol-ring');
  const modal = () => a.element('#modalBody').innerHTML;
  assert.match(modal(), /Your copies/);
  assert.match(modal(), /For trade/);
  assert.ok(modal().includes('own 2') && modal().includes('own 1'), 'one row per owned copy');
  assert.ok(modal().includes('data-trade="-1"') && modal().includes('data-trade="1"'), 'a −/+ stepper per row');
  const entry = (f) => a.state().collection.find((e) => !!e.foil === f);
  buttons[1].onclick(); // + normal → 1
  assert.equal(entry(false).trade, 1);
  assert.equal(normal.textContent, 1, 'the number updates in place');
  assert.match(modal(), /<h2>Sol Ring<\/h2>/, 'the popup stays open');
  assert.match(a.element('#collList').innerHTML, /title="1 for trade">⇄ 1</, 'renderAll refreshed the list behind it');
  buttons[1].onclick(); // + normal → 2
  buttons[1].onclick(); // + normal → clamped at qty 2
  assert.equal(entry(false).trade, 2);
  buttons[0].onclick(); // − normal → 1
  buttons[0].onclick(); // − normal → 0: key dropped
  assert.ok(!('trade' in entry(false)));
  buttons[3].onclick(); // + foil → 1
  buttons[3].onclick(); // + foil → clamped at qty 1
  assert.equal(entry(true).trade, 1);
  buttons[2].onclick(); // − foil → 0
  assert.ok(!('trade' in entry(true)));
});

test('a printing you do not own shows no For-trade block in the popup', async () => {
  const a = app({ route: (url) => ok(url.pathname === '/cards/other' ? card('other') : card()) });
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 1);
  await a.call('openCard', 'other'); // same card, different (unowned) printing
  assert.match(a.element('#modalBody').innerHTML, /<h2>Sol Ring<\/h2>/);
  assert.ok(!a.element('#modalBody').innerHTML.includes('For trade'), 'no empty block');
  assert.ok(!a.element('#modalBody').innerHTML.includes('data-trade'));
});

test('tradeText and the trade CSV put one line per trade entry, Count = trade', () => {
  const a = app();
  a.call('cache', card('signet', { name: 'Arcane Signet', oracle_id: 'signet-oracle', prices: { usd: '2.25', usd_foil: '4.00' } }));
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', true, 2);
  a.call('addTo', 'collection', 'signet', false, 3);
  a.call('setTrade', 'sol-ring', true, 1);
  a.call('setTrade', 'signet', false, 2);
  assert.equal(a.call('tradeText'), '2 Arcane Signet (C21) 263\n1 Sol Ring (C21) 263 *F*\n\nTotal: $9.50');
  // the button maps entries the same way: Count is the trade count, columns unchanged
  const csv = a.call('toCsv', a.call('tradeEntries').map((e) => ({ cardId: e.cardId, foil: e.foil, qty: e.trade })));
  const [head, signetRow, solRow] = csv.split('\r\n');
  assert.equal(head, 'Count,Name,Edition,Set Code,Collector Number,Foil,Board,Rarity,Type,Price (USD),Total (USD),Scryfall ID,Condition,Language');
  assert.equal(signetRow, '2,Arcane Signet,Commander 2021,C21,263,,,uncommon,Artifact,2.25,4.50,signet,,');
  assert.equal(solRow, '1,Sol Ring,Commander 2021,C21,263,foil,,uncommon,Artifact,5.00,5.00,sol-ring,,');
  // the full collection CSV is unchanged: Count is owned qty, no trade column
  const [, foilRow, plainRow] = a.call('toCsv', a.state().collection).split('\r\n');
  // a collection copy's condition and language ride along (release 19)
  assert.equal(foilRow, '2,Sol Ring,Commander 2021,C21,263,foil,,uncommon,Artifact,5.00,10.00,sol-ring,NM,English');
  assert.equal(plainRow, '3,Arcane Signet,Commander 2021,C21,263,,,uncommon,Artifact,2.25,6.75,signet,NM,English');
  // the trade CSV button keeps each copy's condition and language too
  a.eval('__saved = null; downloadCsv = (name, entries) => { __saved = toCsv(entries); }');
  a.element('#tradeCsv').onclick();
  assert.match(a.eval('__saved').split('\r\n')[1], /,signet,NM,English$/);
});

// ---------------------------------------------------------------- collection filters and sorts (release 18)
test('matchesCollFilters: each filter on its own, blank and non-number price bounds', () => {
  const a = app();
  const F = (o = {}) => ({ colors: [], type: '', rarity: '', set: '', finish: '', min: '', max: '', ...o });
  const entry = (foil = false) => ({ cardId: 'any', foil, qty: 1 });
  const base = {
    name: 'Cinder', type: 'Creature — Elemental', rarity: 'rare', set: 'znr', set_name: 'Zendikar Rising',
    colors: ['R'], cmc: 3, prices: { usd: '2.50', usd_foil: '5.00' },
  };
  const m = (card2 = {}, f = {}, e) => a.call('matchesCollFilters', e ?? entry(), { ...base, ...card2 }, F(f));
  assert.equal(m(), true, 'nothing set: everything matches');
  // colors: any-of, C = colorless, M = two or more colors
  assert.equal(m({}, { colors: ['R'] }), true);
  assert.equal(m({}, { colors: ['W'] }), false);
  assert.equal(m({}, { colors: ['W', 'U', 'R'] }), true, 'any selected chip is enough');
  assert.equal(m({ colors: [] }, { colors: ['C'] }), true);
  assert.equal(m({}, { colors: ['C'] }), false, 'a colored card is not colorless');
  assert.equal(m({ colors: ['W', 'B'] }, { colors: ['M'] }), true);
  assert.equal(m({ colors: ['W'] }, { colors: ['M'] }), false, 'one color is not multi');
  // type: the front face of an "A // B" card
  assert.equal(m({}, { type: 'Creature' }), true);
  assert.equal(m({}, { type: 'Instant' }), false);
  assert.equal(m({ type: 'Instant // Sorcery' }, { type: 'Instant' }), true, 'the front face matches');
  assert.equal(m({ type: 'Creature // Instant' }, { type: 'Instant' }), false, 'the back face does not');
  // rarity: other = everything past the four (special, bonus)
  assert.equal(m({}, { rarity: 'rare' }), true);
  assert.equal(m({}, { rarity: 'common' }), false);
  assert.equal(m({ rarity: 'special' }, { rarity: 'other' }), true);
  assert.equal(m({ rarity: 'bonus' }, { rarity: 'other' }), true);
  assert.equal(m({ rarity: 'special' }, { rarity: 'rare' }), false);
  // set
  assert.equal(m({}, { set: 'znr' }), true);
  assert.equal(m({}, { set: 'c21' }), false);
  // finish: which entry copies are
  assert.equal(m({}, { finish: 'normal' }), true);
  assert.equal(m({}, { finish: 'normal' }, entry(true)), false);
  assert.equal(m({}, { finish: 'foil' }, entry(true)), true);
  assert.equal(m({}, { finish: 'foil' }, entry(false)), false);
  // min/max: the entry's unit price, a foil entry at its foil price
  assert.equal(m({}, { min: '3' }, entry(true)), true);
  assert.equal(m({}, { min: '3' }), false, 'the normal copy is $2.50');
  assert.equal(m({}, { max: '3' }), true);
  assert.equal(m({}, { max: '3' }, entry(true)), false, 'the foil copy is $5.00');
  assert.equal(m({}, { min: '', max: '' }, entry(true)), true, 'blank bounds are no limit');
  assert.equal(m({}, { min: 'cheap' }, entry(true)), true, 'a non-number bound is ignored');
  // combined: every set filter must pass
  assert.equal(m({}, { colors: ['R'], type: 'Creature', rarity: 'rare', set: 'znr', finish: '', min: '1', max: '10' }), true);
  assert.equal(m({}, { colors: ['R'], type: 'Creature', rarity: 'rare', set: 'znr', finish: 'foil' }), false, 'the entry is not foil');
  assert.equal(m({ colors: ['G'] }, { colors: ['R'], type: 'Creature' }), false);
});

test('activeFilterCount: the seven filters, the color chips counted once', () => {
  const a = app();
  const F = (o = {}) => ({ colors: [], type: '', rarity: '', set: '', finish: '', min: '', max: '', ...o });
  assert.equal(a.call('activeFilterCount', F()), 0);
  assert.equal(a.call('activeFilterCount', F({ colors: ['W', 'R'] })), 1, 'any number of chips is one filter');
  assert.equal(a.call('activeFilterCount', F({ min: '1', max: '9' })), 2);
  assert.equal(a.call('activeFilterCount', F({ colors: ['C'], type: 'Land' })), 2);
  assert.equal(a.call('activeFilterCount', F({ type: 'Creature', rarity: 'rare', set: 'znr', finish: 'foil', min: '1', max: '9' })), 6);
  assert.equal(a.call('activeFilterCount', F({ min: ' ' })), 0, 'only real values count');
  // the live panel state
  assert.equal(a.call('activeFilterCount'), 0);
  a.eval('collFilters.colors = ["U"]; collFilters.rarity = "mythic"');
  assert.equal(a.call('activeFilterCount'), 2);
  a.eval('collFilters.colors = []; collFilters.rarity = ""');
  assert.equal(a.call('activeFilterCount'), 0);
});

test('renderCollection: filters pick the rows, a summary counts them, the text box finds sets', () => {
  const a = app();
  a.call('cache', card()); // Sol Ring: uncommon Artifact, c21 / Commander 2021, colorless, $2.50 / $5.00
  a.call('cache', card('elf', { name: 'Llanowar Elves', oracle_id: 'elf-oracle', type_line: 'Creature — Elf Druid', color_identity: ['G'], cmc: 1, set: 'ust', set_name: 'Unstable', prices: { usd: '0.50', usd_foil: '1.00' } }));
  a.call('addTo', 'collection', 'sol-ring', false, 2);
  a.call('addTo', 'collection', 'elf', false, 4);
  const ids = () => [...a.element('#collList').innerHTML.matchAll(/data-id="([^"]+)"/g)].map((m) => m[1]);
  a.call('renderCollection');
  assert.deepEqual(ids(), ['elf', 'sol-ring']); // recent: added last first
  assert.ok(a.element('#collShown').classList.contains('hidden'), 'no summary when nothing filters');
  assert.match(a.element('#collStats').innerHTML, /<b>\$7\.00<\/b><span>Total value/, 'the stats header stays the whole collection');
  // a type filter on the front face
  a.eval('collFilters.type = "Creature"');
  a.call('renderCollection');
  assert.deepEqual(ids(), ['elf']);
  // review (CodeRabbit): copies, not rows — four Elves of six cards
  assert.equal(a.element('#collShown').textContent, 'Showing 4 of 6 · $2.00', 'copies, then the value of the shown copies');
  assert.ok(!a.element('#collShown').classList.contains('hidden'));
  assert.match(a.element('#collStats').innerHTML, /<b>\$7\.00<\/b><span>Total value/, 'stats still the whole collection while filtered');
  // the text box also matches the set code and the set name
  a.eval('collFilters.type = ""');
  a.element('#collFilter').value = 'ust';
  a.call('renderCollection');
  assert.deepEqual(ids(), ['elf'], 'the set code matches');
  a.element('#collFilter').value = 'commander';
  a.call('renderCollection');
  assert.deepEqual(ids(), ['sol-ring'], 'the set name matches');
  // nothing matches: the empty row, with the summary
  a.element('#collFilter').value = 'zzz';
  a.call('renderCollection');
  assert.match(a.element('#collList').innerHTML, /Nothing matches\./);
  assert.equal(a.element('#collShown').textContent, 'Showing 0 of 6 · $0.00');
  assert.ok(!a.element('#collShown').classList.contains('hidden'));
  a.element('#collFilter').value = '';
  a.call('renderCollection');
  assert.ok(a.element('#collShown').classList.contains('hidden'), 'hidden again once nothing filters');
  // a re-render of everything (scan, add, remove, import, restore) keeps the current filters
  a.eval('collFilters.colors = ["C"]');
  a.call('renderAll');
  assert.deepEqual(ids(), ['sol-ring']);
  a.eval('collFilters.colors = []');
  // filters are session state: nothing about them is saved
  a.eval('collFilters.colors = ["C"]; collFilters.min = "1"');
  a.call('renderCollection');
  a.flush();
  const data = JSON.parse(a.stored.get(storageKey));
  assert.equal(data.schema, 2);
  assert.ok(!('filters' in data) && !('filters' in data.settings), 'no filter keys are saved');
  assert.deepEqual(json(a.state().settings), { dest: 'none', sound: true, exact: true, searchOwned: false, tradeOnly: false, oldCards: false, alsoCollection: false, cond: 'NM', lang: 'en', backupAt: 0, backupSig: '', backupSnooze: 0, camId: '', camLabel: '', jig: false, jigCamId: '', jigCamLabel: '', guide: 92 });
  a.eval('collFilters.colors = []; collFilters.min = ""');
});

test('the Filters panel: open it, chips toggle aria-pressed, Clear resets, the button counts', () => {
  const all = {}; // the harness's $$ reads here: fake chips for the panel
  const a = app({ all });
  a.call('cache', card());
  a.call('cache', card('elf', { name: 'Llanowar Elves', oracle_id: 'elf-oracle', type_line: 'Creature — Elf Druid', color_identity: ['G'], cmc: 1, prices: { usd: '0.50', usd_foil: '1.00' } }));
  a.call('addTo', 'collection', 'sol-ring', false, 2); // $2.50 each
  a.call('addTo', 'collection', 'sol-ring', true, 1);  // $5.00 each
  a.call('addTo', 'collection', 'elf', false, 4);      // $0.50 each
  const btn = a.element('#collFiltersBtn'), panel = a.element('#collFilters');
  const aria = {}; // setAttribute recorder: the button's aria-expanded
  btn.setAttribute = (name, v) => { aria[name] = v; };
  const chips = {};
  for (const k of ['W', 'U', 'B', 'R', 'G', 'C', 'M']) {
    const el = a.element('#chip-' + k);
    el.dataset = { color: k };
    el.setAttribute = (name, v) => { if (name === 'aria-pressed') el.pressed = v; };
    chips[k] = el;
  }
  all['#collFilters [data-color]'] = ['W', 'U', 'B', 'R', 'G', 'C', 'M'].map((k) => chips[k]);
  const ids = () => [...a.element('#collList').innerHTML.matchAll(/data-id="([^"]+)"/g)].map((m) => m[1]);
  const foils = () => (a.element('#collList').innerHTML.match(/data-foil="1"/g) || []).length;

  panel.classList.add('hidden'); // like the real #collFilters in index.html
  assert.ok(panel.classList.contains('hidden'), 'the panel starts closed');
  btn.onclick(); // open + build
  assert.ok(!panel.classList.contains('hidden'));
  assert.equal(aria['aria-expanded'], 'true');
  assert.equal(btn.textContent, 'Filters');
  assert.equal((panel.innerHTML.match(/data-color=/g) || []).length, 7, 'seven color chips');
  for (const id of ['#fType', '#fRarity', '#fSet', '#fFinish', '#fMin', '#fMax', '#fClear']) assert.ok(panel.innerHTML.includes(`id="${id.slice(1)}"`), id);
  assert.ok(panel.innerHTML.includes('value="c21"'), 'the collection\'s sets are listed');
  assert.ok(panel.innerHTML.includes('placeholder="Min $"') && panel.innerHTML.includes('placeholder="Max $"'));

  chips.M.onclick(); // multi: nothing owned is multicolor
  assert.equal(chips.M.pressed, 'true');
  assert.ok(chips.M.classList.contains('on'));
  assert.deepEqual(json(a.eval('collFilters.colors')), ['M']);
  assert.deepEqual(ids(), []);
  assert.match(a.element('#collList').innerHTML, /Nothing matches\./);
  assert.equal(btn.textContent, 'Filters (1)');
  chips.M.onclick(); // off again
  assert.equal(chips.M.pressed, 'false');
  assert.equal(btn.textContent, 'Filters');
  assert.deepEqual(ids(), ['elf', 'sol-ring', 'sol-ring']);

  chips.C.onclick(); // colorless: both Sol Ring entries
  assert.deepEqual(ids(), ['sol-ring', 'sol-ring']);
  assert.equal(a.element('#collShown').textContent, 'Showing 3 of 7 · $10.00', '2× $2.50 + 1× $5.00 (copies, not rows)');
  assert.ok(!a.element('#collShown').classList.contains('hidden'));
  a.element('#fRarity').onchange({ target: { value: 'uncommon' } });
  assert.equal(btn.textContent, 'Filters (2)');
  a.element('#fFinish').onchange({ target: { value: 'foil' } }); // the foil copy only
  assert.deepEqual(ids(), ['sol-ring']);
  assert.equal(foils(), 1);
  assert.equal(btn.textContent, 'Filters (3)');
  a.element('#fMin').oninput({ target: { value: '4' } }); // $5.00 foil in range
  assert.deepEqual(ids(), ['sol-ring']);
  assert.equal(btn.textContent, 'Filters (4)');
  a.element('#fMax').oninput({ target: { value: '3' } }); // empty range: $5.00 drops out
  assert.deepEqual(ids(), []);
  assert.match(a.element('#collList').innerHTML, /Nothing matches\./);
  a.element('#fMin').oninput({ target: { value: '1' } });
  assert.deepEqual(ids(), [], 'still nothing: the colorless Sol Rings are not foil, the elf is not colorless');
  assert.equal(btn.textContent, 'Filters (5)');

  a.element('#fClear').onclick();
  assert.equal(a.eval('JSON.stringify(collFilters)'), JSON.stringify({ colors: [], type: '', rarity: '', set: '', finish: '', cond: '', lang: '', min: '', max: '' }));
  assert.equal(btn.textContent, 'Filters');
  assert.deepEqual(ids(), ['elf', 'sol-ring', 'sol-ring']);
  assert.equal(foils(), 1, 'both finishes are back');

  btn.onclick(); // close
  assert.ok(panel.classList.contains('hidden'));
  assert.equal(aria['aria-expanded'], 'false');
});

test('the Set select lists every set in the collection, and keeps a chosen set that left it', () => {
  const a = app();
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 1);
  a.call('renderCollFilters');
  assert.ok(a.element('#collFilters').innerHTML.includes('value="c21"'), 'the collection\'s set is an option');
  // choose a set, then the entry leaves the collection: the option stays until cleared
  a.eval('collFilters.set = "znr"');
  a.call('renderCollFilters');
  const html = a.element('#collFilters').innerHTML;
  assert.ok(html.includes('value="znr" selected'), 'the chosen set is still listed and selected');
  a.call('renderCollection');
  assert.match(a.element('#collList').innerHTML, /Nothing matches\./, 'the gone set filters everything out, no silent change');
  a.element('#fClear').onclick();
  assert.equal(a.eval('collFilters.set'), '');
  assert.ok(!a.element('#collFilters').innerHTML.includes('value="znr"'), 'clearing drops the gone set');
  a.call('renderCollection');
  assert.match(a.element('#collList').innerHTML, /data-id="sol-ring"/);
});

test('the new sorts: rarity, color, mana value and quantity', () => {
  const a = app();
  const add = (id2, name, o = {}) => {
    a.call('cache', card(id2, { name, oracle_id: id2 + '-oracle', prices: { usd: '1.00', usd_foil: '2.00' }, ...o }));
    a.call('addTo', 'collection', id2, false, o.qty ?? 1);
  };
  add('mythic', 'Angry', { rarity: 'mythic', color_identity: ['R'], cmc: 3 });
  add('rare', 'Boss', { rarity: 'rare', color_identity: ['W'], cmc: 2, qty: 2 });
  add('unc', 'Creature X', { rarity: 'uncommon', color_identity: ['U'], cmc: 1, qty: 3 });
  add('common', 'Ape', { rarity: 'common', color_identity: ['G'], cmc: 4, qty: 4 });
  add('special', 'Old', { rarity: 'special', color_identity: [], cmc: 7, qty: 2 });
  add('multi', 'Zebra', { rarity: 'common', color_identity: ['W', 'B'], cmc: 5 });
  const order = () => [...a.element('#collList').innerHTML.matchAll(/data-id="([^"]+)"/g)].map((m) => m[1]);
  a.element('#collSort').value = 'rarity';
  a.call('renderCollection');
  assert.deepEqual(order(), ['mythic', 'rare', 'unc', 'common', 'multi', 'special'], 'mythic → rare → uncommon → common (ties by name) → other');
  a.element('#collSort').value = 'color';
  a.call('renderCollection');
  assert.deepEqual(order(), ['rare', 'unc', 'mythic', 'common', 'multi', 'special'], 'W U B R G, then multicolor, then colorless');
  a.element('#collSort').value = 'cmc';
  a.call('renderCollection');
  assert.deepEqual(order(), ['unc', 'rare', 'mythic', 'common', 'multi', 'special'], 'mana value low to high, ties by name');
  a.element('#collSort').value = 'qty';
  a.call('renderCollection');
  assert.deepEqual(order(), ['common', 'unc', 'rare', 'special', 'mythic', 'multi'], 'most copies first, ties by name');
});

test('#tradeCopy copies the trade list as text', async () => {
  const a = app();
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 2);
  a.call('setTrade', 'sol-ring', false, 2);
  a.eval('navigator.clipboard = { writeText: async (t) => { __copied = t; } }');
  a.element('#tradeCopy').onclick();
  assert.equal(a.eval('__copied'), '2 Sol Ring (C21) 263\n\nTotal: $5.00');
});

test('copies marked for trade still count as owned everywhere', () => {
  const a = app();
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 2);
  a.call('setTrade', 'sol-ring', false, 2); // every copy marked
  assert.equal(a.call('ownedCount', 'sol-ring-oracle'), 2);
  assert.equal(a.call('collectionTotals').cards, 2);
  const d = a.call('createDeck', 'Wants');
  a.call('addTo', d.id, 'sol-ring', false, 2);
  assert.deepEqual(json(a.call('shoppingList', d)), [], 'the shopping list sees them as owned');
  a.call('showShoppingList', d);
  assert.match(a.element('#modalBody').innerHTML, /You own every card in this deck/);
});

test('a legacy save with no trade and no tradeOnly loads, renders and saves without trade keys', () => {
  const legacy = JSON.stringify(saved({
    cards: { 'sol-ring': { id: 'sol-ring', name: 'Sol Ring', oracle_id: 'sol-ring-oracle', set: 'c21', cn: '263', prices: { usd: '2.50', usd_foil: '5.00' }, updated: 1 } },
    collection: [{ cardId: 'sol-ring', qty: 2, foil: false, added: 1 }],
    decks: [{ id: 'deck', name: 'Old deck', format: 'commander', created: 1, cards: [{ cardId: 'sol-ring', qty: 1, foil: false, board: 'main' }] }],
    recent: [{ cardId: 'sol-ring', foil: false, t: 1 }],
  }));
  const a = app({ raw: legacy });
  assert.equal(a.state().schema, 2);
  assert.ok(!a.state().settings.tradeOnly, 'tradeOnly defaults off');
  a.call('renderAll');
  assert.match(a.element('#collStats').innerHTML, /Total value/);
  assert.ok(a.element('#tradeCopy').classList.contains('hidden'), 'the trade buttons stay hidden');
  a.call('addTo', 'collection', 'sol-ring', false, 1);
  a.flush();
  const data = JSON.parse(a.stored.get(storageKey));
  assert.equal(data.schema, 2);
  // release 19's migration gives the old copy a condition and language (Near Mint, English)
  assert.deepEqual(data.collection, [{ cardId: 'sol-ring', qty: 3, foil: false, added: 1, cond: 'NM', lang: 'en' }]);
  assert.ok(!('trade' in data.collection[0]), 'no trade key appears on old entries');
  // a save that already has trade and tradeOnly loads and works (additive fields, same schema)
  const b = app({ raw: JSON.stringify(saved({
    cards: { 'sol-ring': { id: 'sol-ring', name: 'Sol Ring', oracle_id: 'sol-ring-oracle', set: 'c21', cn: '263', prices: { usd: '2.50', usd_foil: '5.00' }, updated: 1 } },
    collection: [{ cardId: 'sol-ring', qty: 2, foil: false, added: 1, trade: 2 }],
    settings: { dest: 'none', sound: true, exact: true, searchOwned: false, tradeOnly: true },
  })) });
  assert.equal(b.state().collection[0].trade, 2);
  assert.ok(b.state().settings.tradeOnly);
  b.call('renderAll');
  assert.equal(b.element('#tradeOnly').checked, true);
  assert.match(b.element('#collStats').innerHTML, /Trade value/);
  assert.match(b.element('#collStats').innerHTML, /<b>\$5\.00<\/b>/, '2 × $2.50 marked for trade');
});

// ---------------------------------------------------------------- review scans (release 14)
const otherPrinting = (id = 'sol-cmm', set = 'cmm', setName = 'Commander Masters', cn = '1080') =>
  card(id, { set, set_name: setName, collector_number: cn });

test('removeFrom says whether a copy came out', () => {
  const a = app();
  a.call('cache', card());
  const d = a.call('createDeck', 'Burn');
  a.call('addTo', 'collection', 'sol-ring', false, 2);
  assert.equal(a.call('removeFrom', 'collection', 'sol-ring', false), true, 'one of two copies came out');
  assert.equal(a.state().collection[0].qty, 1);
  assert.equal(a.call('removeFrom', 'collection', 'sol-ring', true), false, 'no foil copy to remove');
  assert.equal(a.call('removeFrom', 'missing-deck', 'sol-ring', false), false, 'no such deck');
  a.call('addTo', d.id, 'sol-ring', false);
  assert.equal(a.call('removeFrom', d.id, 'sol-ring', false), true);
  assert.equal(a.call('removeFrom', d.id, 'sol-ring', false), false, 'the last copy left with its entry');
  assert.equal(d.cards.length, 0);
});

test('changeScan swaps a deck scan to another printing without changing quantities', () => {
  const a = app();
  a.call('cache', card());
  a.call('cache', otherPrinting());
  const d = a.call('createDeck', 'Burn');
  a.state().settings.dest = d.id;
  a.call('addScanned', a.state().cards['sol-ring']);
  a.call('addScanned', a.state().cards['sol-ring']);
  assert.equal(d.cards[0].qty, 2, 'two scanned copies of one printing');
  assert.equal(a.call('changeScan', a.state().recent[0], { cardId: 'sol-cmm' }), 'moved');
  assert.deepEqual(untimed(d.cards).sort((x, y) => x.cardId.localeCompare(y.cardId)), [
    { cardId: 'sol-cmm', foil: false, qty: 1, board: 'main' },
    { cardId: 'sol-ring', foil: false, qty: 1, board: 'main' },
  ], 'old copy out, new copy in');
  assert.equal(d.cards.reduce((s, e) => s + e.qty, 0), 2, 'the deck still holds two copies');
  assert.equal(a.state().recent[0].cardId, 'sol-cmm', 'the recent entry points at the new printing');
  assert.equal(a.state().recent[0].dest, d.id, 'the destination is untouched');
});

test('changeScan toggles the finish, and with alsoColl the collection copy follows', () => {
  const a = app();
  a.call('cache', card('sol-ring', { finishes: ['nonfoil', 'foil'] })); // the real Sol Ring comes in foil
  const d = a.call('createDeck', 'Burn');
  a.state().settings.alsoCollection = true;
  a.state().settings.dest = d.id;
  a.call('addScanned', a.state().cards['sol-ring']);
  assert.deepEqual([d.cards.length, a.state().collection.length], [1, 1]);
  assert.equal(a.call('changeScan', a.state().recent[0], { foil: true }), 'moved');
  assert.deepEqual(untimed(d.cards), [{ cardId: 'sol-ring', foil: true, qty: 1, board: 'main' }]);
  assert.deepEqual(json(a.state().collection).map(({ cardId, foil, qty }) => ({ cardId, foil, qty })),
    [{ cardId: 'sol-ring', foil: true, qty: 1 }], 'the collection copy is the foil one now');
  assert.equal(a.state().recent[0].foil, true);
});

test('a scan saved nowhere (dest none) changes only its recent entry', () => {
  const a = app();
  a.call('cache', card());
  a.call('cache', otherPrinting());
  const entry = { cardId: 'sol-ring', foil: false, t: 2, dest: 'none' };
  a.state().recent.push(entry);
  assert.equal(a.call('changeScan', entry, { cardId: 'sol-cmm' }), 'moved');
  assert.equal(entry.cardId, 'sol-cmm', 'the entry now points at the new printing');
  assert.equal(a.state().collection.length, 0, 'nothing was added anywhere');
  assert.equal(a.state().decks.length, 0, 'no deck grew a copy either');
});

test('a card already removed from its deck changes in recent scans only, and nothing is added', () => {
  const a = app();
  a.call('cache', card());
  a.call('cache', otherPrinting());
  const d = a.call('createDeck', 'Burn');
  const entry = { cardId: 'sol-ring', foil: false, t: 2, dest: d.id, alsoColl: true };
  a.state().recent.push(entry);
  a.call('addTo', d.id, 'sol-ring', false);
  a.call('addTo', 'collection', 'sol-ring', false, 5);
  a.call('removeFrom', d.id, 'sol-ring', false); // the user already took the deck copy back out
  // review (Sonnet): the collection copy did swap, so this is partial (the toast names what changed), not recent-only
  assert.equal(a.call('changeScan', entry, { cardId: 'sol-cmm' }), 'partial-deck');
  assert.equal(d.cards.length, 0, 'no copy was added to the deck');
  // the scan's own collection copy still swaps: one out, one in; the other four stay Sol Ring
  assert.deepEqual(json(a.state().collection).map(({ cardId, foil, qty }) => ({ cardId, foil, qty })), [
    { cardId: 'sol-ring', foil: false, qty: 4 },
    { cardId: 'sol-cmm', foil: false, qty: 1 },
  ]);
  assert.equal(entry.cardId, 'sol-cmm');
  // and a deck that was deleted altogether is no reason to add anything either
  const gone = { cardId: 'sol-ring', foil: false, t: 3, dest: 'deleted-deck' };
  a.state().recent.unshift(gone);
  assert.equal(a.call('changeScan', gone, { cardId: 'sol-cmm' }), 'recent-only');
  assert.equal(a.state().decks[0].cards.length, 0);
});

test('review (Sonnet): a scan added while Review is open does not shift a row\'s buttons onto another card', () => {
  // the drawn list's row 0 Remove button (the harness hands openScanReview this fake button)
  const btn = { dataset: { i: '0' } };
  const a = app({ all: { '[data-rev-remove]': [btn], '[data-rev-foil]': [], '[data-rev-print]': [] } });
  a.call('cache', card());
  a.call('cache', card('opt', { name: 'Opt', oracle_id: 'opt-oracle' }));
  const d = a.call('createDeck', 'Burn');
  a.state().settings.dest = d.id;
  a.call('addScanned', a.state().cards['sol-ring']);
  a.call('openScanReview'); // row 0 = Sol Ring
  // auto-scan adds Opt at the front of recent while the list is open (state.recent[0] is now Opt)
  a.call('addScanned', a.state().cards.opt);
  btn.onclick(); // Remove on the Sol Ring row, as drawn
  assert.deepEqual(json(d.cards.map((e) => e.cardId)), ['opt'], 'Sol Ring was removed, not Opt');
});

test('review (Sonnet): changeScan and undoScan ignore an entry that was already undone', () => {
  const a = app();
  a.call('cache', card('sol-ring', { finishes: ['nonfoil', 'foil'] }));
  const d = a.call('createDeck', 'Burn');
  a.state().settings.dest = d.id;
  a.call('addScanned', a.state().cards['sol-ring']);
  a.call('addTo', d.id, 'sol-ring', false, 2); // two more copies from elsewhere
  const entry = a.state().recent[0];
  a.call('undoScan', entry);
  assert.equal(d.cards[0].qty, 2);
  assert.equal(a.call('changeScan', entry, { foil: true }), 'gone', 'a picker left open after Undo changes nothing');
  a.call('undoScan', entry); // an old toast's Undo
  assert.equal(d.cards[0].qty, 2, 'no second copy taken');
});

test('review (Sonnet): picking a printing with no foil finish makes a foil scan normal', () => {
  const a = app();
  a.call('cache', card('sol-ring', { finishes: ['nonfoil', 'foil'] }));
  a.call('cache', card('sol-nf', { finishes: ['nonfoil'] }));
  const entry = { cardId: 'sol-ring', foil: true, t: 1, dest: 'none' };
  a.state().recent.push(entry);
  a.call('changeScan', entry, { cardId: 'sol-nf' });
  assert.equal(entry.foil, false);
});

test('review (CodeRabbit): a foil-only printing makes a normal scan foil, and its Normal button is off', () => {
  const a = app();
  a.call('cache', card('sol-ring', { finishes: ['nonfoil', 'foil'] }));
  a.call('cache', card('sol-foil', { finishes: ['foil'] }));
  const entry = { cardId: 'sol-ring', foil: false, t: 1, dest: 'collection' };
  a.state().recent.push(entry);
  a.call('addTo', 'collection', 'sol-ring', false);
  assert.equal(a.call('changeScan', entry, { cardId: 'sol-foil' }), 'moved');
  assert.equal(entry.foil, true);
  assert.deepEqual(json(a.state().collection).map(({ cardId, foil }) => ({ cardId, foil })), [{ cardId: 'sol-foil', foil: true }]);
  assert.equal(a.call('changeScan', entry, { foil: false }), 'same', 'Normal can\'t make a nonfoil copy of it');
  assert.match(a.call('reviewRowHtml', { entry, i: 0 }), /data-rev-foil data-i="0" disabled>Normal/);
});

test('review (CodeRabbit): a swapped collection copy keeps its trade mark', () => {
  const a = app();
  a.call('cache', card());
  a.call('cache', otherPrinting());
  const entry = { cardId: 'sol-ring', foil: false, t: 1, dest: 'collection' };
  a.state().recent.push(entry);
  a.call('addTo', 'collection', 'sol-ring', false);
  a.call('setTrade', 'sol-ring', false, 1);
  a.call('changeScan', entry, { cardId: 'sol-cmm' });
  assert.deepEqual(json(a.state().collection).map(({ cardId, qty, trade }) => ({ cardId, qty, trade })),
    [{ cardId: 'sol-cmm', qty: 1, trade: 1 }], 'still marked for trade');
  // with more copies left behind, the old entry keeps its trade marks and none are invented
  const b = app();
  b.call('cache', card());
  b.call('cache', otherPrinting());
  const e2 = { cardId: 'sol-ring', foil: false, t: 1, dest: 'collection' };
  b.state().recent.push(e2);
  b.call('addTo', 'collection', 'sol-ring', false, 3);
  b.call('setTrade', 'sol-ring', false, 1);
  b.call('changeScan', e2, { cardId: 'sol-cmm' });
  assert.deepEqual(json(b.state().collection).map(({ cardId, qty, trade }) => ({ cardId, qty, trade })),
    [{ cardId: 'sol-ring', qty: 2, trade: 1 }, { cardId: 'sol-cmm', qty: 1, trade: undefined }]);
});

test('review (CodeRabbit): a destination that lost its copy is never touched again by that scan', () => {
  const a = app();
  a.call('cache', card());
  a.call('cache', otherPrinting());
  const d = a.call('createDeck', 'Burn');
  const entry = { cardId: 'sol-ring', foil: false, t: 1, dest: d.id };
  a.state().recent.push(entry);
  a.call('addTo', d.id, 'sol-cmm', false); // the deck holds the user's own CMM copy, not this scan's Sol Ring
  assert.equal(a.call('changeScan', entry, { cardId: 'sol-cmm' }), 'recent-only');
  assert.equal(entry.destLost, true);
  assert.match(a.call('reviewRowHtml', { entry, i: 0 }), /no longer in Burn/);
  assert.equal(a.call('changeScan', entry, { cardId: 'sol-ring' }), 'recent-only', 'a later change leaves it alone');
  a.call('undoScan', entry);
  assert.deepEqual(json(d.cards).map(({ cardId, qty }) => ({ cardId, qty })), [{ cardId: 'sol-cmm', qty: 1 }],
    'Remove did not take the unrelated copy');
});

test('changeScan with nothing to change returns same and touches nothing', () => {
  const a = app();
  a.call('cache', card());
  const entry = { cardId: 'sol-ring', foil: false, t: 2, dest: 'collection' };
  a.state().recent.push(entry);
  a.call('addTo', 'collection', 'sol-ring', false, 3);
  assert.equal(a.call('changeScan', entry), 'same');
  assert.equal(a.call('changeScan', entry, { cardId: 'sol-ring', foil: false }), 'same');
  assert.equal(a.state().collection[0].qty, 3, 'nothing came in or out');
  assert.equal(a.state().recent.length, 1);
});

test('the Review screen lists cached scans with their destinations and three fix buttons', () => {
  const a = app();
  a.call('cache', card('sol-ring', { finishes: ['nonfoil', 'foil'] }));
  a.call('cache', card('opt', { name: 'Opt', oracle_id: 'opt-oracle', finishes: ['nonfoil'] }));
  const d = a.call('createDeck', 'Burn');
  a.state().recent.push(
    { cardId: 'sol-ring', foil: true, t: 5, dest: d.id, alsoColl: true },
    { cardId: 'opt', foil: false, t: 4, dest: 'collection' },
    { cardId: 'sol-ring', foil: false, t: 3, dest: 'none' },
    { cardId: 'uncached', foil: false, t: 2, dest: 'none' },
  );
  a.element('#recentReviewBtn').onclick();
  const html = a.element('#modalBody').innerHTML;
  assert.match(html, /<h2>Review scans<\/h2>/);
  assert.equal((html.match(/data-rev-remove/g) || []).length, 3, 'one row per cached scan, newest first');
  assert.ok(!html.includes('data-i="3"'), 'an uncached scan has no row');
  assert.match(html, /Sol Ring<span class="badge foil">FOIL<\/span>/, 'the name with its FOIL badge');
  assert.match(html, /C21 #263 · \$5\.00/, 'set, number and the foil price');
  assert.match(html, /→ Burn \+ Collection/, 'deck destination with the collection');
  assert.match(html, /→ Collection/, 'a scan straight into the collection');
  assert.match(html, /#263 · \$2\.50 · not saved/, 'an unsaved scan says so');
  assert.ok(html.includes('data-rev-print') && html.includes('data-rev-foil'));
  assert.match(html, /data-rev-foil data-i="1" disabled/, 'one finish only: the toggle is disabled');
  // the empty state
  const b = app();
  b.element('#recentReviewBtn').onclick();
  assert.match(b.element('#modalBody').innerHTML, /<p class="empty">No recent scans to review\.<\/p>/);
});

test('review: Remove undoes the scan, toasts and re-renders both lists', () => {
  const btn = { dataset: { i: '0' } };
  const a = app({ all: { '[data-rev-remove]': [btn], '[data-rev-foil]': [], '[data-rev-print]': [] } });
  a.call('cache', card());
  const d = a.call('createDeck', 'Burn');
  a.state().settings.dest = d.id;
  a.call('addScanned', a.state().cards['sol-ring']);
  a.call('openScanReview');
  btn.onclick();
  assert.equal(a.state().recent.length, 0, 'the scan is gone from recent');
  assert.equal(d.cards.length, 0, 'and its deck copy went with it');
  assert.match(a.element('#toast').innerHTML, /Removed Sol Ring/);
  assert.match(a.element('#modalBody').innerHTML, /No recent scans to review/, 'the review list re-rendered empty');
  assert.match(a.element('#recentList').innerHTML, /Scanned cards show up here/, 'the Recent scans list behind updated');
});

test('review: the Foil button flips the finish everywhere and comes back to the list', () => {
  const btn = { dataset: { i: '0' } };
  const a = app({ all: { '[data-rev-foil]': [btn], '[data-rev-remove]': [], '[data-rev-print]': [] } });
  a.call('cache', card('sol-ring', { finishes: ['nonfoil', 'foil'] }));
  const d = a.call('createDeck', 'Burn');
  a.state().settings.dest = d.id;
  a.call('addScanned', a.state().cards['sol-ring']);
  a.call('openScanReview');
  btn.onclick();
  assert.equal(a.state().recent[0].foil, true);
  assert.deepEqual(untimed(d.cards), [{ cardId: 'sol-ring', foil: true, qty: 1, board: 'main' }]);
  assert.match(a.element('#toast').innerHTML, /Now foil in Burn/);
  assert.match(a.element('#modalBody').innerHTML, /<h2>Review scans<\/h2>/, 'back on the list');
  assert.match(a.element('#modalBody').innerHTML, />Normal</, 'the button offers to switch back');
});

test('review: the entry index is looked up again when tapped, so a stale one does nothing', () => {
  const btn = { dataset: { i: '1' } }; // the second row's button; stale once that row is removed
  const a = app({ all: { '[data-rev-remove]': [btn], '[data-rev-foil]': [], '[data-rev-print]': [] } });
  a.call('cache', card());
  a.state().settings.dest = 'collection';
  a.call('addScanned', a.state().cards['sol-ring']);
  a.call('addScanned', a.state().cards['sol-ring']);
  a.call('openScanReview');
  btn.onclick(); // removes the second scan only
  assert.equal(a.state().recent.length, 1, 'just that scan is gone');
  assert.equal(a.state().collection.reduce((s, e) => s + e.qty, 0), 1, 'and its copy with it');
  btn.onclick(); // the same stale index now points past the end: nothing happens
  assert.equal(a.state().recent.length, 1);
  assert.equal(a.state().collection.reduce((s, e) => s + e.qty, 0), 1);
});

test('review: Printing opens the picker; picking one changes the scan and returns to the list', async () => {
  const btn = { dataset: { i: '0' } };
  let cardFetches = 0, searches = 0;
  const a = app({
    all: { '[data-rev-print]': [btn], '[data-rev-foil]': [], '[data-rev-remove]': [] },
    route: (url) => {
      if (url.pathname === '/cards/sol-ring') {
        cardFetches++;
        return ok(card('sol-ring', { prints_search_uri: 'https://api.scryfall.com/cards/search?q=sol&unique=prints&page=1' }));
      }
      if (url.pathname === '/cards/search') {
        searches++;
        return ok({ data: [card('sol-ring'), otherPrinting()], has_more: false });
      }
      return failure(404);
    },
  });
  a.call('cache', card()); // a slim cached card, no printings list yet
  const d = a.call('createDeck', 'Burn');
  a.state().settings.dest = d.id;
  a.call('addScanned', a.state().cards['sol-ring']);
  a.call('openScanReview');
  await btn.onclick();
  const modal = () => a.element('#modalBody').innerHTML;
  assert.match(modal(), /Change printing — Sol Ring/, 'the picker heading names the card');
  assert.match(modal(), /id="printFilter"/);
  assert.match(modal(), /id="printSel"/);
  assert.match(modal(), /id="printCount"/, 'the count is there like in the card popup');
  assert.equal(cardFetches, 1, 'the full card was fetched once');
  assert.equal(searches, 1, 'one search for every printing');
  assert.match(a.element('#printCount').textContent, /2 printings/);
  assert.match(a.element('#printSel').innerHTML, /value="sol-cmm"[^>]*>Commander Masters \(CMM\) #1080 — \$2\.50/);
  // Back returns to the list without changing anything
  a.element('#revPrintBack').onclick();
  assert.match(modal(), /<h2>Review scans<\/h2>/);
  assert.equal(a.state().recent[0].cardId, 'sol-ring');
  // picking the Commander Masters printing changes the scan and comes back to the list
  await btn.onclick();
  a.element('#printSel').value = 'sol-cmm';
  a.element('#printSel').onchange();
  assert.equal(a.state().recent[0].cardId, 'sol-cmm');
  assert.deepEqual(untimed(d.cards), [{ cardId: 'sol-cmm', foil: false, qty: 1, board: 'main' }]);
  assert.match(a.element('#toast').innerHTML, /Changed to Commander Masters \(CMM\) #1080 in Burn/);
  assert.match(modal(), /<h2>Review scans<\/h2>/, 'back on the review list');
  assert.equal(cardFetches, 1, 'the card and its printings were cached for the session');
  assert.equal(searches, 1);
});

// ---------------------------------------------------------------- cards shared across decks (release 17)
test('deckUses sums main, side and commander of any printing, and ignores maybe', () => {
  const a = app();
  a.call('cache', card());
  a.call('cache', otherPrinting()); // the same card, another printing
  const burn = a.call('createDeck', 'Burn');
  const elves = a.call('createDeck', 'Elves');
  const third = a.call('createDeck', 'No Sol Ring');
  a.call('addTo', burn.id, 'sol-ring', false, 2);            // main
  a.call('addTo', burn.id, 'sol-ring', false, 1, 'side');    // side counts
  a.call('addTo', burn.id, 'sol-ring', true, 1, 'commander');// commander counts, foil too
  a.call('addTo', burn.id, 'sol-ring', false, 4, 'maybe');   // maybe never counts
  a.call('addTo', elves.id, 'sol-cmm', false, 3);            // another printing, same card
  const uses = json(a.call('deckUses', 'sol-ring-oracle'));
  assert.deepEqual(uses.map((u) => [u.deck.name, u.qty]), [['Burn', 4], ['Elves', 3]], 'state.decks order, maybe skipped');
  assert.ok(!uses.some((u) => u.deck === third), 'a deck without the card is left out');
  assert.deepEqual(json(a.call('deckUses', 'no-such-oracle')), []);
});

test('sharedShortage never shorts a basic land, and counts any printing owned', () => {
  const a = app();
  a.call('cache', card('forest', { name: 'Forest', oracle_id: 'forest-oracle', type_line: 'Basic Land — Forest' }));
  a.call('cache', card('sol-ring'));
  a.call('cache', otherPrinting());
  const burn = a.call('createDeck', 'Burn');
  const elves = a.call('createDeck', 'Elves');
  a.call('addTo', burn.id, 'forest', false, 20);
  a.call('addTo', elves.id, 'forest', false, 20);           // 40 Forests needed, none owned: fine
  a.call('addTo', burn.id, 'sol-ring', false, 1);
  a.call('addTo', elves.id, 'sol-ring', false, 2);           // 3 needed
  a.state().collection.push({ cardId: 'sol-cmm', foil: false, qty: 1, added: 1 }); // own 1 (another printing)
  assert.deepEqual(json(a.call('sharedShortage', 'forest-oracle')), { need: 40, own: 0, short: 0 }, 'basic lands are never short');
  assert.deepEqual(json(a.call('sharedShortage', 'sol-ring-oracle')), { need: 3, own: 1, short: 2 });
  a.state().collection.push({ cardId: 'sol-ring', foil: false, qty: 5, added: 2 }); // own 6 now
  assert.deepEqual(json(a.call('sharedShortage', 'sol-ring-oracle')), { need: 3, own: 6, short: 0 });
});

test('sharedCards lists only cards in 2+ decks, sorted short first then name', () => {
  const a = app();
  a.call('cache', card());
  a.call('cache', card('opt', { name: 'Opt', oracle_id: 'opt-oracle', prices: { usd: '0.25', usd_foil: '0.75' } }));
  a.call('cache', card('signet', { name: 'Arcane Signet', oracle_id: 'signet-oracle', prices: { usd: '2.00', usd_foil: '4.00' } }));
  const burn = a.call('createDeck', 'Burn');
  const elves = a.call('createDeck', 'Elves');
  const combo = a.call('createDeck', 'Combo');
  a.call('addTo', burn.id, 'sol-ring', false, 2);
  a.call('addTo', elves.id, 'sol-ring', false, 1);           // 3 needed, 0 owned: short 3
  a.call('addTo', burn.id, 'signet', false, 1);
  a.call('addTo', combo.id, 'signet', false, 1);             // 2 needed, 0 owned: short 2
  a.call('addTo', elves.id, 'opt', false, 1);                // only one deck: not shared
  const rows = json(a.call('sharedCards'));
  assert.deepEqual(rows.map((r) => [r.oracleId, r.uses.length, r.short]), [
    ['sol-ring-oracle', 2, 3],
    ['signet-oracle', 2, 2],
  ], 'the largest shortage first');
  assert.equal(rows[0].card.name, 'Sol Ring', 'card is a cached printing for display');
  assert.deepEqual(rows[0].uses.map((u) => u.deck.name), ['Burn', 'Elves']);
  // equal shorts fall back to name order
  a.state().collection.push({ cardId: 'sol-ring', foil: false, qty: 3, added: 1 }); // Sol Ring now covered
  const again = json(a.call('sharedCards'));
  assert.deepEqual(again.map((r) => r.oracleId), ['signet-oracle', 'sol-ring-oracle'], 'shorts first, then name');
  assert.equal(again[1].short, 0);
});

test('the deck view badges cards that other decks run too, with short when they beat the collection', () => {
  const a = app();
  a.call('cache', card());
  const burn = a.call('createDeck', 'Burn');
  const elves = a.call('createDeck', 'Elves');
  a.call('addTo', burn.id, 'sol-ring', false, 1);
  a.call('addTo', elves.id, 'sol-ring', false, 2);           // decks need 3, this deck needs 1
  a.state().collection.push({ cardId: 'sol-ring', foil: false, qty: 1, added: 1 }); // own 1: covered here
  a.eval(`openDeckId = ${JSON.stringify(burn.id)}`);
  a.call('renderDeckDetail');
  let html = a.element('#deckDetail').innerHTML;
  assert.match(html, /<span class="badge shared short" title="Your decks need 3, you own 1">2 decks<\/span>/, 'this deck is covered, the decks together are not');
  assert.match(html, / · own 1<\/div>/, 'the own sub line stays');
  // with enough copies for every deck, the badge keeps to the muted color
  a.state().collection[0].qty = 3;
  a.call('renderDeckDetail');
  html = a.element('#deckDetail').innerHTML;
  assert.match(html, /<span class="badge shared" title="In Burn, Elves">2 decks<\/span>/);
  assert.ok(!html.includes('badge shared short'), 'nothing short any more');
  // a card in one deck only gets no badge
  a.call('cache', card('opt', { name: 'Opt', oracle_id: 'opt-oracle' }));
  a.call('addTo', burn.id, 'opt', false, 1);
  a.call('renderDeckDetail');
  html = a.element('#deckDetail').innerHTML;
  assert.ok(!html.includes('Opt <span class="badge shared'), 'one deck is not shared');
});

test('the collection badges rows a deck runs, short when shared decks beat the collection', () => {
  const a = app();
  a.call('cache', card());
  const burn = a.call('createDeck', 'Burn');
  const elves = a.call('createDeck', 'Elves');
  a.call('addTo', 'collection', 'sol-ring', false, 1);
  a.call('setTrade', 'sol-ring', false, 1);
  a.call('addTo', burn.id, 'sol-ring', false, 1);
  a.call('addTo', elves.id, 'sol-ring', false, 2);           // 3 needed, 1 owned: short
  a.call('renderCollection');
  let html = a.element('#collList').innerHTML;
  // the shared badge sits after the trade badge on the name line; its title lists the decks
  assert.match(html, /<span class="badge trade" title="1 for trade">⇄ 1<\/span> <span class="badge shared short" title="Burn, Elves">in 2 decks<\/span>/);
  a.state().collection[0].qty = 3;
  a.call('renderCollection');
  html = a.element('#collList').innerHTML;
  assert.match(html, /<span class="badge shared" title="Burn, Elves">in 2 decks<\/span>/);
  // one deck only: still badged (the count), just never short by itself
  a.state().decks = a.state().decks.filter((d) => d !== elves);
  a.call('renderCollection');
  html = a.element('#collList').innerHTML;
  assert.match(html, /<span class="badge shared" title="Burn">in 1 deck<\/span>/);
});

test('the card popup lists the decks that run the card, and the short note when they need more', async () => {
  const a = app({ route: (url) => ok(url.pathname === '/cards/sol-ring' ? card() : card('opt', { name: 'Opt', oracle_id: 'opt-oracle' })) });
  a.call('cache', card());
  const burnName = 'Burn & "Stuff"';
  const burn = a.call('createDeck', burnName);                // a name that needs escaping
  const elves = a.call('createDeck', 'Elves');
  a.call('addTo', burn.id, 'sol-ring', false, 1);
  a.call('addTo', elves.id, 'sol-ring', false, 2);            // 3 needed, 0 owned
  const escName = a.call('esc', burnName);                    // what the popup must show
  // short is the warn span's inner text; without it the line ends before any span
  const line = (short) => `<p class="muted" id="cardDecks">In decks: ${escName} ×1 · Elves ×2`
    + (short ? short + String.raw`</span>` : '') + '</p>';
  await a.call('openCard', 'sol-ring');
  let modal = a.element('#modalBody').innerHTML;
  // short is 3 with nothing owned, so the warn span is there from the first open
  assert.ok(modal.includes(line('<span class="warn"> — need 3, own 0')), 'the line lists the decks, names escaped');
  const owned = { cardId: 'sol-ring', foil: false, qty: 1, added: 1 }; // own 1: short 2
  a.state().collection.push(owned);
  await a.call('openCard', 'sol-ring');
  modal = a.element('#modalBody').innerHTML;
  assert.ok(modal.includes(line('<span class="warn"> — need 3, own 1')), 'the short note is a warn span');
  owned.qty = 3; // every needed copy owned again
  await a.call('openCard', 'sol-ring');
  assert.ok(a.element('#modalBody').innerHTML.includes(line('')), 'no warn when every copy is owned');
  await a.call('openCard', 'opt');                            // no deck runs Opt
  assert.ok(!a.element('#modalBody').innerHTML.includes('id="cardDecks"'), 'no In decks line without decks');
});

test('the Shared cards modal: intro, summary, rows and the empty state', () => {
  const a = app();
  a.call('cache', card());
  a.call('cache', card('signet', { name: 'Arcane Signet', oracle_id: 'signet-oracle', prices: { usd: '2.00', usd_foil: '4.00' } }));
  const burn = a.call('createDeck', 'Burn');
  const elves = a.call('createDeck', 'Elves');
  a.call('addTo', burn.id, 'sol-ring', false, 1);
  a.call('addTo', elves.id, 'sol-ring', false, 2);           // short 3
  a.call('addTo', burn.id, 'signet', false, 1);
  a.call('addTo', elves.id, 'signet', false, 1);              // short 2
  a.element('#sharedBtn').onclick();
  const modal = a.element('#modalBody').innerHTML;
  assert.match(modal, /<h2>Shared cards<\/h2>/);
  assert.match(modal, /Cards in two or more decks\. Short means your decks together need more copies than you own\./);
  assert.match(modal, /<p class="warn">2 cards short — 5 copies to get<\/p>/, 'one summary line, cards and copies');
  assert.match(modal, /data-open="sol-ring"/, 'the row opens the card popup');
  assert.match(modal, /<div class="s decks">Burn ×1 · Elves ×2<\/div>/);
  assert.match(modal, /<div class="s">need 3 · own 0<\/div>/);
  assert.match(modal, /<div class="s">need 2 · own 0<\/div>/);
  assert.match(modal, /<span class="badge shared short">3 short<\/span>/);
  assert.match(modal, /<span class="badge shared short">2 short<\/span>/);
  assert.equal((modal.match(/<span class="badge shared short">(\d+) short<\/span>/g) || []).length, 2, 'a short badge per short card');
  // the empty state
  const b = app();
  b.element('#sharedBtn').onclick();
  assert.match(b.element('#modalBody').innerHTML, /<p class="empty">No card is in more than one deck yet\.<\/p>/);
  assert.ok(!b.element('#modalBody').innerHTML.includes('class="warn"'), 'no summary when nothing is short');
});

test('deleting a deck and changing quantities keep the collection badges current', () => {
  const a = app();
  a.call('cache', card());
  const burn = a.call('createDeck', 'Burn');
  const elves = a.call('createDeck', 'Elves');
  a.call('addTo', 'collection', 'sol-ring', false, 1);
  a.call('addTo', burn.id, 'sol-ring', false, 1);
  a.call('addTo', elves.id, 'sol-ring', false, 2);
  a.call('renderAll');
  assert.match(a.element('#collList').innerHTML, /badge shared short/, '1 owned < 3 needed');
  // deleting the deck drops the need to 1: renderAll re-renders the collection badge
  a.call('editDeck', elves);
  a.element('#dDel').onclick(); // confirm() in the harness says yes
  a.flush();
  assert.equal(a.state().decks.length, 1);
  assert.match(a.element('#collList').innerHTML, /<span class="badge shared" title="Burn">in 1 deck<\/span>/);
  assert.ok(!a.element('#collList').innerHTML.includes('badge shared short'), 'no longer short');
  // a quantity bump in the deck makes the decks together need more than owned again
  a.call('addTo', burn.id, 'sol-ring', false, 2, 'main'); // Burn now runs 3
  a.call('renderAll');
  assert.match(a.element('#collList').innerHTML, /badge shared short/, 'renderAll recomputed the counts');
});

test('review: the collection and deck views build the shared-deck counts once per render, not per row', () => {
  const a = app();
  a.call('cache', card());
  a.call('cache', card('opt', { name: 'Opt', oracle_id: 'opt-oracle' }));
  const d1 = a.call('createDeck', 'One'), d2 = a.call('createDeck', 'Two');
  for (const d of [d1, d2]) { a.call('addTo', d.id, 'sol-ring', false); a.call('addTo', d.id, 'opt', false); }
  a.call('addTo', 'collection', 'sol-ring', false);
  a.call('addTo', 'collection', 'opt', false);
  a.eval('__n = 0; const __orig = sharedContext; sharedContext = (...x) => { __n++; return __orig(...x); }');
  a.call('renderCollection');
  assert.equal(a.eval('__n'), 1);
  assert.equal([...a.element('#collList').innerHTML.matchAll(/badge shared short/g)].length, 2, 'both cards: two decks need 2, own 1');
  a.eval(`openDeckId = ${JSON.stringify(d1.id)}; __n = 0`);
  a.call('renderDeckDetail');
  assert.equal(a.eval('__n'), 1);
});

test('review (Sonnet): snow basics are basic lands; basics stay out of the Shared cards list and badges', () => {
  const a = app();
  a.call('cache', card('snow', { name: 'Snow-Covered Forest', oracle_id: 'snow-o', type_line: 'Basic Snow Land — Forest' }));
  a.call('cache', card('wastes', { name: 'Wastes', oracle_id: 'wastes-o', type_line: 'Basic Land' }));
  a.call('cache', card('dryad', { name: 'Dryad Arbor', oracle_id: 'dryad-o', type_line: 'Land Creature — Forest Dryad' }));
  for (const [t, want] of [['Basic Snow Land — Forest', true], ['Basic Land — Forest', true], ['Basic Land', true], ['Land — Forest', false], ['Land Creature — Forest Dryad', false], ['', false]]) {
    assert.equal(a.call('isBasicLand', t), want, t);
  }
  const d1 = a.call('createDeck', 'One'), d2 = a.call('createDeck', 'Two');
  for (const d of [d1, d2]) for (const id of ['snow', 'wastes', 'dryad']) a.call('addTo', d.id, id, false, 10);
  a.call('addTo', 'collection', 'snow', false, 4);
  a.call('addTo', 'collection', 'dryad', false, 1);
  assert.equal(a.call('sharedShortage', 'snow-o').short, 0, 'snow basics are never short');
  assert.deepEqual(json(a.call('sharedCards').map((r) => r.card.name)), ['Dryad Arbor'], 'basics have no row; a nonbasic Forest does');
  a.call('renderCollection');
  const coll = a.element('#collList').innerHTML;
  assert.equal([...coll.matchAll(/badge shared/g)].length, 1, 'only Dryad Arbor gets a collection badge');
  a.eval(`openDeckId = ${JSON.stringify(d1.id)}`);
  a.call('renderDeckDetail');
  assert.equal([...a.element('#deckDetail').innerHTML.matchAll(/badge shared/g)].length, 1, 'only Dryad Arbor gets a deck badge');
});

test('review (Sonnet): a maybe-board row gets no shared badge (the maybe board is not counted)', () => {
  const a = app();
  a.call('cache', card());
  const d1 = a.call('createDeck', 'One'), d2 = a.call('createDeck', 'Two'), d3 = a.call('createDeck', 'Three');
  a.call('addTo', d1.id, 'sol-ring', false, 1, 'maybe');
  a.call('addTo', d2.id, 'sol-ring', false);
  a.call('addTo', d3.id, 'sol-ring', false);
  a.eval(`openDeckId = ${JSON.stringify(d1.id)}`);
  a.call('renderDeckDetail');
  assert.ok(!a.element('#deckDetail').innerHTML.includes('badge shared'));
  a.eval(`openDeckId = ${JSON.stringify(d2.id)}`);
  a.call('renderDeckDetail');
  assert.match(a.element('#deckDetail').innerHTML, /badge shared[^"]*" title="[^"]*">2 decks</);
});

test('review (Sonnet): price bounds take comma decimals, unpriced cards stay out of a range, trade view values trade copies', () => {
  const a = app();
  assert.deepEqual([a.call('priceBound', '1,50'), a.call('priceBound', ' 2 '), a.call('priceBound', ''), a.call('priceBound', 'abc')], [1.5, 2, null, null]);
  a.call('cache', card());
  a.call('cache', card('free', { name: 'Unpriced', oracle_id: 'free-o', prices: { usd: null, usd_foil: null } }));
  const sol = { cardId: 'sol-ring', foil: false, qty: 1 }, free = { cardId: 'free', foil: false, qty: 1 };
  const base = { colors: [], type: '', rarity: '', set: '', finish: '', min: '', max: '' };
  assert.equal(a.call('matchesCollFilters', sol, a.state().cards['sol-ring'], { ...base, min: '2,5' }), true, '$2.50 >= 2,5');
  assert.equal(a.call('matchesCollFilters', free, a.state().cards.free, { ...base, max: '5' }), false, 'no price is not "under $5"');
  assert.equal(a.call('matchesCollFilters', free, a.state().cards.free, base), true, 'no bound: unpriced cards still show');
  a.call('addTo', 'collection', 'sol-ring', false, 4);
  a.call('setTrade', 'sol-ring', false, 1);
  a.state().settings.tradeOnly = true;
  a.element('#collFilter').value = 'sol';
  a.call('renderCollection');
  assert.equal(a.element('#collShown').textContent, 'Showing 1 of 1 · $2.50', 'one copy for trade, not all four');
});

test('review (Sonnet): the open panel keeps its Set list current; the search box matches one field at a time', () => {
  const a = app();
  a.call('cache', card());
  a.call('cache', card('opt', { name: 'Opt', oracle_id: 'opt-o', set: 'xln', set_name: 'Ixalan', type_line: 'Instant' }));
  a.call('addTo', 'collection', 'sol-ring', false);
  a.element('#collFilters').classList.add('hidden'); // closed, as index.html starts it
  a.element('#collFiltersBtn').onclick(); // open the panel
  assert.ok(!a.element('#fSet').innerHTML.includes('xln'));
  a.call('addTo', 'collection', 'opt', false);
  a.call('renderCollection');
  assert.match(a.element('#fSet').innerHTML, /value="xln"/, 'a set added while the panel is open appears');
  a.element('#collFilter').value = 'antixl'; // the end of "Instant" + the start of "Ixalan"
  a.call('renderCollection');
  assert.match(a.element('#collList').innerHTML, /Nothing matches/);
});

test('review (CodeRabbit): the search box keeps digits, so a set code like c21 finds only that set', () => {
  const a = app();
  a.call('cache', card()); // c21
  a.call('cache', card('elf', { name: 'Llanowar Elves', oracle_id: 'elf-o', type_line: 'Creature — Elf Druid', set: 'ust', set_name: 'Unstable' }));
  a.call('addTo', 'collection', 'sol-ring', false);
  a.call('addTo', 'collection', 'elf', false);
  a.element('#collFilter').value = 'C21';
  a.call('renderCollection');
  assert.deepEqual([...a.element('#collList').innerHTML.matchAll(/data-id="([^"]+)"/g)].map((m) => m[1]), ['sol-ring']);
});

// ---------------------------------------------------------------- condition and language (release 19)
test('schema 2 migration: every collection copy becomes Near Mint English, a safety copy is kept', () => {
  const raw = JSON.stringify(saved({
    cards: { 'sol-ring': { id: 'sol-ring', name: 'Sol Ring', oracle_id: 'sol-ring-oracle', set: 'c21', cn: '263' } },
    collection: [{ cardId: 'sol-ring', qty: 2, foil: false, added: 1, trade: 1 }, { cardId: 'sol-ring', qty: 1, foil: true, added: 2 }],
    decks: [{ id: 'deck', name: 'Deck', cards: [{ cardId: 'sol-ring', qty: 1, foil: false, board: 'main' }] }],
    recent: [{ cardId: 'sol-ring', foil: false, t: 1, dest: 'collection' }, { cardId: 'sol-ring', foil: false, t: 2, dest: 'deck' },
      { cardId: 'sol-ring', foil: false, t: 3, dest: 'deck', alsoColl: true }],
  }));
  const a = app({ raw });
  assert.equal(a.state().schema, 2);
  assert.deepEqual(json(a.state().collection), [
    { cardId: 'sol-ring', qty: 2, foil: false, added: 1, trade: 1, cond: 'NM', lang: 'en' },
    { cardId: 'sol-ring', qty: 1, foil: true, added: 2, cond: 'NM', lang: 'en' },
  ], 'nothing lost: quantities and trade counts kept');
  assert.deepEqual(json(a.state().decks[0].cards), [{ cardId: 'sol-ring', qty: 1, foil: false, board: 'main' }], 'deck cards have no condition');
  assert.deepEqual(json(a.state().recent.map((r) => [r.cond, r.lang])), [['NM', 'en'], [null, null], ['NM', 'en']],
    'scans that went to the collection remember the copy');
  assert.equal(a.stored.get('mtgscan.safety.before-schema-2'), raw, 'the old save is kept before the upgrade');
});

test('collection copies: one entry per condition and language; exact removal, or Near Mint English first', () => {
  const a = app();
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 2);                                  // Settings default: NM en
  a.call('addTo', 'collection', 'sol-ring', false, 1, 'main', { cond: 'LP', lang: 'ja' });
  a.call('addTo', 'collection', 'sol-ring', false, 1, 'main', { cond: 'LP', lang: 'ja' });
  const kinds = () => json(a.state().collection.map((e) => [e.cond, e.lang, e.qty]));
  assert.deepEqual(kinds(), [['NM', 'en', 2], ['LP', 'ja', 2]]);
  assert.equal(a.call('removeFrom', 'collection', 'sol-ring', false, 1, 'main', { cond: 'HP', lang: 'en' }), false, 'no HP copy');
  assert.equal(a.call('removeFrom', 'collection', 'sol-ring', false, 1, 'main', { cond: 'LP', lang: 'ja' }), true);
  assert.deepEqual(kinds(), [['NM', 'en', 2], ['LP', 'ja', 1]]);
  a.call('removeFrom', 'collection', 'sol-ring', false); // an older caller: the Near Mint English copy goes first
  assert.deepEqual(kinds(), [['NM', 'en', 1], ['LP', 'ja', 1]]);
  a.call('removeFrom', 'collection', 'sol-ring', false);
  a.call('removeFrom', 'collection', 'sol-ring', false); // then any copy of it
  assert.deepEqual(kinds(), []);
  assert.equal(a.call('ownedCount', 'sol-ring-oracle'), 0);
  a.state().settings.cond = 'MP'; a.state().settings.lang = 'de';
  a.call('addTo', 'collection', 'sol-ring', false);
  assert.deepEqual(kinds(), [['MP', 'de', 1]], 'new copies follow Settings → New copies');
});

test('a scan remembers its copy: Undo and Review take out or change that copy, not another condition', () => {
  const a = app();
  a.call('cache', card());
  a.call('cache', otherPrinting());
  a.call('addTo', 'collection', 'sol-ring', false, 3); // three Near Mint copies already owned
  a.state().settings.dest = 'collection';
  a.state().settings.cond = 'LP'; a.state().settings.lang = 'ja';
  a.call('addScanned', a.state().cards['sol-ring']);
  const entry = a.state().recent[0];
  assert.deepEqual([entry.cond, entry.lang], ['LP', 'ja']);
  const kinds = () => json(a.state().collection.map((e) => [e.cardId, e.cond, e.lang, e.qty]));
  assert.deepEqual(kinds(), [['sol-ring', 'NM', 'en', 3], ['sol-ring', 'LP', 'ja', 1]]);
  assert.equal(a.call('changeScan', entry, { cardId: 'sol-cmm' }), 'moved');
  assert.deepEqual(kinds(), [['sol-ring', 'NM', 'en', 3], ['sol-cmm', 'LP', 'ja', 1]], 'the new printing keeps the copy\'s condition');
  a.call('undoScan', entry);
  assert.deepEqual(kinds(), [['sol-ring', 'NM', 'en', 3]], 'Undo took the scanned copy, not a Near Mint one');
});

test('setCopyKind changes one copy, merging into a copy of that kind (trade never above qty), and scans follow it', () => {
  const a = app();
  a.call('cache', card());
  a.state().settings.dest = 'collection';
  a.call('addScanned', a.state().cards['sol-ring']);              // NM en, from a scan
  a.call('addTo', 'collection', 'sol-ring', false, 2, 'main', { cond: 'LP', lang: 'en' });
  a.call('setTrade', 'sol-ring', false, 2, { cond: 'LP', lang: 'en' });
  const nm = a.state().collection.find((e) => e.cond === 'NM');
  a.call('setTrade', 'sol-ring', false, 1, nm);
  a.call('setCopyKind', nm, 'LP', 'en');
  assert.deepEqual(json(a.state().collection.map((e) => [e.cond, e.lang, e.qty, e.trade])), [['LP', 'en', 3, 3]], 'merged: 1 + 2 copies, 1 + 2 for trade');
  assert.deepEqual([a.state().recent[0].cond, a.state().recent[0].lang], ['LP', 'en'], 'the scan points at the copy where it went');
  a.call('undoScan', a.state().recent[0]);
  assert.deepEqual(json(a.state().collection.map((e) => [e.cond, e.qty, e.trade])), [['LP', 2, 2]]);
  const lp = a.state().collection[0];
  a.call('setCopyKind', lp, 'HP', 'ja'); // no copy of that kind yet: the entry just changes
  assert.deepEqual(json(a.state().collection.map((e) => [e.cond, e.lang, e.qty])), [['HP', 'ja', 2]]);
  assert.equal(a.state().collection[0], lp);
});

test('the card popup lists each copy with its condition and language; the collection row shows badges', async () => {
  const a = app({ route: () => ok(card()) });
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', true, 1, 'main', { cond: 'MP', lang: 'fr' });
  a.call('addTo', 'collection', 'sol-ring', false, 2);
  await a.call('openCard', 'sol-ring');
  const modal = a.element('#modalBody').innerHTML;
  assert.match(modal, /Your copies/);
  const rows = modal.split('copy-row').slice(1);
  assert.equal(rows.length, 2);
  assert.match(rows[0], /Normal[\s\S]*own 2[\s\S]*value="NM" selected[\s\S]*value="en" selected/, 'normal first');
  assert.match(rows[1], /Foil[\s\S]*own 1[\s\S]*value="MP" selected[\s\S]*value="fr" selected/);
  assert.match(modal, /id="addCond"/, 'the Add form has condition and language for collection copies');
  a.call('renderCollection');
  const list = a.element('#collList').innerHTML;
  assert.match(list, /<span class="badge cond" title="Moderately Played">MP<\/span> <span class="badge lang" title="French">FR<\/span>/);
  assert.match(list, /data-cond="MP" data-lang="fr"/, 'the row\'s +/− know which copy they change');
  assert.equal((list.match(/badge cond/g) || []).length, 1, 'no badge on the Near Mint English copy');
});

test('condition and language cells from other apps, and every export reads back to the same copy', () => {
  const a = app();
  const cond = ['Near Mint', 'NM', 'near_mint', 'Mint', 'Lightly Played', 'excellent', 'LP', 'Moderately Played', 'good', 'Heavily Played', 'played', 'Damaged', 'poor', 'D', '', 'weird'];
  assert.deepEqual(cond.map((c) => a.call('condFromText', c)), ['NM', 'NM', 'NM', 'NM', 'LP', 'LP', 'LP', 'MP', 'MP', 'HP', 'HP', 'DMG', 'DMG', 'DMG', '', '']);
  const lang = ['English', 'EN', 'ja', 'Japanese', 'JP', 'Chinese Simplified', 'Chinese (Traditional)', 'zh_CN', 'Portuguese', '', 'Klingon'];
  assert.deepEqual(lang.map((l) => a.call('langFromText', l)), ['en', 'en', 'ja', 'ja', 'ja', 'zhs', 'zht', 'zhs', 'pt', '', '']);
  a.call('cache', card());
  const entries = [{ cardId: 'sol-ring', foil: false, qty: 2, cond: 'LP', lang: 'ja' }, { cardId: 'sol-ring', foil: true, qty: 1, cond: 'NM', lang: 'en' }];
  for (const format of ['moxfield', 'archidekt', 'manabox']) {
    const back = json(a.call('parseList', a.call('exportText', format, entries)));
    assert.deepEqual(back.map((x) => [x.qty, x.foil, x.cond, x.lang]), [[2, false, 'LP', 'ja'], [1, true, undefined, undefined]], format);
  }
  const csv = json(a.call('parseList', a.call('toCsv', entries)));
  assert.deepEqual(csv.map((x) => [x.cond, x.lang]), [['LP', 'ja'], [undefined, undefined]], 'the spreadsheet CSV too');
});

test('importing a collection file keeps each row\'s condition and language; a file without them is Near Mint English', async () => {
  const a = app({ route: (url, body) => (url.pathname === '/cards/collection' ? ok({ data: body.identifiers.map(() => card()) }) : failure(404)) });
  a.state().settings.cond = 'HP'; // Settings' default is for scans and adds, not for imported rows
  const mox = 'Count,Tradelist Count,Name,Edition,Condition,Language,Foil,Collector Number\r\n'
    + '2,1,Sol Ring,c21,Lightly Played,Japanese,,263\r\n1,0,Sol Ring,c21,Near Mint,English,,263\r\n';
  await a.call('importList', mox, 'collection', () => {});
  await a.call('importList', 'Count,Name\r\n1,Sol Ring', 'collection', () => {});
  assert.deepEqual(json(a.state().collection.map((e) => [e.cond, e.lang, e.qty, e.trade])), [['LP', 'ja', 2, 1], ['NM', 'en', 2, null]]);
});

test('restoring an older backup upgrades it like saved data; a newer one is refused', async () => {
  const a = app();
  a.element('#settingsBtn').onclick();
  const restore = async (data) => {
    await a.element('#bkImport').onchange({ target: { files: [{ text: async () => JSON.stringify(data) }] } });
    a.flush();
  };
  await restore({ app: 'mtgscan', ...saved({ schema: 1, collection: [{ cardId: 'sol-ring', qty: 2 }] }) });
  assert.deepEqual(json(a.state().collection), [{ cardId: 'sol-ring', qty: 2, cond: 'NM', lang: 'en' }]);
  assert.equal(a.state().schema, 2);
  assert.equal(a.state().settings.cond, 'NM', 'settings get their defaults');
  await restore({ app: 'mtgscan', ...saved({ schema: 3, collection: [{ cardId: 'opt', qty: 9 }] }) });
  assert.match(a.element('#toast').innerHTML, /newer version/);
  assert.equal(a.state().collection[0].cardId, 'sol-ring', 'nothing replaced');
});

test('collection filters by condition and language; Settings sets what new copies are', () => {
  const a = app();
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 1, 'main', { cond: 'LP', lang: 'ja' });
  a.call('addTo', 'collection', 'sol-ring', true, 1);
  const base = { colors: [], type: '', rarity: '', set: '', finish: '', cond: '', lang: '', min: '', max: '' };
  const [lp, nm] = a.state().collection, c = a.state().cards['sol-ring'];
  assert.deepEqual([a.call('matchesCollFilters', lp, c, { ...base, cond: 'LP' }), a.call('matchesCollFilters', nm, c, { ...base, cond: 'LP' })], [true, false]);
  assert.deepEqual([a.call('matchesCollFilters', lp, c, { ...base, lang: 'en' }), a.call('matchesCollFilters', nm, c, { ...base, lang: 'en' })], [false, true]);
  assert.equal(a.call('activeFilterCount', { ...base, cond: 'LP', lang: 'ja' }), 2);
  a.element('#settingsBtn').onclick();
  a.element('#setCond').onchange({ target: { value: 'MP' } });
  a.element('#setLang').onchange({ target: { value: 'nonsense' } });
  assert.deepEqual([a.state().settings.cond, a.state().settings.lang], ['MP', 'en'], 'an unknown language falls back to English');
});

test('review (Sonnet): "Add all to…" records the copy it added, so Undo takes that copy and not an older Near Mint one', () => {
  const a = app();
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 1); // an older Near Mint English copy
  a.state().settings.cond = 'LP'; a.state().settings.lang = 'ja';
  a.state().recent.push({ cardId: 'sol-ring', foil: false, t: 1, dest: 'none' });
  a.element('#recentAddAllBtn').onclick();
  a.element('#bulkDest').value = 'collection';
  a.element('#bulkGo').onclick();
  const r = a.state().recent[0];
  assert.deepEqual([r.dest, r.cond, r.lang], ['collection', 'LP', 'ja']);
  a.call('undoScan', r);
  assert.deepEqual(json(a.state().collection.map((e) => [e.cond, e.lang, e.qty])), [['NM', 'en', 1]], 'the LP Japanese copy went, the Near Mint one stayed');
});

test('review (Sonnet): merging two copies keeps the earlier "added" date', () => {
  const a = app();
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 1, 'main', { cond: 'LP', lang: 'en' });
  a.call('addTo', 'collection', 'sol-ring', false, 1);
  const [lp, nm] = a.state().collection;
  lp.added = 100; nm.added = 500;
  a.call('setCopyKind', lp, 'NM', 'en');
  assert.deepEqual(json(a.state().collection.map((e) => [e.cond, e.qty, e.added])), [['NM', 2, 100]]);
});

test('review (CodeRabbit): ManaBox light_played ranks below good, so it reads as HP; Lightly Played stays LP', () => {
  const a = app();
  assert.deepEqual(['light_played', 'Light Played', 'Lightly Played', 'good'].map((c) => a.call('condFromText', c)), ['HP', 'HP', 'LP', 'MP']);
});
// ---------------------------------------------------------------- release 20: set completion
const SET = (code, name, cardCount, releasedAt, extra = {}) => ({ code, name, card_count: cardCount, released_at: releasedAt, ...extra });
const SET_URL = (code) => 'https://api.scryfall.com/cards/search?q=e%3A' + code + '&unique=prints&order=set&include_extras=true';

test('ownedBySet: distinct collector numbers across finishes/conditions, copies summed, uncached cards skipped', () => {
  const a = app();
  // one set: two printings of #263 (normal + a damaged Japanese foil) and one other number
  a.call('cache', card('ring-a', { collector_number: '263' }));
  a.call('cache', card('ring-foil', { collector_number: '263', prices: { usd: '1.00', usd_foil: '5.00' } }));
  a.call('cache', card('opt-a', { name: 'Opt', oracle_id: 'opt-oracle', collector_number: '45' }));
  a.call('addTo', 'collection', 'ring-a', false, 2, 'main', { cond: 'NM', lang: 'en' });
  a.call('addTo', 'collection', 'ring-foil', true, 1, 'main', { cond: 'DMG', lang: 'ja' });
  a.call('addTo', 'collection', 'opt-a', false, 3);
  a.state().collection.push({ cardId: 'ghost', foil: false, qty: 4 }); // not in the cache: skipped
  const by = a.call('ownedBySet');
  assert.equal(by.size, 1, 'one set (uncached cards are skipped), keyed by set code');
  assert.deepEqual(json([...by.keys()]), ['c21']);
  const c21 = by.get('c21');
  assert.equal(c21.name, 'Commander 2021');
  assert.deepEqual(json([...c21.cns]), ['263', '45'], 'any finish, condition or language counts once');
  assert.equal(c21.copies, 6, 'copies are summed');
  // a cached card with no set is not a set
  const b = app();
  b.call('cache', card('ring-a', { set: '', set_name: '' }));
  b.call('addTo', 'collection', 'ring-a', false);
  assert.equal(b.call('ownedBySet').size, 0);
});

test('setProgress: totals from /sets card_count, have capped at total, pct whole, a set missing from the list, sorted by pct then name', () => {
  const a = app(); // setProgress is pure: the sandbox is only where it lives
  const owned = new Map([
    ['znr', { name: 'Zendikar Rising', cns: new Set(['1', '2', '3']), copies: 5 }],
    ['mh2', { name: 'Modern Horizons 2', cns: new Set(['60', '61']), copies: 2 }],
    ['unk', { name: 'Unknown Event', cns: new Set(['9', '10', '11', '12']), copies: 4 }],
  ]);
  const sets = [SET('znr', 'Zendikar Rising', 280, '2020-09-25'), SET('mh2', 'Modern Horizons 2', 336, '2021-06-18')];
  assert.deepEqual(json(a.call('setProgress', owned, sets)), [
    { code: 'unk', name: 'Unknown Event', have: 4, total: 4, pct: 100, released: '' }, // not in /sets: total = have
    { code: 'znr', name: 'Zendikar Rising', have: 3, total: 280, pct: 1, released: '2020-09-25' },
    { code: 'mh2', name: 'Modern Horizons 2', have: 2, total: 336, pct: 0, released: '2021-06-18' }, // 0.6% rounds down
  ], 'pct descending, then name');
  // have is capped at total: numbers past card_count can't show more than the set
  assert.deepEqual(json(a.call('setProgress', new Map([['p9', { name: 'Portal', cns: new Set(['1', '2', '3', '4']), copies: 4 }]]), [SET('p9', 'Portal', 3, '1999-05-01')])),
    [{ code: 'p9', name: 'Portal', have: 3, total: 3, pct: 100, released: '1999-05-01' }]);
  // review (Sonnet): pct rounds DOWN, so 100% means complete: 1 of 3 is 33%, 2 of 3 is 66%, 499 of 500 is 99%
  assert.equal(a.call('setProgress', new Map([['x', { name: 'X', cns: new Set(['1']), copies: 1 }]]), [SET('x', 'X', 3, '2020-01-01')])[0].pct, 33);
  assert.equal(a.call('setProgress', new Map([['x', { name: 'X', cns: new Set(['1', '2']), copies: 2 }]]), [SET('x', 'X', 3, '2020-01-01')])[0].pct, 66);
  assert.equal(a.call('setProgress', new Map([['x', { name: 'X', cns: new Set(Array.from({ length: 499 }, (_, i) => String(i))), copies: 499 }]]), [SET('x', 'X', 500, '2020-01-01')])[0].pct, 99);
  // an equal pct ties on name
  assert.deepEqual(json(a.call('setProgress', new Map([
    ['b', { name: 'B Set', cns: new Set(['1']), copies: 1 }], ['a', { name: 'A Set', cns: new Set(['1']), copies: 1 }],
  ]), [SET('a', 'A Set', 100, '2020-01-01'), SET('b', 'B Set', 100, '2021-01-01')]).map((r) => r.code)), ['a', 'b']);
  // card_count 0: nothing over 100, no divide-by-zero
  assert.deepEqual(json(a.call('setProgress', new Map([['z', { name: 'Z', cns: new Set(['1']), copies: 1 }]]), [SET('z', 'Z', 0, '2020-01-01')])),
    [{ code: 'z', name: 'Z', have: 0, total: 0, pct: 0, released: '2020-01-01' }]);
});

test('scryfallSets: fetched once per session, a failure is not cached, setCodeOfName still works on top', async () => {
  let fetches = 0, respond = true;
  const a = app({ route: (url) => {
    if (url.pathname !== '/sets') return failure(404);
    fetches++;
    return respond ? ok({ data: [SET('c21', 'Commander 2021', 517, '2021-04-15'), SET('mir', 'Mirage', 350, '1996-10-07')] }) : failure(503);
  } });
  const one = a.call('scryfallSets'), two = a.call('scryfallSets');
  assert.equal(await one, await two, 'both callers share one fetch');
  assert.equal(fetches, 1, 'fetched once, not once per call');
  assert.equal((await a.call('scryfallSets'))[0].code, 'c21');
  assert.equal(fetches, 1, 'cached for the session');
  // a failure is not cached: the next call retries the network
  respond = false;
  a.eval('setsPromise = null');
  await assert.rejects(a.call('scryfallSets'));
  respond = true;
  assert.equal((await a.call('scryfallSets'))[1].code, 'mir');
  assert.ok(fetches >= 3, 'the call after the failure hit the network again');
  // the importer's set names still resolve through the same shared list
  assert.equal(await a.call('setCodeOfName', 'commander 2021'), 'c21');
  assert.equal(await a.call('setCodeOfName', '  Mirage '), 'mir');
  assert.equal(await a.call('setCodeOfName', 'No Such Set'), '');
});

test('the Sets modal: loading, rows with have / total - pct, empty collection, error + Retry, the sort select', async () => {
  let respond = true;
  const all = {};
  const a = app({ all, route: (url) => (url.pathname === '/sets' ? (respond ? ok({ data: [SET('znr', 'Zendikar Rising', 10, '2020-09-25'), SET('c21', 'Commander 2021', 417, '2021-04-15')] }) : failure(503)) : failure(404)) });
  const modal = () => a.element('#modalBody').innerHTML;
  const order = () => [...modal().matchAll(/data-set="([^"]+)"/g)].map((m) => m[1]);
  // an empty collection never touches the network
  await a.call('openSetCompletion');
  assert.equal(a.requests.length, 0, 'nothing to count: no /sets fetch');
  assert.match(modal(), /<p class="empty">Add cards to your collection to see set completion\.<\/p>/);
  // cached cards in the collection: loading, then rows (the row elements exist before the wiring)
  a.call('cache', card('z1', { name: 'Akiri', set: 'znr', set_name: 'Zendikar Rising', collector_number: '1' }));
  a.call('cache', card('c1', { name: 'Sol Ring', oracle_id: 'sol-oracle', set: 'c21', set_name: 'Commander 2021', collector_number: '263' }));
  a.state().collection.push({ cardId: 'z1', foil: false, qty: 1, added: 1 });
  a.state().collection.push({ cardId: 'c1', foil: false, qty: 3, added: 2 });
  all['[data-set]'] = ['znr', 'c21'].map((code) => {
    const el = a.element('[data-set="' + code + '"]');
    el.dataset = { set: code };
    return el;
  });
  const loading = a.call('openSetCompletion');
  assert.match(modal(), /Loading sets/, 'the loading state');
  await loading;
  assert.match(modal(), /<h2>Set completion<\/h2>/);
  assert.match(modal(), /Zendikar Rising <span class="muted">ZNR<\/span>/);
  assert.match(modal(), /1 \/ 10 · 10%/);
  assert.match(modal(), /<div class="bar"><span style="width:10%"><\/span><\/div>/);
  assert.deepEqual(order(), ['znr', 'c21'], 'most complete first (10% over 0%)');
  // tapping a row opens that set's detail
  await all['[data-set]'][0].onclick();
  assert.match(modal(), /id="setBody"/, 'a detail modal opened');
  // back to the list, then the sort select: Name, then Newest (released_at)
  a.eval('setCardsCache.clear()');
  await a.call('openSetCompletion');
  a.element('#setsSort').onchange({ target: { value: 'name' } });
  assert.deepEqual(order(), ['c21', 'znr'], 'sorted by name');
  a.element('#setsSort').onchange({ target: { value: 'released' } });
  assert.deepEqual(order(), ['c21', 'znr'], 'newest released_at first (2021 over 2020)');
  a.element('#setsSort').onchange({ target: { value: 'pct' } });
  assert.deepEqual(order(), ['znr', 'c21'], 'most complete first again');
  // a network error says so, with a Retry that refetches (the failure isn't cached)
  respond = false;
  a.eval('setsPromise = null');
  await a.call('openSetCompletion');
  assert.match(modal(), /Couldn’t load the set list — check your connection\./);
  assert.ok(modal().includes('id="setsRetry"'), 'a Retry button');
  respond = true;
  await a.element('#setsRetry').onclick();
  assert.match(modal(), /data-set="znr"/, 'retry refetched the list');
});

test('the set detail: both pages load, Missing excludes owned collector numbers, the cost line, rarity chips, the Owned tab, nothing saved into state.cards', async () => {
  const mir1 = card('mir-1', { name: 'Sol Ring', set: 'mir', set_name: 'Mirage', collector_number: '1', rarity: 'uncommon', prices: { usd: '2.00' } });
  const mir2 = card('mir-2', { name: 'Opt', oracle_id: 'opt-oracle', set: 'mir', set_name: 'Mirage', collector_number: '45', rarity: 'common', prices: { usd: '0.10' } });
  const mir3 = card('mir-3', { name: 'Lightning Bolt', oracle_id: 'bolt-oracle', set: 'mir', set_name: 'Mirage', collector_number: '92', rarity: 'rare', prices: { usd: null, usd_foil: null } });
  let searches = 0;
  const all = {};
  const a = app({ all, route: (url) => {
    if (url.pathname === '/sets') return ok({ data: [SET('mir', 'Mirage', 3, '1996-10-07')] });
    if (url.pathname === '/cards/mir-2') return ok(mir2);
    if (url.pathname === '/cards/search') {
      searches++;
      assert.equal(url.searchParams.get('unique'), 'prints');
      assert.equal(url.searchParams.get('order'), 'set');
      assert.equal(url.searchParams.get('include_extras'), 'true');
      assert.match(url.searchParams.get('q') || '', /^e:mir$/, 'the set search');
      return ok(searches === 1
        ? { data: [mir1, mir2], has_more: true, next_page: SET_URL('mir') + '&page=2' }
        : { data: [mir3], has_more: false });
    }
    return failure(404);
  } });
  a.call('cache', card('own-1', { name: 'Sol Ring', set: 'mir', set_name: 'Mirage', collector_number: '1' }));
  a.call('addTo', 'collection', 'own-1', false, 2, 'main', { cond: 'LP', lang: 'ja' }); // owned: any condition, any language
  // the tab buttons and rarity chips exist before the modal's wiring
  all['#setBody [data-set-tab]'] = ['missing', 'owned'].map((t) => {
    const el = a.element('#setBody [data-set-tab="' + t + '"]');
    el.dataset = { setTab: t };
    return el;
  });
  all['#setBody [data-rarity]'] = ['', 'common', 'uncommon', 'rare', 'mythic'].map((r) => {
    const el = a.element('#setBody [data-rarity="' + r + '"]');
    el.dataset = { rarity: r };
    return el;
  });
  const cardsBefore = new Set(Object.keys(a.state().cards));
  const body = () => a.element('#setBody').innerHTML;
  const opens = () => [...body().matchAll(/data-open="([^"]+)"/g)].map((m) => m[1]);
  const chip = (r) => all['#setBody [data-rarity]'].find((el) => el.dataset.rarity === r);
  await a.call('openSetDetail', 'mir');
  assert.match(a.element('#modalBody').innerHTML, /‹ Sets/, 'the back button');
  assert.equal(searches, 2, 'both pages loaded');
  assert.match(body(), /<p class="muted">1 \/ 3 owned<\/p>/, 'the have / total line (one distinct number owned)');
  // Missing (default): every card of the set whose number isn't owned, in set order
  assert.deepEqual(opens(), ['mir-2', 'mir-3'], 'the owned #1 is excluded');
  assert.ok(!body().includes('data-open="own-1"'), 'the owned printing is not listed in Missing');
  assert.match(body(), /Missing 2 cards · \$0\.10 to complete <span class="muted">\(1 without a price\)<\/span>/);
  assert.match(body(), /#92 · rare/);
  assert.match(body(), /—<\/b>/, 'an unpriced card shows an em dash');
  // the rarity chips filter the list and the total
  chip('rare').onclick();
  assert.deepEqual(opens(), ['mir-3'], 'only the rare one');
  assert.match(body(), /Missing 1 card · \$0\.00 to complete/, 'mir3 has no price: counted, not priced');
  chip('mythic').onclick();
  assert.match(body(), /Missing 0 cards · \$0\.00 to complete/);
  // review (CodeRabbit): under a filter it says that rarity is complete, not the whole set
  assert.match(body(), /you own every mythic card in this set/, 'the empty-missing line under a filter');
  assert.ok(!body().includes('you own every card in this set'));
  chip('').onclick(); // All
  assert.match(body(), /Missing 2 cards · \$0\.10 to complete/);
  assert.ok(!body().includes('data-open="mir-1"'), '#1 is owned: it stays out of Missing');
  // the Owned tab: the cached owned card, same row style, with its quantity
  all['#setBody [data-set-tab]'][1].onclick();
  assert.deepEqual(opens(), ['own-1'], 'one owned card of this set');
  assert.match(body(), /own 2/);
  assert.match(body(), /#1 · uncommon/);
  chip('common').onclick();
  assert.match(body(), /No owned cards of this rarity\./);
  chip('').onclick();
  all['#setBody [data-set-tab]'][0].onclick(); // back to Missing
  // nothing entered saved data: the set's cards were never cached
  assert.deepEqual([...Object.keys(a.state().cards)], [...cardsBefore], 'nothing added to state.cards');
  // opening a row loads it through openCard as usual (that one card is cached, as today)
  await a.call('openFromEl', { dataset: { open: 'mir-2' } });
  assert.ok(a.state().cards['mir-2'], 'openCard cached the opened card');
  assert.match(a.element('#modalBody').innerHTML, /<h2>Opt<\/h2>/);
  // the complete set is cached per session: reopening makes no new searches
  const before = searches;
  await a.call('openSetDetail', 'mir');
  assert.equal(searches, before, 'the complete set came from the session cache');
  assert.match(body(), /Missing 2 cards/);
});

test('the set detail: unpriced cards are counted and marked, and a failed load shows the error + Retry', async () => {
  const mir2 = card('mir-2', { name: 'Opt', set: 'mir', set_name: 'Mirage', collector_number: '45', rarity: 'common', prices: { usd: '0.10' } });
  const mir3 = card('mir-3', { name: 'Lightning Bolt', set: 'mir', set_name: 'Mirage', collector_number: '92', rarity: 'rare', prices: { usd: null, usd_foil: null } });
  let respond = true;
  const a = app({ route: (url) => {
    if (url.pathname === '/sets') return ok({ data: [SET('mir', 'Mirage', 2, '1996-10-07')] });
    if (url.pathname === '/cards/search') return respond ? ok({ data: [mir2, mir3], has_more: false }) : failure(503);
    return failure(404);
  } });
  const body = () => a.element('#setBody').innerHTML;
  await a.call('openSetDetail', 'mir');
  assert.match(body(), /Missing 2 cards · \$0\.10 to complete <span class="muted">\(1 without a price\)<\/span>/);
  assert.match(body(), /—<\/b>/, 'an unpriced card shows an em dash');
  // a failed load says so, with a Retry that refetches (the failure isn't cached)
  respond = false;
  a.eval('setCardsCache.clear()');
  await a.call('openSetDetail', 'mir');
  assert.match(body(), /Couldn’t load this set’s cards\./);
  assert.ok(body().includes('id="setRetry"'), 'a Retry button');
  assert.equal(a.eval('setCardsCache.size'), 0, 'the failed load was not cached');
  respond = true;
  await a.element('#setRetry').onclick();
  assert.match(body(), /Missing 2 cards/, 'the retry refetched');
});

test('a stale set load stops when the modal changes, and the back button reopens the Sets list', async () => {
  let respond = true, pending = null;
  const a = app({ route: (url) => {
    if (url.pathname === '/sets') return ok({ data: [SET('mir', 'Mirage', 2, '1996-10-07'), SET('znr', 'Zendikar Rising', 100, '2020-09-25')] });
    if (url.pathname === '/cards/search') {
      if (respond) return ok({ data: [card('mir-1', { set: 'mir', set_name: 'Mirage', collector_number: '99' })], has_more: false });
      return new Promise((resolve) => { pending = () => resolve(ok({ data: [card('mir-late', { set: 'mir', set_name: 'Mirage', collector_number: '77' })], has_more: false })); });
    }
    return failure(404);
  } });
  a.call('cache', card('mir-own', { name: 'Sol Ring', set: 'mir', set_name: 'Mirage', collector_number: '1' }));
  a.call('addTo', 'collection', 'mir-own', false, 1);
  // a page load left pending when the modal changes: it must stop and cache nothing
  respond = false;
  a.eval('setCardsCache.clear()'); // the earlier successful load is cached; start a fresh one
  const loading = a.call('openSetDetail', 'mir');
  await new Promise((r) => setTimeout(r, 0)); // let the load reach its pending fetch
  a.call('hideModal'); // the modal changed: the pending load is stale
  await pending();
  await loading;
  assert.equal(a.eval('setCardsCache.size'), 0, 'a stale load caches nothing');
  assert.ok(!a.state().cards['mir-late'], 'nothing was cached from the stale page');
  // the back button reopens the Sets list, with counts recomputed from the collection
  respond = true;
  await a.call('openSetCompletion');
  await a.call('openSetDetail', 'mir');
  await a.element('#setBack').onclick();
  assert.match(a.element('#modalBody').innerHTML, /<h2>Set completion<\/h2>/, 'back on the Sets list');
  assert.match(a.element('#modalBody').innerHTML, /data-set="mir"/);
  assert.match(a.element('#modalBody').innerHTML, /50%/, 'mir: 1 of 2');
  assert.ok(!a.element('#modalBody').innerHTML.includes('id="setBody"'), 'the detail body is gone');
});

test('after adding a card from a set’s Missing list, reopening shows the new numbers', async () => {
  const a = app({ route: (url) => {
    if (url.pathname === '/sets') return ok({ data: [SET('mir', 'Mirage', 3, '1996-10-07')] });
    if (url.pathname === '/cards/search') return ok({ data: [card('mir-2', { name: 'Opt', set: 'mir', set_name: 'Mirage', collector_number: '45' })], has_more: false });
    return failure(404);
  } });
  a.call('cache', card('mir-own', { name: 'Sol Ring', set: 'mir', set_name: 'Mirage', collector_number: '1' }));
  a.call('addTo', 'collection', 'mir-own', false, 1);
  await a.call('openSetCompletion');
  assert.match(a.element('#modalBody').innerHTML, /33%/, 'mir: 1 of 3');
  await a.call('openSetDetail', 'mir');
  assert.match(a.element('#setBody').innerHTML, /Missing 1 card/, '#45 (the set\'s only other card) is missing');
  // the user adds #45 from the Missing list (the card popup, as usual), then reopens
  a.call('cache', card('mir-2', { name: 'Opt', set: 'mir', set_name: 'Mirage', collector_number: '45' }));
  a.call('addTo', 'collection', 'mir-2', false, 1);
  await a.call('openSetCompletion'); // a fresh open recomputes from the collection
  assert.match(a.element('#modalBody').innerHTML, /2 \/ 3 · 66%/, 'mir now: 2 of 3');
});
test('review: a set you own a card of never reads 0% — it says <1%', async () => {
  const a = app({ route: (url) => (url.pathname === '/sets' ? ok({ data: [{ code: 'c21', name: 'Commander 2021', card_count: 1067, released_at: '2021-04-23' }] }) : failure(404)) });
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false);
  await a.call('openSetCompletion');
  assert.match(a.element('#modalBody').innerHTML, /1 \/ 1067 · &lt;1%|1 \/ 1067 · <1%/);
});

test('review (Sonnet): a set search with no results is an empty set, not a load failure', async () => {
  const a = app({ route: (url) => (url.pathname === '/sets' ? ok({ data: [] }) : failure(404)) });
  a.call('cache', card('odd', { set: 'zzz', set_name: 'Odd Set' }));
  a.call('addTo', 'collection', 'odd', false);
  await a.call('openSetDetail', 'zzz');
  const body = a.element('#setBody').innerHTML;
  assert.ok(!body.includes('Couldn'), 'no endless "Couldn\'t load" + Retry');
  assert.match(body, /Missing 0 cards/);
});

test('review (Sonnet): once a set\'s cards load, the header counts against them; a card without a number isn\'t counted', async () => {
  const raw = (cn) => ({ id: 'r' + cn, name: 'Card ' + cn, collector_number: cn, rarity: 'common', prices: { usd: '0.10' }, image_uris: { small: '' } });
  const a = app({ route: (url) => (url.pathname === '/sets' ? ok({ data: [{ code: 'c21', name: 'Commander 2021', card_count: 999, released_at: '2021-04-23' }] })
    : ok({ data: ['262', '263', '264'].map(raw), has_more: false })) });
  a.call('cache', card()); // c21 #263
  a.call('cache', card('nonum', { collector_number: '' }));
  a.call('addTo', 'collection', 'sol-ring', false);
  a.call('addTo', 'collection', 'nonum', false);
  assert.deepEqual(json([...a.call('ownedBySet').get('c21').cns]), ['263'], 'the card with no number adds nothing');
  await a.call('openSetDetail', 'c21');
  const body = a.element('#setBody').innerHTML;
  assert.match(body, /1 \/ 3 owned/, 'counted against the 3 cards the set really lists, not card_count 999');
  assert.match(body, /Missing 2 cards/);
});

test('review (Sonnet): two sets with one name: the importer takes the last, as before', async () => {
  const a = app({ route: () => ok({ data: [{ code: 'aaa', name: 'Twin' }, { code: 'bbb', name: 'Twin' }] }) });
  assert.equal(await a.call('setCodeOfName', 'twin'), 'bbb');
});

// ---------------------------------------------------------------- backup reminder (release 21)
const DAY = 864e5;
const NOW = Date.UTC(2026, 10, 30); // a fixed "now": every reminder check takes its time as a parameter

test('backupDue: nothing under 10 cards, due when never backed up, quiet right after', () => {
  const a = app();
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 9);
  assert.equal(a.call('backupDue', NOW), false, 'a tiny collection is never nagged');
  a.call('addTo', 'collection', 'sol-ring', false, 1);
  assert.equal(a.call('cardCount'), 10, 'the collection plus decks is what counts');
  assert.equal(a.call('backupDue', NOW), true, 'never backed up: due right away');
  a.call('recordBackup', NOW);
  assert.equal(a.call('backupDue', NOW), false, 'just backed up, nothing changed since');
  assert.equal(a.call('backupDue', NOW + 20 * DAY), false, 'nothing changed: never nag, however old');
  assert.equal(a.call('lastBackupText', NOW), 'Last backup: today');
  assert.equal(a.call('lastBackupText', NOW + DAY), 'Last backup: yesterday');
  assert.equal(a.call('lastBackupText', NOW + 18 * DAY), 'Last backup: 18 days ago');
});

test('backupDue: 14 days only when the data changed; a snooze holds until it ends', () => {
  const a = app();
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 10);
  a.call('recordBackup', NOW);
  a.call('addTo', 'collection', 'sol-ring', true, 1); // a new copy: the data changed since the backup
  assert.equal(a.call('backupDue', NOW + 13 * DAY), false, '13 days: not yet');
  assert.equal(a.call('backupDue', NOW + 14 * DAY), true, '14 days: due');
  a.state().settings.backupSnooze = NOW + 17 * DAY;
  assert.equal(a.call('backupDue', NOW + 17 * DAY - 1), false, 'snoozed');
  assert.equal(a.call('backupDue', NOW + 17 * DAY), true, 'the snooze ends and it is due again');
  a.eval('saveBlocked = "newer data"');
  assert.equal(a.call('backupDue', NOW + 17 * DAY), false, 'saving paused: never nag');
  a.eval('saveBlocked = null');
  assert.equal(a.call('backupDue', NOW + 17 * DAY), true, 'saving works again');
});

test('backupDue: a 20+ card import is a big change, due right away; a small one waits for 14 days', async () => {
  const route = (url, body) => (url.pathname === '/cards/collection' ? ok({ data: body.identifiers.map(() => card()) }) : failure(404));
  const a = app({ route });
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 10);
  a.call('recordBackup', NOW);
  await a.call('importList', Array(25).fill('1 Sol Ring').join('\n'), 'collection', () => {});
  assert.equal(a.call('cardCount'), 35);
  assert.equal(a.call('backupDue', NOW + DAY), true, 'a big import shows the reminder right away, not 14 days later');
  a.call('recordBackup', NOW + DAY);
  await a.call('importList', '1 Opt\n2 Opt', 'collection', () => {});
  assert.equal(a.call('backupDue', NOW + 2 * DAY), false, 'a small import changed the data but is no big change');
  a.eval('bigImports++'); // only an import that added 20+ cards sets it
  assert.equal(a.call('backupDue', NOW + 2 * DAY), true);
});

test('dataSig: copies and decks matter; the card cache, settings and recent scans do not', () => {
  const a = app();
  a.call('cache', card());
  a.call('cache', card('opt', { name: 'Opt', oracle_id: 'opt-oracle' }));
  a.call('addTo', 'collection', 'sol-ring', false, 2);
  const sig = a.call('dataSig');
  assert.match(sig, /^[0-9a-z]+$/, 'a short base-36 fingerprint');
  a.state().settings.sound = false; // settings
  assert.equal(a.call('dataSig'), sig);
  a.state().recent.push({ cardId: 'sol-ring', foil: false, t: 1, dest: 'none' }); // recent scans
  assert.equal(a.call('dataSig'), sig);
  a.call('cache', card('fresh', { name: 'Fresh', oracle_id: 'fresh-oracle' })); // the card cache
  assert.equal(a.call('dataSig'), sig);
  a.call('addTo', 'collection', 'sol-ring', false, 1); // a copy added
  assert.notEqual(a.call('dataSig'), sig);
  const d = a.call('createDeck', 'Deck'); // a deck changed
  a.call('addTo', d.id, 'opt', false, 1);
  assert.notEqual(a.call('dataSig'), sig);
});

test('the backup banner: shown when due, Later snoozes 3 days and hides it', () => {
  const a = app();
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 10);
  a.call('renderBackupBanner', NOW);
  const b = a.element('#backupBanner');
  assert.ok(!b.classList.contains('hidden'), 'never backed up: shown');
  assert.match(b.innerHTML, /Your cards live only on this phone\./);
  assert.match(b.innerHTML, /Last backup: never/);
  a.state().settings.backupAt = NOW - 18 * DAY;
  a.call('renderBackupBanner', NOW);
  assert.match(b.innerHTML, /Last backup: 18 days ago/);
  a.element('#backupLater').onclick();
  assert.equal(a.state().settings.backupSnooze, NOW + 3 * DAY, 'snoozed 3 days from that render');
  assert.ok(b.classList.contains('hidden'), 'Later hides the banner');
  assert.equal(a.call('backupDue', NOW + DAY), false, 'and it stays quiet through the snooze');
  a.call('recordBackup', NOW); // recording a backup clears the snooze too
  assert.equal(a.state().settings.backupSnooze, 0);
});

test('the banner: Back up now records and hides on success, stays on a cancelled share', async () => {
  const a = app();
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 10);
  a.eval('exportBackup = async () => true'); // the file was shared (or downloaded)
  a.call('renderBackupBanner', NOW);
  const b = a.element('#backupBanner');
  await a.element('#backupNow').onclick();
  assert.ok(a.state().settings.backupAt > 0, 'the backup is recorded');
  assert.equal(a.state().settings.backupSig, a.call('dataSig'), 'of the data it holds');
  assert.ok(b.classList.contains('hidden'), 'backed up: the banner hides');
  assert.match(a.element('#toast').innerHTML, /Backup saved/);
  assert.equal(a.call('backupDue', Date.now()), false, 'and is not due again');
  a.state().settings.backupAt = 0; a.state().settings.backupSig = ''; // as if never backed up
  a.eval('exportBackup = async () => false'); // the user cancelled the share sheet
  a.call('renderBackupBanner', NOW);
  await a.element('#backupNow').onclick();
  assert.equal(a.state().settings.backupAt, 0, 'a cancelled share records nothing');
  assert.ok(!b.classList.contains('hidden'), 'the banner stays');
});

test('Settings: Export backup records only on success, and the Last backup line follows', async () => {
  const a = app();
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 10);
  a.element('#settingsBtn').onclick();
  assert.match(a.element('#modalBody').innerHTML, /id="lastBackup"/, 'a line under the buttons');
  assert.match(a.element('#modalBody').innerHTML, /Last backup: never/);
  a.eval('exportBackup = async () => false');
  await a.element('#bkExport').onclick();
  assert.equal(a.state().settings.backupAt, 0, 'a cancelled share records nothing');
  a.eval('exportBackup = async () => true');
  await a.element('#bkExport').onclick();
  assert.ok(a.state().settings.backupAt > 0, 'a successful export is recorded');
  assert.equal(a.state().settings.backupSig, a.call('dataSig'));
  assert.equal(a.element('#lastBackup').textContent, 'Last backup: today', 'the line updates when a backup is recorded');
  assert.equal(a.call('backupDue', Date.now()), false);
});

test('an old save without the backup keys loads with the defaults; no schema change', () => {
  const raw = JSON.stringify(saved({ collection: [{ cardId: 'sol-ring', qty: 12, added: 1 }] }));
  const a = app({ raw });
  assert.deepEqual(json(a.state().settings), { dest: 'none', sound: true, exact: true, searchOwned: false, tradeOnly: false, oldCards: false, alsoCollection: false, cond: 'NM', lang: 'en', backupAt: 0, backupSig: '', backupSnooze: 0, camId: '', camLabel: '', jig: false, jigCamId: '', jigCamLabel: '', guide: 92 });
  assert.equal(a.state().schema, 2);
  assert.equal(a.call('backupDue', NOW), true, 'an existing collection that was never backed up: due once, as intended');
  a.call('addTo', 'collection', 'sol-ring', false);
  a.flush();
  const data = JSON.parse(a.stored.get(storageKey));
  assert.equal(data.schema, 2, 'the new keys are additive: no SCHEMA bump');
  assert.deepEqual({ backupAt: data.settings.backupAt, backupSig: data.settings.backupSig, backupSnooze: data.settings.backupSnooze }, { backupAt: 0, backupSig: '', backupSnooze: 0 });
});

test('review (CodeRabbit): the set search asks for rare variations; a failed load keeps the Owned tab working', async () => {
  const ownedTab = { dataset: { setTab: 'owned' } };
  const a = app({
    route: (url) => (url.pathname === '/sets' ? ok({ data: [] }) : failure(503, 'down')),
    all: { '#setBody [data-set-tab]': [ownedTab] },
  });
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 2);
  await a.call('openSetDetail', 'c21');
  const search = a.requests.find((r) => r.url.pathname === '/cards/search');
  assert.equal(search.url.searchParams.get('include_variations'), 'true');
  const body = () => a.element('#setBody').innerHTML;
  assert.match(body(), /Couldn’t load this set’s cards/);
  assert.match(body(), /data-set-tab="owned"/, 'the tabs stay');
  ownedTab.onclick(); // tap Owned
  assert.match(body(), /own 2/, 'Owned lists the collection’s card even though the search failed');
  assert.ok(!body().includes('Couldn’t load'));
});

test('review (Sonnet): a restored backup counts as the latest backup, so no reminder right after it', async () => {
  const a = app();
  a.element('#settingsBtn').onclick();
  const collection = [{ cardId: 'sol-ring', qty: 12, cond: 'NM', lang: 'en' }];
  await a.element('#bkImport').onchange({ target: { files: [{ text: async () => JSON.stringify({ app: 'mtgscan', ...saved({ schema: 2, collection }) }) }] } });
  assert.ok(a.state().settings.backupAt > 0);
  assert.equal(a.state().settings.backupSig, a.call('dataSig'));
  assert.equal(a.call('backupDue', Date.now()), false);
});

test('review (Sonnet): a wrong clock can\'t silence the reminder', () => {
  const a = app();
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 10);
  a.state().settings.backupSnooze = NOW + 400 * DAY; // snoozed while the clock was a year ahead
  assert.equal(a.call('backupDue', NOW), true, 'a snooze longer than 3 days is ignored');
  a.state().settings.backupSnooze = 0;
  a.state().settings.backupAt = NOW + 400 * DAY; a.state().settings.backupSig = 'old';
  assert.equal(a.call('backupDue', NOW), true, 'a backup "in the future" counts as never');
});

test('review (Sonnet): one export at a time; a download says to check Files; the fingerprint is taken when the file is built', async () => {
  const a = app();
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 10);
  a.eval('exporting = true');
  assert.equal(await a.call('exportBackup'), null, 'a second tap while the share sheet is open does nothing');
  a.eval('exporting = false');
  const sigThen = a.call('dataSig');
  a.call('addTo', 'collection', 'sol-ring', false, 1); // changed while the share sheet was open
  a.call('backupDone', { how: 'downloaded', sig: sigThen });
  assert.match(a.element('#toast').innerHTML, /Backup downloaded — check your Files/);
  assert.equal(a.state().settings.backupSig, sigThen, 'the file’s data, not what changed after');
  assert.notEqual(a.call('dataSig'), sigThen, 'so the later change is still unbacked');
});

test('review (Sonnet): the banner isn\'t rebuilt when nothing it says changed', () => {
  const a = app();
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 10);
  a.call('renderBackupBanner', NOW);
  const b = a.element('#backupBanner');
  b.innerHTML += '<!-- marker -->';
  a.call('renderBackupBanner', NOW);
  assert.match(b.innerHTML, /marker/, 'same text: left as it is');
  a.state().settings.backupAt = NOW - 20 * DAY;
  a.call('renderBackupBanner', NOW);
  assert.ok(!b.innerHTML.includes('marker') && /20 days ago/.test(b.innerHTML), 'new text: rebuilt');
});

test('review (CodeRabbit): a big import made while the share sheet was open still reminds; a restore clears earlier ones', async () => {
  const a = app();
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 10);
  a.call('recordBackup', NOW); // backed up
  const r = { how: 'shared', sig: a.call('dataSig'), imports: a.eval('bigImports') }; // the file is built…
  a.eval('bigImports++'); a.call('addTo', 'collection', 'sol-ring', false, 20); // …then a big import lands before the sheet closes
  a.call('backupDone', r);
  assert.equal(a.call('backupDue', a.eval('Date.now()') + 1000), true, 'the import isn\u2019t in that backup: remind right away');
  // a restore makes the restored data the baseline: earlier big imports no longer count
  a.element('#settingsBtn').onclick();
  await a.element('#bkImport').onchange({ target: { files: [{ text: async () => JSON.stringify({ app: 'mtgscan', ...saved({ schema: 2, collection: [{ cardId: 'sol-ring', qty: 12, cond: 'NM', lang: 'en' }] }) }) }] } });
  a.call('addTo', 'collection', 'sol-ring', false, 1);
  assert.equal(a.call('backupDue', a.eval('Date.now()') + 1000), false, 'one card after a restore waits the usual 14 days');
});

// ---------------------------------------------------------------- camera choice (release 23)
const IPHONE_CAMS = [
  { id: 'front', label: 'Front Camera' }, { id: 'wide', label: 'Back Camera' },
  { id: 'ultra', label: 'Back Ultra Wide Camera' }, { id: 'tele', label: 'Back Telephoto Camera' },
  { id: 'triple', label: 'Back Triple Camera' },
];
/** A fake phone: getUserMedia opens the camera asked for (deviceId exact) or the first back one. */
function phone({ cams = IPHONE_CAMS, fail = {}, defaultId = 'wide' } = {}) {
  const opened = [], streams = [];
  const md = {
    async enumerateDevices() { return cams.map((c) => ({ kind: 'videoinput', deviceId: c.id, label: c.label })); },
    async getUserMedia(c) {
      const id = c.video.deviceId?.exact || defaultId;
      opened.push(c.video.deviceId ? id : 'default');
      if (fail[id]) { const e = new Error(fail[id]); e.name = fail[id]; throw e; }
      const track = { stopped: false, stop() { this.stopped = true; }, getSettings: () => ({ deviceId: id }) };
      const stream = { id, track, getVideoTracks: () => [track], getTracks: () => [track] };
      streams.push(stream);
      return stream;
    },
  };
  return { md, opened, streams };
}
function camApp(p) {
  const a = app({ mediaDevices: p.md });
  Object.assign(a.element('#video'), { play: async () => {} });
  a.eval('getWorker = () => new Promise(() => {})'); // no OCR worker in these tests
  return a;
}
const settle = () => new Promise((r) => setImmediate(r));

test('camName: iPhone lenses get short names; other labels stay as they are', () => {
  const a = app();
  assert.equal(a.call('camName', 'Back Ultra Wide Camera', 0), 'Ultra wide (0.5×)');
  assert.equal(a.call('camName', 'Back Camera', 0), 'Wide (1×)');
  assert.equal(a.call('camName', 'Back Triple Camera', 0), 'Auto (all lenses)');
  assert.equal(a.call('camName', 'camera2 0, facing back', 0), 'camera2 0, facing back');
  assert.equal(a.call('camName', '', 2), 'Camera 3', 'no label (camera not allowed yet)');
});

test('the camera picker: hidden until the camera runs, back cameras first, the one in use selected', async () => {
  const p = phone(), a = camApp(p);
  a.call('renderCamPicker');
  assert.ok(a.element('#camPick').classList.contains('hidden'));
  await a.call('startCamera'); await settle();
  const sel = a.element('#camSelect');
  assert.ok(!a.element('#camPick').classList.contains('hidden'));
  assert.equal(a.element('#camShort').textContent, '1×', 'the chip says which lens');
  const names = [...sel.innerHTML.matchAll(/<option[^>]*>([^<]*)</g)].map((m) => m[1]);
  assert.deepEqual(names, ['Wide (1×)', 'Ultra wide (0.5×)', 'Telephoto', 'Auto (all lenses)', 'Front']);
  assert.match(sel.innerHTML, /value="wide" selected/);
  a.call('stopCamera');
  assert.ok(a.element('#camPick').classList.contains('hidden'), 'hidden again once the camera stops');
});

test('one camera: no picker', async () => {
  const p = phone({ cams: [{ id: 'wide', label: 'Back Camera' }] }), a = camApp(p);
  await a.call('startCamera'); await settle();
  assert.ok(a.element('#camPick').classList.contains('hidden'));
});

test('switching camera stops the old one first, opens the chosen one and remembers it', async () => {
  const p = phone(), a = camApp(p);
  await a.call('startCamera'); await settle();
  await a.element('#camSelect').onchange({ target: { value: 'ultra' } });
  assert.deepEqual(p.opened, ['default', 'ultra']);
  assert.equal(p.streams[0].track.stopped, true, 'the old camera was stopped');
  assert.equal(a.element('#video').srcObject, p.streams[1]);
  assert.equal(a.state().settings.camId, 'ultra');
  assert.equal(a.state().settings.camLabel, 'Back Ultra Wide Camera');
  assert.match(a.element('#camSelect').innerHTML, /value="ultra" selected/);
  assert.equal(a.element('#camShort').textContent, '0.5×');
  // next time the camera starts, the saved one opens straight away
  a.call('stopCamera');
  await a.call('startCamera'); await settle();
  assert.equal(p.opened.at(-1), 'ultra');
});

test('a saved camera that is gone falls back to the default; a refused permission still fails', async () => {
  let p = phone({ fail: { gone: 'NotFoundError' } }), a = camApp(p);
  Object.assign(a.state().settings, { camId: 'gone', camLabel: '' });
  assert.equal(await a.call('startCamera'), true);
  assert.deepEqual(p.opened, ['gone', 'default']);
  p = phone({ fail: { wide: 'NotAllowedError', tele: 'NotAllowedError' } }); a = camApp(p);
  Object.assign(a.state().settings, { camId: 'tele' });
  assert.equal(await a.call('startCamera'), false);
  assert.deepEqual(p.opened, ['tele'], 'no second prompt after a refusal');
});

test('the saved camera under a new id (same label) is found again', async () => {
  const p = phone({ fail: { 'old-id': 'OverconstrainedError' } }), a = camApp(p);
  Object.assign(a.state().settings, { camId: 'old-id', camLabel: 'Back Telephoto Camera' });
  await a.call('startCamera'); // no waiting: the move to the saved lens is done before a scan can start
  assert.deepEqual(p.opened, ['old-id', 'default', 'tele']);
  assert.equal(a.state().settings.camId, 'tele', 'the new id is saved');
});

test('a camera that won\'t open goes back to the previous one, and says so', async () => {
  const p = phone({ fail: { tele: 'NotReadableError' } }), a = camApp(p);
  await a.call('startCamera'); await settle();
  await a.call('switchCamera', 'tele');
  assert.deepEqual(p.opened, ['default', 'tele', 'wide']);
  assert.equal(a.element('#video').srcObject, p.streams[1]);
  assert.equal(a.state().settings.camId, '', 'nothing saved');
  assert.match(a.element('#toast').innerHTML, /Couldn’t open that camera/);
});

test('stopping the camera during a switch leaves nothing running', async () => {
  const p = phone(), a = camApp(p);
  await a.call('startCamera'); await settle();
  const gum = p.md.getUserMedia;
  p.md.getUserMedia = async (c) => { a.call('stopCamera'); return gum(c); }; // the app goes to the background mid-switch
  await a.call('switchCamera', 'ultra');
  assert.equal(p.streams[1].track.stopped, true, 'the new camera was closed again');
  assert.equal(a.eval('cam.stream'), null);
});

test('review (Sonnet): no scan while the lens changes; the shutter is off and auto-scan waits', async () => {
  const p = phone(), a = camApp(p);
  await a.call('startCamera');
  let release;
  const gum = p.md.getUserMedia;
  p.md.getUserMedia = (c) => new Promise((r) => { release = () => r(gum(c)); });
  const switching = a.call('switchCamera', 'ultra');
  await settle();
  assert.equal(a.eval('camSwitching'), true);
  assert.equal(a.element('#shutterBtn').disabled, true, 'shutter off during the switch');
  assert.equal(a.element('#camSelect').disabled, true);
  const ocrBefore = a.eval('cam.busy');
  await a.call('scanOnce');
  assert.equal(a.eval('cam.busy'), ocrBefore, 'the shutter did nothing on the dead frame');
  release(); await switching;
  assert.equal(a.element('#shutterBtn').disabled, false, 'shutter back on');
  assert.equal(a.eval('cam.lastSeen'), null);
});

test('review (Sonnet): starting the camera waits for a switch in flight, so only one camera opens at a time', async () => {
  const p = phone(), a = camApp(p);
  await a.call('startCamera');
  let release, open = 0, most = 0;
  const gum = p.md.getUserMedia;
  p.md.getUserMedia = async (c) => {
    open++; most = Math.max(most, open);
    try { if (c.video.deviceId?.exact === 'ultra') await new Promise((r) => { release = r; }); return await gum(c); } finally { open--; }
  };
  const switching = a.call('switchCamera', 'ultra');
  await settle();
  a.call('stopCamera'); // the app went to the background…
  const starting = a.call('startCamera'); // …and came back while the switch was still opening the lens
  await settle();
  assert.equal(open, 1, 'the start waits');
  release(); await switching; assert.equal(await starting, true);
  assert.equal(most, 1);
  assert.equal(p.streams.filter((st) => !st.track.stopped).length, 1, 'exactly one camera running');
  assert.equal(a.element('#video').srcObject, a.eval('cam.stream'));
});

test('review (Sonnet): a saved lens that won\'t open isn\'t retried by itself; picking it still tries', async () => {
  const p = phone({ fail: { tele: 'NotReadableError' } }), a = camApp(p);
  Object.assign(a.state().settings, { camId: 'tele', camLabel: 'Back Telephoto Camera' });
  assert.equal(await a.call('startCamera'), true);
  assert.deepEqual(p.opened, ['tele', 'default'], 'the label match is the same failed lens: not tried again');
  await a.call('switchCamera', 'tele');
  assert.deepEqual(p.opened, ['tele', 'default', 'tele', 'wide'], 'a tap tries it, then goes back');
  assert.equal(a.element('#camSelect').value, 'wide', 'the picker shows the lens in use, not the failed pick');
});

test('review (Sonnet): when no camera will open after a switch, the camera message explains and offers Try again', async () => {
  const p = phone(), a = camApp(p);
  await a.call('startCamera');
  p.md.getUserMedia = async () => { const e = new Error('Could not start video source'); e.name = 'NotReadableError'; throw e; };
  await a.call('switchCamera', 'ultra');
  assert.equal(a.eval('cam.stream'), null);
  assert.ok(!a.element('#camMsg').classList.contains('hidden'));
  assert.match(a.element('#camMsg').innerHTML, /Could not start video source[\s\S]*Try again/);
});

test('review (Sonnet): the picker isn\'t rebuilt when nothing changed (a devicechange can\'t close it)', async () => {
  const p = phone(), a = camApp(p);
  await a.call('startCamera');
  const sel = a.element('#camSelect');
  sel.innerHTML += '<!-- marker -->';
  await a.call('listCameras');
  assert.match(sel.innerHTML, /marker/);
});

test('review (Sonnet): only "front" labels count as front cameras', () => {
  const a = app();
  assert.equal(a.call('isFrontCam', 'Front Camera'), true);
  assert.equal(a.call('isFrontCam', 'camera2 1, facing front'), true);
  assert.equal(a.call('isFrontCam', 'USB user camera'), false);
  assert.equal(a.call('isFrontCam', 'Back Camera'), false);
});

test('review (Sonnet 2): a lens that never answers times out and goes back; one that turns up late is closed', async () => {
  const p = phone(), a = camApp(p);
  await a.call('startCamera');
  const gum = p.md.getUserMedia;
  let late;
  p.md.getUserMedia = (c) => c.video.deviceId?.exact === 'tele' ? new Promise((r) => { late = () => r(gum(c)); }) : gum(c);
  const switching = a.call('switchCamera', 'tele');
  await settle();
  a.advance(10000);
  await switching;
  assert.equal(a.eval('camSwitching'), false, 'the lock is free again');
  assert.equal(a.element('#video').srcObject, a.eval('cam.stream'));
  assert.match(a.element('#toast').innerHTML, /Couldn’t open that camera/);
  late(); await settle(); await settle();
  assert.equal(p.streams.at(-1).track.stopped, true, 'the late telephoto stream was closed');
  assert.equal(p.streams.filter((st) => !st.track.stopped).length, 1);
});

test('review (Sonnet 2): a switch waits for a scan that is reading; that scan leaves the shutter off', async () => {
  const p = phone(), a = camApp(p);
  await a.call('startCamera');
  a.eval('cam.busy = true'); // a scan is reading the old lens
  const switching = a.call('switchCamera', 'ultra');
  await settle();
  assert.equal(p.streams[0].track.stopped, false, 'the old lens stays on until the read is done');
  a.eval('cam.busy = false');
  a.advance(50);
  await switching;
  assert.equal(p.streams[0].track.stopped, true);
  assert.equal(a.state().settings.camId, 'ultra');
});

// ---------------------------------------------------------------- scan jig (release 24)
test('calibAdvice: a lined-up card is OK; off-centre or off-size cards name the shim or spacer that fixes it', () => {
  const a = app(), guide = { x: 100, y: 100, w: 630, h: 880 }; // 10 px per mm
  const ok = json(a.call('calibAdvice', { ...guide }, guide));
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.lines, ['Ends ✓', 'Sides ✓', 'Height ✓']);
  // 3 mm high in the picture (toward the chute, uphill) and 2 mm left
  const off = json(a.call('calibAdvice', { x: 80, y: 70, w: 630, h: 880 }, guide));
  assert.equal(off.ok, false);
  assert.equal(off.lines[0], 'Card is 3 mm toward the chute: add 3 mm to both end shims');
  assert.equal(off.lines[1], 'Card is 2 mm left: move the phone 2 mm left (side shim)');
  assert.equal(a.call('calibAdvice', { x: 100, y: 130, w: 630, h: 880 }, guide).lines[0], 'Card is 3 mm toward the back wall: take 3 mm off both end shims');
  // 104% of the guide: the phone is too low by about 0.04 × 66 mm
  const big = json(a.call('calibAdvice', { x: 87, y: 82, w: 655, h: 915 }, guide));
  assert.equal(big.lines[2], 'Card is 104% of the guide: add about 3 mm of spacers on each pillar');
  assert.match(a.call('calibAdvice', { x: 113, y: 118, w: 605, h: 845 }, guide).lines[2], /96% of the guide: take off about 3 mm/);
});

test('guide size: the saved size sets the guide height; an unknown value falls back to Full', () => {
  const a = app(), set = [];
  a.element('#camera').style = { setProperty: (k, v) => set.push([k, v]) };
  a.state().settings.guide = 50; a.call('applyGuide');
  a.state().settings.guide = 33; a.call('applyGuide');
  assert.deepEqual(set, [['--guide-h', '50%'], ['--guide-h', '92%']]);
});

test('jig mode: the first start picks the Auto lens and saves it apart from the hand-held lens, and starts auto-scan', async () => {
  const p = phone(), a = camApp(p);
  Object.assign(a.state().settings, { camId: 'ultra', camLabel: 'Back Ultra Wide Camera', jig: true });
  await a.call('startCamera'); await settle();
  assert.deepEqual(p.opened, ['default', 'triple'], 'no jig lens saved yet: the default opens, then the Auto lens');
  assert.equal(a.state().settings.jigCamId, 'triple');
  assert.equal(a.state().settings.camId, 'ultra', 'the hand-held choice is kept');
  assert.equal(a.eval('cam.auto'), true, 'auto-scan starts with the camera in the jig');
  // picking another lens in the jig is remembered for the jig only
  await a.element('#camSelect').onchange({ target: { value: 'wide' } });
  assert.equal(a.state().settings.jigCamId, 'wide');
  assert.equal(a.state().settings.camId, 'ultra');
  // out of the jig: back to the hand-held lens, and auto-scan isn't started by the toggle
  a.call('stopAuto');
  await a.call('setJig', false);
  assert.equal(p.opened.at(-1), 'ultra');
  assert.equal(a.eval('cam.auto'), false);
  a.call('stopCamera');
});

test('jig mode: a card sliding into the guide counts as a gap, so a second copy of the same card is added', () => {
  let level = 0;
  const a = app({ pixels: (w, h) => new Uint8ClampedArray(w * h * 4).fill(level) });
  Object.assign(a.element('#video'), { videoWidth: 200, videoHeight: 280 });
  for (const s of ['#camera', '#guide']) a.element(s).getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 280 });
  a.state().settings.jig = true;
  a.eval('cam.auto = true; cam.stream = {}; cam.gap = false; cam.lastSeen = "sol-ring-oracle"');
  a.call('watchMotion');
  level = 5; a.advance(100); // a small change (light flicker, noise): not a new card
  assert.equal(a.eval('cam.gap'), false);
  level = 120; a.advance(100); // a card slides in
  assert.equal(a.eval('cam.gap'), true);
  assert.equal(a.eval('cam.lastSeen'), null, 'two fresh frames must agree on the new card');
  a.eval('cam.auto = false'); a.flush();
});

test('jig mode: an unreadable name says glare only when the name box is blown out, else points at Calibrate', async () => {
  for (const [fill, want] of [[255, /^Glare on the name/], [0, /tap Calibrate$/]]) {
    const a = app({ pixels: (w, h) => new Uint8ClampedArray(w * h * 4).fill(fill),
      mediaDevices: { getUserMedia: async () => ({ getVideoTracks: () => [] }) },
      ocr: Array(12).fill('Spectral Shiver'), route: () => failure(404) });
    Object.assign(a.state().settings, { exact: false, sound: false, jig: true });
    Object.assign(a.element('#video'), { videoWidth: 200, videoHeight: 280, play: async () => {} });
    for (const s of ['#camera', '#guide']) a.element(s).getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 280 });
    a.eval('getWorker = async () => ({ setParameters: async () => {}, recognize: async () => ({ data: { text: "Spectral Shiver" } }) })');
    await a.call('startAuto');
    try {
      for (let f = 0; f < 3; f++) { if (f) a.advance(150); await new Promise((r) => setImmediate(r)); }
      assert.match(a.element('#scanStatus').textContent, want);
      assert.ok(a.element('#camera').classList.contains('glare'), 'red outline either way');
    } finally { a.call('stopAuto'); a.flush(); }
  }
});

test('review: the chute watcher ignores a lens change, and comes back when Jig is ticked again during auto-scan', async () => {
  let level = 0;
  const a = app({ pixels: (w, h) => new Uint8ClampedArray(w * h * 4).fill(level) });
  Object.assign(a.element('#video'), { videoWidth: 200, videoHeight: 280 });
  for (const s of ['#camera', '#guide']) a.element(s).getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 280 });
  a.state().settings.jig = true;
  a.eval('cam.auto = true; cam.stream = {}; cam.gap = false');
  a.call('watchMotion');
  a.eval('camSwitching = true'); level = 120; a.advance(100); // the new lens's first frames
  a.eval('camSwitching = false; cam.switchedAt = Date.now()'); level = 60; a.advance(100); // just after: still settling
  assert.equal(a.eval('cam.gap'), false, 'a lens change is not a new card');
  // unticking Jig retires the watcher; ticking it again while auto-scan runs starts a new one
  a.eval('cam.stream = null'); // no lens to restore in this test
  await a.call('setJig', false); a.advance(100);
  await a.call('setJig', true);
  a.eval('cam.stream = {}; cam.switchedAt = 0');
  a.advance(100); level = 200; a.advance(100);
  assert.equal(a.eval('cam.gap'), true, 'the watcher runs again');
  assert.equal(a.eval('cam.motionGen'), 2, 'one new watcher for the re-tick');
  a.eval('cam.auto = false'); a.flush();
});

test('review (CodeRabbit): a read that began before a card slid in is dropped, so one fresh frame cannot add it', async () => {
  const a = app({ mediaDevices: { getUserMedia: async () => ({ getVideoTracks: () => [] }) },
    ocr: Array(4).fill('Sol Ring'), route: () => ok(card()) });
  Object.assign(a.state().settings, { exact: false, sound: false });
  Object.assign(a.element('#video'), { videoWidth: 200, videoHeight: 280, play: async () => {} });
  for (const s of ['#camera', '#guide']) a.element(s).getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 280 });
  // the card moves (the chute watcher fires) while the first read is under way
  a.eval('identifyNearGuide = async () => ({ card: { ...(' + JSON.stringify(card()) + ') }, text: "Sol Ring" })');
  a.eval('globalThis.reads = 0; const _id = identifyNearGuide; identifyNearGuide = async (...x) => { const r = await _id(...x); if (!reads++) { cam.moves++; cam.gap = true; cam.lastSeen = null; } return r; }');
  await a.call('startAuto');
  try {
    for (let f = 0; f < 3 && !a.state().recent.length; f++) { if (f) a.advance(150); await new Promise((r) => setImmediate(r)); }
    assert.equal(a.state().recent.length, 1);
    // read 1 was under way when the card moved: dropped. Reads 2 and 3 are the two fresh frames that agree.
    assert.equal(a.eval('reads'), 3, 'added on the second fresh frame, not on the stale one plus one');
  } finally { a.call('stopAuto'); a.flush(); }
});

test('review (CodeRabbit): ticking Jig starts auto-scan only on the Scan tab in Multi', async () => {
  const p = phone(), a = camApp(p);
  await a.call('startCamera'); await settle();
  a.element('#view-scan').classList.remove('active');
  await a.call('setJig', true);
  assert.equal(a.eval('cam.auto'), false, 'not from another tab');
  await a.call('setJig', false);
  a.element('#view-scan').classList.add('active');
  await a.call('setJig', true);
  assert.equal(a.eval('cam.auto'), true);
  a.call('stopCamera');
});

// ---------------------------------------------------------------- sorting (release 25)
const sortApp = () => {
  const a = app();
  const add = (dest, id, name, type, o = {}) => {
    a.call('cache', card(id, { name, type_line: type, oracle_id: id + '-oracle', ...o }));
    a.call('addTo', dest, id, false, 1, o.board || 'main');
  };
  return { a, add };
};
const ids = (html) => [...html.matchAll(/data-id="([^"]+)"/g)].map((m) => m[1]);
const heads = (html) => [...html.matchAll(/<li class="type-head">([^<]+)<\/li>/g)].map((m) => m[1]);

test('collection sorts by card type (artifact creatures are creatures, artifact lands are lands) and by oldest', () => {
  const { a, add } = sortApp();
  add('collection', 'land', 'Forest', 'Basic Land — Forest');
  add('collection', 'golem', 'Golem', 'Artifact Creature — Golem');
  add('collection', 'bolt', 'Bolt', 'Instant');
  add('collection', 'vault', 'Vault', 'Artifact Land');
  add('collection', 'ring', 'Ring', 'Artifact');
  add('collection', 'odd', 'Odd', 'Conspiracy');
  a.element('#collSort').value = 'type';
  a.call('renderCollection');
  assert.deepEqual(ids(a.element('#collList').innerHTML), ['golem', 'bolt', 'ring', 'land', 'vault', 'odd']);
  a.call('addTo', 'collection', 'golem', false, 2);
  const before = json(a.state().collection);
  a.call('renderCollection');
  assert.deepEqual(heads(a.element('#collList').innerHTML), ['Creatures (3)', 'Instants (1)', 'Artifacts (1)', 'Lands (2)', 'Other (1)'],
    'a heading before each type group, counting copies');
  assert.match(a.element('#collList').innerHTML, /<li class="type-head">Creatures \(3\)<\/li><li [^>]*data-id="golem"/);
  a.element('#collSort').value = 'oldest';
  a.call('renderCollection');
  assert.deepEqual(ids(a.element('#collList').innerHTML), ['land', 'golem', 'bolt', 'vault', 'ring', 'odd']);
  assert.deepEqual(heads(a.element('#collList').innerHTML), [], 'headings only for the Card type sort');
  a.element('#collSort').value = 'recent';
  a.call('renderCollection');
  assert.deepEqual(ids(a.element('#collList').innerHTML), ['odd', 'ring', 'vault', 'bolt', 'golem', 'land']);
  assert.deepEqual(json(a.state().collection), before, 'sorting never reorders or changes the saved collection');
});

test('entries saved without an added time sort last, newest and oldest first alike, in saved order', () => {
  const { a } = sortApp();
  const C = { a: { name: 'A' }, b: { name: 'B' }, c: { name: 'C' }, d: { name: 'D' } };
  const list = [{ cardId: 'a' }, { cardId: 'b', added: 200 }, { cardId: 'c' }, { cardId: 'd', added: 100 }];
  a.eval('globalThis.C = ' + JSON.stringify(C));
  const sorted = (s) => json(a.call('sortCards', list, s, a.eval('(e) => C[e.cardId]'))).map((e) => e.cardId);
  assert.deepEqual(sorted('recent'), ['b', 'd', 'a', 'c']);
  assert.deepEqual(sorted('oldest'), ['d', 'b', 'a', 'c']);
  assert.deepEqual(list.map((e) => e.cardId), ['a', 'b', 'c', 'd'], 'the list passed in is not reordered');
});

test('the collection sort is remembered on this device, apart from the saved data', () => {
  const { a } = sortApp();
  a.element('#collSort').value = 'type';
  a.element('#collSort').onchange();
  assert.deepEqual(JSON.parse(a.stored.get('mtgscan.sort')), { coll: 'type' });
  assert.equal(a.call('sortPref', 'coll', a.eval('COLL_SORTS'), 'recent'), 'type');
  a.flush();
  assert.equal(a.stored.get(storageKey), undefined, 'picking a sort saves nothing to the collection data');
  const b = sortApp().a; // a fresh page: nothing picked this session
  b.stored.set('mtgscan.sort', JSON.stringify({ coll: 'nonsense' }));
  assert.equal(b.call('sortPref', 'coll', b.eval('COLL_SORTS'), 'recent'), 'recent', 'an unknown sort falls back');
  b.stored.set('mtgscan.sort', 'not json');
  assert.equal(b.call('sortPref', 'coll', b.eval('COLL_SORTS'), 'recent'), 'recent', 'unreadable prefs fall back');
  b.call('setSortPref', 'deck', 'cmc');
  assert.deepEqual(JSON.parse(b.stored.get('mtgscan.sort')), { deck: 'cmc' }, 'unreadable prefs are replaced, not merged');
});

test('review (CodeRabbit): the deck sort still applies when it cannot be stored', () => {
  const { a, add } = sortApp();
  const d = a.call('createDeck', 'Burn');
  add(d.id, 'ogre', 'Ogre', 'Creature — Ogre');
  add(d.id, 'bolt', 'Bolt', 'Instant');
  a.eval('localStorage.setItem = () => { throw new Error("storage full"); }');
  a.eval(`openDeckId = ${JSON.stringify(d.id)}`);
  a.call('renderDeckDetail');
  a.element('#deckSort').onchange({ target: { value: 'oldest' } });
  const html = a.element('#deckDetail').innerHTML;
  assert.match(html, /<option value="oldest" selected>/, 'the choice stays picked');
  assert.deepEqual(ids(html), ['ogre', 'bolt'], 'and the cards follow it');
});

test('deck cards sort within each board by the chosen sort, remembered for every deck', () => {
  const { a, add } = sortApp();
  const d = a.call('createDeck', 'Burn');
  add(d.id, 'land', 'Mountain', 'Basic Land — Mountain');
  add(d.id, 'bolt', 'Bolt', 'Instant', { cmc: 1 });
  add(d.id, 'ogre', 'Ogre', 'Creature — Ogre', { cmc: 3 });
  add(d.id, 'cmdr', 'Zada', 'Legendary Creature — Goblin', { board: 'commander' });
  add(d.id, 'side', 'Abrade', 'Instant', { board: 'side' });
  const before = json(a.state().decks[0].cards);
  a.eval(`openDeckId = ${JSON.stringify(d.id)}`);
  a.call('renderDeckDetail');
  let html = a.element('#deckDetail').innerHTML;
  assert.match(html, /<option value="name" selected>Name<\/option>/, 'Name by default, as before');
  assert.deepEqual(ids(html), ['cmdr', 'bolt', 'land', 'ogre', 'side'], 'boards stay in order, names A–Z within each');
  a.element('#deckSort').onchange({ target: { value: 'type' } });
  html = a.element('#deckDetail').innerHTML;
  assert.match(html, /<option value="type" selected>/);
  assert.deepEqual(ids(html), ['cmdr', 'ogre', 'bolt', 'land', 'side']);
  assert.deepEqual(heads(html), ['Creatures (1)', 'Instants (1)', 'Lands (1)', 'Instants (1)'],
    'headings per board (main, then side), none in the commander board');
  assert.deepEqual(JSON.parse(a.stored.get('mtgscan.sort')), { deck: 'type' });
  a.element('#deckSort').onchange({ target: { value: 'recent' } });
  assert.deepEqual(ids(a.element('#deckDetail').innerHTML), ['cmdr', 'ogre', 'bolt', 'land', 'side'], 'newest added first');
  a.element('#deckSort').onchange({ target: { value: 'oldest' } });
  assert.deepEqual(ids(a.element('#deckDetail').innerHTML), ['cmdr', 'land', 'bolt', 'ogre', 'side']);
  assert.deepEqual(json(a.state().decks[0].cards), before, 'sorting never reorders or changes the saved deck');
  const other = a.call('createDeck', 'Elves');
  a.call('addTo', other.id, 'ogre', false, 1);
  a.eval(`openDeckId = ${JSON.stringify(other.id)}`);
  a.call('renderDeckDetail');
  assert.match(a.element('#deckDetail').innerHTML, /<option value="oldest" selected>/, 'the same sort for another deck');
});

// ---------------------------------------------------------------- printing checks and "I own it" (release 26)
const wilt = (id, o = {}) => card(id, { name: 'Wilt', oracle_id: 'wilt-oracle', collector_number: '176', ...o });

test('a misread set code with a readable number finds the printing by number, flagged for a check', async () => {
  const a = app({
    ocr: ['Wilt', '176/274 C\nZXQ • EN'],
    route: (url) => (url.pathname === '/cards/named' ? ok(wilt('wilt-default', { collector_number: '1' }))
      : url.pathname === '/cards/search' ? ok({ data: [wilt('wilt-176')] })
        : failure(404)),
  });
  const r = await a.call('identifyFrom', {}, { x: 0, y: 0, w: 200, h: 280 }, { exact: true });
  assert.equal(r.card.id, 'wilt-176');
  assert.equal(r.check, true, 'a number-only match still gets a check');
  const search = a.requests.find(({ url }) => url.pathname === '/cards/search');
  assert.equal(search.url.searchParams.get('q'), '!"Wilt" cn:176');
  assert.ok(a.requests.some(({ url }) => url.pathname === '/cards/zxq/176'), 'the set code was tried first');
});

test('the check flag: off for a set code match and with Exact printing off, on for the default printing', async () => {
  const confirmed = app({
    ocr: ['Sol Ring', 'U 0263 C21 • EN'],
    route: (url) => (url.pathname === '/cards/named' ? ok(card()) : url.pathname === '/cards/c21/263' ? ok(card('c21-ring')) : failure(404)),
  });
  assert.equal((await confirmed.call('identifyFrom', {}, { x: 0, y: 0, w: 200, h: 280 }, { exact: true })).check, false);
  const fast = app({ ocr: ['Sol Ring'], route: () => ok(card()) });
  assert.equal((await fast.call('identifyFrom', {}, { x: 0, y: 0, w: 200, h: 280 }, { exact: false })).check, false);
  const unread = app({ ocr: ['Sol Ring', 'blur', 'blur'], route: (url) => (url.pathname === '/cards/named' ? ok(card()) : failure(404)) });
  const r = await unread.call('identifyFrom', {}, { x: 0, y: 0, w: 200, h: 280 }, { exact: true });
  assert.equal(r.card.id, 'sol-ring');
  assert.equal(r.check, true, 'nothing at the bottom read: the default printing gets a check');
});

test('modernNumber tells a modern number line from an old card\'s artist line', () => {
  const a = app();
  assert.equal(a.call('modernNumber', '176/274 C\nZNR • EN'), true);
  assert.equal(a.call('modernNumber', 'C 0176\nWOE • EN'), true);
  assert.equal(a.call('modernNumber', 'Illus. Rob Alexander 12/350'), false);
  assert.equal(a.call('modernNumber', 'ZNR EN'), false);
});

test('Check printings lists flagged scans; Keep or a new printing clears the flag and swaps the copy', () => {
  const keep = { dataset: { i: '0' } }; // the Keep button on the first row of the list
  const a = app({ all: { '[data-rev-keep]': [keep] } });
  a.call('cache', wilt('wilt-a'));
  a.call('cache', wilt('wilt-b', { collector_number: '9' }));
  a.call('cache', card());
  a.state().settings.dest = 'collection';
  a.call('addScanned', a.state().cards['wilt-a'], { check: true });
  a.call('addScanned', a.state().cards['sol-ring']);
  assert.equal(a.state().recent[1].check, true);
  assert.ok(!('check' in a.state().recent[0]), 'a confirmed scan has no flag');
  assert.equal(a.element('#checkBtn').textContent, 'Check printings (1)');
  assert.ok(!a.element('#checkBtn').classList.contains('hidden'));
  assert.match(a.element('#recentList').innerHTML, /badge check/);
  a.call('openScanReview', { checks: true });
  const modal = a.element('#modalBody').innerHTML;
  assert.match(modal, /Check printings/);
  assert.match(modal, /data-rev-keep/);
  assert.ok(!modal.includes('Sol Ring'), 'only the flagged scans');
  // a new printing swaps the collection copy and clears the flag
  const entry = a.state().recent[1];
  assert.equal(a.call('changeScan', entry, { cardId: 'wilt-b' }), 'moved');
  assert.ok(!('check' in entry));
  assert.deepEqual(json(a.state().collection.filter((e) => e.cardId.startsWith('wilt')).map((e) => e.cardId)), ['wilt-b'], 'the old copy is swapped out');
  assert.ok(a.element('#checkBtn').classList.contains('hidden'), 'nothing left to check');
  // Keep clears it without changing anything else
  a.call('addScanned', a.state().cards['wilt-a'], { check: true });
  a.call('openScanReview', { checks: true });
  const n = a.state().recent.length, coll = json(a.state().collection);
  keep.onclick();
  assert.ok(!a.state().recent.some((e) => e.check), 'Keep clears the flag');
  assert.equal(a.state().recent.length, n, 'and keeps the scan');
  assert.deepEqual(json(a.state().collection), coll, 'the collection is unchanged');
});

test('"I own it" adds the copies a deck needs to the collection, with Undo', () => {
  const a = app();
  a.call('cache', card());
  const d = a.call('createDeck', 'Burn');
  a.call('addTo', d.id, 'sol-ring', false, 2);
  a.eval(`openDeckId = ${JSON.stringify(d.id)}`);
  a.call('renderDeckDetail');
  assert.match(a.element('#deckDetail').innerHTML, /data-own-fix/, 'not owned is a button');
  assert.equal(a.call('ownDeckCard', d.id, 'sol-ring', false), 2);
  assert.equal(a.call('ownedCount', 'sol-ring-oracle'), 2);
  assert.ok(!a.element('#deckDetail').innerHTML.includes('data-own-fix'), 'the warning is gone');
  assert.equal(a.call('ownDeckCard', d.id, 'sol-ring', false), 0, 'owned already: nothing added');
  a.call('ownDeckCard', d.id, 'missing', false);
  a.call('addTo', d.id, 'sol-ring', false, 1); // now short by one
  assert.equal(a.call('ownDeckCard', d.id, 'sol-ring', false), 1, 'adds only the missing copies');
  a.element('button').onclick(); // Undo
  assert.equal(a.call('ownedCount', 'sol-ring-oracle'), 2);
});

test('"I own these" on the shopping list adds every missing copy, with Undo', () => {
  const a = app();
  a.call('cache', card());
  a.call('cache', card('bolt', { name: 'Bolt', oracle_id: 'bolt-oracle' }));
  const d = a.call('createDeck', 'Burn');
  a.call('addTo', d.id, 'sol-ring', false, 1);
  a.call('addTo', d.id, 'bolt', true, 3);
  const deck = a.state().decks[0];
  a.call('ownShoppingList', a.call('shoppingList', deck));
  assert.deepEqual(json(a.call('shoppingList', deck)), [], 'nothing left to buy');
  assert.equal(a.call('ownedCount', 'bolt-oracle'), 3);
  a.element('button').onclick(); // Undo
  assert.equal(a.state().collection.length, 0);
});

// ---------------------------------------------------------------- set symbols and printing preview (release 27)
test('setSym draws the set symbol in its rarity color, safely, and rows show it', () => {
  const a = app();
  const html = a.call('setSym', { set: 'znr', set_name: 'Zendikar Rising', rarity: 'rare' });
  assert.match(html, /class="set-sym r-rare"/);
  assert.match(html, /--sym:url\(https:\/\/svgs\.scryfall\.io\/sets\/znr\.svg\)/);
  assert.match(a.call('setSym', { set: 'sld', rarity: 'bonus' }), /r-special/, 'other rarities get the special color');
  assert.match(a.call('setSym', { set: 'x"y)<z', rarity: 'common' }), /sets\/xyz\.svg/, 'only letters and digits reach the URL');
  assert.equal(a.call('setSym', { rarity: 'rare' }), '', 'no set code, no symbol');
  a.call('cache', card());
  a.call('addTo', 'collection', 'sol-ring', false, 1);
  a.call('renderCollection');
  assert.match(a.element('#collList').innerHTML, /<div class="s"><i class="set-sym r-uncommon" style="--sym:url\(https:\/\/svgs\.scryfall\.io\/sets\/c21\.svg\)"/);
});

test('the review picker previews a printing from its thumbnail before anything changes', async () => {
  const btn = { dataset: { i: '0' } };
  const a = app({
    all: { '[data-rev-print]': [btn], '[data-rev-foil]': [], '[data-rev-remove]': [], '[data-rev-keep]': [], '#printThumbs [data-pt]': [] },
    route: (url) => (url.pathname === '/cards/sol-ring'
      ? ok(card('sol-ring', { prints_search_uri: 'https://api.scryfall.com/cards/search?q=sol&unique=prints&page=1' }))
      : url.pathname === '/cards/search' ? ok({ data: [card('sol-ring'), otherPrinting()], has_more: false }) : failure(404)),
  });
  a.call('cache', card());
  a.state().settings.dest = 'collection';
  a.call('addScanned', a.state().cards['sol-ring'], { check: true });
  a.call('openScanReview', { checks: true });
  await btn.onclick();
  const modal = a.element('#modalBody').innerHTML;
  assert.match(modal, /id="printBigImg"/, 'a big preview of the scanned printing');
  assert.match(modal, /Now: <i class="set-sym/);
  const thumbs = a.element('#printThumbs').innerHTML;
  assert.match(thumbs, /data-pt="sol-ring" class="current"/);
  assert.match(thumbs, /data-pt="sol-cmm"><img/);
  assert.match(thumbs, /CMM #1080/);
  // tapping a thumbnail previews it; nothing changes yet
  a.element('#printUse').dataset = {}; // the fake DOM's elements have no dataset of their own
  const thumb = { dataset: { pt: 'sol-cmm' } };
  a.element('#printThumbs').onclick({ target: { closest: () => thumb } });
  assert.match(a.element('#printBigCap').innerHTML, /Commander Masters \(CMM\) #1080/);
  assert.ok(!a.element('#printUse').classList.contains('hidden'));
  assert.equal(a.element('#printUse').textContent, 'Use this printing');
  assert.equal(a.state().recent[0].cardId, 'sol-ring', 'a preview changes nothing');
  // "Use this printing" swaps the copy and clears the check
  a.element('#printUse').onclick();
  assert.equal(a.state().recent[0].cardId, 'sol-cmm');
  assert.ok(!('check' in a.state().recent[0]));
  assert.deepEqual(json(a.state().collection.map((e) => e.cardId)), ['sol-cmm']);
  // previewing the scan's own printing offers Keep while it's flagged
  a.call('addScanned', a.state().cards['sol-ring'], { check: true });
  a.call('openScanReview', { checks: true });
  await btn.onclick();
  a.element('#printThumbs').onclick({ target: { closest: () => ({ dataset: { pt: 'sol-ring' } }) } });
  assert.equal(a.element('#printUse').textContent, 'Keep this printing');
  a.element('#printUse').onclick();
  assert.ok(!a.state().recent.some((e) => e.check), 'kept');
});

test('review (CodeRabbit): the preview shows an etched-only price and keeps its highlight through a redraw', () => {
  const a = app();
  assert.match(a.call('printCaption', { set: 'cmm', set_name: 'Commander Masters', cn: '1', prices: { usd: null, usd_foil: null, usd_etched: '3.75' } }),
    /\$3\.75 etched/);
  a.call('cache', card());
  a.call('cache', otherPrinting());
  a.element('#printThumbs').onclick = () => {}; // the review picker is open
  a.element('#printUse').dataset = { id: 'sol-cmm' }; // previewing Commander Masters
  a.call('renderPrintings', { list: [{ id: 'sol-ring' }, { id: 'sol-cmm' }], done: false, failed: false }, 'sol-ring');
  const html = a.element('#printThumbs').innerHTML;
  assert.match(html, /data-pt="sol-ring" class="current"/);
  assert.match(html, /data-pt="sol-cmm" class="on"/, 'the previewed thumbnail is still highlighted');
});

test('review (phone): a new popup starts scrolled to its top, under the close button', () => {
  const a = app();
  a.element('#modalBody').scrollTop = 900; // the last popup was scrolled down
  a.call('showModal', '<h2>Next</h2>');
  assert.equal(a.element('#modalBody').scrollTop, 0);
  assert.ok(!a.element('#modal').classList.contains('hidden'));
});

// ---- deck links (release 29): a deck in a link, to open on the PC
const SOL = '0afa0e33-4804-4b00-b625-c2d6b61090fc', BOLT = 'e3285e6b-3e79-4d7c-bf96-d920f973b122';
const linkRoute = (log = []) => (url, body) => {
  if (url.pathname !== '/cards/collection') return failure(404);
  log.push(body.identifiers.length);
  return ok({ data: body.identifiers.map(({ id }) => card(id, id === BOLT ? { name: 'Lightning Bolt', oracle_id: 'bolt' } : { name: 'Sol Ring' })) });
};
const phoneDeck = () => saved({
  cards: { [SOL]: card(SOL), [BOLT]: card(BOLT, { name: 'Lightning Bolt', oracle_id: 'bolt' }) },
  decks: [{ id: 'phonedeck1', name: 'Codie ✦ Vociferous', format: 'commander', created: 1, cards: [
    { cardId: SOL, foil: false, qty: 1, board: 'commander', added: 1 },
    { cardId: BOLT, foil: true, qty: 4, board: 'main', added: 2 },
    { cardId: SOL, foil: false, qty: 2, board: 'side', added: 3 },
  ] }],
});
const linkOf = (raw) => { const a = app({ raw: JSON.stringify(raw) }); return a.call('deckLink', a.state().decks[0]); };

test('deck link: the deck round-trips through the link (ids packed, names with any letter, foil, boards)', () => {
  const url = linkOf(phoneDeck());
  assert.match(url, /^https:\/\/ironbanes\.github\.io\/mtg-scanner\/#deck=[A-Za-z0-9_-]+$/);
  const a = app();
  const d = json(a.call('parseDeckLink', url.slice(url.indexOf('#'))));
  assert.deepEqual(d, { id: 'phonedeck1', name: 'Codie ✦ Vociferous', format: 'commander', cards: [
    { cardId: SOL, qty: 1, board: 'commander', foil: false },
    { cardId: BOLT, qty: 4, board: 'main', foil: true },
    { cardId: SOL, qty: 2, board: 'side', foil: false },
  ] });
});

test('deck link: a 100-card deck stays a link of a few KB', () => {
  const ids = Array.from({ length: 100 }, (_, i) => `${String(i).padStart(8, '0')}-4804-4b00-b625-c2d6b61090fc`);
  const raw = saved({ cards: Object.fromEntries(ids.map((id) => [id, card(id)])),
    decks: [{ id: 'big1', name: 'Big', format: 'commander', created: 1, cards: ids.map((cardId) => ({ cardId, foil: false, qty: 1, board: 'main', added: 1 })) }] });
  assert.ok(linkOf(raw).length < 4500);
});

test('deck link: anything that is not a valid deck link opens nothing', () => {
  const a = app();
  const enc = (o) => '#deck=' + Buffer.from(JSON.stringify(o)).toString('base64url');
  const good = Buffer.from(SOL.replace(/-/g, ''), 'hex').toString('base64url');
  for (const h of ['', '#deck=', '#deck=%%%', '#deck=bm90IGpzb24', '#other=1', enc({ v: 2, c: [] }),
    enc({ v: 1, c: [['short', 1, 1]] }), enc({ v: 1, c: [[good, 0, 1]] }), enc({ v: 1, c: [[good, 1e6, 1]] }), enc({ v: 1, c: 'x' })]) {
    assert.equal(a.call('parseDeckLink', h), null, h);
  }
  // odd fields fall back instead of failing: unknown format / board, a bad id, a too-long name
  const d = json(a.call('parseDeckLink', enc({ v: 1, id: '../x', n: 'x'.repeat(300), f: 'nope', c: [[good, 2, 9]] })));
  assert.deepEqual(d, { id: null, name: 'x'.repeat(100), format: 'commander', cards: [{ cardId: SOL, qty: 2, board: 'main', foil: false }] });
});

test('deck link on the PC: loads the cards, Copy for Untap, then adds the deck with the phone’s id (Undo removes it)', async () => {
  const url = linkOf(phoneDeck());
  const log = [];
  const a = app({ route: linkRoute(log) });
  assert.equal(await a.call('openDeckLink', url.slice(url.indexOf('#'))), true);
  assert.deepEqual(log, [2]); // the two distinct cards, in one request
  assert.match(a.element('#modalBody').innerHTML, /7 cards · commander/);
  assert.match(a.element('#modalBody').innerHTML, /Add deck to this device/);
  assert.equal(a.call('deckText', { cards: a.call('parseDeckLink', url.slice(url.indexOf('#'))).cards }),
    '1 Sol Ring\n4 Lightning Bolt\n\nSideboard\n2 Sol Ring');
  a.element('#linkSave').onclick();
  const d = a.state().decks[0];
  assert.equal(d.id, 'phonedeck1');
  assert.equal(d.name, 'Codie ✦ Vociferous');
  assert.deepEqual(untimed(d.cards), [
    { cardId: SOL, foil: false, qty: 1, board: 'commander' },
    { cardId: BOLT, foil: true, qty: 4, board: 'main' },
    { cardId: SOL, foil: false, qty: 2, board: 'side' },
  ]);
  a.element('button').onclick(); // Undo
  assert.equal(a.state().decks.length, 0);
});

test('deck link on the PC: a deck it already has is updated in place, and Undo puts the old list back', async () => {
  const raw = phoneDeck();
  const pc = app({ raw: JSON.stringify(raw), route: linkRoute() });
  // the phone changed the deck: 3 bolts now, the sideboard is gone, and it was renamed
  raw.decks[0].name = 'Codie v2';
  raw.decks[0].cards = [raw.decks[0].cards[0], { ...raw.decks[0].cards[1], qty: 3 }];
  const url = linkOf(raw);
  await pc.call('openDeckLink', url.slice(url.indexOf('#')));
  assert.match(pc.element('#modalBody').innerHTML, /Update “Codie ✦ Vociferous” on this device/);
  pc.element('#linkSave').onclick();
  const d = pc.state().decks[0];
  assert.equal(pc.state().decks.length, 1);
  assert.equal(d.name, 'Codie v2');
  assert.deepEqual(json(d.cards), [
    { cardId: SOL, foil: false, qty: 1, board: 'commander', added: 1 }, // kept their added times
    { cardId: BOLT, foil: true, qty: 3, board: 'main', added: 2 },
  ]);
  pc.element('button').onclick(); // Undo
  assert.equal(pc.state().decks[0].name, 'Codie ✦ Vociferous');
  assert.equal(pc.state().decks[0].cards.length, 3);
});

test('deck link on the PC: no connection says so and saves nothing', async () => {
  const url = linkOf(phoneDeck());
  const a = app({ route: () => { throw new TypeError('offline'); } });
  await a.call('openDeckLink', url.slice(url.indexOf('#')));
  assert.match(a.element('#modalBody').innerHTML, /Couldn't load the cards/);
  assert.equal(a.state().decks.length, 0);
});

test('deck link: Send to PC copies the link when the device has no share sheet', async () => {
  const a = app({ raw: JSON.stringify(phoneDeck()) });
  a.call('sendDeckDialog', a.state().decks[0]);
  await a.element('#sendCopyLink').onclick();
  // the harness has no clipboard: the copy falls back to a box showing the link
  assert.match(a.element('#modalBody').innerHTML, /#deck=/);
});

test('review (CodeRabbit): every card goes in the link, cached or not; a boardless card is main, not commander', () => {
  const raw = phoneDeck();
  delete raw.cards[BOLT]; // restored from a backup without its card data
  delete raw.decks[0].cards[2].board;
  const a = app();
  const d = json(a.call('parseDeckLink', linkOf(raw).replace(/^[^#]*/, '')));
  assert.deepEqual(d.cards.map((e) => [e.cardId, e.board]), [[SOL, 'commander'], [BOLT, 'main'], [SOL, 'main']]);
});

test('review (CodeRabbit): only a real board index picks a board ("length" and 9 are main)', () => {
  const a = app();
  const good = Buffer.from(SOL.replace(/-/g, ''), 'hex').toString('base64url');
  const enc = (o) => '#deck=' + Buffer.from(JSON.stringify(o)).toString('base64url');
  const d = json(a.call('parseDeckLink', enc({ v: 1, c: [[good, 1, 'length'], [good, 1, 9], [good, 1, 1.5], [good, 1, 2]] })));
  assert.deepEqual(d.cards.map((e) => e.board), ['main', 'main', 'main', 'side']);
});

test('review (CodeRabbit): a deck a link can’t hold says why instead of sending a link the PC would refuse', () => {
  const raw = phoneDeck();
  raw.decks[0].cards[1].qty = 1000;
  const a = app({ raw: JSON.stringify(raw) });
  a.call('sendDeckDialog', a.state().decks[0]);
  assert.match(a.element('#modalBody').innerHTML, /Lightning Bolt has 1000 copies — a link holds up to 999/);
  assert.doesNotMatch(a.element('#modalBody').innerHTML, /sendLink/);
});

test('review (CodeRabbit): a link with cards Scryfall didn’t return can be copied but not saved over the deck', async () => {
  const url = linkOf(phoneDeck());
  const pc = app({ raw: JSON.stringify(phoneDeck()), route: (u, body) => ok({ data: [] }) });
  pc.state().cards = {}; // nothing cached: every card is fetched, and none come back
  await pc.call('openDeckLink', url.slice(url.indexOf('#')));
  const html = pc.element('#modalBody').innerHTML;
  assert.match(html, /cards not found/);
  assert.doesNotMatch(html, /linkSave/);
  assert.equal(pc.state().decks[0].cards.length, 3);
});

// ---- hover preview (release 30)
test('hover preview: the big image comes from saved cards, then the search results', () => {
  const a = app({ raw: JSON.stringify(phoneDeck()) });
  a.state().cards[SOL].img = 'https://img/sol-normal.jpg';
  assert.equal(a.call('hoverImgOf', SOL), 'https://img/sol-normal.jpg');
  a.eval("searchCards = [{ id: 'found', img: 'https://img/found.jpg' }]");
  assert.equal(a.call('hoverImgOf', 'found'), 'https://img/found.jpg');
  assert.equal(a.call('hoverImgOf', 'nope'), '');
});

test('hover preview: right of the pointer, left of it near the right edge, always inside the window', () => {
  const a = app();
  assert.deepEqual(json(a.call('hoverPos', 100, 400, 1280, 800)), { left: 124, top: 219 });
  assert.deepEqual(json(a.call('hoverPos', 1200, 400, 1280, 800)), { left: 916, top: 219 });
  assert.deepEqual(json(a.call('hoverPos', 100, 10, 1280, 800)).top, 8); // not above the top
  assert.deepEqual(json(a.call('hoverPos', 100, 790, 1280, 800)).top, 800 - 362 - 8); // not below the bottom
});

test('share: a share sheet that refuses says why and offers Copy and another try (not a silent copy)', async () => {
  const a = app({ raw: JSON.stringify(phoneDeck()) });
  const shared = [];
  a.eval('navigator').share = async (data) => { shared.push(data); if (shared.length === 1) throw Object.assign(new Error('Share failed'), { name: 'NotAllowedError' }); };
  a.call('sendDeckDialog', a.state().decks[0]);
  await a.element('#sendLink').onclick();
  const html = a.element('#modalBody').innerHTML;
  assert.match(html, /The share menu didn't open/);
  assert.match(html, /NotAllowedError/);
  assert.match(html, /#deck=/);
  await a.element('#shareRetry').onclick();
  assert.match(shared[1].text, /#deck=/); // the retry sends the link as plain text
});
