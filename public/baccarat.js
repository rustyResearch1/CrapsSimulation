// Baccarat client: Player and Banker card zones under the dealer, betting boxes, bead road.
import { start, G, shoeBits } from '/cardgame.js';
import { total, BETS } from '/shared/baccarat.js';

const sum = (b) => Object.values(b || {}).reduce((s, v) => s + v, 0);
const BOX = [['player', 'PLAYER', 'pays 1 to 1', 'p'], ['tie', 'TIE', '8 to 1', 't'], ['banker', 'BANKER', '0.95 to 1', 'b']];
const PAIRS = [['ppair', 'P PAIR', '11 to 1', 'p'], ['bpair', 'B PAIR', '11 to 1', 'b']];
const LONG = [['panda8', 'PANDA 8', 'Player 3-card 8 · 25 to 1', 'p'], ['dragon7', 'DRAGON 7', 'Banker 3-card 7 · 40 to 1', 'b']];

function cardsOf(s) {
  const L = s.last; if (!L) return [];
  const out = [], add = (side, i, q) => { const c = L[side][i]; if (c) out.push({ c, q, key: `${s.code}:${L.n}:${side[0]}${i}` }); };
  add('player', 0, 1); add('banker', 0, 2); add('player', 1, 3); add('banker', 1, 4); add('player', 2, 5); add('banker', 2, 6);
  return out;
}

function felt(c) {
  const s = c.state, L = s.last, cards = cardsOf(s), done = c.revealed;
  const zone = (side, cls) => {
    const mine = cards.filter((x) => x.key.split(':')[2][0] === side[0]), down = mine.filter(c.landed);
    return h('div', { class: `bz ${cls}` + (done && L && L.winner === side ? ' winner' : '') }, h('h4', null, side.toUpperCase()),
      h('div', { class: 'zone' }, h('div', { class: 'cardsRow' }, mine.map((x, i) => c.cardEl(x, { side: i === 2 }))),
        h('div', { class: 'total' + (done && L && L.winner === side ? ' good' : ''), style: down.length ? '' : 'visibility:hidden' }, down.length ? String(total(down.map((x) => x.c))) : '0')));
  };
  const flash = done && L && c.sinceReveal < 1800 ? L : null;
  const hit = (key) => flash && (key === flash.winner || (key === 'ppair' && flash.pPair) || (key === 'bpair' && flash.bPair) || (key === 'dragon7' && flash.dragon) || (key === 'panda8' && flash.panda));
  const box = ([key, name, pays, cls]) => {
    const my = (c.meView.bets || {})[key] || 0, others = c.view.players.reduce((t, p) => t + (p.id === c.myId ? 0 : (p.bets || {})[key] || 0), 0);
    return h('button', { class: `bb ${cls}` + (hit(key) ? ' won' : ''), on: { click: () => (done ? c.bet(key) : toast('Wait for the cards')) } },
      h('span', { class: 't' }, name), h('span', { class: 's' }, pays), others ? h('span', { class: 'oth' }, money(others)) : null, my ? h('span', { class: 'badge' }, money(my)) : null);
  };
  const beads = (done ? s.history : s.history.slice(1)).slice(0, 60).reverse();
  return [...shoeBits(s), h('div', { class: 'dealerTag', style: 'margin-top:6px' }, 'DEALER'),
    h('div', { class: 'bacTop' }, zone('player', 'p'), zone('banker', 'b')),
    h('div', { class: 'bacBets' }, BOX.map(box)), h('div', { class: 'bacBets two' }, PAIRS.map(box)), h('div', { class: 'bacBets two' }, LONG.map(box)),
    h('div', { class: 'road', 'aria-label': 'Results so far' }, beads.map((w) => h('i', { class: w }, w)))];
}

function actions(c) {
  const s = c.state, me = c.me, any = s.players.some((p) => sum(p.bets) > 0);
  return { chips: true, buttons: [
    { text: 'Clear', do: () => c.send({ t: 'clear' }), disabled: !sum(me.bets) },
    { text: 'Rebet', do: () => c.send({ t: 'repeat' }), disabled: !me.canRepeat || !c.revealed },
    { text: !c.revealed ? 'Dealing…' : any ? 'DEAL' : 'Bet to deal', do: () => c.send({ t: 'deal' }), cls: 'primary', disabled: !any || !c.revealed }] };
}

function header(c) {
  const s = c.state, L = s.last, res = c.revealed && L ? L.results[c.myId] : null;
  if (!c.revealed) return { phase: [h('b', null, 'No more bets')], call: 'Dealing…' };
  return { phase: [h('b', null, 'Place your bets'), ` · coup ${s.n + 1}`], call: L ? L.call + (L.pPair || L.bPair ? ` · ${L.pPair && L.bPair ? 'both pairs' : L.pPair ? 'Player pair' : 'Banker pair'}` : '') : 'Welcome to the table',
    mine: res ? (res.net > 0 ? `You won ${money(res.net)}` : res.net < 0 ? `You lost ${money(-res.net)}` : 'Push: your bet comes back') : '', mineClass: res ? (res.net > 0 ? 'pos' : res.net < 0 ? 'neg' : '') : '' };
}

function guide(tab) {
  const { T, P, H, UL, Q } = G, d = h('div', { class: 'guide' });
  if (tab === 'basics') d.append(
    H('The goal'), P('Two hands are dealt: Player and Banker. You bet on which one will finish closer to 9. That is the whole game: you never decide how the cards are drawn.'),
    H('What the cards are worth'), T([['Ace', '1'], ['2 to 9', 'Their number'], ['10, J, Q, K', '0']]),
    P('Add the cards and keep only the last digit. 7 + 8 = 15 counts as 5. 6 + 4 = 10 counts as 0. A hand can never go bust.'),
    H('How a coup plays'), UL(['Both sides get two cards.', 'If either side has 8 or 9, that is a natural. No more cards: the higher hand wins.', 'Otherwise Player goes first: draws a third card on 0 to 5, stands on 6 or 7.', 'Then Banker draws or stands by a fixed chart (next tab).', 'Closest to 9 wins. Equal totals are a tie.']),
    H('Reading the table'), UL(['The third card is laid sideways, as at a real table.', 'The winning side lights up gold.', 'The dots at the bottom record past coups: blue Player, red Banker, green Tie.']));
  else if (tab === 'draw') d.append(
    H('Player'), T([['Total 0 to 5', 'Draws a third card'], ['Total 6 or 7', 'Stands'], ['Total 8 or 9', 'Natural: no more cards for anyone']]),
    H('Banker, if Player stood'), T([['Total 0 to 5', 'Draws'], ['Total 6 or 7', 'Stands']]),
    H('Banker, if Player drew a third card'), T([['Banker has', 'Banker draws when Player’s third card was'], ['0, 1 or 2', 'Anything'], ['3', 'Anything except an 8'], ['4', '2, 3, 4, 5, 6 or 7'], ['5', '4, 5, 6 or 7'], ['6', '6 or 7'], ['7', 'Never: Banker stands']]),
    P('You do not need to memorise this. The dealer follows it automatically, and it is why Banker wins slightly more often.'));
  else if (tab === 'bets') d.append(
    H('Main bets'), T([['Bet', 'Pays', 'House edge'], ['Banker', '0.95 to 1', '1.06%'], ['Player', '1 to 1', '1.24%'], ['Tie', '8 to 1', '14.36%']]),
    P('Banker wins a little more often, so wins pay 19 to 20: the 5% commission. A tie returns Player and Banker bets.'),
    H('Side bets'), T([['Bet', 'Wins when', 'Pays', 'House edge'], ['Dragon 7', 'Banker wins with a three-card total of 7', '40 to 1', '7.61%'], ['Panda 8', 'Player wins with a three-card total of 8', '25 to 1', '10.19%'], ['Player pair', 'Player’s first two cards match in rank', '11 to 1', '10.36%'], ['Banker pair', 'Banker’s first two cards match in rank', '11 to 1', '10.36%']]),
    P('Dragon 7 hits about once in 44 coups and Panda 8 about once in 29. They are the fun long shots, and they cost several times more per dollar than Banker or Player.'),
    P('Here Dragon 7 is only a side bet: a Banker win with a three-card 7 still pays your Banker bet as usual.'),
    P('All bets are for one coup: they are settled and cleared on every deal.'));
  else d.append(
    Q('Which bet is best?', 'Banker, by a hair. Player is close behind. Tie, the pairs, Dragon 7 and Panda 8 cost roughly six to twelve times as much per dollar.'),
    Q('Why is it called Dragon 7?', 'It comes from the commission-free version of the game, where a Banker win with a three-card 7 is the one hand that does not pay. The side bet lets you bet on exactly that hand.'),
    Q('Do the dots predict anything?', 'No. The road is only a record of past coups, and the shuffle is verifiable.'),
    Q('Who deals?', 'Anyone at the table can tap Deal once at least one bet is down.'),
    Q('Out of chips?', 'Menu → Add chips. It is free, any amount up to $5,000 at a time.'),
    Q('How do I know the shuffle is honest?', 'Menu → Provably fair. The shoe comes from a seed committed before the deal, and you can re-check every card.'));
  return d;
}

start({
  game: 'baccarat', title: 'Baccarat', noun: 'coup', feltClass: 'bac', gap: 720,
  cardsOf, felt, actions, header, guide, guideTabs: [['basics', 'The game'], ['draw', 'Third card'], ['bets', 'Bets & side bets'], ['faq', 'FAQ']],
  resultFor: (s, id) => (s.last ? s.last.results[id] || null : null),
  onTable: (p) => sum(p.bets),
  isTurn: () => false,
  hand: () => [h('div', { class: 'note', style: 'margin-top:10px' }, 'Closest to 9 wins. Tens and faces count 0. Tap a box to bet; tap Guide for the rules and side bets.')],
  betLines: (p) => { const e = Object.entries(p.bets || {}); return e.length ? e.map(([k, v]) => `${BETS[k].name}: ${money(v)}`) : ['No bets down']; },
});
