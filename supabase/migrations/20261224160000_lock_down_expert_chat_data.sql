-- Keep private chat workspace tables inaccessible to anonymous/public SQL roles.
revoke all on table
  public.ai_chat_folders,
  public.ai_chat_projects,
  public.ai_chat_preferences,
  public.ai_chat_message_feedback,
  public.ai_chat_shares
from anon, public;

grant select, insert, update, delete on table
  public.ai_chat_folders,
  public.ai_chat_projects,
  public.ai_chat_preferences,
  public.ai_chat_message_feedback,
  public.ai_chat_shares
to authenticated;

-- Feedback must point to an assistant message owned by the same signed-in user.
drop policy if exists "Users manage own chat feedback" on public.ai_chat_message_feedback;
create policy "Users manage own chat feedback"
  on public.ai_chat_message_feedback
  for all
  to authenticated
  using (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.ai_chats c
      where c.id = message_id
        and c.user_id = (select auth.uid())
        and c.role = 'ai'
    )
  )
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.ai_chats c
      where c.id = message_id
        and c.user_id = (select auth.uid())
        and c.role = 'ai'
    )
  );
