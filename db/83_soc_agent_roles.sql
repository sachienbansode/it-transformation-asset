-- 2.34 (ITH-232) — NIYTRI SOC and agent administration are for the Super Admin only, unless one of these roles is given:
--   SOC Admin    soc = admin   everything in NIYTRI SOC incl. SOC settings, device policy changes, usage reports
--   SOC Analyst  soc = write   SOC screens, act on alerts; no settings, no usage reports
--   SOC Auditor  soc = read    view only (alerts, trail, device policy, SOC audit trail)
--   Agent Admin  agent = admin agent settings, installation keys, agent download, Device Health (asset_registry read)
-- No other role keeps the "soc" or "agent" permission. Re-runnable.
INSERT INTO public.roles (name, description, is_system, default_dashboard) VALUES
  ('SOC Admin', 'NIYTRI SOC: full control — alerts, rules and alert e-mails, device policy, device data and usage reports, SOC audit trail', false, '/soc'),
  ('SOC Analyst', 'NIYTRI SOC: see and act on RED / AMBER alerts, investigations and reports, device policy (view)', false, '/soc'),
  ('SOC Auditor', 'NIYTRI SOC: view only — alerts and their trail, device policy, SOC audit trail (for internal / external auditors)', false, '/soc'),
  ('Agent Admin', 'NIYTRI agent: agent settings, installation keys, agent download and uninstall, Device Health', false, '/asset-agents')
ON CONFLICT (name) DO NOTHING;
DELETE FROM public.role_permissions p USING public.roles r
 WHERE p.role_id = r.id AND p.module IN ('soc', 'agent') AND r.name NOT IN ('SOC Admin', 'SOC Analyst', 'SOC Auditor', 'Agent Admin');
INSERT INTO public.role_permissions (role_id, module, access_level)
SELECT r.id, x.module, x.lvl FROM public.roles r JOIN (VALUES ('SOC Admin', 'soc', 'admin'), ('SOC Analyst', 'soc', 'write'), ('SOC Auditor', 'soc', 'read'),
  ('Agent Admin', 'agent', 'admin'), ('Agent Admin', 'asset_registry', 'read')) AS x(role, module, lvl) ON x.role = r.name
WHERE NOT EXISTS (SELECT 1 FROM public.role_permissions p WHERE p.role_id = r.id AND p.module = x.module);
UPDATE public.role_permissions p SET access_level = x.lvl FROM public.roles r JOIN (VALUES ('SOC Admin', 'soc', 'admin'), ('SOC Analyst', 'soc', 'write'), ('SOC Auditor', 'soc', 'read'), ('Agent Admin', 'agent', 'admin')) AS x(role, module, lvl) ON x.role = r.name
 WHERE p.role_id = r.id AND p.module = x.module AND p.access_level <> x.lvl;
