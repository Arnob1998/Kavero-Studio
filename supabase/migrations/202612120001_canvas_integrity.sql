-- PD-1. Apply to existing installations before running the new page routes.
begin;

create or replace function public.canvas_revision_stamp()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  new.updated_at := greatest(clock_timestamp(), old.updated_at + interval '1 microsecond');
  return new;
end;
$$;
drop trigger if exists zz_canvas_revision_stamp on public.canvas_pages;
create trigger zz_canvas_revision_stamp before update on public.canvas_pages
for each row execute function public.canvas_revision_stamp();
drop trigger if exists zz_canvas_revision_stamp on public.canvas_designs;
create trigger zz_canvas_revision_stamp before update on public.canvas_designs
for each row execute function public.canvas_revision_stamp();

-- The parent lock serializes membership changes for a design. Each operation
-- includes its shift, insert or delete in the same transaction.
create or replace function public.mutate_canvas_pages(
  p_user_id uuid, p_design_id uuid, p_action text,
  p_page_id uuid default null, p_payload jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  original public.canvas_pages;
  result public.canvas_pages;
  insert_order integer;
  page_count integer;
begin
  perform 1 from public.canvas_designs
    where id = p_design_id and user_id = p_user_id for update;
  if not found then return jsonb_build_object('error', 'not-found'); end if;
  if p_action in ('duplicate', 'delete') then
    select * into original from public.canvas_pages
      where id = p_page_id and design_id = p_design_id and user_id = p_user_id;
    if not found then
      if p_action = 'delete' then return jsonb_build_object('ok', true); end if;
      return jsonb_build_object('error', 'not-found');
    end if;
  end if;
  select count(*) into page_count from public.canvas_pages
    where design_id = p_design_id;
  if p_action = 'delete' then
    if page_count <= 1 then return jsonb_build_object('error', 'last-page'); end if;
    delete from public.canvas_pages where id = original.id and user_id = p_user_id;
    return jsonb_build_object('ok', true);
  elsif p_action = 'duplicate' then
    insert_order := original.sort_order + 1;
    update public.canvas_pages set sort_order = sort_order + 1
      where design_id = p_design_id and sort_order >= insert_order;
    insert into public.canvas_pages(user_id, design_id, title, canvas_json, metadata, sort_order)
    values(p_user_id, p_design_id, left(original.title, 73) || ' (copy)',
      coalesce(p_payload->>'canvas_json', original.canvas_json), original.metadata, insert_order) returning * into result;
  elsif p_action = 'create' then
    if p_payload ? 'after_sort_order' then
      insert_order := (p_payload->>'after_sort_order')::integer + 1;
    else
      select coalesce(max(sort_order) + 1, 0) into insert_order
        from public.canvas_pages where design_id = p_design_id;
    end if;
    update public.canvas_pages set sort_order = sort_order + 1
      where design_id = p_design_id and sort_order >= insert_order;
    insert into public.canvas_pages(user_id, design_id, title, canvas_json, metadata, sort_order)
    values(p_user_id, p_design_id, coalesce(p_payload->>'title', 'Page ' || (page_count + 1)::text),
      coalesce(p_payload->>'canvas_json', '{}'), coalesce(p_payload->'metadata', '{}'::jsonb), insert_order)
      returning * into result;
  else
    raise exception 'invalid-canvas-page-action';
  end if;
  return to_jsonb(result);
end;
$$;
revoke all on function public.mutate_canvas_pages(uuid, uuid, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.mutate_canvas_pages(uuid, uuid, text, uuid, jsonb) to service_role;

-- Also protect direct authenticated table deletes, including clients predating
-- this RPC. Cascading deletion of the parent design is allowed.
create or replace function public.protect_last_canvas_page()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform 1 from public.canvas_designs where id = old.design_id for update;
  if found and (select count(*) from public.canvas_pages where design_id = old.design_id) <= 1 then
    raise exception 'Cannot delete the last page' using errcode = '23514';
  end if;
  return old;
end;
$$;
drop trigger if exists canvas_pages_keep_last on public.canvas_pages;
create trigger canvas_pages_keep_last before delete on public.canvas_pages
for each row execute function public.protect_last_canvas_page();
commit;
