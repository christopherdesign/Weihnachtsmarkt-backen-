-- PROPOSAL ONLY: old receipt table has no rows and no matching endpoint
-- references in current repository release assets. Recheck before approval.
begin;
lock table public.receipts in access exclusive mode;
do $$ begin
 if exists(select 1 from public.receipts) then raise exception 'WM_LEGACY_RECEIPTS_NOT_EMPTY';end if;
end $$;
revoke all on public.receipts from public,anon,authenticated;
drop policy if exists "public read receipts" on public.receipts;
drop policy if exists "public insert receipts" on public.receipts;
drop policy if exists "public update receipts" on public.receipts;
drop policy if exists "public delete receipts" on public.receipts;
-- Defense in depth: no public grants on the RLS-protected old backup table.
revoke all on public.app_state_backups from public,anon,authenticated;
create index if not exists wm_members_user_lookup on public.wm_workspace_members(user_id);
create index if not exists wm_device_membership_lookup on public.wm_device_status(workspace_id,user_id);
commit;
