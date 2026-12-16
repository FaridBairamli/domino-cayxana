'use strict';

/**
 * REST API Router for Domino Çayxana Account System:
 *  - /api/config
 *  - /api/auth/register, /api/auth/verify-otp, /api/auth/resend-otp,
 *    /api/auth/login, /api/auth/google, /api/auth/forgot-password,
 *    /api/auth/reset-password, /api/auth/me, /api/auth/logout
 *  - /api/profile (PATCH)
 *  - /api/users/:username (public profile + match history)
 *  - /api/leaderboard?mode=101|telefon
 *  - /api/friends (GET, POST request, POST accept, DELETE)
 *  - /api/admin/users, /api/admin/ban, /api/admin/unban, /api/admin/reset-elo
 */

const db = require('./db');
const auth = require('./auth');

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 512 * 1024) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function getBearerToken(req) {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) return h.slice(7).trim();
  return null;
}

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}

async function handleApi(req, res, ctx = {}) {
  const urlObj = new URL(req.url, 'http://localhost');
  const pathname = urlObj.pathname;
  const method = req.method.toUpperCase();
  const ip = getClientIp(req);

  try {
    // --- Config ---
    if (pathname === '/api/config' && method === 'GET') {
      return sendJson(res, 200, {
        googleClientId: auth.GOOGLE_CLIENT_ID || null,
        usingSupabase: db.USE_SUPABASE,
      });
    }

    // --- Register ---
    if (pathname === '/api/auth/register' && method === 'POST') {
      if (!auth.checkRateLimit(ip, 'register', 10, 60000)) {
        return sendJson(res, 429, { error: 'err_rate_limit' });
      }
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const username = String(body.username || '').trim();
      const password = String(body.password || '');

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return sendJson(res, 400, { error: 'err_invalid_email' });
      }
      if (!auth.validateUsername(username)) {
        return sendJson(res, 400, { error: 'err_invalid_username' });
      }
      if (password.length < 6) {
        return sendJson(res, 400, { error: 'err_weak_password' });
      }

      const existingEmail = await db.getUserByEmail(email);
      if (existingEmail) return sendJson(res, 409, { error: 'err_email_taken' });
      const existingUser = await db.getUserByUsername(username);
      if (existingUser) return sendJson(res, 409, { error: 'err_username_taken' });

      const otp = auth.generateOtp();
      const user = await db.createUser({
        email,
        username,
        password_hash: auth.hashPassword(password),
        email_verified: false,
        otp_code: otp,
        otp_expires_at: auth.otpExpiryISO(),
        is_admin: auth.isAdminEmail(email),
      });

      const emailInfo = await auth.sendOtpEmail(email, otp, 'verify');
      return sendJson(res, 201, {
        ok: true,
        requiresVerification: true,
        email: user.email,
        ...(emailInfo.devOtp ? { devOtp: emailInfo.devOtp } : {}),
      });
    }

    // --- Verify OTP ---
    if (pathname === '/api/auth/verify-otp' && method === 'POST') {
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const code = String(body.code || '').trim();

      const user = await db.getUserByEmail(email);
      if (!user) return sendJson(res, 404, { error: 'err_user_not_found' });
      if (!user.otp_code || user.otp_code !== code) {
        return sendJson(res, 400, { error: 'err_invalid_otp' });
      }
      if (user.otp_expires_at && new Date(user.otp_expires_at).getTime() < Date.now()) {
        return sendJson(res, 400, { error: 'err_otp_expired' });
      }

      const token = auth.generateSessionToken();
      const updated = await db.updateUser(user.id, {
        email_verified: true,
        otp_code: null,
        otp_expires_at: null,
        session_token: token,
        session_expires_at: auth.sessionExpiryISO(),
      });

      if (ctx.onNewSession) ctx.onNewSession(updated.id, token);
      return sendJson(res, 200, {
        token,
        user: auth.sanitizeUser(updated, true),
      });
    }

    // --- Resend OTP ---
    if (pathname === '/api/auth/resend-otp' && method === 'POST') {
      if (!auth.checkRateLimit(ip, 'resend', 5, 60000)) {
        return sendJson(res, 429, { error: 'err_rate_limit' });
      }
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const user = await db.getUserByEmail(email);
      if (!user) return sendJson(res, 404, { error: 'err_user_not_found' });

      const otp = auth.generateOtp();
      await db.updateUser(user.id, { otp_code: otp, otp_expires_at: auth.otpExpiryISO() });
      const emailInfo = await auth.sendOtpEmail(email, otp, 'verify');
      return sendJson(res, 200, { ok: true, ...(emailInfo.devOtp ? { devOtp: emailInfo.devOtp } : {}) });
    }

    // --- Login ---
    if (pathname === '/api/auth/login' && method === 'POST') {
      if (!auth.checkRateLimit(ip, 'login', 15, 60000)) {
        return sendJson(res, 429, { error: 'err_rate_limit' });
      }
      const body = await readJsonBody(req);
      const identifier = String(body.email || body.identifier || '').trim();
      const password = String(body.password || '');

      const user = identifier.includes('@')
        ? await db.getUserByEmail(identifier)
        : await db.getUserByUsername(identifier);
      if (!user || !auth.verifyPassword(password, user.password_hash)) {
        return sendJson(res, 401, { error: 'err_invalid_credentials' });
      }
      if (user.is_banned) return sendJson(res, 403, { error: 'err_account_banned' });
      if (!user.email_verified) {
        return sendJson(res, 403, { error: 'err_email_not_verified', email: user.email });
      }

      const token = auth.generateSessionToken();
      const updated = await db.updateUser(user.id, {
        session_token: token,
        session_expires_at: auth.sessionExpiryISO(),
        is_admin: user.is_admin || auth.isAdminEmail(user.email),
      });
      if (ctx.onNewSession) ctx.onNewSession(updated.id, token);
      return sendJson(res, 200, { token, user: auth.sanitizeUser(updated, true) });
    }

    // --- Google Sign-In ---
    if (pathname === '/api/auth/google' && method === 'POST') {
      const body = await readJsonBody(req);
      const gInfo = await auth.verifyGoogleIdToken(body.idToken || body.credential);

      let user = (await db.getUserByGoogleSub(gInfo.sub)) || (await db.getUserByEmail(gInfo.email));
      const token = auth.generateSessionToken();

      if (!user) {
        // Generate unique username from Google display name
        const base = gInfo.name.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 14) || 'Player';
        let candidate = base.length >= 3 ? base : `${base}123`;
        let suffix = 1;
        while (await db.getUserByUsername(candidate)) {
          candidate = `${base.slice(0, 14)}${suffix++}`;
        }
        user = await db.createUser({
          email: gInfo.email,
          username: candidate,
          google_sub: gInfo.sub,
          email_verified: true,
          avatar: gInfo.picture || null,
          session_token: token,
          session_expires_at: auth.sessionExpiryISO(),
          is_admin: auth.isAdminEmail(gInfo.email),
        });
      } else {
        if (user.is_banned) return sendJson(res, 403, { error: 'err_account_banned' });
        user = await db.updateUser(user.id, {
          google_sub: gInfo.sub,
          email_verified: true,
          session_token: token,
          session_expires_at: auth.sessionExpiryISO(),
          is_admin: user.is_admin || auth.isAdminEmail(user.email),
        });
      }

      if (ctx.onNewSession) ctx.onNewSession(user.id, token);
      return sendJson(res, 200, { token, user: auth.sanitizeUser(user, true) });
    }

    // --- Forgot / Reset Password ---
    if (pathname === '/api/auth/forgot-password' && method === 'POST') {
      if (!auth.checkRateLimit(ip, 'forgot', 5, 60000)) {
        return sendJson(res, 429, { error: 'err_rate_limit' });
      }
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const user = await db.getUserByEmail(email);
      if (!user) return sendJson(res, 200, { ok: true }); // Don't leak user existence

      const otp = auth.generateOtp();
      await db.updateUser(user.id, { otp_code: otp, otp_expires_at: auth.otpExpiryISO() });
      const emailInfo = await auth.sendOtpEmail(email, otp, 'reset');
      return sendJson(res, 200, { ok: true, ...(emailInfo.devOtp ? { devOtp: emailInfo.devOtp } : {}) });
    }

    if (pathname === '/api/auth/reset-password' && method === 'POST') {
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const code = String(body.code || '').trim();
      const newPassword = String(body.newPassword || '');
      if (newPassword.length < 6) return sendJson(res, 400, { error: 'err_weak_password' });

      const user = await db.getUserByEmail(email);
      if (!user || !user.otp_code || user.otp_code !== code) {
        return sendJson(res, 400, { error: 'err_invalid_otp' });
      }
      if (user.otp_expires_at && new Date(user.otp_expires_at).getTime() < Date.now()) {
        return sendJson(res, 400, { error: 'err_otp_expired' });
      }

      await db.updateUser(user.id, {
        password_hash: auth.hashPassword(newPassword),
        otp_code: null,
        otp_expires_at: null,
        email_verified: true,
      });
      return sendJson(res, 200, { ok: true });
    }

    // --- Me / Logout ---
    if (pathname === '/api/auth/me' && method === 'GET') {
      const user = await auth.authenticateToken(getBearerToken(req));
      if (!user) return sendJson(res, 401, { error: 'err_unauthorized' });
      const matches = await db.getMatchesForUser(user.id, 15);
      return sendJson(res, 200, { user: auth.sanitizeUser(user, true), matches });
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      const user = await auth.authenticateToken(getBearerToken(req));
      if (user) {
        await db.updateUser(user.id, { session_token: null, session_expires_at: null });
      }
      return sendJson(res, 200, { ok: true });
    }

    // --- Update Profile ---
    if (pathname === '/api/profile' && method === 'PATCH') {
      const user = await auth.authenticateToken(getBearerToken(req));
      if (!user) return sendJson(res, 401, { error: 'err_unauthorized' });
      const body = await readJsonBody(req);
      const patch = {};

      if (body.username !== undefined) {
        const nextName = String(body.username).trim();
        if (!auth.validateUsername(nextName)) {
          return sendJson(res, 400, { error: 'err_invalid_username' });
        }
        if (nextName.toLowerCase() !== user.username_lower) {
          const taken = await db.getUserByUsername(nextName);
          if (taken) return sendJson(res, 409, { error: 'err_username_taken' });
        }
        patch.username = nextName;
      }
      if (body.bio !== undefined) patch.bio = String(body.bio).slice(0, 160);
      if (body.country !== undefined) patch.country = String(body.country).slice(0, 4).toUpperCase();
      if (body.avatar !== undefined) {
        if (body.avatar === null || body.avatar === '') {
          patch.avatar = null;
        } else if (
          typeof body.avatar === 'string' &&
          body.avatar.length < 200000 &&
          (body.avatar.startsWith('data:image/') || body.avatar.startsWith('https://'))
        ) {
          patch.avatar = body.avatar;
        }
      }

      const updated = await db.updateUser(user.id, patch);
      return sendJson(res, 200, { user: auth.sanitizeUser(updated, true) });
    }

    // --- Public Profile ---
    if (pathname.startsWith('/api/users/') && method === 'GET') {
      const username = decodeURIComponent(pathname.slice('/api/users/'.length));
      const target = await db.getUserByUsername(username);
      if (!target) return sendJson(res, 404, { error: 'err_user_not_found' });
      const matches = await db.getMatchesForUser(target.id, 15);
      return sendJson(res, 200, {
        user: auth.sanitizeUser(target, false),
        matches,
        online: ctx.isUserOnline ? ctx.isUserOnline(target.id) : false,
      });
    }

    // --- Leaderboard (mode=101 or mode=telefon) ---
    if (pathname === '/api/leaderboard' && method === 'GET') {
      const mode = urlObj.searchParams.get('mode') === 'telefon' ? 'telefon' : '101';
      const rows = await db.getLeaderboard(mode, 50);
      return sendJson(res, 200, {
        mode,
        players: rows.map((u) => auth.sanitizeUser(u, false)),
      });
    }

    // --- Friends ---
    if (pathname === '/api/friends' && method === 'GET') {
      const user = await auth.authenticateToken(getBearerToken(req));
      if (!user) return sendJson(res, 401, { error: 'err_unauthorized' });
      const rows = await db.getFriendshipsForUser(user.id);
      const friends = [];
      const incoming = [];
      const outgoing = [];

      for (const f of rows) {
        const otherId = f.requester_id === user.id ? f.addressee_id : f.requester_id;
        const other = await db.getUserById(otherId);
        if (!other) continue;
        const item = {
          friendshipId: f.id,
          user: auth.sanitizeUser(other, false),
          online: ctx.isUserOnline ? ctx.isUserOnline(other.id) : false,
        };
        if (f.status === 'accepted') friends.push(item);
        else if (f.addressee_id === user.id) incoming.push(item);
        else outgoing.push(item);
      }
      return sendJson(res, 200, { friends, incoming, outgoing });
    }

    if (pathname === '/api/friends/request' && method === 'POST') {
      const user = await auth.authenticateToken(getBearerToken(req));
      if (!user) return sendJson(res, 401, { error: 'err_unauthorized' });
      const body = await readJsonBody(req);
      const target = await db.getUserByUsername(String(body.username || '').trim());
      if (!target) return sendJson(res, 404, { error: 'err_user_not_found' });
      if (target.id === user.id) return sendJson(res, 400, { error: 'err_cannot_add_self' });

      const existing = await db.getFriendshipsForUser(user.id);
      if (existing.some((f) => f.requester_id === target.id || f.addressee_id === target.id)) {
        return sendJson(res, 409, { error: 'err_already_friends' });
      }
      const created = await db.createFriendship(user.id, target.id);
      return sendJson(res, 201, { ok: true, friendship: created });
    }

    if (pathname === '/api/friends/accept' && method === 'POST') {
      const user = await auth.authenticateToken(getBearerToken(req));
      if (!user) return sendJson(res, 401, { error: 'err_unauthorized' });
      const body = await readJsonBody(req);
      const rows = await db.getFriendshipsForUser(user.id);
      const f = rows.find((x) => x.id === body.friendshipId && x.addressee_id === user.id);
      if (!f) return sendJson(res, 404, { error: 'err_not_found' });
      await db.updateFriendshipStatus(f.id, 'accepted');
      return sendJson(res, 200, { ok: true });
    }

    if (pathname.startsWith('/api/friends/') && method === 'DELETE') {
      const user = await auth.authenticateToken(getBearerToken(req));
      if (!user) return sendJson(res, 401, { error: 'err_unauthorized' });
      const fid = pathname.slice('/api/friends/'.length);
      const rows = await db.getFriendshipsForUser(user.id);
      const f = rows.find((x) => x.id === fid);
      if (!f) return sendJson(res, 404, { error: 'err_not_found' });
      await db.deleteFriendship(f.id);
      return sendJson(res, 200, { ok: true });
    }

    // --- Public Feedback (Bug / Suggestion) ---
    if (pathname === '/api/feedback' && method === 'POST') {
      if (!auth.checkRateLimit(ip, 'feedback', 5, 60000)) {
        return sendJson(res, 429, { error: 'err_rate_limit' });
      }
      const body = await readJsonBody(req);
      const message = String(body.message || '').trim();
      if (message.length < 4) {
        return sendJson(res, 400, { error: 'err_feedback_short' });
      }
      const user = await auth.authenticateToken(getBearerToken(req));
      const saved = await db.createFeedback({
        user_id: user ? user.id : null,
        username: user ? user.username : String(body.username || 'Guest').slice(0, 32),
        kind: body.kind === 'bug' ? 'bug' : 'suggestion',
        message,
        page_url: body.page_url || '',
      });
      auth.notifyAdminFeedback(saved); // fire-and-forget
      return sendJson(res, 201, { ok: true, feedback: saved });
    }

    // --- Admin Panel ---
    if (pathname.startsWith('/api/admin/')) {
      const user = await auth.authenticateToken(getBearerToken(req));
      if (!user || !user.is_admin) return sendJson(res, 403, { error: 'err_forbidden' });

      if (pathname === '/api/admin/users' && method === 'GET') {
        const users = await db.listUsers(100);
        return sendJson(res, 200, { users: users.map((u) => auth.sanitizeUser(u, true)) });
      }
      if (pathname === '/api/admin/feedback' && method === 'GET') {
        const items = await db.listFeedback(100);
        return sendJson(res, 200, { feedback: items });
      }
      if (pathname.startsWith('/api/admin/feedback/') && method === 'DELETE') {
        const fid = pathname.slice('/api/admin/feedback/'.length);
        await db.deleteFeedback(fid);
        return sendJson(res, 200, { ok: true });
      }
      if (pathname === '/api/admin/ban' && method === 'POST') {
        const body = await readJsonBody(req);
        if (body.userId === user.id) return sendJson(res, 400, { error: 'err_cannot_ban_self' });
        await db.updateUser(body.userId, { is_banned: true, session_token: null });
        if (ctx.kickBannedUser) ctx.kickBannedUser(body.userId);
        return sendJson(res, 200, { ok: true });
      }
      if (pathname === '/api/admin/unban' && method === 'POST') {
        const body = await readJsonBody(req);
        await db.updateUser(body.userId, { is_banned: false });
        return sendJson(res, 200, { ok: true });
      }
      if (pathname === '/api/admin/reset-elo' && method === 'POST') {
        const body = await readJsonBody(req);
        await db.updateUser(body.userId, { elo_101: 1000, elo_telefon: 1000 });
        return sendJson(res, 200, { ok: true });
      }
    }

    return sendJson(res, 404, { error: 'err_not_found' });
  } catch (err) {
    console.error('[API Error]', pathname, err.message);
    return sendJson(res, 500, { error: 'err_server_error' });
  }
}

module.exports = { handleApi };
