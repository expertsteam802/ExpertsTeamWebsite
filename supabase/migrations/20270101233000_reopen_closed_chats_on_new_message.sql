-- A closed chat comes back when a newer message arrives. Before this, messages
-- sent to someone who had closed the chat were never shown to them.
CREATE OR REPLACE FUNCTION public.count_unread_conversations(p_active_conversation_id uuid DEFAULT NULL)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT count(*)::integer
  FROM public.direct_conversation_members AS member
  LEFT JOIN public.direct_conversation_hidden AS hidden
    ON hidden.user_id = member.user_id AND hidden.conversation_id = member.conversation_id
  WHERE member.user_id = auth.uid()
    AND (p_active_conversation_id IS NULL OR member.conversation_id <> p_active_conversation_id)
    AND EXISTS (
      SELECT 1
      FROM public.direct_messages AS message
      WHERE message.conversation_id = member.conversation_id
        AND message.sender_id <> auth.uid()
        AND message.created_at > greatest(
          coalesce(member.last_read_at, '-infinity'::timestamptz),
          coalesce(hidden.hidden_at, '-infinity'::timestamptz))
    );
$$;

DROP POLICY IF EXISTS "Users close their own conversations again" ON public.direct_conversation_hidden;
CREATE POLICY "Users close their own conversations again" ON public.direct_conversation_hidden
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()) AND private.is_direct_conversation_member(conversation_id));
