begin;
-- Only the verification service issues quotes and writes output receipts.
create table if not exists public.model_verifications (
  owner_id uuid not null references auth.users(id) on delete cascade,
  scope_hash text not null,
  confirmation uuid,
  estimate_usd numeric,
  expires_at timestamptz,
  receipt jsonb,
  primary key (owner_id, scope_hash)
);
alter table public.model_verifications enable row level security;
revoke all on public.model_verifications from anon, authenticated, public, service_role;
grant select, insert, update on public.model_verifications to service_role;
notify pgrst, 'reload schema';
commit;
