-- V10.5.6 proposal. Isolated test only; do not run on the production database.
-- Stage 1: membership and lightweight per-device diagnostics. No changes to app_state.
begin;
create table public.wm_workspace_members (
 workspace_id uuid not null,
 user_id uuid not null references auth.users(id) on delete restrict,
 primary key(workspace_id,user_id)
);
alter table public.wm_workspace_members enable row level security;
revoke all on public.wm_workspace_members from public, anon, authenticated;
grant select on public.wm_workspace_members to authenticated;
create policy wm_members_read_own on public.wm_workspace_members for select to authenticated
 using (user_id=(select auth.uid()));
-- Memberships are provisioned by a trusted administrator; no client inserts or updates.
create table public.wm_device_status (
 workspace_id uuid not null,
 device_id text not null check(length(device_id) between 1 and 80),
 user_id uuid not null,
 display_name text not null default '' check(length(display_name)<=80),
 family_key text not null default '' check(family_key in ('','family1','family2')),
 app_version text not null check(length(app_version) between 1 and 32),
 confirmed_sync_at timestamptz,
 pending_count integer not null check(pending_count>=0),
 conflict_count integer not null check(conflict_count>=0),
 last_seen_at timestamptz not null default now(),
 primary key(workspace_id,device_id),
 foreign key(workspace_id,user_id) references public.wm_workspace_members(workspace_id,user_id) on delete cascade
);
alter table public.wm_device_status enable row level security;
revoke all on public.wm_device_status from public, anon, authenticated;
grant select on public.wm_device_status to authenticated;
grant insert (workspace_id,device_id,user_id,display_name,family_key,app_version,confirmed_sync_at,pending_count,conflict_count)
 on public.wm_device_status to authenticated;
grant update (display_name,family_key,app_version,confirmed_sync_at,pending_count,conflict_count)
 on public.wm_device_status to authenticated;
create policy wm_devices_read on public.wm_device_status for select to authenticated using (
 exists(select 1 from public.wm_workspace_members m where m.workspace_id=wm_device_status.workspace_id and m.user_id=(select auth.uid()))
);
create policy wm_devices_insert on public.wm_device_status for insert to authenticated with check (
 user_id=(select auth.uid()) and exists(select 1 from public.wm_workspace_members m where m.workspace_id=wm_device_status.workspace_id and m.user_id=(select auth.uid()))
);
create policy wm_devices_update on public.wm_device_status for update to authenticated using (
 user_id=(select auth.uid()) and exists(select 1 from public.wm_workspace_members m where m.workspace_id=wm_device_status.workspace_id and m.user_id=(select auth.uid()))
) with check (
 user_id=(select auth.uid()) and exists(select 1 from public.wm_workspace_members m where m.workspace_id=wm_device_status.workspace_id and m.user_id=(select auth.uid()))
);
create schema if not exists wm_internal;
create function wm_internal.touch_device_status() returns trigger language plpgsql
 security invoker set search_path=pg_catalog as $$
begin new.last_seen_at=now();return new;end;
$$;
revoke all on function wm_internal.touch_device_status() from public,anon,authenticated;
create trigger wm_device_touch before update on public.wm_device_status
 for each row execute function wm_internal.touch_device_status();
commit;
