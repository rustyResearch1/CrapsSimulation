// Hi-Lo card counting: the count, a bet ramp, and a short list of index plays. Pure, no I/O.
import { value, cardValue } from './blackjack.js';

/** Hi-Lo tag: 2-6 are +1, 7-9 are 0, tens and aces are -1. */
export const hiLo = (c) => ('23456'.includes(c[0]) ? 1 : 'TJQKA'.includes(c[0]) ? -1 : 0);
/** Running count divided by the decks still in the shoe (never less than half a deck). */
export const trueCount = (running, cardsLeft) => running / Math.max(0.5, cardsLeft / 52);

export const SPREADS = [4, 8, 12];
/** Bet ramp in units: 1 unit until the true count reaches +2, then two more units per point, capped at the spread. */
export function betUnits(tc, spread = 8) {
  const t = Math.floor(tc);
  return t < 2 ? 1 : Math.min(spread, 2 * (t - 1));
}
/** Rule of thumb: about -0.5% at a neutral shoe, and half a percent better for each point of true count. */
export const edgeAt = (tc) => -0.5 + 0.5 * tc;

/**
 * Index plays: where the count changes the basic-strategy move. Returns 'H' | 'S' | 'D' or null to keep basic strategy.
 * A short, well-known subset for a stand-on-17 shoe game. Hard totals only.
 */
export function deviation(hand, dealerUp, tc) {
  const { total, soft } = value(hand.cards), up = cardValue(dealerUp), two = hand.cards.length === 2 && !hand.splitAces, t = Math.floor(tc);
  if (soft) return null;
  if (hand.cards.length === 2 && cardValue(hand.cards[0]) === cardValue(hand.cards[1]) && total !== 20 && total !== 10) return null;   // pairs follow the split chart
  if (total === 16 && up === 10) return t >= 0 ? 'S' : null;
  if (total === 16 && up === 9) return t >= 5 ? 'S' : null;
  if (total === 15 && up === 10) return t >= 4 ? 'S' : null;
  if (total === 13 && up === 2) return t <= -1 ? 'H' : null;
  if (total === 12 && up === 2) return t >= 3 ? 'S' : null;
  if (total === 12 && up === 3) return t >= 2 ? 'S' : null;
  if (total === 12 && up === 4) return t < 0 ? 'H' : null;
  if (total === 12 && up === 5) return t < -2 ? 'H' : null;
  if (total === 12 && up === 6) return t < -1 ? 'H' : null;
  if (two && total === 11 && up === 11) return t >= 1 ? 'D' : null;
  if (two && total === 10 && up >= 10) return t >= 4 ? 'D' : null;
  if (two && total === 9 && up === 2) return t >= 1 ? 'D' : null;
  if (two && total === 9 && up === 7) return t >= 3 ? 'D' : null;
  return null;
}
/** Insurance becomes a good bet once the true count reaches +3. */
export const takeInsurance = (tc) => tc >= 3;
