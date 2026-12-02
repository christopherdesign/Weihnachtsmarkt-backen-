-- PROPOSAL: bounded, private server-generated delta history. Inactive until
-- workspace flags are enabled. No backfill, no public API table.
begin;
create schema wm_delta_private;
revoke all on schema wm_delta_private from public,anon,authenticated;
grant usage on schema wm_delta_private to authenticated;
create table wm_delta_private.year_changes(
 workspace_id uuid not null,year int not null,from_revision timestamptz not null,to_revision timestamptz not null,
 patch jsonb not null,recorded_at timestamptz not null default clock_timestamp(),
 primary key(workspace_id,year,from_revision),
 check(to_revision>from_revision),check(octet_length(patch::text)<=524288)
);
alter table wm_delta_private.year_changes enable row level security;
revoke all on wm_delta_private.year_changes from public,anon,authenticated;
grant select on wm_delta_private.year_changes to authenticated;
create policy wm_delta_read_members on wm_delta_private.year_changes for select to authenticated using(
 recorded_at>=now()-interval '7 days'
 and exists(select 1 from public.wm_workspace_features f where f.workspace_id=year_changes.workspace_id and f.delta_upload)
 and exists(select 1 from public.wm_workspace_members m where m.workspace_id=year_changes.workspace_id and m.user_id=(select auth.uid()))
);
-- Calculate a patch from actual committed row contents, not from untrusted
-- client-supplied operations. Unsupported shapes return NULL (full read).
create function wm_delta_private.make_patch(before_doc jsonb,after_doc jsonb,base timestamptz)
returns jsonb language plpgsql immutable security invoker set search_path=pg_catalog as $$
declare
 kinds constant text[]:=array['purchaseEntries','productionEntries','saleEntries','energyLogs','shopping','reservations'];
 k text; a jsonb; b jsonb; old_item jsonb; new_item jsonb; ident text; changes jsonb:='[]'; presence jsonb:='{}'; fields jsonb; removed jsonb; extra_set jsonb; extra_remove jsonb;
begin
 if jsonb_typeof(before_doc) is distinct from 'object' or jsonb_typeof(after_doc) is distinct from 'object'
    or before_doc->'year' is distinct from after_doc->'year' or jsonb_typeof(after_doc->'year') is distinct from 'number' then return null;end if;
 foreach k in array kinds loop
   if (before_doc?k) and jsonb_typeof(before_doc->k) is distinct from 'array' or (after_doc?k) and jsonb_typeof(after_doc->k) is distinct from 'array' then return null;end if;
   if (before_doc?k)<>(after_doc?k) then presence:=presence||jsonb_build_object(k,after_doc?k);end if;
   a:=coalesce(before_doc->k,'[]'::jsonb);b:=coalesce(after_doc->k,'[]'::jsonb);
   if a=b then continue;end if;
   if exists(select 1 from jsonb_array_elements(a||b) x where jsonb_typeof(x->'id') is distinct from 'string' or x->>'id'='')
     or exists(select 1 from jsonb_array_elements(a) x group by x->>'id' having count(*)>1)
     or exists(select 1 from jsonb_array_elements(b) x group by x->>'id' having count(*)>1) then return null;end if;
   -- Pair by id using a join; avoid re-serializing unchanged receipt photos.
   for old_item,new_item in
     select l.v,r.v from jsonb_array_elements(a) l(v) full join jsonb_array_elements(b) r(v) on l.v->>'id'=r.v->>'id'
   loop
     ident:=coalesce(new_item->>'id',old_item->>'id');
     if old_item is null then changes:=changes||jsonb_build_array(jsonb_build_object('kind',k,'id',ident,'op','insert','value',new_item));
     elsif new_item is null then changes:=changes||jsonb_build_array(jsonb_build_object('kind',k,'id',ident,'op','delete'));
     elsif old_item is distinct from new_item then
       select coalesce(jsonb_object_agg(f.key,f.value),'{}') into fields from jsonb_each(new_item) f where f.key<>'id' and f.value is distinct from old_item->f.key;
       select coalesce(jsonb_agg(f.key order by f.key),'[]') into removed from jsonb_object_keys(old_item) f(key) where f.key<>'id' and not(new_item?f.key);
       changes:=changes||jsonb_build_array(jsonb_build_object('kind',k,'id',ident,'op','patch','set',fields,'remove',removed));
     end if;
     if jsonb_array_length(changes)>2000 or octet_length(changes::text)>524288 then return null;end if;
   end loop;
   -- Always specify the final order for a changed list.
   changes:=changes||jsonb_build_array(jsonb_build_object('kind',k,'op','order','ids',
     (select coalesce(jsonb_agg(x.v->>'id' order by x.ord),'[]') from jsonb_array_elements(b) with ordinality x(v,ord))));
 end loop;
 select coalesce(jsonb_object_agg(f.key,f.value),'{}') into extra_set from jsonb_each(after_doc) f where f.key<>'year' and not(f.key=any(kinds)) and f.value is distinct from before_doc->f.key;
 select coalesce(jsonb_agg(f.key order by f.key),'[]') into extra_remove from jsonb_object_keys(before_doc) f(key) where f.key<>'year' and not(f.key=any(kinds)) and not(after_doc?f.key);
 return jsonb_build_object('schema',1,'year',after_doc->'year','baseRevision',base,'changes',changes,'presence',presence,'extra',jsonb_build_object('set',extra_set,'remove',extra_remove));
end $$;
revoke all on function wm_delta_private.make_patch(jsonb,jsonb,timestamptz) from public,anon,authenticated;
-- Trigger runs with owner privileges solely to maintain the non-API table.
-- Explicit member and workspace-feature checks; no caller-controlled SQL.
-- Failures roll back the booking instead of publishing inconsistent history.
create function wm_delta_private.capture_change() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare delta jsonb;
begin

 if new.workspace_id is distinct from old.workspace_id or new.year is distinct from old.year then
   delete from wm_delta_private.year_changes where (workspace_id=old.workspace_id and year=old.year) or (workspace_id=new.workspace_id and year=new.year);
   return new;
 end if;
 -- Legacy or administrative writes remain compatible. Invalidate the history
 -- rather than expose it or infer a patch from an unauthenticated writer.
 if not exists(select 1 from public.wm_workspace_features f where f.workspace_id=new.workspace_id and f.delta_upload)
    or auth.uid() is null or not exists(select 1 from public.wm_workspace_members m where m.workspace_id=new.workspace_id and m.user_id=auth.uid()) then
   delete from wm_delta_private.year_changes where workspace_id=new.workspace_id and year=new.year;
   return new;
 end if;
 -- Bounded retention; expired rows are never readable, and are deleted on
 -- the next write to the same year. No periodic polling or separate cron.
 delete from wm_delta_private.year_changes where workspace_id=new.workspace_id and year=new.year and recorded_at<clock_timestamp()-interval '7 days';
 if new.updated_at<=old.updated_at then
   delete from wm_delta_private.year_changes where workspace_id=new.workspace_id and year=new.year;
   return new;
 end if;
 delta:=wm_delta_private.make_patch(old.data,new.data,old.updated_at);
 if delta is not null and jsonb_array_length(delta->'changes')<=2000 and octet_length(delta::text)<=524288 then
   insert into wm_delta_private.year_changes(workspace_id,year,from_revision,to_revision,patch)
   values(new.workspace_id,new.year,old.updated_at,new.updated_at,delta);
 end if;
 delete from wm_delta_private.year_changes h where h.workspace_id=new.workspace_id and h.year=new.year
   and h.from_revision in (select x.from_revision from wm_delta_private.year_changes x where x.workspace_id=new.workspace_id and x.year=new.year order by x.to_revision desc offset 32);
 return new;
end $$;
revoke all on function wm_delta_private.capture_change() from public,anon,authenticated;

create trigger wm_capture_delta_history after update on public.app_state for each row execute function wm_delta_private.capture_change();
-- Mixed old/new clients can send their own updated_at. For enabled workspaces
-- use a strictly increasing revision even for legacy or equal-clock writes.
-- The old client still receives the committed server revision.
create function wm_delta_private.advance_revision() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if exists(select 1 from public.wm_workspace_features f where f.workspace_id=new.workspace_id and f.delta_upload) then
   new.updated_at:=greatest(clock_timestamp(),old.updated_at+interval '1 microsecond');
 end if;
 return new;
end $$;
revoke all on function wm_delta_private.advance_revision() from public,anon,authenticated;
create trigger wm_delta_monotonic_revision before update on public.app_state for each row execute function wm_delta_private.advance_revision();
-- A deleted/re-created year must never inherit an earlier delta chain.
create function wm_delta_private.clear_deleted_history() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
 delete from wm_delta_private.year_changes where workspace_id=old.workspace_id and year=old.year;
 return old;
end $$;
revoke all on function wm_delta_private.clear_deleted_history() from public,anon,authenticated;
create trigger wm_delta_clear_deleted_history after delete on public.app_state for each row execute function wm_delta_private.clear_deleted_history();
-- STABLE gives one consistent database snapshot for current revision and history.
create function public.wm_get_year_delta_v1(p_workspace uuid,p_year integer,p_base timestamptz)
returns jsonb language plpgsql stable security invoker set search_path=pg_catalog as $$
declare target timestamptz; cursor_stamp timestamptz:=p_base; step_row record; steps jsonb:='[]'; step_count integer:=0;
begin
 if auth.uid() is null or not exists(select 1 from public.wm_workspace_members m where m.workspace_id=p_workspace and m.user_id=auth.uid())
   then raise exception using errcode='42501',message='WM_DELTA_MEMBER_REQUIRED';end if;
 if not exists(select 1 from public.wm_workspace_features f where f.workspace_id=p_workspace and f.delta_upload)
   then return jsonb_build_object('mode','full_required');end if;
 if p_year not between 2020 and 2100 or p_base is null then raise exception using errcode='22023',message='WM_DELTA_INVALID';end if;
 select a.updated_at into target from public.app_state a where a.workspace_id=p_workspace and a.year=p_year;
 if target is null or p_base>target then return jsonb_build_object('mode','full_required');end if;
 while cursor_stamp<target loop
   select h.to_revision,h.patch into step_row from wm_delta_private.year_changes h where h.workspace_id=p_workspace and h.year=p_year and h.from_revision=cursor_stamp;
   if not found or step_row.to_revision<=cursor_stamp or step_row.to_revision>target then return jsonb_build_object('mode','full_required');end if;
   steps:=steps||jsonb_build_array(jsonb_build_object('from',cursor_stamp,'to',step_row.to_revision,'patch',step_row.patch));
   cursor_stamp:=step_row.to_revision;step_count:=step_count+1;
   if step_count>32 or octet_length(steps::text)>800000 then return jsonb_build_object('mode','full_required');end if;
 end loop;
 return jsonb_build_object('mode','delta','updated_at',target,'steps',steps);
end $$;
revoke all on function public.wm_get_year_delta_v1(uuid,integer,timestamptz) from public,anon,authenticated;
grant execute on function public.wm_get_year_delta_v1(uuid,integer,timestamptz) to authenticated;
commit;
