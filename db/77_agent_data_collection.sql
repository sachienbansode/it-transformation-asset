-- 2.21 (ITH-210): what the device agent may collect and show — set by the administrator, with change history.
-- Device health, sign-in / sign-out and failed sign-ins are always collected. Re-runnable.
BEGIN;
CREATE TABLE IF NOT EXISTS public.asset_agent_signins (
  id         bigserial PRIMARY KEY,
  agent_id   integer NOT NULL,
  record_id  bigint NOT NULL,
  at         timestamptz NOT NULL,
  event      text NOT NULL,          -- Sign-in | Sign-out | Failed sign-in | Locked | Unlocked
  user_name  text,
  how        text,                   -- At the device | Remote Desktop | Cached (offline) | Unlock | Network
  source     text,                   -- remote address, if any
  reason     text,                   -- failed sign-in reason
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agent_id, record_id)
);
CREATE INDEX IF NOT EXISTS asset_agent_signins_agent_at ON public.asset_agent_signins (agent_id, at DESC);
CREATE INDEX IF NOT EXISTS asset_agent_signins_failed ON public.asset_agent_signins (at DESC) WHERE event = 'Failed sign-in';

CREATE TABLE IF NOT EXISTS public.agent_collection_history (
  id         bigserial PRIMARY KEY,
  item       text NOT NULL,          -- usage | apps | software | network | lockEvents | exclusion
  user_id    integer,                -- for exclusions
  old_value  text,
  new_value  text,
  reason     text,
  changed_by text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agent_collection_history_at ON public.agent_collection_history (changed_at DESC);

-- start from the current application-tracking switch
INSERT INTO public.settings (key, value)
SELECT 'assetAgent.collection', jsonb_build_object('usage', true, 'apps', coalesce((SELECT (value)::text <> 'false' FROM public.settings WHERE key = 'assetAgent.trackApps'), true), 'software', true, 'network', true, 'lockEvents', true)
WHERE NOT EXISTS (SELECT 1 FROM public.settings WHERE key = 'assetAgent.collection');
COMMIT;
