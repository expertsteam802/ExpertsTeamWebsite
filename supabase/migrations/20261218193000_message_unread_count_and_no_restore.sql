-- Count unread conversations in PostgreSQL and return one integer instead of
-- downloading up to 1,000 message rows to the browser on each badge refresh.
CREATE INDEX IF NOT EXISTS direct_members_user_conversation_read_idx
  ON public.direct_conversation_members(user_id, conversation_id, last_read_at);
CREATE INDEX IF NOT EXISTS direct_hidden_user_conversation_idx
  ON public.direct_conversation_hidden(user_id, conversation_id);

CREATE OR REPLACE FUNCTION public.count_unread_conversations(p_active_conversation_id uuid DEFAULT NULL)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT count(*)::integer
  FROM (
    SELECT member.conversation_id
    FROM public.direct_conversation_members AS member
    WHERE member.user_id = auth.uid()
      AND (p_active_conversation_id IS NULL OR member.conversation_id <> p_active_conversation_id)
      AND NOT EXISTS (
        SELECT 1
        FROM public.direct_conversation_hidden AS hidden
        WHERE hidden.user_id = auth.uid()
          AND hidden.conversation_id = member.conversation_id
      )
      AND EXISTS (
        SELECT 1
        FROM public.direct_messages AS message
        WHERE message.conversation_id = member.conversation_id
          AND message.sender_id <> auth.uid()
          AND message.created_at > coalesce(member.last_read_at, '-infinity'::timestamptz)
      )
    GROUP BY member.conversation_id
  ) AS unread;
$$;
REVOKE ALL ON FUNCTION public.count_unread_conversations(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_unread_conversations(uuid) TO authenticated;

-- A removed conversation stays hidden for this member. Starting a new chat
-- creates a new conversation row; clients cannot restore the old one by DELETE.
DROP POLICY IF EXISTS "Users restore their own conversations" ON public.direct_conversation_hidden;
REVOKE DELETE ON TABLE public.direct_conversation_hidden FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
