-- Read-only library aggregates and literal prompt search.
begin;
create or replace function public.canvas_library_usage(p_user_id uuid)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  select jsonb_build_object(
    'designs',(select count(*) from public.canvas_designs where user_id=p_user_id),
    'pages',(select count(*) from public.canvas_pages where user_id=p_user_id),
    'assets',(select count(*) from public.canvas_assets where user_id=p_user_id),
    'assetBytes',(select coalesce(sum(size_bytes),0) from public.canvas_assets where user_id=p_user_id));
$$;
revoke all on function public.canvas_library_usage(uuid) from public,anon,authenticated;
grant execute on function public.canvas_library_usage(uuid) to service_role;

create or replace function public.search_prompt_summaries(
  p_user_id uuid, p_query text, p_limit integer,
  p_sort_order integer default null, p_created_at timestamptz default null, p_id uuid default null
) returns table(id uuid,name text,prompt text,thumbnail_icon jsonb,sort_order integer,created_at timestamptz,updated_at timestamptz)
language sql stable security invoker set search_path=public,pg_temp as $$
  select t.id,t.name,t.prompt,t.thumbnail_icon,t.sort_order,t.created_at,t.updated_at
  from public.prompt_templates t
  where t.user_id=p_user_id
    and (strpos(lower(t.name),lower(p_query))>0 or strpos(lower(t.prompt),lower(p_query))>0)
    and (p_sort_order is null or t.sort_order>p_sort_order
      or (t.sort_order=p_sort_order and t.created_at<p_created_at)
      or (t.sort_order=p_sort_order and t.created_at=p_created_at and t.id<p_id))
  order by t.sort_order,t.created_at desc,t.id desc
  limit least(greatest(p_limit,1),101);
$$;
revoke all on function public.search_prompt_summaries(uuid,text,integer,integer,timestamptz,uuid) from public,anon;
grant execute on function public.search_prompt_summaries(uuid,text,integer,integer,timestamptz,uuid) to authenticated,service_role;

create index if not exists canvas_designs_owner_page on public.canvas_designs(user_id,updated_at desc,id desc);
create index if not exists canvas_assets_owner_page on public.canvas_assets(user_id,created_at desc,id desc);
create index if not exists prompt_templates_owner_page on public.prompt_templates(user_id,sort_order,created_at desc,id desc);
commit;
