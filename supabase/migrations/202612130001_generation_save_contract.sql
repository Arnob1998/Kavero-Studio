-- Durable identities for standalone generated-save retries. No image bytes live
-- in these tables. Runtime/provider integration is a separate acceptance gate.
begin;

create table if not exists public.generation_save_batches (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  run_metadata jsonb not null check (jsonb_typeof(run_metadata) = 'object'),
  destination jsonb not null check (jsonb_typeof(destination) = 'object'),
  state text not null default 'open' check (state in ('open','deleted')),
  created_at timestamptz not null default clock_timestamp(),
  unique (id, owner_id)
);
create table if not exists public.generation_save_outputs (
  id uuid primary key,
  batch_id uuid not null,
  owner_id uuid not null,
  output_id text not null check (char_length(output_id) between 1 and 256),
  variant integer not null check (variant > 0),
  mime_type text not null check (mime_type in ('image/png','image/jpeg','image/webp','image/heic','image/heif')),
  size_bytes bigint not null check (size_bytes between 1 and 9007199254740991),
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  object_mapping jsonb check (object_mapping is null or jsonb_typeof(object_mapping) = 'object'),
  state text not null default 'pending' check (state in ('pending','saving','failed','saved','deleted')),
  attempt_token uuid,
  lease_until timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  check (state<>'saving' or (attempt_token is not null and lease_until is not null)),
  check (state<>'saved' or object_mapping is not null),
  foreign key (batch_id,owner_id) references public.generation_save_batches(id,owner_id) on delete cascade,
  unique (batch_id,output_id),
  unique (batch_id,variant)
);
create index if not exists generation_save_batches_owner on public.generation_save_batches(owner_id,created_at);
create index if not exists generation_save_outputs_owner on public.generation_save_outputs(owner_id,batch_id);
alter table public.generation_save_batches enable row level security;
alter table public.generation_save_outputs enable row level security;
-- Even service_role writes go through RPCs so tombstones and immutable mappings
-- cannot be casually removed by an ordinary client-side table mutation.
revoke all on public.generation_save_batches, public.generation_save_outputs from public,anon,authenticated,service_role;
grant select on public.generation_save_batches, public.generation_save_outputs to service_role;

create or replace function public.register_generation_save(p_owner uuid,p_batch uuid,p_run jsonb,p_destination jsonb,p_outputs jsonb)
returns setof public.generation_save_outputs language plpgsql security definer set search_path=public,pg_temp as $$
declare batch public.generation_save_batches; item jsonb; saved public.generation_save_outputs; fresh boolean; provider text;
begin
  if p_owner is null or p_batch is null or jsonb_typeof(p_run) is distinct from 'object'
    or jsonb_typeof(p_destination) is distinct from 'object' or jsonb_typeof(p_outputs) is distinct from 'array' then
    raise exception 'generation-save-invalid'; end if;
  if jsonb_typeof(p_run->'prompt') is distinct from 'string' or char_length(trim(p_run->>'prompt')) not between 1 and 12000
    or jsonb_typeof(p_run->'model_id') is distinct from 'string' or coalesce(p_run->>'model_id','')=''
    or jsonb_typeof(p_run->'model_label') is distinct from 'string' or coalesce(p_run->>'model_label','')=''
    or jsonb_typeof(p_run->'settings') is distinct from 'object'
    or jsonb_typeof(p_run->'reference_images') is distinct from 'array'
    or (p_run ? 'generated_text' and jsonb_typeof(p_run->'generated_text') not in ('string','null'))
    or exists(select 1 from jsonb_object_keys(p_run) k where k not in ('prompt','model_id','model_label','settings','generated_text','reference_images'))
    or jsonb_array_length(p_outputs)=0 then raise exception 'generation-save-invalid'; end if;
  if exists(select 1 from jsonb_array_elements(p_run->'reference_images') r
    where jsonb_typeof(r) is distinct from 'object' or r ? 'dataUrl' or r ? 'src' or r ? 'bytes'
      or jsonb_typeof(r->'name') is distinct from 'string' or jsonb_typeof(r->'mimeType') is distinct from 'string'
      or exists(select 1 from jsonb_object_keys(r) k where k not in ('name','mimeType'))) then
    raise exception 'generation-save-reference-bytes-not-allowed'; end if;
  provider=p_destination->>'providerId';
  if provider='kavero-managed' then
    if coalesce(p_destination->>'backendId','') not in ('supabase-storage','local-filesystem')
      or jsonb_typeof(p_destination->'location') is distinct from 'string' or coalesce(p_destination->>'location','')=''
      or exists(select 1 from jsonb_object_keys(p_destination) k where k not in ('providerId','backendId','location')) then
      raise exception 'generation-save-destination-invalid'; end if;
    if not p_destination ? 'backendId' then raise exception 'generation-save-destination-invalid'; end if;
  elsif provider='google-drive' then
    if jsonb_typeof(p_destination->'driveAccountId') is distinct from 'string' or coalesce(p_destination->>'driveAccountId','')=''
      or jsonb_typeof(p_destination->'folderId') is distinct from 'string' or coalesce(p_destination->>'folderId','')=''
      or exists(select 1 from jsonb_object_keys(p_destination) k where k not in ('providerId','driveAccountId','folderId')) then
      raise exception 'generation-save-destination-invalid'; end if;
  else raise exception 'generation-save-destination-invalid'; end if;

  insert into public.generation_save_batches(id,owner_id,run_metadata,destination)
    values(p_batch,p_owner,p_run,p_destination) on conflict(id) do nothing;
  fresh=found;
  select * into batch from public.generation_save_batches where id=p_batch and owner_id=p_owner for update;
  if not found then raise exception 'generation-save-not-found'; end if;
  if batch.state='deleted' then raise exception 'generation-save-deleted'; end if;
  if batch.run_metadata is distinct from p_run or batch.destination is distinct from p_destination then
    raise exception 'immutable-generation-save'; end if;
  if fresh and exists(select 1 from public.generation_runs where id=p_batch) then raise exception 'generation-save-history-conflict'; end if;
  if not fresh and (select count(*) from public.generation_save_outputs where batch_id=p_batch)<>jsonb_array_length(p_outputs) then
    raise exception 'immutable-generation-save'; end if;
  for item in select value from jsonb_array_elements(p_outputs) loop
    if jsonb_typeof(item) is distinct from 'object'
      or exists(select 1 from jsonb_object_keys(item) k where k not in ('id','outputId','variant','mimeType','sizeBytes','sha256'))
      or jsonb_typeof(item->'id') is distinct from 'string' or jsonb_typeof(item->'outputId') is distinct from 'string'
      or jsonb_typeof(item->'variant') is distinct from 'number' or jsonb_typeof(item->'sizeBytes') is distinct from 'number'
      or jsonb_typeof(item->'mimeType') is distinct from 'string' or jsonb_typeof(item->'sha256') is distinct from 'string' then
      raise exception 'generation-save-output-invalid'; end if;
    if fresh then
      if exists(select 1 from public.generated_images where id=(item->>'id')::uuid) then raise exception 'generation-save-history-conflict'; end if;
      insert into public.generation_save_outputs(id,batch_id,owner_id,output_id,variant,mime_type,size_bytes,sha256)
        values((item->>'id')::uuid,p_batch,p_owner,item->>'outputId',(item->>'variant')::integer,item->>'mimeType',(item->>'sizeBytes')::bigint,item->>'sha256');
    else
      select * into saved from public.generation_save_outputs where id=(item->>'id')::uuid and batch_id=p_batch and owner_id=p_owner;
      if not found or (saved.output_id,saved.variant,saved.mime_type,saved.size_bytes,saved.sha256)
        is distinct from (item->>'outputId',(item->>'variant')::integer,item->>'mimeType',(item->>'sizeBytes')::bigint,item->>'sha256') then
        raise exception 'immutable-generation-save'; end if;
    end if;
  end loop;
  if (select count(distinct value->>'id') from jsonb_array_elements(p_outputs))<>jsonb_array_length(p_outputs)
    or (select count(distinct value->>'outputId') from jsonb_array_elements(p_outputs))<>jsonb_array_length(p_outputs) then
    raise exception 'generation-save-output-invalid'; end if;
  return query select * from public.generation_save_outputs where batch_id=p_batch and owner_id=p_owner order by variant;
end $$;

create or replace function public.claim_generation_save(p_owner uuid,p_image uuid,p_token uuid)
returns public.generation_save_outputs language plpgsql security definer set search_path=public,pg_temp as $$
declare saved public.generation_save_outputs; batch public.generation_save_batches; batch_id_value uuid;
begin
  if p_token is null then raise exception 'generation-save-token-required'; end if;
  select batch_id into batch_id_value from public.generation_save_outputs where id=p_image and owner_id=p_owner;
  if not found then raise exception 'generation-save-not-found'; end if;
  -- Match history deletion's run-first ordering before batch/output locks.
  perform 1 from public.generation_runs where id=batch_id_value for update;
  select * into batch from public.generation_save_batches where id=batch_id_value and owner_id=p_owner for update;
  select * into saved from public.generation_save_outputs where id=p_image and owner_id=p_owner for update;
  if not found then raise exception 'generation-save-not-found'; end if;
  if batch.state='deleted' or saved.state in ('saved','deleted') then return saved; end if;
  if saved.state='saving' and saved.lease_until>clock_timestamp() then return saved; end if;
  update public.generation_save_outputs set state='saving',attempt_token=p_token,lease_until=clock_timestamp()+interval '120 seconds'
    where id=p_image returning * into saved;
  return saved;
end $$;

create or replace function public.validate_generation_save_mapping(p_saved public.generation_save_outputs,p_destination jsonb,p_mapping jsonb)
returns void language plpgsql set search_path=public,pg_temp as $$
declare ref jsonb; purpose text; key text; extension text; body jsonb; provider text;
begin
  if jsonb_typeof(p_mapping) is distinct from 'object' or jsonb_typeof(p_mapping->'imageRef') is distinct from 'object'
    or jsonb_typeof(p_mapping->'metadataRef') is distinct from 'object' or jsonb_typeof(p_mapping->'metadataBody') is distinct from 'string'
    or exists(select 1 from jsonb_object_keys(p_mapping) k where k not in ('imageRef','metadataRef','metadataBody')) then
    raise exception 'generation-save-mapping-invalid'; end if;
  body=(p_mapping->>'metadataBody')::jsonb;
  if body->>'generationId' is distinct from p_saved.batch_id::text or body->>'imageId' is distinct from p_saved.id::text
    or body->>'outputId' is distinct from p_saved.output_id or body->>'sha256' is distinct from p_saved.sha256
    or body->>'mimeType' is distinct from p_saved.mime_type or (body->>'sizeBytes')::bigint is distinct from p_saved.size_bytes then
    raise exception 'generation-save-mapping-invalid'; end if;
  extension=case p_saved.mime_type when 'image/jpeg' then 'jpg' else split_part(p_saved.mime_type,'/',2) end;
  provider=p_destination->>'providerId';
  foreach purpose in array array['generated-image','generated-metadata'] loop
    ref=case purpose when 'generated-image' then p_mapping->'imageRef' else p_mapping->'metadataRef' end;
    if ref->>'providerId' is distinct from provider or ref->>'purpose' is distinct from purpose
      or ref->'version' is distinct from '1'::jsonb or ref->>'status' is distinct from 'available'
      or jsonb_typeof(ref->'metadata') is distinct from 'object' then raise exception 'generation-save-mapping-invalid'; end if;
    if provider='kavero-managed' then
      key='users/'||p_saved.owner_id||'/generation-saves/'||p_saved.batch_id||'/'||p_saved.id||'/'||
        case purpose when 'generated-image' then 'image.'||extension else 'metadata.json' end;
      if ref->>'kind' is distinct from 'managed' or ref->>'objectKey' is distinct from key or ref->>'path' is distinct from key
        or ref->>'bucket' is distinct from (case purpose when 'generated-image' then 'kavero-generated-images' else 'kavero-generated-metadata' end)
        or ref->'metadata'->>'backendProviderId' is distinct from p_destination->>'backendId' then
        raise exception 'generation-save-mapping-invalid'; end if;
    else
      if ref->>'kind' is distinct from 'connected' or coalesce(ref->>'objectKey','') !~ '^[A-Za-z0-9_-]{10,200}$'
        or ref->>'externalId' is distinct from ref->>'objectKey'
        or ref->'metadata'->>'driveAccountId' is distinct from p_destination->>'driveAccountId'
        or ref->'metadata'->>'folderId' is distinct from p_destination->>'folderId' then
        raise exception 'generation-save-mapping-invalid'; end if;
    end if;
  end loop;
  if p_mapping->'imageRef'->>'objectKey'=p_mapping->'metadataRef'->>'objectKey' then raise exception 'generation-save-mapping-invalid'; end if;
end $$;

create or replace function public.checkpoint_generation_save(p_owner uuid,p_image uuid,p_token uuid,p_action text,p_mapping jsonb default null)
returns public.generation_save_outputs language plpgsql security definer set search_path=public,pg_temp as $$
declare saved public.generation_save_outputs; batch public.generation_save_batches; batch_id_value uuid;
  image_ref jsonb; meta_ref jsonb; provider text; is_drive boolean; run public.generation_runs;
begin
  select batch_id into batch_id_value from public.generation_save_outputs where id=p_image and owner_id=p_owner;
  if not found then raise exception 'generation-save-not-found'; end if;
  perform 1 from public.generation_runs where id=batch_id_value for update;
  select * into batch from public.generation_save_batches where id=batch_id_value and owner_id=p_owner for update;
  select * into saved from public.generation_save_outputs where id=p_image and owner_id=p_owner for update;
  if not found then raise exception 'generation-save-not-found'; end if;
  if batch.state='deleted' or saved.state='deleted' then raise exception 'generation-save-deleted'; end if;
  if p_action not in ('mapping','renew','fail','finish') or p_action is null then raise exception 'generation-save-action-invalid'; end if;
  if p_action<>'mapping' and p_mapping is not null and p_mapping is distinct from saved.object_mapping then
    raise exception 'immutable-generation-save-mapping'; end if;
  if saved.state='saved' then
    if p_mapping is not null and p_mapping is distinct from saved.object_mapping then raise exception 'immutable-generation-save-mapping'; end if;
    return saved;
  end if;
  if saved.state<>'saving' or saved.attempt_token is distinct from p_token or p_token is null or saved.lease_until<=clock_timestamp() then
    raise exception 'generation-save-attempt-expired'; end if;
  if p_action='mapping' then
    perform public.validate_generation_save_mapping(saved,batch.destination,p_mapping);
    if saved.object_mapping is not null and saved.object_mapping is distinct from p_mapping then raise exception 'immutable-generation-save-mapping'; end if;
    update public.generation_save_outputs set object_mapping=p_mapping where id=p_image returning * into saved;
  elsif p_action='renew' then
    update public.generation_save_outputs set lease_until=clock_timestamp()+interval '120 seconds' where id=p_image returning * into saved;
  elsif p_action='fail' then
    update public.generation_save_outputs set state='failed',lease_until=clock_timestamp() where id=p_image returning * into saved;
  elsif p_action='finish' then
    if saved.object_mapping is null then raise exception 'generation-save-mapping-required'; end if;
    perform public.validate_generation_save_mapping(saved,batch.destination,saved.object_mapping);
    image_ref=saved.object_mapping->'imageRef'; meta_ref=saved.object_mapping->'metadataRef'; provider=batch.destination->>'providerId'; is_drive=provider='google-drive';
    insert into public.generation_runs(id,user_id,prompt,model_id,model_label,settings,generated_text,reference_images,storage_provider,created_at)
      values(batch.id,p_owner,batch.run_metadata->>'prompt',batch.run_metadata->>'model_id',batch.run_metadata->>'model_label',
        batch.run_metadata->'settings',batch.run_metadata->>'generated_text',batch.run_metadata->'reference_images',provider,batch.created_at)
      on conflict(id) do nothing;
    select * into run from public.generation_runs where id=batch.id;
    if run.user_id is distinct from p_owner or run.prompt is distinct from batch.run_metadata->>'prompt'
      or run.model_id is distinct from batch.run_metadata->>'model_id' or run.model_label is distinct from batch.run_metadata->>'model_label'
      or run.settings is distinct from batch.run_metadata->'settings' or run.generated_text is distinct from batch.run_metadata->>'generated_text'
      or run.reference_images is distinct from batch.run_metadata->'reference_images' or run.storage_provider is distinct from provider then
      raise exception 'generation-save-history-conflict'; end if;
    insert into public.generated_images(id,user_id,generation_id,variant,mime_type,drive_file_id,drive_file_name,drive_web_view_link,
      drive_metadata_file_id,drive_status,storage_provider,storage_kind,storage_status,storage_ref,metadata_storage_ref,storage_metadata,
      storage_external_id,storage_external_url,created_at)
      values(saved.id,p_owner,batch.id,saved.variant,saved.mime_type,
        case when is_drive then image_ref->>'externalId' end,case when is_drive then image_ref->'metadata'->>'name' end,
        case when is_drive then image_ref->>'externalUrl' end,case when is_drive then meta_ref->>'externalId' end,'available',provider,
        case when is_drive then 'connected' else 'managed' end,'available',image_ref,meta_ref,
        jsonb_build_object('providerId',provider,'backendProviderId',batch.destination->>'backendId','sha256',saved.sha256,'outputId',saved.output_id),
        case when is_drive then image_ref->>'externalId' end,case when is_drive then image_ref->>'externalUrl' end,saved.created_at);
    update public.generation_save_outputs set state='saved',lease_until=null where id=p_image returning * into saved;
  end if;
  return saved;
end $$;

-- Revoke attempts before deleting remote objects. Keep the previous lease
-- deadline and exact mapping so runtime cleanup can account for in-flight writes.
create or replace function public.tombstone_generation_save(p_owner uuid,p_batch uuid,p_image uuid default null)
returns setof public.generation_save_outputs language plpgsql security definer set search_path=public,pg_temp as $$
begin
  perform 1 from public.generation_runs where id=p_batch for update;
  perform 1 from public.generation_save_batches where id=p_batch and owner_id=p_owner for update;
  if not found then raise exception 'generation-save-not-found'; end if;
  if p_image is null then
    update public.generation_save_batches set state='deleted' where id=p_batch;
    update public.generation_save_outputs set state='deleted',attempt_token=null where batch_id=p_batch;
  else
    update public.generation_save_outputs set state='deleted',attempt_token=null
      where id=p_image and batch_id=p_batch and owner_id=p_owner;
    if not found then raise exception 'generation-save-not-found'; end if;
  end if;
  return query select * from public.generation_save_outputs
    where batch_id=p_batch and owner_id=p_owner and (p_image is null or id=p_image) order by variant;
end $$;

create or replace function public.tombstone_generation_save_history()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare batch_id_value uuid;
begin
  if tg_table_name='generation_runs' then batch_id_value=old.id;
  else
    batch_id_value=old.generation_id;
    if not exists(select 1 from public.generation_save_outputs where id=old.id and batch_id=batch_id_value and owner_id=old.user_id) then return old; end if;
  end if;
  if not exists(select 1 from public.generation_save_batches where id=batch_id_value and owner_id=old.user_id) then return old; end if;
  if tg_table_name='generation_runs' then perform public.tombstone_generation_save(old.user_id,batch_id_value,null);
  else perform public.tombstone_generation_save(old.user_id,batch_id_value,old.id); end if;
  return old;
end $$;
drop trigger if exists generation_save_run_tombstone on public.generation_runs;
create trigger generation_save_run_tombstone before delete on public.generation_runs for each row execute function public.tombstone_generation_save_history();
drop trigger if exists generation_save_image_tombstone on public.generated_images;
create trigger generation_save_image_tombstone before delete on public.generated_images for each row execute function public.tombstone_generation_save_history();

revoke all on function public.register_generation_save(uuid,uuid,jsonb,jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.claim_generation_save(uuid,uuid,uuid) from public,anon,authenticated;
revoke all on function public.checkpoint_generation_save(uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
revoke all on function public.tombstone_generation_save(uuid,uuid,uuid) from public,anon,authenticated;
revoke all on function public.validate_generation_save_mapping(public.generation_save_outputs,jsonb,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.tombstone_generation_save_history() from public,anon,authenticated,service_role;
grant execute on function public.tombstone_generation_save(uuid,uuid,uuid) to service_role;
grant execute on function public.register_generation_save(uuid,uuid,jsonb,jsonb,jsonb) to service_role;
grant execute on function public.claim_generation_save(uuid,uuid,uuid) to service_role;
grant execute on function public.checkpoint_generation_save(uuid,uuid,uuid,text,jsonb) to service_role;
commit;
