-- Keep active chat views fresh so messages read in an open conversation do not
-- produce background push notifications. The client heartbeats last_read_at
-- every 20 seconds only while the chat tab is visible.
create or replace function private.notify_direct_message_push()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare sender_name text; preview text; recipient uuid;
begin
 select coalesce(nullif(btrim(p.display_name),''),nullif(btrim(p.username),''),'Community member')
 into sender_name from public.profiles p where p.id = new.sender_id;
 preview := case when length(btrim(coalesce(new.body,''))) > 0
   then left(btrim(new.body),120) else 'Sent an attachment' end;
 for recipient in
   select m.user_id
   from public.direct_conversation_members m
   where m.conversation_id = new.conversation_id
     and m.user_id <> new.sender_id
     and m.last_read_at < new.created_at
     and m.last_read_at < now() - interval '25 seconds'
     and not exists (
       select 1 from public.direct_conversation_hidden h
       where h.conversation_id = new.conversation_id
         and h.user_id = m.user_id
     )
 loop
   perform private.dispatch_web_push(
     recipient, sender_name, preview,
     '/messages?conversation=' || new.conversation_id::text,
     'expertsteam-message-' || new.conversation_id::text,
     'message'
   );
 end loop;
 return new;
end;
$$;
revoke all on function private.notify_direct_message_push() from public, anon, authenticated;
