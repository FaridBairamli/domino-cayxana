/* Domino Çayxana — Main WebSocket Client, Room Browser, Lobby & Game Table Controller */
(() => {
  const t = (k) => window.I18N.t(k);

  let ws = null;
  let clientId = localStorage.getItem('domino_client_id') || '';
  let guestName = localStorage.getItem('domino_guest_name') || `Qonaq_${Math.floor(1000 + Math.random() * 9000)}`;
  let currentRoom = null;
  let currentGame = null;
  let yourSeat = null;
  let isHost = false;
  let selectedTileId = null;
  let catchMode = false;
  let prevHandIds = new Set();
  let handOrder = [];
  let draggingHandTileId = null;

  // Clock-skew-proof relative timer state
  let timerTotalSec = 30;
  let timerEndLocalMs = null;
  let timerRaf = null;

  // DOM helpers
  const $ = (id) => document.getElementById(id);

  function showToast(msg, variant = '') {
    const container = $('toastContainer');
    const div = document.createElement('div');
    div.className = `toast ${variant}`;
    div.textContent = msg;
    container.appendChild(div);
    setTimeout(() => div.remove(), 3400);
  }

  function showFloatingScore(text, big = false) {
    const layer = $('boardEffects');
    if (!layer) return;
    const el = document.createElement('div');
    el.className = `float-score ${big ? 'float-score-big' : ''}`;
    el.textContent = text;
    layer.appendChild(el);
    setTimeout(() => el.remove(), 1700);
  }

  function showView(viewId) {
    for (const id of ['viewHome', 'viewLobby', 'viewGame']) {
      $(id).classList.toggle('hidden', id !== viewId);
    }
  }

  function sendWS(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
    }
  }

  function connectWS() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${proto}//${location.host}`);

    ws.onopen = () => {
      const user = window.DominoAccounts.getUser();
      const token = window.DominoAccounts.getToken();
      sendWS({
        type: 'hello',
        clientId: clientId || undefined,
        name: user ? user.username : guestName,
        token: token || undefined,
      });
    };

    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      handleWSMessage(msg);
    };

    ws.onclose = () => {
      setTimeout(connectWS, 2000);
    };
  }

  function handleWSMessage(msg) {
    switch (msg.type) {
      case 'welcome':
        if (!clientId) {
          clientId = msg.clientId;
          localStorage.setItem('domino_client_id', clientId);
        }
        break;

      case 'hello_ack':
        clientId = msg.clientId;
        localStorage.setItem('domino_client_id', clientId);
        renderRoomsList(msg.rooms || []);
        // Check URL ?room=CODE
        const params = new URLSearchParams(location.search);
        const urlRoom = params.get('room');
        if (urlRoom && !currentRoom) {
          sendWS({ type: 'join_room', code: urlRoom });
        }
        break;

      case 'rooms_list':
        renderRoomsList(msg.rooms || []);
        break;

      case 'room_state':
        currentRoom = msg.room;
        currentGame = msg.game;
        yourSeat = msg.yourSeat;
        isHost = msg.isHost;
        timerTotalSec = currentRoom.turnSeconds || 30;
        if (msg.turnRemainingMs !== null && msg.turnRemainingMs !== undefined) {
          timerEndLocalMs = Date.now() + msg.turnRemainingMs;
        } else {
          timerEndLocalMs = null;
        }
        if (currentGame) {
          showView('viewGame');
          renderGameTable();
        } else {
          showView('viewLobby');
          renderLobby();
        }
        break;

      case 'timer_sync':
        if (msg.turnRemainingMs !== null) {
          timerEndLocalMs = Date.now() + msg.turnRemainingMs;
        }
        break;

      case 'game_event':
        handleGameEvent(msg.event);
        break;

      case 'left_room':
        currentRoom = null;
        currentGame = null;
        yourSeat = null;
        selectedTileId = null;
        history.replaceState({}, '', location.pathname);
        showView('viewHome');
        renderRoomsList(msg.rooms || []);
        break;

      case 'kicked':
        currentRoom = null;
        currentGame = null;
        showView('viewHome');
        showToast(t('kickedMsg'), 'toast-warn');
        sendWS({ type: 'list_rooms' });
        break;

      case 'session_kicked':
        window.DominoAccounts.handleSessionKicked();
        showToast(t('sessionKicked'), 'toast-warn');
        break;

      case 'chat':
        appendChatMessage(msg);
        showSpeechBubble(msg.seat, msg.text);
        break;

      case 'reaction':
        showSpeechBubble(msg.seat, msg.emoji, true);
        break;

      case 'room_invite':
        showInviteToast(msg);
        break;

      case 'elo_update':
        showToast('ELO updated!', 'toast-gold');
        break;

      case 'error':
        showToast(t(msg.message), 'toast-warn');
        break;
    }
  }

  function handleGameEvent(ev) {
    if (!ev) return;
    if (ev.type === 'play') {
      window.DominoSound.playClack(ev.tile?.isDouble);
      if (ev.openedSpinner) {
        showFloatingScore(`★ ${t('spinnerOpened')}`, false);
      }
      if (ev.instantWin) {
        window.DominoSound.playWin(true);
        showFloatingScore(`🏆 ${t('instantWin35')}`, true);
      } else if (ev.telefonPoints > 0) {
        window.DominoSound.playTelefonScore(ev.telefonPoints);
        showFloatingScore(`+${ev.telefonPoints} ${t('telefonScore')}`, ev.telefonPoints >= 20);
      }
    } else if (ev.type === 'draw') {
      window.DominoSound.playDraw();
    } else if (ev.type === 'pass') {
      window.DominoSound.playPass();
      if (ev.fish) {
        showFloatingScore(`🐟 ${t('fishTitle')}`, true);
      }
    } else if (ev.type === 'catch_success') {
      window.DominoSound.playWin(false);
      const cheaterName = currentGame?.players?.[ev.cheaterSeat]?.name || '';
      showFloatingScore(`🚨 ${t('cheatCaught')} ${cheaterName} (-${ev.penalty})`, true);
    } else if (ev.type === 'catch_false') {
      window.DominoSound.playPass();
      showToast(`❌ ${t('cheatFalse')}`, 'toast-warn');
    }
  }

  // ============================================================
  // HOME / ROOM BROWSER
  // ============================================================
  function renderRoomsList(list) {
    const el = $('roomsList');
    if (!el) return;
    if (!list.length) {
      el.innerHTML = `<div class="empty-state">${t('noRooms')}</div>`;
      return;
    }
    el.innerHTML = list
      .map(
        (r) => `
      <div class="room-card">
        <div class="room-card-info">
          <div class="room-card-title">
            ${r.hasPassword ? '🔒 ' : ''}${escapeHtml(r.name)}
            <span class="pill ${r.mode === 'telefon' ? 'pill-gold' : 'pill-green'}">${r.mode === 'telefon' ? 'Telefon 365' : '101'}</span>
          </div>
          <div class="room-card-meta">
            #${r.code} • ${r.playerCount}P ${r.teamMode === '2v2' ? '2v2' : 'FFA'} • 👤 ${r.humans}/${r.playerCount} ${r.bots ? `(+${r.bots} Bot)` : ''} • ${r.inGame ? t('inGame') : t('waiting')}
          </div>
        </div>
        <button class="btn btn-gold btn-sm" data-join="${r.code}" data-locked="${r.hasPassword ? '1' : '0'}">${t('join')}</button>
      </div>`
      )
      .join('');

    el.querySelectorAll('[data-join]').forEach((btn) => {
      btn.onclick = () => {
        let pw = '';
        if (btn.dataset.locked === '1') {
          pw = prompt(t('passwordOpt')) || '';
        }
        sendWS({ type: 'join_room', code: btn.dataset.join, password: pw });
      };
    });
  }

  // ============================================================
  // LOBBY
  // ============================================================
  function renderLobby() {
    if (!currentRoom) return;
    $('lobbyRoomName').textContent = currentRoom.name;
    $('lobbyRoomCode').textContent = `#${currentRoom.code}`;

    // Sync settings selectors
    $('setMode').value = currentRoom.mode;
    $('setPlayers').value = String(currentRoom.playerCount);
    $('setTeamMode').value = currentRoom.teamMode;
    $('setTeamMode').disabled = !isHost || currentRoom.playerCount !== 4;
    $('setTimer').value = String(currentRoom.turnSeconds);
    $('setCheating').value = currentRoom.allowCheating ? '1' : '0';

    for (const id of ['setMode', 'setPlayers', 'setTimer', 'setCheating']) {
      $(id).disabled = !isHost;
    }
    $('btnAddBot').classList.toggle('hidden', !isHost || currentRoom.seats.every((s) => s !== null));
    $('btnStartMatch').classList.toggle('hidden', !isHost);
    $('hostStartHint').classList.toggle('hidden', isHost);

    // Render seats
    const grid = $('lobbySeats');
    grid.innerHTML = currentRoom.seats
      .map((s, idx) => {
        const teamLabel =
          currentRoom.teamMode === '2v2'
            ? `<span class="pill ${idx % 2 === 0 ? 'pill-gold' : 'pill-blue'}">${idx % 2 === 0 ? t('teamA') : t('teamB')}</span>`
            : '';
        if (!s) {
          return `
            <div class="seat-card seat-empty">
              <div class="seat-title">#${idx + 1} ${teamLabel}</div>
              <button class="btn btn-ghost btn-sm" data-sit="${idx}">${t('takeSeat')}</button>
            </div>`;
        }
        return `
          <div class="seat-card ${s.isBot ? 'seat-bot' : 'seat-human'}">
            <div class="seat-title">
              ${s.avatar ? `<img src="${s.avatar}" class="mini-avatar" alt="" />` : `<span class="mini-avatar-fallback">${s.isBot ? '🤖' : escapeHtml(s.name[0].toUpperCase())}</span>`}
              <span class="${s.username ? 'clickable' : ''}" ${s.username ? `data-profile="${escapeHtml(s.username)}"` : ''}>
                ${escapeHtml(s.name)} ${s.id === currentRoom.hostId ? '👑' : ''}
              </span>
              ${teamLabel}
            </div>
            <div class="seat-actions">
              ${s.isBot && yourSeat === null ? `<button class="btn btn-gold btn-xs" data-sit="${idx}">${t('takeBotSeat')}</button>` : ''}
              ${s.isBot && isHost ? `<button class="btn btn-ghost btn-xs" data-rmbot="${idx}">${t('removeBot')}</button>` : ''}
            </div>
          </div>`;
      })
      .join('');

    grid.querySelectorAll('[data-sit]').forEach((b) => {
      b.onclick = () => sendWS({ type: 'swap_seat', seat: Number(b.dataset.sit) });
    });
    grid.querySelectorAll('[data-rmbot]').forEach((b) => {
      b.onclick = () => sendWS({ type: 'remove_bot', seat: Number(b.dataset.rmbot) });
    });
    grid.querySelectorAll('[data-profile]').forEach((el) => {
      el.onclick = () => window.DominoAccounts.openPublicProfile(el.dataset.profile);
    });
  }

  // ============================================================
  // GAME TABLE
  // ============================================================
  function renderGameTable() {
    if (!currentGame || !currentRoom) return;
    const g = currentGame;

    // Header badges
    $('gameModeBadge').textContent = g.mode === 'telefon' ? `${t('modeTelefon')}` : `${t('mode101')}`;
    $('gameRoundBadge').textContent = `${t('round')} ${g.roundNumber}`;
    $('gameBazarBadge').textContent = `🎲 ${t('bazar')}: ${g.bazarCount}`;

    const endsBadge = $('gameEndsBadge');
    if (g.mode === 'telefon') {
      endsBadge.classList.remove('hidden');
      const s = g.board.endsSum;
      endsBadge.textContent = `${t('endsSum')}: ${s}`;
      endsBadge.classList.toggle('badge-score5', s > 0 && s % 5 === 0);
    } else {
      endsBadge.classList.add('hidden');
    }

    // Scoreboard strip
    renderScoreStrip(g);

    // Player HUDs arranged relative to viewerSeat (bottom = viewerSeat, right = +1 CCW, top = +2, left = +3)
    renderPlayerHuds(g);

    // Spectator banner
    const specBar = $('spectatorBanner');
    if (yourSeat === null) {
      const botSeat = g.players.findIndex((p) => p.isBot);
      specBar.classList.remove('hidden');
      specBar.innerHTML = `
        <span>👀 ${t('spectatorMode')}</span>
        ${botSeat !== -1 ? `<button class="btn btn-gold btn-xs" id="btnSpecTakeBot">${t('takeBotSeat')}</button>` : ''}
      `;
      if (botSeat !== -1) {
        $('btnSpecTakeBot').onclick = () => sendWS({ type: 'take_bot_seat', seat: botSeat });
      }
    } else {
      specBar.classList.add('hidden');
    }

    // Validate currently selected tile
    const myHand = yourSeat !== null && g.players[yourSeat]?.hand ? g.players[yourSeat].hand : [];
    const playableIds = new Set((g.validMoves || []).map((m) => m.tileId));
    if (selectedTileId && !myHand.some((x) => x.id === selectedTileId)) {
      selectedTileId = null;
    }
    // Auto-select required opening tile on Round 1 if it's our turn
    if (!selectedTileId && g.firstMoveRequiredTileId && playableIds.has(g.firstMoveRequiredTileId)) {
      selectedTileId = g.firstMoveRequiredTileId;
    }

    const selectedTile = myHand.find((x) => x.id === selectedTileId) || null;

    // Compute visual seat position ('bottom' | 'right' | 'top' | 'left') of whoever played the last tile
    let lastSeatPos = 'bottom';
    if (g.lastAction && g.lastAction.type === 'play' && g.lastAction.seat !== undefined) {
      const baseSeat = yourSeat !== null ? yourSeat : 0;
      const positions = getSeatSlotPositions(g.playerCount);
      const offset = (g.lastAction.seat - baseSeat + g.playerCount) % g.playerCount;
      lastSeatPos = positions[offset] || 'bottom';
    }

    // Render 2D Board (drag & drop onto ends; tiles only clickable when Catch Mode is active!)
    window.DominoBoardUI.renderBoard(
      $('boardContainer'),
      g,
      catchMode ? null : selectedTile,
      (arm) => {
        if (!selectedTile) return;
        sendWS({ type: 'play_tile', tileId: selectedTile.id, arm });
        selectedTileId = null;
      },
      (nodeUid) => {
        if (!catchMode || yourSeat === null || g.phase !== 'playing' || !g.allowCheating) return;
        catchMode = false;
        sendWS({ type: 'catch_cheat', nodeUid });
      },
      catchMode,
      lastSeatPos
    );

    // Render Bottom Hand Tray & Action Buttons
    renderHandAndActions(g, myHand, playableIds);

    // Round / Match End Overlay
    renderRoundEndOverlay(g);
  }

  function renderScoreStrip(g) {
    const strip = $('scoreStrip');
    if (g.teamMode === '2v2') {
      const t0Names = `${g.players[0].name} & ${g.players[2].name}`;
      const t1Names = `${g.players[1].name} & ${g.players[3].name}`;
      strip.innerHTML = `
        <div class="score-pill ${g.scores[0] >= g.scores[1] ? 'leading' : ''}">
          <span>${t('teamA')}</span><small>${escapeHtml(t0Names)}</small>
          <strong>${g.scores[0]} / ${g.targetScore}</strong>
        </div>
        <div class="score-pill ${g.scores[1] > g.scores[0] ? 'leading' : ''}">
          <span>${t('teamB')}</span><small>${escapeHtml(t1Names)}</small>
          <strong>${g.scores[1]} / ${g.targetScore}</strong>
        </div>
      `;
    } else {
      strip.innerHTML = g.players
        .map(
          (p, s) => `
        <div class="score-pill ${s === g.currentSeat ? 'active-turn' : ''}">
          <span>${escapeHtml(p.name)}</span>
          <strong>${g.scores[s]} / ${g.targetScore}</strong>
        </div>`
        )
        .join('');
    }
  }

  function getSeatSlotPositions(playerCount) {
    if (playerCount === 2) return ['bottom', 'top'];
    if (playerCount === 3) return ['bottom', 'right', 'left'];
    return ['bottom', 'right', 'top', 'left'];
  }

  function renderPlayerHuds(g) {
    const baseSeat = yourSeat !== null ? yourSeat : 0;
    const positions = getSeatSlotPositions(g.playerCount);

    for (const pos of ['top', 'left', 'right', 'bottom']) {
      const el = $(`hud_${pos}`);
      if (el) el.innerHTML = '';
    }

    for (let offset = 0; offset < g.playerCount; offset++) {
      const seat = (baseSeat + offset) % g.playerCount;
      const pos = positions[offset];
      const p = g.players[seat];
      const slot = $(`hud_${pos}`);
      if (!slot || !p) continue;

      const isTurn = g.phase === 'playing' && g.currentSeat === seat;
      const isMuted = currentRoom.mutedClients.includes(p.id);
      const canManage = isHost && !p.isBot && p.id !== clientId;

      // Render exact number of face-down domino tiles on the table for opponents
      let rackHtml = '';
      if (pos !== 'bottom' && p.tileCount > 0) {
        const isSide = pos === 'left' || pos === 'right';
        const tilesHtml = Array.from({ length: p.tileCount })
          .map(() => `<span class="opp-tile-back ${isSide ? 'opp-tile-h' : 'opp-tile-v'}"></span>`)
          .join('');
        rackHtml = `<div class="opp-rack ${isSide ? 'opp-rack-vertical' : 'opp-rack-horizontal'}">${tilesHtml}</div>`;
      }

      slot.innerHTML = `
        <div class="hud-with-rack hud-with-rack-${pos}">
          <div class="player-hud ${isTurn ? 'hud-active' : ''} ${canManage ? 'clickable' : ''}" data-seat="${seat}" data-pid="${escapeHtml(p.id)}">
            <div class="hud-avatar-wrap">
              ${p.avatar ? `<img src="${p.avatar}" class="hud-avatar" alt="" />` : `<div class="hud-avatar-fallback">${p.isBot ? '🤖' : escapeHtml(p.name[0].toUpperCase())}</div>`}
              ${isTurn && timerTotalSec > 0 ? `<svg class="timer-ring" viewBox="0 0 44 44"><circle class="ring-bg" cx="22" cy="22" r="19"/><circle class="ring-fg" id="activeTimerCircle" cx="22" cy="22" r="19"/></svg><span class="timer-sec" id="activeTimerSec"></span>` : ''}
            </div>
            <div class="hud-info">
              <div class="hud-name ${p.username ? 'clickable' : ''}" ${p.username ? `data-profile="${escapeHtml(p.username)}"` : ''}>
                ${escapeHtml(p.name)} ${isMuted ? '🔇' : ''}
              </div>
              <div class="hud-meta">
                ${g.teamMode === '2v2' ? `<span class="pill-mini ${p.team === 0 ? 'pill-gold' : 'pill-blue'}">${p.team === 0 ? 'A' : 'B'}</span>` : ''}
              </div>
            </div>
            <div class="speech-slot" id="bubble_seat_${seat}"></div>
          </div>
          ${rackHtml}
        </div>
      `;

      const nameEl = slot.querySelector('[data-profile]');
      if (nameEl) {
        nameEl.onclick = (e) => {
          e.stopPropagation();
          window.DominoAccounts.openPublicProfile(nameEl.dataset.profile);
        };
      }
      if (canManage) {
        slot.querySelector('.player-hud').onclick = (e) => {
          openHostPopover(e.currentTarget, seat, p.id, isMuted);
        };
      }
    }
  }

  function openHostPopover(anchorEl, seat, targetClientId, isMuted) {
    const pop = $('hostPopover');
    pop.innerHTML = `
      <button class="btn btn-ghost btn-xs" id="popMute">${isMuted ? t('unmuteChat') : t('muteChat')}</button>
      <button class="btn btn-danger btn-xs" id="popKick">${t('kickPlayer')}</button>
    `;
    const rect = anchorEl.getBoundingClientRect();
    pop.style.left = `${Math.min(window.innerWidth - 190, Math.max(10, rect.left))}px`;
    pop.style.top = `${Math.min(window.innerHeight - 100, rect.bottom + 6)}px`;
    pop.classList.remove('hidden');

    $('popMute').onclick = () => {
      sendWS({ type: 'toggle_mute', targetClientId });
      pop.classList.add('hidden');
    };
    $('popKick').onclick = () => {
      sendWS({ type: 'kick_player', seat });
      pop.classList.add('hidden');
    };
  }

  function renderHandAndActions(g, myHand, playableIds) {
    const tray = $('handTray');
    const actions = $('actionBar');
    tray.innerHTML = '';
    actions.innerHTML = '';

    const isMyTurn = g.phase === 'playing' && yourSeat !== null && g.currentSeat === yourSeat;

    // Catch Cheat 2-step flow: 1. Press Fırıldaq button -> 2. Select tile on board
    if (g.phase === 'playing' && yourSeat !== null && g.allowCheating && g.board.nodes.length >= 2) {
      const catchBtn = document.createElement('button');
      catchBtn.className = `btn btn-sm ${catchMode ? 'btn-gold' : 'btn-danger'}`;
      catchBtn.textContent = catchMode ? `✕ ${t('selectCheatTile')}` : `🚨 ${t('catchCheat')}`;
      catchBtn.onclick = () => {
        catchMode = !catchMode;
        if (catchMode) selectedTileId = null;
        renderGameTable();
      };
      actions.appendChild(catchBtn);
    } else {
      catchMode = false;
    }

    if (isMyTurn) {
      const hint = document.createElement('span');
      hint.className = 'turn-banner';
      hint.textContent = g.firstMoveRequiredTileId
        ? `${t('mustStartWith')} ${g.firstMoveRequiredTileId.replace('t_', '').replace('_', '-')}`
        : `${t('yourTurn')} — ${t('dragToPlace')}`;
      actions.appendChild(hint);

      if (g.canDraw) {
        const drawBtn = document.createElement('button');
        drawBtn.className = 'btn btn-gold btn-sm';
        drawBtn.textContent = `🎲 ${t('draw2')} (${g.bazarCount})`;
        drawBtn.onclick = () => sendWS({ type: 'draw_bazar' });
        actions.appendChild(drawBtn);
      }

      if (g.canPass) {
        const passBtn = document.createElement('button');
        passBtn.className = 'btn btn-danger btn-sm';
        passBtn.textContent = `⏭️ ${t('pass')}`;
        passBtn.onclick = () => sendWS({ type: 'pass_turn' });
        actions.appendChild(passBtn);
      }
    }

    // Sync & apply user's custom hand sort order
    const currentIds = new Set(myHand.map((x) => x.id));
    handOrder = handOrder.filter((id) => currentIds.has(id));
    for (const tile of myHand) {
      if (!handOrder.includes(tile.id)) handOrder.push(tile.id);
    }
    const orderedHand = handOrder
      .map((id) => myHand.find((x) => x.id === id))
      .filter(Boolean);

    const canCheatNow = isMyTurn && g.allowCheating && g.board.nodes.length > 0;

    for (const tile of orderedHand) {
      const isPlayable = isMyTurn && playableIds.has(tile.id);
      const canPlayOnBoard = isPlayable || canCheatNow;
      const isSelected = selectedTileId === tile.id;
      const isNewlyDrawn = prevHandIds.size > 0 && !prevHandIds.has(tile.id);
      const el = window.DominoBoardUI.createTileElement(
        tile.a,
        tile.b,
        'V',
        `hand-tile ${isPlayable ? 'playable' : canPlayOnBoard ? 'cheat-draggable' : 'unplayable'} ${isSelected ? 'selected' : ''} ${isNewlyDrawn ? 'tile-draw-in' : ''}`
      );

      // Every tile in hand is draggable so the user can ALWAYS sort their own tiles!
      el.draggable = true;
      el.addEventListener('dragstart', (e) => {
        draggingHandTileId = tile.id;
        el.classList.add('dragging');
        if (e.dataTransfer) {
          e.dataTransfer.setData('text/plain', tile.id);
          e.dataTransfer.effectAllowed = 'move';
        }
        // Only highlight board drop slots if it's your turn and this tile can be played/cheated
        if (canPlayOnBoard) {
          selectedTileId = tile.id;
          window.DominoBoardUI.renderBoard(
            $('boardContainer'),
            g,
            tile,
            (arm) => {
              sendWS({ type: 'play_tile', tileId: tile.id, arm });
              selectedTileId = null;
            },
            (nodeUid) => sendWS({ type: 'catch_cheat', nodeUid }),
            false
          );
        }
      });

      el.addEventListener('dragend', () => {
        draggingHandTileId = null;
        el.classList.remove('dragging');
      });

      // Drag-over & drop onto another hand tile -> reorder user's hand!
      el.addEventListener('dragover', (e) => {
        if (!draggingHandTileId || draggingHandTileId === tile.id) return;
        e.preventDefault();
        el.classList.add('sort-over');
      });
      el.addEventListener('dragleave', () => el.classList.remove('sort-over'));
      el.addEventListener('drop', (e) => {
        e.preventDefault();
        el.classList.remove('sort-over');
        if (!draggingHandTileId || draggingHandTileId === tile.id) return;
        const fromIdx = handOrder.indexOf(draggingHandTileId);
        const toIdx = handOrder.indexOf(tile.id);
        if (fromIdx !== -1 && toIdx !== -1) {
          handOrder.splice(fromIdx, 1);
          handOrder.splice(toIdx, 0, draggingHandTileId);
          draggingHandTileId = null;
          renderGameTable();
        }
      });

      if (canPlayOnBoard) {
        // Clicking a tile ONLY selects/deselects it (never auto-places directly!)
        el.addEventListener('click', () => {
          selectedTileId = isSelected ? null : tile.id;
          renderGameTable();
        });
      }

      tray.appendChild(el);
    }
    prevHandIds = new Set(myHand.map((x) => x.id));
  }

  function renderRoundEndOverlay(g) {
    const overlay = $('roundOverlay');
    if (g.phase !== 'round_end' && g.phase !== 'match_end') {
      overlay.classList.add('hidden');
      return;
    }

    const s = g.lastRoundSummary || {};
    const isMatchEnd = g.phase === 'match_end';
    let title = isMatchEnd ? `🏆 ${t('matchOver')}` : t('dominoWin');
    if (s.reason === 'instant_35') title = `🏆 ${t('instantWin35')}`;
    else if (s.reason === 'fish') title = `🐟 ${t('fishTitle')}`;
    else if (s.reason === 'fish_tie') title = `🐟 ${t('fishTie')}`;

    const winnerName =
      s.winnerSide !== null && s.winnerSide !== undefined
        ? g.teamMode === '2v2'
          ? s.winnerSide === 0
            ? `${t('teamA')} (${g.players[0].name} & ${g.players[2].name})`
            : `${t('teamB')} (${g.players[1].name} & ${g.players[3].name})`
          : g.players[s.winnerSide]?.name
        : '—';

    const handsHtml = (s.handsRevealed || [])
      .map((h) => {
        const p = g.players[h.seat];
        const tilesStr = h.tiles.map((x) => `[${x.a}|${x.b}]`).join(' ') || '✓ 0';
        return `<div class="reveal-row"><strong>${escapeHtml(p.name)}</strong><span>${tilesStr}</span><span>(${h.points})</span></div>`;
      })
      .join('');

    overlay.innerHTML = `
      <div class="round-card">
        <h2>${title}</h2>
        ${s.winnerSide !== null && s.winnerSide !== undefined ? `<p class="round-winner">${t('winner')}: <strong>${escapeHtml(winnerName)}</strong> (+${s.pointsAwarded || 0})</p>` : ''}
        ${s.forgivenUnder13 ? `<p class="muted-text">${t('under13Forgiven')}</p>` : ''}
        <div class="reveal-hands">${handsHtml}</div>
        <div class="round-actions">
          ${
            !isMatchEnd && isHost
              ? `<button class="btn btn-gold" id="btnNextRound">${t('nextRound')}</button>`
              : ''
          }
          ${
            isMatchEnd && isHost
              ? `<button class="btn btn-gold" id="btnBackLobby">${t('backToLobby')}</button>`
              : ''
          }
          ${!isHost ? `<p class="muted-text">${t('hostOnlyStart')}</p>` : ''}
        </div>
      </div>
    `;
    overlay.classList.remove('hidden');

    if ($('btnNextRound')) $('btnNextRound').onclick = () => sendWS({ type: 'next_round' });
    if ($('btnBackLobby')) $('btnBackLobby').onclick = () => sendWS({ type: 'return_lobby' });
  }

  // ============================================================
  // CIRCULAR TIMER LOOP
  // ============================================================
  function tickTimer() {
    const circle = $('activeTimerCircle');
    const label = $('activeTimerSec');
    if (circle && label && timerEndLocalMs && timerTotalSec > 0) {
      const remMs = Math.max(0, timerEndLocalMs - Date.now());
      const sec = Math.ceil(remMs / 1000);
      const frac = remMs / (timerTotalSec * 1000);
      const circ = 2 * Math.PI * 19;
      circle.style.strokeDasharray = String(circ);
      circle.style.strokeDashoffset = String(circ * (1 - frac));
      circle.classList.toggle('ring-urgent', sec <= 7);
      label.textContent = String(sec);
    }
    timerRaf = requestAnimationFrame(tickTimer);
  }

  // ============================================================
  // CHAT & SPEECH BUBBLES
  // ============================================================
  function appendChatMessage(msg) {
    const log = $('chatLog');
    if (!log) return;
    const row = document.createElement('div');
    row.className = 'chat-msg';
    row.innerHTML = `<strong>${escapeHtml(msg.fromName)}:</strong> ${escapeHtml(msg.text)}`;
    log.appendChild(row);
    log.scrollTop = log.scrollHeight;
  }

  function showSpeechBubble(seat, text, isEmoji = false) {
    if (seat === null || seat === undefined) return;
    const slot = $(`bubble_seat_${seat}`);
    if (!slot) return;
    const b = document.createElement('div');
    b.className = `speech-bubble ${isEmoji ? 'speech-emoji' : ''}`;
    b.textContent = text;
    slot.innerHTML = '';
    slot.appendChild(b);
    setTimeout(() => b.remove(), 3500);
  }

  function showInviteToast(inv) {
    const container = $('toastContainer');
    const div = document.createElement('div');
    div.className = 'toast toast-invite';
    div.innerHTML = `
      <div><strong>${escapeHtml(inv.fromUsername)}</strong> ${t('invitedYou')} (${inv.mode === 'telefon' ? 'Telefon' : '101'})</div>
      <div style="margin-top:6px;display:flex;gap:6px;">
        <button class="btn btn-gold btn-xs" id="invAccept">${t('accept')}</button>
        <button class="btn btn-ghost btn-xs" id="invDecline">${t('decline')}</button>
      </div>
    `;
    container.appendChild(div);
    div.querySelector('#invAccept').onclick = () => {
      sendWS({ type: 'join_room', code: inv.roomCode, password: inv.password || '' });
      div.remove();
    };
    div.querySelector('#invDecline').onclick = () => div.remove();
    setTimeout(() => div.remove(), 12000);
  }

  // ============================================================
  // STATIC UI & I18N WIRING
  // ============================================================
  function applyI18n() {
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = t(el.dataset.i18n);
    });
    document.querySelectorAll('[data-i18n-ph]').forEach((el) => {
      el.placeholder = t(el.dataset.i18nPh);
    });
    $('btnSound').textContent = window.DominoSound.isEnabled() ? '🔊' : '🔇';
    window.DominoAccounts.renderAuthBar();
    if (currentRoom && !currentGame) renderLobby();
    if (currentGame) renderGameTable();
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function openRulesModal(tab = '101') {
    const lang = window.I18N.getLang();
    const content = {
      AZ: {
        '101': `
          <ul class="rules-list">
            <li><strong>Məqsəd:</strong> <strong>101 xala</strong> ilk çatan oyunçu və ya komanda qalib gəlir.</li>
            <li><strong>Paylanma:</strong> Hər oyunçuya <strong>7 daş</strong> paylanır (2, 3 və ya 4 oyunçu; 4 nəfərdə 2v2 və ya fərdi).</li>
            <li><strong>Başlanğıc:</strong> 1-ci raund <strong>1-1 (bir qoşa)</strong> ilə başlayır. Növbəti raundlarda əvvəlki raundun qalibi istədiyi daşla başlayır.</li>
            <li><strong>Bazar:</strong> Gediş yoxdursa bazardan <strong>2-2 daş</strong> çəkilir. Bazarda son <strong>1–2 daş bağlı qalır</strong> (açılmır). Daş çəkmək mümkün deyilsə <strong>Pas Keç</strong> düyməsi sıxılır.</li>
            <li><strong>Saya düşmək (13 xal):</strong> İlk dəfə hesaba düşmək üçün bir raundda ən az <strong>13 xal</strong> yığmaq lazımdır. 13-dən az olarsa sayılmır (0 xal).</li>
            <li><strong>Xüsusi daş:</strong> Uduzan tərəfin əlində <strong>təkcə 0-0</strong> qalarsa <strong>10 xal</strong> sayılır. 6-6 normal 12 xaldır.</li>
            <li><strong>Balıq (Bağlanma):</strong> Heç kim gediş edə bilmədikdə əlində ən az xal qalan tərəf raundu qazanır və rəqibin əlindəki xalları alır (bərabərlikdə 0 xal).</li>
          </ul>`,
        telefon: `
          <ul class="rules-list">
            <li><strong>Məqsəd:</strong> <strong>365 xala</strong> çatmaq (365 keçilsə belə cari raund sonuna qədər oynanılır).</li>
            <li><strong>Başlanğıc:</strong> 1-ci raund <strong>2-3</strong> daşı ilə başlayır (dərhal <strong>+5 xal</strong>!).</li>
            <li><strong>5-ə bölünmə qaydası:</strong> Hər gedişdən sonra açıq uclardakı xalların cəmi <strong>5-ə bölünürsə</strong> (5, 10, 15, 20, 25, 30...), həmin xal dərhal yazılır. Açıq ucda qalan qoşa daş ikiqat sayılır (məs. 5-5 = 10).</li>
            <li><strong>Əsas Qoşa (Telefon):</strong> Stola qoyulan ilk qoşa yox, <strong>sağ və sol tərəfi doldurulan ilk qoşa</strong> əsas qoşa olur və <strong>yuxarı-aşağı 4 istiqamət</strong> açılır.</li>
            <li><strong>35 Xal — Dərhal Qələbə:</strong> Gediş zamanı açıq ucların cəmi düz <strong>35</strong> olarsa, həmin tərəf <strong>dərhal oyunu qazanır!</strong></li>
            <li><strong>Raund sonu:</strong> Rəqibin əlində qalan xalların cəmi <strong>yuxarı 5-ə yuvarlaqlaşdırılır</strong> (məs. 8 → 10, 11 → 15).</li>
          </ul>`,
        firildaq: `
          <ul class="rules-list">
            <li><strong>Fırıldaq etmək:</strong> Öz növbənizdə uyğun olmayan daşı masadakı istənilən açıq uca (🤫) sürüşdürüb qoya bilərsiniz.</li>
            <li><strong>Tutmaq (2 addım):</strong> 1) <strong>🚨 Tut! (Fırıldaq)</strong> düyməsini sıxın → 2) Masada şübhəli daşı seçin.</li>
            <li><strong>Vaxt pəncərəsi:</strong> Fırıldağı yalnız <strong>növbəti oyunçu gediş etməmişdən əvvəl</strong> (istənilən rəqib) tuta bilər. Növbəti oyunçu daş qoyarsa və ya pas keçərsə artıq tutmaq olmaz!</li>
            <li><strong>Cərimə:</strong> Tutulan fırıldaqçının xalından <strong>−25 xal</strong> çıxılır (xal 0-dan aşağı mənfiyə düşə bilər!) və daş əlinə qaytarılır. Yalançı ittiham edən tərəfə <strong>−10 xal</strong> cərimə yazılır.</li>
          </ul>`,
      },
      TR: {
        '101': `<ul class="rules-list"><li><strong>Hedef:</strong> <strong>101 puana</strong> ilk ulaşan kazanır.</li><li><strong>Başlangıç:</strong> 1. el <strong>1-1</strong> ile başlar. Sonraki elleri önceki elin kazananı başlatır.</li><li><strong>Bazar:</strong> Hamle yoksa 2'şer taş çekilir, son 1–2 taş kapalı kalır.</li><li><strong>13 Puan Eşiği:</strong> Hesaba girmek için tek elde en az <strong>13 puan</strong> gerekir.</li><li><strong>0-0 Kuralı:</strong> Elde tek başına 0-0 kalırsa <strong>10 puan</strong> sayılır.</li></ul>`,
        telefon: `<ul class="rules-list"><li><strong>Hedef:</strong> <strong>365 puan</strong> (el bitene kadar devam eder). 1. el <strong>2-3</strong> (+5) ile başlar.</li><li><strong>5'in Katları:</strong> Açık uçların toplamı 5'e bölünürse puan anında yazılır. Uçtaki çiftler 2 kat sayılır.</li><li><strong>Telefon (Spinner):</strong> Sağ ve solu doldurulan <strong>ilk çift taş</strong> 4 yöne açılır.</li><li><strong>35 Puan:</strong> Uçların toplamı <strong>35</strong> olursa anında maç kazanılır!</li><li><strong>El Sonu:</strong> Rakibin kalan puanları yukarı 5'e yuvarlanır (11 → 15).</li></ul>`,
        firildaq: `<ul class="rules-list"><li><strong>Hile:</strong> Sıranızda uymayan bir taşı herhangi bir uca (🤫) sürükleyip bırakabilirsiniz.</li><li><strong>Yakalama:</strong> 1) <strong>🚨 Yakala!</strong> butonuna basın → 2) Masadaki hileli taşı seçin.</li><li><strong>Süre:</strong> Bir sonraki oyuncu hamle yapmadan önce herhangi bir rakip yakalayabilir.</li><li><strong>Ceza:</strong> Yakalanan hileciye <strong>−25 puan</strong> (eksiye düşebilir), yanlış suçlamaya <strong>−10 puan</strong>.</li></ul>`,
      },
      EN: {
        '101': `<ul class="rules-list"><li><strong>Goal:</strong> First player or team to reach <strong>101 points</strong> wins.</li><li><strong>Deal & Start:</strong> 7 tiles each. Round 1 starts with <strong>1-1</strong>; subsequent rounds start with the previous winner.</li><li><strong>Bazar:</strong> Draw <strong>2 tiles at a time</strong> when stuck; the last 1–2 tiles stay closed. Click <strong>Pass</strong> when unable to draw.</li><li><strong>13-Point Opening:</strong> You must score at least <strong>13 points</strong> in one round to open your scoreboard.</li><li><strong>Special Tile:</strong> Holding <strong>only 0-0</strong> at round end counts as <strong>10 points</strong> (6-6 = 12).</li><li><strong>Fish (Blocked):</strong> Lowest hand wins and scores the losing side's remaining pips (tie = 0).</li></ul>`,
        telefon: `<ul class="rules-list"><li><strong>Goal:</strong> Reach <strong>365 points</strong> (finish the round before ending the match). Round 1 starts with <strong>2-3</strong> (+5).</li><li><strong>All Fives:</strong> Whenever the open ends sum to a multiple of 5, you score those points automatically. Doubles on open ends count 2× (e.g. 5-5 = 10).</li><li><strong>Telefon Spinner:</strong> The <strong>first double with both left &amp; right sides filled</strong> opens 4-way branching.</li><li><strong>35 Instant Win:</strong> Making the open ends sum to <strong>35</strong> wins the entire match instantly!</li><li><strong>Round End:</strong> Losing side's leftover pips are rounded <strong>up to the nearest 5</strong> (8 → 10, 11 → 15).</li></ul>`,
        firildaq: `<ul class="rules-list"><li><strong>Cheating:</strong> On your turn, you may drag a non-matching tile onto any open end (🤫).</li><li><strong>Catching (2 Steps):</strong> 1) Click <strong>🚨 Catch Cheat!</strong> → 2) Click the suspicious tile on the board.</li><li><strong>Catch Window:</strong> Any opponent can catch a cheat <strong>only before the next player plays or passes</strong>.</li><li><strong>Penalties:</strong> Caught cheater loses <strong>−25 pts</strong> (can go below 0!) and the tile returns to their hand. False accusation costs <strong>−10 pts</strong>.</li></ul>`,
      },
      RU: {
        '101': `<ul class="rules-list"><li><strong>Цель:</strong> Первым набрать <strong>101 очко</strong>.</li><li><strong>Старт:</strong> 1-й раунд начинается с <strong>1-1</strong>.</li><li><strong>Базар:</strong> Если нет хода, берут по 2 кости; последние 1–2 кости закрыты.</li><li><strong>Порог 13:</strong> Для открытия счёта нужно набрать минимум <strong>13 очков</strong> за раунд.</li><li><strong>0-0:</strong> Если на руках осталась только 0-0, она даёт <strong>10 очков</strong>.</li></ul>`,
        telefon: `<ul class="rules-list"><li><strong>Цель:</strong> Набрать <strong>365 очков</strong> (раунд доигрывается до конца). 1-й раунд начинается с <strong>2-3</strong> (+5).</li><li><strong>Кратно 5:</strong> Если сумма открытых концов делится на 5, очки начисляются сразу. Дубль на конце считается вдвойне.</li><li><strong>Телефон:</strong> <strong>Первый дубль, закрытый с обеих сторон</strong>, открывает 4 направления.</li><li><strong>35 очков:</strong> Сумма <strong>35</strong> — мгновенная победа в матче!</li><li><strong>Конец раунда:</strong> Очки проигравших округляются вверх до 5 (11 → 15).</li></ul>`,
        firildaq: `<ul class="rules-list"><li><strong>Обман:</strong> В свой ход можно перетащить неподходящую кость на любой край (🤫).</li><li><strong>Поймать:</strong> 1) Нажмите <strong>🚨 Поймать!</strong> → 2) Выберите кость на столе.</li><li><strong>Окно:</strong> Поймать можно только <strong>до хода следующего игрока</strong>.</li><li><strong>Штраф:</strong> Пойманный теряет <strong>−25 очков</strong> (может уйти в минус), ложное обвинение — <strong>−10 очков</strong>.</li></ul>`,
      },
    };
    const c = content[lang] || content.EN;
    const overlay = $('modalOverlay');
    $('modalTitle').textContent = `📖 ${t('rulesTitle')}`;
    $('modalBody').innerHTML = `
      <div class="modal-tabs">
        <button class="tab-btn ${tab === '101' ? 'active' : ''}" id="rTab101">${t('mode101')}</button>
        <button class="tab-btn ${tab === 'telefon' ? 'active' : ''}" id="rTabTel">${t('modeTelefon')}</button>
        <button class="tab-btn ${tab === 'firildaq' ? 'active' : ''}" id="rTabFir">${t('cheatingLabel')}</button>
      </div>
      <div class="rules-body">${c[tab] || c['101']}</div>
    `;
    overlay.classList.remove('hidden');
    $('rTab101').onclick = () => openRulesModal('101');
    $('rTabTel').onclick = () => openRulesModal('telefon');
    $('rTabFir').onclick = () => openRulesModal('firildaq');
  }

  function initUI() {
    // Language switcher
    const langSel = $('langSelect');
    langSel.value = window.I18N.getLang();
    langSel.onchange = () => {
      window.I18N.setLang(langSel.value);
      applyI18n();
    };

    // Sound toggle
    $('btnSound').onclick = () => {
      window.DominoSound.setEnabled(!window.DominoSound.isEnabled());
      $('btnSound').textContent = window.DominoSound.isEnabled() ? '🔊' : '🔇';
    };

    // Rules & Feedback modals
    $('btnRules').onclick = () => openRulesModal('101');
    $('btnFeedback').onclick = () => window.DominoAccounts.openFeedbackModal();

    // Guest name input
    $('guestNameInput').value = guestName;
    $('guestNameInput').onchange = () => {
      guestName = $('guestNameInput').value.trim().slice(0, 24) || guestName;
      localStorage.setItem('domino_guest_name', guestName);
      sendWS({ type: 'hello', clientId, name: guestName });
    };

    // Create room form
    $('createRoomForm').onsubmit = (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      sendWS({
        type: 'create_room',
        options: {
          name: fd.get('name') || `${guestName}'s Masa`,
          mode: fd.get('mode'),
          playerCount: Number(fd.get('playerCount')),
          teamMode: fd.get('teamMode'),
          turnSeconds: Number(fd.get('turnSeconds')),
          allowCheating: fd.get('allowCheating') === '1',
          password: fd.get('password') || '',
        },
      });
    };

    // Join by code form
    $('joinCodeForm').onsubmit = (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      sendWS({
        type: 'join_room',
        code: fd.get('code'),
        password: fd.get('password') || '',
      });
    };

    $('btnRefreshRooms').onclick = () => sendWS({ type: 'list_rooms' });

    // Lobby controls
    $('btnCopyLink').onclick = () => {
      if (!currentRoom) return;
      const url = `${location.origin}${location.pathname}?room=${currentRoom.code}`;
      navigator.clipboard?.writeText(url).catch(() => {});
      showToast(t('linkCopied'), 'toast-gold');
    };
    $('btnAddBot').onclick = () => sendWS({ type: 'add_bot' });
    $('btnStartMatch').onclick = () => sendWS({ type: 'start_match' });
    $('btnLeaveLobby').onclick = () => sendWS({ type: 'leave_room' });
    $('btnLeaveGame').onclick = () => sendWS({ type: 'leave_room' });

    const syncSettings = () => {
      sendWS({
        type: 'update_settings',
        settings: {
          mode: $('setMode').value,
          playerCount: Number($('setPlayers').value),
          teamMode: $('setTeamMode').value,
          turnSeconds: Number($('setTimer').value),
          allowCheating: $('setCheating').value === '1',
        },
      });
    };
    for (const id of ['setMode', 'setPlayers', 'setTeamMode', 'setTimer', 'setCheating']) {
      $(id).onchange = syncSettings;
    }

    // Chat & reactions
    $('chatForm').onsubmit = (e) => {
      e.preventDefault();
      const input = $('chatInput');
      const text = input.value.trim();
      if (!text) return;
      sendWS({ type: 'chat', text });
      input.value = '';
    };
    document.querySelectorAll('.react-btn').forEach((b) => {
      b.onclick = () => sendWS({ type: 'reaction', emoji: b.dataset.emoji });
    });

    // Modal close & popover dismiss
    $('btnCloseModal').onclick = () => window.DominoAccounts.closeModal();
    $('modalOverlay').onclick = (e) => {
      if (e.target.id === 'modalOverlay') window.DominoAccounts.closeModal();
    };
    document.addEventListener('click', (e) => {
      const pop = $('hostPopover');
      if (!pop.contains(e.target) && !e.target.closest('.player-hud')) {
        pop.classList.add('hidden');
      }
    });

    window.addEventListener('resize', () => {
      if (currentGame) renderGameTable();
    });

    // Init Accounts & WebSocket
    window.DominoAccounts.init({
      onAuthChange: (user, token) => {
        $('guestNameBox').classList.toggle('hidden', Boolean(user));
        if (ws && ws.readyState === WebSocket.OPEN) {
          sendWS({
            type: 'hello',
            clientId,
            name: user ? user.username : guestName,
            token: token || undefined,
          });
        }
      },
      onInviteFriend: (targetUserId) => {
        if (!currentRoom) {
          showToast('Create or join a room first!', 'toast-warn');
          return;
        }
        sendWS({ type: 'invite_friend', targetUserId });
      },
    });

    applyI18n();
    connectWS();
    tickTimer();
  }

  document.addEventListener('DOMContentLoaded', initUI);
})();
