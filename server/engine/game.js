'use strict';

const { createDeck, shuffle, handPoints, roundUpTo5, tilePips } = require('./tiles');
const { DominoBoard } = require('./board');

/**
 * Full Domino 101 & Telefon (All Fives) Match & Round State Machine.
 *
 * Supported configurations:
 *  - mode: '101' (target 101, 13-pt opening threshold, 0-0 alone = 10)
 *        | 'telefon' (target 365, finish round, 35-pt instant win, multiples of 5 auto-score,
 *                     end-of-round pips rounded UP to multiple of 5)
 *  - playerCount: 2, 3, or 4
 *  - teamMode: 'ffa' (2p, 3p, or 4p 1v1v1v1) | '2v2' (4p partners opposite: 0&2 vs 1&3)
 *  - bazar rule: draw 2 tiles at a time when no playable tile and bazar.length >= 3
 *                (leaving 2 closed in 2p, 1 closed in 3p, 0 in 4p).
 *  - pass rule: player must click Pass when no valid move & cannot draw.
 */

class DominoGame {
  constructor(options = {}) {
    this.mode = options.mode === 'telefon' ? 'telefon' : '101';
    this.playerCount = [2, 3, 4].includes(options.playerCount) ? options.playerCount : 4;
    this.teamMode = this.playerCount === 4 && options.teamMode === '2v2' ? '2v2' : 'ffa';
    this.targetScore = this.mode === 'telefon' ? 365 : 101;
    this.turnSeconds = options.turnSeconds !== undefined ? options.turnSeconds : 30;
    this.allowCheating = options.allowCheating !== undefined ? Boolean(options.allowCheating) : true;
    this.rng = options.rng || Math.random;

    // Players: [{ id, name, seat, team, isBot, avatar, ... }]
    this.players = (options.players || []).map((p, idx) => ({
      id: p.id,
      name: p.name || `Player ${idx + 1}`,
      seat: idx,
      team: this.teamMode === '2v2' ? idx % 2 : idx,
      isBot: Boolean(p.isBot),
      avatar: p.avatar || null,
      username: p.username || null,
      userId: p.userId || null,
    }));

    // Score tracking by sideId (team 0/1 in 2v2, or seat 0..N-1 in FFA)
    const sideCount = this.teamMode === '2v2' ? 2 : this.playerCount;
    this.scores = new Array(sideCount).fill(0);
    this.opened101 = new Array(sideCount).fill(false); // 13-point opening threshold in 101 mode

    // Per-match stats (for Account ELO & match history)
    this.stats = {
      highestTelefonMove: {}, // playerId -> max single-move telefon pts
      fishWins: {},           // playerId -> count
    };

    this.roundNumber = 0;
    this.phase = 'idle'; // 'idle' | 'playing' | 'round_end' | 'match_end'
    this.board = new DominoBoard(this.mode);
    this.hands = [];
    this.bazar = [];
    this.currentSeat = 0;
    this.consecutivePasses = 0;
    this.firstMoveRequiredTileId = null; // Round 1 forced starting tile (1-1 in 101, 2-3 in Telefon)
    this.lastRoundWinnerSeat = null;
    this.lastAction = null;
    this.lastRoundSummary = null;
    this.matchWinnerSide = null;
    this.instantWin35 = false;
    this.catchableCheatUid = null; // Only the immediately preceding cheat (before next player plays/passes) can be caught
  }

  getSideOfSeat(seat) {
    return this.teamMode === '2v2' ? seat % 2 : seat;
  }

  getSideSeats(side) {
    const seats = [];
    for (let s = 0; s < this.playerCount; s++) {
      if (this.getSideOfSeat(s) === side) seats.push(s);
    }
    return seats;
  }

  /**
   * Counter-clockwise seat progression: 0 -> 1 -> 2 -> 3 -> 0 (or 0 -> 1 -> 0 for 2p).
   */
  nextSeat(seat) {
    return (seat + 1) % this.playerCount;
  }

  startNextRound() {
    this.roundNumber += 1;
    this.phase = 'playing';
    this.board = new DominoBoard(this.mode);
    this.consecutivePasses = 0;
    this.lastAction = null;
    this.lastRoundSummary = null;
    this.firstMoveRequiredTileId = null;
    this.catchableCheatUid = null;

    const deck = shuffle(createDeck(), this.rng);
    this.hands = [];
    for (let s = 0; s < this.playerCount; s++) {
      this.hands.push(deck.slice(s * 7, (s + 1) * 7));
    }
    this.bazar = deck.slice(this.playerCount * 7);

    // Determine starting seat (and forced opening tile on Round 1)
    if (this.roundNumber === 1 || this.lastRoundWinnerSeat === null) {
      const starter = this._findRound1Starter();
      this.currentSeat = starter.seat;
      this.firstMoveRequiredTileId = starter.tileId;
    } else {
      this.currentSeat = this.lastRoundWinnerSeat;
      this.firstMoveRequiredTileId = null;
    }

    return {
      roundNumber: this.roundNumber,
      startingSeat: this.currentSeat,
      requiredTileId: this.firstMoveRequiredTileId,
    };
  }

  /**
   * Round 1 starter priority:
   * - 101: 1-1 -> 2-2 -> 3-3 -> 4-4 -> 5-5 -> 6-6 -> 0-0 -> highest pip tile.
   * - Telefon: 2-3 -> 1-4 -> 0-5 -> 5-5 -> 6-6 -> 4-4 -> 3-3 -> 2-2 -> 1-1 -> 0-0 -> highest pip tile.
   */
  _findRound1Starter() {
    const priority =
      this.mode === 'telefon'
        ? [
            't_2_3',
            't_1_4',
            't_0_5',
            't_5_5',
            't_6_6',
            't_4_4',
            't_3_3',
            't_2_2',
            't_1_1',
            't_0_0',
          ]
        : ['t_1_1', 't_2_2', 't_3_3', 't_4_4', 't_5_5', 't_6_6', 't_0_0'];

    for (const tid of priority) {
      for (let s = 0; s < this.playerCount; s++) {
        if (this.hands[s].some((t) => t.id === tid)) {
          return { seat: s, tileId: tid };
        }
      }
    }

    // Fallback: highest pip tile
    let bestSeat = 0;
    let bestTileId = this.hands[0][0].id;
    let bestPips = -1;
    for (let s = 0; s < this.playerCount; s++) {
      for (const t of this.hands[s]) {
        const p = tilePips(t);
        if (p > bestPips) {
          bestPips = p;
          bestSeat = s;
          bestTileId = t.id;
        }
      }
    }
    return { seat: bestSeat, tileId: bestTileId };
  }

  /**
   * Returns all valid moves [{ tileId, arm }] for a seat.
   */
  getValidMoves(seat) {
    if (this.phase !== 'playing' || seat !== this.currentSeat) return [];
    const hand = this.hands[seat] || [];
    const moves = [];
    for (const tile of hand) {
      if (this.board.isEmpty() && this.firstMoveRequiredTileId && tile.id !== this.firstMoveRequiredTileId) {
        continue;
      }
      const arms = this.board.getValidArms(tile);
      for (const arm of arms) {
        moves.push({ tileId: tile.id, arm });
      }
    }
    return moves;
  }

  /**
   * Can the current player draw 2 tiles from the bazar?
   * Allowed only if they have NO valid moves AND bazar has >= 3 tiles
   * (so 2 tiles remain closed in 2p, 1 tile remains closed in 3p).
   */
  canDrawFromBazar(seat) {
    if (this.phase !== 'playing' || seat !== this.currentSeat) return false;
    if (this.getValidMoves(seat).length > 0) return false;
    return this.bazar.length >= 3;
  }

  /**
   * Can the current player pass?
   * Allowed only if they have NO valid moves AND cannot draw from bazar.
   */
  canPass(seat) {
    if (this.phase !== 'playing' || seat !== this.currentSeat) return false;
    if (this.getValidMoves(seat).length > 0) return false;
    return this.bazar.length < 3;
  }

  /**
   * Draw 2 tiles from the bazar.
   */
  drawFromBazar(seat) {
    if (!this.canDrawFromBazar(seat)) {
      throw new Error('Cannot draw from bazar right now');
    }
    const drawn = this.bazar.splice(0, 2);
    this.hands[seat].push(...drawn);
    this.lastAction = {
      type: 'draw',
      seat,
      count: drawn.length,
      bazarRemaining: this.bazar.length,
    };
    return { drawn, bazarRemaining: this.bazar.length };
  }

  /**
   * Place a tile on the board.
   */
  playTile(seat, tileId, arm) {
    if (this.phase !== 'playing') throw new Error('Round is not active');
    if (seat !== this.currentSeat) throw new Error('Not your turn');

    const hand = this.hands[seat];
    const idx = hand.findIndex((t) => t.id === tileId);
    if (idx === -1) throw new Error('Tile not in hand');
    const tile = hand[idx];

    if (this.board.isEmpty() && this.firstMoveRequiredTileId && tile.id !== this.firstMoveRequiredTileId) {
      throw new Error('Must start Round 1 with the required opening tile');
    }

    const chosenArm = this.board.isEmpty() ? 'root' : arm;
    const validArms = this.board.getValidArms(tile);
    const isCheatAttempt = !this.board.isEmpty() && !validArms.includes(chosenArm);
    if (isCheatAttempt && !this.allowCheating) {
      throw new Error(`Cannot place ${tile.a}-${tile.b} on ${chosenArm}`);
    }
    if (!this.board.isEmpty() && !this.board.ends[chosenArm]) {
      throw new Error(`Invalid arm: ${chosenArm}`);
    }

    // Remove tile from hand & place on board
    hand.splice(idx, 1);
    const result = this.board.place(tile, chosenArm, {
      allowCheat: this.allowCheating,
      seat,
    });
    this.consecutivePasses = 0;
    this.firstMoveRequiredTileId = null;
    // Previous player's cheat window closes as soon as the next player plays a tile!
    this.catchableCheatUid = result.isCheat ? result.node.uid : null;

    const side = this.getSideOfSeat(seat);
    let telefonScored = 0;
    let instantWin = false;

    if (this.mode === 'telefon' && result.telefonPoints > 0) {
      telefonScored = result.telefonPoints;
      this.scores[side] += telefonScored;

      // Track highest single-move Telefon score for player stats
      const pid = this.players[seat]?.id;
      if (pid) {
        this.stats.highestTelefonMove[pid] = Math.max(
          this.stats.highestTelefonMove[pid] || 0,
          telefonScored
        );
      }

      // Azerbaijani Telefon special rule: open ends sum == 35 -> INSTANT MATCH WIN!
      if (result.endsSum === 35) {
        instantWin = true;
        this.instantWin35 = true;
      }
    }

    this.lastAction = {
      type: 'play',
      seat,
      tile,
      arm: chosenArm,
      openedSpinner: result.openedSpinner,
      endsSum: result.endsSum,
      telefonPoints: telefonScored,
      instantWin,
      isCheat: result.isCheat,
    };

    if (instantWin) {
      this._finishMatchInstant35(seat, side);
      return { ...this.lastAction, roundEnded: true, matchEnded: true };
    }

    // Did player empty their hand?
    if (hand.length === 0) {
      this._finishRoundDomino(seat);
      return {
        ...this.lastAction,
        roundEnded: true,
        matchEnded: this.phase === 'match_end',
      };
    }

    // Advance turn counter-clockwise
    this.currentSeat = this.nextSeat(seat);
    return { ...this.lastAction, roundEnded: false, matchEnded: false };
  }

  /**
   * Pass turn (when no valid moves and cannot draw from bazar).
   */
  passTurn(seat) {
    if (!this.canPass(seat)) {
      throw new Error('Cannot pass right now');
    }
    this.consecutivePasses += 1;
    // Passing also ends the next player's turn, closing any previous cheat catch window
    this.catchableCheatUid = null;
    this.lastAction = { type: 'pass', seat };

    // If all players passed consecutively -> Fish ("Balıq" / Blocked game)
    if (this.consecutivePasses >= this.playerCount) {
      this._finishRoundFish();
      return {
        ...this.lastAction,
        fish: true,
        roundEnded: true,
        matchEnded: this.phase === 'match_end',
      };
    }

    this.currentSeat = this.nextSeat(seat);
    return { ...this.lastAction, fish: false, roundEnded: false, matchEnded: false };
  }

  /**
   * Accuse / Catch a cheater on the board.
   * - Only catchable if the cheat was just played and the next player has NOT yet played or passed.
   * - Any opponent (other side) can catch it by selecting that tile (`nodeUid`).
   * - If caught: cheater's side loses 25 pts (clamped at 0), catcher's side gains 25 pts,
   *   the cheat tile is returned to the cheater's hand, and turn returns to the cheater to play properly.
   * - If false accusation (or window already closed): accuser's side loses 10 pts (clamped at 0).
   */
  catchCheat(accuserSeat, nodeUid = null) {
    if (!this.allowCheating) throw new Error('Cheating is disabled in this room');
    if (this.phase !== 'playing') throw new Error('Round is not active');

    const accuserSide = this.getSideOfSeat(accuserSeat);
    const activeNode =
      this.catchableCheatUid !== null
        ? this.board.nodes.find((n) => n.uid === this.catchableCheatUid)
        : null;

    const isMatch =
      activeNode &&
      activeNode.isCheat &&
      !activeNode.caught &&
      activeNode.cheaterSeat !== null &&
      this.getSideOfSeat(activeNode.cheaterSeat) !== accuserSide &&
      (nodeUid === null || nodeUid === undefined || Number(nodeUid) === activeNode.uid);

    if (!isMatch) {
      // False accusation (or next player already played) -> -10 pts penalty (can go negative)
      this.scores[accuserSide] -= 10;
      this.lastAction = {
        type: 'catch_false',
        accuserSeat,
        penalty: 10,
      };
      return this.lastAction;
    }

    const cheaterSeat = activeNode.cheaterSeat;
    const cheaterSide = this.getSideOfSeat(cheaterSeat);
    const res = this.board.markCheatCaught(activeNode.uid);
    this.catchableCheatUid = null;
    if (res && res.reverted) {
      this.hands[cheaterSeat].push(res.tile);
      // Return turn to the cheater so they must play legally now
      this.currentSeat = cheaterSeat;
    }

    const penalty = 25;
    this.scores[cheaterSide] -= penalty;

    this.lastAction = {
      type: 'catch_success',
      accuserSeat,
      cheaterSeat,
      tile: activeNode.tile,
      reverted: Boolean(res && res.reverted),
      penalty,
    };
    return this.lastAction;
  }

  _finishMatchInstant35(seat, side) {
    this.matchWinnerSide = side;
    this.lastRoundWinnerSeat = seat;
    this.phase = 'match_end';
    this.lastRoundSummary = {
      reason: 'instant_35',
      winnerSeat: seat,
      winnerSide: side,
      pointsAwarded: 35,
      rawPoints: 35,
      forgivenUnder13: false,
      handsRevealed: this._revealHands(),
      scores: this.scores.slice(),
    };
  }

  _finishRoundDomino(winnerSeat) {
    const winnerSide = this.getSideOfSeat(winnerSeat);
    this.lastRoundWinnerSeat = winnerSeat;

    // Sum losing side(s)' remaining pips
    let rawPoints = 0;
    for (let s = 0; s < this.playerCount; s++) {
      if (this.getSideOfSeat(s) !== winnerSide) {
        rawPoints += handPoints(this.hands[s], this.mode);
      }
    }

    const { pointsAwarded, forgivenUnder13 } = this._applyRoundEndPoints(winnerSide, rawPoints);

    this.lastRoundSummary = {
      reason: 'domino',
      winnerSeat,
      winnerSide,
      rawPoints,
      pointsAwarded,
      forgivenUnder13,
      handsRevealed: this._revealHands(),
      scores: this.scores.slice(),
    };

    this._checkMatchEnd();
  }

  _finishRoundFish() {
    // Calculate total remaining pips per side
    const sideCount = this.scores.length;
    const sidePips = new Array(sideCount).fill(0);
    for (let s = 0; s < this.playerCount; s++) {
      sidePips[this.getSideOfSeat(s)] += handPoints(this.hands[s], this.mode);
    }

    const minPips = Math.min(...sidePips);
    const lowestSides = [];
    for (let side = 0; side < sideCount; side++) {
      if (sidePips[side] === minPips) lowestSides.push(side);
    }

    // Tie on Fish -> 0 points awarded
    if (lowestSides.length > 1) {
      this.lastRoundSummary = {
        reason: 'fish_tie',
        winnerSeat: null,
        winnerSide: null,
        sidePips,
        rawPoints: 0,
        pointsAwarded: 0,
        forgivenUnder13: false,
        handsRevealed: this._revealHands(),
        scores: this.scores.slice(),
      };
      this.phase = 'round_end';
      return;
    }

    const winnerSide = lowestSides[0];
    const winnerSeats = this.getSideSeats(winnerSide);
    // Pick the teammate with the fewest pips to start next round
    let winnerSeat = winnerSeats[0];
    let bestSeatPips = Infinity;
    for (const s of winnerSeats) {
      const p = handPoints(this.hands[s], this.mode);
      if (p < bestSeatPips) {
        bestSeatPips = p;
        winnerSeat = s;
      }
    }
    this.lastRoundWinnerSeat = winnerSeat;

    // Track Fish win stat
    for (const s of winnerSeats) {
      const pid = this.players[s]?.id;
      if (pid) {
        this.stats.fishWins[pid] = (this.stats.fishWins[pid] || 0) + 1;
      }
    }

    // Option A (101 & Telefon): winner gets sum of losing side(s)' remaining pips
    let rawPoints = 0;
    for (let side = 0; side < sideCount; side++) {
      if (side !== winnerSide) rawPoints += sidePips[side];
    }

    const { pointsAwarded, forgivenUnder13 } = this._applyRoundEndPoints(winnerSide, rawPoints);

    this.lastRoundSummary = {
      reason: 'fish',
      winnerSeat,
      winnerSide,
      sidePips,
      rawPoints,
      pointsAwarded,
      forgivenUnder13,
      handsRevealed: this._revealHands(),
      scores: this.scores.slice(),
    };

    this._checkMatchEnd();
  }

  _applyRoundEndPoints(winnerSide, rawPoints) {
    let pointsAwarded = rawPoints;
    let forgivenUnder13 = false;

    if (this.mode === 'telefon') {
      // Round UP to nearest multiple of 5
      pointsAwarded = roundUpTo5(rawPoints);
      this.scores[winnerSide] += pointsAwarded;
    } else {
      // 101 mode: 13-point opening threshold ("saya düşmək")
      if (!this.opened101[winnerSide]) {
        if (rawPoints >= 13) {
          this.opened101[winnerSide] = true;
          this.scores[winnerSide] += rawPoints;
        } else {
          pointsAwarded = 0;
          forgivenUnder13 = true;
        }
      } else {
        this.scores[winnerSide] += rawPoints;
      }
    }

    return { pointsAwarded, forgivenUnder13 };
  }

  _checkMatchEnd() {
    // Find highest score >= targetScore (in Telefon, round finishes first before checking!)
    let bestSide = null;
    let bestScore = -1;
    for (let side = 0; side < this.scores.length; side++) {
      if (this.scores[side] >= this.targetScore && this.scores[side] > bestScore) {
        bestScore = this.scores[side];
        bestSide = side;
      }
    }

    if (bestSide !== null) {
      this.matchWinnerSide = bestSide;
      this.phase = 'match_end';
    } else {
      this.phase = 'round_end';
    }
  }

  _revealHands() {
    return this.hands.map((hand, seat) => ({
      seat,
      tiles: hand.slice(),
      points: handPoints(hand, this.mode),
    }));
  }

  /**
   * Build a viewer-safe snapshot of the game state (hiding other players' hands during play).
   */
  getStateForSeat(viewerSeat) {
    const isRevealed = this.phase === 'round_end' || this.phase === 'match_end';
    const validMoves = viewerSeat !== null && viewerSeat !== undefined ? this.getValidMoves(viewerSeat) : [];

    return {
      mode: this.mode,
      playerCount: this.playerCount,
      teamMode: this.teamMode,
      targetScore: this.targetScore,
      turnSeconds: this.turnSeconds,
      allowCheating: this.allowCheating,
      roundNumber: this.roundNumber,
      phase: this.phase,
      currentSeat: this.currentSeat,
      scores: this.scores.slice(),
      opened101: this.opened101.slice(),
      bazarCount: this.bazar.length,
      bazarDrawable: this.bazar.length >= 3,
      firstMoveRequiredTileId: this.board.isEmpty() ? this.firstMoveRequiredTileId : null,
      board: this.board.serialize(),
      players: this.players.map((p, s) => ({
        id: p.id,
        name: p.name,
        seat: s,
        team: p.team,
        isBot: p.isBot,
        avatar: p.avatar,
        username: p.username,
        tileCount: this.hands[s] ? this.hands[s].length : 0,
        hand:
          s === viewerSeat || isRevealed
            ? (this.hands[s] || []).slice()
            : null,
      })),
      validMoves,
      canDraw: viewerSeat !== null && viewerSeat !== undefined ? this.canDrawFromBazar(viewerSeat) : false,
      canPass: viewerSeat !== null && viewerSeat !== undefined ? this.canPass(viewerSeat) : false,
      lastAction: this.lastAction,
      lastRoundSummary: this.lastRoundSummary,
      matchWinnerSide: this.matchWinnerSide,
      instantWin35: this.instantWin35,
    };
  }
}

module.exports = { DominoGame };
