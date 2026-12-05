create or replace function public.save_user_ai_provider_credential(p_provider text,p_model text,p_base_url text,p_api_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_user_id uuid := auth.uid(); v_secret_id uuid;
begin
 if v_user_id is null then raise exception 'Authentication required'; end if;
 if p_provider not in ('openai','anthropic','gemini','openrouter','groq','together','deepseek','mistral','xai','custom') then raise exception 'Unsupported AI provider'; end if;
 if p_model is null or length(trim(p_model)) not between 1 and 160 then raise exception 'Invalid model'; end if;
 if p_api_key is null or length(trim(p_api_key)) not between 8 and 4096 then raise exception 'Invalid API key'; end if;
 if p_provider='custom' and (p_base_url is null or p_base_url !~ '^https://') then raise exception 'Custom provider URL must use HTTPS'; end if;
 select secret_id into v_secret_id from public.user_ai_provider_credentials where user_id=v_user_id for update;
 if v_secret_id is null then
  v_secret_id:=vault.create_secret(trim(p_api_key),'user-ai-'||v_user_id::text,'Encrypted user-owned AI provider API key');
 else
  perform vault.update_secret(v_secret_id,trim(p_api_key),'user-ai-'||v_user_id::text,'Encrypted user-owned AI provider API key');
 end if;
 insert into public.user_ai_provider_credentials(user_id,provider,model,base_url,secret_id,updated_at)
 values(v_user_id,p_provider,trim(p_model),nullif(trim(p_base_url),''),v_secret_id,now())
 on conflict(user_id) do update set provider=excluded.provider,model=excluded.model,base_url=excluded.base_url,secret_id=excluded.secret_id,updated_at=now();
 return jsonb_build_object('provider',p_provider,'model',trim(p_model),'base_url',nullif(trim(p_base_url),''),'updated_at',now());
end; $$;
revoke all on function public.save_user_ai_provider_credential(text,text,text,text) from public,anon;
grant execute on function public.save_user_ai_provider_credential(text,text,text,text) to authenticated;

create or replace function public.get_user_ai_provider_credential(p_user_id uuid)
returns table(provider text,model text,base_url text,api_key text)
language sql security definer set search_path = '' as $$
 select c.provider,c.model,c.base_url,s.decrypted_secret
 from public.user_ai_provider_credentials c join vault.decrypted_secrets s on s.id=c.secret_id
 where c.user_id=p_user_id
$$;
revoke all on function public.get_user_ai_provider_credential(uuid) from public,anon,authenticated;
grant execute on function public.get_user_ai_provider_credential(uuid) to service_role;

create or replace function public.delete_user_ai_provider_credential()
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_user_id uuid:=auth.uid(); v_secret_id uuid;
begin
 if v_user_id is null then raise exception 'Authentication required'; end if;
 delete from public.user_ai_provider_credentials where user_id=v_user_id returning secret_id into v_secret_id;
 if v_secret_id is not null then delete from vault.secrets where id=v_secret_id; end if;
 return v_secret_id is not null;
end; $$;
revoke all on function public.delete_user_ai_provider_credential() from public,anon;
grant execute on function public.delete_user_ai_provider_credential() to authenticated;
