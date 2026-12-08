-- 2.38 (ITH-242..245) — NIYTRI Agent: default BFSI device policies (as Drafts — nothing reaches devices until approved),
-- HOD and CXO roles used to target them, temporary USB access requests. Re-runnable; creates no users.

-- roles used only to target device policies (no screen access by themselves)
INSERT INTO public.roles (name, description, is_system, default_dashboard) VALUES
  ('HOD', 'Heads of department — used to target NIYTRI Agent device policies (HOD policy). Gives no screen access by itself.', false, '/my-assets'),
  ('CXO', 'CXO / leadership — used to target NIYTRI Agent device policies (CXO policy). Gives no screen access by itself.', false, '/my-assets')
ON CONFLICT (name) DO NOTHING;

ALTER TABLE public.agent_policies ADD COLUMN IF NOT EXISTS seed_key text;
CREATE UNIQUE INDEX IF NOT EXISTS agent_policies_seed_key ON public.agent_policies (seed_key) WHERE seed_key IS NOT NULL;

WITH it_dept AS (SELECT coalesce((SELECT key FROM public.masters WHERE category = 'department' AND (lower(key) = 'it' OR lower(label) IN ('it', 'information technology')) LIMIT 1), 'it') AS k),
d(seed, name, descr, draft) AS (VALUES
 ('bfsi-employee', 'Employee — BFSI baseline (most restricted)',
  'Applies to every computer. Most compliant setting per SEBI CSCRF / RBI IT guidelines: 5-minute screen lock, no USB storage, no Remote Desktop, Guest and Autorun off, Firewall on, and all risky website categories blocked (personal e-mail, file sharing, messaging, public AI, social media, streaming, gambling, crypto, shopping, job portals, proxies). Other policies loosen it for chosen roles or teams.',
  '{"settings":{"screenLockMins":5,"usb":"block","rdp":"off","guest":"off","autorun":"off","firewall":"on","web":{"categories":["social","personal_mail","file_sharing","messaging","ai_tools","streaming","gambling","crypto","shopping","jobs","proxy_vpn"],"block":[],"allow":[]}},"audience":{"all":true},"priority":100,"validUntil":null}'::jsonb),
 ('bfsi-hod', 'HOD — department heads',
  'For the HOD role. 10-minute screen lock, USB read only (can open files from a pen drive, cannot copy to it). Social media, streaming and shopping are allowed; data-leak and high-risk categories stay blocked (personal e-mail, file sharing, messaging, public AI, gambling, crypto, proxies, job portals). Remote Desktop, Guest, Autorun and Firewall come from the Employee baseline.',
  '{"settings":{"screenLockMins":10,"usb":"readonly","web":{"categories":["personal_mail","file_sharing","messaging","ai_tools","gambling","crypto","proxy_vpn","jobs"],"block":[],"allow":[]}},"audience":{"all":false,"roles":[]},"priority":50,"validUntil":null}'::jsonb),
 ('bfsi-cxo', 'CXO — leadership',
  'For the CXO role. 15-minute screen lock, USB read only, only data-leak and high-risk website categories blocked (file sharing, gambling, crypto, proxies). Remote Desktop, Guest, Autorun and Firewall come from the Employee baseline.',
  '{"settings":{"screenLockMins":15,"usb":"readonly","web":{"categories":["file_sharing","gambling","crypto","proxy_vpn"],"block":[],"allow":[]}},"audience":{"all":false,"roles":[]},"priority":40,"validUntil":null}'::jsonb),
 ('bfsi-it', 'IT team — support access',
  'For the IT department. Remote Desktop allowed (support), USB read only, 10-minute screen lock; file sharing and public AI tools allowed for work, high-risk categories blocked.',
  '{"settings":{"screenLockMins":10,"usb":"readonly","rdp":"allow","web":{"categories":["social","streaming","gambling","crypto","shopping","jobs","messaging"],"block":[],"allow":[]}},"audience":{"all":false,"departments":[]},"priority":60,"validUntil":null}'::jsonb),
 ('bfsi-dealing', 'Dealing room / trading desk — strictest',
  'Recommended for dealers, RMS and back-office terminals handling client orders: 3-minute screen lock, no USB, no Remote Desktop, every website category blocked. Choose the department, role or computers before submitting.',
  '{"settings":{"screenLockMins":3,"usb":"block","rdp":"off","guest":"off","autorun":"off","firewall":"on","web":{"categories":["social","personal_mail","file_sharing","messaging","ai_tools","streaming","gambling","crypto","shopping","jobs","proxy_vpn"],"block":[],"allow":[]}},"audience":{"all":false,"departments":[]},"priority":30,"validUntil":null}'::jsonb),
 ('bfsi-contractor', 'Interns, contractors & vendors — time-bound',
  'Recommended for non-employees: same restrictions as the baseline plus a valid-until date so access ends with the contract. Choose the people or computers and set the end date before submitting.',
  '{"settings":{"screenLockMins":5,"usb":"block","rdp":"off","guest":"off","autorun":"off","firewall":"on","web":{"categories":["social","personal_mail","file_sharing","messaging","ai_tools","streaming","gambling","crypto","shopping","jobs","proxy_vpn"],"block":[],"allow":[]}},"audience":{"all":false,"users":[]},"priority":20,"validUntil":null}'::jsonb),
 ('bfsi-server', 'Servers — hardening',
  'Recommended for Windows servers (servers only get a policy when picked under Specific devices): Remote Desktop allowed for administrators, no USB storage, Guest and Autorun off, Firewall on, 15-minute screen lock. No website rules.',
  '{"settings":{"screenLockMins":15,"usb":"block","rdp":"allow","guest":"off","autorun":"off","firewall":"on"},"audience":{"all":false,"agents":[]},"priority":10,"validUntil":null}'::jsonb)
),
fx AS (SELECT d.seed, d.name, d.descr,
  CASE d.seed
    WHEN 'bfsi-hod' THEN jsonb_set(d.draft, '{audience,roles}', coalesce((SELECT jsonb_agg(id) FROM public.roles WHERE name = 'HOD'), '[]'::jsonb))
    WHEN 'bfsi-cxo' THEN jsonb_set(d.draft, '{audience,roles}', coalesce((SELECT jsonb_agg(id) FROM public.roles WHERE name = 'CXO'), '[]'::jsonb))
    WHEN 'bfsi-it' THEN jsonb_set(d.draft, '{audience,departments}', jsonb_build_array((SELECT k FROM it_dept)))
    ELSE d.draft END AS draft FROM d)
INSERT INTO public.agent_policies (name, description, draft, created_by, updated_by, seed_key)
SELECT fx.name, fx.descr, fx.draft, 'NIYTRI default', 'NIYTRI default', fx.seed FROM fx
WHERE NOT EXISTS (SELECT 1 FROM public.agent_policies p WHERE p.seed_key = fx.seed)
ORDER BY array_position(ARRAY['bfsi-employee','bfsi-hod','bfsi-cxo','bfsi-it','bfsi-dealing','bfsi-contractor','bfsi-server'], fx.seed);
UPDATE public.agent_policies SET code = 'AGP-' || lpad(id::text, 4, '0') WHERE code IS NULL;
-- temporary USB access: request → approval → active for a window of at most 3 hours → expires (device goes back to its policy)
CREATE TABLE IF NOT EXISTS public.agent_usb_requests (
  id serial PRIMARY KEY,
  code text,
  agent_id integer NOT NULL REFERENCES public.asset_agents(id),
  employee_id integer REFERENCES public.users(id),
  requested_by text NOT NULL,
  requested_by_id integer,
  reason text NOT NULL,
  mode text NOT NULL DEFAULT 'allow',             -- allow = read and copy, readonly = read only
  minutes integer NOT NULL,                       -- 15 … 180
  want_start timestamptz,                         -- requested start (null = as soon as approved)
  status text NOT NULL DEFAULT 'Pending',         -- Pending, Approved, Rejected, Cancelled, Expired, Revoked
  direct boolean NOT NULL DEFAULT false,          -- granted directly by IT (no request)
  decided_by text, decided_by_id integer, decided_at timestamptz, decision_note text,
  starts_at timestamptz, ends_at timestamptz, ended_at timestamptz, ended_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agent_usb_minutes CHECK (minutes BETWEEN 15 AND 180)
);
CREATE INDEX IF NOT EXISTS agent_usb_requests_agent ON public.agent_usb_requests (agent_id, status);
CREATE INDEX IF NOT EXISTS agent_usb_requests_status ON public.agent_usb_requests (status, ends_at);
