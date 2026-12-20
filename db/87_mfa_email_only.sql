-- 2.41 (ITH-252) — two-step sign-in uses a code by email only; authenticator apps (Microsoft / Google Authenticator) are no longer used.
-- People who had turned on an authenticator app keep two-step sign-in, now with a code by email; their app secret is removed.
-- Each change is recorded in the audit trail and the person gets an in-app notice. Re-runnable; creates no users.
INSERT INTO public.audit_logs (entity_type, entity_id, action, performed_by, summary)
SELECT 'User', u.id, 'MFA_CHANGED', 'System (2.41)', 'Authenticator app removed — two-step sign-in now uses a code by email'
  FROM public.users u WHERE u.mfa_enabled AND u.mfa_method <> 'email';
INSERT INTO public.notifications (user_id, title, message, type, link)
SELECT u.id, 'Two-step sign-in now uses a code by email',
       'Authenticator apps are no longer used. When you sign in, a 6-digit code is sent to your email. You can remove IT Hub from your authenticator app.',
       'info', '/profile'
  FROM public.users u WHERE u.mfa_enabled AND u.mfa_method <> 'email';
UPDATE public.users SET mfa_method = 'email', mfa_secret = NULL WHERE mfa_method IS DISTINCT FROM 'email' OR mfa_secret IS NOT NULL;
ALTER TABLE public.users ALTER COLUMN mfa_method SET DEFAULT 'email';
