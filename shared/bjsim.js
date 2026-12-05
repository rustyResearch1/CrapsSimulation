// Blackjack counting simulator: one player heads-up against the dealer, same rules as the table.
// The player uses basic strategy (optionally with the index plays) and sizes bets from the Hi-Lo true count.
// Every hand is scored twice: as a flat 1-unit bet and with the bet ramp, so the two can be compared on the same cards.
import { value, isBlackjack, dealerHits, canSplit, canDouble, cardValue, settleHand, basicStrategy } from './blackjack.js';
import { freshShoe } from './cards.js';
import { hiLo, trueCount, betUnits, deviation, takeInsurance } from './counting.js';

export function mulberry(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export function simulateCounting({ decks = 6, penetration = 0.75, hands = 100000, spread = 8, indexPlays = true, rng = Math.random } = {}) {
  const total = decks * 52, cut = Math.floor(total * penetration);
  let shoe = [], pos = 0, running = 0, shoes = 0;
  const shuffle = () => { shoe = freshShoe(decks); for (let i = shoe.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [shoe[i], shoe[j]] = [shoe[j], shoe[i]]; } pos = 0; running = 0; shoes++; };
  const draw = (seen = true) => { const c = shoe[pos++]; if (seen) running += hiLo(c); return c; };
  const tcNow = () => trueCount(running, total - pos);
  const buckets = {};   // floor(true count) -> { n, net } in flat units
  let flat = 0, flatSq = 0, ramp = 0, rampSq = 0, wagered = 0, n = 0;

  shuffle();
  while (n < hands) {
    if (pos >= cut) shuffle();
    const tc = tcNow(), units = betUnits(tc, spread);
    const first = { cards: [draw()], bet: 1 }, dealer = [draw()];
    first.cards.push(draw()); const hole = draw(false); dealer.push(hole);
    let profit = 0;                                    // in flat units
    const dealerBj = value(dealer).total === 21;
    if (dealer[0][0] === 'A' && indexPlays && takeInsurance(tcNow())) profit += dealerBj ? 1 : -0.5;
    const list = [first];
    if (!dealerBj && !isBlackjack(first)) {
      for (let k = 0; k < list.length; k++) {
        const h = list[k];
        for (;;) {
          const v = value(h.cards).total;
          if (v >= 21 || h.splitAces) break;
          let m = basicStrategy(h, dealer[0], list.length);
          if (m !== 'P' && indexPlays) { const d = deviation(h, dealer[0], tcNow()); if (d && (d !== 'D' || canDouble(h))) m = d; }
          if (m === 'P' && canSplit(h, list.length)) {
            const aces = h.cards[0][0] === 'A', second = { cards: [h.cards.pop(), draw()], bet: 1, split: true, splitAces: aces };
            h.split = true; h.splitAces = aces; h.cards.push(draw());
            list.splice(k + 1, 0, second);
            continue;
          }
          if (m === 'D' || m === 'Ds') { if (canDouble(h)) { h.bet *= 2; h.cards.push(draw()); break; } m = m === 'Ds' ? 'S' : 'H'; }
          if (m === 'S') break;
          h.cards.push(draw());
        }
      }
    }
    running += hiLo(hole);
    const live = list.some((h) => value(h.cards).total <= 21 && !isBlackjack(h));
    if (live && !dealerBj) while (dealerHits(dealer)) dealer.push(draw());
    for (const h of list) { const r = settleHand(h, dealer); profit += r.result === 'blackjack' ? 1.5 : r.profit; }   // whole-chip rounding is a table matter, not a rules one
    n++;
    flat += profit; flatSq += profit * profit;
    ramp += profit * units; rampSq += (profit * units) ** 2; wagered += units;
    const b = Math.max(-3, Math.min(6, Math.floor(tc)));
    (buckets[b] ||= { n: 0, net: 0 }).n++; buckets[b].net += profit;
  }
  const sd = (sum, sq) => Math.sqrt(Math.max(0, sq / n - (sum / n) ** 2));
  return {
    hands: n, shoes, decks, penetration, spread, indexPlays,
    flat: { net: flat, edge: (flat / n) * 100, sd: sd(flat, flatSq) },
    count: { net: ramp, edge: (ramp / wagered) * 100, avgBet: wagered / n, per100: (ramp / n) * 100, sd: sd(ramp, rampSq) },
    buckets: Object.keys(buckets).map(Number).sort((a, b) => a - b).map((tc) => ({ tc, share: buckets[tc].n / n, edge: (buckets[tc].net / buckets[tc].n) * 100 })),
  };
}
