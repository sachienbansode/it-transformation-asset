-- 2.26 (ITH-215) — Windows screen lock after 10 minutes for every user: device policy rule "screen_lock" on, 10 minutes,
-- applied on the device by the NIYTRI agent (1.4.0). Set once; later changes by the admin are kept (re-runnable).
UPDATE device_policies
   SET rules = jsonb_set(coalesce(rules, '{}'::jsonb), '{screen_lock}',
                 coalesce(rules->'screen_lock', '{}'::jsonb) || '{"on": true, "value": 10, "enforce": true}'::jsonb, true),
       version = version + 1, updated_by = 'System (2.26 — screen lock 10 min)', updated_at = now()
 WHERE is_active AND (rules->'screen_lock'->>'enforce') IS NULL;
