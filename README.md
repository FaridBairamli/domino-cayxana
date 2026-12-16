# 🎲 Domino Çayxana — 101 & Telefon Multiplayer Web Game

[![Live Demo](https://img.shields.io/badge/Live%20Demo-domino--cayxana.onrender.com-1f9d60?style=for-the-badge&logo=render&logoColor=white)](https://domino-cayxana.onrender.com)
[![Node.js](https://img.shields.io/badge/Node.js-18%2B-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-e5b84b?style=for-the-badge)](#architecture)
[![Languages](https://img.shields.io/badge/Languages-AZ%20%7C%20TR%20%7C%20EN%20%7C%20RU-1565c0?style=for-the-badge)](#features)
[![Built with Antigravity](https://img.shields.io/badge/Built%20with-Antigravity%20AI-4285F4?style=for-the-badge&logo=google&logoColor=white)](#built-with-ai--antigravity)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=for-the-badge)](LICENSE)

A real-time multiplayer **Azerbaijani Çayxana Domino** web application supporting both **101 Domino** and **Telefon (365 / All Fives)**—built with **zero external npm dependencies**, featuring a custom RFC 6455 WebSocket server, authentic teahouse visuals, drag-and-drop gameplay, a classic *Fırıldaq* (cheating & catching) system, smart AI bots, full account & separate ELO leaderboards, and responsive desktop + mobile browser support.

👉 **Play Live:** [https://domino-cayxana.onrender.com](https://domino-cayxana.onrender.com)

---

## ✨ Features

### 🎲 Authentic Azerbaijani Domino Modes
- **101 Domino:**
  - 28-tile double-six set (`0-0` to `6-6`), 7 tiles dealt per player, Round 1 starts with `1-1` (*bir qoşa*).
  - **13-Point Opening Threshold (*Saya düşmək*):** A player/team must score at least `13` points in a single round to open their scoreboard.
  - **Special `0-0` Rule:** Holding only `0-0` at round end counts as `10` points (`6-6` = `12`).
  - **Bazar Draw-2 Rule:** When stuck, draw 2 tiles at a time while leaving the last 1–2 tiles closed; press **Pass** when unable to draw.
  - **Fish (*Balıq*):** Lowest remaining pip total wins the losing side's pips (tie = `0`).
- **Telefon (365 / All Fives):**
  - Round 1 starts with `2-3` (instant `+5` points).
  - **Multiples of 5 Auto-Scoring:** Whenever all open ends sum to a multiple of `5` (`5, 10, 15, 20, 25, 30...`), points are awarded automatically. Doubles at open ends count `2×` (`5-5` = `10`).
  - **Authentic Çayxana Spinner Rule:** The **first double whose left and right sides are both filled** becomes the 4-way **Telefon Spinner** (`★`), opening perpendicular top & bottom branches.
  - **35-Point Instant Victory:** Making the open ends sum to exactly `35` wins the entire match immediately!
  - **Round-End Rounding:** Losing side's remaining pips are rounded **up to the nearest 5** (`8 → 10`, `11 → 15`); crossing `365` finishes the current round before declaring the winner.
- **Fırıldaq (Cheating & Catching System):**
  - Optional room toggle (enabled by default): drag a non-matching tile onto any open end (`🤫`).
  - **2-Step Catch Flow:** Any opponent can click **🚨 Tut! (Fırıldaq)** and select the latest played tile **before the next player plays or passes**.
  - **Penalties:** Caught cheater loses `−25` points (can go below `0`) and the tile returns to their hand; false accusation costs `−10` points.

### 🪵 Classic Çayxana Table & Mobile UX
- **Tactile Board & Animations:** Walnut wood & emerald felt table, crisp 3D ivory tiles with true 90°-rotated horizontal `6` pips (3×2), directional slide-and-slam placement animations, visual face-down opponent tile racks, and live `+5/+10/+15` preview badges.
- **Drag-and-Drop Controls:** Drag tiles onto open ends to play, and drag tiles within your own hand tray to sort them however you like.
- **Multi-Lobby Rooms & Smart Bots:** 2, 3, or 4 players (`2v2` teams or `FFA`), password-protected rooms, shareable `?room=CODE` links, configurable turn timer (`15s / 30s / 60s / Off`), joiners/spectators replacing bots mid-game, and host **Mute / Kick** controls.
- **Built-In Rules & Feedback:** Multilingual **📖 Rules (Qaydalar)** modal and **💡 Fix / Suggest** submission button connected directly to the Admin Panel.
- **4 Languages:** Instant switching between **Azərbaycan (AZ)**, **Türkçe (TR)**, **English (EN)**, and **Русский (RU)**.

### 👤 Accounts, Separate ELOs & Admin Panel
- **Flexible Auth:** Guest Mode, Email + Password with 6-digit OTP verification & password reset (Brevo/Resend), and **Google Sign-In**.
- **Security:** `crypto.scrypt` salted password hashing, IP rate limiting, 30-day sessions, and single active device enforcement.
- **Profiles, Friends & Separate Leaderboards:** Custom 128×128 avatar cropper, bio & country flags, clickable public profiles, Friends list with live room invites, Match History, and **separate Leaderboards for 101 ELO and Telefon ELO** (plus `Best Telefon Move` & `Fish Wins` stats).
- **Admin Panel:** User management (Ban/Unban, Reset ELO) and a dedicated **Feedback** tab to review and resolve player bug reports & suggestions.

---

## 🏗️ Architecture

Zero external npm packages—everything runs on built-in Node.js modules (`http`, `https`, `crypto`, `fs`, `os`, `zlib`, `fetch`):

```text
├── server/
│   ├── index.js          # HTTP/HTTPS + multi-lobby WebSocket server & match lifecycle
│   ├── ws.js             # Custom RFC 6455 WebSocket server (fragmentation, keepalive)
│   ├── tls.js            # Pure Node.js X.509 v3 self-signed cert generator (local HTTPS)
│   ├── db.js             # Supabase PostgREST adapter + local JSON fallback
│   ├── auth.js           # scrypt hashing, 6-digit OTP email, Google OAuth, rate limiter, ELO
│   ├── api.js            # REST API (Auth, Profile, Friends, Leaderboard, Feedback, Admin)
│   └── engine/
│       ├── tiles.js      # 28-tile deck, special 0-0 & roundUpTo5 scoring helpers
│       ├── board.js      # 101 & 4-way Telefon Spinner board state + Fırıldaq tracking
│       ├── game.js       # Full 101 & Telefon round/match state machine
│       └── bot.js        # Smart AI bot decision engine for both modes
├── public/
│   ├── index.html        # Single-page app (Room Browser, Lobby, Table, Modals)
│   ├── favicon.svg / png # Custom emerald & gold domino icon
│   ├── css/style.css     # Classic Azerbaijani Çayxana theme & responsive mobile styles
│   └── js/               # app.js, board.js, accounts.js, i18n.js, sound.js
├── tests/
│   ├── engine.test.js    # 8 automated tests (101, Telefon spinner, 35-win, Fırıldaq, bots)
│   └── accounts.test.js  # Auth, OTP, friends, separate ELOs & admin integration tests
├── render.yaml           # One-click Render.com Blueprint config
├── Dockerfile            # Zero-dependency Node 22 Alpine container
└── supabase_schema.sql   # Postgres tables (domino_*), indexes & service_role grants
```

---

## 🚀 Quick Start (Local)

Requires **Node.js 18+** (no `npm install` needed):

```bash
# Start server (runs local HTTPS on port 443 / fallback 4443)
node server/index.js

# Or run in plain HTTP mode
PORT=3456 node server/index.js

# Run automated test suite (10/10 passing)
node tests/engine.test.js && node tests/accounts.test.js
```

On Windows, you can also double-click `start.bat`.

---

## ☁️ Free Cloud Deployment (Render + Supabase + Brevo + Google)

1. Deploy directly on [Render.com](https://render.com) via **New → Blueprint** using `render.yaml`.
2. Run `supabase_schema.sql` in your free [Supabase](https://supabase.com) project's SQL Editor.
3. Configure these environment variables in Render:

| Variable | Required | Description |
|---|---|---|
| `NODE_ENV` | Yes | Set to `production` |
| `SUPABASE_URL` | Optional* | Supabase project URL (`https://xxxx.supabase.co`) |
| `SUPABASE_SERVICE_KEY` | Optional* | Supabase Secret / `service_role` key |
| `BREVO_API_KEY` | Optional | Free Brevo API key for 6-digit verification & feedback emails |
| `EMAIL_FROM` | Optional | Verified sender email address in Brevo |
| `GOOGLE_CLIENT_ID` | Optional | Google OAuth 2.0 Web Client ID for Google Sign-In |
| `ADMIN_EMAIL` | Optional | Email address granted Admin Panel privileges |

*\*Without Supabase variables, the server automatically falls back to a local JSON store (`data/db.json`).*

---

## 🤖 Built with AI — Antigravity

This project was designed, built, tested, and deployed end-to-end in collaboration with **[Antigravity](https://deepmind.google/)**, an agentic AI coding assistant developed by the **Google DeepMind** team, guided by [@FaridBairamli](https://github.com/FaridBairamli).

### How Antigravity Handled This Project
1. **Requirements-First Discovery:** Interviewed the project owner with **50 targeted questions** to lock down authentic Azerbaijani **101** and **Telefon** rules—including the exact *çayxana* spinner rule (*sağ və solu doldurulan ilk qoşa əsas olur*), 35-point instant win, bazar draw-2 limits, and *Fırıldaq* catch mechanics.
2. **Zero-Dependency Full-Stack Architecture:** Built the complete backend, 2D auto-fitting board renderer, Web Audio sound effects, custom SVG/PNG favicon, and Supabase + Brevo + Google OAuth account system using zero external npm packages.
3. **Automated & Live Browser QA:** Verified rules with **10/10 automated tests** and ran live browser QA sessions to catch and fix corner-turn alignment, side-rack overlap, viewport overflow, and `nodeUid` revert edge cases.
4. **End-to-End Cloud Deployment:** Provisioned the `domino_*` tables in **Supabase**, created and uploaded this **GitHub** repository, deployed the Blueprint on **Render**, configured **Google Cloud OAuth** origins, and verified production live.

---

## 📄 License

This project is licensed under the [MIT License](LICENSE).
