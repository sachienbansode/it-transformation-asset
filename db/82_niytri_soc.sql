-- 2.33 (ITH-229) — NIYTRI SOC module: RED / AMBER security alerts with a full trail, SOC settings (rules, alert e-mail
-- recipients), and the "SOC Analyst" role. Re-runnable.
CREATE TABLE IF NOT EXISTS public.soc_alerts (
  id               serial PRIMARY KEY,
  code             text UNIQUE,
  rule             text NOT NULL,
  severity         text NOT NULL CHECK (severity IN ('RED', 'AMBER')),
  title            text NOT NULL,
  details          jsonb NOT NULL DEFAULT '{}'::jsonb,
  agent_id         integer REFERENCES public.asset_agents(id) ON DELETE SET NULL,
  hostname         text,
  employee_id      integer REFERENCES public.users(id) ON DELETE SET NULL,
  windows_user     text,
  dedupe_key       text NOT NULL,
  first_seen       timestamptz NOT NULL DEFAULT now(),
  last_seen        timestamptz NOT NULL DEFAULT now(),
  occurrences      integer NOT NULL DEFAULT 1,
  status           text NOT NULL DEFAULT 'New' CHECK (status IN ('New', 'Acknowledged', 'Investigating', 'Resolved', 'False positive')),
  assigned_to      integer REFERENCES public.users(id) ON DELETE SET NULL,
  incident_id      integer,
  source_cleared_at timestamptz,
  notified_at      timestamptz,
  escalated_at     timestamptz,
  closed_at        timestamptz,
  closed_by        text,
  resolution       text,
  created_at       timestamptz NOT NULL DEFAULT now()
);
-- one open alert per finding; a resolved finding that comes back opens a new alert
CREATE UNIQUE INDEX IF NOT EXISTS soc_alerts_open_key ON public.soc_alerts (dedupe_key) WHERE status NOT IN ('Resolved', 'False positive');
CREATE INDEX IF NOT EXISTS soc_alerts_status_idx ON public.soc_alerts (status, severity, last_seen DESC);
CREATE INDEX IF NOT EXISTS soc_alerts_emp_idx ON public.soc_alerts (employee_id, first_seen DESC);

-- append-only trail of everything that happened to an alert
CREATE TABLE IF NOT EXISTS public.soc_alert_trail (
  id          bigserial PRIMARY KEY,
  alert_id    integer NOT NULL REFERENCES public.soc_alerts(id) ON DELETE CASCADE,
  at          timestamptz NOT NULL DEFAULT now(),
  by_name     text NOT NULL,
  action      text NOT NULL,
  from_status text,
  to_status   text,
  note        text
);
CREATE INDEX IF NOT EXISTS soc_alert_trail_alert_idx ON public.soc_alert_trail (alert_id, at);
CREATE OR REPLACE FUNCTION public.soc_trail_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'The SOC alert trail cannot be changed or deleted'; END $$;
DROP TRIGGER IF EXISTS soc_alert_trail_no_change ON public.soc_alert_trail;
CREATE TRIGGER soc_alert_trail_no_change BEFORE UPDATE OR DELETE ON public.soc_alert_trail FOR EACH ROW
  WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION public.soc_trail_immutable();

INSERT INTO public.roles (name, description, is_system, default_dashboard)
VALUES ('SOC Analyst', 'NIYTRI SOC: see and act on RED / AMBER alerts, investigations and reports, device policy (view)', false, '/soc')
ON CONFLICT (name) DO NOTHING;
INSERT INTO public.role_permissions (role_id, module, access_level)
SELECT r.id, 'soc', 'write' FROM public.roles r
WHERE r.name = 'SOC Analyst' AND NOT EXISTS (SELECT 1 FROM public.role_permissions p WHERE p.role_id = r.id AND p.module = 'soc');

INSERT INTO public.settings (key, value) VALUES ('soc.settings', '{}'::jsonb) ON CONFLICT (key) DO NOTHING;
