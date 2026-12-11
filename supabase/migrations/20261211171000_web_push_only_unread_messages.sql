-- Only send message push notifications when the recipient has not read the conversation yet.
create or replace function private.notify_direct_message_push()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare sender_name text; preview text; recipient uuid;
begin
 select coalesce(nullif(p.display_name,''),nullif(p.username,''),'New message')
 into sender_name from public.profiles p where p.id = new.sender_id;
 preview := case when length(btrim(coalesce(new.body,''))) > 0
   then left(btrim(new.body),120) else 'Sent an attachment' end;
 for recipient in
   select m.user_id from public.direct_conversation_members m
   where m.conversation_id = new.conversation_id
     and m.user_id <> new.sender_id
     and m.last_read_at < new.created_at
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