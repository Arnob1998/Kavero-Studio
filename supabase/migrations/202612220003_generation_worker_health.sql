-- One shared liveness signal per database. Only successful worker polls renew it.
begin;
create table if not exists public.generation_worker_health (
  singleton boolean primary key check (singleton),
  last_seen timestamptz not null
);
alter table public.generation_worker_health enable row level security;
revoke all on public.generation_worker_health from public, anon, authenticated, service_role;

create or replace function public.generation_worker_available()
returns boolean language sql volatile security definer set search_path=pg_catalog,public as $$
  select exists(select 1 from public.generation_worker_health
    where last_seen > clock_timestamp() - interval '30 seconds')
$$;
revoke all on function public.generation_worker_available() from public,anon,authenticated;
grant execute on function public.generation_worker_available() to service_role;

-- enqueue_generation_job resolves duplicates before INSERT, even during outages.
create or replace function public.require_generation_worker()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if not public.generation_worker_available() then raise exception 'generation-worker-offline'; end if;
  return new;
end $$;
revoke all on function public.require_generation_worker() from public,anon,authenticated,service_role;
drop trigger if exists require_generation_worker on public.generation_jobs;
create trigger require_generation_worker before insert on public.generation_jobs
  for each row execute function public.require_generation_worker();

create or replace function public.claim_generation_job(p_runner uuid,p_global integer,p_per_owner integer)
returns setof public.generation_jobs language plpgsql security definer set search_path=pg_catalog,public as $$
declare target public.generation_jobs;
begin
  perform pg_advisory_xact_lock(72712001);
  insert into public.generation_worker_health(singleton,last_seen)
    values(true,clock_timestamp()) on conflict(singleton) do update set last_seen=excluded.last_seen;
  -- Zero slots is a heartbeat from a fully occupied worker.
  if p_global<=0 then return; end if;
  update public.generation_jobs set state='interrupted',payload=null,finished_at=now(),runner=null
    where finished_at is null and state<>'queued' and heartbeat<now()-interval '2 minutes';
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

-- A stop may commit between the last worker pulse and the per-variant
-- dispatch claim. Serialize those operations on the job row. Direct
-- synchronous submissions have no queue row and keep the original path.
create or replace function public.check_generation_job_dispatch()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare job record;
begin
  select j.state,j.cancel_requested into job
    from public.generation_submissions s join public.generation_jobs j
      on j.owner_id=s.owner_id and j.client_key=s.client_key
    where s.id=new.submission_id and s.owner_id=new.owner_id for update of j;
  if found and (job.state<>'generating' or job.cancel_requested) then
    raise exception 'generation-job-stopped';
  end if;
  return new;
end $$;
revoke all on function public.check_generation_job_dispatch() from public,anon,authenticated,service_role;
drop trigger if exists check_generation_job_dispatch on public.generation_submission_variants;
create trigger check_generation_job_dispatch before update of state on public.generation_submission_variants
  for each row when (old.state='queued' and new.state='dispatched')
  execute function public.check_generation_job_dispatch();

notify pgrst,'reload schema';
commit;
