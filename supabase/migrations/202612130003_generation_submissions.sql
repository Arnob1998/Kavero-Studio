-- Paid dispatch receipts are permanent until account removal. Never expire/requeue
-- a dispatched variant: response loss does not prove the provider did no work.
begin;
create table if not exists public.generation_submissions (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  client_key text not null check (char_length(client_key) between 1 and 200),
  fingerprint text not null check (fingerprint ~ '^[a-f0-9]{64}$'),
  runner_token uuid not null,
  variant_count integer not null check (variant_count between 1 and 16),
  created_at timestamptz not null default clock_timestamp(),
  unique(owner_id,client_key), unique(id,owner_id)
);
create table if not exists public.generation_submission_variants (
  submission_id uuid not null,
  owner_id uuid not null,
  variant integer not null check (variant between 1 and 16),
  state text not null default 'queued' check(state in ('queued','dispatched','received','unknown','cancelled')),
  dispatch_token uuid,
  outputs jsonb,
  save_batch_id uuid,
  updated_at timestamptz not null default clock_timestamp(),
  primary key(submission_id,variant),
  foreign key(submission_id,owner_id) references public.generation_submissions(id,owner_id) on delete cascade,
  check ((state in ('queued','cancelled') and dispatch_token is null) or (state in ('dispatched','received','unknown') and dispatch_token is not null)),
  check ((state='received' and outputs is not null and jsonb_typeof(outputs)='array') or (state<>'received' and outputs is null)),
  check(save_batch_id is null or (state='received' and save_batch_id=submission_id))
);
alter table public.generation_submissions enable row level security;
alter table public.generation_submission_variants enable row level security;
revoke all on public.generation_submissions,public.generation_submission_variants from public,anon,authenticated,service_role;
grant select on public.generation_submissions,public.generation_submission_variants to service_role;

create or replace function public.register_generation_submission(p_owner uuid,p_id uuid,p_key text,p_fingerprint text,p_token uuid,p_count integer)
returns setof public.generation_submissions language plpgsql security definer set search_path=public,pg_temp as $$
declare receipt public.generation_submissions;
begin
  if p_owner is null or p_id is null or p_token is null or p_key is null or char_length(p_key) not between 1 and 200
    or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$' or p_count is null or p_count not between 1 and 16 then
    raise exception 'generation-submission-invalid'; end if;
  insert into public.generation_submissions(id,owner_id,client_key,fingerprint,runner_token,variant_count)
    values(p_id,p_owner,p_key,p_fingerprint,p_token,p_count) on conflict(owner_id,client_key) do nothing;
  select * into strict receipt from public.generation_submissions where owner_id=p_owner and client_key=p_key for update;
  if receipt.fingerprint<>p_fingerprint or receipt.variant_count<>p_count then raise exception 'generation-submission-conflict'; end if;
  insert into public.generation_submission_variants(submission_id,owner_id,variant)
    select receipt.id,p_owner,generate_series(1,p_count) on conflict do nothing;
  return next receipt;
end $$;

-- A fresh token for this dispatch must win before any external call. If this RPC's
-- acknowledgement is lost, the caller must NOT dispatch, even if its write committed.
create or replace function public.claim_generation_dispatch(p_owner uuid,p_id uuid,p_runner uuid,p_variant integer,p_token uuid)
returns setof public.generation_submission_variants language plpgsql security definer set search_path=public,pg_temp as $$
declare receipt public.generation_submission_variants;
begin
  perform 1 from public.generation_submissions where id=p_id and owner_id=p_owner and runner_token=p_runner for update;
  if not found or p_token is null then raise exception 'generation-submission-not-owned'; end if;
  select * into strict receipt from public.generation_submission_variants where submission_id=p_id and owner_id=p_owner and variant=p_variant for update;
  if receipt.state='queued' then
    update public.generation_submission_variants set state='dispatched',dispatch_token=p_token,updated_at=clock_timestamp()
      where submission_id=p_id and variant=p_variant returning * into receipt;
  end if;
  return next receipt;
end $$;

create or replace function public.checkpoint_generation_dispatch(p_owner uuid,p_id uuid,p_variant integer,p_token uuid,p_action text,p_outputs jsonb default null)
returns setof public.generation_submission_variants language plpgsql security definer set search_path=public,pg_temp as $$
declare receipt public.generation_submission_variants; item jsonb;
begin
  select * into strict receipt from public.generation_submission_variants where submission_id=p_id and owner_id=p_owner and variant=p_variant for update;
  if p_token is null or receipt.dispatch_token is distinct from p_token then raise exception 'generation-submission-fenced'; end if;
  if p_action='received' then
    if jsonb_typeof(p_outputs) is distinct from 'array' then raise exception 'generation-submission-invalid-output'; end if;
    for item in select * from jsonb_array_elements(p_outputs) loop
      if jsonb_typeof(item) is distinct from 'object' or coalesce(item->>'id','') !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
        or coalesce(item->>'sha256','') !~ '^[a-f0-9]{64}$'
        or coalesce(item->>'mimeType','') not in ('image/png','image/jpeg','image/webp','image/heic','image/heif')
        or jsonb_typeof(item->'sizeBytes') is distinct from 'number' or (item->>'sizeBytes')::numeric not between 1 and 9007199254740991
        or (item->>'sizeBytes')::numeric<>trunc((item->>'sizeBytes')::numeric)
        or exists(select 1 from jsonb_object_keys(item) k where k not in ('id','sha256','mimeType','sizeBytes')) then
        raise exception 'generation-submission-invalid-output'; end if;
    end loop;
    if (select count(*) from jsonb_array_elements(p_outputs))<>(select count(distinct e->>'id') from jsonb_array_elements(p_outputs) e) then
      raise exception 'generation-submission-invalid-output'; end if;
    if receipt.state='received' then
      if receipt.outputs<>p_outputs then raise exception 'generation-submission-output-conflict'; end if;
    elsif receipt.state in ('dispatched','unknown') then
      update public.generation_submission_variants set state='received',outputs=p_outputs,updated_at=clock_timestamp()
        where submission_id=p_id and variant=p_variant returning * into receipt;
    else raise exception 'generation-submission-fenced'; end if;
  elsif p_action='unknown' then
    if receipt.state='dispatched' then
      update public.generation_submission_variants set state='unknown',updated_at=clock_timestamp()
        where submission_id=p_id and variant=p_variant returning * into receipt;
    end if;
  elsif p_action='handoff' then
    if receipt.state<>'received' or not exists(select 1 from public.generation_save_batches b where b.id=p_id and b.owner_id=p_owner)
      or exists(select 1 from jsonb_array_elements(receipt.outputs) e where not exists (
        select 1 from public.generation_save_outputs o where o.batch_id=p_id and o.owner_id=p_owner and o.id=(e->>'id')::uuid
          and o.output_id=e->>'id' and o.variant=p_variant and o.sha256=e->>'sha256' and o.mime_type=e->>'mimeType' and o.size_bytes=(e->>'sizeBytes')::bigint)) then
      raise exception 'generation-submission-handoff-unconfirmed'; end if;
    update public.generation_submission_variants set save_batch_id=p_id,updated_at=clock_timestamp()
      where submission_id=p_id and variant=p_variant returning * into receipt;
  else raise exception 'generation-submission-invalid-action'; end if;
  return next receipt;
end $$;

create or replace function public.cancel_queued_generation_dispatches(p_owner uuid,p_id uuid,p_runner uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  perform 1 from public.generation_submissions where id=p_id and owner_id=p_owner and runner_token=p_runner for update;
  if not found then raise exception 'generation-submission-not-owned'; end if;
  update public.generation_submission_variants set state='cancelled',updated_at=clock_timestamp()
    where submission_id=p_id and owner_id=p_owner and state='queued';
end $$;

revoke all on function public.register_generation_submission(uuid,uuid,text,text,uuid,integer),
  public.claim_generation_dispatch(uuid,uuid,uuid,integer,uuid),
  public.checkpoint_generation_dispatch(uuid,uuid,integer,uuid,text,jsonb),
  public.cancel_queued_generation_dispatches(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.register_generation_submission(uuid,uuid,text,text,uuid,integer),
  public.claim_generation_dispatch(uuid,uuid,uuid,integer,uuid),
  public.checkpoint_generation_dispatch(uuid,uuid,integer,uuid,text,jsonb),
  public.cancel_queued_generation_dispatches(uuid,uuid,uuid) to service_role;
commit;
