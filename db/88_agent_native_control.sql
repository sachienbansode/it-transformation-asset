-- 2.42 (ITH-255/256) — NIYTRI Agent native (Windows service + MSI) and agent control from IT Hub:
-- pause / resume collection, remove device and uninstall the agent remotely (with reason, who and when).
-- Re-runnable; creates no users.
ALTER TABLE public.asset_agents ADD COLUMN IF NOT EXISTS paused_at timestamptz;
ALTER TABLE public.asset_agents ADD COLUMN IF NOT EXISTS paused_by text;
ALTER TABLE public.asset_agents ADD COLUMN IF NOT EXISTS paused_reason text;
ALTER TABLE public.asset_agents ADD COLUMN IF NOT EXISTS uninstall_requested_at timestamptz;
ALTER TABLE public.asset_agents ADD COLUMN IF NOT EXISTS uninstall_requested_by text;
ALTER TABLE public.asset_agents ADD COLUMN IF NOT EXISTS uninstall_reason text;
ALTER TABLE public.asset_agents ADD COLUMN IF NOT EXISTS uninstalled_at timestamptz;
ALTER TABLE public.asset_agents ADD COLUMN IF NOT EXISTS agent_kind text;   -- native (MSI service, 2.x) or powershell (1.x)
