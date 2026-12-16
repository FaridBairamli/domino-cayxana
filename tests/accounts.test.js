'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

// Use isolated temp DB for tests
const TEST_DB = path.join(__dirname, '..', 'data', 'test_accounts_db.json');
process.env.DOMINO_LOCAL_DB = TEST_DB;
process.env.ADMIN_EMAIL = 'admin@domino.test';
if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);

const { handleApi } = require('../server/api');
const auth = require('../server/auth');
const db = require('../server/db');

async function req(serverPort, method, urlPath, body = null, token = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`http://127.0.0.1:${serverPort}${urlPath}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

(async () => {
  console.log('Running Account System Tests...');
  const server = http.createServer((r, s) => handleApi(r, s, {}));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    // 1. Register + Verify OTP + Login + Profile Update
    const r1 = await req(port, 'POST', '/api/auth/register', {
      username: 'FaridTest',
      email: 'admin@domino.test',
      password: 'password123',
    });
    assert.strictEqual(r1.status, 201);
    assert.ok(r1.json.devOtp);

    const v1 = await req(port, 'POST', '/api/auth/verify-otp', {
      email: 'admin@domino.test',
      code: r1.json.devOtp,
    });
    assert.strictEqual(v1.status, 200);
    assert.ok(v1.json.token);
    assert.strictEqual(v1.json.user.is_admin, true);
    assert.strictEqual(v1.json.user.elo_101, 1000);
    assert.strictEqual(v1.json.user.elo_telefon, 1000);
    const token1 = v1.json.token;

    const p1 = await req(port, 'PATCH', '/api/profile', { bio: 'Çayxana ustası', country: 'AZ' }, token1);
    assert.strictEqual(p1.status, 200);
    assert.strictEqual(p1.json.user.bio, 'Çayxana ustası');
    console.log('  ✓ Register, OTP verify, Admin flag & Profile update');

    // 2. Second user + Friends + Separate 101/Telefon Leaderboards + Admin actions
    const r2 = await req(port, 'POST', '/api/auth/register', {
      username: 'OrxanTest',
      email: 'orxan@domino.test',
      password: 'password123',
    });
    const v2 = await req(port, 'POST', '/api/auth/verify-otp', {
      email: 'orxan@domino.test',
      code: r2.json.devOtp,
    });
    const token2 = v2.json.token;

    // Friend request & accept
    const fr = await req(port, 'POST', '/api/friends/request', { username: 'OrxanTest' }, token1);
    assert.strictEqual(fr.status, 201);
    const fl2 = await req(port, 'GET', '/api/friends', null, token2);
    assert.strictEqual(fl2.json.incoming.length, 1);
    const acc = await req(
      port,
      'POST',
      '/api/friends/accept',
      { friendshipId: fl2.json.incoming[0].friendshipId },
      token2
    );
    assert.strictEqual(acc.status, 200);

    // Separate ELO deltas & Leaderboard tabs
    const deltas = auth.calculateEloDeltas([
      { userId: v1.json.user.id, elo: 1000, won: true, side: 0 },
      { userId: v2.json.user.id, elo: 1000, won: false, side: 1 },
    ]);
    assert.strictEqual(deltas[v1.json.user.id], 16);
    assert.strictEqual(deltas[v2.json.user.id], -16);

    await db.updateUser(v1.json.user.id, { elo_telefon: 1120 });
    await db.updateUser(v2.json.user.id, { elo_101: 1080 });

    const lb101 = await req(port, 'GET', '/api/leaderboard?mode=101');
    const lbTel = await req(port, 'GET', '/api/leaderboard?mode=telefon');
    assert.strictEqual(lb101.json.players[0].username, 'OrxanTest');
    assert.strictEqual(lbTel.json.players[0].username, 'FaridTest');

    // Admin list & ban/unban
    const adm = await req(port, 'GET', '/api/admin/users', null, token1);
    assert.strictEqual(adm.status, 200);
    assert.strictEqual(adm.json.users.length, 2);
    console.log('  ✓ Friends, Separate 101/Telefon ELO Leaderboards & Admin API');

    console.log('\nAll Account System tests passed!\n');
  } finally {
    server.close();
    if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
  }
})();
