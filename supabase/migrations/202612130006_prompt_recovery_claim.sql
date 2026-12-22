begin;
-- An RPC keeps the lease predicate inside the UPDATE. PostgREST 12 reapplies
-- OR filters to the returned projection of PATCH requests, hiding new leases.
create or replace function public.claim_prompt_reference_recovery(p_owner uuid, p_reference uuid, p_token uuid)
returns uuid language sql security definer set search_path = public, pg_temp as $$
  update public.prompt_reference_files
  set cleanup_token = p_token, lease_until = clock_timestamp() + interval '2 minutes'
  where id = p_reference and user_id = p_owner and state = 'uploading'
    and storage_ref is null and p_token is not null
    and (lease_until is null or lease_until < clock_timestamp())
  returning id;
$$;
revoke all on function public.claim_prompt_reference_recovery(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.claim_prompt_reference_recovery(uuid,uuid,uuid) to service_role;
notify pgrst, 'reload schema';
commit;
