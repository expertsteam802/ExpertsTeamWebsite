drop policy if exists "Owners view staging access" on public.agent_project_staging_access;

drop policy if exists "Admins manage topup rates" on public.credit_topup_rates;

create policy "Admins insert topup rates"
on public.credit_topup_rates
for insert
to authenticated
with check (public.has_role((select auth.uid()), 'admin'::public.app_role));

create policy "Admins update topup rates"
on public.credit_topup_rates
for update
to authenticated
using (public.has_role((select auth.uid()), 'admin'::public.app_role))
with check (public.has_role((select auth.uid()), 'admin'::public.app_role));

create policy "Admins delete topup rates"
on public.credit_topup_rates
for delete
to authenticated
using (public.has_role((select auth.uid()), 'admin'::public.app_role));
