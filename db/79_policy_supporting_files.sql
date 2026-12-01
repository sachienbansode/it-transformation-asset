-- 2.27 (ITH-220) — supporting files on a policy (Word, Excel, slides, images, zip …): users who can see the policy can
-- download them; allowed file types and size are set by the Super Admin (Policy Register › Supporting file settings). Re-runnable.
CREATE TABLE IF NOT EXISTS public.policy_files (
  id           serial PRIMARY KEY,
  policy_id    integer NOT NULL REFERENCES public.policies(id) ON DELETE CASCADE,
  file_name    text NOT NULL,
  description  text,
  size_bytes   integer NOT NULL,
  content_type text,
  sha256       text NOT NULL,
  data         bytea,                 -- kept here only when no cloud file storage is set up
  object_key   text,
  store_cfg    jsonb,
  uploaded_by  text,
  uploaded_at  timestamptz NOT NULL DEFAULT now(),
  removed_at   timestamptz,
  removed_by   text,
  removed_reason text
);
CREATE INDEX IF NOT EXISTS policy_files_policy_idx ON public.policy_files (policy_id) WHERE removed_at IS NULL;
INSERT INTO public.settings (key, value)
VALUES ('policies.supportingFiles', '{"types": ["pdf","docx","doc","xlsx","xls","csv","pptx","ppt","txt","png","jpg","jpeg","zip","msg"], "maxMB": 20, "maxFiles": 10}')
ON CONFLICT (key) DO NOTHING;
