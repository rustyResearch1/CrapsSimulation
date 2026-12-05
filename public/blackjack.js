// Blackjack client: semi-circular felt, dealer and shoe at the top, five seats along the rail.
// Tap any open seat to bet there: friends can each take one, or one player can play several.
import { start, G, shoeBits } from '/cardgame.js';
import { value, basicStrategy, canSplit, canDouble } from '/shared/blackjack.js';
import { hiLo, trueCount, betUnits, edgeAt, deviation, takeInsurance, SPREADS } from '/shared/counting.js';
import { simulateCounting } from '/shared/bjsim.js';

const rid = (s) => (s.phase === 'bet' ? s.n : s.n + 1);           // the round the cards on the felt belong to
const keyed = (s, cards) => cards.map((x) => ({ ...x, key: `${s.code}:${rid(s)}:${x.q}` }));
const short = (n) => (n >= 1000 ? (n / 1000).toFixed(n % 1000 ? 1 : 0) + 'k' : String(n));
const RES = { blackjack: ['Blackjack!', 'win'], win: ['Win', 'win'], push: ['Push', 'push'], lose: ['Lose', 'lose'], bust: ['Bust', 'lose'] };
const MOVE = { H: 'Hit', S: 'Stand', D: 'Double', Ds: 'Double', P: 'Split' };
let coach = store.get('bj.coach') !== false, counter = store.get('bj.count') === true;
let turnKey = '', turnSeen = 0;                                    // when this device first saw the current turn

// ---------- counting practice (tables where the shoe plays out) ----------
const UNITS = [5, 10, 25, 50, 100];
let quiz = store.get('bj.quiz') === true, unit = UNITS.includes(store.get('bj.unit')) ? store.get('bj.unit') : 25, spread = SPREADS.includes(store.get('bj.spread')) ? store.get('bj.spread') : 8;
let peekUntil = 0, dealt = null, sim = null, simBusy = false;
let track = store.get('bj.track'); if (!Array.isArray(track)) track = [];
const counting = (s) => counter && s.shoe.mode === 'shoe' && typeof s.count === 'number';
const tcOf = (s) => trueCount(s.count, s.shoe.left);
const sgn = (n, d = 0) => (n > 0 ? '+' : '') + n.toFixed(d);
const hidden = () => quiz && Date.now() > peekUntil;
/** Log each hand I play: the true count before the deal, what I bet, what the ramp said, and how it came out. */
function onState(s, prev, myId) {
  if (!prev || s.shoe.mode !== 'shoe') return;
  const was = prev.players.find((p) => p.id === myId);
  if (prev.phase === 'bet' && (s.phase !== 'bet' || s.n > prev.n) && was && was.on > 0) {
    const seats = prev.seats.filter((x) => x.owner === myId && x.bet > 0).length, tc = trueCount(prev.count || 0, prev.shoe.left);
    dealt = { tc: Math.round(tc * 10) / 10, bet: was.on, seats, rec: betUnits(tc, spread) * unit * seats, flat: unit * seats };
  }
  if (s.n > prev.n && dealt) {
    const res = s.last && s.last.results[myId];
    if (res) { track.push({ ...dealt, net: res.net }); if (track.length > 3000) track = track.slice(-3000); store.set('bj.track', track); }
    dealt = null;
  }
}
/** The always-on explainer: how each card is tagged, how the count on the felt was reached, and what to bet. */
function countCard(c) {
  const s = c.state, show = !hidden(), run = s.count, left = s.shoe.left / 52, tc = tcOf(s), u = betUnits(tc, spread);
  const seen = keyed(s, [...s.dealer, ...s.seats.flatMap((x) => x.hands.flatMap((hd) => hd.cards))]).filter((x) => x.c && c.landed(x));
  const low = seen.filter((x) => hiLo(x.c) > 0).length, high = seen.filter((x) => hiLo(x.c) < 0).length, mid = seen.length - low - high;
  const steps = [1, 2, 4, 6, 8, 10, 12].filter((v, i, a) => v <= spread || a[i - 1] < spread).map((v) => Math.min(v, spread)).filter((v, i, a) => a.indexOf(v) === i);
  const at = (i) => (i === 0 ? '+1 or less' : i === steps.length - 1 ? `+${i + 1} and up` : `+${i + 1}`);
  return h('aside', { class: 'countCard' },
    h('h4', null, 'How the count works'),
    h('div', { class: 'tags' }, h('div', null, h('b', { class: 'p' }, '+1'), '2 3 4 5 6'), h('div', null, h('b', null, '0'), '7 8 9'), h('div', null, h('b', { class: 'm' }, '−1'), '10 J Q K A')),
    h('p', null, 'Add each card as it lands. A high count means more tens and aces are left, which is good for you.'),
    h('h4', null, 'Right now'),
    !show ? h('p', null, 'Hidden while Quiz me is on. Tap the count on the table to check yourself.') : [
      seen.length ? h('p', null, `Cards on the table: ${low} low (${sgn(low)}), ${mid} neutral, ${high} high (${sgn(-high)}) = ${sgn(low - high)} this hand.`) : null,
      h('p', null, h('b', null, `Running count ${sgn(run)}`), ` since the shuffle.`),
      h('p', null, h('b', null, `True count ${sgn(tc, 1)}`), ` = ${sgn(run)} ÷ ${left.toFixed(1)} decks left.`)],
    h('h4', null, `Bet size (unit ${money(unit)})`),
    h('table', null, steps.map((v, i) => h('tr', { class: show && u === v ? 'on' : '' }, h('td', null, `True ${at(i)}`), h('td', null, `${v} unit${v > 1 ? 's' : ''}`), h('td', null, money(v * unit))))),
    h('p', { class: 'dim' }, 'Below +2 the house has the edge, so bet the minimum. Each point above adds about half a percent in your favour. Change unit and spread in Menu → Count report.'));
}
function report(c, rerender) {
  const s = c.state, d = h('div', { class: 'guide' }), cyc = (list, v) => list[(list.indexOf(v) + 1) % list.length];
  const row = (label, text, fn) => h('div', { class: 'tog' }, h('span', null, label), h('button', { class: 'hbtn', on: { click: fn } }, text));
  d.append(row('Betting unit', money(unit), () => { unit = cyc(UNITS, unit); store.set('bj.unit', unit); sim = null; rerender(); }),
    row('Bet spread', `1 to ${spread} units`, () => { spread = cyc(SPREADS, spread); store.set('bj.spread', spread); sim = null; rerender(); }),
    h('p', null, `The ramp: 1 unit until the true count reaches +2, then 2 more units per point, up to ${spread}. So +2 is ${money(2 * unit)}, +3 is ${money(Math.min(spread, 4) * unit)}, +5 or more is ${money(Math.min(spread, 8) * unit)}.`));
  // my hands so far
  d.append(h('h3', null, `Your hands at counting tables (${track.length})`));
  if (!track.length) d.append(h('p', null, 'Play some hands at a table where the shoe plays out. Each one is logged with the true count before the deal, your bet, and the result.'));
  else {
    const sum = (f) => track.reduce((t, x) => t + f(x), 0), net = sum((x) => x.net), flat = sum((x) => (x.net / x.bet) * x.flat), ramp = sum((x) => (x.net / x.bet) * x.rec);
    const T = (rows) => h('table', null, rows.map((r) => h('tr', null, r.map((v) => h('td', null, v)))));
    d.append(T([['', 'Won / lost', 'Average bet'], ['What you did', signed(Math.round(net)), money(Math.round(sum((x) => x.bet) / track.length))],
      [`Flat ${money(unit)} a seat`, signed(Math.round(flat)), money(Math.round(sum((x) => x.flat) / track.length))], ['Betting the ramp', signed(Math.round(ramp)), money(Math.round(sum((x) => x.rec) / track.length))]]),
      h('p', null, 'All three rows use the same cards and the same plays you made. Only the bet size changes.'));
    const B = [['0 or less', (t) => t < 1], ['+1', (t) => t >= 1 && t < 2], ['+2', (t) => t >= 2 && t < 3], ['+3', (t) => t >= 3 && t < 4], ['+4 and up', (t) => t >= 4]];
    d.append(h('h3', null, 'By true count before the deal'), T([['True count', 'Hands', 'Your bet', 'Ramp bet', 'Per $100 bet']].concat(B.map(([name, f]) => {
      const g = track.filter((x) => f(x.tc)); if (!g.length) return [name, '0', '–', '–', '–'];
      const bet = g.reduce((t, x) => t + x.bet, 0);
      return [name, String(g.length), money(Math.round(bet / g.length)), money(Math.round(g.reduce((t, x) => t + x.rec, 0) / g.length)), signed(Math.round((g.reduce((t, x) => t + x.net, 0) / bet) * 100))];
    }))));
    const hi = track.filter((x) => x.tc >= 2), lo = track.filter((x) => x.tc < 1), avg = (g) => g.reduce((t, x) => t + x.bet / x.seats, 0) / g.length;
    if (hi.length && lo.length) d.append(h('p', null, `Your average bet a seat was ${money(Math.round(avg(hi)))} when the count was +2 or better and ${money(Math.round(avg(lo)))} when it was 0 or worse. ${avg(hi) > avg(lo) * 1.5 ? 'You are betting with the count.' : 'A counter bets clearly more in the first case.'}`));
    d.append(h('p', null, 'A few hundred hands is mostly luck either way. The simulator below shows the long run.'),
      h('button', { class: 'btn ghost', on: { click: () => { track = []; store.set('bj.track', track); rerender(); } } }, 'Clear my hand log'));
  }
  // long-run simulation
  d.append(h('h3', null, 'Does it work in the long run?'),
    h('p', null, `Simulates 500,000 hands with this table's rules: ${s.shoe.decks} decks, cut card at 75%, basic strategy plus the count plays, betting 1 to ${spread} units.`),
    h('button', { class: 'btn gold', disabled: simBusy, on: { click: () => { simBusy = true; rerender(); setTimeout(() => { sim = simulateCounting({ decks: s.shoe.decks, spread, hands: 500000 }); simBusy = false; rerender(); }, 40); } } }, simBusy ? 'Running…' : sim ? 'Run it again' : 'Run the simulation'));
  if (sim) {
    const per100 = sim.count.per100 * unit, swing = sim.count.sd * 10 * unit;
    d.append(h('table', null, [['Flat betting', `${sgn(sim.flat.edge, 2)}% of each bet`], [`Counting, 1 to ${sim.spread}`, `${sgn(sim.count.edge, 2)}% of each bet`], ['Average bet', `${sim.count.avgBet.toFixed(2)} units (${money(Math.round(sim.count.avgBet * unit))})`],
      ['Per 100 hands', `${signed(Math.round(per100))} on average`], ['Typical 100-hand swing', `± ${money(Math.round(swing))}`]].map((r) => h('tr', null, r.map((v) => h('td', null, v))))),
      h('p', null, `The edge is real but thin: the average gain over 100 hands is about ${Math.abs(per100) < 1 ? 'nothing' : money(Math.abs(Math.round(per100)))}, while luck moves you ${money(Math.round(swing))} either way. It takes thousands of hands to show.`),
      h('h3', null, 'Edge by true count (flat bet)'), h('table', null, [['True count', 'Share of hands', 'Edge']].concat(sim.buckets.map((b) => [b.tc === -3 ? '−3 or less' : b.tc === 6 ? '+6 or more' : sgn(b.tc), (b.share * 100).toFixed(1) + '%', sgn(b.edge, 1) + '%'])).map((r) => h('tr', null, r.map((v) => h('td', null, v))))));
  }
  return d;
}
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
  const out = [...shoeBits(s), counting(s) ? h('button', { class: 'countPill', 'aria-label': 'Count', on: { click: () => { if (!quiz) return; peekUntil = Date.now() + 3000; c.rerender(); setTimeout(c.rerender, 3050); } } },
    hidden() ? ['Count ?', h('br'), 'tap to check'] : [`Count ${sgn(s.count)}`, h('br'), `true ${sgn(tcOf(s), 1)}`]) : null,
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
      h('div', { class: 'note' }, sitting ? 'Bets open after this hand.' : `Tap more open seats to play several hands · $${s.min}–$${s.max.toLocaleString('en-US')} a seat`),
      !sitting && counting(s) && c.revealed ? h('div', { class: 'hintLine', style: 'margin-top:0' }, hidden() ? 'Work out the true count, then tap the count to check' : `Count says bet ${money(betUnits(tcOf(s), spread) * unit)} a seat (${betUnits(tcOf(s), spread)} unit${betUnits(tcOf(s), spread) > 1 ? 's' : ''}) · edge about ${sgn(edgeAt(tcOf(s)), 1)}%`) : null),
      counting(s) ? countCard(c) : null].filter(Boolean);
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
  const cnt = counting(s) && !hidden();
  if (s.phase === 'insurance') tip = me.insurance === null ? (cnt && takeInsurance(tcOf(s)) ? `Count play: take insurance (true count ${sgn(tcOf(s), 1)} is +3 or more)` : coach ? 'Coach: skip insurance. It carries a 7.4% house edge.' : '') : me.insurance ? `Insured for ${money(me.insurance)}` : 'No insurance';
  else if (turn && (coach || cnt)) {
    const seat = s.seats[turn.seat], hd = seat.hands[turn.hand], a = advice(c, hd, seat);
    const shape = { cards: hd.cards.map((x) => x.c), split: hd.split, splitAces: hd.splitAces }, up = s.dealer[0] && s.dealer[0].c;
    let dv = cnt && up && a !== 'Split' ? deviation(shape, up, tcOf(s)) : null;
    if (dv === 'D' && (!canDouble(shape) || hd.bet > me.bank)) dv = null;
    if (dv && MOVE[dv] !== a) tip = `Count play: ${MOVE[dv]} (true ${sgn(tcOf(s), 1)}; basic strategy says ${a})`;
    else if (a && coach) tip = `Coach: basic strategy says ${a}`;
  }
  els.push(h('div', { class: 'hintLine' }, tip));
  if (counting(s)) els.push(countCard(c));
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
    H('Table rules'), T([['Decks', state.shoe.mode === 'shoe' ? `${state.shoe.decks}, dealt down to the cut card at 75%` : `${state.shoe.decks}, a fresh shuffle every hand`], ['Dealer', 'Stands on all 17s'], ['Blackjack', 'Pays 3 to 2'], ['Double', 'Any first two cards, also after a split'], ['Split', 'Up to 4 hands a seat; split aces get one card each'], ['Insurance', 'Half your bets, pays 2 to 1'], ['Surrender', 'Not offered']]),
    P('With perfect basic strategy the house edge is about 0.5%.'));
  else if (tab === 'plays') d.append(
    H('Your four moves'), T([['Hit', 'Take another card'], ['Stand', 'Keep what you have'], ['Double', 'Double the bet, take exactly one card'], ['Split', 'A pair becomes two hands, each with its own bet']]),
    H('Basic strategy in one screen'), T([['17 or more', 'Stand'], ['13 to 16', 'Stand vs dealer 2–6, else hit'], ['12', 'Stand vs 4–6, else hit'], ['11', 'Double (hit vs an ace)'], ['10', 'Double vs 2–9'], ['9', 'Double vs 3–6'], ['8 or less', 'Hit'], ['Soft 19+', 'Stand'], ['Soft 18', 'Double vs 3–6, stand vs 2, 7, 8, hit vs 9–A'], ['Soft 13–17', 'Double vs 5–6 (17: 3–6), else hit'], ['A-A, 8-8', 'Always split'], ['10-10, 5-5', 'Never split'], ['2s, 3s, 7s', 'Split vs 2–7'], ['6s', 'Split vs 2–6'], ['9s', 'Split vs 2–9 except 7'], ['4s', 'Split vs 5–6']]),
    P('Turn on the Coach in the menu and the table shows this advice on your turn.'));
  else if (tab === 'count') d.append(
    P('Counting tracks whether the cards left in the shoe favour you. It only works when one shoe is dealt hand after hand, so open the table with “Shoe plays out”.'),
    H('Hi-Lo in three steps'), UL(['Running count: add 1 for every 2 to 6 you see, subtract 1 for every ten, face card or ace. 7, 8 and 9 count 0.', 'True count: divide the running count by the decks left in the shoe.', 'Bet more when the true count is +2 or higher. That is when the shoe is rich in tens and aces.']),
    H('Is the shoe real?'), P(`Yes. ${state.shoe.decks} full decks (${state.shoe.total} cards) are shuffled together once, and that exact order is dealt from the top until the cut card at 75%. The order is locked in by a seed committed before the first card, and you can check it under Provably fair after the shuffle.`),
    H('The bet ramp'), P('One unit until the true count reaches +2, then two more units for each point, up to your spread. Set the unit and spread in Menu → Count report.'),
    H('Count plays the trainer knows'), T([['Insurance', 'Take it at +3 or more'], ['16 vs 10', 'Stand at 0 or more'], ['15 vs 10', 'Stand at +4'], ['16 vs 9', 'Stand at +5'], ['12 vs 2 / 3', 'Stand at +3 / +2'], ['12 vs 4, 5, 6', 'Hit when the count is negative (below 0, −2, −1)'], ['13 vs 2', 'Hit at −1 or less'], ['11 vs ace', 'Double at +1'], ['10 vs 10 or ace', 'Double at +4'], ['9 vs 2 / 7', 'Double at +1 / +3']]),
    H('Practice tools'), UL(['Count trainer shows the running and true count, the bet the ramp calls for, and any count play on your turn.', 'Quiz me hides the count: keep it in your head, then tap to check.', 'Count report logs your hands and compares what you did with flat betting and with the ramp.', 'The simulator plays 500,000 hands to show the long-run edge.']));
  else d.append(
    Q('Can I play more than one hand?', 'Yes. Tap as many open seats as you like, up to all five. Each seat is its own bet and its own hand.'),
    Q('Is insurance worth it?', 'No. It is a side bet that the hole card is a ten, with a 7.4% house edge. It covers all your seats at once.'),
    Q('Why did my 21 after a split only pay 1 to 1?', 'Only a two-card 21 on your original hand is a blackjack. After a split it is a normal 21.'),
    Q('What if someone walks away mid-hand?', 'After 25 seconds anyone can stand that hand so the table keeps moving.'),
    state.shoe.mode === 'shoe' ? Q('Can I count cards here?', 'Yes. This table deals one shoe down to the cut card (about 75%). Turn on the count trainer in the menu, and see the Counting tab.') : Q('Can I count cards here?', 'Not at this table: the shoe is reshuffled every hand. Open a table with “Shoe plays out” to practise counting.'),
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
    c.state.shoe.mode === 'shoe' ? h('div', { class: 'tog' }, h('span', null, 'Count trainer: Hi-Lo count, bet size and count plays'),
      h('button', { class: 'sw' + (counter ? ' on' : ''), 'aria-label': 'Toggle count trainer', on: { click: () => { counter = !counter; store.set('bj.count', counter); c.rerender(); } } })) : null,
    c.state.shoe.mode === 'shoe' && counter ? h('div', { class: 'tog' }, h('span', null, 'Quiz me: hide the count until I tap it'),
      h('button', { class: 'sw' + (quiz ? ' on' : ''), 'aria-label': 'Toggle count quiz', on: { click: () => { quiz = !quiz; store.set('bj.quiz', quiz); c.rerender(); } } })) : null,
    c.state.shoe.mode === 'shoe' ? h('button', { class: 'btn ghost', on: { click: () => c.openSheet({ type: 'custom', title: 'Count report', render: report }) } }, 'Count report & long-run simulator')
      : h('div', { class: 'note', style: 'text-align:left;padding:4px 2px' }, 'Counting tools are on tables opened with “Shoe plays out”.')],
  header, felt, hand, actions, guide, onState, guideTabs: [['basics', 'The game'], ['plays', 'Moves & strategy'], ['count', 'Counting'], ['faq', 'FAQ']],
});
