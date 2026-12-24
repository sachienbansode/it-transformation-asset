-- 2.44 (ITH-258) — USB file activity: the native NIYTRI Agent (2.1.0+) records files written, renamed or deleted on
-- USB drives (file name, folder, size, time, drive and Windows user — never file contents). Shown under
-- NIYTRI Agent › USB File Activity: Super Admin only, unless the "USB Activity Reviewer" role is given. Re-runnable.

CREATE TABLE IF NOT EXISTS public.agent_usb_file_events (
  id            bigserial PRIMARY KEY,
  agent_id      integer NOT NULL REFERENCES public.asset_agents(id),
  event_id      text NOT NULL,
  occurred_at   timestamptz NOT NULL,
  received_at   timestamptz NOT NULL DEFAULT now(),
  action        text NOT NULL,              -- Copied / written, Changed, Renamed, Deleted
  path          text NOT NULL,              -- folder and file name on the USB drive, e.g. \Reports\Q3.xlsx
  old_path      text,                       -- for Renamed
  file_name     text,
  ext           text,
  size_bytes    bigint,
  drive         text,                       -- E:
  volume_label  text,
  volume_serial text,
  device_model  text,
  device_serial text,
  win_user      text,                       -- Windows user signed in at the computer
  UNIQUE (agent_id, event_id)
);
CREATE INDEX IF NOT EXISTS agent_usb_file_events_at ON public.agent_usb_file_events (occurred_at DESC);
CREATE INDEX IF NOT EXISTS agent_usb_file_events_agent_at ON public.agent_usb_file_events (agent_id, occurred_at DESC);

-- large-copy alerts (one per computer per alert window)
CREATE TABLE IF NOT EXISTS public.agent_usb_file_alerts (
  id         serial PRIMARY KEY,
  agent_id   integer NOT NULL REFERENCES public.asset_agents(id),
  from_at    timestamptz NOT NULL,
  to_at      timestamptz NOT NULL,
  files      integer NOT NULL,
  bytes      bigint NOT NULL,
  reason     text NOT NULL,
  win_user   text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agent_usb_file_alerts_agent ON public.agent_usb_file_alerts (agent_id, created_at DESC);

-- what counts as a large copy: more than <mb> MB or more than <files> files written to USB within <minutes> minutes
INSERT INTO public.settings (key, value) VALUES ('assetAgent.usbAlert', '{"mb": 500, "files": 200, "minutes": 60}'::jsonb) ON CONFLICT (key) DO NOTHING;

INSERT INTO public.roles (name, description, is_system, default_dashboard) VALUES
  ('USB Activity Reviewer', 'NIYTRI Agent: view USB file activity (files written, renamed or deleted on USB drives) and large-copy alerts', false, '/agent/usb-files')
ON CONFLICT (name) DO NOTHING;
INSERT INTO public.role_permissions (role_id, module, access_level)
SELECT r.id, 'usb_files', 'read' FROM public.roles r
WHERE r.name = 'USB Activity Reviewer' AND NOT EXISTS (SELECT 1 FROM public.role_permissions p WHERE p.role_id = r.id AND p.module = 'usb_files');

-- installer handed out with installation keys (Agent Settings): servers already running keep the PowerShell agent until
-- the Super Admin / Agent Admin switches to the MSI after testing it; new client databases start with the MSI.
INSERT INTO public.settings (key, value) VALUES ('assetAgent.installer', '"powershell"'::jsonb) ON CONFLICT (key) DO NOTHING;
