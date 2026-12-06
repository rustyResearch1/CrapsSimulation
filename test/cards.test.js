import test from 'node:test';
import assert from 'node:assert/strict';
import { freshShoe, cardsFromBytes } from '../shared/cards.js';
import * as bj from '../shared/blackjack.js';
import * as bac from '../shared/baccarat.js';
import { verifyEpoch } from '../shared/fair.js';
import { WHEELS } from '../shared/roulette.js';
import { sha256hex, hmac } from '../src/fair.js';
import { BlackjackTable } from '../src/blackjack-table.js';
import { BaccaratTable } from '../src/baccarat-table.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: got ${a}, expected ${b}`);
function seeded(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
/** A draw() over freshly shuffled shoes, for simulations. */
function shuffler(decks, rng) {
  let shoe = [];
  return { fresh() { shoe = freshShoe(decks); }, draw() { return shoe.splice(Math.floor(rng() * shoe.length), 1)[0]; } };
}

test('shoe: right size, no card dealt twice, later bytes never change earlier cards', () => {
  assert.equal(freshShoe(6).length, 312);
  const bytes = Uint8Array.from({ length: 4 * 320 }, (_, i) => (i * 97 + 13) % 256);
  const all = cardsFromBytes(bytes, 6, 312);
  const count = {}; for (const c of all) count[c] = (count[c] || 0) + 1;
  assert.ok(Object.values(count).every((n) => n <= 6));
  assert.deepEqual(cardsFromBytes(bytes.slice(0, 40), 6, 5), all.slice(0, 5));
});

test('blackjack: hand values and settlement', () => {
  assert.deepEqual(bj.value(['AS', '6H']), { total: 17, soft: true });
  assert.deepEqual(bj.value(['AS', '6H', 'TD']), { total: 17, soft: false });
  assert.deepEqual(bj.value(['AS', 'AH', '9D']), { total: 21, soft: true });
  assert.equal(bj.dealerHits(['AS', '6H']), false);                                  // stands on soft 17
  assert.deepEqual(bj.settleHand({ cards: ['AS', 'KH'], bet: 10 }, ['TD', '9C']), { result: 'blackjack', profit: 15 });
  assert.deepEqual(bj.settleHand({ cards: ['AS', 'KH'], bet: 5 }, ['TD', '9C']), { result: 'blackjack', profit: 7 });
  assert.equal(bj.settleHand({ cards: ['AS', 'KH'], bet: 10 }, ['AD', 'QC']).result, 'push');
  assert.equal(bj.settleHand({ cards: ['AS', 'KH'], bet: 10, split: true }, ['TD', '9C']).profit, 10);   // 21 after a split is not a natural
  assert.equal(bj.settleHand({ cards: ['TS', '9H'], bet: 10 }, ['AD', 'QC']).profit, -10);
  assert.equal(bj.settleHand({ cards: ['TS', '6H', '8D'], bet: 10 }, ['TD', '6C', '9S']).result, 'bust');   // player busts first
  assert.equal(bj.settleHand({ cards: ['TS', '8H'], bet: 10 }, ['TD', '6C', '9S']).profit, 10);
  assert.equal(bj.settleHand({ cards: ['TS', '8H'], bet: 10 }, ['TD', '8C']).result, 'push');
  assert.equal(bj.basicStrategy({ cards: ['8S', '8H'] }, 'TD'), 'P');
  assert.equal(bj.basicStrategy({ cards: ['TS', '6H'] }, 'TD'), 'H');
  assert.equal(bj.basicStrategy({ cards: ['6S', '5H'] }, '6D'), 'D');
  assert.equal(bj.basicStrategy({ cards: ['TS', '2H'] }, '5D'), 'S');
});

test('blackjack: basic strategy costs about half a percent', () => {
  const rng = seeded(7), sh = shuffler(6, rng), N = 250000;
  let wagered = 0, net = 0;
  for (let i = 0; i < N; i++) {
    sh.fresh();
    const hands = [{ cards: [sh.draw(), sh.draw()], bet: 10 }], dealer = [sh.draw(), sh.draw()];
    if (bj.value(dealer).total === 21) { const r = bj.settleHand(hands[0], dealer); wagered += 10; net += r.profit; continue; }
    for (let k = 0; k < hands.length; k++) {
      const h = hands[k];
      while (!h.done) {
        if (bj.value(h.cards).total >= 21 || h.splitAces) break;
        const m = bj.basicStrategy(h, dealer[0], hands.length);
        if (m === 'P') {
          const aces = h.cards[0][0] === 'A', other = { cards: [h.cards.pop(), sh.draw()], bet: h.bet, split: true, splitAces: aces };
          h.split = true; h.splitAces = aces; h.cards.push(sh.draw()); hands.splice(k + 1, 0, other);
        } else if (m === 'D') { h.bet *= 2; h.cards.push(sh.draw()); h.done = true; }
        else if (m === 'H') h.cards.push(sh.draw());
        else h.done = true;
      }
    }
    if (hands.some((h) => !bj.isBust(h.cards) && !bj.isBlackjack(h))) while (bj.dealerHits(dealer)) dealer.push(sh.draw());
    wagered += 10;
    for (const h of hands) net += bj.settleHand(h, dealer).profit;
  }
  near((-net / wagered) * 100, 0.5, 0.75, 'house edge per initial bet, %');
});

test('baccarat: third-card rules', () => {
  const deal = (list) => { const q = [...list]; return bac.playOut(() => q.shift()); };
  assert.equal(deal(['4S', '5H', '4D', '2C', 'KS']).player.length, 2);                   // natural 8 stops everything
  let r = deal(['2S', '3H', '3D', 'KC', '8S', '9H']);                                    // player 5 draws an 8; banker 3 stands against an 8
  assert.equal(r.player.length, 3); assert.equal(r.banker.length, 2);
  r = deal(['2S', '3H', '3D', 'KC', '7S', '9H']);                                        // banker 3 draws against a 7
  assert.equal(r.banker.length, 3);
  r = deal(['3S', '2H', '4D', '3C', '9H']);                                              // player 7 stands; banker 5 draws
  assert.equal(r.player.length, 2); assert.equal(r.banker.length, 3);
  r = deal(['2S', '6H', '2D', 'KC', '5S', '9H']);                                        // banker 6 stands against a 5
  assert.equal(r.banker.length, 2);
  assert.deepEqual(bac.outcome(['9S', '9H'], ['KD', '7C']), { winner: 'player', pTotal: 8, bTotal: 7, pPair: true, bPair: false, dragon: false, panda: false });
  const res = bac.resolve({ banker: 100, tie: 10, ppair: 5 }, { winner: 'banker', pPair: true, bPair: false });
  assert.equal(res.net, 95 - 10 + 55);
  assert.equal(bac.resolve({ player: 50, banker: 20 }, { winner: 'tie' }).net, 0);
  assert.equal(bac.resolve({ banker: 5 }, { winner: 'banker' }).net, 4);                 // 4.75 rounds down
});

test('baccarat: outcome frequencies and edges match the published 8-deck figures', () => {
  const rng = seeded(11), sh = shuffler(8, rng), N = 400000, n = { player: 0, banker: 0, tie: 0, pair: 0 };
  for (let i = 0; i < N; i++) { sh.fresh(); const d = bac.playOut(() => sh.draw()), o = bac.outcome(d.player, d.banker); n[o.winner]++; if (o.pPair) n.pair++; }
  near(n.banker / N, bac.PROB.banker, 0.004, 'banker'); near(n.player / N, bac.PROB.player, 0.004, 'player');
  near(n.tie / N, bac.PROB.tie, 0.003, 'tie'); near(n.pair / N, bac.PROB.pair, 0.003, 'pair');
  near(bac.PROB.player - bac.PROB.banker * 0.95, bac.EDGE.banker, 1e-4, 'banker edge');
  near(bac.PROB.banker - bac.PROB.player, bac.EDGE.player, 1e-4, 'player edge');
  near(1 - 9 * bac.PROB.tie, bac.EDGE.tie, 1e-4, 'tie edge');
});

test('blackjack table: full hand with split, double, insurance and turn order', () => {
  // deal order: Ann, Bob, dealer up, Ann, Bob, dealer hole, then draws
  const t = new BlackjackTable('BJ', { cards: ['8S', 'TH', '6D', '8H', '9C', 'TD', '3S', 'TC', 'KS', '5H'] });
  const a = t.addPlayer('Ann').player, b = t.addPlayer('Bob').player;
  assert.match(t.act(a, { t: 'deal' }), /Place a bet/);
  t.act(a, { t: 'bet', amt: 10 }); t.act(b, { t: 'bet', amt: 20 });
  assert.equal(t.act(b, { t: 'deal' }), null);
  assert.equal(t.phase, 'play');
  assert.equal(t.snapshot().dealer[1].c, null);                         // hole card hidden
  assert.match(t.act(b, { t: 'hit' }), /Ann's turn/);
  assert.equal(t.act(a, { t: 'split' }), null);                         // 8,8 -> [8,3] and [8,T]
  assert.equal(t.handsOf(a).length, 2); assert.equal(a.bank, 980);
  assert.equal(t.act(a, { t: 'double' }), null);                        // 11 doubles, draws K -> 21
  assert.equal(t.handsOf(a)[0].bet, 20); assert.equal(a.bank, 970);
  assert.deepEqual(t.turn, { id: a.id, seat: 0, hand: 1 });
  assert.equal(t.act(a, { t: 'stand' }), null);                         // 18
  assert.equal(t.turn.id, b.id);
  assert.equal(t.act(b, { t: 'stand' }), null);                         // 19; dealer 16 draws 5 -> 21
  assert.equal(t.phase, 'bet');
  assert.equal(t.last.dealerTotal, 21);
  assert.equal(a.bank, 970 + 20);                                       // doubled 21 pushes, 18 loses
  assert.equal(b.bank, 980);
  assert.equal(t.snapshot().dealer[1].c, 'TD');
  assert.equal(t.act(b, { t: 'repeat' }), null); assert.equal(t.pending(b), 20); assert.equal(t.seats[1].owner, b.id);

  const u = new BlackjackTable('BJ', { cards: ['TS', 'AD', '9H', 'KC'] });  // dealer shows an ace and has blackjack
  const c = u.addPlayer('Cy').player;
  u.act(c, { t: 'bet', amt: 20 }); u.act(c, { t: 'deal' });
  assert.equal(u.phase, 'insurance');
  assert.match(u.act(c, { t: 'hit' }), /not time/);
  assert.equal(u.act(c, { t: 'insure', on: true }), null);
  assert.equal(u.phase, 'bet');
  assert.equal(c.bank, 1000);                                            // lost 20, insurance of 10 paid 20
  assert.equal(u.last.results[c.id].net, 0);
});

test('card tables: fair shoes verify, the hole card never leaks, chips are conserved', async () => {
  const t = new BlackjackTable('BJ');
  const a = t.addPlayer('Ann').player, b = t.addPlayer('Bob').player;
  for (let i = 0; i < 40; i++) {
    for (const p of [a, b]) { if (p.bank < 100) p.bank += 1000; t.act(p, { t: 'bet', amt: 10 }); }
    assert.equal(t.act(a, { t: 'deal' }), null);
    let guard = 0;
    while (t.phase !== 'bet' && guard++ < 60) {
      if (t.phase === 'insurance') { t.act(a, { t: 'insure', on: false }); t.act(b, { t: 'insure', on: i % 2 === 0 }); continue; }
      const owner = t.player(t.turn.id), hand = t.seats[t.turn.seat].hands[t.turn.hand];
      assert.equal(t.snapshot().dealer[1].c, null, 'hole card is off the wire');
      assert.equal(t.fair.epochData(t.fair.id).rolls.length, t.fair.rolls.length - 1, 'the live round is not in the public roll log');
      const m = { H: 'hit', S: 'stand', D: 'double', P: 'split' }[require_move(hand, t)];
      if (t.act(owner, { t: m })) t.act(owner, { t: 'stand' });
    }
    assert.equal(t.phase, 'bet');
  }
  assert.ok(t.fair.past.length >= 4);
  for (const e of t.fair.past) { const v = await verifyEpoch(e, { sha256hex, hmac }, WHEELS); assert.ok(v.hashOk && v.seedsOk && v.bad.length === 0, 'blackjack shoe verifies'); }

  const c = new BaccaratTable('BA');
  const p = c.addPlayer('Pat').player;
  let net = 0;
  for (let i = 0; i < 25; i++) { c.dealAt = 0; c.act(p, { t: 'bet', key: 'banker', amt: 20 }); c.act(p, { t: 'bet', key: 'tie', amt: 2 }); assert.equal(c.act(p, { t: 'deal' }), null); net += p.lastNet; }
  assert.equal(p.bank, 1000 + net);
  assert.equal(c.history.length, 25);
  const v = await verifyEpoch(c.fair.past[0], { sha256hex, hmac }, WHEELS);
  assert.ok(v.hashOk && v.bad.length === 0 && v.checked === 10, 'baccarat shoe verifies');
  assert.match(c.act(p, { t: 'bet', key: 'dragon', amt: 5 }), /Unknown/);
});
function require_move(hand, t) { return bj.basicStrategy({ cards: hand.cards.map((x) => x.c), split: hand.split, splitAces: hand.splitAces }, t.dealer[0].c, t.seats[t.turn.seat].hands.length); }

test('shoe mode: one shuffle is dealt down to the cut card, then revealed and verified', async () => {
  const { BlackjackTable } = await import('../src/blackjack-table.js');
  const { verifyEpoch } = await import('../shared/fair.js');
  const { sha256hex, hmac } = await import('../src/fair.js');
  const t = new BlackjackTable('SHOE', { shoe: 'shoe' });
  const a = t.addPlayer('A').player, b = t.addPlayer('B').player;
  t.act(a, { t: 'seed', seed: 'alpha' });
  const seen = [];
  let hands = 0, shuffles = 0, lastLeft = 312;
  for (let guard = 0; guard < 400 && shuffles < 2; guard++) {
    for (const p of [a, b]) { if (p.bank < 100) p.bank = 1000; t.act(p, { t: 'bet', amt: 10 }); }
    const no = t.shoeNo;
    assert.equal(t.act(a, { t: 'deal' }), null);
    if (t.shoeNo !== no) shuffles++;
    if (shuffles === 2) break;
    assert.equal(t.act(a, { t: 'reveal' }), t.phase === 'bet' && !t.live ? null : 'This seed is revealed when the shoe is shuffled');
    for (let i = 0; i < 40 && t.phase !== 'bet'; i++) {
      if (t.phase === 'insurance') { t.act(a, { t: 'insure', on: false }); t.act(b, { t: 'insure', on: false }); } else t.act(t.player(t.turn.id), { t: 'stand' });
    }
    assert.equal(t.phase, 'bet');
    const s = t.snapshot();
    if (t.live) { assert.ok(s.shoe.left < lastLeft, 'the shoe runs down'); lastLeft = s.shoe.left; assert.equal(typeof s.count, 'number'); }
    hands++;
    seen.push(...t.dealer.map((x) => x.c), ...t.seats.flatMap((p) => p.hands.flatMap((h) => h.cards.map((x) => x.c))));
  }
  assert.ok(hands > 20, `a shoe lasts many hands (${hands})`);
  const epoch = t.fair.epochData(1);
  assert.ok(epoch.serverSeed, 'the finished shoe is revealed');
  assert.equal(epoch.rolls.length, 1);
  assert.ok(epoch.rolls[0].out.length / 2 >= 234 && epoch.rolls[0].out.length / 2 < 312);
  const counts = {}; for (let i = 0; i < epoch.rolls[0].out.length; i += 2) { const c = epoch.rolls[0].out.slice(i, i + 2); counts[c] = (counts[c] || 0) + 1; }
  assert.ok(Math.max(...Object.values(counts)) <= 6, 'no card appears more than six times in a six-deck shoe');
  const v = await verifyEpoch(epoch, { sha256hex, hmac }, {});
  assert.deepEqual([v.hashOk, v.seedsOk, v.bad.length], [true, true, 0]);
});

test('blackjack seats: one player on several seats, open seats, top-ups', async () => {
  const { BlackjackTable } = await import('../src/blackjack-table.js');
  // deal order: seat 1 (Ann), seat 3 (Ann), seat 5 (Bob), dealer; then again
  const t = new BlackjackTable('BJ', { cards: ['TS', '9H', '5D', '6C', 'KS', '8D', 'TC', 'TH', 'QS', '5S'] });
  const a = t.addPlayer('Ann').player, b = t.addPlayer('Bob').player;
  assert.equal(t.act(a, { t: 'bet', seat: 0, amt: 10 }), null);
  assert.equal(t.act(a, { t: 'bet', seat: 2, amt: 20 }), null);
  assert.match(t.act(b, { t: 'bet', seat: 2, amt: 5 }), /Ann has that seat/);
  assert.equal(t.act(b, { t: 'bet', seat: 4, amt: 30 }), null);
  assert.equal(t.act(b, { t: 'bet', seat: 7, amt: 30 }), 'No such seat');
  assert.equal(a.bank, 970); assert.equal(t.snapshot().players[0].on, 30);
  assert.equal(t.act(a, { t: 'deal' }), null);
  assert.deepEqual(t.turn, { id: a.id, seat: 0, hand: 0 });          // T,K = 20
  t.act(a, { t: 'stand' });
  assert.deepEqual(t.turn, { id: a.id, seat: 2, hand: 0 });          // 9,8 = 17
  t.act(a, { t: 'stand' });
  assert.deepEqual(t.turn, { id: b.id, seat: 4, hand: 0 });          // 5,T = 15
  t.act(b, { t: 'hit' });                                            // draws Q: bust
  assert.equal(t.phase, 'bet');                                      // dealer 6,T = 16 draws... nothing left to beat? Ann is live, so dealer draws
  assert.equal(t.last.results[a.id].events.length, 2);
  assert.match(t.last.results[a.id].events[0].label, /Seat 1/);
  assert.equal(t.last.results[b.id].net, -30);
  // Ann leaves seat 3 empty next hand: it opens up for Bob
  assert.equal(t.act(a, { t: 'bet', seat: 0, amt: 10 }), null);
  assert.equal(t.act(b, { t: 'bet', seat: 2, amt: 10 }), null);
  assert.equal(t.seats[2].owner, b.id);
  assert.equal(t.act(b, { t: 'remove', seat: 2 }), null); assert.equal(t.seats[2].owner, null);
  // top-ups: any amount up to 5,000, any time
  const before = a.bank;
  assert.equal(t.act(a, { t: 'rebuy', amt: 2500 }), null); assert.equal(a.bank, before + 2500); assert.equal(a.bought, 3500);
  assert.match(t.act(a, { t: 'rebuy', amt: 5001 }), /between/); assert.match(t.act(a, { t: 'rebuy', amt: 0 }), /between/); assert.match(t.act(a, { t: 'rebuy', amt: 1.5 }), /between/);
  t.removePlayer(a.id);
  assert.ok(t.seats.every((s) => s.owner !== a.id));
});

test('counting: Hi-Lo, the bet ramp, index plays, 8-deck tables and the simulator', async () => {
  const { hiLo, trueCount, betUnits, deviation, takeInsurance } = await import('../shared/counting.js');
  const { simulateCounting, mulberry } = await import('../shared/bjsim.js');
  const { BlackjackTable } = await import('../src/blackjack-table.js');
  assert.deepEqual(['2S', '6H', '7D', '9C', 'TS', 'KH', 'AD'].map(hiLo), [1, 1, 0, 0, -1, -1, -1]);
  assert.equal(trueCount(8, 208), 2); assert.equal(trueCount(3, 10), 6);
  assert.deepEqual([-2, 0, 1.9, 2, 3.5, 5, 9].map((t) => betUnits(t, 8)), [1, 1, 1, 2, 4, 8, 8]);
  assert.equal(betUnits(9, 12), 12); assert.equal(betUnits(3, 4), 4);
  assert.equal(deviation({ cards: ['TS', '6H'] }, 'KD', 0.2), 'S'); assert.equal(deviation({ cards: ['TS', '6H'] }, 'KD', -0.5), null);
  assert.equal(deviation({ cards: ['TS', '2H'] }, '3D', 2), 'S'); assert.equal(deviation({ cards: ['TS', '2H'] }, '4D', -1), 'H');
  assert.equal(deviation({ cards: ['8S', '8H'] }, 'KD', 3), null, 'pairs keep the split chart');
  assert.equal(deviation({ cards: ['6S', '5H'] }, 'AD', 1), 'D'); assert.equal(deviation({ cards: ['AS', '5H'] }, 'TD', 5), null);
  assert.equal(takeInsurance(3), true); assert.equal(takeInsurance(2.9), false);

  const t8 = new BlackjackTable('B8', { shoe: 'shoe', decks: 8 }), t6 = new BlackjackTable('B6', { decks: 7 });
  assert.equal(t8.snapshot().shoe.total, 416); assert.equal(t8.fair.kind, 'cards8'); assert.equal(t6.snapshot().shoe.total, 312);
  const p = t8.addPlayer('A').player; t8.act(p, { t: 'bet', amt: 10 }); t8.act(p, { t: 'deal' });
  const snap = t8.snapshot(), seen = [snap.dealer[0].c, ...snap.seats[0].hands[0].cards.map((x) => x.c)];
  if (t8.phase !== 'bet') assert.equal(snap.count, seen.reduce((s, c) => s + hiLo(c), 0), 'the hole card is not in the public count');

  const flat = simulateCounting({ hands: 400000, spread: 1, indexPlays: false, rng: mulberry(11) });
  const cnt = simulateCounting({ hands: 400000, spread: 8, rng: mulberry(11) });
  assert.ok(flat.flat.edge > -1.2 && flat.flat.edge < 0.3, `flat edge ${flat.flat.edge}`);
  assert.equal(flat.count.avgBet, 1);
  assert.ok(cnt.count.edge > cnt.flat.edge + 0.3, `counting ${cnt.count.edge} vs flat ${cnt.flat.edge}`);
  const hi = cnt.buckets.find((b) => b.tc === 3), lo = cnt.buckets.find((b) => b.tc === -2);
  assert.ok(hi.edge > lo.edge, 'a high count is better for the player than a low one');
});

test('baccarat side bets: Dragon 7 and Panda 8', async () => {
  const { outcome, resolve, checkPlace, EDGE, SIDE } = await import('../shared/baccarat.js');
  const dragon = outcome(['2S', '3H', 'KD'], ['3S', 'TH', '4D']);       // Player 5, Banker three-card 7
  assert.equal(dragon.dragon, true); assert.equal(dragon.panda, false);
  assert.deepEqual(resolve({ dragon7: 10, banker: 100, panda8: 5 }, dragon), { returned: 10 + 400 + 100 + 95, net: 400 + 95 - 5, events: [{ key: 'dragon7', result: 'win', amount: 400 }, { key: 'banker', result: 'win', amount: 95 }, { key: 'panda8', result: 'lose', amount: 5 }] });
  assert.equal(outcome(['2S', 'KH'], ['3S', '4H']).dragon, false, 'a two-card 7 is not a dragon');
  assert.equal(outcome(['2S', '3H', 'KD'], ['7S', 'TH', 'KC']).dragon, true);
  const panda = outcome(['2S', '3H', '3D'], ['3S', 'TH', '4D']);        // Player three-card 8 beats 7
  assert.equal(panda.panda, true); assert.equal(resolve({ panda8: 4 }, panda).net, 100);
  assert.equal(outcome(['4S', '4H'], ['3S', 'TH']).panda, false, 'a natural 8 is not a panda');
  assert.equal(checkPlace({ min: 5, max: 5000 }, {}, 'dragon7', 1), null);
  for (const k of ['dragon7', 'panda8']) { const [p, pays] = SIDE[k]; assert.ok(Math.abs(1 - p * (pays + 1) - EDGE[k]) < 0.002, k); }
});
