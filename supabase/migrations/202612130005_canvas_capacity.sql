-- Bounded canvas JSON capacity supports the verified 500-layer editor fixture.
-- Keep in sync with src/lib/canvas/limits.ts; bytes, not character count.
begin;
alter table public.canvas_designs drop constraint if exists canvas_designs_canvas_json_size;
alter table public.canvas_designs add constraint canvas_designs_canvas_json_size check (octet_length(canvas_json) <= 2097152);
alter table public.canvas_pages drop constraint if exists canvas_pages_canvas_json_size;
alter table public.canvas_pages add constraint canvas_pages_canvas_json_size check (octet_length(canvas_json) <= 2097152);
alter table public.canvas_templates drop constraint if exists canvas_templates_canvas_json_size;
alter table public.canvas_templates add constraint canvas_templates_canvas_json_size check (octet_length(canvas_json) <= 2097152);
commit;
