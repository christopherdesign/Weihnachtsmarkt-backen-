-- Additive staged migration. Retain the old anon workspace route only during enrollment.
-- Never use the public workspace credential as a reservation-write authorization.
begin;
create policy wm_staged_member_only on public.app_state as restrictive for all to authenticated
 using (exists(select 1 from public.wm_workspace_members m where m.workspace_id=app_state.workspace_id and m.user_id=(select auth.uid())))
 with check (exists(select 1 from public.wm_workspace_members m where m.workspace_id=app_state.workspace_id and m.user_id=(select auth.uid())));
create or replace function wm_internal.guard_legacy_reservations()
returns trigger language plpgsql security invoker set search_path=pg_catalog as $$
declare previous jsonb:='[]'::jsonb;
begin
 if tg_op='UPDATE' then previous:=coalesce(old.data->'reservations','[]'::jsonb);end if;
 -- Customer names are part of app_state JSON; no reservation mutation by any
 -- API client until the legacy public read route is removed.
 if coalesce(new.data->'reservations','[]'::jsonb) is distinct from previous then
   raise exception using errcode='23514',message='WM_RESERVATIONS_LEGACY_LOCK';
 end if;
 -- An old client need not serialize an empty reservations array. Normalize it
 -- before the stock trigger, but never reconstruct or remove an actual reservation.
 if tg_op='UPDATE' and old.data ? 'reservations' and previous='[]'::jsonb and not (new.data ? 'reservations') then
   new.data:=jsonb_set(new.data,'{reservations}','[]'::jsonb,true);
 end if;
 return new;
end $$;
revoke all on function wm_internal.guard_legacy_reservations() from public,anon,authenticated;
create trigger wm_aaa_legacy_reservation_lock before insert or update of data on public.app_state
for each row when (new.workspace_id='__WM_WORKSPACE_UUID__'::uuid)
execute function wm_internal.guard_legacy_reservations();
commit;
