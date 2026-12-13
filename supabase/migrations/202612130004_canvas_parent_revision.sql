-- Pages and designs have independent optimistic revisions. The editor touches
-- the design explicitly after saving pages; the legacy trigger made that save
-- conflict with its own preceding page write (and invalidated create receipts).
begin;
drop trigger if exists canvas_pages_touch_design on public.canvas_pages;
commit;
