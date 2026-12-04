// Blackjack client: semi-circular felt, dealer and shoe at the top, five seats along the rail.
// Tap any open seat to bet there: friends can each take one, or one player can play several.
import { start, G, shoeBits } from '/cardgame.js';
import { value, basicStrategy, canSplit, canDouble } from '/shared/blackjack.js';

const rid = (s) => (s.phase === 'bet' ? s.n : s.n + 1);           // the round the cards on the felt belong to
const keyed = (s, cards) => cards.map((x) => ({ ...x, key: `${s.code}:${rid(s)}:${x.q}` }));
const short = (n) => (n >= 1000 ? (n / 1000).toFixed(n % 1000 ? 1 : 0) + 'k' : String(n));
const RES = { blackjack: ['Blackjack!', 'win'], win: ['Win', 'win'], push: ['Push', 'push'], lose: ['Lose', 'lose'], bust: ['Bust', 'lose'] };
const MOVE = { H: 'Hit', S: 'Stand', D: 'Double', Ds: 'Double', P: 'Split' };
let coach = store.get('bj.coach') !== false, counter = store.get('bj.count') === true;
let turnKey = '', turnSeen = 0;                                    // when this device first saw the current turn
const mySeats = (s, id) => s.seats.map((x, i) => ({ ...x, i })).filter((x) => x.owner === id);
const nameOf = (s, id) => (s.players.find((p) => p.id === id) || {}).name || '';

function total(cards, hand, final) {
  const faces = cards.filter((x) => x.c).map((x) => x.c);
  if (!faces.length) return null;
  const v = value(faces);
  const bj = hand && faces.length === 2 && cards.length === 2 && v.total === 21 && !hand.split;
  return { n: v.total, text: bj ? 'BJ' : v.soft && v.total < 21 && !final ? `${v.total - 10}/${v.total}` : String(v.total), cls: v.total > 21 ? ' bust' : bj ? ' good' : '' };
}
function advice(c, hand, seat) {
  const up = c.state.dealer[0] && c.state.dealer[0].c;
  if (!up) return null;
  const shape = { cards: hand.cards.map((x) => x.c), split: hand.split, splitAces: hand.splitAces };
  let m = basicStrategy(shape, up, seat.hands.length);
  if ((m === 'D' || m === 'Ds' || m === 'P') && hand.bet > c.me.bank) m = m === 'Ds' ? 'S' : 'H';
  return MOVE[m];
}
function stalled(s) {
  const k = s.phase + ':' + (s.turn ? s.turn.id + ':' + s.turn.seat + ':' + s.turn.hand : '') + ':' + s.turnAt;
  if (k !== turnKey) { turnKey = k; turnSeen = Date.now(); }
  return Date.now() - turnSeen > (s.phase === 'insurance' ? s.insIdleMs : s.idleMs) + 1000;
}
function betSeat(c, i) {
  const s = c.state, seat = s.seats[i];
  if (s.phase !== 'bet') return toast('Bets open after this hand');
  if (!c.revealed) return toast('Wait for the dealer');
  if (seat.bet > 0 && seat.owner !== c.myId) return toast(`${nameOf(s, seat.owner)} has that seat`);
  if (c.chip > c.me.bank) return toast('Not enough chips');
  c.send({ t: 'bet', seat: i, amt: c.chip }); c.snd.chip();
}

function felt(c) {
  const s = c.state, n = s.seats.length, settled = s.phase === 'bet' && c.revealed;
  const dealer = keyed(s, s.dealer), dt = total(dealer.filter(c.landed), null, s.phase === 'bet');
  const arc = h('div', { class: 'arcText' });
  arc.innerHTML = '<svg viewBox="0 0 360 120"><defs><path id="a1" d="M70 14 Q180 92 290 14"/><path id="a2" d="M84 40 Q180 108 276 40"/></defs>' +
    '<text font-size="13" font-weight="700"><textPath href="#a1" startOffset="50%" text-anchor="middle">BLACKJACK PAYS 3 TO 2</textPath></text>' +
    '<text font-size="8.5"><textPath href="#a2" startOffset="50%" text-anchor="middle">Dealer stands on all 17s · Insurance pays 2 to 1</textPath></text></svg>';
  const out = [...shoeBits(s), counter && s.count !== null && s.count !== undefined ? h('div', { class: 'countPill' }, `Count ${s.count > 0 ? '+' : ''}${s.count} · true ${(s.count / Math.max(0.5, s.shoe.left / 52)).toFixed(1)}`) : null,
    h('div', { class: 'bjDealer zone' }, h('div', { class: 'dealerTag' }, 'DEALER'),
      h('div', { class: 'cardsRow', style: '--cw:44px;--ch:62px' }, dealer.map((x) => c.cardEl(x))),
      h('div', { class: 'total' + (dt ? dt.cls : ''), style: dt ? '' : 'visibility:hidden' }, dt ? dt.text : '0')), arc];
  const H = document.getElementById('felt').clientHeight || 328;
  s.seats.forEach((seat, i) => {
    const t = (i + 0.5) / n, x = 50 - 39 * Math.cos(Math.PI * t), R = H * 0.46, y = H - R + R * Math.sin(Math.PI * t) - 10;
    const mine = seat.owner === c.myId, open = !seat.owner || (s.phase === 'bet' && !seat.bet && !mine);
    const myTurn = s.phase === 'play' && s.turn && s.turn.seat === i;
    const amt = s.phase === 'bet' ? seat.bet : seat.hands.reduce((a, b) => a + b.bet, 0);
    const el = h('div', { class: 'seat' + (mine ? ' me' : '') + (myTurn ? ' turn' : '') + (open && s.phase === 'bet' ? ' open' : ''), style: `left:${x}%;top:${y}px` });
    const hands = h('div', { class: 'hands' }, seat.hands.flatMap((hd) => {
      const cards = keyed(s, hd.cards), tt = total(cards.filter(c.landed), hd, hd.done), r = settled && hd.result && RES[hd.result];
      return [h('div', { class: 'cardsRow' }, cards.map((k) => c.cardEl(k, { small: true }))),
        r ? h('div', { class: 'res ' + r[1] }, r[0]) : tt && h('div', { class: 'tot' + tt.cls }, tt.text)];
    }));
    const label = seat.owner && (seat.bet || seat.hands.length) ? (mine ? 'You' : nameOf(s, seat.owner)) : s.phase === 'bet' ? 'Open' : '';
    el.append(hands, h('button', { class: 'bspot' + (amt ? ' has' : ''), 'aria-label': `Seat ${i + 1}${label ? ', ' + label : ''}`, on: { click: () => betSeat(c, i) } }, amt ? short(amt) : s.phase === 'bet' && (open || mine) ? '+' : ''),
      h('div', { class: 'nm' }, label));
    out.push(el);
  });
  return out;
}

function hand(c) {
  const s = c.state, me = c.me, seats = mySeats(s, c.myId).filter((x) => x.hands.length);
  if (s.phase === 'bet' || !seats.length) {
    const sitting = s.phase !== 'bet', mine = mySeats(s, c.myId).filter((x) => x.bet).length;
    return [h('div', { class: 'betPad' },
      h('div', { class: 'note', style: 'font-size:13.5px;color:var(--ink);font-weight:700' }, sitting ? 'You are sitting this hand out' : mine ? `You are on ${mine} seat${mine > 1 ? 's' : ''} · ${money(me.on)} down` : 'Tap a seat on the table to bet'),
      h('div', { class: 'note' }, sitting ? 'Bets open after this hand.' : `Tap more open seats to play several hands · $${s.min}–$${s.max.toLocaleString('en-US')} a seat`))];
  }
  const turn = s.turn && s.turn.id === c.myId ? s.turn : null;
  const els = [h('div', { class: 'myHands' }, seats.flatMap((seat) => seat.hands.map((hd, k) => {
    const cards = keyed(s, hd.cards), tt = total(cards.filter(c.landed), hd, hd.done), on = turn && turn.seat === seat.i && turn.hand === k;
    return h('div', { class: 'myHand' + (on ? ' on' : '') + (seats.length + seat.hands.length > 2 ? ' tight' : '') },
      h('div', { class: 'cardsRow' }, cards.map((x) => c.cardEl(x))),
      h('div', { class: 'total' + (tt ? tt.cls : '') }, tt ? tt.text : '…'),
      h('div', { class: 'meta' }, `${seats.length > 1 ? `Seat ${seat.i + 1} · ` : ''}${money(hd.bet)}${hd.doubled ? ' · doubled' : ''}`));
  })))];
  let tip = '';
  if (s.phase === 'insurance') tip = me.insurance === null ? (coach ? 'Coach: skip insurance. It carries a 7.4% house edge.' : '') : me.insurance ? `Insured for ${money(me.insurance)}` : 'No insurance';
  else if (turn && coach) { const seat = s.seats[turn.seat], a = advice(c, seat.hands[turn.hand], seat); if (a) tip = `Coach: basic strategy says ${a}`; }
  els.push(h('div', { class: 'hintLine' }, tip));
  return els;
}

function actions(c) {
  const s = c.state, me = c.me, send = c.send, B = (text, msg, o = {}) => ({ text, do: () => send(msg), ...o });
  if (s.phase === 'bet') {
    const any = s.seats.some((x) => x.bet > 0);
    return { chips: true, buttons: [
      B('Clear', { t: 'clear' }, { disabled: !me.on }),
      B('Rebet', { t: 'repeat' }, { disabled: !me.canRepeat || !!me.on || !c.revealed }),
      B(!c.revealed ? 'Dealer playing…' : any ? 'DEAL' : 'Bet to deal', { t: 'deal' }, { cls: 'primary', disabled: !any || !c.revealed })] };
  }
  const late = stalled(s), playing = mySeats(s, c.myId).some((x) => x.hands.length);
  if (s.phase === 'insurance') {
    if (playing && me.insurance === null) {
      const cost = me.insuranceCost;
      return { chips: false, buttons: [B('No insurance', { t: 'insure', on: false }, { cls: 'big' }), B(`Insure ${money(cost)}`, { t: 'insure', on: true }, { cls: 'big', disabled: cost > me.bank || !cost })] };
    }
    return { chips: false, buttons: [late ? B('Close insurance', { t: 'skipins' }, { cls: 'big' }) : B('Waiting on insurance…', null, { disabled: true, cls: 'big' })] };
  }
  const owner = s.turn && s.players.find((p) => p.id === s.turn.id);
  if (owner && owner.id === c.myId) {
    const seat = s.seats[s.turn.seat], hd = seat.hands[s.turn.hand], shape = { cards: hd.cards.map((x) => x.c), split: hd.split, splitAces: hd.splitAces }, afford = hd.bet <= me.bank;
    return { chips: false, buttons: [
      B('Hit', { t: 'hit' }, { cls: 'big', disabled: !!hd.splitAces }), B('Stand', { t: 'stand' }, { cls: 'big' }),
      B('Double', { t: 'double' }, { cls: 'big', disabled: !canDouble(shape) || !afford }),
      B('Split', { t: 'split' }, { cls: 'big', disabled: !canSplit(shape, seat.hands.length) || !afford })] };
  }
  if (owner && (late || !owner.connected)) return { chips: false, buttons: [B(`Stand for ${owner.name}`, { t: 'stand' }, { cls: 'big' })] };
  return { chips: false, buttons: [B(owner ? `${owner.name} to act…` : 'Dealer playing…', null, { disabled: true, cls: 'big' })] };
}

function header(c) {
  const s = c.state, res = c.revealed && s.phase === 'bet' ? s.last && s.last.results[c.myId] : null;
  const owner = s.turn && s.players.find((p) => p.id === s.turn.id), many = owner && mySeats(s, owner.id).filter((x) => x.hands.length).length > 1;
  if (s.phase === 'insurance') return { phase: [h('b', null, 'Insurance?')], call: 'Dealer shows an ace' };
  if (s.phase === 'play') return { phase: [h('b', null, owner && owner.id === c.myId ? 'Your turn' : owner ? `${owner.name}'s turn` : 'Dealer'), many ? ` · seat ${s.turn.seat + 1}` : ''], call: owner && owner.id === c.myId ? 'Hit, stand, double or split' : '' };
  if (!c.revealed) return { phase: [h('b', null, 'Dealer plays')], call: '' };
  return { phase: [h('b', null, 'Place your bets'), ` · hand ${s.n + 1}`], call: s.last ? s.last.call : 'Welcome to the table',
    mine: res ? (res.net > 0 ? `You won ${money(res.net)}` : res.net < 0 ? `You lost ${money(-res.net)}` : 'Push: your bet comes back') : '', mineClass: res ? (res.net > 0 ? 'pos' : res.net < 0 ? 'neg' : '') : '' };
}

function guide(tab, state) {
  const { T, P, H, UL, Q } = G, d = h('div', { class: 'guide' });
  if (tab === 'basics') d.append(
    P('Get closer to 21 than the dealer without going over. Face cards count 10, aces count 1 or 11.'),
    H('Seats'), UL(['The table has five seats. Tap any open seat to put the selected chip on it.', 'Friends can take a seat each, or you can play several seats yourself.', 'A seat is yours while your bet is on it. Leave it empty for a hand and it opens up again.', 'Rebet puts your last bets back on the same seats.']),
    H('A hand, step by step'), UL(['Everyone bets, then anyone taps Deal.', 'Each seat gets two cards face up. The dealer gets one up and one face down.', 'Seats act in order from the dealer’s left: hit, stand, double or split.', 'The dealer turns the hole card and draws to 17 or more.', 'Beat the dealer and you are paid 1 to 1. A two-card 21 pays 3 to 2.']),
    H('Table rules'), T([['Decks', state.shoe.mode === 'shoe' ? '6, dealt down to the cut card at 75%' : '6, a fresh shuffle every hand'], ['Dealer', 'Stands on all 17s'], ['Blackjack', 'Pays 3 to 2'], ['Double', 'Any first two cards, also after a split'], ['Split', 'Up to 4 hands a seat; split aces get one card each'], ['Insurance', 'Half your bets, pays 2 to 1'], ['Surrender', 'Not offered']]),
    P('With perfect basic strategy the house edge is about 0.5%.'));
  else if (tab === 'plays') d.append(
    H('Your four moves'), T([['Hit', 'Take another card'], ['Stand', 'Keep what you have'], ['Double', 'Double the bet, take exactly one card'], ['Split', 'A pair becomes two hands, each with its own bet']]),
    H('Basic strategy in one screen'), T([['17 or more', 'Stand'], ['13 to 16', 'Stand vs dealer 2–6, else hit'], ['12', 'Stand vs 4–6, else hit'], ['11', 'Double (hit vs an ace)'], ['10', 'Double vs 2–9'], ['9', 'Double vs 3–6'], ['8 or less', 'Hit'], ['Soft 19+', 'Stand'], ['Soft 18', 'Double vs 3–6, stand vs 2, 7, 8, hit vs 9–A'], ['Soft 13–17', 'Double vs 5–6 (17: 3–6), else hit'], ['A-A, 8-8', 'Always split'], ['10-10, 5-5', 'Never split'], ['2s, 3s, 7s', 'Split vs 2–7'], ['6s', 'Split vs 2–6'], ['9s', 'Split vs 2–9 except 7'], ['4s', 'Split vs 5–6']]),
    P('Turn on the Coach in the menu and the table shows this advice on your turn.'));
  else d.append(
    Q('Can I play more than one hand?', 'Yes. Tap as many open seats as you like, up to all five. Each seat is its own bet and its own hand.'),
    Q('Is insurance worth it?', 'No. It is a side bet that the hole card is a ten, with a 7.4% house edge. It covers all your seats at once.'),
    Q('Why did my 21 after a split only pay 1 to 1?', 'Only a two-card 21 on your original hand is a blackjack. After a split it is a normal 21.'),
    Q('What if someone walks away mid-hand?', 'After 25 seconds anyone can stand that hand so the table keeps moving.'),
    state.shoe.mode === 'shoe' ? Q('Can I count cards here?', 'Yes. This table deals one six-deck shoe down to the cut card (about 75%). Turn on the count trainer in the menu to see the Hi-Lo running and true count.') : Q('Can I count cards here?', 'Not at this table: the shoe is reshuffled every hand. Open a table with “Shoe plays out” to practise counting.'),
    Q('Out of chips?', 'Menu → Add chips. It is free, any amount up to $5,000 at a time.'),
    Q('How do I know the shuffle is honest?', 'Menu → Provably fair. The shoe comes from a seed committed before the deal, and you can re-check every card.'));
  return d;
}

start({
  game: 'blackjack', title: 'Blackjack', noun: 'hand', feltClass: 'bj', gap: 300,
  cardsOf: (s) => keyed(s, [...s.dealer, ...s.seats.flatMap((p) => p.hands.flatMap((x) => x.cards))]),
  resultFor: (s, id) => (s.phase === 'bet' && s.last ? s.last.results[id] || null : null),
  onTable: (p) => p.on || 0,
  isTurn: (s, id) => s.phase === 'play' && !!s.turn && s.turn.id === id,
  ticks: (s) => s.phase !== 'bet',
  betLines: (p, s) => { const m = mySeats(s, p.id); return m.length ? m.flatMap((x) => (s.phase === 'bet' ? (x.bet ? [`Seat ${x.i + 1}: ${money(x.bet)}`] : []) : x.hands.map((hd, k) => `Seat ${x.i + 1}${x.hands.length > 1 ? ` hand ${k + 1}` : ''}: ${money(hd.bet)}`))).concat(p.insurance ? [`Insurance ${money(p.insurance)}`] : []) : ['No bet yet']; },
  menu: (c) => [h('div', { class: 'tog' }, h('span', null, 'Coach: show basic strategy on my turn'),
    h('button', { class: 'sw' + (coach ? ' on' : ''), 'aria-label': 'Toggle coach', on: { click: () => { coach = !coach; store.set('bj.coach', coach); c.rerender(); } } })),
    c.state.shoe.mode === 'shoe' ? h('div', { class: 'tog' }, h('span', null, 'Count trainer: show the Hi-Lo count'),
      h('button', { class: 'sw' + (counter ? ' on' : ''), 'aria-label': 'Toggle count trainer', on: { click: () => { counter = !counter; store.set('bj.count', counter); c.rerender(); } } })) : null],
  header, felt, hand, actions, guide, guideTabs: [['basics', 'The game'], ['plays', 'Moves & strategy'], ['faq', 'FAQ']],
});
