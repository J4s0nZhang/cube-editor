/* Draft simulator. Part 1 is the engine (no DOM). Part 2 draws the Draft tab with helpers from index.html.
   It only ever reads the cube. Its own progress is saved under separate keys. */
(function (root) {
'use strict';
const COLORS = ['W', 'U', 'B', 'R', 'G'], NAMES = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' }, BASICS = { W: 'Plains', U: 'Island', B: 'Swamp', R: 'Mountain', G: 'Forest' };
const C = () => root.Cube || Cube;

/* ---------- engine ---------- */
function shuffle(a, rnd) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor((rnd || Math.random)() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const slim = c => { const { raw, uid, usd, art, ...x } = c; return x; };
/* 0 (worst) to 1 (best) by Cube Cobra Elo rank inside this cube. Cards without an Elo yet sit in the middle. */
function rate(cards) { const e = cards.map((c, i) => [c.elo, i]).filter(x => x[0]).sort((a, b) => a[0] - b[0]), r = Array(cards.length).fill(0.5); e.forEach((x, k) => { r[x[1]] = e.length > 1 ? k / (e.length - 1) : 0.5; }); return r; }
function roles(cards) { // per card: archetype roles, weighted down when half the cube has them
  const R = C().ROLES.filter(r => r.key !== 'removal'), on = R.map(r => cards.map(c => C().countsAs(c, r.key))), n = on.map(a => a.filter(Boolean).length);
  return { keys: R.map(r => r.key), n, of: cards.map((c, i) => R.map((r, k) => k).filter(k => on[k][i])) }; }
const cols = c => C().isLand(c) ? [] : c.colors;
function create(cube, o) {
  const need = o.seats * o.rounds * o.size; if (cube.length < need) throw new Error(`This needs ${need} cards and the cube has ${cube.length}.`);
  const deck = shuffle(cube, o.rnd).slice(0, need).map(slim), packs = []; let k = 0;
  for (let r = 0; r < o.rounds; r++) packs.push(Array.from({ length: o.seats }, () => Array.from({ length: o.size }, () => k++)));
  const d = { v: 1, seats: o.seats, rounds: o.rounds, size: o.size, from: o.from || '', cube: cube.length, cards: deck, packs, round: 0, turn: 0, hands: packs[0].map(p => p.slice()), pools: Array.from({ length: o.seats }, () => []), side: [], phase: 'pick', deck: [], basics: {} };
  d.bots = cast(d, o.bots || 'mixed', o.rnd); return d;
}
/* Who sits at the table. Power bots take strong cards in their colors. Synergy bots start with a favorite archetype and build around it.
   Mixed: just over half are synergy bots. Seat 0 is you. */
function cast(d, mode, rnd) {
  const n = d.seats - 1, syn = mode === 'synergy' ? n : mode === 'power' ? 0 : mode === 'even' ? Math.round(n / 2) : Math.ceil(n * 0.55), K = know(d), min = 5;
  const ok = K.roles.keys.map((k, i) => i).filter(i => i % 2 === 0 && K.roles.n[i] >= min && K.roles.n[i + 1] >= min).map(i => K.roles.keys[i].split(':')[0]).filter(x => x !== 'spells'); // this cube has no spells archetype by choice
  let favs = shuffle(ok, rnd); const seats = shuffle([...Array(syn).fill('synergy'), ...Array(n - syn).fill('power')], rnd);
  return [null, ...seats.map(style => { if (style === 'power' || !ok.length) return { style: 'power' }; if (!favs.length) favs = shuffle(ok, rnd); return { style, fav: favs.pop() }; })];
}
const rarity = (d, k) => Math.max(0.12, 1 - know(d).roles.n[k] / (d.cards.length / 4)); // a role a quarter of the cube fills is no signal
/* 0 to 1: how well card i serves the archetype a synergy bot is building */
function themed(d, pool, i, fav) {
  const R = know(d).roles, cnt = {}; pool.forEach(j => R.of[j].forEach(k => cnt[k] = (cnt[k] || 0) + 1));
  const pull = k => { const e = k & ~1; return (R.keys[e].split(':')[0] === fav ? 2 : 0) + Math.min(6, cnt[e] || 0) * rarity(d, e) + Math.min(6, cnt[e + 1] || 0) * rarity(d, e + 1); };
  let top = 0.01; for (let k = 0; k < R.keys.length; k += 2) top = Math.max(top, pull(k));
  let b = 0; R.of[i].forEach(k => { const other = cnt[k ^ 1] || 0, same = cnt[k] || 0; b = Math.max(b, (0.35 + 0.65 * rarity(d, k)) * Math.pow(pull(k) / top, 2) * (0.65 + 0.35 * Math.min(1, other / 3)) * (same > other + 7 ? 0.5 : 1)); }); return b;
}
const memo = new WeakMap(), know = d => { let m = memo.get(d.cards); if (!m) memo.set(d.cards, m = { rate: rate(d.cards), roles: roles(d.cards) }); return m; };
function weights(d, pool) { const { rate: r } = know(d), w = {}; COLORS.forEach(k => w[k] = 0); pool.forEach(i => { const cs = cols(d.cards[i]); cs.forEach(k => w[k] += (0.35 + r[i]) / cs.length); }); return w; }
/* How much a drafter wants card i, given what they have: strength, then colors, then synergy. */
function want(d, pool, i, noise, bot) {
  const K = know(d), c = d.cards[i], n = pool.length, w = weights(d, pool), top = COLORS.slice().sort((a, b) => w[b] - w[a]), max = w[top[0]] || 1, t = Math.min(1, n / 14);
  let fit; const cs = cols(c);
  if (C().isLand(c)) { const f = C().fixingColors(c), m = f.filter(k => k === top[0] || k === top[1]).length; fit = n < 5 ? 0.35 : m >= 2 ? 0.8 : m === 1 && f.length < 3 ? 0.3 : 0.1; }
  else if (!cs.length) fit = 0.75;
  else fit = n > 12 ? (cs.every(k => k === top[0] || k === top[1]) ? 1 : cs.some(k => k === top[0] || k === top[1]) && cs.length > 1 ? 0.25 : 0) : Math.min(...cs.map(k => w[k] / max));
  if (bot && bot.style === 'synergy') return K.rate[i] * 0.6 + fit * t * (n > 18 ? 1.45 : 1.05) + themed(d, pool, i, bot.fav) * 0.95 - (cs.length > 2 ? 0.12 : 0) + (noise || 0);
  let syn = 0; if (n) { const cnt = {}; pool.forEach(j => K.roles.of[j].forEach(k => cnt[k] = (cnt[k] || 0) + 1)); K.roles.of[i].forEach(k => { const o = k ^ 1, rare = Math.max(0, 1 - K.roles.n[k] / (d.cards.length / 4)); syn = Math.max(syn, Math.min(1, (cnt[o] || 0) / 4) * rare); }); }
  return K.rate[i] + fit * t * 1.1 + syn * Math.min(1, n / 8) * 0.35 - (cs.length > 2 ? 0.12 : 0) + (noise || 0);
}
const best = (d, pool, hand, rnd, bot) => hand.reduce((b, i) => { const s = want(d, pool, i, ((rnd || Math.random)() - 0.5) * 0.24, bot); return s > b[0] ? [s, i] : b; }, [-9, hand[0]])[1];
/* You take card i; every bot picks; packs move left in odd rounds and right in even ones. Returns a new state. */
function pick(d, i, rnd) {
  if (d.phase !== 'pick' || !d.hands[0].includes(i)) return d;
  const got = d.hands.map((h, s) => s ? best(d, d.pools[s], h, rnd, d.bots && d.bots[s]) : i), hands = d.hands.map((h, s) => h.filter(x => x !== got[s])), pools = d.pools.map((p, s) => [...p, got[s]]);
  const x = { ...d, pools, turn: d.turn + 1 }; delete x.wheel;
  if (hands[0].length) { const dir = d.round % 2 ? -1 : 1, N = d.seats; x.hands = hands.map((h, s) => hands[(s + dir + N) % N]); }
  else if (d.round + 1 < d.rounds) { x.round = d.round + 1; x.turn = 0; x.hands = d.packs[x.round].map(p => p.slice()); }
  else { x.hands = []; x.phase = 'build'; Object.assign(x, mine(x)); }
  return x;
}
/* When a pack comes back around: what left it since you last saw it. */
function gone(d) { if (d.phase !== 'pick' || d.turn < d.seats) return null; const h = d.hands[0], p = d.packs[d.round].find(p => p.includes(h[0])); const at = i => { for (const pool of d.pools) { const k = pool.indexOf(i); if (k >= 0) return k; } return -1; }, first = d.round * d.size + d.turn - d.seats; return p.filter(i => !h.includes(i) && at(i) >= first).sort((a, b) => at(a) - at(b)); }
function basicsFor(cards, n) { // split basics by colored mana symbols
  const w = {}; COLORS.forEach(k => w[k] = 0); cards.forEach(c => { if (C().isLand(c)) return; const s = (c.cost || []).join('').toUpperCase(); COLORS.forEach(k => w[k] += (s.split(k).length - 1) || 0); if (!COLORS.some(k => s.includes(k))) c.colors.forEach(k => w[k]++); });
  const T = COLORS.reduce((a, k) => a + w[k], 0); if (!T || n <= 0) return {}; const ex = COLORS.map(k => [k, w[k] / T * n]), out = {}; let left = n; ex.forEach(([k, v]) => { const q = Math.floor(v); if (q) out[k] = q; left -= q; }); ex.sort((a, b) => (b[1] % 1) - (a[1] % 1)); for (let i = 0; left > 0; i = (i + 1) % 5) { if (ex[i][1] > 0) { out[ex[i][0]] = (out[ex[i][0]] || 0) + 1; left--; } } return out;
}
const kept = d => d.pools[0].filter(i => !(d.side || []).includes(i));
/* Your deck: what you did not set aside. If that is already deck-sized, all of it; otherwise the best two-color deck from it. */
function mine(d) { const k = kept(d), sp = k.filter(i => !C().isLand(d.cards[i])); if (!(d.side || []).length || sp.length > 23) return suggest(d, k); const colors = {}; sp.forEach(i => d.cards[i].colors.forEach(c => colors[c] = 1)); const lands = k.filter(i => C().isLand(d.cards[i])), deck = [...sp, ...lands]; return { deck, basics: basicsFor(deck.map(i => d.cards[i]), Math.max(0, landCount(d, sp.length) - lands.length)) }; }
const landCount = (d, spells) => d.pools[0].length >= 38 ? Math.max(17, 40 - spells) : Math.round(spells * 17 / 23);
function suggest(d, pool, bot) { // best two-color deck: 23 spells and 17 lands, scaled down for small pools
  const K = know(d), spells = Math.min(23, Math.round(d.pools[0].length * 0.6)), pairs = []; COLORS.forEach((a, i) => COLORS.slice(i + 1).forEach(b => pairs.push([a, b])));
  let top = null; pairs.forEach(p => { const ok = pool.filter(i => !C().isLand(d.cards[i]) && d.cards[i].colors.every(k => p.includes(k))), sc = ok.map(i => [bot && bot.style === 'synergy' ? 0.5 + K.rate[i] * 0.5 + themed(d, pool, i, bot.fav) * 0.8 : K.rate[i] + 0.5 + want(d, ok, i) * 0.15, i]).sort((x, y) => y[0] - x[0]).slice(0, spells), t = sc.reduce((s, x) => s + x[0], 0); if (!top || t > top.t) top = { t, p, deck: sc.map(x => x[1]) }; });
  const total = landCount(d, top.deck.length), lands = pool.filter(i => { const c = d.cards[i]; return C().isLand(c) && C().fixingColors(c).filter(k => top.p.includes(k)).length >= 2; }).slice(0, 8), deck = [...top.deck, ...lands];
  return { deck, basics: basicsFor(deck.map(i => d.cards[i]), Math.max(0, total - lands.length)) };
}
function read(d, idx) { // what a pile of cards adds up to
  const K = know(d), cs = idx.map(i => d.cards[i]), sp = cs.filter(c => !C().isLand(c)), cnt = {}; idx.forEach(i => K.roles.of[i].forEach(k => cnt[k] = (cnt[k] || 0) + 1));
  const arch = []; for (let k = 0; k < K.roles.keys.length; k += 2) { const e = cnt[k] || 0, p = cnt[k + 1] || 0, all = K.roles.n[k] + K.roles.n[k + 1]; if (e >= 2 && p >= 2 && all) arch.push({ id: K.roles.keys[k].split(':')[0], e, p, lift: (e + p) / all * d.cards.length / Math.max(1, idx.length) * Math.min(1, Math.min(e, p) / 4) }); }
  const w = {}; COLORS.forEach(k => w[k] = sp.filter(c => c.colors.includes(k)).length);
  return { n: cs.length, spells: sp.length, creatures: sp.filter(C().isCreature).length, avg: sp.length ? sp.reduce((s, c) => s + c.cmc, 0) / sp.length : 0, colors: w, removal: sp.filter(c => C().countsAs(c, 'removal')).length, arch: arch.sort((a, b) => b.lift - a.lift) };
}
/* Many bot-only drafts of one cube, to see what each kind of bot goes for. Call step() once per draft. */
function simulator(cube, o) {
  const N = o.seats * o.rounds * o.size, n = cube.length, zero = () => Array(n).fill(0), half = () => ({ seen: zero(), took: zero(), pos: zero() });
  const base = { seats: o.seats + 1, rounds: o.rounds, size: o.size, cards: cube.map(slim), pools: [] }, out = { drafts: 0, cards: base.cards, noElo: cube.filter(c => !c.elo).length, power: half(), synergy: half(), arch: {}, bots: { power: 0, synergy: 0 } };
  const A = id => out.arch[id] = out.arch[id] || { want: 0, kept: 0, power: 0, synergy: 0 };
  out.step = rnd => {
    const deal = shuffle(cube.map((c, i) => i), rnd).slice(0, N), bots = cast(base, 'even', rnd).slice(1), pools = bots.map(() => []); let k = 0;
    for (let r = 0; r < o.rounds; r++) { let hands = bots.map(() => { const h = deal.slice(k, k + o.size); k += o.size; return h; });
      for (let t = 0; t < o.size; t++) { const got = hands.map((h, s) => best(base, pools[s], h, rnd, bots[s])); hands.forEach((h, s) => { const q = out[bots[s].style]; h.forEach(i => q.seen[i]++); q.took[got[s]]++; q.pos[got[s]] += t + 1; pools[s].push(got[s]); }); hands = hands.map((h, s) => h.filter(i => i !== got[s])); const dir = r % 2 ? -1 : 1, m = bots.length; hands = hands.map((h, s) => hands[(s + dir + m) % m]); } }
    bots.forEach((b, s) => { out.bots[b.style]++; const main = read(base, pools[s]).arch[0]; if (main) A(main.id)[b.style]++; if (b.fav) { A(b.fav).want++; if (main && main.id === b.fav) A(b.fav).kept++; } });
    out.drafts++; return pools; };
  out.rate = (style, i) => out[style].seen[i] ? out[style].took[i] / out[style].seen[i] : 0; out.pos = i => (out.power.pos[i] + out.synergy.pos[i]) / Math.max(1, out.power.took[i] + out.synergy.took[i]);
  return out;
}
const archName = id => C().ARCHETYPES.find(a => a.id === id).name;
const deckText = d => { const side = d.pools[0].filter(i => !d.deck.includes(i)), l = a => a.map(i => '1 ' + d.cards[i].name).join('\n'); return l(d.deck) + '\n' + COLORS.filter(k => d.basics[k]).map(k => d.basics[k] + ' ' + BASICS[k]).join('\n') + '\n\nSideboard\n' + l(side) + '\n'; };
const Engine = { simulator, shuffle, create, cast, themed, mine, kept, pick, best, want, gone, suggest, basicsFor, read, rate, deckText };
if (typeof module !== 'undefined') module.exports = Engine;
if (typeof document === 'undefined') { root.DraftEngine = Engine; return; }

/* ---------- the Draft tab ---------- */
const KEY = 'json-cube-editor:draft', opt = { seats: 8, rounds: 3, size: 15, quick: false, by: 'cmc', bots: 'mixed' };
let rep = null, repOn = false, repCat = '', repMore = 24, repRun = 0; const RUNS = 100;
let D = null, past = [], sel = null, sample = [], tab = 'deck', hand = null, open = null;
try { Object.assign(opt, JSON.parse(localStorage.getItem(KEY + ':opt')) || {}); const c = JSON.parse(localStorage.getItem(KEY + ':cards')), p = JSON.parse(localStorage.getItem(KEY)); if (c && p && p.v === 1 && c.id === p.id) D = { ...p, cards: c.cards }; } catch (e) { /* start fresh */ }
const store = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* the draft still works until the page closes */ } };
function save(first) { if (!D) { store(KEY, null); store(KEY + ':cards', null); return; } if (first) store(KEY + ':cards', { id: D.id, cards: D.cards }); const { cards, ...p } = D; store(KEY, p); }
const saveOpt = () => store(KEY + ':opt', opt);
const big = c => `<div class="tc" style="--k:${kv(c)}"><div class="n"><span>${E(c.name)}</span></div><div>${pips(c)}<br>${E(c.type)}</div></div>`;
const el = (c, i, o) => `<div class="card" role="${o.role || 'button'}" tabindex="${o.tab == null ? 0 : o.tab}" data-i="${i}" ${o.on != null ? `aria-selected="${o.on}"` : ''} aria-label="${E(c.name)}${o.say ? ', ' + o.say : ''}">${big(c)}<img src="${E(o.hi ? c.img : c.imgS)}" data-id="${E(c.id)}" alt="${E(c.name)}" decoding="async" draggable="false"></div>`;
const colorDots = w => COLORS.filter(k => w[k]).map(k => `<span class="cd" title="${NAMES[k]}"><i class="sw" style="--k:var(--${k})"></i>${w[k]}</span>`).join('');
const archLine = r => r.arch.slice(0, 3).map(a => `<span class="chip p">${E(archName(a.id))} <span class="dim">${a.e} enablers, ${a.p} payoffs</span></span>`).join('');
const groups = (idx, by) => { const cs = idx.map(i => ({ ...D.cards[i], _i: i })); if (by === 'color') return C().group(cs, 'color'); const m = [['0–1', c => c.cmc <= 1], ['2', c => c.cmc > 1 && c.cmc <= 2], ['3', c => c.cmc > 2 && c.cmc <= 3], ['4', c => c.cmc > 3 && c.cmc <= 4], ['5', c => c.cmc > 4 && c.cmc <= 5], ['6+', c => c.cmc > 5]].map(([name, f]) => ({ name, cards: cs.filter(c => !C().isLand(c) && f(c)) })); const l = cs.filter(C().isLand); if (l.length) m.push({ name: 'Lands', cards: l }); return m; };
const piles = (idx, by, act, say) => `<div class="dpiles">${groups(idx, by).map(g => `<section><div class="dh">${E(g.name)} <span class="dim">${g.cards.length}</span></div><div class="stack">${g.cards.slice().sort((a, b) => a.cmc - b.cmc || C().isCreature(b) - C().isCreature(a) || a.name.localeCompare(b.name)).map(c => el(c, c._i, { tab: act ? 0 : -1, role: act ? 'button' : 'img', say })).join('')}</div></section>`).join('')}</div>`;

function setup() {
  const cube = st.cards(), n = cube.length, need = opt.seats * opt.rounds * opt.size, fit = Math.floor(n / (opt.rounds * opt.size)), live = st.live;
  sample = sample.filter(u => st.find(u)); if (sample.length !== Math.min(opt.size, n)) sample = shuffle(cube).slice(0, opt.size).map(c => c.uid);
  const pk = C().group(sample.map(u => st.find(u).card), 'color').flatMap(g => C().sort(g.cards, 'cmc')), cr = pk.filter(C().isCreature).length, sl = (id, l, v, a, f) => `<label>${l} <select class="in" id="${id}">${a.map(x => `<option value="${x}" ${x === v ? 'selected' : ''}>${f ? f(x) : x}</option>`).join('')}</select></label>`, R = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  page.innerHTML = `<div class="dset"><section class="dgo"><h2>Draft your cube</h2><p class="dim">You draft against bots, then build a deck and draw test hands. ${live ? 'This uses the cube as it is on Cube Cobra now.' : st.diff().total ? 'This uses your cube with your edits, uploaded or not.' : ''} Nothing here changes your cube.</p>
   <div class="dopts">${sl('d-seats', 'Players', opt.seats, R(2, 12), x => x + (x === 2 ? ' (you and 1 bot)' : ` (you and ${x - 1} bots)`))}${sl('d-rounds', 'Packs each', opt.rounds, R(1, 5))}${sl('d-size', 'Cards per pack', opt.size, R(8, 20))}${sl('d-bots', 'Bots', opt.bots, ['mixed', 'power', 'synergy'], x => ({ mixed: 'Mixed table', power: 'All power', synergy: 'All synergy' })[x])}</div><p class="dim sm" style="margin:0 0 6px">${{ mixed: 'Some bots take the strongest cards. Others pick an archetype and build around it.', power: 'Every bot takes the strongest cards in its colors.', synergy: 'Every bot picks an archetype and builds around it.' }[opt.bots]}</p>
   <p class="${need > n ? 'err' : 'dim'}" id="d-need">${need > n ? `That needs ${need} cards and your mainboard has ${n}. ${fit >= 2 ? `${n} cards are enough for ${fit} players.` : 'Try fewer packs or smaller ones.'}${fit >= 2 && fit < opt.seats ? ` <button class="lk" id="d-fit">Use ${fit} players</button>` : ''}` : `Uses ${need} of your ${n} cards${need < n ? ', chosen at random' : ''}.`}</p>
   <button class="b pri big1" id="d-start" ${need > n ? 'disabled' : ''}>Start draft</button> <button class="b" id="r-open" style="height:40px" ${need > n ? 'disabled' : ''}>See what bots pick</button></section>
   <section class="dsam"><div class="ln2"><h3>A random pack</h3><span class="dim">${P(cr, 'creature')}, ${pk.filter(C().isLand).length === 1 ? '1 land' : pk.filter(C().isLand).length + ' lands'}, ${pk.length - cr - pk.filter(C().isLand).length} other</span><span class="sp"></span><button class="b" id="d-again">Open another pack</button></div><div class="dpack" style="--dw:${packW(pk.length, 0.9)}px">${pk.map((c, i) => el(c, i, { role: 'img', tab: -1, hi: true })).join('')}</div></section></div>`;
  shownCards = pk;
}
let shownCards = null;
function packW(n, share) { const W = page.clientWidth - 32, H = Math.max(300, page.clientHeight * share - 60), g = 8; if (W < 620) return Math.floor((W - 2 * g) / 3); let b = 0; for (let c = 3; c <= n; c++) { const w = Math.min((W - g * (c - 1)) / c, (H / Math.ceil(n / c) - g) / 1.3934); if (w > b) b = w; } return Math.floor(Math.max(118, Math.min(250, b))); }

function draw1() { // picking
  const h = D.hands[0], pool = D.pools[0], main = kept(D), aside = pool.filter(i => !main.includes(i)), r = read(D, main), g0 = gone(D), g = g0 && g0.filter(i => !pool.includes(i)), left = D.round % 2 === 0; if (sel != null && !h.includes(sel)) sel = null;
  page.innerHTML = `<div class="dpk"><div class="dbar"><h2>Pack ${D.round + 1}, pick ${D.turn + 1}</h2><span class="dim">${P(h.length)} left, passing ${left ? 'left' : 'right'}</span><span class="sp"></span>
   <label class="chkl"><input type="checkbox" id="d-quick" ${opt.quick ? 'checked' : ''}> Pick with one click</label><button class="b" id="d-back" ${past.length ? '' : 'disabled'}>Take back last pick</button><button class="b q" id="d-quit">End draft</button>
   <button class="b pri" id="d-take" ${opt.quick ? 'hidden' : ''} ${sel == null ? 'disabled' : ''}>${sel == null ? 'Pick a card' : 'Take ' + E(D.cards[sel].name)}</button></div>
   ${g ? `<p class="dgone"><b>This pack is back.</b> Others took: ${g.map(i => `<span class="hv" data-i="${i}">${E(D.cards[i].name)}</span>`).join(', ')}</p>` : ''}
   <div class="dpack" id="d-pack" role="listbox" aria-label="Cards in this pack" style="--dw:${packW(D.size, 0.62)}px">${h.map(i => el(D.cards[i], i, { on: i === sel, role: 'option', hi: true })).join('')}</div>
   <section class="dpool"><div class="ln2"><h3>Your picks</h3><span class="dim">${aside.length ? main.length + ' in the deck, ' + aside.length + ' aside' : pool.length}</span>${colorDots(r.colors)}${archLine(r)}<span class="sp"></span>${byCtl()}</div><div class="dsplit"><div class="dmain" data-zone="main">${main.length ? piles(main, opt.by, true, 'move to sideboard') : `<p class="dim">${pool.length ? 'Everything you took is in the sideboard.' : 'Cards you take show up here.'}</p>`}</div><section class="dside" data-zone="side" aria-label="Sideboard"><div class="dh">Sideboard <span class="dim">${aside.length}</span></div>${aside.length ? `<div class="stack">${aside.map(i => el(D.cards[i], i, { say: 'move back to your deck' })).join('')}</div>` : '<p class="hint">Click a pick, or drag it here, to leave it out of your deck</p>'}</section></div></section></div>`;
}
const byCtl = () => `<div class="seg-ctl" role="group" aria-label="Group picks by"><button data-by="cmc" aria-pressed="${opt.by === 'cmc'}">Mana value</button><button data-by="color" aria-pressed="${opt.by === 'color'}">Color</button></div>`;

function draw2() { // deck, test hand, table
  const side = D.pools[0].filter(i => !D.deck.includes(i)), r = read(D, D.deck), b = COLORS.reduce((a, k) => a + (D.basics[k] || 0), 0), nl = D.deck.filter(i => C().isLand(D.cards[i])).length, tot = D.deck.length + b;
  const T = { deck: () => `<div class="ln2"><span class="dnum"><b>${tot}</b> cards in the deck</span><span class="dim">${r.spells} spells (${P(r.creatures, 'creature')}, ${r.removal} removal), ${nl + b} lands, average mana value ${r.avg.toFixed(1)}</span>${archLine(r)}<span class="sp"></span>${byCtl()}</div>
    <div class="dbas"><span class="dim">Basic lands</span>${COLORS.map(k => `<span class="bas"><i class="sw" style="--k:var(--${k})"></i>${BASICS[k]}<button class="b sq" data-bas="${k}" data-by1="-1" aria-label="One less ${BASICS[k]}" ${D.basics[k] ? '' : 'disabled'}>−</button><b>${D.basics[k] || 0}</b><button class="b sq" data-bas="${k}" data-by1="1" aria-label="One more ${BASICS[k]}">+</button></span>`).join('')}<button class="b" id="d-sug">Suggest a deck</button></div>
    <h3 class="dhd">Deck <span class="dim">Click a card to take it out.</span></h3>${D.deck.length ? piles(D.deck, opt.by, true) : '<p class="dim">Your deck is empty. Click cards in the sideboard to add them.</p>'}<h3 class="dhd">Sideboard <span class="dim">Click a card to put it in the deck.</span></h3>${side.length ? piles(side, opt.by, true) : '<p class="dim">Every card you picked is in the deck.</p>'}`,
    hand: () => { if (!hand) deal(); const H = hand; if (!H) return '<p class="dim">Put at least 7 cards in your deck first.</p>'; const cs = i => typeof i === 'string' ? basicCard(i) : D.cards[i], bottom = H.owe > 0;
      return `<div class="ln2"><span class="dnum"><b>Turn ${H.turn}</b></span><span class="dim">${H.hand.length} in hand, ${H.lib.length} left in the deck</span><span class="sp"></span><button class="b" id="h-mull" ${H.turn > 1 || H.hand.length + H.play.length < 2 || H.mull > 5 ? 'disabled' : ''}>Mulligan</button><button class="b" id="h-new">New hand</button><button class="b pri" id="h-draw" ${H.lib.length && !bottom ? '' : 'disabled'}>Next turn, draw a card</button></div>
      ${bottom ? `<p class="dgone"><b>You took ${H.mull === 1 ? 'a mulligan' : H.mull + ' mulligans'}.</b> Click ${P(H.owe)} to put on the bottom of the deck.</p>` : ''}
      <h3 class="dhd">Hand <span class="dim">${bottom ? '' : 'Click a card to play it.'}</span></h3><div class="dpack hnd" data-z="hand">${H.hand.map((x, j) => el(cs(x), j, { hi: true })).join('') || '<p class="dim">Your hand is empty.</p>'}</div>
      <h3 class="dhd">Played <span class="dim">${H.play.length ? 'Click a card to take it back.' : ''}</span></h3><div class="dpack hnd ply" data-z="play">${H.play.map((x, j) => el(cs(x), j, { hi: true })).join('') || '<p class="dim">Nothing yet.</p>'}</div>`; },
    bots: botPicks,
    table: () => { const last = lateEarly(); return `<p class="dim" style="max-width:75ch;margin:0 0 14px">What each drafter ended up with, using the best two-color deck from their picks. Power bots take the highest-rated cards in their colors. Synergy bots start with an archetype in mind, but switch if another one comes together better. Treat this as a hint, not a verdict.</p>
      <div class="dtab">${D.pools.map((p, s) => { const bot = s && D.bots ? D.bots[s] : null, dk = s ? suggest(D, p, bot).deck : D.deck, x = read(D, dk), top = COLORS.filter(k => x.colors[k] > 2).sort((a, b) => x.colors[b] - x.colors[a]); return `<div class="drow"><div><b>${s ? 'Bot ' + s : 'You'}</b>${bot ? `<small>${bot.style === 'synergy' ? 'Synergy, wanted ' + E(archName(bot.fav)) : 'Power'}</small>` : ''}</div><span class="ln3">${pairSw(top.join('') || 'C')} ${top.map(k => NAMES[k]).join(', ') || 'Colorless'}</span><span>${x.arch.length ? x.arch.slice(0, 2).map(a => E(archName(a.id))).join(', ') : '<span class="dim">No clear archetype</span>'}</span><span class="dim">${P(x.creatures, 'creature')}, ${x.removal} removal, average ${x.avg.toFixed(1)}</span><button class="b" data-seat="${s}" aria-expanded="${open === s}">${open === s ? 'Hide picks' : 'Show picks'}</button></div>${open === s ? `<div class="dopen">${piles(p, opt.by, false)}</div>` : ''}`; }).join('')}</div>
      <div class="two" style="margin-top:28px"><div><h3>Taken first</h3><p class="dim sm" style="margin:-8px 0 10px">The first pick of every pack.</p>${last.first.map(nm).join(', ')}</div><div><h3>Taken last</h3><p class="dim sm" style="margin:-8px 0 10px">The final three cards of every pack. If a card you care about keeps landing here, its archetype may need help.</p>${last.last.map(nm).join(', ')}</div></div>`; } };
  page.innerHTML = `<div class="dpk"><div class="dbar"><h2>Your draft</h2><div class="seg-ctl" role="group" aria-label="Draft results">${[['deck', 'Deck'], ['hand', 'Test hands'], ['bots', 'Bot picks'], ['table', 'The table']].map(([k, l]) => `<button data-dt="${k}" aria-pressed="${tab === k}">${l}</button>`).join('')}</div><span class="sp"></span><button class="b" id="d-back" ${past.length ? '' : 'disabled'}>Take back last pick</button><button class="b" id="d-copy">Copy deck list</button><button class="b" id="d-same">Draft again</button><button class="b q" id="d-quit">Close draft</button></div><div class="dbody">${T[tab]()}</div></div>`;
}
/* what the bots took in this draft: first three picks of each pack, power bots beside synergy bots */
function botPicks() {
  const side = (style, title, about) => { const ss = D.pools.map((p, s) => s).filter(s => s && D.bots && D.bots[s].style === style); return `<section><h3>${title}</h3><p class="dim sm">${about}</p>${ss.length ? ss.map(s => { const x = read(D, suggest(D, D.pools[s], D.bots[s]).deck), b = D.bots[s]; return `<div class="bp"><div class="ln3"><b>Bot ${s}</b><span class="dim">${b.fav ? 'Wanted ' + E(archName(b.fav)) + (x.arch[0] ? ', ended up ' + (x.arch[0].id === b.fav ? 'there' : E(archName(x.arch[0].id))) : '') : x.arch[0] ? 'Ended up ' + E(archName(x.arch[0].id)) : ''}</span></div><div class="bpk">${Array.from({ length: D.rounds }, (_, r) => `<div><small>Pack ${r + 1}</small><div>${D.pools[s].slice(r * D.size, r * D.size + 3).map(i => el(D.cards[i], i, { role: 'img', tab: -1 })).join('')}</div></div>`).join('')}</div></div>`; }).join('') : '<p class="dim">None at this table.</p>'}</section>`; };
  if (!D.bots) return '<p class="dim">This draft started before bots had styles. Start a new one to compare them.</p>';
  return `<div class="ln2"><span class="dim" style="max-width:75ch">The first three cards each bot took from every pack in this draft. One draft is a small sample, so compare it with the report on ${RUNS} drafts.</span><span class="sp"></span><button class="b pri" id="r-open">See ${RUNS} drafts</button></div><div class="two rtwo">${side('power', 'Power bots', 'Strongest cards in their colors.')}${side('synergy', 'Synergy bots', 'Cards for the archetype they are building.')}</div>`;
}
const repKey = () => st.cards().map(c => c.oid).join() + opt.rounds + opt.size + st.cards().filter(c => c.tags.length).map(c => c.tags.join()).join();
function openReport() { repOn = true; page.scrollTop = 0; const seats = 8, n = st.cards().length, k = repKey(); if (!rep || rep.key !== k) { const s = Math.min(seats, Math.floor(n / (opt.rounds * opt.size))); if (s < 2) { repOn = false; return toast('The mainboard is too small for bots to draft. Try smaller packs.', { err: 1 }); } rep = simulator(st.cards(), { seats: s, rounds: opt.rounds, size: opt.size }); rep.key = k; rep.seats = s; rep.from = st.live ? 'as it is on Cube Cobra now' : st.diff().total ? 'with your edits' : ''; } show(); runReport(); }
function runReport() { const id = ++repRun, R = rep; const go = () => { if (id !== repRun || !repOn || V() !== 'draft' || R !== rep) return; const t = performance.now(); while (R.drafts < RUNS && performance.now() - t < 40) R.step(); const b = page.querySelector('#r-bar'); if (R.drafts >= RUNS) return show(); if (b) { b.style.width = R.drafts / RUNS * 100 + '%'; page.querySelector('#r-n').textContent = `Bots are drafting your cube: ${R.drafts} of ${RUNS} drafts`; } setTimeout(go, 0); }; if (R.drafts < RUNS) setTimeout(go, 30); }
function drawReport() {
  const R = rep, head = `<div class="dbar"><h2>What bots pick</h2><span class="sp"></span>${R.drafts >= RUNS ? '<button class="b" id="r-again">Run again</button>' : ''}<button class="b" id="r-close">${D ? 'Back to your draft' : 'Back'}</button></div>`;
  if (R.drafts < RUNS) { page.innerHTML = `<div class="dpk">${head}<p id="r-n" role="status">Bots are drafting your cube: ${R.drafts} of ${RUNS} drafts</p><div class="rbar"><i id="r-bar" style="width:${R.drafts / RUNS * 100}%"></i></div></div>`; return; }
  const all = R.cards.map((c, i) => i).filter(i => (!repCat || R.cards[i].cat === repCat) && R.power.seen[i] >= 20 && R.synergy.seen[i] >= 20), P1 = i => R.rate('power', i), S1 = i => R.rate('synergy', i), pc = x => x > 0 && x < .01 ? 'under 1%' : Math.round(x * 100) + '%';
  const tile = (i, f, sub) => `<div class="rt">${el(R.cards[i], i, { role: 'img', tab: -1 })}<b>${f}</b>${sub ? `<small>${sub}</small>` : ''}</div>`, by = f => all.slice().sort((a, b) => f(b) - f(a));
  const col = (title, about, f, g, other) => `<section><h3>${title}</h3><p class="dim sm">${about}</p><div class="rgrid">${by(f).slice(0, repMore).map(i => tile(i, pc(f(i)), other + ' ' + pc(g(i)))).join('')}</div></section>`;
  const diff = (a, b, la, lb) => all.filter(i => a(i) > b(i) * 1.25 && a(i) - b(i) > .04).sort((x, y) => (a(y) - b(y)) - (a(x) - b(x))).slice(0, 16).map(i => tile(i, pc(a(i)), lb + ' ' + pc(b(i)))).join('') || '<p class="dim">Nothing stands out here.</p>', low = by(i => R.pos(i)).slice(0, 24);
  const ar = Object.entries(R.arch).map(([id, x]) => ({ id, ...x })).sort((a, b) => (b.want ? b.kept / b.want : -1) - (a.want ? a.kept / a.want : -1));
  page.innerHTML = `<div class="dpk">${head}<p class="dim" style="max-width:80ch;margin:0 0 12px">From ${R.drafts} drafts of your cube${R.from ? ' ' + R.from : ''}, each with ${R.seats} bots: half power, half synergy. The number under a card is how often a bot takes it when it sees it.${R.noElo ? ` ${R.noElo === 1 ? '1 card has' : R.noElo + ' cards have'} no Cube Cobra rating yet, so bots treat ${R.noElo === 1 ? 'it' : 'them'} as average strength.` : ''}</p>
   <div class="rcat" role="group" aria-label="Show cards from">${['', ...C().CATS].map(k => `<button class="tagb" data-cat="${k}" aria-pressed="${repCat === k}" style="--k:${k ? `var(--${{ White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G', Multicolored: 'M', Colorless: 'C', Lands: 'L' }[k]})` : 'var(--ac)'}">${k ? '<i class="sw"></i>' : ''}${k || 'All cards'}</button>`).join('')}</div>
   <h2 class="rh">Top choices</h2><div class="two rtwo">${col('Power bots', 'They want the strongest cards in their colors.', P1, S1, 'Synergy')}${col('Synergy bots', 'They want cards for the archetype they are building.', S1, P1, 'Power')}</div>${all.length > repMore ? '<button class="b" id="r-more">Show more cards</button>' : ''}
   <h2 class="rh">Where they disagree</h2><div class="two rtwo"><section><h3>Power bots want these more</h3><p class="dim sm">Strong anywhere. If you are lowering the power level, start here.</p><div class="rgrid">${diff(P1, S1, 'Power', 'Synergy')}</div></section><section><h3>Synergy bots want these more</h3><p class="dim sm">Better in the right deck than on their own.</p><div class="rgrid">${diff(S1, P1, 'Synergy', 'Power')}</div></section></div>
   <h2 class="rh">Left until last</h2><p class="dim sm" style="margin:0 0 10px">On average, these are taken latest by both kinds of bot. The number is the average pick in a pack of ${opt.size}.</p><div class="rgrid">${low.map(i => tile(i, R.pos(i).toFixed(1))).join('')}</div>
   <h2 class="rh">Do the archetypes come together?</h2><p class="dim sm" style="margin:0 0 10px;max-width:80ch">Each synergy bot starts out wanting one archetype. This is how often it still was the bot’s main archetype at the end. A low number means the pieces are too few, too spread out or taken by others.</p>
   <div class="rows rarch">${ar.filter(x => x.want).map(x => `<span class="nm">${E(archName(x.id))}</span><div class="trk"><i class="s" style="--k:var(--ac);width:${x.kept / x.want * 100}%"></i></div><span class="v"><b>${pc(x.kept / x.want)}</b> <span class="dim">of ${x.want}. Also ${pc(x.power / R.bots.power)} of power bots</span></span>`).join('')}</div></div>`;
}
const nm = i => `<span class="hv" data-i="${i}">${E(D.cards[i].name)}</span>`;
function lateEarly() { const first = [], last = []; for (let r = 0; r < D.rounds; r++) for (let t = 0; t < D.size; t++) for (const p of D.pools) { const i = p[r * D.size + t]; if (t === 0) first.push(i); if (t >= D.size - 3) last.push(i); } return { first, last }; }
const basicCard = k => ({ name: BASICS[k], type: 'Basic Land — ' + BASICS[k], cat: 'Lands', colors: [], cost: [], cmc: 0, id: '', text: '', img: basicArt[k], imgS: basicArt[k] });
const basicArt = {}; const loadBasics = () => { (st.state.boards.basics || []).forEach(c => { const k = COLORS.find(k => BASICS[k] === c.name); if (k) basicArt[k] = c.img; }); };
function deal(mull) { loadBasics(); const lib = shuffle([...D.deck, ...COLORS.flatMap(k => Array(D.basics[k] || 0).fill(k))]); if (lib.length < 7) { hand = null; return; } mull = mull || 0; hand = { hand: lib.slice(0, 7), lib: lib.slice(7), play: [], turn: 1, mull, owe: mull }; }

const now = () => repOn && rep ? drawReport() : D ? D.phase === 'pick' ? draw1() : draw2() : setup();
function show() { if (repOn && rep && rep.drafts < RUNS) runReport(); hover(null); const y = page.scrollTop, x = page.querySelector('.dpiles'), sx = x ? x.scrollLeft : 0, f = document.activeElement && page.contains(document.activeElement) ? document.activeElement.id : ''; now(); page.scrollTop = y; const z = page.querySelector('.dpiles'); if (z) z.scrollLeft = sx; if (f && document.getElementById(f)) document.getElementById(f).focus({ preventScroll: true }); }
function start(from) { const cube = st.cards(); try { D = create(cube, { ...opt, from }); } catch (e) { return toast(e.message, { err: 1 }); } D.id = Date.now().toString(36); past = []; sel = null; hand = null; tab = 'deck'; open = null; save(true); page.scrollTop = 0; root.refreshTop(); show(); focusPack(); preload(); }
const preload = () => { if (!D || D.phase !== 'pick') return; D.hands.slice(1).concat([D.packs[D.round + 1] ? D.packs[D.round + 1][0] : []]).forEach((h, k) => { if (k === 0 || k === D.seats - 2 || k === D.seats - 1) h.forEach(i => { const im = new Image(); im.src = D.cards[i].img; }); }); };
const focusPack = () => { const f = page.querySelector('#d-pack .card'); if (f) f.focus({ preventScroll: true }); };
function take(i) { past.push(D); D = pick(D, i); sel = null; hand = null; save(); if (D.phase === 'build') { tab = 'deck'; page.scrollTop = 0; root.refreshTop(); toast('Draft done. Here is a suggested deck.'); } show(); if (D.phase === 'pick') { page.scrollTop = 0; focusPack(); } preload(); }
function back() { if (!past.length) return; const was = D.phase, side = D.side || []; D = past.pop(); D = { ...D, side: side.filter(i => D.pools[0].includes(i)) }; sel = null; hand = null; save(); if (was !== D.phase) root.refreshTop(); show(); }
function quit() { const end = () => { D = null; past = []; sel = null; hand = null; save(); root.refreshTop(); show(); }; D.pools[0].length ? confirmDlg(D.phase === 'pick' ? 'End this draft?' : 'Close this draft?', 'Your picks and deck are not kept. Your cube is not affected.', D.phase === 'pick' ? 'End draft' : 'Close draft', end) : end(); }
function setDeck(deck, basics) { D = { ...D, deck, basics: basics || D.basics }; hand = null; save(); show(); }

/* large preview beside whatever is pointed at */
let hv = null, ht = 0; function hover(c, r) { clearTimeout(ht); if (!c) { if (hv) hv.hidden = true; return; } if (!hv) { hv = document.createElement('div'); hv.id = 'dhover'; document.body.append(hv); } hv.innerHTML = `<div class="card big">${big(c)}<img src="${E(c.img)}" data-id="${E(c.id)}" alt="" draggable="false"></div>` + (c.back ? `<div class="card big"><img src="${E(c.back)}" alt="" draggable="false"></div>` : ''); hv.hidden = false; const w = hv.offsetWidth, h = hv.offsetHeight; hv.style.left = (r.right + 10 + w < innerWidth ? r.right + 10 : Math.max(6, r.left - w - 10)) + 'px'; hv.style.top = Math.max(6, Math.min(r.top - 20, innerHeight - h - 6)) + 'px'; }
const cardAt = t => { const x = t.closest && t.closest('[data-i]'); if (!x || !page.contains(x) || V() !== 'draft') return null; const i = +x.dataset.i, z = x.closest('[data-z]'); if (z) { const v = hand[z.dataset.z][i]; return { x, i, z: z.dataset.z, c: typeof v === 'string' ? basicCard(v) : D.cards[v] }; } return { x, i, c: repOn && rep ? rep.cards[i] : D ? D.cards[i] : shownCards[i] }; };

function wire() {
  document.addEventListener('pointerover', e => { if (V() !== 'draft') return hover(null); if (e.pointerType === 'touch' || dg && dg.g) return; const k = cardAt(e.target); if (!k || !k.c) return hover(null); const r = k.x.getBoundingClientRect(); if (r.width > 235) return hover(null); hover(null); const slow = k.x.closest('.dpack'); if (slow) ht = setTimeout(() => k.x.isConnected && hover(k.c, k.x.getBoundingClientRect()), 550); else hover(k.c, r); });
  page.addEventListener('scroll', () => hover(null), { passive: true });
  page.addEventListener('change', e => { if (V() !== 'draft') return; const m = { 'd-seats': 'seats', 'd-rounds': 'rounds', 'd-size': 'size', 'd-bots': 'bots' }[e.target.id]; if (m) { opt[m] = m === 'bots' ? e.target.value : +e.target.value; saveOpt(); show(); } if (e.target.id === 'd-quick') { opt.quick = e.target.checked; sel = null; saveOpt(); show(); } });
  dragWire();
  page.addEventListener('click', e => { if (V() !== 'draft' || swallow) return; const b = e.target.closest('button');
    if (b) { const id = b.id;
      if (id === 'r-open') return openReport(); if (id === 'r-close') { repOn = false; page.scrollTop = 0; return show(); } if (id === 'r-again') { rep = null; return openReport(); } if (id === 'r-more') { repMore += 36; return show(); } if (b.dataset.cat != null) { repCat = b.dataset.cat; repMore = 24; return show(); }
      if (id === 'd-start') return start(st.live ? 'current' : 'edits'); if (id === 'd-again') { sample = []; return show(); } if (id === 'd-fit') { opt.seats = Math.floor(st.cards().length / (opt.rounds * opt.size)); saveOpt(); return show(); }
      if (id === 'd-take') return sel != null && take(sel); if (id === 'd-back') return back(); if (id === 'd-quit') return quit();
      if (id === 'd-same') return confirmDlg('Start a new draft?', 'This one is not kept. The new draft uses your cube as it is right now.', 'Start new draft', () => { D = null; const need = opt.seats * opt.rounds * opt.size; if (need > st.cards().length) { save(); root.refreshTop(); return show(); } start('edits'); });
      if (id === 'd-copy') { const t = deckText(D); return navigator.clipboard ? navigator.clipboard.writeText(t).then(() => toast('Deck list copied.'), () => C().download('draft_deck.txt', t, 'text/plain')) : C().download('draft_deck.txt', t, 'text/plain'); }
      if (id === 'd-sug') { const s = mine(D); return setDeck(s.deck, s.basics); }
      if (b.dataset.by) { opt.by = b.dataset.by; saveOpt(); return show(); } if (b.dataset.dt) { tab = b.dataset.dt; page.scrollTop = 0; return show(); }
      if (b.dataset.bas) { const k = b.dataset.bas, n = Math.max(0, (D.basics[k] || 0) + +b.dataset.by1); return setDeck(D.deck, { ...D.basics, [k]: n }); }
      if (b.dataset.seat) { const s = +b.dataset.seat; open = open === s ? null : s; return show(); }
      if (id === 'h-new') { deal(); return show(); } if (id === 'h-mull') { deal(hand.mull + 1); return show(); }
      if (id === 'h-draw') { hand.turn++; hand.hand.push(hand.lib.shift()); return show(); } return; }
    const k = cardAt(e.target); if (k) act(k, e); });
  page.addEventListener('dblclick', e => { if (V() !== 'draft' || !D || D.phase !== 'pick' || opt.quick) return; const k = cardAt(e.target); if (k && k.x.closest('#d-pack') && D.hands[0].includes(k.i) && k.i === lastClick) take(k.i); });
  let rz; addEventListener('resize', () => { if (V() !== 'draft') return; clearTimeout(rz); rz = setTimeout(show, 150); });
}
let lastClick = null;
function aside(i, to) { const s = D.side || [], on = to == null ? !s.includes(i) : to; if (on === s.includes(i)) return; D = { ...D, side: on ? [...s, i] : s.filter(x => x !== i) }; save(); const p = page.querySelector('.dpiles'), y = page.querySelector('.dside'), f = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.i : null; show(); if (f != null) { const c = page.querySelector(`.dsplit [data-i="${f}"]`); if (c) c.focus({ preventScroll: true }); } }
/* drag a pick between your deck and the sideboard (mouse and pen; on touch, tap) */
let dg = null;
function dragWire() {
  page.addEventListener('pointerdown', e => { if (V() !== 'draft' || e.button || e.pointerType === 'touch' || !D || D.phase !== 'pick') return; const c = e.target.closest('.dsplit .card'); if (c) dg = { c, i: +c.dataset.i, x: e.clientX, y: e.clientY, g: null, from: c.closest('[data-zone]').dataset.zone }; });
  addEventListener('pointermove', e => { if (!dg) return; if (!dg.g) { if (Math.hypot(e.clientX - dg.x, e.clientY - dg.y) < 6) return; hover(null); dg.g = document.createElement('div'); dg.g.className = 'dghost'; dg.g.innerHTML = el(D.cards[dg.i], dg.i, { tab: -1, role: 'img' }); document.body.append(dg.g); dg.c.style.opacity = .35; page.classList.add('dmoving'); }
    e.preventDefault(); dg.g.style.transform = `translate(${e.clientX - 59}px,${e.clientY - 30}px)`; const t = document.elementFromPoint(e.clientX, e.clientY), z = t && t.closest('[data-zone]'); page.querySelectorAll('[data-zone]').forEach(q => q.classList.toggle('over', q === z && q.dataset.zone !== dg.from)); dg.z = z && z.dataset.zone; });
  const end = drop => { if (!dg) return; const d = dg; dg = null; if (!d.g) return; d.g.remove(); d.c.style.opacity = ''; page.classList.remove('dmoving'); page.querySelectorAll('.over').forEach(q => q.classList.remove('over')); swallow = true; setTimeout(() => swallow = false, 0); if (drop && d.z && d.z !== d.from) aside(d.i, d.z === 'side'); };
  addEventListener('pointerup', () => end(true)); addEventListener('pointercancel', () => end(false)); addEventListener('blur', () => end(false));
}
let swallow = false;
function act(k) {
  if (!D || repOn) return;
  if (D.phase === 'pick') { if (k.x.closest('.dsplit')) return aside(k.i); if (!k.x.closest('#d-pack')) return; if (opt.quick) return take(k.i); lastClick = k.i; sel = k.i; page.querySelectorAll('#d-pack .card').forEach(x => x.setAttribute('aria-selected', +x.dataset.i === sel)); const t = page.querySelector('#d-take'); t.disabled = false; t.textContent = 'Take ' + D.cards[sel].name; return; }
  if (k.z) { const H = hand; if (k.z === 'hand') { const [x] = H.hand.splice(k.i, 1); if (H.owe) { H.lib.push(x); H.owe--; } else H.play.push(x); } else H.hand.push(H.play.splice(k.i, 1)[0]); return show(); }
  if (tab === 'deck' && k.x.getAttribute('role') === 'button') setDeck(D.deck.includes(k.i) ? D.deck.filter(i => i !== k.i) : [...D.deck, k.i]);
}
/* true when the key was used */
function key(e) {
  const k = e.key; if ((e.ctrlKey || e.metaKey) && ['z', 'y'].includes(k.toLowerCase())) { e.preventDefault(); if (D && !repOn && k.toLowerCase() === 'z' && !e.shiftKey) back(); return true; }
  const c = cardAt(document.activeElement || document.body); if (!c || c.x !== document.activeElement) return false;
  if (k === 'Enter' && D && D.phase === 'pick' && c.x.closest('#d-pack')) { e.preventDefault(); take(c.i); return true; }
  if (k === 'Enter' || k === ' ') { e.preventDefault(); act(c); return true; }
  if (/^Arrow/.test(k)) { const a = [...page.querySelectorAll('.card[tabindex="0"]')], i = a.indexOf(c.x), r = c.x.getBoundingClientRect(); let t = k === 'ArrowRight' ? a[i + 1] : k === 'ArrowLeft' ? a[i - 1] : null; if (!t && (k === 'ArrowDown' || k === 'ArrowUp')) { const d = k === 'ArrowDown' ? 1 : -1; t = a.filter(x => (x.getBoundingClientRect().top - r.top) * d > 8).sort((x, y) => { const f = z => { const q = z.getBoundingClientRect(); return Math.abs(q.left - r.left) + Math.abs(q.top - r.top); }; return f(x) - f(y); })[0]; } if (t) { e.preventDefault(); t.focus(); } return true; }
  return false;
}
root.Draft = { show, key, wire, hide: () => hover(null), active: () => !!D, engine: Engine, get state() { return D; } };
})(typeof window !== 'undefined' ? window : globalThis);
