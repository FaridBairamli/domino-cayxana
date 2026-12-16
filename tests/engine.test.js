'use strict';

const assert = require('assert');
const { createDeck, handPoints, roundUpTo5 } = require('../server/engine/tiles');
const { DominoBoard } = require('../server/engine/board');
const { DominoGame } = require('../server/engine/game');
const { chooseBotAction } = require('../server/engine/bot');

function t(a, b) {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return { id: `t_${lo}_${hi}`, a: lo, b: hi, isDouble: lo === hi };
}

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log('Running Domino Engine Tests...');

test('1. Deck has 28 unique tiles & special 0-0 / roundUpTo5 scoring works', () => {
  const deck = createDeck();
  assert.strictEqual(deck.length, 28);
  assert.strictEqual(new Set(deck.map((x) => x.id)).size, 28);

  // 101 mode: 0-0 alone = 10, 0-0 with another tile = normal, 6-6 = 12
  assert.strictEqual(handPoints([t(0, 0)], '101'), 10);
  assert.strictEqual(handPoints([t(0, 0), t(1, 2)], '101'), 3);
  assert.strictEqual(handPoints([t(6, 6)], '101'), 12);

  // Telefon mode: 0-0 alone = 0
  assert.strictEqual(handPoints([t(0, 0)], 'telefon'), 0);

  // Round UP to nearest 5
  assert.strictEqual(roundUpTo5(0), 0);
  assert.strictEqual(roundUpTo5(8), 10);
  assert.strictEqual(roundUpTo5(10), 10);
  assert.strictEqual(roundUpTo5(11), 15);
  assert.strictEqual(roundUpTo5(1), 5);
});

test('2. Telefon Azerbaijani Spinner rule: FIRST double with BOTH sides filled becomes Spinner', () => {
  const board = new DominoBoard('telefon');

  // Start with 2-3 -> sum = 5 (+5)
  let r = board.place(t(2, 3), 'root');
  assert.strictEqual(r.endsSum, 5);
  assert.strictEqual(r.telefonPoints, 5);
  assert.strictEqual(board.spinnerUid, null);

  // Place 3-3 on right -> double placed, but only 1 side filled (NOT spinner yet!)
  // Ends: left=2, right=3-3 (counts as 6) -> sum = 8
  r = board.place(t(3, 3), 'right');
  assert.strictEqual(r.openedSpinner, false);
  assert.strictEqual(board.spinnerUid, null);
  assert.strictEqual(r.endsSum, 8);
  assert.strictEqual(board.ends.up, undefined);

  // Place 2-2 on left -> 2nd double placed, still only 1 side filled
  // Ends: left=2-2 (4), right=3-3 (6) -> sum = 10 (+10!)
  r = board.place(t(2, 2), 'left');
  assert.strictEqual(r.openedSpinner, false);
  assert.strictEqual(r.endsSum, 10);
  assert.strictEqual(r.telefonPoints, 10);

  // Now fill the OTHER side of 2-2 (the 2nd double placed!) with 2-4 -> 2-2 becomes THE Spinner!
  r = board.place(t(2, 4), 'left');
  assert.strictEqual(r.openedSpinner, true);
  assert.strictEqual(board.spinnerUid, 2); // uid of 2-2, NOT 3-3!
  assert.ok(board.ends.up && board.ends.down);
  assert.strictEqual(board.ends.up.value, 2);
  assert.strictEqual(board.ends.down.value, 2);
  // Open ends: left=4, right=3-3 (6), up/down empty (0) -> sum = 10 (+10!)
  assert.strictEqual(r.endsSum, 10);
  assert.strictEqual(r.telefonPoints, 10);

  // Filling the other side of 3-3 later does NOT create a second spinner
  r = board.place(t(3, 5), 'right');
  assert.strictEqual(r.openedSpinner, false);
  assert.strictEqual(board.spinnerUid, 2);
  // Ends: left=4, right=5 -> sum = 9
  assert.strictEqual(r.endsSum, 9);

  // Play onto Spinner's 'up' arm with 2-6 -> Ends: left=4, right=5, up=6 -> sum = 15 (+15!)
  r = board.place(t(2, 6), 'up');
  assert.strictEqual(r.endsSum, 15);
  assert.strictEqual(r.telefonPoints, 15);
});

test('3. Telefon 35-point instant match win', () => {
  const g = new DominoGame({
    mode: 'telefon',
    playerCount: 2,
    players: [{ id: 'p0', name: 'A' }, { id: 'p1', name: 'B' }],
  });
  g.startNextRound();

  // Construct board state where placing 5-5 on down arm makes open ends sum == 35:
  // Spinner 4-4 with left=6-6 (12), right=3-3 (6), up=5-5? Let's make left=6-6(12), right=4-5(5), up=4-6(6), down=4-4?
  // Simpler: Spinner 1-1 -> left=1-6 -> 6-6 (12), right=1-5 -> 5-5 (10), up=1-4 -> 4-4 (8), down=1-5? (no dup).
  // Use: Spinner 1-1: left=1-6 -> 6-6 (12), right=1-5 -> 5-5 (10), up=1-4 -> 4-4 (8), down=1-5 (5) -> wait 1-5 used.
  // Use: Spinner 0-0: left=0-6->6-6(12), right=0-5->5-5(10), up=0-4->4-4(8), down=0-5? No:
  // left=0-6->6-6(12), right=0-5->5-5(10), up=0-3->3-3(6), down=0-2->2-7? No max pip is 6!
  // Max possible 4 ends: 6-6(12) + 5-5(10) + 4-4(8) + 5(5) = 35!
  g.board = new DominoBoard('telefon');
  g.board.place(t(1, 1), 'root');
  g.board.place(t(1, 6), 'left');
  g.board.place(t(1, 5), 'right'); // 1-1 is now spinner!
  g.board.place(t(6, 6), 'left');  // left = 12
  g.board.place(t(5, 5), 'right'); // right = 10
  g.board.place(t(1, 4), 'up');
  g.board.place(t(4, 4), 'up');    // up = 8 (total so far = 30)
  // Now placing 1-5? 1-5 was already used on right, so use 1-3 on right -> 3-5 -> 5-5!
  g.board = new DominoBoard('telefon');
  g.board.place(t(1, 1), 'root');
  g.board.place(t(1, 6), 'left');
  g.board.place(t(1, 3), 'right'); // 1-1 becomes spinner
  g.board.place(t(6, 6), 'left');  // 12
  g.board.place(t(3, 5), 'right');
  g.board.place(t(5, 5), 'right'); // 10
  g.board.place(t(1, 4), 'up');
  g.board.place(t(4, 4), 'up');    // 8
  // Total = 30. Seat 0 plays 1-5 on 'down' -> 12 + 10 + 8 + 5 = 35!
  g.currentSeat = 0;
  g.firstMoveRequiredTileId = null;
  g.hands[0] = [t(1, 5), t(0, 2)];
  g.hands[1] = [t(0, 1)];

  const res = g.playTile(0, 't_1_5', 'down');
  assert.strictEqual(res.endsSum, 35);
  assert.strictEqual(res.instantWin, true);
  assert.strictEqual(g.phase, 'match_end');
  assert.strictEqual(g.matchWinnerSide, 0);
});

test('4. 101 Mode: 13-point opening threshold ("saya düşmək") & 0-0 alone = 10', () => {
  const g = new DominoGame({
    mode: '101',
    playerCount: 2,
    players: [{ id: 'p0', name: 'A' }, { id: 'p1', name: 'B' }],
  });
  g.startNextRound();
  g.board = new DominoBoard('101');
  g.board.place(t(2, 3), 'root');
  g.currentSeat = 0;
  g.firstMoveRequiredTileId = null;

  // Seat 0 wins with opponent holding ONLY 0-0 (10 pts < 13 -> forgiven!)
  g.hands[0] = [t(3, 4)];
  g.hands[1] = [t(0, 0)];
  g.playTile(0, 't_3_4', 'right');
  assert.strictEqual(g.lastRoundSummary.rawPoints, 10);
  assert.strictEqual(g.lastRoundSummary.forgivenUnder13, true);
  assert.strictEqual(g.scores[0], 0);
  assert.strictEqual(g.opened101[0], false);

  // Next round: Seat 0 wins with opponent holding 6-6 + 1-2 (15 pts >= 13 -> opens!)
  g.startNextRound();
  g.board = new DominoBoard('101');
  g.board.place(t(2, 3), 'root');
  g.currentSeat = 0;
  g.firstMoveRequiredTileId = null;
  g.hands[0] = [t(3, 4)];
  g.hands[1] = [t(6, 6), t(1, 2)];
  g.playTile(0, 't_3_4', 'right');
  assert.strictEqual(g.scores[0], 15);
  assert.strictEqual(g.opened101[0], true);

  // Subsequent round: Seat 0 wins with opponent holding 0-0 (10 pts -> now counts because already opened!)
  g.startNextRound();
  g.board = new DominoBoard('101');
  g.board.place(t(2, 3), 'root');
  g.currentSeat = 0;
  g.firstMoveRequiredTileId = null;
  g.hands[0] = [t(3, 4)];
  g.hands[1] = [t(0, 0)];
  g.playTile(0, 't_3_4', 'right');
  assert.strictEqual(g.scores[0], 25);
});

test('5. Bazar draw-2 rule leaves last 2 tiles closed in 2p (and 1 in 3p)', () => {
  const g = new DominoGame({
    mode: '101',
    playerCount: 2,
    players: [{ id: 'p0', name: 'A' }, { id: 'p1', name: 'B' }],
  });
  g.startNextRound();
  g.board = new DominoBoard('101');
  g.board.place(t(6, 6), 'root');
  g.currentSeat = 0;
  g.firstMoveRequiredTileId = null;
  g.hands[0] = [t(0, 1)]; // cannot match 6
  g.bazar = [t(0, 2), t(0, 3), t(0, 4), t(0, 5)]; // 4 tiles in bazar

  assert.strictEqual(g.canDrawFromBazar(0), true);
  const d = g.drawFromBazar(0);
  assert.strictEqual(d.drawn.length, 2);
  assert.strictEqual(g.bazar.length, 2);

  // Now only 2 tiles left -> cannot draw further, must pass!
  assert.strictEqual(g.canDrawFromBazar(0), false);
  assert.strictEqual(g.canPass(0), true);
});

test('6. Telefon crossing 365 mid-round finishes the round before ending match', () => {
  const g = new DominoGame({
    mode: 'telefon',
    playerCount: 2,
    players: [{ id: 'p0', name: 'A' }, { id: 'p1', name: 'B' }],
  });
  g.startNextRound();
  g.scores[0] = 360;
  g.board = new DominoBoard('telefon');
  g.board.place(t(2, 3), 'root');
  g.currentSeat = 0;
  g.firstMoveRequiredTileId = null;
  // Seat 0 plays 3-3 -> ends sum = 2 + 6 = 8 (no). Play 3-8? Play 3-4? Let's place 5-5 on 5:
  g.board = new DominoBoard('telefon');
  g.board.place(t(0, 5), 'root');
  g.hands[0] = [t(5, 5), t(1, 2)]; // still has 1 tile left after playing 5-5
  g.hands[1] = [t(0, 4), t(2, 4)];
  const res = g.playTile(0, 't_5_5', 'right');
  assert.strictEqual(res.telefonPoints, 10);
  assert.strictEqual(g.scores[0], 370);
  // Round must continue!
  assert.strictEqual(g.phase, 'playing');
  assert.strictEqual(res.matchEnded, false);
});

test('7. Smart Bot completes full 4p 2v2 101 match & 2p Telefon match cleanly', () => {
  for (const cfg of [
    { mode: '101', playerCount: 4, teamMode: '2v2' },
    { mode: 'telefon', playerCount: 2, teamMode: 'ffa' },
  ]) {
    const players = Array.from({ length: cfg.playerCount }, (_, i) => ({
      id: `bot_${i}`,
      name: `Bot ${i + 1}`,
      isBot: true,
    }));
    const g = new DominoGame({ ...cfg, players });
    let safety = 0;
    while (g.phase !== 'match_end' && safety < 40) {
      g.startNextRound();
      let moves = 0;
      while (g.phase === 'playing' && moves < 200) {
        const seat = g.currentSeat;
        const act = chooseBotAction(g, seat);
        if (act.type === 'play') g.playTile(seat, act.tileId, act.arm);
        else if (act.type === 'draw') g.drawFromBazar(seat);
        else g.passTurn(seat);
        moves++;
      }
      assert.ok(g.phase === 'round_end' || g.phase === 'match_end');
      safety++;
    }
    assert.strictEqual(g.phase, 'match_end', `Match should finish for ${cfg.mode}`);
  }
});

test('8. Cheating & Catching: catchable by any opponent before next player plays, expires after next move', () => {
  const g = new DominoGame({
    mode: '101',
    playerCount: 3,
    allowCheating: true,
    players: [{ id: 'p0', name: 'Cheater' }, { id: 'p1', name: 'Next' }, { id: 'p2', name: 'Third' }],
  });
  g.startNextRound();
  g.scores = [40, 20, 20];
  g.board = new DominoBoard('101');
  g.board.place(t(2, 3), 'root');
  g.currentSeat = 0;
  g.firstMoveRequiredTileId = null;
  g.hands[0] = [t(5, 6), t(1, 1)]; // 5-6 does NOT match 3!
  g.hands[1] = [t(2, 4), t(0, 1)];
  g.hands[2] = [t(4, 4)];

  // Seat 0 cheats by placing 5-6 on right (expected 3)
  const playRes = g.playTile(0, 't_5_6', 'right');
  assert.strictEqual(playRes.isCheat, true);
  const cheatUid = g.board.nodes[g.board.nodes.length - 1].uid;

  // Before Seat 1 plays, Seat 2 (third player!) can catch Seat 0 by selecting that tile!
  const catchRes = g.catchCheat(2, cheatUid);
  assert.strictEqual(catchRes.type, 'catch_success');
  assert.strictEqual(catchRes.reverted, true);
  assert.strictEqual(g.scores[0], 15); // 40 - 25
  assert.strictEqual(g.scores[2], 20); // Catcher does NOT gain points
  assert.strictEqual(g.currentSeat, 0); // Turn returned to cheater

  // If cheater is at 0 and gets caught, score goes BELOW 0 (-25) and next move after revert works without UID crash!
  g.scores[0] = 0;
  g.playTile(0, 't_5_6', 'right');
  const zeroCheatUid = g.board.nodes[g.board.nodes.length - 1].uid;
  g.catchCheat(2, zeroCheatUid);
  assert.strictEqual(g.scores[0], -25);
  assert.strictEqual(g.scores[2], 20);

  // Verify placing a valid tile on the reverted end works cleanly (regression test for nodeUid lookup!)
  g.hands[0].push(t(3, 6));
  const afterRevert = g.playTile(0, 't_3_6', 'right');
  assert.strictEqual(afterRevert.isCheat, false);

  // Seat 1 cheats, and Seat 2 plays a tile -> cheat window closes!
  g.hands[1].push(t(0, 5));
  g.playTile(1, 't_0_5', 'right');
  const cheatUid2 = g.board.nodes[g.board.nodes.length - 1].uid;
  g.hands[2].push(t(2, 5));
  g.playTile(2, 't_2_5', 'left');

  // Now Seat 0 tries to catch cheatUid2 -> window expired -> false accusation (-10 -> -35)!
  const lateRes = g.catchCheat(0, cheatUid2);
  assert.strictEqual(lateRes.type, 'catch_false');
  assert.strictEqual(g.scores[0], -35);
});

console.log(`\nAll ${passed} Domino engine tests passed!\n`);
