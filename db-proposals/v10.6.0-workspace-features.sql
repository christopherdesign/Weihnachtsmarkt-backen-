-- Additive, default closed. Only the server operator can enable capabilities.
begin;
create table public.wm_workspace_features(
 workspace_id uuid primary key,
 private_reservations boolean not null default false,
 delta_upload boolean not null default false
);
alter table public.wm_workspace_features enable row level security;
revoke all on public.wm_workspace_features from public,anon,authenticated;
grant select on public.wm_workspace_features to authenticated;
create policy wm_features_members on public.wm_workspace_features for select to authenticated using(
 exists(select 1 from public.wm_workspace_members m where m.workspace_id=wm_workspace_features.workspace_id and m.user_id=(select auth.uid()))
);
commit;
