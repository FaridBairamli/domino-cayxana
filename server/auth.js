'use strict';

/**
 * Auth, OTP Email (Brevo/Resend), Google Sign-In verification, Rate Limiter & ELO helpers.
 */

const crypto = require('crypto');
const db = require('./db');

const SESSION_DAYS = 30;
const OTP_TTL_MS = 10 * 60 * 1000;
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || '').toLowerCase();
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const BREVO_API_KEY = process.env.BREVO_API_KEY || '';
const RESEND_API_KEY = process.env.RESEND_API_KEY || '';
const EMAIL_FROM = process.env.EMAIL_FROM || 'no-reply@domino-cayxana.app';

// --- Password Hashing (crypto.scrypt) ---
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, keyHex] = stored.split(':');
  const derived = crypto.scryptSync(String(password), salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

// --- Tokens & OTP ---
function generateSessionToken() {
  return crypto.randomBytes(32).toString('hex');
}

function sessionExpiryISO() {
  return new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

function generateOtp() {
  return String(crypto.randomInt(100000, 1000000));
}

function otpExpiryISO() {
  return new Date(Date.now() + OTP_TTL_MS).toISOString();
}

// --- Email Delivery (Brevo / Resend / Dev Console) ---
async function sendOtpEmail(toEmail, otpCode, purpose = 'verify') {
  const subject =
    purpose === 'reset'
      ? 'Domino Çayxana — Şifrə sıfırlama kodu / Password Reset Code'
      : 'Domino Çayxana — Təsdiq kodu / Verification Code';
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:460px;margin:0 auto;padding:24px;background:#1a120b;color:#f5ebd6;border-radius:12px;border:1px solid #d4a359;">
      <h2 style="margin:0 0 12px;color:#f3c669;">Domino Çayxana</h2>
      <p style="margin:0 0 16px;font-size:15px;">Sizin 6 rəqəmli təsdiq kodunuz / Your 6-digit verification code:</p>
      <div style="font-size:32px;font-weight:bold;letter-spacing:8px;text-align:center;padding:16px;background:#2b1e12;border-radius:8px;color:#ffd87a;">${otpCode}</div>
      <p style="margin:16px 0 0;font-size:12px;color:#bfa98a;">Kod 10 dəqiqə ərzində etibarlıdır. / Valid for 10 minutes.</p>
    </div>
  `;

  if (BREVO_API_KEY) {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': BREVO_API_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sender: { name: 'Domino Çayxana', email: EMAIL_FROM },
        to: [{ email: toEmail }],
        subject,
        htmlContent: html,
      }),
    });
    if (!res.ok) {
      const txt = await res.text();
      console.error('[Email/Brevo] Error:', res.status, txt);
      throw new Error('Failed to send verification email');
    }
    return { provider: 'brevo' };
  }

  if (RESEND_API_KEY) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: `Domino Çayxana <${EMAIL_FROM}>`,
        to: [toEmail],
        subject,
        html,
      }),
    });
    if (!res.ok) {
      const txt = await res.text();
      console.error('[Email/Resend] Error:', res.status, txt);
      throw new Error('Failed to send verification email');
    }
    return { provider: 'resend' };
  }

  // Local dev fallback
  console.log(`[OTP DEV] ${purpose.toUpperCase()} code for ${toEmail}: ${otpCode}`);
  return { provider: 'console', devOtp: otpCode };
}

// --- Google ID Token Verification ---
async function verifyGoogleIdToken(idToken) {
  if (!GOOGLE_CLIENT_ID) {
    throw new Error('Google Sign-In is not configured on this server');
  }
  const url = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error('Invalid Google token');
  const data = await res.json();
  if (data.aud !== GOOGLE_CLIENT_ID) {
    throw new Error('Google token audience mismatch');
  }
  if (data.email_verified !== 'true' && data.email_verified !== true) {
    throw new Error('Google email not verified');
  }
  return {
    sub: data.sub,
    email: data.email.toLowerCase(),
    name: data.name || data.email.split('@')[0],
    picture: data.picture || null,
  };
}

// --- IP Rate Limiter ---
const rateBuckets = new Map();
function checkRateLimit(ip, action, maxReq = 20, windowMs = 60 * 1000) {
  const key = `${ip}:${action}`;
  const now = Date.now();
  let bucket = rateBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    bucket = { count: 0, resetAt: now + windowMs };
    rateBuckets.set(key, bucket);
  }
  bucket.count += 1;
  return bucket.count <= maxReq;
}

// --- Public User Serializer ---
function sanitizeUser(u, includePrivate = false) {
  if (!u) return null;
  const pub = {
    id: u.id,
    username: u.username,
    avatar: u.avatar || null,
    bio: u.bio || '',
    country: u.country || 'AZ',
    is_admin: Boolean(u.is_admin),
    is_banned: Boolean(u.is_banned),
    elo_101: u.elo_101 ?? 1000,
    games_101: u.games_101 ?? 0,
    wins_101: u.wins_101 ?? 0,
    elo_telefon: u.elo_telefon ?? 1000,
    games_telefon: u.games_telefon ?? 0,
    wins_telefon: u.wins_telefon ?? 0,
    highest_telefon_move: u.highest_telefon_move ?? 0,
    fish_wins: u.fish_wins ?? 0,
    created_at: u.created_at,
  };
  if (includePrivate) {
    pub.email = u.email;
    pub.email_verified = Boolean(u.email_verified);
  }
  return pub;
}

function validateUsername(name) {
  if (typeof name !== 'string') return false;
  const trimmed = name.trim();
  return /^[a-zA-Z0-9_\-.]{3,20}$/.test(trimmed);
}

// --- Session Auth Helper ---
async function authenticateToken(token) {
  if (!token) return null;
  const user = await db.getUserBySessionToken(token);
  if (!user) return null;
  if (user.is_banned) return null;
  if (user.session_expires_at && new Date(user.session_expires_at).getTime() < Date.now()) {
    return null;
  }
  return user;
}

// --- Multiplayer ELO Calculator (supports 2p, 3p FFA, 4p FFA, 4p 2v2) ---
function calculateEloDeltas(participants) {
  // participants: [{ userId, elo, won, side }]
  // Expected score vs average rating of opponents
  const K = 32;
  const deltas = {};
  for (const p of participants) {
    const opponents = participants.filter((o) => o.side !== p.side);
    const avgOppElo =
      opponents.length > 0
        ? opponents.reduce((s, o) => s + o.elo, 0) / opponents.length
        : 1000;
    const expected = 1 / (1 + Math.pow(10, (avgOppElo - p.elo) / 400));
    const actual = p.won ? 1 : 0;
    const delta = Math.round(K * (actual - expected));
    deltas[p.userId] = delta;
  }
  return deltas;
}

function isAdminEmail(email) {
  return Boolean(ADMIN_EMAIL && email && email.toLowerCase() === ADMIN_EMAIL);
}

async function notifyAdminFeedback(fb) {
  if (!ADMIN_EMAIL || !BREVO_API_KEY) return;
  try {
    const label = fb.kind === 'bug' ? '🐛 Bug Report' : '💡 Suggestion';
    await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': BREVO_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sender: { name: 'Domino Çayxana', email: EMAIL_FROM },
        to: [{ email: ADMIN_EMAIL }],
        subject: `[Domino Çayxana] ${label} from ${fb.username}`,
        htmlContent: `<p><strong>${label}</strong> from <strong>${fb.username}</strong>:</p><p style="white-space:pre-wrap;">${fb.message.replace(/</g, '&lt;')}</p>`,
      }),
    });
  } catch {}
}

module.exports = {
  GOOGLE_CLIENT_ID,
  hashPassword,
  verifyPassword,
  generateSessionToken,
  sessionExpiryISO,
  generateOtp,
  otpExpiryISO,
  sendOtpEmail,
  verifyGoogleIdToken,
  checkRateLimit,
  sanitizeUser,
  validateUsername,
  authenticateToken,
  calculateEloDeltas,
  isAdminEmail,
  notifyAdminFeedback,
};
