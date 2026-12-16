/* Domino Tile & Auto-Fitting 2D Board Layout Engine (supports 101, 4-way Telefon Spinner & Cheating) */
window.DominoBoardUI = (() => {
  const PIP_MAP_V = {
    0: [],
    1: [[50, 50]],
    2: [[26, 26], [74, 74]],
    3: [[26, 26], [50, 50], [74, 74]],
    4: [[26, 26], [74, 26], [26, 74], [74, 74]],
    5: [[26, 26], [74, 26], [50, 50], [26, 74], [74, 74]],
    6: [[26, 22], [74, 22], [26, 50], [74, 50], [26, 78], [74, 78]],
  };
  const PIP_MAP_H = {
    ...PIP_MAP_V,
    6: [[22, 26], [50, 26], [78, 26], [22, 74], [50, 74], [78, 74]],
  };

  function createTileElement(val1, val2, orientation = 'V', extraClasses = '') {
    const el = document.createElement('div');
    el.className = `domino-tile ${orientation === 'H' ? 'tile-h' : 'tile-v'} ${extraClasses}`.trim();
    const pipMap = orientation === 'H' ? PIP_MAP_H : PIP_MAP_V;

    const makeHalf = (val) => {
      const half = document.createElement('div');
      half.className = 'tile-half';
      for (const [px, py] of pipMap[val] || []) {
        const pip = document.createElement('span');
        pip.className = 'tile-pip';
        pip.style.left = `${px}%`;
        pip.style.top = `${py}%`;
        half.appendChild(pip);
      }
      return half;
    };

    el.appendChild(makeHalf(val1));
    const div = document.createElement('div');
    div.className = 'tile-divider';
    el.appendChild(div);
    el.appendChild(makeHalf(val2));
    return el;
  }

  const S = 38;
  const L = 76;
  const GAP = 3;
  const MAX_STRAIGHT = 5;
  let lastAnimatedKey = null;

  function computeLayout(board) {
    if (!board || !board.nodes || board.nodes.length === 0) {
      return { placed: [], slots: [], bounds: { minX: -50, maxX: 50, minY: -50, maxY: 50 } };
    }

    const placedMap = new Map();
    const placed = [];

    const root = board.nodes[0];
    const rootIsV = root.tile.isDouble;
    const rootObj = {
      node: root,
      cx: 0,
      cy: 0,
      w: rootIsV ? S : L,
      h: rootIsV ? L : S,
      orientation: rootIsV ? 'V' : 'H',
      v1: root.tile.a,
      v2: root.tile.b,
      outDir: null,
    };
    placedMap.set(root.uid, rootObj);
    placed.push(rootObj);

    const dirVec = {
      left: [-1, 0],
      right: [1, 0],
      up: [0, -1],
      down: [0, 1],
    };

    const armSteps = { left: 0, right: 0, up: 0, down: 0 };

    function getStepDir(arm, stepIdx) {
      if (arm === 'left') {
        if (stepIdx < MAX_STRAIGHT) return 'left';
        if (stepIdx === MAX_STRAIGHT) return 'up';
        return 'right';
      }
      if (arm === 'right') {
        if (stepIdx < MAX_STRAIGHT) return 'right';
        if (stepIdx === MAX_STRAIGHT) return 'down';
        return 'left';
      }
      if (arm === 'up') {
        if (stepIdx < 3) return 'up';
        return 'left';
      }
      if (arm === 'down') {
        if (stepIdx < 3) return 'down';
        return 'right';
      }
      return arm;
    }

    function positionRelativeToParent(parent, moveDir, w, h, arm) {
      const [dx, dy] = dirVec[moveDir];
      const prevDir = parent.outDir;
      const isCornerTurn =
        prevDir &&
        prevDir !== moveDir &&
        parent.node.arm === arm &&
        ((prevDir === 'left' || prevDir === 'right') !== (moveDir === 'left' || moveDir === 'right'));

      let cx = parent.cx;
      let cy = parent.cy;

      if (dx !== 0) {
        cx = parent.cx + dx * (parent.w / 2 + w / 2 + GAP);
        if (isCornerTurn && parent.h > S) {
          // Align with parent's open half (top if moving up, bottom if moving down)
          cy = parent.cy + (prevDir === 'down' ? (parent.h - S) / 2 : -(parent.h - S) / 2);
        }
      } else {
        cy = parent.cy + dy * (parent.h / 2 + h / 2 + GAP);
        if (isCornerTurn && parent.w > S) {
          // Align with parent's open half (right if moving right, left if moving left)
          cx = parent.cx + (prevDir === 'right' ? (parent.w - S) / 2 : -(parent.w - S) / 2);
        }
      }
      return { cx, cy };
    }

    for (let i = 1; i < board.nodes.length; i++) {
      const node = board.nodes[i];
      const parent = placedMap.get(node.parentUid);
      if (!parent) continue;

      const stepIdx = armSteps[node.arm] || 0;
      armSteps[node.arm] = stepIdx + 1;

      let moveDir = getStepDir(node.arm, stepIdx);
      const prevDir = parent.outDir;
      const wantsTurn =
        prevDir &&
        prevDir !== moveDir &&
        parent.node.arm === node.arm &&
        ((prevDir === 'left' || prevDir === 'right') !== (moveDir === 'left' || moveDir === 'right'));

      // Never bend 90° right on a double tile — keep double aligned straight off parent's open end!
      if (node.tile.isDouble && wantsTurn) {
        moveDir = prevDir;
      }

      const [dx, dy] = dirVec[moveDir];
      const isHorizMove = dx !== 0;
      const orientation = node.tile.isDouble ? (isHorizMove ? 'V' : 'H') : isHorizMove ? 'H' : 'V';
      const w = orientation === 'H' ? L : S;
      const h = orientation === 'H' ? S : L;

      const { cx, cy } = positionRelativeToParent(parent, moveDir, w, h, node.arm);

      let v1, v2;
      if (dx === 1 || dy === 1) {
        v1 = node.inVal;
        v2 = node.outVal;
      } else {
        v1 = node.outVal;
        v2 = node.inVal;
      }

      const obj = { node, cx, cy, w, h, orientation, v1, v2, outDir: moveDir };
      placedMap.set(node.uid, obj);
      placed.push(obj);
    }

    // Compute drop slots for every active open end
    const slots = [];
    for (const arm of ['left', 'right', 'up', 'down']) {
      const end = board.ends[arm];
      if (!end) continue;
      const parent = placedMap.get(end.nodeUid);
      if (!parent) continue;

      const stepIdx = armSteps[arm] || 0;
      const moveDir = getStepDir(arm, stepIdx);
      const [dx] = dirVec[moveDir];
      const isHorizMove = dx !== 0;
      const w = isHorizMove ? L * 0.88 : S * 1.15;
      const h = isHorizMove ? S * 1.15 : L * 0.88;

      let { cx, cy } = positionRelativeToParent(parent, moveDir, w, h, arm);
      const [ddx, ddy] = dirVec[moveDir];
      // Nudge drop slot clear if a turned branch brings it close to another placed tile
      for (let tries = 0; tries < 3; tries++) {
        const collides = placed.some(
          (p) =>
            p.node.uid !== parent.node.uid &&
            Math.abs(cx - p.cx) < (w + p.w) / 2 - 2 &&
            Math.abs(cy - p.cy) < (h + p.h) / 2 - 2
        );
        if (!collides) break;
        cx += ddx * (S + GAP);
        cy += ddy * (S + GAP);
      }
      slots.push({ arm, end, cx, cy, w, h });
    }

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of [...placed, ...slots]) {
      minX = Math.min(minX, p.cx - p.w / 2);
      maxX = Math.max(maxX, p.cx + p.w / 2);
      minY = Math.min(minY, p.cy - p.h / 2);
      maxY = Math.max(maxY, p.cy + p.h / 2);
    }

    return { placed, slots, bounds: { minX, maxX, minY, maxY } };
  }

  /**
   * Render the board into `containerEl` with auto-fit scaling, drag-and-drop end slots,
   * and clickable board tiles (to catch cheaters).
   */
  function renderBoard(containerEl, gameState, selectedTile, onPlaceArm, onCatchNode, catchMode = false, lastSeatPos = 'bottom') {
    containerEl.innerHTML = '';
    const stage = document.createElement('div');
    stage.className = 'board-stage';
    containerEl.appendChild(stage);

    const board = gameState.board;
    const validArmsForSelected = new Set();
    if (selectedTile && Array.isArray(gameState.validMoves)) {
      for (const m of gameState.validMoves) {
        if (m.tileId === selectedTile.id) validArmsForSelected.add(m.arm);
      }
    }

    // Empty board -> central root drop slot
    if (!board || board.nodes.length === 0) {
      if (selectedTile && validArmsForSelected.has('root')) {
        const slot = document.createElement('button');
        slot.className = 'board-slot board-slot-root active';
        slot.innerHTML = `<span>+</span>`;
        slot.addEventListener('click', () => onPlaceArm('root'));
        slot.addEventListener('dragover', (e) => {
          e.preventDefault();
          slot.classList.add('drag-over');
        });
        slot.addEventListener('dragleave', () => slot.classList.remove('drag-over'));
        slot.addEventListener('drop', (e) => {
          e.preventDefault();
          slot.classList.remove('drag-over');
          onPlaceArm('root');
        });
        stage.appendChild(slot);
      }
      return;
    }

    const { placed, slots, bounds } = computeLayout(board);
    const contentW = Math.max(180, bounds.maxX - bounds.minX + 60);
    const contentH = Math.max(140, bounds.maxY - bounds.minY + 60);
    const rect = containerEl.getBoundingClientRect();
    const availW = Math.max(240, rect.width - 20);
    const availH = Math.max(180, rect.height - 20);
    const scale = Math.min(1.15, Math.min(availW / contentW, availH / contentH));

    const midX = (bounds.minX + bounds.maxX) / 2;
    const midY = (bounds.minY + bounds.maxY) / 2;

    const world = document.createElement('div');
    world.className = 'board-world';
    world.style.transform = `translate(-50%, -50%) scale(${scale.toFixed(3)}) translate(${(-midX).toFixed(1)}px, ${(-midY).toFixed(1)}px)`;
    stage.appendChild(world);

    const lastNode = board.nodes[board.nodes.length - 1];
    const lastPlayedUid = lastNode?.uid;
    const animKey = `${gameState.roundNumber}_${board.nodes.length}_${lastPlayedUid}`;
    const shouldAnimateLast = Boolean(lastNode && animKey !== lastAnimatedKey);
    if (shouldAnimateLast) lastAnimatedKey = animKey;

    const slideOffsets = {
      bottom: ['0px', '190px'],
      top: ['0px', '-190px'],
      left: ['-220px', '0px'],
      right: ['220px', '0px'],
    };
    const [fromX, fromY] = slideOffsets[lastSeatPos] || slideOffsets.bottom;

    for (const p of placed) {
      const isNew = shouldAnimateLast && p.node.uid === lastPlayedUid;
      const isCatchTarget = catchMode && p.node.uid === lastPlayedUid && p.node.uid > 0;
      const extra = [
        p.node.isSpinner ? 'tile-spinner' : '',
        p.node.uid === lastPlayedUid ? 'tile-last-played' : '',
        p.node.caught ? 'tile-caught' : '',
        isCatchTarget ? 'tile-catch-target' : '',
        isNew ? 'tile-slide-in' : '',
      ].join(' ');
      const el = createTileElement(p.v1, p.v2, p.orientation, extra);
      el.style.position = 'absolute';
      el.style.left = `${p.cx - p.w / 2}px`;
      el.style.top = `${p.cy - p.h / 2}px`;
      el.style.width = `${p.w}px`;
      el.style.height = `${p.h}px`;
      if (isNew) {
        el.style.setProperty('--slide-x', fromX);
        el.style.setProperty('--slide-y', fromY);
        // Subtle impact ripple under newly placed tile
        const ripple = document.createElement('div');
        ripple.className = 'tile-impact-ripple';
        ripple.style.left = `${p.cx}px`;
        ripple.style.top = `${p.cy}px`;
        world.appendChild(ripple);
        setTimeout(() => ripple.remove(), 550);
      }

      if (p.node.isSpinner) {
        const star = document.createElement('span');
        star.className = 'spinner-badge';
        star.textContent = '★';
        el.appendChild(star);
      }
      if (isCatchTarget && gameState.allowCheating && onCatchNode) {
        el.addEventListener('click', () => onCatchNode(p.node.uid));
      }
      world.appendChild(el);
    }

    // Show drop zones whenever the player has selected or is dragging a tile
    if (selectedTile) {
      for (const s of slots) {
        const isValid = validArmsForSelected.has(s.arm);
        if (!isValid && !gameState.allowCheating) continue;

        const slotEl = document.createElement('button');
        slotEl.className = `board-slot active ${isValid ? 'slot-valid' : 'slot-cheat'}`;
        slotEl.style.left = `${s.cx - s.w / 2}px`;
        slotEl.style.top = `${s.cy - s.h / 2}px`;
        slotEl.style.width = `${s.w}px`;
        slotEl.style.height = `${s.h}px`;

        let label = isValid ? String(s.end.value) : '🤫';
        if (isValid && gameState.mode === 'telefon') {
          const preview = estimateTelefonPreview(board, selectedTile, s.arm);
          if (preview === 35) {
            label = '35★';
            slotEl.classList.add('slot-win35');
          } else if (preview > 0 && preview % 5 === 0) {
            label = `+${preview}`;
            slotEl.classList.add('slot-score5');
          }
        }
        slotEl.innerHTML = `<span>${label}</span>`;

        slotEl.addEventListener('click', () => onPlaceArm(s.arm));
        slotEl.addEventListener('dragover', (e) => {
          e.preventDefault();
          slotEl.classList.add('drag-over');
        });
        slotEl.addEventListener('dragleave', () => slotEl.classList.remove('drag-over'));
        slotEl.addEventListener('drop', (e) => {
          e.preventDefault();
          slotEl.classList.remove('drag-over');
          onPlaceArm(s.arm);
        });
        world.appendChild(slotEl);
      }
    }
  }

  function estimateTelefonPreview(board, tile, arm) {
    const ends = {};
    for (const [k, v] of Object.entries(board.ends)) ends[k] = { ...v };
    const target = ends[arm];
    if (!target) return 0;
    const outVal = tile.a === target.value ? tile.b : tile.a;
    ends[arm] = {
      arm,
      value: outVal,
      isDoubleEnd: tile.isDouble,
      isEmptySpinnerArm: false,
    };
    let sum = 0;
    for (const e of Object.values(ends)) {
      if (e.isEmptySpinnerArm) continue;
      sum += e.isDoubleEnd ? e.value * 2 : e.value;
    }
    return sum;
  }

  return { createTileElement, renderBoard };
})();
