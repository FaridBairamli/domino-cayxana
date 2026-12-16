-- Domino Çayxana — Supabase Postgres Schema
-- Uses separate domino_* tables so it can safely share your existing Supabase project with Okey 101.

CREATE TABLE IF NOT EXISTS public.domino_users (
  id UUID PRIMARY KEY,
  email TEXT UNIQUE,
  username TEXT NOT NULL,
  username_lower TEXT NOT NULL UNIQUE,
  password_hash TEXT,
  google_sub TEXT UNIQUE,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  otp_code TEXT,
  otp_expires_at TIMESTAMPTZ,
  session_token TEXT,
  session_expires_at TIMESTAMPTZ,
  avatar TEXT,
  bio TEXT DEFAULT '',
  country TEXT DEFAULT 'AZ',
  is_admin BOOLEAN NOT NULL DEFAULT FALSE,
  is_banned BOOLEAN NOT NULL DEFAULT FALSE,
  elo_101 INTEGER NOT NULL DEFAULT 1000,
  games_101 INTEGER NOT NULL DEFAULT 0,
  wins_101 INTEGER NOT NULL DEFAULT 0,
  elo_telefon INTEGER NOT NULL DEFAULT 1000,
  games_telefon INTEGER NOT NULL DEFAULT 0,
  wins_telefon INTEGER NOT NULL DEFAULT 0,
  highest_telefon_move INTEGER NOT NULL DEFAULT 0,
  fish_wins INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_domino_users_session ON public.domino_users (session_token);
CREATE INDEX IF NOT EXISTS idx_domino_users_elo_101 ON public.domino_users (elo_101 DESC);
CREATE INDEX IF NOT EXISTS idx_domino_users_elo_telefon ON public.domino_users (elo_telefon DESC);

CREATE TABLE IF NOT EXISTS public.domino_friendships (
  id UUID PRIMARY KEY,
  requester_id UUID NOT NULL REFERENCES public.domino_users(id) ON DELETE CASCADE,
  addressee_id UUID NOT NULL REFERENCES public.domino_users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_domino_friends_req ON public.domino_friendships (requester_id);
CREATE INDEX IF NOT EXISTS idx_domino_friends_add ON public.domino_friendships (addressee_id);

CREATE TABLE IF NOT EXISTS public.domino_matches (
  id UUID PRIMARY KEY,
  mode TEXT NOT NULL,
  player_count INTEGER NOT NULL,
  team_mode TEXT NOT NULL,
  participants JSONB NOT NULL,
  participant_ids TEXT[] NOT NULL,
  winner_side INTEGER,
  instant_win_35 BOOLEAN NOT NULL DEFAULT FALSE,
  rounds_played INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_domino_matches_participants ON public.domino_matches USING GIN (participant_ids);
CREATE INDEX IF NOT EXISTS idx_domino_matches_created ON public.domino_matches (created_at DESC);

CREATE TABLE IF NOT EXISTS public.domino_feedback (
  id UUID PRIMARY KEY,
  user_id UUID REFERENCES public.domino_users(id) ON DELETE SET NULL,
  username TEXT NOT NULL DEFAULT 'Guest',
  kind TEXT NOT NULL DEFAULT 'suggestion',
  message TEXT NOT NULL,
  page_url TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_domino_feedback_created ON public.domino_feedback (created_at DESC);

-- Ensure service_role has full access (avoids PostgREST permission denied errors)
GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON TABLE public.domino_users TO service_role;
GRANT ALL PRIVILEGES ON TABLE public.domino_friendships TO service_role;
GRANT ALL PRIVILEGES ON TABLE public.domino_matches TO service_role;
GRANT ALL PRIVILEGES ON TABLE public.domino_feedback TO service_role;
