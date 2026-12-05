// One blackjack table: five seats against the dealer.
// Any player can take any open seat, and one player can play several seats at once.
// A seat is yours while you have a bet on it or a hand in play; an empty seat is open to anyone.
// Phases: 'bet' -> (dealer shows an ace: 'insurance') -> 'play' -> settled, back to 'bet'.
// The last round's cards stay on the felt until the next deal.
import { CardTable } from './card-table.js';
import { hiLo } from '../shared/counting.js';
import { DECKS, value, isBust, isBlackjack, dealerHits, canSplit, canDouble, cardValue, settleHand } from '../shared/blackjack.js';

export const SEATS = 5;
export const TURN_IDLE_MS = 25_000;      // after this, anyone may stand a stalled player's hand
export const INSURANCE_IDLE_MS = 15_000; // after this, anyone may close insurance
const newSeat = () => ({ owner: null, bet: 0, hands: [], lastOwner: null, lastBet: 0 });

export class BlackjackTable extends CardTable {
  constructor(code, opts = {}) {
    super('blackjack', code, { ...opts, decks: [6, 8].includes(opts.decks) ? opts.decks : DECKS });
    this.phase = 'bet'; this.dealer = []; this.hole = false; this.turn = null; this.turnAt = 0; this.last = null; this.shoe = null; this.running = 0;
    this.seats = Array.from({ length: SEATS }, newSeat);
  }
  newSeat() { return { insurance: null }; }
  get inRound() { return this.phase !== 'bet'; }
  card() { const c = this.shoe.next(); this.running += hiLo(c); return { c, q: ++this.seq }; }
  faces(cards) { return cards.map((x) => x.c); }
  mine(player) { return this.seats.filter((s) => s.owner === player.id); }
  handsOf(player) { return this.mine(player).flatMap((s) => s.hands); }
  pending(player) { return this.mine(player).reduce((t, s) => t + s.bet, 0); }
  /** Everything a player has on the felt: bets waiting for the deal, or hands and insurance in play. */
  onTable(player) { return this.inRound ? this.handsOf(player).reduce((t, h) => t + h.bet, 0) + (player.insurance || 0) : this.pending(player); }

  removePlayer(id) {
    const i = this.players.findIndex((p) => p.id === id);
    if (i < 0) return;
    const [gone] = this.players.splice(i, 1);
    this.fair?.dropPlayer(id);
    this.say(`${gone.name} left the table`);
    const turnWasTheirs = this.phase === 'play' && this.turn && this.turn.id === id;
    for (const s of this.seats) { if (s.owner === id) Object.assign(s, newSeat()); else if (s.lastOwner === id) { s.lastOwner = null; s.lastBet = 0; } }
    if (this.phase === 'insurance') this.afterInsurance();
    else if (turnWasTheirs) this.advance();
  }
  /** Chips not yet in play come back; a hand in progress stays where it is. */
  clear(player) {
    if (!this.inRound) for (const s of this.mine(player)) if (s.bet) { player.bank += s.bet; s.bet = 0; s.owner = null; s.hands = []; }
    return null;
  }

  act(player, msg) {
    this.touched = Date.now(); player.seenAt = Date.now();
    const c = this.common(player, msg);
    if (c !== undefined) return c;
    switch (msg.t) {
      case 'bet': {
        if (this.inRound) return 'Bets open after this hand';
        if (!Number.isInteger(msg.amt) || msg.amt <= 0) return 'Bad amount';
        let i = msg.seat;
        if (i === undefined) {                      // no seat named: my first seat, else the first open one
          i = this.seats.findIndex((s) => s.owner === player.id && s.bet > 0);
          if (i < 0) i = this.seats.findIndex((s) => s.bet === 0 && (s.lastOwner === player.id || !s.lastOwner));
          if (i < 0) i = this.seats.findIndex((s) => s.bet === 0);
          if (i < 0) return 'Every seat is taken';
        }
        const seat = this.seats[i];
        if (!seat || !Number.isInteger(i)) return 'No such seat';
        if (seat.bet > 0 && seat.owner !== player.id) return `${this.player(seat.owner)?.name || 'Someone'} has that seat`;
        if (msg.amt > player.bank) return 'Not enough chips';
        if (seat.bet + msg.amt > this.max) return `Table maximum is $${this.max} a seat`;
        if (seat.owner !== player.id) { seat.owner = player.id; seat.hands = []; }
        seat.bet += msg.amt; player.bank -= msg.amt;
        return null;
      }
      case 'remove': {
        if (this.inRound) return 'Bets are locked during the hand';
        const seat = this.seats[msg.seat];
        if (!seat || seat.owner !== player.id || !seat.bet) return 'No bet there';
        player.bank += seat.bet; seat.bet = 0; seat.owner = null; seat.hands = [];
        return null;
      }
      case 'clear': {
        if (this.inRound) return 'Bets are locked during the hand';
        if (!this.pending(player)) return 'No bet there';
        return this.clear(player);
      }
      case 'repeat': {
        if (this.inRound) return 'Bets open after this hand';
        const again = this.seats.filter((s) => s.lastOwner === player.id && s.lastBet > 0 && s.bet === 0);
        if (!again.length || this.pending(player)) return 'No bet to repeat';
        if (again.reduce((t, s) => t + s.lastBet, 0) > player.bank) return 'Not enough chips';
        for (const s of again) { s.owner = player.id; s.bet = s.lastBet; player.bank -= s.lastBet; }
        return null;
      }
      case 'deal': return this.deal();
      case 'insure': return this.insure(player, !!msg.on);
      case 'skipins': {
        if (this.phase !== 'insurance') return null;
        if (Date.now() - this.turnAt < INSURANCE_IDLE_MS) return 'Waiting for insurance decisions';
        for (const p of this.players) if (this.handsOf(p).length && p.insurance === null) p.insurance = 0;
        return this.afterInsurance();
      }
      case 'hit': case 'stand': case 'double': case 'split': return this.move(player, msg.t);
      case 'rebuy': return this.loadUp(player, msg.amt);
      default: return 'Unknown action';
    }
  }

  deal() {
    if (this.inRound) return 'A hand is in progress';
    const active = this.seats.filter((s) => s.bet > 0);
    if (!active.length) return 'Place a bet before dealing';
    const low = active.find((s) => s.bet < this.min);
    if (low) return `${this.player(low.owner).name}'s bet is under the $${this.min} minimum`;
    const shoeNo = this.shoeNo;
    this.shoe = this.openShoe();
    if (this.shoeNo !== shoeNo) this.running = 0;
    this.seq = 0; this.last = null;
    for (const p of this.players) { p.insurance = null; p.lastNet = 0; }
    for (const s of this.seats) {
      if (s.bet > 0) { s.hands = [{ cards: [], bet: s.bet }]; s.lastOwner = s.owner; s.lastBet = s.bet; s.bet = 0; }
      else { s.owner = null; s.hands = []; }            // an unplayed seat is open again
    }
    this.dealer = [];
    for (let round = 0; round < 2; round++) { for (const s of active) s.hands[0].cards.push(this.card()); this.dealer.push(this.card()); }
    this.hole = true;
    const up = this.dealer[0].c;
    if (up[0] === 'A') { this.phase = 'insurance'; this.turnAt = Date.now(); return null; }
    if (cardValue(up) === 10 && value(this.faces(this.dealer)).total === 21) return this.settle();   // dealer peeks
    return this.startPlay();
  }

  /** Insurance covers all of a player's seats: half of each original bet. */
  insuranceCost(player) { return this.mine(player).reduce((t, s) => t + (s.hands[0] ? Math.floor(s.hands[0].bet / 2) : 0), 0); }
  insure(player, on) {
    if (this.phase !== 'insurance') return 'Insurance is not open';
    if (!this.handsOf(player).length || player.insurance !== null) return null;
    const cost = this.insuranceCost(player);
    if (on && cost > player.bank) return 'Not enough chips for insurance';
    player.insurance = on ? cost : 0;
    if (on) player.bank -= cost;
    return this.afterInsurance();
  }
  afterInsurance() {
    if (this.phase !== 'insurance' || this.players.some((p) => this.handsOf(p).length && p.insurance === null)) return null;
    if (value(this.faces(this.dealer)).total === 21) return this.settle();
    return this.startPlay();
  }

  startPlay() {
    this.phase = 'play';
    for (const s of this.seats) for (const h of s.hands) if (isBlackjack({ cards: this.faces(h.cards) })) h.done = true;
    this.turn = null;
    return this.advance();
  }
  /** Move to the next unfinished hand in seat order, or to the dealer. */
  advance() {
    for (let i = 0; i < this.seats.length; i++) {
      const s = this.seats[i], k = s.hands.findIndex((h) => !h.done);
      if (s.owner && k >= 0) { this.turn = { id: s.owner, seat: i, hand: k }; this.turnAt = Date.now(); return null; }
    }
    return this.settle();
  }

  move(player, kind) {
    if (this.phase !== 'play' || !this.turn) return 'It is not time to act';
    const owner = this.player(this.turn.id), seat = this.seats[this.turn.seat];
    if (player.id !== owner.id) {
      const stalled = !owner.connected || Date.now() - this.turnAt > TURN_IDLE_MS;
      if (!stalled || kind !== 'stand') return `It is ${owner.name}'s turn`;
    }
    const hand = seat.hands[this.turn.hand], faces = this.faces(hand.cards);
    const shape = { cards: faces, split: hand.split, splitAces: hand.splitAces };
    if (kind === 'stand') hand.done = true;
    else if (kind === 'hit') {
      if (hand.splitAces) return 'Split aces get one card each';
      hand.cards.push(this.card());
      if (value(this.faces(hand.cards)).total >= 21) hand.done = true;
    } else if (kind === 'double') {
      if (!canDouble(shape)) return 'Double is only on your first two cards';
      if (hand.bet > owner.bank) return 'Not enough chips to double';
      owner.bank -= hand.bet; hand.bet *= 2; hand.doubled = true;
      hand.cards.push(this.card()); hand.done = true;
    } else if (kind === 'split') {
      if (!canSplit(shape, seat.hands.length)) return 'That hand cannot be split';
      if (hand.bet > owner.bank) return 'Not enough chips to split';
      owner.bank -= hand.bet;
      const aces = faces[0][0] === 'A', second = { cards: [hand.cards.pop()], bet: hand.bet, split: true, splitAces: aces };
      hand.split = true; hand.splitAces = aces;
      hand.cards.push(this.card()); second.cards.push(this.card());
      seat.hands.splice(this.turn.hand + 1, 0, second);
      for (const h of [hand, second]) if (aces || value(this.faces(h.cards)).total === 21) h.done = true;
    }
    this.turnAt = Date.now();
    return hand.done ? this.advance() : null;
  }

  settle() {
    this.hole = false; this.turn = null;
    const all = this.seats.flatMap((s) => s.hands);
    const live = all.some((h) => !isBust(this.faces(h.cards)) && !isBlackjack({ cards: this.faces(h.cards), split: h.split }));
    if (live) while (dealerHits(this.faces(this.dealer))) this.dealer.push(this.card());
    const dealerFaces = this.faces(this.dealer), d = value(dealerFaces).total, dealerBj = dealerFaces.length === 2 && d === 21;
    this.shoe.close();
    this.n++;

    const results = {}, hands = { n: 0, handle: 0, hold: 0, expected: 0, variance: 0 }, ins = { n: 0, handle: 0, hold: 0, expected: 0, variance: 0 };
    for (const p of this.players) {
      const seats = this.seats.map((s, i) => [s, i]).filter(([s]) => s.owner === p.id && s.hands.length);
      if (!seats.length) continue;
      const events = [];
      let net = 0;
      for (const [s, i] of seats) s.hands.forEach((h, k) => {
        const r = settleHand({ cards: this.faces(h.cards), bet: h.bet, split: h.split }, dealerFaces);
        h.result = r.result; h.net = r.profit;
        net += r.profit; p.bank += h.bet + r.profit;
        const label = seats.length > 1 ? `Seat ${i + 1}${s.hands.length > 1 ? ` hand ${k + 1}` : ''}` : s.hands.length > 1 ? `Hand ${k + 1}` : 'Hand';
        events.push({ label, result: r.profit > 0 ? 'win' : r.profit < 0 ? 'lose' : 'push', amount: Math.abs(r.profit), how: r.result });
        // Theory assumes basic strategy: about 0.5% edge and a standard deviation near 1.15 bets per hand.
        hands.n++; hands.handle += h.bet; hands.hold -= r.profit; hands.expected += h.bet * 0.005; hands.variance += h.bet * h.bet * 1.33;
      });
      if (p.insurance) {
        const profit = dealerBj ? p.insurance * 2 : -p.insurance;
        net += profit; if (dealerBj) p.bank += p.insurance * 3;
        events.push({ label: 'Insurance', result: dealerBj ? 'win' : 'lose', amount: Math.abs(profit) });
        ins.n++; ins.handle += p.insurance; ins.hold -= profit; ins.expected += p.insurance * 0.074; ins.variance += p.insurance ** 2 * 1.92;
      }
      p.lastNet = net;
      results[p.id] = { net, events };
    }
    const families = { 'Hands (basic-strategy theory)': hands };
    if (ins.n) families.Insurance = ins;
    this.stats?.round('blackjack', {}, { handle: hands.handle + ins.handle, hold: hands.hold + ins.hold, expected: hands.expected + ins.expected, variance: hands.variance + ins.variance, families });

    const call = dealerBj ? 'Dealer has blackjack' : d > 21 ? `Dealer busts with ${d}` : `Dealer has ${d}`;
    this.say(call);
    this.last = { n: this.n, call, dealerTotal: d, results };
    this.phase = 'bet';
    this.maybeRotate(8);
    return null;
  }

  snapshot() {
    const show = (cards) => cards.map((x) => ({ c: x.c, q: x.q }));
    return {
      ...this.base(), phase: this.phase, turn: this.turn, turnAt: this.turnAt, idleMs: TURN_IDLE_MS, insIdleMs: INSURANCE_IDLE_MS, last: this.last,
      // Hi-Lo running count of the cards everyone has seen this shoe (the face-down hole card is left out)
      count: this.mode !== 'shoe' ? null : this.live ? this.running - (this.hole && this.dealer[1] ? hiLo(this.dealer[1].c) : 0) : 0,   // a finished shoe is about to be shuffled
      // The hole card stays face down, and off the wire, until the dealer plays.
      dealer: this.dealer.map((x, i) => (this.hole && i === 1 ? { c: null, q: x.q } : { c: x.c, q: x.q })),
      seats: this.seats.map((s) => ({ owner: s.owner, bet: s.bet, lastOwner: s.lastOwner,
        hands: s.hands.map((h) => ({ cards: show(h.cards), bet: h.bet, done: !!h.done, doubled: !!h.doubled, split: !!h.split, splitAces: !!h.splitAces, result: h.result || null, net: h.net ?? null })) })),
      players: this.players.map((p) => ({
        id: p.id, name: p.name, bank: p.bank, on: this.onTable(p), connected: p.connected, rebuys: p.rebuys, bought: p.bought, lastNet: p.lastNet, insurance: p.insurance,
        insuranceCost: this.phase === 'insurance' ? this.insuranceCost(p) : 0,
        canRepeat: this.seats.some((s) => s.lastOwner === p.id && s.lastBet > 0 && s.bet === 0),
      })),
    };
  }
}
