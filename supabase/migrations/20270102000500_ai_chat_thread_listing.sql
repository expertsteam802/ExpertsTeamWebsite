-- One row per conversation, so the chat list no longer downloads 500 full
-- messages and older conversations stop disappearing from it.
create or replace function public.list_ai_chat_threads()
returns table (thread_id uuid, first_message text, updated_at timestamptz, message_count bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select c.thread_id,
    (array_agg(left(c.content, 400) order by c.created_at) filter (where c.role = 'user'))[1],
    max(c.created_at),
    count(*)
  from public.ai_chats c
  where c.user_id = (select auth.uid())
  group by c.thread_id
  order by max(c.created_at) desc
  limit 1000
$$;

-- Search inside the signed-in person's own conversations; newest match per conversation.
create or replace function public.search_ai_chats(p_query text)
returns table (thread_id uuid, snippet text)
language sql
stable
security invoker
set search_path = ''
as $$
  select distinct on (c.thread_id) c.thread_id,
    substr(c.content, greatest(1, strpos(lower(c.content), lower(btrim(p_query))) - 40), 140)
  from public.ai_chats c
  where c.user_id = (select auth.uid())
    and length(btrim(p_query)) between 2 and 200
    and strpos(lower(c.content), lower(btrim(p_query))) > 0
  order by c.thread_id, c.created_at desc
  limit 200
$$;

revoke all on function public.list_ai_chat_threads() from public, anon;
revoke all on function public.search_ai_chats(text) from public, anon;
grant execute on function public.list_ai_chat_threads() to authenticated;
grant execute on function public.search_ai_chats(text) to authenticated;
