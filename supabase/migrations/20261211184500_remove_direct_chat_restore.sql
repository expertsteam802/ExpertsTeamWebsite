-- Chat deletion is an inbox hide for the current participant. It is not reversible.
-- Starting a new chat creates a new conversation; clients must not unhide old rows.
drop policy if exists "Users restore their own conversations" on public.direct_conversation_hidden;
revoke delete on table public.direct_conversation_hidden from authenticated;
