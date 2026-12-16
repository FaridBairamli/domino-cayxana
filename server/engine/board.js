'use strict';

const { canMatch, otherSide } = require('./tiles');

/**
 * Domino Board State & Logic for both 101 and Telefon (All Fives) modes.
 *
 * Telefon Spinner Rule (Azerbaijani Çayxana):
 * - Not the first double placed, but the FIRST double whose BOTH opposite
 *   main sides are filled becomes the Spinner ("Telefon" / əsas qoşa).
 * - Once a double becomes the Spinner, its perpendicular arms ('up' and 'down')
 *   open for play. Only one Spinner exists per round.
 */

class DominoBoard {
  constructor(mode = '101') {
    this.mode = mode; // '101' | 'telefon'
    this.nodes = [];
    this.ends = {}; // arm -> { arm, nodeUid, value, isDoubleEnd, isEmptySpinnerArm }
    this.spinnerUid = null;
    this.nextUid = 0;
  }

  isEmpty() {
    return this.nodes.length === 0;
  }

  /**
   * Returns list of valid arm names where `tile` can be placed.
   * On an empty board, returns ['root'].
   */
  getValidArms(tile) {
    if (this.isEmpty()) return ['root'];
    const valid = [];
    for (const arm of ['left', 'right', 'up', 'down']) {
      const end = this.ends[arm];
      if (!end) continue;
      if (canMatch(tile, end.value)) {
        valid.push(arm);
      }
    }
    return valid;
  }

  /**
   * Compute the sum of all open ends (used for Telefon scoring).
   */
  getOpenEndsSum() {
    if (this.nodes.length === 0) return 0;
    if (this.nodes.length === 1) {
      const t = this.nodes[0].tile;
      return t.a + t.b;
    }
    let sum = 0;
    for (const end of Object.values(this.ends)) {
      if (end.isEmptySpinnerArm) continue;
      sum += end.isDoubleEnd ? end.value * 2 : end.value;
    }
    return sum;
  }

  /**
   * Preview what the open ends sum would be if `tile` were placed on `arm`,
   * without mutating the board.
   */
  previewEndsSum(tile, arm) {
    const clone = this.clone();
    clone.place(tile, arm);
    return clone.getOpenEndsSum();
  }

  /**
   * Place a tile onto the board at `arm` ('root' | 'left' | 'right' | 'up' | 'down').
   * If `allowCheat` is true and the tile does not match `targetEnd.value`, places it
   * anyway and flags `isCheat: true` so opponents can catch and penalize the cheater.
   * Returns { node, openedSpinner, endsSum, telefonPoints, isCheat }.
   */
  place(tile, arm, options = {}) {
    const allowCheat = Boolean(options.allowCheat);
    const seat = options.seat !== undefined ? options.seat : null;
    let openedSpinner = false;

    if (this.isEmpty()) {
      if (arm && arm !== 'root' && arm !== 'left' && arm !== 'right') {
        throw new Error('First tile must be placed at root');
      }
      const node = {
        uid: this.nextUid++,
        tile: { ...tile },
        parentUid: null,
        arm: 'root',
        inVal: tile.a,
        outVal: tile.b,
        attachedSides: 0,
        isSpinner: false,
        isCheat: false,
        caught: false,
        cheaterSeat: null,
        expectedVal: null,
      };
      this.nodes.push(node);
      this.ends = {
        left: {
          arm: 'left',
          nodeUid: node.uid,
          value: tile.a,
          isDoubleEnd: tile.isDouble,
          isEmptySpinnerArm: false,
        },
        right: {
          arm: 'right',
          nodeUid: node.uid,
          value: tile.b,
          isDoubleEnd: tile.isDouble,
          isEmptySpinnerArm: false,
        },
      };
      const endsSum = this.getOpenEndsSum();
      const telefonPoints = this.mode === 'telefon' && endsSum > 0 && endsSum % 5 === 0 ? endsSum : 0;
      return { node, openedSpinner, endsSum, telefonPoints, isCheat: false };
    }

    const targetEnd = this.ends[arm];
    if (!targetEnd) {
      throw new Error(`Invalid placement arm: ${arm}`);
    }

    const matches = canMatch(tile, targetEnd.value);
    if (!matches && !allowCheat) {
      throw new Error(`Tile ${tile.a}-${tile.b} does not match ${arm} end (${targetEnd.value})`);
    }

    const isCheat = !matches;
    const parentNode = this.nodes.find((n) => n.uid === targetEnd.nodeUid);
    if (!parentNode) {
      throw new Error(`Parent node ${targetEnd.nodeUid} not found on board`);
    }
    const inVal = matches ? targetEnd.value : tile.a;
    const outVal = matches ? otherSide(tile, inVal) : tile.b;

    const node = {
      uid: this.nextUid++,
      tile: { ...tile },
      parentUid: parentNode.uid,
      arm,
      inVal,
      outVal,
      attachedSides: 1,
      isSpinner: false,
      isCheat,
      caught: false,
      cheaterSeat: isCheat ? seat : null,
      expectedVal: targetEnd.value,
      prevEndSnapshot: { ...targetEnd },
    };
    this.nodes.push(node);

    // Update parent's attachedSides only when attaching along its main axis (not empty spinner up/down)
    if (!targetEnd.isEmptySpinnerArm) {
      parentNode.attachedSides += 1;

      // Azerbaijani Telefon Spinner Rule:
      // The FIRST double whose BOTH opposite main sides are filled becomes the Spinner.
      if (
        this.mode === 'telefon' &&
        this.spinnerUid === null &&
        parentNode.tile.isDouble &&
        parentNode.attachedSides >= 2
      ) {
        parentNode.isSpinner = true;
        this.spinnerUid = parentNode.uid;
        openedSpinner = true;
        this.ends.up = {
          arm: 'up',
          nodeUid: parentNode.uid,
          value: parentNode.tile.a,
          isDoubleEnd: false,
          isEmptySpinnerArm: true,
        };
        this.ends.down = {
          arm: 'down',
          nodeUid: parentNode.uid,
          value: parentNode.tile.a,
          isDoubleEnd: false,
          isEmptySpinnerArm: true,
        };
      }
    }

    // Update this arm's open end to the newly placed tile
    this.ends[arm] = {
      arm,
      nodeUid: node.uid,
      value: outVal,
      isDoubleEnd: tile.isDouble,
      isEmptySpinnerArm: false,
    };

    const endsSum = this.getOpenEndsSum();
    const telefonPoints = this.mode === 'telefon' && endsSum > 0 && endsSum % 5 === 0 ? endsSum : 0;
    return { node, openedSpinner, endsSum, telefonPoints, isCheat };
  }

  /**
   * Revert a caught cheat node if it is still the tip of its arm (returns the tile),
   * or mark it caught in-place if newer tiles were already placed on top of it.
   */
  markCheatCaught(nodeUid) {
    const node = this.nodes.find((n) => n.uid === nodeUid);
    if (!node || !node.isCheat || node.caught) return null;
    node.caught = true;

    const currentEnd = this.ends[node.arm];
    if (currentEnd && currentEnd.nodeUid === node.uid && node.prevEndSnapshot) {
      // Pop from board & restore previous arm end
      const idx = this.nodes.indexOf(node);
      this.nodes.splice(idx, 1);
      this.ends[node.arm] = { ...node.prevEndSnapshot };
      const parent = this.nodes.find((n) => n.uid === node.parentUid);
      if (parent && !node.prevEndSnapshot.isEmptySpinnerArm) {
        parent.attachedSides = Math.max(0, parent.attachedSides - 1);
      }
      return { reverted: true, tile: node.tile, node };
    }
    return { reverted: false, tile: node.tile, node };
  }

  clone() {
    const b = new DominoBoard(this.mode);
    b.nodes = this.nodes.map((n) => ({ ...n, tile: { ...n.tile } }));
    b.ends = {};
    for (const [k, v] of Object.entries(this.ends)) {
      b.ends[k] = { ...v };
    }
    b.spinnerUid = this.spinnerUid;
    b.nextUid = this.nextUid;
    return b;
  }

  serialize() {
    return {
      mode: this.mode,
      nodes: this.nodes,
      ends: this.ends,
      spinnerUid: this.spinnerUid,
      endsSum: this.getOpenEndsSum(),
    };
  }
}

module.exports = { DominoBoard };
