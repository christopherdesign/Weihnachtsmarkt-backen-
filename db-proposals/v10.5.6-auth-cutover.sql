-- V10.5.6 proposal, stage 2. NOT APPLIED. Never deploy before signed-in client,
-- verified backup/restore, authorized members for every retained workspace,
-- hardware acceptance and explicit release approval.
begin;
-- Prevent concurrent writes while checking membership coverage.
lock table public.app_state in access exclusive mode;
lock table public.wm_workspace_members in share mode;
do $$
begin
 if exists(select 1 from public.app_state a where not exists(
   select 1 from public.wm_workspace_members m where m.workspace_id=a.workspace_id
 )) then raise exception 'WM_WORKSPACE_MEMBERSHIP_INCOMPLETE';end if;
 -- Fail closed instead of leaving an unexpected permissive policy in place.
 if exists(select 1 from pg_policies where schemaname='public' and tablename='app_state'
   and policyname not in ('workspace read app_state','workspace insert app_state','workspace update app_state'))
 then raise exception 'WM_REVIEW_EXISTING_POLICIES';end if;
end $$;
alter table public.app_state enable row level security;
drop policy if exists "workspace read app_state" on public.app_state;
drop policy if exists "workspace insert app_state" on public.app_state;
drop policy if exists "workspace update app_state" on public.app_state;
revoke all on public.app_state from public,anon,authenticated;
grant select,insert,update on public.app_state to authenticated;
create policy wm_app_read on public.app_state for select to authenticated using (
 exists(select 1 from public.wm_workspace_members m where m.workspace_id=app_state.workspace_id and m.user_id=(select auth.uid()))
);
create policy wm_app_insert on public.app_state for insert to authenticated with check (
 exists(select 1 from public.wm_workspace_members m where m.workspace_id=app_state.workspace_id and m.user_id=(select auth.uid()))
);
create policy wm_app_update on public.app_state for update to authenticated using (
 exists(select 1 from public.wm_workspace_members m where m.workspace_id=app_state.workspace_id and m.user_id=(select auth.uid()))
) with check (
 exists(select 1 from public.wm_workspace_members m where m.workspace_id=app_state.workspace_id and m.user_id=(select auth.uid()))
);
commit;
