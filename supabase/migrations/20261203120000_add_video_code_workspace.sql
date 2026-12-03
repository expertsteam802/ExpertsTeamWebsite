ALTER TABLE public.videos
  ADD COLUMN IF NOT EXISTS enable_code_workspace boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.videos.enable_code_workspace IS
  'Whether the publisher enables the interactive HTML/CSS/JS editor, live preview and browser terminal for this lesson.';
