-- Prompt reference files are owned independently of prompt rows. Old inline
-- records remain readable and are not rewritten by this migration.
begin;

create table if not exists public.prompt_reference_files (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  mime_type text not null check (mime_type in ('image/png','image/jpeg','image/webp','image/heic','image/heif')),
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 7340032),
  state text not null default 'uploading' check (state in ('uploading','available','deleting')),
  storage_ref jsonb,
  upload_context jsonb not null default '{}'::jsonb,
  unreferenced_at timestamptz not null default clock_timestamp(),
  cleanup_token uuid,
  lease_until timestamptz,
  created_at timestamptz not null default clock_timestamp()
);
create table if not exists public.prompt_reference_links (
  prompt_id uuid not null references public.prompt_templates(id) on delete cascade,
  reference_id uuid not null references public.prompt_reference_files(id),
  primary key (prompt_id, reference_id)
);
create index if not exists prompt_reference_files_owner_gc on public.prompt_reference_files(user_id, state, unreferenced_at);
create index if not exists prompt_reference_links_file on public.prompt_reference_links(reference_id);
alter table public.prompt_reference_files enable row level security;
alter table public.prompt_reference_links enable row level security;
revoke all on public.prompt_reference_files, public.prompt_reference_links from public, anon, authenticated;
grant all on public.prompt_reference_files, public.prompt_reference_links to service_role;

create or replace function public.protect_prompt_reference_file()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if (new.id,new.user_id,new.name,new.mime_type,new.size_bytes,new.upload_context,new.created_at)
     is distinct from (old.id,old.user_id,old.name,old.mime_type,old.size_bytes,old.upload_context,old.created_at)
     or (old.state <> 'uploading' and new.storage_ref is distinct from old.storage_ref)
     or (old.state = 'deleting' and new.state <> 'deleting') then
    raise exception 'immutable-prompt-reference' using errcode='23514';
  end if;
  if new.state = 'available' and new.storage_ref is null then
    raise exception 'missing-prompt-reference-receipt' using errcode='23514';
  end if;
  return new;
end;
$$;
drop trigger if exists prompt_reference_file_guard on public.prompt_reference_files;
create trigger prompt_reference_file_guard before update on public.prompt_reference_files
for each row execute function public.protect_prompt_reference_file();

create or replace function public.bind_prompt_references()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare entry jsonb; file public.prompt_reference_files;
begin
  if tg_op = 'DELETE' then
    update public.prompt_reference_files set unreferenced_at = clock_timestamp()
      where id::text in (select value->>'assetId' from jsonb_array_elements(old.reference_images));
    return old;
  end if;
  -- Validate every next reference before replacing any old link. Lock files in
  -- a stable order. Cleanup takes the same file lock before excluding new binds.
  for entry in select value from jsonb_array_elements(new.reference_images)
      order by value->>'assetId' loop
    if entry ? 'dataUrl' then
      raise exception 'inline-prompt-reference-write' using errcode='23514';
    end if;
    if entry ? 'assetId' then
      select * into file from public.prompt_reference_files
        where id::text = entry->>'assetId' and user_id = new.user_id for update;
      if not found or file.state <> 'available'
        or entry->>'src' is distinct from '/api/prompt-references/' || file.id::text
        or entry->>'mimeType' is distinct from file.mime_type
        or (entry->>'size')::integer is distinct from file.size_bytes then
        raise exception 'unavailable-prompt-reference' using errcode='23514';
      end if;
    end if;
  end loop;
  update public.prompt_reference_files set unreferenced_at = clock_timestamp()
    where id in (select reference_id from public.prompt_reference_links where prompt_id = new.id)
    and id::text not in (select value->>'assetId' from jsonb_array_elements(new.reference_images) where value ? 'assetId');
  delete from public.prompt_reference_links where prompt_id = new.id
    and reference_id::text not in (select value->>'assetId' from jsonb_array_elements(new.reference_images) where value ? 'assetId');
  insert into public.prompt_reference_links(prompt_id,reference_id)
    select new.id, (value->>'assetId')::uuid from jsonb_array_elements(new.reference_images)
      where value ? 'assetId'
    on conflict do nothing;
  return new;
end;
$$;
drop trigger if exists prompt_reference_bind on public.prompt_templates;
create trigger prompt_reference_bind after insert or update of reference_images,user_id on public.prompt_templates
for each row execute function public.bind_prompt_references();
drop trigger if exists prompt_reference_detach on public.prompt_templates;
create trigger prompt_reference_detach after delete on public.prompt_templates
for each row execute function public.bind_prompt_references();

create or replace function public.claim_unused_prompt_references(p_user_id uuid)
returns setof public.prompt_reference_files language plpgsql security definer
set search_path = public, pg_temp as $$
declare file public.prompt_reference_files;
begin
  for file in select * from public.prompt_reference_files f
    where f.user_id = p_user_id and f.storage_ref is not null
      and ((f.state = 'available' and f.unreferenced_at < clock_timestamp() - interval '24 hours')
        or (f.state = 'deleting' and f.lease_until < clock_timestamp()))
    order by f.created_at limit 20 for update skip locked loop
    if exists(select 1 from public.prompt_reference_links where reference_id = file.id) then continue; end if;
    update public.prompt_reference_files
      set state = 'deleting', cleanup_token = gen_random_uuid(), lease_until = clock_timestamp() + interval '2 minutes'
      where id = file.id returning * into file;
    return next file;
  end loop;
end;
$$;
create or replace function public.finish_prompt_reference_cleanup(p_user_id uuid,p_id uuid,p_token uuid,p_deleted boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_deleted then
    delete from public.prompt_reference_files
      where id = p_id and user_id = p_user_id and state = 'deleting' and cleanup_token = p_token;
  else
    update public.prompt_reference_files set lease_until = clock_timestamp() + interval '5 minutes'
      where id = p_id and user_id = p_user_id and state = 'deleting' and cleanup_token = p_token;
  end if;
end;
$$;
revoke all on function public.claim_unused_prompt_references(uuid) from public,anon,authenticated;
revoke all on function public.finish_prompt_reference_cleanup(uuid,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.claim_unused_prompt_references(uuid) to service_role;
grant execute on function public.finish_prompt_reference_cleanup(uuid,uuid,uuid,boolean) to service_role;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('kavero-prompt-references','kavero-prompt-references',false,7340032,
  array['image/png','image/jpeg','image/webp','image/heic','image/heif'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
commit;
