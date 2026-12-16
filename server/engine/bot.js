'use strict';

const { tilePips } = require('./tiles');

/**
 * Smart AI Bot for Domino 101 & Domino Telefon (All Fives).
 *
 * Strategy:
 * - Telefon mode:
 *   1. Immediately play any move that produces open-ends sum == 35 (instant match win!).
 *   2. Strongly prefer moves that score multiples of 5 (higher score = better).
 *   3. Avoid leaving easy 5-multiples when possible, and offload heavy tiles / doubles.
 * - 101 mode:
 *   1. Prefer offloading doubles and heavy pip tiles so we aren't caught with high points.
 *   2. Prefer leaving numbers we hold more copies of (keep control of the board).
 *   3. Avoid stranding [0-0] alone (which costs 10 pts in 101).
 */

function chooseBotAction(game, seat) {
  const validMoves = game.getValidMoves(seat);
  if (validMoves.length === 0) {
    if (game.canDrawFromBazar(seat)) {
      return { type: 'draw' };
    }
    return { type: 'pass' };
  }

  if (validMoves.length === 1) {
    return { type: 'play', tileId: validMoves[0].tileId, arm: validMoves[0].arm };
  }

  const hand = game.hands[seat] || [];
  // Count pip frequencies in our own hand (for board control)
  const pipFreq = [0, 0, 0, 0, 0, 0, 0];
  for (const t of hand) {
    pipFreq[t.a] += 1;
    if (t.b !== t.a) pipFreq[t.b] += 1;
  }

  let bestMove = validMoves[0];
  let bestScore = -Infinity;

  for (const move of validMoves) {
    const tile = hand.find((t) => t.id === move.tileId);
    let score = 0;

    if (game.mode === 'telefon') {
      const endsSum = game.board.previewEndsSum(tile, move.arm);
      if (endsSum === 35) {
        // Instant win!
        return { type: 'play', tileId: move.tileId, arm: move.arm };
      }
      if (endsSum > 0 && endsSum % 5 === 0) {
        score += endsSum * 10; // Strong priority for scoring multiples of 5
      }
      // Prefer offloading doubles & higher pips slightly
      score += tilePips(tile) * 0.6;
      if (tile.isDouble) score += 2.5;
    } else {
      // 101 mode strategy
      score += tilePips(tile) * 1.8;
      if (tile.isDouble) score += 6; // Offload doubles before getting stuck with them
      // Don't leave 0-0 as the sole last tile if avoidable
      if (hand.length === 2) {
        const remaining = hand.find((t) => t.id !== tile.id);
        if (remaining && remaining.a === 0 && remaining.b === 0) {
          score -= 8;
        }
      }
    }

    // Board control: favor leaving an open end value we still hold in hand
    const outVal = game.board.isEmpty()
      ? tile.b
      : tile.a === game.board.ends[move.arm].value
        ? tile.b
        : tile.a;
    score += (pipFreq[outVal] - 1) * 2.2;

    // Tiny tie-breaker randomness so bots feel natural
    score += Math.random() * 0.5;

    if (score > bestScore) {
      bestScore = score;
      bestMove = move;
    }
  }

  return { type: 'play', tileId: bestMove.tileId, arm: bestMove.arm };
}

module.exports = { chooseBotAction };
