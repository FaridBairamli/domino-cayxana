'use strict';

/**
 * Unified zero-dependency Database Adapter for Domino Çayxana.
 * - Production: Supabase PostgREST (supports both legacy JWT and sb_secret_ keys)
 *   using separate `domino_users`, `domino_friendships`, `domino_matches` tables.
 * - Local fallback: JSON file at `data/db.json` (when SUPABASE_URL is not set).
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY || '';
const USE_SUPABASE = Boolean(SUPABASE_URL && SUPABASE_KEY);

const DATA_DIR = path.join(__dirname, '..', 'data');
const LOCAL_DB_PATH = process.env.DOMINO_LOCAL_DB || path.join(DATA_DIR, 'db.json');

function defaultLocalData() {
  return { users: [], friendships: [], matches: [], feedback: [] };
}

function readLocal() {
  try {
    if (!fs.existsSync(LOCAL_DB_PATH)) return defaultLocalData();
    const raw = fs.readFileSync(LOCAL_DB_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      users: Array.isArray(parsed.users) ? parsed.users : [],
      friendships: Array.isArray(parsed.friendships) ? parsed.friendships : [],
      matches: Array.isArray(parsed.matches) ? parsed.matches : [],
      feedback: Array.isArray(parsed.feedback) ? parsed.feedback : [],
    };
  } catch {
    return defaultLocalData();
  }
}

function writeLocal(data) {
  fs.mkdirSync(path.dirname(LOCAL_DB_PATH), { recursive: true });
  fs.writeFileSync(LOCAL_DB_PATH, JSON.stringify(data, null, 2));
}

function sbHeaders(extra = {}) {
  const headers = {
    apikey: SUPABASE_KEY,
    'Content-Type': 'application/json',
    ...extra,
  };
  // Legacy JWT keys require Authorization Bearer; opaque sb_secret_ keys use apikey only
  if (!SUPABASE_KEY.startsWith('sb_secret_')) {
    headers.Authorization = `Bearer ${SUPABASE_KEY}`;
  }
  return headers;
}

async function sbRequest(table, { method = 'GET', query = '', body = null, prefer = '' } = {}) {
  const url = `${SUPABASE_URL}/rest/v1/${table}${query ? '?' + query : ''}`;
  const headers = sbHeaders(prefer ? { Prefer: prefer } : {});
  const res = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  if (!res.ok) {
    const msg = (json && (json.message || json.error || json.hint)) || `Supabase ${res.status}`;
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return json;
}

// ============================================================
// USERS
// ============================================================
async function createUser(userObj) {
  const now = new Date().toISOString();
  const row = {
    id: userObj.id || crypto.randomUUID(),
    email: userObj.email ? userObj.email.toLowerCase() : null,
    username: userObj.username,
    username_lower: userObj.username.toLowerCase(),
    password_hash: userObj.password_hash || null,
    google_sub: userObj.google_sub || null,
    email_verified: Boolean(userObj.email_verified),
    otp_code: userObj.otp_code || null,
    otp_expires_at: userObj.otp_expires_at || null,
    session_token: userObj.session_token || null,
    session_expires_at: userObj.session_expires_at || null,
    avatar: userObj.avatar || null,
    bio: userObj.bio || '',
    country: userObj.country || 'AZ',
    is_admin: Boolean(userObj.is_admin),
    is_banned: Boolean(userObj.is_banned),
    // Separate ELOs & stats for 101 and Telefon
    elo_101: 1000,
    games_101: 0,
    wins_101: 0,
    elo_telefon: 1000,
    games_telefon: 0,
    wins_telefon: 0,
    highest_telefon_move: 0,
    fish_wins: 0,
    created_at: now,
    updated_at: now,
  };

  if (USE_SUPABASE) {
    const res = await sbRequest('domino_users', {
      method: 'POST',
      body: row,
      prefer: 'return=representation',
    });
    return Array.isArray(res) ? res[0] : res;
  }

  const db = readLocal();
  db.users.push(row);
  writeLocal(db);
  return row;
}

async function getUserById(id) {
  if (!id) return null;
  if (USE_SUPABASE) {
    const rows = await sbRequest('domino_users', {
      query: `id=eq.${encodeURIComponent(id)}&limit=1`,
    });
    return rows[0] || null;
  }
  return readLocal().users.find((u) => u.id === id) || null;
}

async function getUserByEmail(email) {
  if (!email) return null;
  const lower = email.toLowerCase();
  if (USE_SUPABASE) {
    const rows = await sbRequest('domino_users', {
      query: `email=eq.${encodeURIComponent(lower)}&limit=1`,
    });
    return rows[0] || null;
  }
  return readLocal().users.find((u) => u.email === lower) || null;
}

async function getUserByUsername(username) {
  if (!username) return null;
  const lower = username.toLowerCase();
  if (USE_SUPABASE) {
    const rows = await sbRequest('domino_users', {
      query: `username_lower=eq.${encodeURIComponent(lower)}&limit=1`,
    });
    return rows[0] || null;
  }
  return readLocal().users.find((u) => u.username_lower === lower) || null;
}

async function getUserByGoogleSub(sub) {
  if (!sub) return null;
  if (USE_SUPABASE) {
    const rows = await sbRequest('domino_users', {
      query: `google_sub=eq.${encodeURIComponent(sub)}&limit=1`,
    });
    return rows[0] || null;
  }
  return readLocal().users.find((u) => u.google_sub === sub) || null;
}

async function getUserBySessionToken(token) {
  if (!token) return null;
  if (USE_SUPABASE) {
    const rows = await sbRequest('domino_users', {
      query: `session_token=eq.${encodeURIComponent(token)}&limit=1`,
    });
    return rows[0] || null;
  }
  return readLocal().users.find((u) => u.session_token === token) || null;
}

async function updateUser(id, patch) {
  const updates = { ...patch, updated_at: new Date().toISOString() };
  if (updates.username) {
    updates.username_lower = updates.username.toLowerCase();
  }
  if (USE_SUPABASE) {
    const rows = await sbRequest('domino_users', {
      method: 'PATCH',
      query: `id=eq.${encodeURIComponent(id)}`,
      body: updates,
      prefer: 'return=representation',
    });
    return Array.isArray(rows) ? rows[0] : rows;
  }
  const db = readLocal();
  const idx = db.users.findIndex((u) => u.id === id);
  if (idx === -1) return null;
  db.users[idx] = { ...db.users[idx], ...updates };
  writeLocal(db);
  return db.users[idx];
}

async function listUsers(limit = 100) {
  if (USE_SUPABASE) {
    return sbRequest('domino_users', {
      query: `order=created_at.desc&limit=${limit}`,
    });
  }
  return readLocal()
    .users.slice()
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
    .slice(0, limit);
}

async function getLeaderboard(mode = '101', limit = 50) {
  const eloCol = mode === 'telefon' ? 'elo_telefon' : 'elo_101';
  const gamesCol = mode === 'telefon' ? 'games_telefon' : 'games_101';
  if (USE_SUPABASE) {
    return sbRequest('domino_users', {
      query: `is_banned=eq.false&order=${eloCol}.desc,${gamesCol}.desc&limit=${limit}`,
    });
  }
  return readLocal()
    .users.filter((u) => !u.is_banned)
    .sort((a, b) => (b[eloCol] || 1000) - (a[eloCol] || 1000) || (b[gamesCol] || 0) - (a[gamesCol] || 0))
    .slice(0, limit);
}

// ============================================================
// FRIENDSHIPS
// ============================================================
async function getFriendshipsForUser(userId) {
  if (USE_SUPABASE) {
    return sbRequest('domino_friendships', {
      query: `or=(requester_id.eq.${encodeURIComponent(userId)},addressee_id.eq.${encodeURIComponent(userId)})`,
    });
  }
  return readLocal().friendships.filter(
    (f) => f.requester_id === userId || f.addressee_id === userId
  );
}

async function createFriendship(requesterId, addresseeId) {
  const row = {
    id: crypto.randomUUID(),
    requester_id: requesterId,
    addressee_id: addresseeId,
    status: 'pending',
    created_at: new Date().toISOString(),
  };
  if (USE_SUPABASE) {
    const res = await sbRequest('domino_friendships', {
      method: 'POST',
      body: row,
      prefer: 'return=representation',
    });
    return Array.isArray(res) ? res[0] : res;
  }
  const db = readLocal();
  db.friendships.push(row);
  writeLocal(db);
  return row;
}

async function updateFriendshipStatus(id, status) {
  if (USE_SUPABASE) {
    const res = await sbRequest('domino_friendships', {
      method: 'PATCH',
      query: `id=eq.${encodeURIComponent(id)}`,
      body: { status },
      prefer: 'return=representation',
    });
    return Array.isArray(res) ? res[0] : res;
  }
  const db = readLocal();
  const f = db.friendships.find((x) => x.id === id);
  if (!f) return null;
  f.status = status;
  writeLocal(db);
  return f;
}

async function deleteFriendship(id) {
  if (USE_SUPABASE) {
    await sbRequest('domino_friendships', {
      method: 'DELETE',
      query: `id=eq.${encodeURIComponent(id)}`,
    });
    return true;
  }
  const db = readLocal();
  db.friendships = db.friendships.filter((x) => x.id !== id);
  writeLocal(db);
  return true;
}

// ============================================================
// MATCHES
// ============================================================
async function recordMatch(matchObj) {
  const row = {
    id: crypto.randomUUID(),
    mode: matchObj.mode,
    player_count: matchObj.player_count,
    team_mode: matchObj.team_mode,
    participants: matchObj.participants, // JSONB array of { userId, username, seat, team, score, won, eloBefore, eloAfter, eloDelta, highestTelefonMove, fishWins }
    participant_ids: matchObj.participant_ids, // text[]
    winner_side: matchObj.winner_side,
    instant_win_35: Boolean(matchObj.instant_win_35),
    rounds_played: matchObj.rounds_played || 1,
    created_at: new Date().toISOString(),
  };
  if (USE_SUPABASE) {
    const res = await sbRequest('domino_matches', {
      method: 'POST',
      body: row,
      prefer: 'return=representation',
    });
    return Array.isArray(res) ? res[0] : res;
  }
  const db = readLocal();
  db.matches.unshift(row);
  if (db.matches.length > 500) db.matches.length = 500;
  writeLocal(db);
  return row;
}

async function getMatchesForUser(userId, limit = 20) {
  if (USE_SUPABASE) {
    return sbRequest('domino_matches', {
      query: `participant_ids=cs.{${encodeURIComponent(userId)}}&order=created_at.desc&limit=${limit}`,
    });
  }
  return readLocal()
    .matches.filter((m) => Array.isArray(m.participant_ids) && m.participant_ids.includes(userId))
    .slice(0, limit);
}

// ============================================================
// FEEDBACK (BUGS & SUGGESTIONS)
// ============================================================
async function createFeedback(item) {
  const row = {
    id: crypto.randomUUID(),
    user_id: item.user_id || null,
    username: String(item.username || 'Guest').slice(0, 32),
    kind: item.kind === 'bug' ? 'bug' : 'suggestion',
    message: String(item.message || '').slice(0, 1000),
    page_url: String(item.page_url || '').slice(0, 200),
    status: 'open',
    created_at: new Date().toISOString(),
  };
  if (USE_SUPABASE) {
    const res = await sbRequest('domino_feedback', {
      method: 'POST',
      body: row,
      prefer: 'return=representation',
    });
    return Array.isArray(res) ? res[0] : res;
  }
  const db = readLocal();
  db.feedback.unshift(row);
  if (db.feedback.length > 200) db.feedback.length = 200;
  writeLocal(db);
  return row;
}

async function listFeedback(limit = 100) {
  if (USE_SUPABASE) {
    return sbRequest('domino_feedback', {
      query: `order=created_at.desc&limit=${limit}`,
    });
  }
  return readLocal().feedback.slice(0, limit);
}

async function deleteFeedback(id) {
  if (USE_SUPABASE) {
    await sbRequest('domino_feedback', {
      method: 'DELETE',
      query: `id=eq.${encodeURIComponent(id)}`,
    });
    return true;
  }
  const db = readLocal();
  db.feedback = db.feedback.filter((f) => f.id !== id);
  writeLocal(db);
  return true;
}

module.exports = {
  USE_SUPABASE,
  createUser,
  getUserById,
  getUserByEmail,
  getUserByUsername,
  getUserByGoogleSub,
  getUserBySessionToken,
  updateUser,
  listUsers,
  getLeaderboard,
  getFriendshipsForUser,
  createFriendship,
  updateFriendshipStatus,
  deleteFriendship,
  recordMatch,
  getMatchesForUser,
  createFeedback,
  listFeedback,
  deleteFeedback,
};
