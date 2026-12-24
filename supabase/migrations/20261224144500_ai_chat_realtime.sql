DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'ai_chats'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.ai_chats;
  END IF;
END
$$;
