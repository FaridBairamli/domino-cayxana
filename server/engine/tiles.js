'use strict';

/**
 * Standard 28-tile double-six domino set (0-0 to 6-6) and tile helpers.
 */

function createDeck() {
  const tiles = [];
  let id = 0;
  for (let a = 0; a <= 6; a++) {
    for (let b = a; b <= 6; b++) {
      tiles.push({
        id: `t_${a}_${b}`,
        numId: id++,
        a,
        b,
        isDouble: a === b,
      });
    }
  }
  return tiles;
}

function shuffle(arr, rng = Math.random) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

function tilePips(tile) {
  return tile.a + tile.b;
}

/**
 * Calculate hand pip sum for end-of-round scoring.
 * In 101 mode: if a player has ONLY [0-0] left, it counts as 10 points.
 * Otherwise (and always in Telefon): normal pip sum (6-6 = 12, 0-0 with other tiles = 0).
 */
function handPoints(hand, mode = '101') {
  if (!hand || hand.length === 0) return 0;
  if (mode === '101' && hand.length === 1 && hand[0].a === 0 && hand[0].b === 0) {
    return 10;
  }
  let sum = 0;
  for (const t of hand) {
    sum += t.a + t.b;
  }
  return sum;
}

/**
 * Round up to the nearest multiple of 5 (Telefon end-of-round scoring).
 * Example: 0 -> 0, 8 -> 10, 10 -> 10, 11 -> 15.
 */
function roundUpTo5(n) {
  if (n <= 0) return 0;
  return Math.ceil(n / 5) * 5;
}

function canMatch(tile, value) {
  return tile.a === value || tile.b === value;
}

function otherSide(tile, matchedValue) {
  return tile.a === matchedValue ? tile.b : tile.a;
}

module.exports = {
  createDeck,
  shuffle,
  tilePips,
  handPoints,
  roundUpTo5,
  canMatch,
  otherSide,
};
