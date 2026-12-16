'use strict';

/**
 * Domino Çayxana — Zero-dependency HTTP/HTTPS + WebSocket Multi-Lobby Server.
 * Supports Domino 101 and Domino Telefon (All Fives) with Smart Bots,
 * Account System, Separate ELOs, Friends, Room Invites, and Mobile/Desktop UI.
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { getOrCreateCert, getLanIPs } = require('./tls');
const { SimpleWSServer } = require('./ws');
const { DominoGame } = require('./engine/game');
const { chooseBotAction } = require('./engine/bot');
const { handleApi } = require('./api');
const db = require('./db');
const auth = require('./auth');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const CERT_DIR = path.join(__dirname, '..', 'certs');
const IS_CLOUD = Boolean(process.env.RENDER || process.env.PORT || process.env.NODE_ENV === 'production');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

const BOT_NAMES = ['Elşən (Bot)', 'Rəşad (Bot)', 'Tural (Bot)', 'Nigar (Bot)', 'Kənan (Bot)', 'Leyla (Bot)'];

function genRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) out += chars[crypto.randomInt(0, chars.length)];
  return out;
}

// ============================================================
// ROOM MANAGER
// ============================================================
const rooms = new Map();        // roomCode -> Room
const onlineUsers = new Map();  // userId -> Set<WSClient>

class Room {
  constructor(code, hostClient, options = {}) {
    this.code = code;
    this.name = String(options.name || `${hostClient.name}'s Table`).slice(0, 32);
    this.password = options.password ? String(options.password).slice(0, 32) : '';
    this.mode = options.mode === 'telefon' ? 'telefon' : '101';
    this.playerCount = [2, 3, 4].includes(Number(options.playerCount)) ? Number(options.playerCount) : 4;
    this.teamMode = this.playerCount === 4 && options.teamMode === '2v2' ? '2v2' : 'ffa';
    this.turnSeconds = [0, 15, 30, 60].includes(Number(options.turnSeconds)) ? Number(options.turnSeconds) : 30;
    this.allowCheating = options.allowCheating !== undefined ? Boolean(options.allowCheating) : true;

    this.hostId = hostClient.clientId;
    this.seats = new Array(this.playerCount).fill(null);
    this.spectators = new Map(); // clientId -> client
    this.mutedClients = new Set();
    this.game = null;
    this.turnTimer = null;
    this.turnDeadline = null;
    this.botTimer = null;
    this.cleanupTimer = null;
    this.createdAt = Date.now();
  }

  getAllClients() {
    const list = [];
    for (const s of this.seats) {
      if (s && !s.isBot && s.client) list.push(s.client);
    }
    for (const c of this.spectators.values()) list.push(c);
    return list;
  }

  getHumanCount() {
    let n = 0;
    for (const s of this.seats) {
      if (s && !s.isBot && s.client && s.client.readyState === 1) n++;
    }
    return n + this.spectators.size;
  }

  findSeatByClientId(clientId) {
    return this.seats.findIndex((s) => s && !s.isBot && s.id === clientId);
  }

  addPlayer(client) {
    this.cancelCleanup();

    // Reconnecting into an existing seat?
    const existing = this.findSeatByClientId(client.clientId);
    if (existing !== -1) {
      this.seats[existing].client = client;
      this.seats[existing].connected = true;
      client.roomCode = this.code;
      this.broadcastState();
      return { role: 'player', seat: existing };
    }

    // Try taking an empty seat first
    let seatIdx = this.seats.findIndex((s) => s === null);
    // If no empty seat, replace a bot seat! (both in lobby & mid-game)
    if (seatIdx === -1) {
      seatIdx = this.seats.findIndex((s) => s && s.isBot);
    }

    if (seatIdx !== -1) {
      this._assignHumanToSeat(seatIdx, client);
      return { role: 'player', seat: seatIdx };
    }

    // Otherwise join as spectator
    this.spectators.set(client.clientId, client);
    client.roomCode = this.code;
    this.broadcastState();
    return { role: 'spectator', seat: null };
  }

  _assignHumanToSeat(seatIdx, client) {
    const entry = {
      id: client.clientId,
      name: client.name,
      avatar: client.avatar || null,
      username: client.username || null,
      userId: client.userId || null,
      isBot: false,
      connected: true,
      client,
    };
    this.seats[seatIdx] = entry;
    this.spectators.delete(client.clientId);
    client.roomCode = this.code;

    // Sync into active game if mid-game
    if (this.game && this.game.players[seatIdx]) {
      const gp = this.game.players[seatIdx];
      gp.id = entry.id;
      gp.name = entry.name;
      gp.isBot = false;
      gp.avatar = entry.avatar;
      gp.username = entry.username;
      gp.userId = entry.userId;
      // If it was currently this bot's turn, cancel bot timer & start human turn timer
      if (this.game.phase === 'playing' && this.game.currentSeat === seatIdx) {
        clearTimeout(this.botTimer);
        this.scheduleTurnTimer();
      }
    }

    this.broadcastState();
  }

  takeBotSeat(client, targetSeatIdx) {
    if (targetSeatIdx < 0 || targetSeatIdx >= this.playerCount) return;
    const target = this.seats[targetSeatIdx];
    if (!target || !target.isBot) return;

    // Vacate old seat if player was already seated
    const prevSeat = this.findSeatByClientId(client.clientId);
    if (prevSeat !== -1 && !this.game) {
      this.seats[prevSeat] = null;
    } else if (prevSeat !== -1 && this.game) {
      return; // Already playing in another seat
    }
    this._assignHumanToSeat(targetSeatIdx, client);
  }

  removeClient(client, replaceWithBotIfPlaying = false) {
    const seatIdx = this.findSeatByClientId(client.clientId);
    if (seatIdx !== -1) {
      if (this.game && this.game.phase !== 'match_end') {
        if (replaceWithBotIfPlaying) {
          this._replaceSeatWithBot(seatIdx);
        } else {
          this.seats[seatIdx].connected = false;
          this.seats[seatIdx].client = null;
        }
      } else {
        this.seats[seatIdx] = null;
      }
    }
    this.spectators.delete(client.clientId);
    client.roomCode = null;

    // Transfer host if host left
    if (this.hostId === client.clientId) {
      const nextHuman = this.seats.find((s) => s && !s.isBot && s.client);
      if (nextHuman) this.hostId = nextHuman.id;
      else {
        const firstSpec = this.spectators.values().next().value;
        if (firstSpec) this.hostId = firstSpec.clientId;
      }
    }

    if (this.getHumanCount() === 0) {
      this.scheduleCleanup();
    } else {
      this.broadcastState();
    }
  }

  _replaceSeatWithBot(seatIdx) {
    const botName = BOT_NAMES[seatIdx % BOT_NAMES.length];
    const botEntry = {
      id: `bot_${this.code}_${seatIdx}_${Date.now()}`,
      name: botName,
      avatar: null,
      username: null,
      userId: null,
      isBot: true,
      connected: true,
      client: null,
    };
    this.seats[seatIdx] = botEntry;
    if (this.game && this.game.players[seatIdx]) {
      const gp = this.game.players[seatIdx];
      gp.id = botEntry.id;
      gp.name = botEntry.name;
      gp.isBot = true;
      gp.avatar = null;
      gp.username = null;
      gp.userId = null;
      if (this.game.phase === 'playing' && this.game.currentSeat === seatIdx) {
        this.scheduleBotMove();
      }
    }
  }

  updateSettings(client, settings) {
    if (client.clientId !== this.hostId || this.game) return;
    if (settings.mode === '101' || settings.mode === 'telefon') this.mode = settings.mode;
    if ([2, 3, 4].includes(Number(settings.playerCount))) {
      const newCount = Number(settings.playerCount);
      if (newCount !== this.playerCount) {
        // Re-pack existing humans into new seat array
        const humans = this.seats.filter((s) => s && !s.isBot);
        this.playerCount = newCount;
        this.seats = new Array(newCount).fill(null);
        humans.forEach((h, i) => {
          if (i < newCount) this.seats[i] = h;
          else if (h.client) this.spectators.set(h.id, h.client);
        });
      }
    }
    this.teamMode = this.playerCount === 4 && settings.teamMode === '2v2' ? '2v2' : 'ffa';
    if ([0, 15, 30, 60].includes(Number(settings.turnSeconds))) {
      this.turnSeconds = Number(settings.turnSeconds);
    }
    if (settings.allowCheating !== undefined) {
      this.allowCheating = Boolean(settings.allowCheating);
    }
    this.broadcastState();
  }

  addBot(client) {
    if (client.clientId !== this.hostId || this.game) return;
    const emptyIdx = this.seats.findIndex((s) => s === null);
    if (emptyIdx === -1) return;
    this._replaceSeatWithBot(emptyIdx);
    this.broadcastState();
  }

  removeBot(client, seatIdx) {
    if (client.clientId !== this.hostId || this.game) return;
    if (this.seats[seatIdx] && this.seats[seatIdx].isBot) {
      this.seats[seatIdx] = null;
      this.broadcastState();
    }
  }

  swapSeat(client, targetSeat) {
    if (this.game) return;
    if (targetSeat < 0 || targetSeat >= this.playerCount) return;
    const curSeat = this.findSeatByClientId(client.clientId);
    if (this.seats[targetSeat] === null) {
      if (curSeat !== -1) {
        this.seats[targetSeat] = this.seats[curSeat];
        this.seats[curSeat] = null;
      } else {
        this._assignHumanToSeat(targetSeat, client);
        return;
      }
      this.broadcastState();
    } else if (this.seats[targetSeat].isBot) {
      this.takeBotSeat(client, targetSeat);
    }
  }

  kickPlayer(hostClient, targetSeat) {
    if (hostClient.clientId !== this.hostId) return;
    const target = this.seats[targetSeat];
    if (!target || target.isBot || target.id === this.hostId) return;
    if (target.client) {
      target.client.send({ type: 'kicked', roomCode: this.code });
      target.client.roomCode = null;
    }
    if (this.game && this.game.phase !== 'match_end') {
      this._replaceSeatWithBot(targetSeat);
    } else {
      this.seats[targetSeat] = null;
    }
    this.broadcastState();
  }

  toggleMute(hostClient, targetClientId) {
    if (hostClient.clientId !== this.hostId) return;
    if (this.mutedClients.has(targetClientId)) this.mutedClients.delete(targetClientId);
    else this.mutedClients.add(targetClientId);
    this.broadcastState();
  }

  startMatch(client) {
    if (client.clientId !== this.hostId) return;
    // Auto-fill any empty seats with Smart Bots
    for (let i = 0; i < this.playerCount; i++) {
      if (!this.seats[i]) this._replaceSeatWithBot(i);
    }

    this.game = new DominoGame({
      mode: this.mode,
      playerCount: this.playerCount,
      teamMode: this.teamMode,
      turnSeconds: this.turnSeconds,
      allowCheating: this.allowCheating,
      players: this.seats.map((s) => ({
        id: s.id,
        name: s.name,
        isBot: s.isBot,
        avatar: s.avatar,
        username: s.username,
        userId: s.userId,
      })),
    });

    this.game.startNextRound();
    this.broadcastState();
    this.afterTurnAdvance();
  }

  startNextRound(client) {
    if (!this.game || this.game.phase !== 'round_end') return;
    if (client.clientId !== this.hostId) return;
    this.game.startNextRound();
    this.broadcastState();
    this.afterTurnAdvance();
  }

  returnToLobby(client) {
    if (client.clientId !== this.hostId) return;
    clearTimeout(this.turnTimer);
    clearTimeout(this.botTimer);
    this.turnDeadline = null;
    this.game = null;
    this.broadcastState();
  }

  handleAction(client, msg) {
    if (!this.game || this.game.phase !== 'playing') return;
    const seat = this.findSeatByClientId(client.clientId);
    if (seat === -1) return;

    // Catch Cheat can be triggered by ANY seated opponent at any time during play!
    if (msg.type === 'catch_cheat') {
      try {
        const res = this.game.catchCheat(seat, msg.nodeUid);
        this.broadcast({ type: 'game_event', event: res });
        this.broadcastState();
        if (res.type === 'catch_success') this.afterTurnAdvance();
      } catch (err) {
        client.send({ type: 'error', message: err.message });
      }
      return;
    }

    if (seat !== this.game.currentSeat) return;

    try {
      if (msg.type === 'play_tile') {
        const res = this.game.playTile(seat, msg.tileId, msg.arm);
        this.broadcast({ type: 'game_event', event: res });
        this.broadcastState();
        this.afterTurnAdvance();
      } else if (msg.type === 'draw_bazar') {
        const res = this.game.drawFromBazar(seat);
        this.broadcast({ type: 'game_event', event: { type: 'draw', seat, count: res.drawn.length } });
        this.broadcastState();
        // Same player continues their turn; refresh turn timer
        this.scheduleTurnTimer();
      } else if (msg.type === 'pass_turn') {
        const res = this.game.passTurn(seat);
        this.broadcast({ type: 'game_event', event: res });
        this.broadcastState();
        this.afterTurnAdvance();
      }
    } catch (err) {
      client.send({ type: 'error', message: err.message });
    }
  }

  afterTurnAdvance() {
    clearTimeout(this.turnTimer);
    clearTimeout(this.botTimer);
    this.turnDeadline = null;

    if (!this.game) return;
    if (this.game.phase === 'match_end') {
      this._recordMatchIfAllHuman();
      return;
    }
    if (this.game.phase !== 'playing') return;

    const cur = this.game.players[this.game.currentSeat];
    if (cur && cur.isBot) {
      this.scheduleBotMove();
    } else {
      this.scheduleTurnTimer();
    }
  }

  scheduleBotMove() {
    clearTimeout(this.botTimer);
    this.botTimer = setTimeout(() => {
      if (!this.game || this.game.phase !== 'playing') return;
      const seat = this.game.currentSeat;
      if (!this.game.players[seat]?.isBot) return;

      // Bots have a 40% chance to notice and catch the immediately preceding opponent's cheat!
      if (this.game.allowCheating && this.game.catchableCheatUid !== null) {
        const mySide = this.game.getSideOfSeat(seat);
        const cheat = this.game.board.nodes.find((n) => n.uid === this.game.catchableCheatUid);
        if (cheat && cheat.cheaterSeat !== null && this.game.getSideOfSeat(cheat.cheaterSeat) !== mySide && Math.random() < 0.4) {
          const res = this.game.catchCheat(seat, cheat.uid);
          this.broadcast({ type: 'game_event', event: res });
          this.broadcastState();
          this.afterTurnAdvance();
          return;
        }
      }

      const action = chooseBotAction(this.game, seat);
      try {
        if (action.type === 'play') {
          const res = this.game.playTile(seat, action.tileId, action.arm);
          this.broadcast({ type: 'game_event', event: res });
          this.broadcastState();
          this.afterTurnAdvance();
        } else if (action.type === 'draw') {
          const res = this.game.drawFromBazar(seat);
          this.broadcast({ type: 'game_event', event: { type: 'draw', seat, count: res.drawn.length } });
          this.broadcastState();
          this.scheduleBotMove(); // Bot may need another draw or play
        } else {
          const res = this.game.passTurn(seat);
          this.broadcast({ type: 'game_event', event: res });
          this.broadcastState();
          this.afterTurnAdvance();
        }
      } catch (err) {
        console.error('[Bot Error]', err.message);
      }
    }, 650);
  }

  scheduleTurnTimer() {
    clearTimeout(this.turnTimer);
    if (!this.turnSeconds || this.turnSeconds <= 0) {
      this.turnDeadline = null;
      return;
    }
    this.turnDeadline = Date.now() + this.turnSeconds * 1000;
    this.broadcast({ type: 'timer_sync', turnRemainingMs: this.turnSeconds * 1000 });

    this.turnTimer = setTimeout(() => {
      if (!this.game || this.game.phase !== 'playing') return;
      const seat = this.game.currentSeat;
      const action = chooseBotAction(this.game, seat);
      try {
        if (action.type === 'play') {
          const res = this.game.playTile(seat, action.tileId, action.arm);
          this.broadcast({ type: 'game_event', event: { ...res, autoPlayed: true } });
        } else if (action.type === 'draw') {
          // On timeout, draw until playable or cannot draw, then play/pass
          while (this.game.canDrawFromBazar(seat)) {
            this.game.drawFromBazar(seat);
          }
          const nextAct = chooseBotAction(this.game, seat);
          if (nextAct.type === 'play') {
            const res = this.game.playTile(seat, nextAct.tileId, nextAct.arm);
            this.broadcast({ type: 'game_event', event: { ...res, autoPlayed: true } });
          } else {
            const res = this.game.passTurn(seat);
            this.broadcast({ type: 'game_event', event: { ...res, autoPlayed: true } });
          }
        } else {
          const res = this.game.passTurn(seat);
          this.broadcast({ type: 'game_event', event: { ...res, autoPlayed: true } });
        }
        this.broadcastState();
        this.afterTurnAdvance();
      } catch (err) {
        console.error('[Timeout Auto-play Error]', err.message);
      }
    }, this.turnSeconds * 1000);
  }

  async _recordMatchIfAllHuman() {
    try {
      if (!this.game) return;
      // Record ELO & stats ONLY when every seated player is a signed-in human (no bots, no guests)
      const players = this.game.players;
      if (players.some((p) => p.isBot || !p.userId)) return;

      const mode = this.game.mode;
      const eloCol = mode === 'telefon' ? 'elo_telefon' : 'elo_101';
      const gamesCol = mode === 'telefon' ? 'games_telefon' : 'games_101';
      const winsCol = mode === 'telefon' ? 'wins_telefon' : 'wins_101';

      const userDocs = [];
      for (const p of players) {
        const u = await db.getUserById(p.userId);
        if (!u) return;
        userDocs.push({ player: p, user: u });
      }

      const eloInput = userDocs.map(({ player, user }) => {
        const side = this.game.getSideOfSeat(player.seat);
        return {
          userId: user.id,
          elo: user[eloCol] ?? 1000,
          won: side === this.game.matchWinnerSide,
          side,
        };
      });
      const deltas = auth.calculateEloDeltas(eloInput);

      const participants = [];
      for (const { player, user } of userDocs) {
        const side = this.game.getSideOfSeat(player.seat);
        const won = side === this.game.matchWinnerSide;
        const eloBefore = user[eloCol] ?? 1000;
        const delta = deltas[user.id] || 0;
        const eloAfter = Math.max(100, eloBefore + delta);
        const bestMove = this.game.stats.highestTelefonMove[player.id] || 0;
        const fishWins = this.game.stats.fishWins[player.id] || 0;

        await db.updateUser(user.id, {
          [eloCol]: eloAfter,
          [gamesCol]: (user[gamesCol] || 0) + 1,
          [winsCol]: (user[winsCol] || 0) + (won ? 1 : 0),
          highest_telefon_move: Math.max(user.highest_telefon_move || 0, bestMove),
          fish_wins: (user.fish_wins || 0) + fishWins,
        });

        participants.push({
          userId: user.id,
          username: user.username,
          seat: player.seat,
          team: player.team,
          score: this.game.scores[side],
          won,
          eloBefore,
          eloAfter,
          eloDelta: delta,
          highestTelefonMove: bestMove,
          fishWins,
        });
      }

      await db.recordMatch({
        mode,
        player_count: this.game.playerCount,
        team_mode: this.game.teamMode,
        participants,
        participant_ids: participants.map((p) => p.userId),
        winner_side: this.game.matchWinnerSide,
        instant_win_35: this.game.instantWin35,
        rounds_played: this.game.roundNumber,
      });

      this.broadcast({ type: 'elo_update', mode, participants });
    } catch (err) {
      console.error('[Match Record Error]', err.message);
    }
  }

  broadcast(payload) {
    for (const c of this.getAllClients()) {
      c.send(payload);
    }
  }

  broadcastState() {
    const turnRemainingMs = this.turnDeadline ? Math.max(0, this.turnDeadline - Date.now()) : null;
    const roomInfo = {
      code: this.code,
      name: this.name,
      hasPassword: Boolean(this.password),
      mode: this.mode,
      playerCount: this.playerCount,
      teamMode: this.teamMode,
      turnSeconds: this.turnSeconds,
      allowCheating: this.allowCheating,
      hostId: this.hostId,
      mutedClients: Array.from(this.mutedClients),
      spectatorCount: this.spectators.size,
      seats: this.seats.map((s, idx) =>
        s
          ? {
              seat: idx,
              id: s.id,
              name: s.name,
              isBot: s.isBot,
              avatar: s.avatar,
              username: s.username,
              connected: s.connected,
            }
          : null
      ),
    };

    for (const c of this.getAllClients()) {
      const seat = this.findSeatByClientId(c.clientId);
      c.send({
        type: 'room_state',
        room: roomInfo,
        yourSeat: seat !== -1 ? seat : null,
        isHost: c.clientId === this.hostId,
        turnRemainingMs,
        game: this.game ? this.game.getStateForSeat(seat !== -1 ? seat : null) : null,
      });
    }
  }

  getSummary() {
    const humans = this.seats.filter((s) => s && !s.isBot).length;
    const bots = this.seats.filter((s) => s && s.isBot).length;
    return {
      code: this.code,
      name: this.name,
      mode: this.mode,
      playerCount: this.playerCount,
      teamMode: this.teamMode,
      humans,
      bots,
      inGame: Boolean(this.game),
      hasPassword: Boolean(this.password),
    };
  }

  scheduleCleanup() {
    this.cancelCleanup();
    this.cleanupTimer = setTimeout(() => {
      if (this.getHumanCount() === 0) {
        clearTimeout(this.turnTimer);
        clearTimeout(this.botTimer);
        rooms.delete(this.code);
      }
    }, 60 * 1000);
  }

  cancelCleanup() {
    if (this.cleanupTimer) {
      clearTimeout(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }
}

function registerOnlineUser(userId, client) {
  if (!onlineUsers.has(userId)) onlineUsers.set(userId, new Set());
  onlineUsers.get(userId).add(client);
}

function unregisterOnlineUser(userId, client) {
  const set = onlineUsers.get(userId);
  if (!set) return;
  set.delete(client);
  if (set.size === 0) onlineUsers.delete(userId);
}

function kickOldSessions(userId, newToken) {
  const set = onlineUsers.get(userId);
  if (!set) return;
  for (const c of set) {
    if (c.sessionToken !== newToken) {
      c.send({ type: 'session_kicked' });
      c.userId = null;
      c.sessionToken = null;
    }
  }
}

function kickBannedUser(userId) {
  const set = onlineUsers.get(userId);
  if (!set) return;
  for (const c of set) {
    c.send({ type: 'session_kicked', reason: 'banned' });
    c.close(4003);
  }
}

// ============================================================
// HTTP / HTTPS SERVER
// ============================================================
function requestHandler(req, res) {
  const urlObj = new URL(req.url, 'http://localhost');
  const pathname = urlObj.pathname;

  if (pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size, uptime: Math.floor(process.uptime()) }));
    return;
  }

  if (pathname.startsWith('/api/')) {
    handleApi(req, res, {
      isUserOnline: (uid) => onlineUsers.has(uid),
      onNewSession: (uid, token) => kickOldSessions(uid, token),
      kickBannedUser,
    });
    return;
  }

  // Static files
  let relPath = pathname === '/' ? '/index.html' : pathname;
  relPath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(PUBLIC_DIR, relPath);
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(fullPath, (err, content) => {
    if (err) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(content);
  });
}

function attachWebSocket(server) {
  const wss = new SimpleWSServer(server);

  wss.on('connection', (client) => {
    client.clientId = crypto.randomUUID();
    client.name = `Qonaq_${client.clientId.slice(0, 4)}`;
    client.avatar = null;
    client.username = null;
    client.userId = null;
    client.sessionToken = null;
    client.roomCode = null;

    client.send({ type: 'welcome', clientId: client.clientId });

    client.on('message', async (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }

      if (msg.type === 'hello') {
        if (msg.clientId && typeof msg.clientId === 'string') {
          client.clientId = msg.clientId.slice(0, 64);
        }
        if (msg.name && typeof msg.name === 'string') {
          client.name = msg.name.trim().slice(0, 24) || client.name;
        }
        if (msg.token) {
          const user = await auth.authenticateToken(msg.token);
          if (user) {
            if (client.userId) unregisterOnlineUser(client.userId, client);
            client.userId = user.id;
            client.username = user.username;
            client.name = user.username;
            client.avatar = user.avatar || null;
            client.sessionToken = msg.token;
            registerOnlineUser(user.id, client);
          }
        }
        client.send({
          type: 'hello_ack',
          clientId: client.clientId,
          name: client.name,
          rooms: Array.from(rooms.values()).map((r) => r.getSummary()),
        });
        return;
      }

      if (msg.type === 'list_rooms') {
        client.send({
          type: 'rooms_list',
          rooms: Array.from(rooms.values()).map((r) => r.getSummary()),
        });
        return;
      }

      if (msg.type === 'create_room') {
        if (client.roomCode && rooms.has(client.roomCode)) {
          rooms.get(client.roomCode).removeClient(client);
        }
        let code = genRoomCode();
        while (rooms.has(code)) code = genRoomCode();
        const room = new Room(code, client, msg.options || {});
        rooms.set(code, room);
        room.addPlayer(client);
        return;
      }

      if (msg.type === 'join_room') {
        const code = String(msg.code || '').trim().toUpperCase();
        const room = rooms.get(code);
        if (!room) {
          client.send({ type: 'error', message: 'err_room_not_found' });
          return;
        }
        if (room.password && room.password !== String(msg.password || '')) {
          client.send({ type: 'error', message: 'err_wrong_password' });
          return;
        }
        if (client.roomCode && client.roomCode !== code && rooms.has(client.roomCode)) {
          rooms.get(client.roomCode).removeClient(client);
        }
        room.addPlayer(client);
        return;
      }

      if (msg.type === 'leave_room') {
        if (client.roomCode && rooms.has(client.roomCode)) {
          rooms.get(client.roomCode).removeClient(client, true);
        }
        client.send({
          type: 'left_room',
          rooms: Array.from(rooms.values()).map((r) => r.getSummary()),
        });
        return;
      }

      if (msg.type === 'invite_friend') {
        if (!client.userId || !client.roomCode) return;
        const targetSockets = onlineUsers.get(msg.targetUserId);
        if (targetSockets) {
          const room = rooms.get(client.roomCode);
          for (const s of targetSockets) {
            s.send({
              type: 'room_invite',
              fromUsername: client.username || client.name,
              roomCode: client.roomCode,
              roomName: room ? room.name : client.roomCode,
              mode: room ? room.mode : '101',
              password: room ? room.password : '',
            });
          }
        }
        return;
      }

      const room = client.roomCode ? rooms.get(client.roomCode) : null;
      if (!room) return;

      switch (msg.type) {
        case 'update_settings':
          room.updateSettings(client, msg.settings || {});
          break;
        case 'add_bot':
          room.addBot(client);
          break;
        case 'remove_bot':
          room.removeBot(client, Number(msg.seat));
          break;
        case 'swap_seat':
        case 'take_bot_seat':
          room.swapSeat(client, Number(msg.seat));
          break;
        case 'kick_player':
          room.kickPlayer(client, Number(msg.seat));
          break;
        case 'toggle_mute':
          room.toggleMute(client, msg.targetClientId);
          break;
        case 'start_match':
          room.startMatch(client);
          break;
        case 'next_round':
          room.startNextRound(client);
          break;
        case 'return_lobby':
          room.returnToLobby(client);
          break;
        case 'play_tile':
        case 'draw_bazar':
        case 'pass_turn':
        case 'catch_cheat':
          room.handleAction(client, msg);
          break;
        case 'chat': {
          if (room.mutedClients.has(client.clientId)) return;
          const text = String(msg.text || '').trim().slice(0, 200);
          if (!text) return;
          const seat = room.findSeatByClientId(client.clientId);
          room.broadcast({
            type: 'chat',
            fromId: client.clientId,
            fromName: client.name,
            seat: seat !== -1 ? seat : null,
            text,
            ts: Date.now(),
          });
          break;
        }
        case 'reaction': {
          const emoji = String(msg.emoji || '').slice(0, 8);
          if (!emoji) return;
          const seat = room.findSeatByClientId(client.clientId);
          room.broadcast({
            type: 'reaction',
            fromId: client.clientId,
            fromName: client.name,
            seat: seat !== -1 ? seat : null,
            emoji,
          });
          break;
        }
      }
    });

    client.on('close', () => {
      if (client.userId) unregisterOnlineUser(client.userId, client);
      if (client.roomCode && rooms.has(client.roomCode)) {
        rooms.get(client.roomCode).removeClient(client, false);
      }
    });
  });

  return wss;
}

function startServer() {
  if (IS_CLOUD) {
    const port = Number(process.env.PORT) || 3000;
    const server = http.createServer(requestHandler);
    attachWebSocket(server);
    server.listen(port, '0.0.0.0', () => {
      console.log(`[Domino Çayxana] Cloud HTTP server running on port ${port}`);
    });
    return server;
  }

  // Local mode: HTTPS on port 443 (fallback to 4443 if 443 requires elevation)
  const tlsCreds = getOrCreateCert(CERT_DIR);
  const httpsServer = https.createServer(tlsCreds, requestHandler);
  attachWebSocket(httpsServer);

  const preferredPort = Number(process.env.HTTPS_PORT) || 443;
  const fallbackPort = 4443;

  const logAddresses = (port) => {
    const portSuffix = port === 443 ? '' : `:${port}`;
    console.log(`\n🎲 Domino Çayxana HTTPS server is running!`);
    console.log(`   Local:   https://localhost${portSuffix}`);
    for (const ip of getLanIPs()) {
      console.log(`   Network: https://${ip}${portSuffix}`);
    }
    console.log(`   DB Mode: ${db.USE_SUPABASE ? 'Supabase Postgres' : 'Local data/db.json'}\n`);
  };

  httpsServer.on('error', (err) => {
    if (err.code === 'EACCES' || err.code === 'EADDRINUSE') {
      console.warn(`Port ${preferredPort} unavailable (${err.code}), falling back to ${fallbackPort}...`);
      httpsServer.listen(fallbackPort, '0.0.0.0', () => logAddresses(fallbackPort));
    } else {
      throw err;
    }
  });

  httpsServer.listen(preferredPort, '0.0.0.0', () => logAddresses(preferredPort));
  return httpsServer;
}

if (require.main === module) {
  startServer();
}

module.exports = { startServer, requestHandler, attachWebSocket, Room, rooms };
