/* Cube editor engine. No DOM, no design. Exposes one global: Cube.
   Card objects are immutable: every edit makes a new object, so undo is just keeping old board arrays. */
(function (root) {
'use strict';
const CUBE_ID = '008d4e35-7e20-43c0-94ef-cd481d232d2f';
const KEY = 'json-cube-editor:v1';
const COLORS = ['W', 'U', 'B', 'R', 'G'];
const COLOR_NAMES = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green', M: 'Multicolored', C: 'Colorless', L: 'Lands' };
const CATS = ['White', 'Blue', 'Black', 'Red', 'Green', 'Multicolored', 'Colorless', 'Lands'];
const PAIRS = [['WU', 'Azorius'], ['UB', 'Dimir'], ['BR', 'Rakdos'], ['RG', 'Gruul'], ['GW', 'Selesnya'], ['WB', 'Orzhov'], ['UR', 'Izzet'], ['BG', 'Golgari'], ['RW', 'Boros'], ['GU', 'Simic']];
const TYPES = ['Creature', 'Planeswalker', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Battle', 'Land'];
const BOARD_NAMES = { mainboard: 'Mainboard', maybeboard: 'Maybeboard', basics: 'Basics' };
const TAG_PALETTE = ['#d64545', '#e08a1e', '#c9b11a', '#4b9e4b', '#2a9d8f', '#3b82c4', '#6a5acd', '#b0529c', '#8a6d3b', '#6b7280'];

const IO = root.CUBE_IO || null; // set by cloud.js when the page runs as a Claude artifact
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9/]+/g, ' ').trim();
const uniq = a => [...new Set(a)];
const sortWUBRG = a => COLORS.filter(c => a.includes(c));
const pairKey = cols => { const s = sortWUBRG(cols); if (s.length !== 2) return null; return PAIRS.find(([p]) => p.includes(s[0]) && p.includes(s[1]))[0]; };
const scryImg = (id, size, face) => `https://cards.scryfall.io/${size || 'normal'}/${face || 'front'}/${id[0]}/${id[1]}/${id}.jpg`;
const isUuid = s => /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(s || '');

/* ---------- cards ---------- */
const otCache = {}; // oracle_id -> Scryfall Tagger tags, learned from every cube we load
function fromApi(c, uid) {
  const d = c.details || {};
  const special = c.cardID === 'custom-card' || c.cardID === 'voucher';
  const ot = d.oracle_tags || [];
  if (d.oracle_id && ot.length) otCache[d.oracle_id] = ot;
  const cmc = c.cmc != null && c.cmc !== '' ? parseFloat(c.cmc) : d.cmc;
  const colors = sortWUBRG(c.colors || d.colors || []);
  const type = c.type_line || d.type || '';
  const raw = {};
  for (const k of ['cmc', 'type_line', 'colors', 'colorCategory', 'imgUrl', 'imgBackUrl', 'rarity', 'status', 'finish', 'notes', 'custom_name', 'voucher_cards', 'addedTmsp']) if (c[k] != null && c[k] !== '') raw[k] = c[k];
  if (raw.voucher_cards) raw.voucher_cards = raw.voucher_cards.map(v => { const x = v.details || {}; return { cardID: v.cardID, name: x.name, set: x.set, cn: x.collector_number }; });
  return {
    uid, id: c.cardID, oid: special ? 'custom:' + norm(c.custom_name || c.name || d.name) : d.oracle_id || c.cardID,
    name: c.custom_name || (special ? c.name : d.name) || d.name || 'Unknown card',
    cmc: isFinite(cmc) ? cmc : 0, type, colors, ci: sortWUBRG(d.color_identity || colors),
    cat: normCat(c.colorCategory) || normCat(d.colorcategory) || autoCat(type, colors),
    cost: (d.parsed_cost || []).slice().reverse(), set: d.set || '', cn: d.collector_number || '', rarity: c.rarity || d.rarity || '',
    elo: d.elo ? Math.round(d.elo) : null, usd: d.prices && d.prices.usd != null ? +d.prices.usd : null, pow: d.power, tou: d.toughness,
    mana: d.produced_mana || [], text: d.oracle_text || '', ot,
    img: IO ? IO.art(c.cardID) : c.imgUrl || d.image_normal || (isUuid(c.cardID) ? scryImg(c.cardID) : ''), imgS: IO ? IO.art(c.cardID) : c.imgUrl || d.image_small || (isUuid(c.cardID) ? scryImg(c.cardID, 'small') : ''),
    back: IO ? (d.image_flip ? IO.art('b:' + c.cardID) : '') : c.imgBackUrl || d.image_flip || '', art: d.art_crop || (isUuid(c.cardID) ? scryImg(c.cardID, 'art_crop') : ''),
    tags: uniq((c.tags || []).map(t => String(t).trim()).filter(Boolean)), raw
  };
}
function normCat(c) {
  if (!c) return null;
  const m = { w: 'White', u: 'Blue', b: 'Black', r: 'Red', g: 'Green', m: 'Multicolored', c: 'Colorless', l: 'Lands', white: 'White', blue: 'Blue', black: 'Black', red: 'Red', green: 'Green', multicolored: 'Multicolored', multi: 'Multicolored', gold: 'Multicolored', hybrid: 'Multicolored', colorless: 'Colorless', lands: 'Lands', land: 'Lands' };
  return m[String(c).toLowerCase()] || null;
}
function autoCat(type, colors) { return /\bLand\b/.test(type) ? 'Lands' : colors.length > 1 ? 'Multicolored' : colors.length ? COLOR_NAMES[colors[0]] : 'Colorless'; }
function fromScryfall(s, uid) {
  const f = s.card_faces && s.card_faces[0] || {};
  const iu = s.image_uris || f.image_uris || {}, b = s.card_faces && s.card_faces[1] && s.card_faces[1].image_uris;
  const text = s.oracle_text || (s.card_faces || []).map(x => x.oracle_text).filter(Boolean).join('\n');
  const type = s.type_line || f.type_line || '';
  const front = type.split(' // ')[0];
  const colors = sortWUBRG(s.colors || (s.layout === 'split' ? uniq((s.card_faces || []).flatMap(x => x.colors || [])) : f.colors) || []);
  // Cube Cobra names double-faced cards by their front face, but split cards as "A // B"
  const name = ['transform', 'modal_dfc', 'adventure', 'flip', 'meld', 'prepare'].includes(s.layout) ? s.name.split(' // ')[0] : s.name;
  return {
    uid, id: s.id, oid: s.oracle_id || f.oracle_id || s.id, name, cmc: s.cmc || 0, type: front, colors, ci: sortWUBRG(s.color_identity || []), cat: autoCat(front, colors),
    cost: ((s.mana_cost || f.mana_cost || '').match(/\{[^}]+\}/g) || []).map(x => x.slice(1, -1).toLowerCase()), set: s.set, cn: s.collector_number, rarity: s.rarity,
    elo: null, usd: s.prices && s.prices.usd ? +s.prices.usd : null, pow: s.power || f.power, tou: s.toughness || f.toughness, mana: s.produced_mana || [], text,
    ot: otCache[s.oracle_id] || [], img: iu.normal || scryImg(s.id), imgS: iu.small || scryImg(s.id, 'small'), back: b ? b.normal : '', art: iu.art_crop || scryImg(s.id, 'art_crop'), tags: [], raw: {}
  };
}

/* ---------- classification (Scryfall Tagger tags first, rules text when a card has none) ---------- */
const has = (c, ...t) => t.some(x => c.ot.includes(x));
const isLand = c => /\bLand\b/.test(c.type.split(' // ')[0]);
const isCreature = c => /\bCreature\b/.test(c.type) && !isLand(c);
const plain = c => c.text.replace(/\([^)]*\)/g, '');
const BASIC = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' };
const manual = (c, t) => { const l = c.tags.map(x => x.toLowerCase()); return l.includes('not:' + t) ? false : l.includes(t) ? true : null; };

function fixingColors(c) { // colours a card can help you cast
  const T = c.text;
  let cols = c.mana.filter(m => COLORS.includes(m));
  const search = /search your library for (?:up to \w+ )?an? ([^.]*?)card/i.exec(T);
  if (search) {
    if (/basic land/i.test(search[1])) cols = COLORS.slice();
    else for (const k in BASIC) if (new RegExp('\\b' + k + '\\b').test(search[1])) cols.push(BASIC[k]);
  }
  if (/mana of any (?:one )?color|any color of mana|any combination of colors/i.test(T)) cols = COLORS.slice();
  return sortWUBRG(uniq(cols));
}
function removalInfo(c) {
  const m = manual(c, 'removal');
  if (m === false) return null;
  const T = plain(c), t = T.toLowerCase();
  let yes, hits = [];
  if (c.ot.length) {
    yes = has(c, 'removal', 'spot-removal', 'multi-removal', 'sweeper') || c.ot.some(x => /^removal-/.test(x));
    if (has(c, 'removal-creature', 'burn-creature', 'burn-any', 'removal-nonland', 'removal-permanent', 'removal-toughness', 'removal-fight')) hits.push('creature');
    if (has(c, 'removal-planeswalker', 'burn-planeswalker', 'burn-any', 'removal-nonland', 'removal-permanent')) hits.push('planeswalker');
    if (has(c, 'removal-artifact', 'disenchant-naturalize', 'removal-nonland', 'removal-permanent')) hits.push('artifact');
    if (has(c, 'removal-enchantment', 'disenchant-naturalize', 'removal-nonland', 'removal-permanent')) hits.push('enchantment');
    if (has(c, 'removal-land', 'removal-permanent')) hits.push('land');
  } else {
    const nl = /(destroy|exile) (target|all|each|up to \w+ target)[^.]*?(nonland permanent|permanent)/.test(t);
    const v = w => nl || new RegExp('(destroy|exile|sacrifices?) (target|all|each|up to \\w+ target|an?)[^.]*?\\b' + w).test(t);
    if (v('creature') || /damage to (any target|target creature|each creature|up to)|damage divided|target creature gets -\d|all creatures get -\d|fights? /.test(t)) hits.push('creature');
    if (v('planeswalker') || /damage to any target/.test(t)) hits.push('planeswalker');
    if (v('artifact')) hits.push('artifact');
    if (v('enchantment')) hits.push('enchantment');
    if (/destroy target (nonbasic )?land|destroy target permanent/.test(t)) hits.push('land');
    // exiling your own card, or flickering, is not removal
    if (/exile (target|up to one target)[^.]*you control/.test(t) && !/don'?t control|opponent/.test(t)) hits = [];
    yes = hits.length > 0;
  }
  if (m === true) { yes = true; if (!hits.length) hits = ['creature']; }
  if (!yes) return null;
  const sweeper = has(c, 'sweeper', 'sweeper-one-sided') || (!c.ot.length && /(destroy|exile) all|damage to each (other )?creature|all creatures get -/.test(t));
  const restrict = /(mana value|power|toughness) (x|\d+|equal)[^.]*or (less|greater)|nonblack|nonlegendary|nonartifact|monocolored|\btapped creature|attacking|blocking|without flying|with flying/.test(t);
  const dmg = has(c, 'removal-burn', 'burn-creature') || /deals? (\d+|x) damage/.test(t);
  return { hits, sweeper, onBody: isCreature(c), instant: /Instant/.test(c.type) || /\bflash\b/i.test(T.split('\n')[0] || ''), restricted: restrict, damage: dmg,
    main: hits.includes('creature') || hits.includes('planeswalker'), cost: c.cmc };
}

/* ---------- archetypes ---------- */
const small = n => c => c.cmc <= n;
const IS = c => /Instant|Sorcery/.test(c.type);
const TO_YARD = /search your library for [^.]*?cards?[^.]*?(,|and) put (that card|it|them|those cards) into your graveyard/i; // Entomb, Buried Alive
const ARCHETYPES = [
  { id: 'reanimator', name: 'Reanimator', enablerLabel: 'Discard, self-mill and Entomb effects', payoffLabel: 'Reanimation spells', targetLabel: 'Big targets (mana value 6+)',
    e: c => has(c, 'discard-outlet', 'loot', 'rummage', 'mulch') || has(c, 'mill-self') && !has(c, 'surveil') || TO_YARD.test(plain(c)) || /discard (a|two|your) (card|cards|hand)|then discard/i.test(plain(c)) && !c.ot.length,
    p: c => has(c, 'reanimate-creature', 'mass-reanimation', 'temporary-reanimation') && !has(c, 'reanimate-self') || !c.ot.length && /return target creature card[^.]*graveyard to the battlefield|put target creature card[^.]*graveyard onto the battlefield/i.test(c.text),
    t: c => isCreature(c) && c.cmc >= 6 },
  { id: 'sacrifice', name: 'Sacrifice', enablerLabel: 'Sacrifice outlets and fodder', payoffLabel: 'Death and sacrifice payoffs',
    e: c => has(c, 'sacrifice-outlet-creature', 'repeatable-creature-tokens', 'leaves-body-behind', 'castable-from-graveyard') && isLand(c) === false || !c.ot.length && /sacrifice (a|another) creature/i.test(plain(c)),
    p: c => has(c, 'your-sacrifice-matters', 'sacrifice-matters', 'death-trigger-other', 'threaten') || /whenever (this creature or )?(another |a |one or more )?(other )?(nontoken )?(creatures?|permanents?)[^.]*(dies|die|you sacrifice)|whenever you sacrifice/i.test(plain(c)) },
  { id: 'tokens', name: 'Tokens', enablerLabel: 'Token makers', payoffLabel: 'Anthems and go-wide payoffs',
    e: c => has(c, 'repeatable-creature-tokens', 'multiple-bodies') || /create (two|three|four|x|that many)[^.]*creature tokens?/i.test(plain(c)),
    p: c => has(c, 'anthem', 'power-boost-to-all', 'keyword-anthem', 'creature-count-matters', 'synergy-token', 'gives-p1-p1-counters-to-all') || /creatures you control get \+|for each creature you control/i.test(plain(c)) },
  { id: 'spells', name: 'Spells', enablerLabel: 'Cheap instants and sorceries', payoffLabel: 'Spell payoffs',
    e: c => IS(c) && small(2)(c),
    p: c => !IS(c) && (has(c, 'synergy-instant', 'synergy-sorcery', 'synergy-noncreature') || /prowess|instant (or|and) sorcery|noncreature spell/i.test(plain(c)) && !/can't|counter target|cost \{?\d?\}? ?more/i.test(plain(c))) },
  { id: 'artifacts', name: 'Artifacts', enablerLabel: 'Cheap artifacts and artifact makers', payoffLabel: 'Artifact payoffs',
    e: c => /Artifact/.test(c.type) && c.cmc <= 3 || has(c, 'repeatable-artifact-tokens', 'repeatable-treasures', 'repeatable-clues'),
    p: c => has(c, 'synergy-artifact', 'affinity-for-artifacts') || /artifacts? you control|affinity for artifacts|metalcraft|sacrifice an artifact|artifact spell/i.test(plain(c)) },
  { id: 'counters', name: '+1/+1 counters', enablerLabel: 'Counter sources', payoffLabel: 'Counter payoffs',
    e: c => has(c, 'gives-p1-p1-counters', 'gains-p1-p1-counters', 'repeatable-p1-p1-counters', 'gives-p1-p1-counters-to-all'),
    p: c => has(c, 'p1-p1-counters-matter') || /with a \+1\/\+1 counter|proliferate/i.test(plain(c)) },
  { id: 'lands', name: 'Lands', enablerLabel: 'Fetches and extra land drops', payoffLabel: 'Landfall and land payoffs',
    e: c => has(c, 'extra-land', 'play-additional-land', 'land-ramp', 'fetchland', 'recursion-land', 'multi-land-ramp'),
    p: c => has(c, 'landfall', 'land-count-matters', 'lands-in-graveyard-matter', 'synergy-forest') || /landfall/i.test(c.text) },
  { id: 'graveyard', name: 'Graveyard', enablerLabel: 'Graveyard fuel', payoffLabel: 'Graveyard payoffs',
    e: c => has(c, 'mill-self', 'graveyard-fuel', 'surveil', 'mulch', 'loot', 'rummage') || TO_YARD.test(plain(c)),
    p: c => has(c, 'cards-in-graveyard-matter', 'card-types-in-graveyard-matter', 'delve', 'castable-from-graveyard', 'activate-from-graveyard', 'lhurgoyf', 'gives-castable-from-graveyard') },
  { id: 'ramp', name: 'Ramp', enablerLabel: 'Mana acceleration', payoffLabel: 'Top end (mana value 6+)',
    e: c => !isLand(c) && c.cmc <= 4 && !has(c, 'donate-rampant-growth') && (has(c, 'mana-dork', 'ramp', 'land-ramp', 'mana-rock', 'adds-multiple-mana') || !c.ot.length && /add \{|search your library for (a|up to two) basic land/i.test(c.text)),
    p: c => !isLand(c) && c.cmc >= 6 && !has(c, 'cheaper-than-mv', 'alternative-cost', 'delve') },
  { id: 'blink', name: 'Blink', enablerLabel: 'Blink and bounce effects', payoffLabel: 'Creatures with enter triggers',
    e: c => has(c, 'flicker', 'flicker-creature', 'flicker-slow', 'homeward-effect'),
    p: c => isCreature(c) && /when(ever)? [^.,]{0,60}enters(?! tapped)/i.test(plain(c)) },
  { id: 'aggro', name: 'Aggro', enablerLabel: 'Cheap attackers (2+ power for 2 or less)', payoffLabel: 'Burn, haste and pump',
    e: c => isCreature(c) && c.cmc <= 2 && parseInt(c.pow, 10) >= 2,
    p: c => has(c, 'burn-player', 'anthem', 'power-boost-to-all', 'gives-haste', 'battle-cry', 'bombard') || /Equipment/.test(c.type) }
];
// Tags override detection: "reanimator:enabler", "reanimator:payoff", "not:reanimator:payoff".
function roleOf(a, c) {
  const pick = (r, fn) => { const m = manual(c, a.id + ':' + r); return m == null ? !!(fn && fn(c)) : m; };
  return { enabler: pick('enabler', a.e), payoff: pick('payoff', a.p), target: !!(a.t && a.t(c)) };
}

/* Everything the metrics count that a tag can correct. key is the tag that forces it on; "not:" + key forces it off. */
const ROLES = [{ key: 'removal', group: 'Removal', name: 'Removal' }, ...ARCHETYPES.flatMap(a => ['enabler', 'payoff'].map(r => ({ key: a.id + ':' + r, group: a.name, name: a.name + ' ' + r + 's', about: r === 'enabler' ? a.enablerLabel : a.payoffLabel })))];
/* Corrections: tags like not:sacrifice:enabler or tokens:payoff. They only override what the metrics detect, so they are kept with the
   card but are not shown, listed or exported as tags, and are not a change to upload. A plain "removal" tag stays an ordinary tag. */
const FIXES = new Set(ROLES.flatMap(x => x.key === 'removal' ? ['not:removal'] : [x.key, 'not:' + x.key])), isFix = t => FIXES.has(String(t).toLowerCase()), labels = c => c.tags.some(isFix) ? c.tags.filter(t => !isFix(t)) : c.tags, fixes = c => c.tags.filter(isFix);
function countsAs(c, key) { if (key === 'removal') return !isLand(c) && !!removalInfo(c); const [id, r] = key.split(':'), a = ARCHETYPES.find(x => x.id === id); return !!a && roleOf(a, c)[r]; }

/* ---------- metrics ---------- */
const letter = c => ({ White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G', Multicolored: 'M', Colorless: 'C', Lands: 'L' })[c.cat] || 'C';
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
function metrics(cards) {
  const n = cards.length, spells = cards.filter(c => !isLand(c)), L = [...COLORS, 'M', 'C', 'L'];
  const colorShare = L.map(k => {
    const g = cards.filter(c => letter(c) === k), cr = g.filter(isCreature).length;
    return { key: k, name: COLOR_NAMES[k], count: g.length, pct: n ? g.length / n * 100 : 0, creatures: cr, noncreatures: k === 'L' ? 0 : g.length - cr,
      withGold: COLORS.includes(k) ? spells.filter(c => (c.colors.length ? c.colors : c.ci).includes(k)).length : null, cards: g };
  });
  const mono = colorShare.slice(0, 5), mean = avg(mono.map(x => x.count));
  mono.forEach(x => { x.vsMean = x.count - mean; x.thin = mean > 0 && x.count < mean * 0.85; });

  const curve = ['ALL', ...COLORS, 'M', 'C'].map(k => {
    const g = spells.filter(c => k === 'ALL' || letter(c) === k), cr = Array(8).fill(0), nc = Array(8).fill(0);
    g.forEach(c => (isCreature(c) ? cr : nc)[Math.min(7, Math.max(0, Math.floor(c.cmc)))]++);
    return { key: k, name: k === 'ALL' ? 'All colors' : COLOR_NAMES[k], creatures: cr, noncreatures: nc, total: g.length, avg: avg(g.map(c => c.cmc)), avgCreature: avg(g.filter(isCreature).map(c => c.cmc)), avgNoncreature: avg(g.filter(c => !isCreature(c)).map(c => c.cmc)) };
  }); // buckets 0..6 and 7+

  const fixLands = cards.filter(c => isLand(c) && fixingColors(c).length >= 2), fixOther = spells.filter(c => fixingColors(c).length >= 2);
  const players = n / 45, target = n * 80 / 540;
  const fixing = { lands: fixLands.length, landCards: fixLands, others: fixOther.length, otherCards: fixOther, pct: n ? fixLands.length / n * 100 : 0, players, perPlayer: players ? fixLands.length / players : 0,
    target, targetPerPlayer: 80 / 12, targetPct: 80 / 540 * 100,
    byPair: PAIRS.map(([p, name]) => { const g = fixLands.filter(c => { const f = fixingColors(c); return f.includes(p[0]) && f.includes(p[1]); }); return { pair: p, name, count: g.length, exact: g.filter(c => fixingColors(c).length === 2).length, cards: g }; }) };

  const goldCards = spells.filter(c => c.cat === 'Multicolored');
  const gcol = c => c.colors.length > 1 ? c.colors : c.ci;
  const byPair = PAIRS.map(([p, name]) => { const g = goldCards.filter(c => pairKey(gcol(c)) === p); return { pair: p, name, count: g.length, cards: g }; });
  const gc = byPair.map(x => x.count);
  const gold = { total: goldCards.length, byPair, threePlus: goldCards.filter(c => gcol(c).length > 2), min: Math.min(...gc), max: Math.max(...gc), avg: avg(gc) };

  const rem = cards.map(c => ({ card: c, info: isLand(c) ? null : removalInfo(c) })).filter(x => x.info);
  const main = rem.filter(x => x.info.main), costs = main.map(x => x.card.cmc);
  const cnt = (a, f) => a.filter(f).length;
  const removal = {
    all: rem.length, count: main.length, pct: spells.length ? main.length / spells.length * 100 : 0, avgCost: avg(costs), per45: n ? main.length / n * 45 : 0,
    byCost: [['0–1', x => x <= 1], ['2', x => x > 1 && x <= 2], ['3', x => x > 2 && x <= 3], ['4', x => x > 3 && x <= 4], ['5+', x => x > 4]].map(([label, f]) => ({ label, count: costs.filter(f).length })),
    hits: ['creature', 'planeswalker', 'artifact', 'enchantment', 'land'].map(t => ({ type: t, count: cnt(rem, x => x.info.hits.includes(t)) })),
    byColor: [...COLORS, 'M', 'C'].map(k => { const g = main.filter(x => letter(x.card) === k); return { key: k, name: COLOR_NAMES[k], count: g.length, avgCost: avg(g.map(x => x.card.cmc)) }; }),
    spells: cnt(main, x => !x.info.onBody), onBody: cnt(main, x => x.info.onBody), instant: cnt(main, x => x.info.instant), sweepers: cnt(main, x => x.info.sweeper), restricted: cnt(main, x => x.info.restricted), damage: cnt(main, x => x.info.damage),
    counterspells: cnt(cards, c => c.ot.length ? has(c, 'counterspell') : /counter target[^.]*spell/i.test(c.text)), cards: rem
  };
  const archetypes = ARCHETYPES.map(a => {
    const en = [], pa = [], ta = [];
    cards.forEach(c => { const r = roleOf(a, c); r.enabler && en.push(c); r.payoff && pa.push(c); r.target && ta.push(c); });
    const both = en.filter(c => pa.includes(c)).length, colors = {};
    uniq([...en, ...pa]).forEach(c => (isLand(c) ? [] : c.colors).forEach(k => colors[k] = (colors[k] || 0) + 1));
    return { id: a.id, name: a.name, enablerLabel: a.enablerLabel, payoffLabel: a.payoffLabel, targetLabel: a.targetLabel || null, enablers: en, payoffs: pa, targets: a.t ? ta : null, both,
      topColors: Object.entries(colors).sort((x, y) => y[1] - x[1]).slice(0, 2).map(x => x[0]), note: pa.length < 4 ? 'Few payoffs' : en.length < 6 ? 'Few enablers' : en.length < pa.length ? 'More payoffs than enablers' : '' };
  });
  return { n, spells: spells.length, colorShare, monoMean: mean, curve, fixing, gold, removal, archetypes };
}
const METRICS = [
  { id: 'colorShare', name: 'Color share', about: 'Shows whether any color is too thin. Even counts are not required.' },
  { id: 'curve', name: 'Mana curve by color', about: 'The full curve, split into creatures and noncreatures, because an average hides gaps.' },
  { id: 'fixing', name: 'Fixing density', about: 'Whether multicolor decks work. The guide is about 80 lands in 540 cards, or 6.7 per player.' },
  { id: 'gold', name: 'Gold cards per color pair', about: 'Whether each pair gets similar support.' },
  { id: 'removal', name: 'Removal density and efficiency', about: 'How much removal there is, what it costs and what it can hit.' },
  { id: 'archetypes', name: 'Archetype support', about: 'Enablers and payoffs, counted separately. Detected from card data; you can correct any card.' }
];

/* ---------- search and grouping ---------- */
function compileQuery(q) {
  const toks = String(q || '').match(/-?(?:[a-z]+(?:<=|>=|!=|[:=<>]))?(?:"[^"]*"|\S+)/gi) || [];
  const tests = toks.map(tok => {
    let neg = false; if (tok[0] === '-' && tok.length > 1) { neg = true; tok = tok.slice(1); }
    const m = /^([a-z]+)(<=|>=|!=|[:=<>])(.*)$/i.exec(tok); let f;
    if (!m) { const s = norm(tok.replace(/"/g, '')); f = c => norm(c.name).includes(s); }
    else {
      const k = m[1].toLowerCase(), op = m[2], v = m[3].replace(/"/g, ''), lv = v.toLowerCase();
      const num = x => { const y = parseFloat(v); return x == null || isNaN(parseFloat(x)) ? false : { ':': x == y, '=': x == y, '!=': x != y, '<': x < y, '>': x > y, '<=': x <= y, '>=': x >= y }[op]; };
      if (['cmc', 'mv'].includes(k)) f = c => num(c.cmc);
      else if (k === 'pow' || k === 'power') f = c => num(c.pow);
      else if (k === 'tou') f = c => num(c.tou);
      else if (k === 'elo') f = c => num(c.elo);
      else if (k === 'usd') f = c => num(c.usd);
      else if (['c', 'color', 'ci', 'id'].includes(k)) {
        const cat = normCat(lv), want = [...lv.toUpperCase()].filter(x => COLORS.includes(x));
        f = c => { const cc = k === 'ci' || k === 'id' ? c.ci : c.colors;
          if (cat && lv.length > 1) return c.cat === cat; if (lv === 'm') return cc.length > 1; if (lv === 'c') return !cc.length; if (lv === 'l') return isLand(c);
          return want.length > 0 && want.every(x => cc.includes(x)) && (op !== '=' || cc.length === want.length); };
      }
      else if (['t', 'type'].includes(k)) f = c => c.type.toLowerCase().includes(lv);
      else if (['o', 'text'].includes(k)) f = c => c.text.toLowerCase().includes(lv);
      else if (k === 'tag') f = c => lv === 'none' ? !labels(c).length : lv === 'any' ? !!labels(c).length : c.tags.some(t => t.toLowerCase() === lv);
      else if (k === 'otag') f = c => c.ot.includes(lv);
      else if (['r', 'rarity'].includes(k)) f = c => c.rarity.startsWith(lv);
      else if (['s', 'set'].includes(k)) f = c => c.set === lv;
      else if (k === 'name') f = c => norm(c.name).includes(norm(v));
      else if (k === 'is') f = { removal: c => !isLand(c) && !!removalInfo(c), fixing: c => fixingColors(c).length > 1 && (isLand(c) || true), gold: c => c.cat === 'Multicolored', land: isLand, creature: isCreature, noncreature: c => !isLand(c) && !isCreature(c), spell: IS }[lv] || (() => false);
      else if (k === 'enabler' || k === 'payoff') { const a = ARCHETYPES.find(x => x.id === lv); f = c => !!a && roleOf(a, c)[k]; }
      else f = () => false;
    }
    return neg ? c => !f(c) : f;
  });
  return c => tests.every(t => t(c));
}
const typeOf = c => { const f = c.type.split(' // ')[0]; return /\bLand\b/.test(f) ? 'Land' : TYPES.find(t => f.includes(t)) || 'Other'; };
const GROUPS = { color: 'Color', type: 'Type', cmc: 'Mana value', tag: 'Tag', rarity: 'Rarity', board: 'Board', pair: 'Color pair' };
/* Returns [{key,name,cards}] in a sensible order. Under 'tag' a card shows once per tag. */
function group(cards, by, opts) {
  const m = new Map(), put = (k, c) => { m.has(k) || m.set(k, []); m.get(k).push(c); }; let order = null, name = k => k;
  if (by === 'color') { order = CATS; }
  else if (by === 'type') { order = [...TYPES, 'Other']; name = k => ({ Sorcery: 'Sorceries', Other: 'Other' })[k] || k + 's'; }
  else if (by === 'cmc') { order = ['0', '1', '2', '3', '4', '5', '6', '7+', 'Land']; name = k => k === 'Land' ? 'Lands' : k; }
  else if (by === 'rarity') order = ['common', 'uncommon', 'rare', 'mythic', 'special'];
  else if (by === 'pair') { order = [...PAIRS.map(p => p[0]), '3+', 'Mono', 'Colorless', 'Land']; name = k => { const p = PAIRS.find(x => x[0] === k); return p ? p[1] : ({ '3+': 'Three or more', Mono: 'Single color', Land: 'Lands' })[k] || k; }; }
  else if (by === 'tag') { order = [...(opts && opts.tags || uniq(cards.flatMap(labels)).sort()), '']; name = k => k || 'Untagged'; if (opts && opts.tags) order.forEach(k => m.set(k, [])); }
  cards.forEach(c => {
    if (by === 'color') put(c.cat, c); else if (by === 'type') put(typeOf(c), c);
    else if (by === 'cmc') put(isLand(c) ? 'Land' : c.cmc >= 7 ? '7+' : String(Math.floor(c.cmc)), c);
    else if (by === 'rarity') put(c.rarity || 'special', c);
    else if (by === 'pair') { const x = c.colors.length > 1 ? c.colors : c.cat === 'Multicolored' ? c.ci : c.colors; put(isLand(c) ? 'Land' : x.length > 2 ? '3+' : x.length === 2 ? pairKey(x) : x.length ? 'Mono' : 'Colorless', c); }
    else if (by === 'tag') labels(c).length ? labels(c).forEach(t => put(t, c)) : put('', c);
    else put('all', c);
  });
  return uniq([...(order || []), ...m.keys()]).filter(k => m.has(k)).map(k => ({ key: k, name: name(k), cards: m.get(k) }));
}
const SORTS = { cmc: (a, b) => a.cmc - b.cmc, name: (a, b) => a.name.localeCompare(b.name), elo: (a, b) => (b.elo || 0) - (a.elo || 0), price: (a, b) => (b.usd || 0) - (a.usd || 0), type: (a, b) => TYPES.indexOf(typeOf(a)) - TYPES.indexOf(typeOf(b)) };
const sort = (cards, by) => cards.slice().sort((a, b) => (SORTS[by] || SORTS.cmc)(a, b) || a.cmc - b.cmc || a.name.localeCompare(b.name));

/* ---------- compare ---------- */
function compare(a, b) {
  const pool = new Map(); b.forEach(c => { pool.has(c.oid) || pool.set(c.oid, []); pool.get(c.oid).push(c); });
  const both = [], onlyA = []; a.forEach(c => { const p = pool.get(c.oid); if (p && p.length) both.push({ a: c, b: p.shift() }); else onlyA.push(c); });
  const onlyB = b.filter(c => pool.get(c.oid).includes(c));
  return { both, onlyA, onlyB, pctA: a.length ? both.length / a.length * 100 : 0, pctB: b.length ? both.length / b.length * 100 : 0 };
}

/* ---------- network ---------- */
function parseCubeId(s) { s = String(s || '').trim(); const m = /cubecobra\.com\/cube\/[a-z]+\/(?:json\/)?([^/?#\s]+)/i.exec(s); const id = m ? decodeURIComponent(m[1]) : s; return /^[\w-]{2,100}$/.test(id) ? id : null; }
async function getJson(url, opt) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 30000);
  try {
    let r; try { r = await fetch(url, { ...opt, signal: ac.signal }); } catch (e) { throw new Error(ac.signal.aborted ? 'That took too long. Try again.' : 'Could not reach ' + new URL(url).host + '. Check your connection, and open this page in a normal browser tab.'); }
    if (r.status === 404) throw new Error('Not found. Check the link, and that the cube is not private.');
    if (r.status === 429) throw new Error('Too many requests. Wait a minute and try again.');
    if (!r.ok) throw new Error(new URL(url).host + ' answered with an error (' + r.status + ').');
    return await r.json();
  } finally { clearTimeout(t); }
}
function normalizeCube(j) {
  if (!j || !j.cards || !Array.isArray(j.cards.mainboard)) throw new Error('That did not look like a Cube Cobra cube.');
  const seen = {}, boards = {};
  for (const b in j.cards) if (Array.isArray(j.cards[b])) boards[b] = j.cards[b].map(c => { const k = c.cardID; seen[k] = (seen[k] || 0) + 1; return fromApi(c, k + '#' + seen[k]); });
  boards.maybeboard = boards.maybeboard || [];
  return { id: j.id, shortId: j.shortId, name: j.name, version: j.version || 0, owner: j.owner && j.owner.username || '', boards };
}
async function fetchCube(link) {
  const id = parseCubeId(link); if (!id) throw new Error('Paste a Cube Cobra link or cube ID.');
  if (IO) return normalizeCube(await IO.fetchCube(id, S && id === S.cubeId));
  return normalizeCube(await getJson('https://cubecobra.com/cube/api/cubeJSON/' + encodeURIComponent(id)));
}
const wait = ms => new Promise(r => setTimeout(r, ms));
async function lookupCards(names) { // -> {found:[Card without uid], missing:[name]}
  const found = [], missing = [];
  if (IO) { (await IO.lookup(names)).forEach((x, i) => x ? found.push(fromApi(x, null)) : missing.push(names[i])); return { found, missing }; }
  for (let i = 0; i < names.length; i += 75) {
    if (i) await wait(120);
    const part = names.slice(i, i + 75);
    const j = await getJson('https://api.scryfall.com/cards/collection', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifiers: part.map(n => ({ name: n.split(' // ')[0] })) }) });
    const by = (j.data || []).map(s => fromScryfall(s, null));
    part.forEach(n => { const k = norm(n.split(' // ')[0]); const c = by.find(x => norm(x.name.split(' // ')[0]) === k); c ? found.push(c) : missing.push(n); });
  }
  return { found, missing };
}
async function autocomplete(q) { if (String(q).trim().length < 2) return []; if (IO) return IO.autocomplete(q); return (await getJson('https://api.scryfall.com/cards/autocomplete?q=' + encodeURIComponent(q))).data || []; }

/* ---------- store ---------- */
let S = null, past = [], future = [], subs = [], seq = 0, storageOk = true;
const boardsCopy = () => { const o = {}; for (const b in S.boards) o[b] = S.boards[b]; return o; };
function emit(why) { save(); subs.slice().forEach(f => f(why)); if (why !== 'tags') learnTags(); }
/* Cards added by name arrive without Scryfall Tagger tags, which removal and archetype detection rely on. tags.js holds the ones
   this engine uses, for every card. Filled in place, so undo steps that share the card objects get them too. */
let tagFile = null; const noTags = new Set();
function loadTagFile() { return tagFile || (tagFile = new Promise((ok, no) => { if (root.CUBE_TAGS) return ok(root.CUBE_TAGS); if (IO || typeof document === 'undefined') return ok(null); const el = document.createElement('script'); el.src = 'tags.js?v=' + (root.CUBE_TAGS_V || '1'); el.onload = () => ok(root.CUBE_TAGS || null); el.onerror = () => { el.remove(); tagFile = null; no(new Error('tags.js did not load')); }; document.head.appendChild(el); })); }
async function learnTags() {
  const need = () => [...new Set([...everyCard(), ...Object.values(S.base).flat(), ...past.concat(future).flatMap(x => Object.values(x.boards).flat())])].filter(c => !c.ot.length && isUuid(c.oid) && !noTags.has(c.oid));
  if (!need().length) return 0; let f; try { f = await loadTagFile(); } catch (e) { return 0; } if (!f) return 0;
  let n = 0; need().forEach(c => { const x = f.c[c.oid.replace(/-/g, '')], ot = otCache[c.oid] || (x && x.split(' ').map(i => f.t[parseInt(i, 36)])); if (ot && ot.length) { otCache[c.oid] = ot; c.ot = ot; n++; } else noTags.add(c.oid); });
  if (n) emit('tags'); return n;
}
/* One untouched copy of the saved work, taken the first time a new version of the site opens it. */
const SAFE = KEY + ':safety', BUILD = '2026-12-27';
function keepSafety(text) { try { const o = JSON.parse(localStorage.getItem(SAFE) || 'null'); if (o && o.build === BUILD) return; localStorage.setItem(SAFE, JSON.stringify({ build: BUILD, at: Date.now(), text })); localStorage.setItem(KEY, text); } catch (e) { try { localStorage.removeItem(SAFE); } catch (e2) { /* storage is off */ } } }
function save() { S.savedAt = Date.now(); if (IO) IO.save(S); try { localStorage.setItem(KEY, JSON.stringify(S)); storageOk = true; } catch (e) { storageOk = false; } }
function begin(label) { past.push({ label, boards: boardsCopy(), tagDefs: S.tagDefs }); if (past.length > 200) past.shift(); future = []; }
function swapState(from, to) { const x = from.pop(); if (!x) return null; to.push({ label: x.label, boards: boardsCopy(), tagDefs: S.tagDefs }); S.boards = x.boards; S.tagDefs = x.tagDefs; emit('undo'); return x.label; }
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
let live = false; const fixMap = o => { const m = new Map(); Object.values(o).flat().forEach(c => m.set(c.oid, uniq([...(m.get(c.oid) || []), ...fixes(c)]))); return m; };
const withFixes = (o, m) => { const x = {}; for (const b in o) x[b] = o[b].map(c => { const f = m.get(c.oid); return !f || f.length === fixes(c).length && f.every(t => c.tags.includes(t)) ? c : { ...c, tags: [...labels(c), ...f] }; }); return x; };
const applyFixes = m => { S.boards = withFixes(S.boards, m); };
// The Cube Cobra version, with your corrections, so both views count cards the same way
let liveCopy = null; const liveBoards = () => { const k = [S.base, ...Object.values(S.boards)]; if (!liveCopy || liveCopy.k.length !== k.length || liveCopy.k.some((x, i) => x !== k[i])) liveCopy = { k, v: withFixes(S.base, fixMap(S.boards)) }; return liveCopy.v; };
const shown = () => live ? liveBoards() : S.boards, everyCard = () => Object.values(S.boards).flat();
const findIn = (o, uid) => { for (const b in o) { const c = o[b].find(x => x.uid === uid); if (c) return { card: c, board: b }; } return null; }, find = uid => findIn(S.boards, uid);
function mapCards(uids, fn) { const set = new Set(uids); let n = 0; for (const b in S.boards) { let ch = false; const nx = S.boards[b].map(c => { if (!set.has(c.uid)) return c; const r = fn(c); if (r !== c) { ch = true; n++; } return r; }); if (ch) S.boards[b] = nx; } return n; }
function defTag(t, color) { if (!S.tagDefs[t]) S.tagDefs = { ...S.tagDefs, [t]: { color: color || TAG_PALETTE[Object.keys(S.tagDefs).length % TAG_PALETTE.length] } }; else if (color) S.tagDefs = { ...S.tagDefs, [t]: { color } }; }
const cleanTag = t => String(t || '').replace(/[;,"\n]/g, ' ').replace(/\s+/g, ' ').trim();
const canonTag = t => { t = cleanTag(t); return Object.keys(S.tagDefs).find(x => x.toLowerCase() === t.toLowerCase()) || t; };
// Raw edits: change state, make no undo entry. Public methods wrap them.
const R = {
  tag(uids, t) { t = canonTag(t); if (!t) return 0; defTag(t); return mapCards(uids, c => c.tags.includes(t) ? c : { ...c, tags: [...c.tags, t] }); },
  untag(uids, t) { t = canonTag(t); return mapCards(uids, c => c.tags.includes(t) ? { ...c, tags: c.tags.filter(x => x !== t) } : c); },
  move(uids, board, before) {
    const set = new Set(uids), moving = []; for (const b in S.boards) S.boards[b].forEach(c => set.has(c.uid) && moving.push(c));
    if (!moving.length) return 0;
    for (const b in S.boards) if (S.boards[b].some(c => set.has(c.uid))) S.boards[b] = S.boards[b].filter(c => !set.has(c.uid));
    const dest = (S.boards[board] || []).slice(), i = before ? dest.findIndex(c => c.uid === before) : -1; i < 0 ? dest.push(...moving) : dest.splice(i, 0, ...moving); S.boards[board] = dest; return moving.length;
  },
  remove(uids) { const set = new Set(uids); let n = 0; for (const b in S.boards) { const f = S.boards[b].filter(c => !set.has(c.uid)); if (f.length !== S.boards[b].length) { n += S.boards[b].length - f.length; S.boards[b] = f; } } return n; },
  add(cards, board) { const nx = cards.map(c => ({ ...c, uid: 'new:' + Date.now().toString(36) + ':' + (++seq), tags: (c.tags || []).slice(), raw: c.raw && c.raw.custom_name ? c.raw : {} })); nx.forEach(c => c.tags.forEach(t => defTag(t))); S.boards[board || 'mainboard'] = [...(S.boards[board || 'mainboard'] || []), ...nx]; return nx.map(c => c.uid); },
  cat(uids, cat) { return mapCards(uids, c => c.cat === cat ? c : { ...c, cat, raw: { ...c.raw, colorCategory: cat } }); }
};
function edit(label, fn) { if (live) { subs.slice().forEach(f => f('paused')); return 0; } const before = past.length; begin(label); const snap = past[past.length - 1], r = fn(); const same = snap.tagDefs === S.tagDefs && Object.keys({ ...snap.boards, ...S.boards }).every(b => snap.boards[b] === S.boards[b]); if (same) { past.length = before; return r; } emit('edit'); return r; }

const store = {
  get state() { return S; }, get storageOk() { return IO ? IO.ok() || storageOk : storageOk; },
  subscribe(f) { subs.push(f); return () => { subs = subs.filter(x => x !== f); }; },
  /* Reads normally include edits not uploaded yet. showLive(true) makes every read return the Cube Cobra version instead, and pauses editing. */
  get live() { return live; }, showLive(on) { live = !!on; },
  boards: () => shown(), cards: b => shown()[b || 'mainboard'] || [], all: () => Object.values(shown()).flat(), find: uid => findIn(shown(), uid),
  tags() { const n = {}; store.all().forEach(c => labels(c).forEach(t => n[t] = (n[t] || 0) + 1)); return uniq([...Object.keys(S.tagDefs), ...Object.keys(n)]).filter(t => !isFix(t)).map(t => ({ name: t, color: (S.tagDefs[t] || {}).color || '#6b7280', count: n[t] || 0 })); },
  createTag: (t, color) => { t = canonTag(t); if (t) edit('Create tag ' + t, () => defTag(t, color)); return t; },
  setTagColor: (t, color) => edit('Recolor ' + t, () => defTag(t, color)),
  renameTag: (a, b) => { b = cleanTag(b); if (!b || a === b) return; edit(`Rename tag ${a} to ${b}`, () => { const d = { ...S.tagDefs }, col = d[a]; delete d[a]; d[b] = d[b] || col; S.tagDefs = d; mapCards(everyCard().filter(c => c.tags.includes(a)).map(c => c.uid), c => ({ ...c, tags: uniq(c.tags.map(t => t === a ? b : t)) })); }); },
  deleteTag: t => edit('Delete tag ' + t, () => { R.untag(everyCard().map(c => c.uid), t); const d = { ...S.tagDefs }; delete d[t]; S.tagDefs = d; }),
  tag: (u, t) => edit(`Tag ${plural(u.length, 'card')} ${canonTag(t)}`, () => R.tag(u, t)),
  untag: (u, t) => edit(isFix(t) ? `Remove the correction from ${plural(u.length, 'card')}` : `Remove ${canonTag(t)} from ${plural(u.length, 'card')}`, () => R.untag(u, t)),
  toggleTag: (uid, t) => { const c = find(uid).card; t = canonTag(t); return c.tags.includes(t) ? store.untag([uid], t) : store.tag([uid], t); },
  /* Make cards count, or not count, toward a metric role. Only adds a correcting tag where detection says otherwise. */
  setRole: (u, key, on) => { const role = ROLES.find(x => x.key === key); return edit(on ? `Count ${plural(u.length, 'card')} as ${role.name}` : `Stop counting ${plural(u.length, 'card')} as ${role.name}`, () => { const used = new Set(), n = mapCards(u, c => {
    if (countsAs(c, key) === on) return c;
    const x = { ...c, tags: c.tags.filter(t => t.toLowerCase() !== key && t.toLowerCase() !== 'not:' + key) }; if (countsAs(x, key) !== on) { const t = canonTag(on ? key : 'not:' + key); used.add(t); x.tags.push(t); } return x; }); used.forEach(t => defTag(t)); return n; }); },
  move: (u, b, before) => edit(`Move ${plural(u.length, 'card')} to ${BOARD_NAMES[b] || b}`, () => R.move(u, b, before)),
  remove: u => edit(`Remove ${plural(u.length, 'card')}`, () => R.remove(u)),
  add: (cards, b) => edit(`Add ${plural(cards.length, 'card')}`, () => R.add(cards, b)),
  setCategory: (u, cat) => edit(`File ${plural(u.length, 'card')} under ${cat}`, () => R.cat(u, cat)),
  /* Drop cards on a group column. from = the column key the drag started in (tag grouping only). */
  drop(uids, by, key, from) {
    if (by === 'board') return { ok: true, n: store.move(uids, key) };
    if (by === 'color') return { ok: true, n: store.setCategory(uids, key) };
    if (by === 'tag') return { ok: true, n: edit(key ? `Tag ${plural(uids.length, 'card')} ${key}` : `Untag ${plural(uids.length, 'card')}`, () => { let n = 0; if (from && from !== key) n = R.untag(uids, from); if (key) n = R.tag(uids, key); else if (!from) uids.forEach(u => labels(find(u).card).forEach(t => { n += R.untag([u], t); })); return n; }) };
    return { ok: false, reason: (GROUPS[by] || 'This') + ' is printed on the card, so it cannot be changed by dragging. Group by color, tag or board to drag cards.' };
  },
  undo: () => swapState(past, future), redo: () => swapState(future, past),
  canUndo: () => past.length > 0, canRedo: () => future.length > 0, undoLabel: () => past.length ? past[past.length - 1].label : '', history: () => past.map(p => p.label),
  resetToBase() { edit('Discard all changes', () => { const m = fixMap(S.boards); S.boards = cloneBoards(S.base); applyFixes(m); }); },

  /* What differs from the last copy read from Cube Cobra */
  diff() {
    const at = o => { const m = new Map(); for (const b in o) o[b].forEach(c => m.set(c.uid, { c, b })); return m; };
    const A = at(S.base), B = at(S.boards), d = { added: [], removed: [], moved: [], retagged: [], recategorized: [] };
    B.forEach((x, u) => { const o = A.get(u); if (!o) return d.added.push({ card: x.c, board: x.b });
      if (o.b !== x.b) d.moved.push({ card: x.c, from: o.b, to: x.b });
      const a = labels(o.c), t = labels(x.c); if (a.length !== t.length || a.some(k => !t.includes(k))) d.retagged.push({ card: x.c, board: x.b, added: t.filter(k => !a.includes(k)), removed: a.filter(k => !t.includes(k)) });
      if (o.c.cat !== x.c.cat) d.recategorized.push({ card: x.c, board: x.b, from: o.c.cat, to: x.c.cat }); });
    A.forEach((x, u) => { if (!B.has(u)) d.removed.push({ card: x.c, board: x.b }); });
    d.total = d.added.length + d.removed.length + d.moved.length + d.retagged.length + d.recategorized.length;
    // Cube Cobra's CSV replace only notices cards that enter or leave a board, so these need the two-file route
    const moved = new Set(d.moved.map(x => x.card.uid)); d.labelOnly = uniq([...d.retagged, ...d.recategorized].map(x => x.card).filter(c => !moved.has(c.uid)).map(c => c.uid));
    return d;
  },
  /* One file when only the card list changed; two when tags or color categories changed on cards that stay put. */
  csvFiles() {
    const d = store.diff(), slug = (S.name || 'cube').replace(/[^\w-]+/g, '_'), full = { name: slug + '.csv', text: toCsv(S.boards) };
    if (!d.labelOnly.length) return { diff: d, files: [full] };
    const skip = new Set(d.labelOnly), part = {}; for (const b in S.boards) part[b] = S.boards[b].filter(c => !skip.has(c.uid));
    return { diff: d, files: [{ name: slug + '_step1.csv', text: toCsv(part) }, { name: slug + '_step2.csv', text: full.text }] };
  },
  uploadUrl: () => 'https://cubecobra.com/cube/list/' + S.cubeId,
  exportState: () => JSON.stringify(S), importState(t) { const x = JSON.parse(t); if (!x || !x.boards || !x.base || !x.boards.mainboard) throw new Error('That file is not a backup from this editor.'); begin('Restore backup'); S = x; S.tagDefs = S.tagDefs || {}; S.appliedInbox = S.appliedInbox || []; past = []; future = []; emit('load'); },

  /* Startup: saved work, or the snapshot built into the page. */
  init(snapshot) {
    let saved = null; try { const t = localStorage.getItem(KEY); saved = JSON.parse(t); if (!IO && saved && saved.boards && saved.base) keepSafety(t); } catch (e) { /* none */ }
    if (IO && IO.stored && (!saved || (IO.stored.savedAt || 0) > (saved.savedAt || 0))) saved = IO.stored;
    if (saved && saved.boards && saved.base) { S = saved; S.tagDefs = S.tagDefs || {}; S.appliedInbox = S.appliedInbox || []; everyCard().forEach(c => c.ot.length && (otCache[c.oid] = c.ot)); }
    else load(normalizeCube(snapshot));
    past = []; future = []; learnTags();
    // the same site open in two tabs: take the newer save instead of overwriting it
    if (!IO && typeof window !== 'undefined' && window.addEventListener) window.addEventListener('storage', e => { if (e.key !== KEY || !e.newValue) return; try { const x = JSON.parse(e.newValue); if (x && x.boards && x.base && (x.savedAt || 0) > (S.savedAt || 0)) store.replaceState(x); } catch (err) { /* ignore a half-written copy */ } });
    return S;
  },
  safety() { try { const o = JSON.parse(localStorage.getItem(SAFE)); return o ? { at: o.at, text: o.text } : null; } catch (e) { return null; } },
  learnTags: () => learnTags(),
  /* Another tab or device saved a newer copy. */
  replaceState(x) { S = x; S.tagDefs = S.tagDefs || {}; S.appliedInbox = S.appliedInbox || []; past = []; future = []; try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* db holds it */ } subs.slice().forEach(f => f('load')); },
  /* Read the live cube. Local edits are kept: they are replayed on top of the fresh copy. */
  /* Cheap version check; reads the whole cube only when Cube Cobra has a newer one. Resolves null when there is nothing new. */
  async autoSync() { if (IO) return null; const j = await getJson('https://cubecobra.com/cube/api/cubeJSON/' + encodeURIComponent(S.cubeId) + '?metadataOnly=true'); return j && j.version > S.version ? store.sync() : null; },
  async sync(link) { const r = await fetchCube(link || S.cubeId); return store.mergeRemote(r); },
  mergeRemote(remote) {
    const d = S.base ? store.diff() : { total: 0 }, hadVersion = S.version, defs = S.tagDefs, inbox = S.appliedInbox;
    // corrections never go to Cube Cobra, so carry them over by card; one that arrived there from elsewhere is taken too
    const mine = remote.id === S.cubeId ? fixMap(S.boards) : new Map(), was = fixMap(S.base || {}), keepFixes = () => { fixMap(S.base).forEach((f, id) => { if (mine.has(id)) mine.set(id, uniq([...mine.get(id), ...f.filter(t => !(was.get(id) || []).includes(t))])); }); applyFixes(mine); };
    if (remote.id !== S.cubeId || !d.total) { const same = remote.id === S.cubeId; load(remote); if (same) { S.tagDefs = { ...defs, ...S.tagDefs }; for (const t in defs) S.tagDefs[t] = defs[t]; S.appliedInbox = inbox; keepFixes(); } past = []; future = []; emit('sync'); return { changed: remote.version !== hadVersion, kept: 0 }; }
    const count = (o, b, oid) => (o[b] || []).filter(c => c.oid === oid).length, before = S.base;
    load(remote); S.tagDefs = { ...S.tagDefs, ...defs }; S.appliedInbox = inbox;
    const used = new Set(), pick = (id, b) => { const c = (S.boards[b] || []).find(x => x.id === id && !used.has(x.uid)); if (c) used.add(c.uid); return c; };
    // anything already done on Cube Cobra (e.g. your own upload) is skipped
    d.removed.forEach(x => { const c = pick(x.card.id, x.board); if (c && !d.added.some(y => y.card.id === c.id && y.board === x.board)) R.remove([c.uid]); });
    d.moved.forEach(x => { const c = pick(x.card.id, x.from); if (c) R.move([c.uid], x.to); });
    used.clear();
    d.added.forEach(x => { let c = pick(x.card.id, x.board);
      // uploaded, then switched to another printing on Cube Cobra: still the same card, so do not add it twice
      if (!c && count(S.base, x.board, x.card.oid) > count(before, x.board, x.card.oid)) { c = S.boards[x.board].find(y => y.oid === x.card.oid && !used.has(y.uid)); if (c) used.add(c.uid); }
      if (!c) { const [u] = R.add([x.card], x.board); used.add(u); } else x.card.tags.forEach(t => R.tag([c.uid], t)); });
    used.clear();
    d.retagged.forEach(x => { const c = pick(x.card.id, x.board); if (!c) return; x.added.forEach(t => R.tag([c.uid], t)); x.removed.forEach(t => R.untag([c.uid], t)); });
    used.clear();
    d.recategorized.forEach(x => { const c = pick(x.card.id, x.board); if (c) R.cat([c.uid], x.to); });
    keepFixes(); past = []; future = []; emit('sync'); return { changed: remote.version !== hadVersion, kept: store.diff().total };
  }
};
const cloneBoards = b => { const o = {}; for (const k in b) o[k] = b[k].slice(); return o; };
function load(cube) {
  S = { v: 1, cubeId: cube.id, name: cube.name, owner: cube.owner, version: cube.version, fetchedAt: Date.now(), base: cube.boards, boards: cloneBoards(cube.boards), tagDefs: {}, appliedInbox: [] };
  uniq(everyCard().flatMap(c => c.tags)).forEach(t => defTag(t));
}

/* ---------- CSV in Cube Cobra's own column order ---------- */
const CSV_HEADER = 'name,CMC,Type,Color,Set,Collector Number,Rarity,Color Category,status,Finish,board,maybeboard,image URL,image Back URL,tags,Notes,MTGO ID,Custom,Voucher,Artist,Voucher Cards';
const cell = v => { let t = v == null ? '' : String(v); if (typeof v === 'string' && /^[=+\-@\t\r]/.test(t)) t = "'" + t; return '"' + t.replace(/"/g, '""') + '"'; };
function toCsv(boards) {
  const out = [CSV_HEADER];
  for (const b in boards) boards[b].forEach(c => { const r = c.raw || {}, vc = c.id === 'voucher';
    out.push([c.name, c.cmc, c.type.replace('—', '-'), c.colors.join(''), c.set, c.cn, c.rarity, r.colorCategory ? c.cat : c.cat, r.status || 'Not Owned', r.finish || 'Non-foil', b, b === 'maybeboard', r.imgUrl || '', r.imgBackUrl || '', labels(c).join(';'), r.notes || '', '', c.id === 'custom-card' ? 'true' : 'false', vc ? 'true' : 'false', '', vc ? (r.voucher_cards || []).map(v => `${v.name} [${v.set}] ${v.cn}`).join('; ') : ''].map(cell).join(',')); });
  return out.join('\r\n') + '\r\n';
}

/* ---------- bulk commands (what Claude writes) ----------
   tag "removal": Card A; Card B          untag "removal": Card A
   add: Card; Card   |  add to maybeboard: Card      remove: Card; Card
   move to maybeboard: Card; Card         swap: Old Card -> New Card; Old 2 -> New 2
   category Blue: Card                    rename tag "a" -> "b"        delete tag "a"
   In place of names, a search in braces: tag "cheap": {t:creature cmc<=2}
   Lists may continue on the next lines. # starts a comment. */
function lev(a, b) { if (Math.abs(a.length - b.length) > 4) return 9; let p = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { const q = [i]; for (let j = 1; j <= b.length; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] !== b[j - 1])); p = q; } return p[b.length]; }
const face = n => norm(n).split('/')[0].trim();
function parseCommands(text) {
  const HEAD = /^\s*(tag|untag|add|remove|cut|move|swap|category|rename tag|delete tag)\b/i, lines = [];
  String(text || '').split(/\r?\n/).forEach((l, i) => { if (/^\s*(#|```)/.test(l) || !l.trim()) return; const t = l.trim();
    const isHead = HEAD.test(t) && (/^(rename|delete) tag/i.test(t) || /^(?:tag|untag)\s+("[^"]+"|[^:]+):|^(?:add|remove|cut)(?:\s+to\s+\w+)?\s*:|^move\s+to\s+\w+\s*:|^swap\s*:|^category\s+\w+\s*:/i.test(t));
    const stray = /^[a-z][^;{]*:/.test(t); // card names start with a capital, so this is a mistyped command
    if (isHead || stray || !lines.length) lines.push({ line: i + 1, text: t }); else lines[lines.length - 1].text += (/[;:{]$/.test(lines[lines.length - 1].text) ? ' ' : '; ') + t; });
  const pool = everyCard(), byName = new Map(); pool.forEach(c => { const add = k => { byName.has(k) || byName.set(k, []); byName.get(k).includes(c) || byName.get(k).push(c); }; add(norm(c.name)); add(face(c.name)); });
  const ops = [], errors = [];
  const items = s => { const out = []; let cur = '', d = 0; for (const ch of s) { if (ch === '{') d++; if (ch === '}') d--; if (ch === ';' && d <= 0) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out.map(x => x.trim().replace(/^[-*•]\s+/, '').replace(/^\d+x?\s+(?=[A-Z])/, '')).filter(Boolean); };
  const resolve = (s, op, line, boards) => { const cards = [], missing = [];
    items(s).forEach(x => { const m = /^\{(.*)\}$/.exec(x);
      if (m) { const f = compileQuery(m[1]), hit = (S.boards.mainboard || []).filter(f); hit.length ? cards.push(...hit) : missing.push({ name: x, suggestion: null }); return; }
      const hit = byName.get(norm(x)) || byName.get(face(x)); const ok = hit && (boards ? hit.filter(c => find(c.uid).board !== boards) : hit);
      if (ok && ok.length) cards.push(...(op === 'remove' ? ok.slice(0, 1) : ok));
      else if (hit) return; else { let best = null, bd = 4; byName.forEach((v, k) => { const z = lev(norm(x), k); if (z < bd) { bd = z; best = v[0].name; } }); missing.push({ name: x, suggestion: best }); } });
    return { cards: uniq(cards), missing }; };
  lines.forEach(({ line, text: t }) => { let m; const bad = why => errors.push({ line, text: t.slice(0, 120), why });
    const board = b => { b = (b || 'mainboard').toLowerCase(); b = { main: 'mainboard', maybe: 'maybeboard' }[b] || b; return S.boards[b] ? b : null; };
    if ((m = /^rename tag\s+"?(.+?)"?\s*(?:->|→|to)\s*"?([^"]+)"?$/i.exec(t))) return ops.push({ op: 'renameTag', from: canonTag(m[1]), to: cleanTag(m[2]), cards: [], missing: [], line });
    if ((m = /^delete tag\s+"?([^"]+?)"?$/i.exec(t))) return ops.push({ op: 'deleteTag', tag: canonTag(m[1]), cards: [], missing: [], line });
    if ((m = /^(tag|untag)\s+(?:"([^"]+)"|([^:]+))\s*:\s*(.*)$/i.exec(t))) { // unquoted tags may hold a colon, e.g. reanimator:enabler
      let tag = m[2] || m[3], rest = m[4]; if (!m[2]) { const r = /^(enabler|payoff|removal)\s*:\s*(.*)$/i.exec(rest) || /^(\w+:(?:enabler|payoff))\s*:\s*(.*)$/i.exec(rest); if (r) { tag += ':' + r[1]; rest = r[2]; } }
      return ops.push({ op: m[1].toLowerCase(), tag: canonTag(tag), line, ...resolve(rest) }); }
    if ((m = /^add(?:\s+to\s+(\w+))?\s*:\s*(.*)$/i.exec(t))) { const b = board(m[1]); if (!b) return bad('Unknown board'); return ops.push({ op: 'add', board: b, names: items(m[2]), cards: [], missing: [], line }); }
    if ((m = /^(?:remove|cut)\s*:\s*(.*)$/i.exec(t))) return ops.push({ op: 'remove', line, ...resolve(m[1], 'remove') });
    if ((m = /^move\s+to\s+(\w+)\s*:\s*(.*)$/i.exec(t))) { const b = board(m[1]); if (!b) return bad('Unknown board'); return ops.push({ op: 'move', board: b, line, ...resolve(m[2], 'move', b) }); }
    if ((m = /^category\s+(\w+)\s*:\s*(.*)$/i.exec(t))) { const c = normCat(m[1]); if (!c) return bad('Unknown color category'); return ops.push({ op: 'category', cat: c, line, ...resolve(m[2]) }); }
    if ((m = /^swap\s*:\s*(.*)$/i.exec(t))) { const pairs = [], missing = []; items(m[1]).forEach(p => { const q = p.split(/\s*(?:->|→)\s*/); if (q.length !== 2) return missing.push({ name: p, suggestion: null }); const r = resolve(q[0], 'remove'); if (r.missing.length) missing.push(...r.missing); else pairs.push({ out: r.cards[0], inName: q[1] }); }); return ops.push({ op: 'swap', pairs, cards: pairs.map(p => p.out), missing, line }); }
    bad('Not a command I know'); });
  ops.forEach(o => { o.summary = { tag: () => `Tag ${plural(o.cards.length, 'card')} “${o.tag}”`, untag: () => `Remove “${o.tag}” from ${plural(o.cards.length, 'card')}`, add: () => `Add ${plural(o.names.length, 'card')} to ${BOARD_NAMES[o.board] || o.board}`, remove: () => `Remove ${plural(o.cards.length, 'card')}`, move: () => `Move ${plural(o.cards.length, 'card')} to ${BOARD_NAMES[o.board] || o.board}`, category: () => `File ${plural(o.cards.length, 'card')} under ${o.cat}`, swap: () => `Swap ${plural(o.pairs.length, 'card')}`, renameTag: () => `Rename “${o.from}” to “${o.to}”`, deleteTag: () => `Delete tag “${o.tag}”` }[o.op](); });
  return { ops, errors, missing: ops.flatMap(o => o.missing) };
}
/* Applies as one undo step. Looks new cards up on Scryfall first; nothing changes if that fails. */
async function runCommands(text) {
  const plan = parseCommands(text), want = uniq(plan.ops.flatMap(o => o.op === 'add' ? o.names : o.op === 'swap' ? o.pairs.map(p => p.inName) : []));
  const got = new Map(); let notFound = [];
  if (want.length) { const local = new Map(everyCard().map(c => [norm(c.name), c])); const ask = want.filter(n => { const c = local.get(norm(n)); if (c) got.set(norm(n), { ...c, tags: [], raw: {} }); return !c; });
    if (ask.length) { const r = await lookupCards(ask); r.found.forEach(c => { got.set(norm(c.name), c); got.set(face(c.name), c); }); notFound = r.missing; } }
  const getC = n => got.get(norm(n)) || got.get(face(n)); let n = 0;
  edit('Bulk update from commands', () => plan.ops.forEach(o => { const u = o.cards.map(c => c.uid);
    if (o.op === 'tag') n += R.tag(u, o.tag); else if (o.op === 'untag') n += R.untag(u, o.tag);
    else if (o.op === 'remove') n += R.remove(u); else if (o.op === 'move') n += R.move(u, o.board); else if (o.op === 'category') n += R.cat(u, o.cat);
    else if (o.op === 'add') { const cs = o.names.map(getC).filter(Boolean); if (cs.length) n += R.add(cs, o.board).length; }
    else if (o.op === 'swap') o.pairs.forEach(p => { const c = getC(p.inName), f = find(p.out.uid); if (!c || !f) return; const i = S.boards[f.board].findIndex(x => x.uid === p.out.uid); R.remove([p.out.uid]); const [nu] = R.add([c], f.board); const a = S.boards[f.board].slice(), x = a.pop(); a.splice(i, 0, x); S.boards[f.board] = a; n++; });
    else if (o.op === 'renameTag') { const d = { ...S.tagDefs }, col = d[o.from]; delete d[o.from]; d[o.to] = d[o.to] || col || { color: TAG_PALETTE[0] }; S.tagDefs = d; n += mapCards(everyCard().filter(c => c.tags.includes(o.from)).map(c => c.uid), c => ({ ...c, tags: uniq(c.tags.map(t => t === o.from ? o.to : t)) })); }
    else if (o.op === 'deleteTag') { n += R.untag(everyCard().map(c => c.uid), o.tag); const d = { ...S.tagDefs }; delete d[o.tag]; S.tagDefs = d; } }));
  return { changed: n, notFound, missing: plan.missing, errors: plan.errors };
}
/* cube-inbox.js beside the page: window.CUBE_INBOX = {id, note, commands}. Resolves null when there is nothing new. */
function checkInbox() {
  if (IO) return Promise.resolve(null); // cloud.js shows its own notice, live
  return new Promise(res => { if (typeof document === 'undefined') return res(null); root.CUBE_INBOX = null; const s = document.createElement('script'); s.src = 'cube-inbox.js?t=' + Date.now();
    s.onload = () => { s.remove(); const x = root.CUBE_INBOX; res(x && x.commands && !S.appliedInbox.includes(String(x.id)) ? { id: String(x.id), note: String(x.note || ''), commands: String(x.commands) } : null); }; s.onerror = () => { s.remove(); res(null); }; document.head.appendChild(s); });
}
const markInbox = id => { S.appliedInbox = [...S.appliedInbox, String(id)].slice(-200); save(); };

/* ---------- small browser helpers ---------- */
function download(name, text, type) { if (IO) return IO.download(name, text); const u = URL.createObjectURL(new Blob([text], { type: type || 'text/csv;charset=utf-8' })), a = document.createElement('a'); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 5000); }
/* Call once. When a card image fails, tries Scryfall, then marks the img with class "noimg" so CSS can show a text card. Needs data-id on the <img>. */
function imageFallback() { document.addEventListener('error', e => { const i = e.target; if (!i || i.tagName !== 'IMG' || !i.dataset.id) return; const id = i.dataset.id; if (isUuid(id) && !i.dataset.retry) { i.dataset.retry = 1; i.src = scryImg(id, /small/.test(i.src) ? 'small' : 'normal'); } else i.classList.add('noimg'); }, true); }
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m]);

root.Cube = { CUBE_ID, KEY, COLORS, COLOR_NAMES, CATS, PAIRS, TYPES, BOARD_NAMES, TAG_PALETTE, ARCHETYPES: ARCHETYPES.map(a => ({ id: a.id, name: a.name })), METRICS, GROUPS, store, metrics, compare, group, sort, compileQuery, typeOf, isLand, isCreature, letter, removalInfo, countsAs, ROLES, isFix, labels, fixes, fixingColors, pairKey, parseCubeId, fetchCube, normalizeCube, lookupCards, autocomplete, parseCommands, runCommands, checkInbox, markInbox, download, imageFallback, toCsv, esc, norm };
if (typeof module !== 'undefined') module.exports = root.Cube;
})(typeof window !== 'undefined' ? window : globalThis);
