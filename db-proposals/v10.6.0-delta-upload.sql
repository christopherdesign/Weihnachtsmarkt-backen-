-- PROPOSAL ONLY: authenticated delta upload; underlying RLS and stock
-- triggers remain authoritative. No change to legacy clients or workspace data.
begin;
create or replace function public.wm_apply_year_delta_v1(p_workspace uuid,p_year integer,p_base timestamptz,p_delta jsonb)
returns table(updated_at timestamptz)
language plpgsql security invoker set search_path=pg_catalog
as $$
declare
 doc jsonb; rev timestamptz; c jsonb; arr jsonb; item jsonb; key text; ident text; op text; pos int; hits int;
 collections constant text[]:=array['purchaseEntries','productionEntries','saleEntries','energyLogs','shopping','reservations'];
begin
 if auth.uid() is null or not exists(select 1 from public.wm_workspace_members m where m.workspace_id=p_workspace and m.user_id=auth.uid()) then
   raise exception using errcode='42501',message='WM_DELTA_MEMBER_REQUIRED';
 end if;
 if not exists(select 1 from public.wm_workspace_features f where f.workspace_id=p_workspace and f.delta_upload) then
   raise exception using errcode='42501',message='WM_DELTA_DISABLED';
 end if;
 if p_year not between 2020 and 2100 or p_base is null or jsonb_typeof(p_delta) is distinct from 'object'
    or p_delta->>'schema' is distinct from '1' or p_delta->>'year' is distinct from p_year::text
    or (p_delta->>'baseRevision')::timestamptz is distinct from p_base
    or octet_length(p_delta::text)>5000000
    or jsonb_typeof(p_delta->'changes') is distinct from 'array'
    or jsonb_typeof(p_delta->'presence') is distinct from 'object'
    or jsonb_typeof(p_delta->'extra'->'set') is distinct from 'object'
    or jsonb_typeof(p_delta->'extra'->'remove') is distinct from 'array' then
   raise exception using errcode='22023',message='WM_DELTA_INVALID';
 end if;
 if jsonb_array_length(p_delta->'changes')>2000 then raise exception using errcode='22023',message='WM_DELTA_TOO_MANY';end if;
 select a.data,a.updated_at into doc,rev from public.app_state a where a.workspace_id=p_workspace and a.year=p_year for update;
 if not found or rev is distinct from p_base then return;end if;
 if doc->>'year' is distinct from p_year::text then raise exception using errcode='22023',message='WM_DELTA_YEAR';end if;
 for key,item in select * from jsonb_each(p_delta->'presence') loop
   if not(key=any(collections)) or jsonb_typeof(item)<>'boolean' then raise exception using errcode='22023',message='WM_DELTA_PRESENCE';end if;
   if item='true'::jsonb and not(doc?key) then doc:=jsonb_set(doc,array[key],'[]'::jsonb,true);end if;
 end loop;
 for c in select value from jsonb_array_elements(p_delta->'changes') loop
   key:=c->>'kind';op:=c->>'op';ident:=c->>'id';
   if key is null or not(key=any(collections)) or jsonb_typeof(doc->key) is distinct from 'array' then raise exception using errcode='22023',message='WM_DELTA_COLLECTION';end if;
   arr:=doc->key;
   if exists(select 1 from jsonb_array_elements(arr) e where jsonb_typeof(e->'id') is distinct from 'string' or e->>'id'='') or
      exists(select 1 from jsonb_array_elements(arr) e group by e->>'id' having count(*)>1) then raise exception using errcode='22023',message='WM_DELTA_ENTITY_ID';end if;
   if op='order' then
     if jsonb_typeof(c->'ids') is distinct from 'array' or jsonb_array_length(c->'ids')<>jsonb_array_length(arr)
        or exists(select 1 from jsonb_array_elements(c->'ids') i where jsonb_typeof(i)<>'string')
        or exists(select 1 from jsonb_array_elements_text(c->'ids') i group by i having count(*)>1)
        or exists(select 1 from jsonb_array_elements_text(c->'ids') i where not exists(select 1 from jsonb_array_elements(arr) e where e->>'id'=i))
        then raise exception using errcode='22023',message='WM_DELTA_ORDER';end if;
     select coalesce(jsonb_agg(e.value order by i.ord),'[]'::jsonb) into arr from jsonb_array_elements_text(c->'ids') with ordinality i(id,ord) join jsonb_array_elements(arr) e(value) on e.value->>'id'=i.id;
   else
     if ident is null or ident='' then raise exception using errcode='22023',message='WM_DELTA_ENTITY_ID';end if;
     select count(*),min((x.ord-1)::int) into hits,pos from jsonb_array_elements(arr) with ordinality x(value,ord) where x.value->>'id'=ident;
     if op='insert' then
       if hits<>0 or jsonb_typeof(c->'value') is distinct from 'object' or c->'value'->>'id' is distinct from ident then raise exception using errcode='22023',message='WM_DELTA_INSERT';end if;
       arr:=arr||jsonb_build_array(c->'value');
     elsif op='delete' and hits=1 then arr:=arr-pos;
     elsif op='patch' and hits=1 then
       if jsonb_typeof(c->'set') is distinct from 'object' or jsonb_typeof(c->'remove') is distinct from 'array' or (c->'set')?'id'
          or exists(select 1 from jsonb_array_elements(c->'remove') k where jsonb_typeof(k)<>'string' or k='"id"'::jsonb) then raise exception using errcode='22023',message='WM_DELTA_PATCH';end if;
       item:=arr->pos||(c->'set');
       item:=item-array(select jsonb_array_elements_text(c->'remove'));
       arr:=jsonb_set(arr,array[pos::text],item,false);
     else raise exception using errcode='22023',message='WM_DELTA_OPERATION';end if;
   end if;
   doc:=jsonb_set(doc,array[key],arr,true);
 end loop;
 for key,item in select * from jsonb_each(p_delta->'presence') loop
   if item='false'::jsonb then
     if coalesce(doc->key,'[]'::jsonb)<>'[]'::jsonb then raise exception using errcode='22023',message='WM_DELTA_NONEMPTY_REMOVE';end if;
     doc:=doc-key;
   end if;
 end loop;
 if exists(select 1 from jsonb_object_keys(p_delta->'extra'->'set') k where k='year' or k=any(collections))
   or exists(select 1 from jsonb_array_elements(p_delta->'extra'->'remove') k where jsonb_typeof(k)<>'string' or k#>>'{}'='year' or (k#>>'{}')=any(collections)) then
   raise exception using errcode='22023',message='WM_DELTA_RESERVED_KEY';
 end if;
 doc:=(doc||(p_delta->'extra'->'set'))-array(select jsonb_array_elements_text(p_delta->'extra'->'remove'));
 return query update public.app_state a set data=doc,updated_at=greatest(clock_timestamp(),rev+interval '1 microsecond')
 where a.workspace_id=p_workspace and a.year=p_year and a.updated_at=p_base returning a.updated_at;
end $$;
revoke all on function public.wm_apply_year_delta_v1(uuid,integer,timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.wm_apply_year_delta_v1(uuid,integer,timestamptz,jsonb) to authenticated;
commit;
