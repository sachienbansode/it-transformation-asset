-- 2.35 (ITH-233) — NIYTRI Agent module: device policies (settings the agent applies) targeted at everyone or chosen
-- departments / roles / employees / devices, with maker-checker approval, versions, push status per device and website
-- control (categories, block and allow lists). Re-runnable.
CREATE TABLE IF NOT EXISTS public.agent_policies (
  id            serial PRIMARY KEY,
  code          text UNIQUE,
  name          text NOT NULL,
  description   text,
  draft         jsonb NOT NULL DEFAULT '{}'::jsonb,    -- {settings, audience, priority, validUntil} being edited
  published     jsonb,                                 -- the version devices get (null = not active)
  status        text NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft', 'Awaiting approval', 'Published', 'Unpublished')),
  version       integer NOT NULL DEFAULT 0,
  submitted_by  text, submitted_by_id integer, submitted_at timestamptz,
  approved_by   text, approved_at timestamptz,
  review_note   text,
  created_by    text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by    text, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.agent_policy_versions (
  id          serial PRIMARY KEY,
  policy_id   integer NOT NULL REFERENCES public.agent_policies(id) ON DELETE CASCADE,
  version     integer NOT NULL,
  content     jsonb NOT NULL,
  submitted_by text, approved_by text, published_at timestamptz NOT NULL DEFAULT now(), note text,
  UNIQUE (policy_id, version)
);
-- what each device should have, what it reported back
CREATE TABLE IF NOT EXISTS public.agent_policy_state (
  agent_id      integer PRIMARY KEY REFERENCES public.asset_agents(id) ON DELETE CASCADE,
  desired       jsonb NOT NULL DEFAULT '{}'::jsonb,
  desired_hash  text,
  sources       jsonb NOT NULL DEFAULT '{}'::jsonb,
  sent_at       timestamptz,
  applied_hash  text,
  applied_at    timestamptz,
  results       jsonb NOT NULL DEFAULT '{}'::jsonb,
  state         text NOT NULL DEFAULT 'Pending'
);
INSERT INTO public.settings (key, value) VALUES ('agentPolicies.makerChecker', 'true'::jsonb) ON CONFLICT (key) DO NOTHING;
