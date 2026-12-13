-- A provider may return several images for one requested variant. The stable
-- output ID is unique; the display/request variant is deliberately not unique.
begin;
alter table public.generation_save_outputs drop constraint if exists generation_save_outputs_batch_id_variant_key;
commit;
