/* Domino Çayxana — Account System UI (Auth, OTP, Google Sign-In, Profile, Leaderboard, Friends, Admin) */
window.DominoAccounts = (() => {
  const STORAGE_KEY = 'domino_session_token';
  let token = localStorage.getItem(STORAGE_KEY) || null;
  let currentUser = null;
  let googleClientId = null;
  let onAuthChangeCb = null;
  let onInviteFriendCb = null;

  const t = (k) => window.I18N.t(k);

  const FLAGS = {
    AZ: '🇦🇿', TR: '🇹🇷', RU: '🇷🇺', US: '🇺🇸', GB: '🇬🇧', DE: '🇩🇪', FR: '🇫🇷', GE: '🇬🇪', UA: '🇺🇦', KZ: '🇰🇿',
  };

  function flagOf(code) {
    return FLAGS[(code || 'AZ').toUpperCase()] || '🌍';
  }

  async function api(url, opts = {}) {
    const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(url, {
      ...opts,
      headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(t(data.error || 'err_server_error'));
      err.code = data.error;
      err.data = data;
      throw err;
    }
    return data;
  }

  function setSession(newToken, user) {
    token = newToken;
    currentUser = user;
    if (newToken) localStorage.setItem(STORAGE_KEY, newToken);
    else localStorage.removeItem(STORAGE_KEY);
    renderAuthBar();
    if (onAuthChangeCb) onAuthChangeCb(currentUser, token);
  }

  async function init({ onAuthChange, onInviteFriend }) {
    onAuthChangeCb = onAuthChange;
    onInviteFriendCb = onInviteFriend;

    try {
      const cfg = await api('/api/config');
      googleClientId = cfg.googleClientId || null;
    } catch {}

    if (token) {
      try {
        const res = await api('/api/auth/me');
        currentUser = res.user;
      } catch {
        token = null;
        localStorage.removeItem(STORAGE_KEY);
      }
    }
    renderAuthBar();
    if (onAuthChangeCb) onAuthChangeCb(currentUser, token);
  }

  function renderAuthBar() {
    const bar = document.getElementById('authBar');
    if (!bar) return;
    if (currentUser) {
      const avatarHtml = currentUser.avatar
        ? `<img src="${currentUser.avatar}" class="mini-avatar" alt="" />`
        : `<span class="mini-avatar-fallback">${escapeHtml(currentUser.username[0].toUpperCase())}</span>`;
      bar.innerHTML = `
        <button class="btn btn-ghost btn-sm" id="btnLeaderboard">🏆 ${t('leaderboard')}</button>
        <button class="btn btn-ghost btn-sm" id="btnFriends">👥 ${t('friends')}</button>
        ${currentUser.is_admin ? `<button class="btn btn-ghost btn-sm" id="btnAdmin">🛡️ ${t('admin')}</button>` : ''}
        <button class="btn btn-chip" id="btnMyProfile">${avatarHtml} <span>${escapeHtml(currentUser.username)}</span></button>
        <button class="btn btn-ghost btn-sm" id="btnLogout">${t('logout')}</button>
      `;
      document.getElementById('btnMyProfile').onclick = () => openProfileModal();
      document.getElementById('btnFriends').onclick = () => openFriendsModal();
      document.getElementById('btnLeaderboard').onclick = () => openLeaderboardModal('101');
      if (currentUser.is_admin) {
        document.getElementById('btnAdmin').onclick = () => openAdminModal();
      }
      document.getElementById('btnLogout').onclick = async () => {
        try { await api('/api/auth/logout', { method: 'POST' }); } catch {}
        setSession(null, null);
      };
    } else {
      bar.innerHTML = `
        <button class="btn btn-ghost btn-sm" id="btnLeaderboard">🏆 ${t('leaderboard')}</button>
        <button class="btn btn-gold btn-sm" id="btnOpenAuth">${t('signIn')} / ${t('signUp')}</button>
      `;
      document.getElementById('btnLeaderboard').onclick = () => openLeaderboardModal('101');
      document.getElementById('btnOpenAuth').onclick = () => openAuthModal('login');
    }
  }

  function openModal(title, bodyHtml) {
    const overlay = document.getElementById('modalOverlay');
    document.getElementById('modalTitle').textContent = title;
    document.getElementById('modalBody').innerHTML = bodyHtml;
    overlay.classList.remove('hidden');
  }

  function closeModal() {
    document.getElementById('modalOverlay').classList.add('hidden');
  }

  // --- AUTH MODAL ---
  function openAuthModal(tab = 'login', prefillEmail = '') {
    openModal(
      tab === 'login' ? t('signIn') : tab === 'register' ? t('signUp') : tab === 'otp' ? t('verify') : t('resetPassword'),
      `
      <div class="modal-tabs">
        <button class="tab-btn ${tab === 'login' ? 'active' : ''}" id="tabLogin">${t('signIn')}</button>
        <button class="tab-btn ${tab === 'register' ? 'active' : ''}" id="tabRegister">${t('signUp')}</button>
      </div>
      <div id="authError" class="form-error hidden"></div>
      <div id="authFormWrap"></div>
      ${googleClientId && (tab === 'login' || tab === 'register') ? `<div class="divider-or">OR</div><div id="googleBtnContainer" style="display:flex;justify-content:center;"></div>` : ''}
      `
    );

    document.getElementById('tabLogin').onclick = () => openAuthModal('login');
    document.getElementById('tabRegister').onclick = () => openAuthModal('register');

    const wrap = document.getElementById('authFormWrap');
    const showErr = (msg) => {
      const el = document.getElementById('authError');
      el.textContent = msg;
      el.classList.remove('hidden');
    };

    if (tab === 'login') {
      wrap.innerHTML = `
        <form id="loginForm" class="stack-form">
          <input name="email" type="text" placeholder="${t('email')} / ${t('username')}" value="${escapeHtml(prefillEmail)}" required />
          <input name="password" type="password" placeholder="${t('password')}" required />
          <button type="submit" class="btn btn-gold">${t('signIn')}</button>
          <button type="button" class="btn btn-link" id="btnForgot">${t('forgotPassword')}</button>
        </form>
      `;
      document.getElementById('btnForgot').onclick = () => openAuthModal('forgot');
      document.getElementById('loginForm').onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          const res = await api('/api/auth/login', {
            method: 'POST',
            body: { email: fd.get('email'), password: fd.get('password') },
          });
          setSession(res.token, res.user);
          closeModal();
        } catch (err) {
          if (err.code === 'err_email_not_verified' && err.data?.email) {
            openAuthModal('otp', err.data.email);
          } else {
            showErr(err.message);
          }
        }
      };
    } else if (tab === 'register') {
      wrap.innerHTML = `
        <form id="regForm" class="stack-form">
          <input name="username" type="text" placeholder="${t('username')}" required minlength="3" maxlength="20" />
          <input name="email" type="email" placeholder="${t('email')}" required />
          <input name="password" type="password" placeholder="${t('password')}" required minlength="6" />
          <button type="submit" class="btn btn-gold">${t('signUp')}</button>
        </form>
      `;
      document.getElementById('regForm').onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          const res = await api('/api/auth/register', {
            method: 'POST',
            body: { username: fd.get('username'), email: fd.get('email'), password: fd.get('password') },
          });
          openAuthModal('otp', res.email);
        } catch (err) {
          showErr(err.message);
        }
      };
    } else if (tab === 'otp') {
      wrap.innerHTML = `
        <form id="otpForm" class="stack-form">
          <p class="muted-text">${escapeHtml(prefillEmail)}</p>
          <input name="code" type="text" inputmode="numeric" maxlength="6" placeholder="${t('otpCode')}" required />
          <button type="submit" class="btn btn-gold">${t('verify')}</button>
          <button type="button" class="btn btn-link" id="btnResendOtp">${t('resendOtp')}</button>
        </form>
      `;
      document.getElementById('btnResendOtp').onclick = async () => {
        try {
          await api('/api/auth/resend-otp', { method: 'POST', body: { email: prefillEmail } });
        } catch (err) {
          showErr(err.message);
        }
      };
      document.getElementById('otpForm').onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          const res = await api('/api/auth/verify-otp', {
            method: 'POST',
            body: { email: prefillEmail, code: fd.get('code') },
          });
          setSession(res.token, res.user);
          closeModal();
        } catch (err) {
          showErr(err.message);
        }
      };
    } else if (tab === 'forgot') {
      wrap.innerHTML = `
        <form id="forgotForm" class="stack-form">
          <input name="email" type="email" placeholder="${t('email')}" required />
          <button type="submit" class="btn btn-gold">${t('send')}</button>
        </form>
      `;
      document.getElementById('forgotForm').onsubmit = async (e) => {
        e.preventDefault();
        const email = new FormData(e.target).get('email');
        try {
          await api('/api/auth/forgot-password', { method: 'POST', body: { email } });
          wrap.innerHTML = `
            <form id="resetForm" class="stack-form">
              <input name="code" type="text" maxlength="6" placeholder="${t('otpCode')}" required />
              <input name="newPassword" type="password" minlength="6" placeholder="${t('newPassword')}" required />
              <button type="submit" class="btn btn-gold">${t('resetPassword')}</button>
            </form>
          `;
          document.getElementById('resetForm').onsubmit = async (ev) => {
            ev.preventDefault();
            const fd = new FormData(ev.target);
            try {
              await api('/api/auth/reset-password', {
                method: 'POST',
                body: { email, code: fd.get('code'), newPassword: fd.get('newPassword') },
              });
              openAuthModal('login', email);
            } catch (err) {
              showErr(err.message);
            }
          };
        } catch (err) {
          showErr(err.message);
        }
      };
    }

    // Initialize Google Identity Services button if configured
    if (googleClientId && window.google?.accounts?.id && document.getElementById('googleBtnContainer')) {
      window.google.accounts.id.initialize({
        client_id: googleClientId,
        callback: async (resp) => {
          try {
            const res = await api('/api/auth/google', {
              method: 'POST',
              body: { idToken: resp.credential },
            });
            setSession(res.token, res.user);
            closeModal();
          } catch (err) {
            showErr(err.message);
          }
        },
      });
      window.google.accounts.id.renderButton(document.getElementById('googleBtnContainer'), {
        theme: 'filled_black',
        size: 'large',
        width: 280,
      });
    }
  }

  // --- OWN PROFILE & 128x128 AVATAR CROPPER ---
  async function openProfileModal() {
    if (!currentUser) return openAuthModal('login');
    const me = await api('/api/auth/me').catch(() => ({ user: currentUser, matches: [] }));
    currentUser = me.user;
    let pendingAvatar = currentUser.avatar || '';

    openModal(
      t('profile'),
      `
      <div class="profile-edit">
        <div class="profile-avatar-row">
          <div id="avatarPreview" class="profile-avatar-lg">
            ${pendingAvatar ? `<img src="${pendingAvatar}" alt="" />` : `<span>${escapeHtml(currentUser.username[0].toUpperCase())}</span>`}
          </div>
          <label class="btn btn-ghost btn-sm">
            📷 ${t('uploadAvatar')}
            <input type="file" id="avatarFile" accept="image/*" hidden />
          </label>
        </div>
        <div class="stats-grid">
          <div class="stat-box"><small>${t('elo101')}</small><strong>${currentUser.elo_101}</strong><span>${currentUser.wins_101}/${currentUser.games_101}</span></div>
          <div class="stat-box"><small>${t('eloTelefon')}</small><strong>${currentUser.elo_telefon}</strong><span>${currentUser.wins_telefon}/${currentUser.games_telefon}</span></div>
          <div class="stat-box"><small>${t('bestTelefon')}</small><strong>${currentUser.highest_telefon_move}</strong></div>
          <div class="stat-box"><small>${t('fishWins')}</small><strong>${currentUser.fish_wins}</strong></div>
        </div>
        <div id="profErr" class="form-error hidden"></div>
        <form id="profileForm" class="stack-form">
          <input name="username" value="${escapeHtml(currentUser.username)}" placeholder="${t('username')}" required />
          <select name="country">
            ${Object.keys(FLAGS).map((c) => `<option value="${c}" ${currentUser.country === c ? 'selected' : ''}>${FLAGS[c]} ${c}</option>`).join('')}
          </select>
          <textarea name="bio" rows="2" maxlength="160" placeholder="${t('bio')}">${escapeHtml(currentUser.bio || '')}</textarea>
          <button type="submit" class="btn btn-gold">${t('save')}</button>
        </form>
        <h4>${t('matchHistory')}</h4>
        <div class="match-list">${renderMatchHistoryHtml(me.matches, currentUser.id)}</div>
      </div>
      `
    );

    document.getElementById('avatarFile').onchange = (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = 128;
          canvas.height = 128;
          const ctx = canvas.getContext('2d');
          const size = Math.min(img.width, img.height);
          const sx = (img.width - size) / 2;
          const sy = (img.height - size) / 2;
          ctx.drawImage(img, sx, sy, size, size, 0, 0, 128, 128);
          pendingAvatar = canvas.toDataURL('image/jpeg', 0.82);
          document.getElementById('avatarPreview').innerHTML = `<img src="${pendingAvatar}" alt="" />`;
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    };

    document.getElementById('profileForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await api('/api/profile', {
          method: 'PATCH',
          body: {
            username: fd.get('username'),
            country: fd.get('country'),
            bio: fd.get('bio'),
            avatar: pendingAvatar || null,
          },
        });
        currentUser = res.user;
        renderAuthBar();
        if (onAuthChangeCb) onAuthChangeCb(currentUser, token);
        closeModal();
      } catch (err) {
        const el = document.getElementById('profErr');
        el.textContent = err.message;
        el.classList.remove('hidden');
      }
    };
  }

  // --- PUBLIC PROFILE ---
  async function openPublicProfile(username) {
    if (!username) return;
    try {
      const data = await api(`/api/users/${encodeURIComponent(username)}`);
      const u = data.user;
      openModal(
        `${flagOf(u.country)} ${u.username}`,
        `
        <div class="profile-edit">
          <div class="profile-avatar-row">
            <div class="profile-avatar-lg">
              ${u.avatar ? `<img src="${u.avatar}" alt="" />` : `<span>${escapeHtml(u.username[0].toUpperCase())}</span>`}
            </div>
            <div>
              <div class="badge ${data.online ? 'badge-online' : 'badge-offline'}">${data.online ? t('online') : t('offline')}</div>
              <p class="muted-text" style="margin-top:6px;">${escapeHtml(u.bio || '—')}</p>
            </div>
          </div>
          <div class="stats-grid">
            <div class="stat-box"><small>${t('elo101')}</small><strong>${u.elo_101}</strong><span>${u.wins_101}/${u.games_101}</span></div>
            <div class="stat-box"><small>${t('eloTelefon')}</small><strong>${u.elo_telefon}</strong><span>${u.wins_telefon}/${u.games_telefon}</span></div>
            <div class="stat-box"><small>${t('bestTelefon')}</small><strong>${u.highest_telefon_move}</strong></div>
            <div class="stat-box"><small>${t('fishWins')}</small><strong>${u.fish_wins}</strong></div>
          </div>
          ${currentUser && currentUser.id !== u.id ? `<button class="btn btn-gold btn-sm" id="btnAddThisFriend">+ ${t('addFriend')}</button>` : ''}
          <h4>${t('matchHistory')}</h4>
          <div class="match-list">${renderMatchHistoryHtml(data.matches, u.id)}</div>
        </div>
        `
      );
      const addBtn = document.getElementById('btnAddThisFriend');
      if (addBtn) {
        addBtn.onclick = async () => {
          try {
            await api('/api/friends/request', { method: 'POST', body: { username: u.username } });
            addBtn.disabled = true;
            addBtn.textContent = '✓';
          } catch {}
        };
      }
    } catch {}
  }

  function renderMatchHistoryHtml(matches, userId) {
    if (!matches || matches.length === 0) return `<p class="muted-text">${t('noMatches')}</p>`;
    return matches
      .map((m) => {
        const me = (m.participants || []).find((p) => p.userId === userId);
        const won = me?.won;
        const delta = me?.eloDelta || 0;
        const deltaStr = delta >= 0 ? `+${delta}` : String(delta);
        return `
          <div class="match-row ${won ? 'win' : 'loss'}">
            <span><strong>${m.mode === 'telefon' ? 'Telefon' : '101'}</strong> (${m.player_count}P ${m.team_mode === '2v2' ? '2v2' : 'FFA'})</span>
            <span>${won ? '🏆' : '❌'} ${deltaStr} ELO</span>
          </div>
        `;
      })
      .join('');
  }

  // --- LEADERBOARD (Separate 101 & Telefon tabs) ---
  async function openLeaderboardModal(mode = '101') {
    const data = await api(`/api/leaderboard?mode=${mode}`).catch(() => ({ players: [] }));
    const eloKey = mode === 'telefon' ? 'elo_telefon' : 'elo_101';
    const gamesKey = mode === 'telefon' ? 'games_telefon' : 'games_101';
    const winsKey = mode === 'telefon' ? 'wins_telefon' : 'wins_101';

    openModal(
      `🏆 ${t('leaderboard')}`,
      `
      <div class="modal-tabs">
        <button class="tab-btn ${mode === '101' ? 'active' : ''}" id="lbTab101">${t('mode101')}</button>
        <button class="tab-btn ${mode === 'telefon' ? 'active' : ''}" id="lbTabTel">${t('modeTelefon')}</button>
      </div>
      <div class="lb-list">
        ${(data.players || [])
          .map((p, idx) => {
            const g = p[gamesKey] || 0;
            const w = p[winsKey] || 0;
            const wr = g > 0 ? Math.round((w / g) * 100) : 0;
            return `
              <div class="lb-row clickable" data-username="${escapeHtml(p.username)}">
                <span class="lb-rank">#${idx + 1}</span>
                <span class="lb-name">${flagOf(p.country)} ${escapeHtml(p.username)}</span>
                <span class="lb-meta">${w}/${g} (${wr}%)</span>
                <strong class="lb-elo">${p[eloKey] ?? 1000}</strong>
              </div>
            `;
          })
          .join('') || `<p class="muted-text">${t('noMatches')}</p>`}
      </div>
      `
    );
    document.getElementById('lbTab101').onclick = () => openLeaderboardModal('101');
    document.getElementById('lbTabTel').onclick = () => openLeaderboardModal('telefon');
    document.querySelectorAll('.lb-row[data-username]').forEach((el) => {
      el.onclick = () => openPublicProfile(el.dataset.username);
    });
  }

  // --- FRIENDS MODAL ---
  async function openFriendsModal() {
    if (!currentUser) return openAuthModal('login');
    const data = await api('/api/friends').catch(() => ({ friends: [], incoming: [], outgoing: [] }));
    openModal(
      `👥 ${t('friends')}`,
      `
      <form id="addFriendForm" class="inline-form">
        <input name="username" placeholder="${t('username')}" required />
        <button type="submit" class="btn btn-gold btn-sm">+ ${t('addFriend')}</button>
      </form>
      <div id="friendErr" class="form-error hidden"></div>
      ${
        data.incoming.length
          ? `<h4>${t('incomingRequests')}</h4>` +
            data.incoming
              .map(
                (f) => `
              <div class="friend-row">
                <span>${flagOf(f.user.country)} ${escapeHtml(f.user.username)}</span>
                <div>
                  <button class="btn btn-gold btn-xs" data-accept="${f.friendshipId}">${t('accept')}</button>
                  <button class="btn btn-ghost btn-xs" data-del="${f.friendshipId}">${t('decline')}</button>
                </div>
              </div>`
              )
              .join('')
          : ''
      }
      <h4>${t('friends')} (${data.friends.length})</h4>
      <div class="friend-list">
        ${
          data.friends
            .map(
              (f) => `
            <div class="friend-row">
              <span class="clickable" data-profile="${escapeHtml(f.user.username)}">
                <span class="dot ${f.online ? 'dot-on' : 'dot-off'}"></span>
                ${flagOf(f.user.country)} ${escapeHtml(f.user.username)}
              </span>
              <div>
                ${f.online ? `<button class="btn btn-gold btn-xs" data-invite="${f.user.id}">${t('inviteFriend')}</button>` : ''}
                <button class="btn btn-ghost btn-xs" data-del="${f.friendshipId}">${t('remove')}</button>
              </div>
            </div>`
            )
            .join('') || `<p class="muted-text">—</p>`
        }
      </div>
      `
    );

    document.getElementById('addFriendForm').onsubmit = async (e) => {
      e.preventDefault();
      const uname = new FormData(e.target).get('username');
      try {
        await api('/api/friends/request', { method: 'POST', body: { username: uname } });
        openFriendsModal();
      } catch (err) {
        const el = document.getElementById('friendErr');
        el.textContent = err.message;
        el.classList.remove('hidden');
      }
    };
    document.querySelectorAll('[data-accept]').forEach((b) => {
      b.onclick = async () => {
        await api('/api/friends/accept', { method: 'POST', body: { friendshipId: b.dataset.accept } });
        openFriendsModal();
      };
    });
    document.querySelectorAll('[data-del]').forEach((b) => {
      b.onclick = async () => {
        await api(`/api/friends/${b.dataset.del}`, { method: 'DELETE' });
        openFriendsModal();
      };
    });
    document.querySelectorAll('[data-invite]').forEach((b) => {
      b.onclick = () => {
        if (onInviteFriendCb) onInviteFriendCb(b.dataset.invite);
        b.textContent = '✓';
        b.disabled = true;
      };
    });
    document.querySelectorAll('[data-profile]').forEach((el) => {
      el.onclick = () => openPublicProfile(el.dataset.profile);
    });
  }

  // --- FEEDBACK (FIX / SUGGEST) MODAL ---
  function openFeedbackModal() {
    openModal(
      `💡 ${t('feedbackTitle')}`,
      `
      <div id="fbErr" class="form-error hidden"></div>
      <div id="fbOk" class="muted-text hidden" style="color:#8ff0b8;margin-bottom:10px;font-weight:600;"></div>
      <form id="feedbackForm" class="stack-form">
        <select name="kind">
          <option value="suggestion">${t('feedbackSuggest')}</option>
          <option value="bug">${t('feedbackBug')}</option>
        </select>
        <textarea name="message" rows="4" maxlength="1000" placeholder="${t('feedbackPlaceholder')}" required minlength="4"></textarea>
        <button type="submit" class="btn btn-gold">${t('send')}</button>
      </form>
      `
    );
    document.getElementById('feedbackForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api('/api/feedback', {
          method: 'POST',
          body: {
            kind: fd.get('kind'),
            message: fd.get('message'),
            username: currentUser ? currentUser.username : localStorage.getItem('domino_guest_name') || 'Guest',
            page_url: location.href,
          },
        });
        const ok = document.getElementById('fbOk');
        ok.textContent = `✓ ${t('feedbackSent')}`;
        ok.classList.remove('hidden');
        document.getElementById('fbErr').classList.add('hidden');
        e.target.reset();
        setTimeout(() => closeModal(), 1300);
      } catch (err) {
        const el = document.getElementById('fbErr');
        el.textContent = err.message;
        el.classList.remove('hidden');
      }
    };
  }

  // --- ADMIN MODAL (Users + Feedback tabs) ---
  async function openAdminModal(tab = 'users') {
    if (tab === 'feedback') {
      const data = await api('/api/admin/feedback').catch(() => ({ feedback: [] }));
      openModal(
        `🛡️ ${t('admin')}`,
        `
        <div class="modal-tabs">
          <button class="tab-btn" id="admTabUsers">${t('adminUsersTab')}</button>
          <button class="tab-btn active" id="admTabFb">${t('adminFeedbackTab')}</button>
        </div>
        <div class="admin-list">
          ${(data.feedback || [])
            .map(
              (f) => `
            <div class="friend-row" style="align-items:flex-start;gap:10px;">
              <div style="flex:1;">
                <div><strong>${f.kind === 'bug' ? '🐛' : '💡'} ${escapeHtml(f.username)}</strong> <small class="muted-text">${new Date(f.created_at).toLocaleString()}</small></div>
                <div style="margin-top:4px;white-space:pre-wrap;font-size:13px;">${escapeHtml(f.message)}</div>
              </div>
              <button class="btn btn-ghost btn-xs" data-delfb="${f.id}">✓</button>
            </div>`
            )
            .join('') || `<p class="muted-text">—</p>`}
        </div>
        `
      );
      document.getElementById('admTabUsers').onclick = () => openAdminModal('users');
      document.getElementById('admTabFb').onclick = () => openAdminModal('feedback');
      document.querySelectorAll('[data-delfb]').forEach((b) => {
        b.onclick = async () => {
          await api(`/api/admin/feedback/${b.dataset.delfb}`, { method: 'DELETE' });
          openAdminModal('feedback');
        };
      });
      return;
    }

    const data = await api('/api/admin/users').catch(() => ({ users: [] }));
    openModal(
      `🛡️ ${t('admin')}`,
      `
      <div class="modal-tabs">
        <button class="tab-btn active" id="admTabUsers">${t('adminUsersTab')}</button>
        <button class="tab-btn" id="admTabFb">${t('adminFeedbackTab')}</button>
      </div>
      <div class="admin-list">
        ${(data.users || [])
          .map(
            (u) => `
          <div class="friend-row">
            <span><strong>${escapeHtml(u.username)}</strong> <small class="muted-text">${escapeHtml(u.email || '')}</small></span>
            <div>
              <button class="btn btn-ghost btn-xs" data-reset="${u.id}">${t('resetElo')}</button>
              ${
                u.is_banned
                  ? `<button class="btn btn-gold btn-xs" data-unban="${u.id}">${t('unban')}</button>`
                  : `<button class="btn btn-danger btn-xs" data-ban="${u.id}">${t('ban')}</button>`
              }
            </div>
          </div>`
          )
          .join('')}
      </div>
      `
    );
    document.getElementById('admTabUsers').onclick = () => openAdminModal('users');
    document.getElementById('admTabFb').onclick = () => openAdminModal('feedback');
    document.querySelectorAll('[data-ban]').forEach((b) => {
      b.onclick = async () => {
        await api('/api/admin/ban', { method: 'POST', body: { userId: b.dataset.ban } });
        openAdminModal('users');
      };
    });
    document.querySelectorAll('[data-unban]').forEach((b) => {
      b.onclick = async () => {
        await api('/api/admin/unban', { method: 'POST', body: { userId: b.dataset.unban } });
        openAdminModal('users');
      };
    });
    document.querySelectorAll('[data-reset]').forEach((b) => {
      b.onclick = async () => {
        await api('/api/admin/reset-elo', { method: 'POST', body: { userId: b.dataset.reset } });
        openAdminModal('users');
      };
    });
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  return {
    init,
    getUser: () => currentUser,
    getToken: () => token,
    renderAuthBar,
    openAuthModal,
    openProfileModal,
    openPublicProfile,
    openLeaderboardModal,
    openFriendsModal,
    openFeedbackModal,
    closeModal,
    handleSessionKicked: () => setSession(null, null),
  };
})();
