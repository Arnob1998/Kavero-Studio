-- A job is handed out once. Expired runners never cause an automatic paid retry.
begin;
create table if not exists public.generation_jobs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  client_key text not null check(length(client_key) between 1 and 200),
  fingerprint text not null,
  label text not null,
  payload text,
  state text not null default 'queued' check(state in ('queued','generating','saving','completed','partial','failed','cancelled','interrupted')),
  cancel_requested boolean not null default false,
  runner uuid,
  heartbeat timestamptz,
  batch_id uuid,
  result text,
  http_status integer,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique(owner_id,client_key)
);
create index if not exists generation_jobs_batch on public.generation_jobs(owner_id,batch_id) where state='partial';
create index if not exists generation_jobs_active on public.generation_jobs(created_at) where finished_at is null;
create index if not exists generation_jobs_owner on public.generation_jobs(owner_id,created_at desc);
create index if not exists generation_jobs_cleanup on public.generation_jobs(finished_at) where finished_at is not null;
alter table public.generation_jobs enable row level security;
revoke all on public.generation_jobs from public,anon,authenticated;
grant select,update on public.generation_jobs to service_role;

create or replace function public.enqueue_generation_job(p_owner uuid,p_key text,p_hash text,p_label text,p_payload text)
returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare job public.generation_jobs;
begin
  perform pg_advisory_xact_lock(72712001);
  select * into job from public.generation_jobs where owner_id=p_owner and client_key=p_key;
  if found then
    if job.fingerprint<>p_hash then raise exception 'job-conflict'; end if;
    return job.id;
  end if;
  if octet_length(p_payload)>33554432 then raise exception 'job-too-large'; end if;
  if (select count(*) from public.generation_jobs where owner_id=p_owner and finished_at is null)>=8
     or (select count(*) from public.generation_jobs where finished_at is null)>=128
     or (select count(*) from public.generation_jobs where owner_id=p_owner and state='partial' and result is not null)>=8
  then raise exception 'queue-full'; end if;
  insert into public.generation_jobs(owner_id,client_key,fingerprint,label,payload)
    values(p_owner,p_key,p_hash,left(p_label,100),p_payload) returning id into job.id;
  return job.id;
end $$;

create or replace function public.claim_generation_job(p_runner uuid,p_global integer,p_per_owner integer)
returns setof public.generation_jobs language plpgsql security definer set search_path=pg_catalog,public as $$
declare target public.generation_jobs;
begin
  perform pg_advisory_xact_lock(72712001);
  update public.generation_jobs set state='interrupted',payload=null,finished_at=now(),runner=null
    where finished_at is null and ((state='queued' and created_at<now()-interval '1 hour')
       or (state<>'queued' and heartbeat<now()-interval '2 minutes'));
  delete from public.generation_jobs where id in (
    select id from public.generation_jobs where finished_at<now()-interval '24 hours' order by finished_at limit 100
  );
  if (select count(*) from public.generation_jobs where finished_at is null and state<>'queued')>=p_global then return; end if;
  select j.* into target from public.generation_jobs j where j.state='queued'
    and (select count(*) from public.generation_jobs a where a.owner_id=j.owner_id and a.finished_at is null and a.state<>'queued')<p_per_owner
    order by j.created_at,j.id limit 1 for update skip locked;
  if found then
    -- Only the winning worker receives the original request. Drop references
    -- before dispatch so a near-full account can still claim or cancel work.
    update public.generation_jobs set state='generating',runner=p_runner,heartbeat=now(),payload=null
      where id=target.id and state='queued';
    if found then
      target.state := 'generating';
      target.runner := p_runner;
      return next target;
    end if;
  end if;
end $$;

create or replace function public.cancel_generation_job(p_owner uuid,p_id uuid)
returns text language plpgsql security definer set search_path=pg_catalog,public as $$
declare outcome text;
begin
  update public.generation_jobs set cancel_requested=true,
    state=case when state='queued' then 'cancelled' else state end,
    payload=null,finished_at=case when state='queued' then now() else null end
    where id=p_id and owner_id=p_owner and state in ('queued','generating') returning state into outcome;
  return outcome;
end $$;
revoke all on function public.enqueue_generation_job(uuid,text,text,text,text), public.claim_generation_job(uuid,integer,integer), public.cancel_generation_job(uuid,uuid) from public,anon,authenticated;
grant execute on function public.enqueue_generation_job(uuid,text,text,text,text), public.claim_generation_job(uuid,integer,integer), public.cancel_generation_job(uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;
