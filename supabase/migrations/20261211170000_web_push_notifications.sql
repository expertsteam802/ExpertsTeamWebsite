-- Persistent Web Push subscriptions and server-side delivery for messages/calls.
create table if not exists public.web_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  expiration_time timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists web_push_subscriptions_user_idx on public.web_push_subscriptions(user_id);
alter table public.web_push_subscriptions enable row level security;
revoke all on public.web_push_subscriptions from public, anon;
grant select, insert, update, delete on public.web_push_subscriptions to authenticated;
drop policy if exists "Users manage their own push subscriptions" on public.web_push_subscriptions;
create policy "Users manage their own push subscriptions"
  on public.web_push_subscriptions for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- VAPID private material and the database-to-function webhook key remain encrypted in Vault.
select vault.create_secret('FwM68q_faRm8_e-Q8woDEarA-dOLsFyHdMWZUEYw-Z0', 'web_push_vapid_private_key', 'VAPID private key for ExpertsTeam Web Push');
select vault.create_secret('gbfT-i_YSyJLPptTWPvEE6zBUmBtmRgOnnXGjyTF1vsMe7hi_3D-Msc-mm0dmQy3', 'web_push_webhook_secret', 'Internal database-to-Edge-Function Web Push authentication');
select vault.create_secret('https://btphazswhmkkuuyulqpt.supabase.co/functions/v1/web-push-delivery', 'web_push_function_url', 'Web Push delivery Edge Function URL');
select vault.create_secret('sb_publishable_jaZkKs0JWNgRMiDvZkVjMA_UkQ2C_JH', 'web_push_publishable_key', 'Publishable API key for Edge Function gateway requests');

create or replace function public.get_web_push_runtime_secrets()
returns table(vapid_private_key text, webhook_secret text)
language sql
security definer
set search_path = ''
as $$
  select
    (select decrypted_secret from vault.decrypted_secrets where name = 'web_push_vapid_private_key' limit 1),
    (select decrypted_secret from vault.decrypted_secrets where name = 'web_push_webhook_secret' limit 1);
$$;
revoke all on function public.get_web_push_runtime_secrets() from public, anon, authenticated;
grant execute on function public.get_web_push_runtime_secrets() to service_role;

create or replace function private.dispatch_web_push(target_user uuid, notification_title text, notification_body text, target_url text, notification_tag text, notification_kind text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  function_url text;
  publishable_key text;
  webhook_key text;
begin
  select decrypted_secret into function_url from vault.decrypted_secrets where name = 'web_push_function_url' limit 1;
  select decrypted_secret into publishable_key from vault.decrypted_secrets where name = 'web_push_publishable_key' limit 1;
  select decrypted_secret into webhook_key from vault.decrypted_secrets where name = 'web_push_webhook_secret' limit 1;
  if function_url is null or publishable_key is null or webhook_key is null then
    raise warning 'Web Push is not configured; skipping push delivery';
    return;
  end if;
  perform net.http_post(
    url := function_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', publishable_key,
      'x-webpush-hook-key', webhook_key
    ),
    body := jsonb_build_object(
      'user_id', target_user,
      'title', notification_title,
      'body', notification_body,
      'url', target_url,
      'tag', notification_tag,
      'kind', notification_kind
    ),
    timeout_milliseconds := 5000
  );
end;
$$;
revoke all on function private.dispatch_web_push(uuid,text,text,text,text,text) from public, anon, authenticated;

create or replace function private.notify_direct_message_push()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  sender_name text;
  preview text;
  recipient uuid;
begin
  select coalesce(nullif(p.display_name, ''), nullif(p.username, ''), 'New message')
    into sender_name from public.profiles p where p.id = new.sender_id;
  preview := case when length(btrim(coalesce(new.body, ''))) > 0
    then left(btrim(new.body), 120) else 'Sent an attachment' end;
  for recipient in
    select m.user_id from public.direct_conversation_members m
    where m.conversation_id = new.conversation_id and m.user_id <> new.sender_id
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
drop trigger if exists direct_message_web_push on public.direct_messages;
create trigger direct_message_web_push after insert on public.direct_messages
for each row execute function private.notify_direct_message_push();

create or replace function private.notify_direct_call_push()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_name text;
begin
  if new.signal_type <> 'offer' then return new; end if;
  select coalesce(nullif(p.display_name, ''), nullif(p.username, ''), 'Community member')
    into caller_name from public.profiles p where p.id = new.from_user_id;
  perform private.dispatch_web_push(
    new.to_user_id, 'Incoming ExpertsTeam call', caller_name || ' is calling you.',
    '/messages?conversation=' || new.conversation_id::text,
    'expertsteam-call-' || new.conversation_id::text,
    'call'
  );
  return new;
end;
$$;
revoke all on function private.notify_direct_call_push() from public, anon, authenticated;
drop trigger if exists direct_call_web_push on public.direct_call_signals;
create trigger direct_call_web_push after insert on public.direct_call_signals
for each row execute function private.notify_direct_call_push();

notify pgrst, 'reload schema';
