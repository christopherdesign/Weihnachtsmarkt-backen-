-- OPTIONAL private reservations cutover, NOT a release prerequisite.
-- Explicit operator-approved list of users who will retain access, with backups
-- and device acceptance. Unlisted legacy devices lose access: never apply silently.
-- Limits cutover to one existing workspace; other workspaces keep legacy access.
begin;
lock table public.app_state in access exclusive mode;
lock table public.wm_workspace_members in share mode;
lock table public.wm_device_status in share mode;
do $$
declare target uuid:='__WM_WORKSPACE_UUID__'; expected uuid[]:=array[__EXPECTED_USERS__]::uuid[]; expected_count int:=cardinality(expected);
begin
 if expected_count<1 or (select count(distinct u) from unnest(expected) u)<>expected_count then raise exception 'WM_EXPECTED_USERS_REQUIRED';end if;
 if not exists(select 1 from public.app_state where workspace_id=target) then raise exception 'WM_WORKSPACE_NOT_FOUND';end if;
 if (select count(*) from public.wm_workspace_members where workspace_id=target and user_id=any(expected))<>expected_count then raise exception 'WM_EXPECTED_MEMBERS_REQUIRED';end if;
 if (select count(*) from public.wm_workspace_members where workspace_id=target)<>expected_count then raise exception 'WM_UNEXPECTED_MEMBER';end if;
 -- A clean report must be unique for each expected account.
 -- Multiple device IDs on one account require operator reconciliation.
 if (select count(*) from public.wm_device_status where workspace_id=target)<>expected_count then raise exception 'WM_EXPECTED_REPORTS_REQUIRED';end if;
 if (select count(distinct user_id) from public.wm_device_status where workspace_id=target and user_id=any(expected)
   and app_version='10.6.0' and confirmed_sync_at is not null and pending_count=0 and conflict_count=0
   and last_seen_at>=now()-interval '24 hours')<>expected_count then raise exception 'WM_EXPECTED_REPORTS_REQUIRED';end if;
 if not exists(select 1 from pg_policies where schemaname='public' and tablename='app_state' and policyname='wm_staged_member_only' and permissive='RESTRICTIVE') then raise exception 'WM_AUTH_POLICY_REQUIRED';end if;
 if not exists(select 1 from pg_trigger where tgrelid='public.app_state'::regclass and tgname='wm_guard_app_stock' and tgenabled='O'
   and pg_get_triggerdef(oid) like '%'||target::text||'%') then raise exception 'WM_STOCK_GUARD_REQUIRED';end if;
 if not exists(select 1 from pg_trigger where tgrelid='public.app_state'::regclass and tgname='wm_aaa_legacy_reservation_lock' and tgenabled='O'
   and pg_get_triggerdef(oid) like '%'||target::text||'%') then raise exception 'WM_RESERVATION_LOCK_REQUIRED';end if;
 if to_regprocedure('public.wm_apply_year_delta_v1(uuid,integer,timestamptz,jsonb)') is null then raise exception 'WM_DELTA_API_REQUIRED';end if;
 if to_regprocedure('public.wm_get_year_delta_v1(uuid,integer,timestamptz)') is null
    or not exists(select 1 from pg_trigger where tgrelid='public.app_state'::regclass and tgname='wm_capture_delta_history' and tgenabled='O')
    then raise exception 'WM_DELTA_DOWNLOAD_REQUIRED';end if;
 if exists(select 1 from public.wm_workspace_features where workspace_id=target and private_reservations) then raise exception 'WM_FEATURE_ALREADY_ACTIVE';end if;
end $$;
-- Restrictive policies are ANDed with every existing permissive policy.
create policy wm_target_private_anon_block on public.app_state as restrictive for all to anon
 using(workspace_id<>'__WM_WORKSPACE_UUID__'::uuid) with check(workspace_id<>'__WM_WORKSPACE_UUID__'::uuid);
-- Authenticate each row even if there is another unexpected permissive policy.
-- Existing wm_staged_member_only covers authenticated access.
drop trigger wm_aaa_legacy_reservation_lock on public.app_state;
insert into public.wm_workspace_features(workspace_id,private_reservations,delta_upload)
 values('__WM_WORKSPACE_UUID__'::uuid,true,true)
 on conflict(workspace_id) do update set private_reservations=true,delta_upload=true;
commit;
