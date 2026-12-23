-- Canvas stores the canonical, authenticated Gallery URL. No second blob or quota table.
begin;
create or replace function public.canvas_gallery_ids(scene text)
returns uuid[] language sql immutable strict parallel safe set search_path=pg_catalog as $$
  select coalesce(array_agg(distinct hit[1]::uuid order by hit[1]::uuid), '{}'::uuid[])
  from regexp_matches(scene, '"(?:src|kaveroAssetSrc|kaveroBgSrc|kaveroMissingAssetSrc)"\s*:\s*"/api/gallery/images/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/content"', 'gi') hit
$$;

create index if not exists canvas_design_gallery_links on public.canvas_designs using gin(public.canvas_gallery_ids(canvas_json));
create index if not exists canvas_page_gallery_links on public.canvas_pages using gin(public.canvas_gallery_ids(canvas_json));

-- Older and local outputs have no save worker to tombstone. A claim only
-- exists during cleanup, and is removed with its parent Gallery row.
create table if not exists public.gallery_deletion_claims (
  image_id uuid primary key references public.generated_images(id) on delete cascade
);
alter table public.gallery_deletion_claims enable row level security;
revoke all on public.gallery_deletion_claims from public, anon, authenticated, service_role;

create or replace function public.check_gallery_image_removal(owner_key uuid, image_key uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if exists(select 1 from auth.users where id=owner_key)
    and (exists(select 1 from public.canvas_designs where user_id=owner_key and public.canvas_gallery_ids(canvas_json) @> array[image_key])
      or exists(select 1 from public.canvas_pages where user_id=owner_key and public.canvas_gallery_ids(canvas_json) @> array[image_key]))
  then raise exception 'gallery-image-used-in-canvas'; end if;
end $$;
revoke all on function public.check_gallery_image_removal(uuid,uuid) from public,anon,authenticated,service_role;

create or replace function public.claim_legacy_gallery_deletion(p_owner uuid,p_batch uuid,p_image uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare image uuid;
begin
  if p_image is null and p_batch is null then raise exception 'gallery-target-required'; end if;
  for image in select id from public.generated_images where user_id=p_owner
    and (p_batch is null or generation_id=p_batch) and (p_image is null or id=p_image) order by id for update
  loop
    perform public.check_gallery_image_removal(p_owner,image);
    insert into public.gallery_deletion_claims values(image) on conflict do nothing;
  end loop;
end $$;
revoke all on function public.claim_legacy_gallery_deletion(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.claim_legacy_gallery_deletion(uuid,uuid,uuid) to service_role;

-- Serialize a new reference against tombstone_generation_save, before any file is removed.
create or replace function public.check_canvas_gallery_links()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare image uuid;
begin
  if tg_op='UPDATE' and new.canvas_json=old.canvas_json and new.user_id=old.user_id then return new; end if;
  foreach image in array public.canvas_gallery_ids(new.canvas_json) loop
    perform 1 from public.generated_images where id=image and user_id=new.user_id for share;
    if not found or exists(select 1 from public.gallery_deletion_claims where image_id=image) then
      raise exception 'canvas-gallery-source-unavailable';
    end if;
    perform 1 from public.generation_save_outputs where id=image and owner_id=new.user_id for share;
    if found and not exists(select 1 from public.generation_save_outputs where id=image and owner_id=new.user_id and state='saved')
    then raise exception 'canvas-gallery-source-unavailable'; end if;
  end loop;
  return new;
end $$;

create or replace function public.protect_canvas_gallery_links()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if tg_op='DELETE' then
    perform public.check_gallery_image_removal(old.user_id,old.id);
    return old;
  end if;
  if old.state='saved' and new.state='deleted' then
    perform public.check_gallery_image_removal(old.owner_id,old.id);
  end if;
  return new;
end $$;

revoke all on function public.check_canvas_gallery_links(), public.protect_canvas_gallery_links() from public,anon,authenticated;
drop trigger if exists canvas_design_gallery_links on public.canvas_designs;
create trigger canvas_design_gallery_links before insert or update of canvas_json,user_id on public.canvas_designs
  for each row execute function public.check_canvas_gallery_links();
drop trigger if exists canvas_page_gallery_links on public.canvas_pages;
create trigger canvas_page_gallery_links before insert or update of canvas_json,user_id on public.canvas_pages
  for each row execute function public.check_canvas_gallery_links();
drop trigger if exists protect_canvas_gallery_links on public.generation_save_outputs;
create trigger protect_canvas_gallery_links before update of state on public.generation_save_outputs
  for each row execute function public.protect_canvas_gallery_links();

drop trigger if exists protect_linked_gallery_image on public.generated_images;
create trigger protect_linked_gallery_image before delete on public.generated_images
  for each row execute function public.protect_canvas_gallery_links();

-- Availability check for instances upgraded before their database migrations.
create or replace function public.canvas_gallery_links_ready()
returns boolean language sql stable set search_path=pg_catalog as $$
  select count(*)=4 from pg_trigger where tgenabled in ('O','A') and
    (tgrelid,tgname) in (('public.canvas_designs'::regclass,'canvas_design_gallery_links'),
      ('public.canvas_pages'::regclass,'canvas_page_gallery_links'),
      ('public.generation_save_outputs'::regclass,'protect_canvas_gallery_links'),
      ('public.generated_images'::regclass,'protect_linked_gallery_image'))
$$;
revoke all on function public.canvas_gallery_links_ready() from public,anon,authenticated;
grant execute on function public.canvas_gallery_links_ready() to service_role;
notify pgrst, 'reload schema';
commit;
