-- 2.30 (ITH-224) — two groups per policy: who can READ it and who must ACCEPT it. Each is "everyone" or a custom
-- selection. policies.audience stays "who must accept" (so existing policies behave exactly as before);
-- policies.read_audience = who can read (NULL = same people as must accept). Readers who need not accept can open the
-- policy and optionally "Mark as read"; opens and acknowledgements are recorded per version. Re-runnable.
ALTER TABLE public.policies ADD COLUMN IF NOT EXISTS read_audience jsonb;
CREATE TABLE IF NOT EXISTS public.policy_reads (
  policy_id       integer NOT NULL REFERENCES public.policies(id) ON DELETE CASCADE,
  version         integer NOT NULL,
  user_id         integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  first_opened_at timestamptz NOT NULL DEFAULT now(),
  last_opened_at  timestamptz NOT NULL DEFAULT now(),
  open_count      integer NOT NULL DEFAULT 1,
  acknowledged_at timestamptz,
  PRIMARY KEY (policy_id, version, user_id)
);
