-- Run with psql -v ON_ERROR_STOP=1 on a disposable database after bootstrap.
begin;
do $$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  j uuid;
  k uuid;
  l uuid;
  running uuid;
begin
  if exists(select 1 from public.generation_jobs where finished_at is null) then
    raise exception 'This test requires an idle, disposable queue';
  end if;
  insert into auth.users(id) values(a),(b);
  delete from generation_worker_health;
  assert not generation_worker_available();
  begin
    perform enqueue_generation_job(a,'offline','hash','label','{}');
    raise exception 'Expected no-worker rejection';
  exception when others then
    if sqlerrm <> 'generation-worker-offline' then raise; end if;
  end;
  perform claim_generation_job(gen_random_uuid(),0,1);
  assert generation_worker_available();
  j := enqueue_generation_job(a,'a','hash','label','{}');
  assert j=enqueue_generation_job(a,'a','hash','label','{}');
  begin
    perform enqueue_generation_job(a,'a','different','label','{}');
    raise exception 'Expected conflict';
  exception when others then
    if sqlerrm <> 'job-conflict' then raise; end if;
  end;
  update generation_worker_health set last_seen=now()-interval '31 seconds';
  assert not generation_worker_available();
  assert j=enqueue_generation_job(a,'a','hash','label','{}');
  assert cancel_generation_job(b,j) is null;
  update generation_jobs set created_at=now()-interval '2 hours' where id=j;
  assert not exists(select 1 from claim_generation_job(gen_random_uuid(),0,1));
  select id into running from claim_generation_job(gen_random_uuid(),2,1);
  assert running=j;
  k := enqueue_generation_job(a,'k','hash','label','{}');
  l := enqueue_generation_job(b,'a','hash','label','{}');
  select id into running from claim_generation_job(gen_random_uuid(),2,1);
  assert running=l;
  assert not exists(select 1 from claim_generation_job(gen_random_uuid(),2,2));
  assert not exists(select 1 from claim_generation_job(gen_random_uuid(),3,1));
  update generation_worker_health set last_seen=now()-interval '31 seconds';
  assert cancel_generation_job(a,k)='cancelled';
  assert cancel_generation_job(a,j)='generating';
  assert (select cancel_requested from generation_jobs where id=j);
  perform register_generation_submission(a,j,'a',repeat('a',64),k,1);
  begin
    perform claim_generation_dispatch(a,j,k,1,gen_random_uuid());
    raise exception 'Expected stop before dispatch';
  exception when others then
    if sqlerrm <> 'generation-job-stopped' then raise; end if;
  end;
  assert not has_function_privilege('authenticated','generation_worker_available()','execute');
  assert not has_table_privilege('anon','generation_worker_health','select');
  update generation_jobs set state='saving' where id=l;
  assert cancel_generation_job(b,l) is null;
  update generation_jobs set heartbeat=now()-interval '3 minutes' where id in (j,l);
  assert not exists(select 1 from claim_generation_job(gen_random_uuid(),2,1));
  assert (select count(*) from generation_jobs where id in (j,l) and state='interrupted' and payload is null)=2;
  assert not has_table_privilege('authenticated','generation_jobs','select');
  assert not has_function_privilege('anon','claim_generation_job(uuid,integer,integer)','execute');
end $$;
rollback;
