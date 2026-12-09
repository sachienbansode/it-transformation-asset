-- 2.40 (ITH-249) — push notifications to computers through the NIYTRI agent (shown as a Windows notification from the tray).
-- One row per computer per message; the 1-minute online signal picks up undelivered rows. Re-runnable; creates no users.
CREATE TABLE IF NOT EXISTS public.agent_messages (
  id serial PRIMARY KEY,
  batch text NOT NULL,                       -- one send = one batch (MSG-000001) across many computers
  agent_id integer NOT NULL REFERENCES public.asset_agents(id),
  title text NOT NULL,
  body text NOT NULL,
  link text,
  severity text NOT NULL DEFAULT 'info',     -- info, warning, critical
  source text NOT NULL DEFAULT 'manual',     -- manual, usb, policy, soc
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '24 hours',
  delivered_at timestamptz
);
CREATE INDEX IF NOT EXISTS agent_messages_pending ON public.agent_messages (agent_id) WHERE delivered_at IS NULL;
CREATE INDEX IF NOT EXISTS agent_messages_batch ON public.agent_messages (batch);
CREATE SEQUENCE IF NOT EXISTS public.agent_message_batch_seq;
ALTER TABLE public.agent_usb_requests ADD COLUMN IF NOT EXISTS warned_at timestamptz;   -- 10-minute warning sent to the computer
