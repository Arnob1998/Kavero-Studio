-- Kavero Supabase schema for Auth-owned users, provider keys, and user templates.
-- Run this in the Supabase SQL editor after enabling Auth, Database, and Vault.

create extension if not exists "pgcrypto";
create extension if not exists "supabase_vault" with schema "vault";

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_metadata (
  user_id uuid primary key references auth.users(id) on delete cascade,
  plan text not null default 'free' check (plan in ('free', 'premium')),
  onboarding_complete boolean not null default false,
  preferences jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.user_metadata
  add column if not exists plan text not null default 'free' check (plan in ('free', 'premium'));

create table if not exists public.user_secret_refs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  secret_name text not null,
  vault_secret_id uuid not null,
  provider text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, secret_name)
);

create table if not exists public.user_provider_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider_id text not null,
  provider_label text not null,
  key_hint text,
  vault_secret_id uuid not null,
  status text not null default 'active' check (status in ('active', 'disabled')),
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, provider_id)
);

create table if not exists public.user_drive_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null default 'google-drive',
  google_email text,
  folder_id text not null,
  folder_name text not null default 'Kavero Generated Images',
  scope text not null default 'https://www.googleapis.com/auth/drive.file',
  vault_secret_id uuid not null,
  status text not null default 'active' check (status in ('active', 'revoked', 'reconnect_required')),
  folder_status text not null default 'available' check (folder_status in ('available', 'missing', 'unknown')),
  connected_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, provider)
);

create table if not exists public.prompt_templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  prompt text not null,
  thumbnail_icon jsonb,
  reference_images jsonb not null default '[]'::jsonb,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint prompt_templates_name_length check (char_length(trim(name)) between 1 and 80),
  constraint prompt_templates_prompt_length check (char_length(trim(prompt)) between 1 and 12000),
  constraint prompt_templates_thumbnail_icon_object check (thumbnail_icon is null or jsonb_typeof(thumbnail_icon) = 'object'),
  constraint prompt_templates_reference_images_array check (jsonb_typeof(reference_images) = 'array')
);

create table if not exists public.generation_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  prompt text not null,
  model_id text not null,
  model_label text not null,
  settings jsonb not null default '{}'::jsonb,
  generated_text text,
  reference_images jsonb not null default '[]'::jsonb,
  storage_provider text not null default 'google-drive',
  created_at timestamptz not null default now(),
  constraint generation_runs_prompt_length check (char_length(trim(prompt)) between 1 and 12000),
  constraint generation_runs_settings_object check (jsonb_typeof(settings) = 'object'),
  constraint generation_runs_reference_images_array check (jsonb_typeof(reference_images) = 'array')
);

create table if not exists public.sequence_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  version integer not null default 1,
  record jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sequence_runs_version_positive check (version > 0),
  constraint sequence_runs_record_object check (jsonb_typeof(record) = 'object')
);

create table if not exists public.canvas_designs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null default 'Untitled Design',
  canvas_json text not null default '{}',
  width integer not null default 1080,
  height integer not null default 1080,
  thumbnail_url text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint canvas_designs_name_length check (char_length(trim(name)) between 1 and 120),
  constraint canvas_designs_canvas_json_size check (octet_length(canvas_json) <= 2097152),
  constraint canvas_designs_no_embedded_assets check (canvas_json !~* 'data:(image|video|audio|application)/[^;,]+;base64,'),
  constraint canvas_designs_dimensions check (width between 100 and 8000 and height between 100 and 8000),
  constraint canvas_designs_metadata_object check (jsonb_typeof(metadata) = 'object')
);

create table if not exists public.canvas_pages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  design_id uuid not null references public.canvas_designs(id) on delete cascade,
  title text not null default 'Page 1',
  canvas_json text not null default '{}',
  sort_order integer not null default 0,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint canvas_pages_title_length check (char_length(trim(title)) between 1 and 80),
  constraint canvas_pages_canvas_json_size check (octet_length(canvas_json) <= 2097152),
  constraint canvas_pages_no_embedded_assets check (canvas_json !~* 'data:(image|video|audio|application)/[^;,]+;base64,'),
  constraint canvas_pages_sort_order check (sort_order >= 0),
  constraint canvas_pages_metadata_object check (jsonb_typeof(metadata) = 'object')
);

do $$
begin
  alter table public.canvas_designs
    drop constraint if exists canvas_designs_no_embedded_assets;

  alter table public.canvas_designs
    add constraint canvas_designs_no_embedded_assets
    check (canvas_json !~* 'data:(image|video|audio|application)/[^;,]+;base64,');

  alter table public.canvas_pages
    drop constraint if exists canvas_pages_no_embedded_assets;

  alter table public.canvas_pages
    add constraint canvas_pages_no_embedded_assets
    check (canvas_json !~* 'data:(image|video|audio|application)/[^;,]+;base64,');
end;
$$;

create table if not exists public.canvas_assets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  storage_provider text not null default 'google-drive',
  bucket text not null default 'google-drive',
  storage_path text not null,
  original_name text not null,
  content_type text not null,
  size_bytes integer not null,
  public_url text not null,
  drive_file_id text,
  drive_file_name text,
  drive_web_view_link text,
  drive_status text not null default 'available',
  storage_kind text,
  storage_status text,
  storage_ref jsonb,
  storage_metadata jsonb not null default '{}'::jsonb,
  storage_external_id text,
  storage_external_url text,
  metadata jsonb not null default '{}'::jsonb,
  last_used_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint canvas_assets_storage_provider_check check (storage_provider in ('supabase-storage', 'google-drive', 'kavero-managed')),
  constraint canvas_assets_bucket_check check (bucket in ('canvas-assets', 'google-drive', 'kavero-canvas-assets')),
  constraint canvas_assets_content_type check (content_type in ('image/png', 'image/jpeg', 'image/webp')),
  constraint canvas_assets_drive_status_check check (drive_status in ('available', 'missing', 'unknown')),
  constraint canvas_assets_storage_kind_check check (storage_kind is null or storage_kind in ('managed', 'connected')),
  constraint canvas_assets_storage_status_check check (storage_status is null or storage_status in ('available', 'missing', 'unknown', 'reconnect_required', 'unavailable')),
  constraint canvas_assets_storage_ref_object check (storage_ref is null or jsonb_typeof(storage_ref) = 'object'),
  constraint canvas_assets_storage_metadata_object check (jsonb_typeof(storage_metadata) = 'object'),
  constraint canvas_assets_size_check check (size_bytes > 0 and size_bytes <= 10485760),
  constraint canvas_assets_metadata_object check (jsonb_typeof(metadata) = 'object'),
  unique (bucket, storage_path)
);

create table if not exists public.canvas_templates (
  id text primary key,
  name text not null,
  category text not null,
  canvas_json text not null,
  width integer not null,
  height integer not null,
  thumbnail_url text,
  metadata jsonb not null default '{}'::jsonb,
  sort_order integer not null default 0,
  constraint canvas_templates_canvas_json_size check (octet_length(canvas_json) <= 2097152),
  constraint canvas_templates_no_embedded_assets check (canvas_json !~* 'data:(image|video|audio|application)/[^;,]+;base64,'),
  constraint canvas_templates_dimensions check (width between 100 and 8000 and height between 100 and 8000),
  constraint canvas_templates_metadata_object check (jsonb_typeof(metadata) = 'object')
);

alter table public.canvas_designs
  add column if not exists metadata jsonb not null default '{}'::jsonb;

alter table public.prompt_templates
  add column if not exists thumbnail_icon jsonb;

alter table public.prompt_templates
  drop column if exists thumbnail_url;

alter table public.canvas_pages
  add column if not exists metadata jsonb not null default '{}'::jsonb;

alter table public.canvas_assets
  add column if not exists metadata jsonb not null default '{}'::jsonb;

alter table public.canvas_templates
  add column if not exists metadata jsonb not null default '{}'::jsonb;

do $$
begin
  alter table public.canvas_designs
    drop constraint if exists canvas_designs_metadata_object;
  alter table public.canvas_designs
    add constraint canvas_designs_metadata_object
    check (jsonb_typeof(metadata) = 'object');

  alter table public.prompt_templates
    drop constraint if exists prompt_templates_thumbnail_icon_object;
  alter table public.prompt_templates
    add constraint prompt_templates_thumbnail_icon_object
    check (thumbnail_icon is null or jsonb_typeof(thumbnail_icon) = 'object');

  alter table public.canvas_pages
    drop constraint if exists canvas_pages_metadata_object;
  alter table public.canvas_pages
    add constraint canvas_pages_metadata_object
    check (jsonb_typeof(metadata) = 'object');

  alter table public.canvas_assets
    drop constraint if exists canvas_assets_metadata_object;
  alter table public.canvas_assets
    add constraint canvas_assets_metadata_object
    check (jsonb_typeof(metadata) = 'object');

  alter table public.canvas_templates
    drop constraint if exists canvas_templates_canvas_json_size;
  alter table public.canvas_templates
    add constraint canvas_templates_canvas_json_size
    check (octet_length(canvas_json) <= 2097152);

  alter table public.canvas_templates
    drop constraint if exists canvas_templates_no_embedded_assets;
  alter table public.canvas_templates
    add constraint canvas_templates_no_embedded_assets
    check (canvas_json !~* 'data:(image|video|audio|application)/[^;,]+;base64,');

  alter table public.canvas_templates
    drop constraint if exists canvas_templates_dimensions;
  alter table public.canvas_templates
    add constraint canvas_templates_dimensions
    check (width between 100 and 8000 and height between 100 and 8000);

  alter table public.canvas_templates
    drop constraint if exists canvas_templates_metadata_object;
  alter table public.canvas_templates
    add constraint canvas_templates_metadata_object
    check (jsonb_typeof(metadata) = 'object');
end;
$$;

create table if not exists public.generated_images (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  generation_id uuid not null references public.generation_runs(id) on delete cascade,
  variant integer not null default 1,
  mime_type text not null default 'image/png',
  drive_file_id text,
  drive_file_name text,
  drive_web_view_link text,
  drive_metadata_file_id text,
  drive_status text not null default 'available' check (drive_status in ('available', 'missing', 'unknown')),
  storage_provider text,
  storage_kind text,
  storage_status text,
  storage_ref jsonb,
  metadata_storage_ref jsonb,
  storage_metadata jsonb not null default '{}'::jsonb,
  storage_external_id text,
  storage_external_url text,
  constraint generated_images_storage_kind_check check (storage_kind is null or storage_kind in ('managed', 'connected')),
  constraint generated_images_storage_status_check check (storage_status is null or storage_status in ('available', 'missing', 'unknown', 'reconnect_required', 'unavailable')),
  constraint generated_images_storage_ref_object check (storage_ref is null or jsonb_typeof(storage_ref) = 'object'),
  constraint generated_images_metadata_storage_ref_object check (metadata_storage_ref is null or jsonb_typeof(metadata_storage_ref) = 'object'),
  constraint generated_images_storage_metadata_object check (jsonb_typeof(storage_metadata) = 'object'),
  constraint generated_images_storage_target_check check (storage_ref is not null or drive_file_id is not null),
  created_at timestamptz not null default now()
);

alter table public.generation_runs
  add column if not exists generated_text text;

alter table public.user_drive_connections
  add column if not exists folder_status text not null default 'available' check (folder_status in ('available', 'missing', 'unknown'));

alter table public.user_drive_connections
  add column if not exists canvas_folder_id text,
  add column if not exists canvas_folder_name text not null default 'Kavero Canvas Assets',
  add column if not exists canvas_folder_status text not null default 'unknown' check (canvas_folder_status in ('available', 'missing', 'unknown'));

do $$
begin
  alter table public.user_drive_connections
    drop constraint if exists user_drive_connections_status_check;

  alter table public.user_drive_connections
    add constraint user_drive_connections_status_check
    check (status in ('active', 'revoked', 'reconnect_required'));
end;
$$;

alter table public.generated_images
  add column if not exists drive_status text not null default 'available' check (drive_status in ('available', 'missing', 'unknown'));

alter table public.generated_images
  add column if not exists storage_provider text,
  add column if not exists storage_kind text,
  add column if not exists storage_status text,
  add column if not exists storage_ref jsonb,
  add column if not exists metadata_storage_ref jsonb,
  add column if not exists storage_metadata jsonb not null default '{}'::jsonb,
  add column if not exists storage_external_id text,
  add column if not exists storage_external_url text;

alter table public.generated_images
  alter column drive_file_id drop not null,
  alter column drive_file_name drop not null;

do $$
begin
  alter table public.generated_images
    drop constraint if exists generated_images_storage_kind_check;

  alter table public.generated_images
    add constraint generated_images_storage_kind_check
    check (storage_kind is null or storage_kind in ('managed', 'connected'));

  alter table public.generated_images
    drop constraint if exists generated_images_storage_status_check;

  alter table public.generated_images
    add constraint generated_images_storage_status_check
    check (storage_status is null or storage_status in ('available', 'missing', 'unknown', 'reconnect_required', 'unavailable'));

  alter table public.generated_images
    drop constraint if exists generated_images_storage_ref_object;

  alter table public.generated_images
    add constraint generated_images_storage_ref_object
    check (storage_ref is null or jsonb_typeof(storage_ref) = 'object');

  alter table public.generated_images
    drop constraint if exists generated_images_metadata_storage_ref_object;

  alter table public.generated_images
    add constraint generated_images_metadata_storage_ref_object
    check (metadata_storage_ref is null or jsonb_typeof(metadata_storage_ref) = 'object');

  alter table public.generated_images
    drop constraint if exists generated_images_storage_metadata_object;

  alter table public.generated_images
    add constraint generated_images_storage_metadata_object
    check (jsonb_typeof(storage_metadata) = 'object');

  alter table public.generated_images
    drop constraint if exists generated_images_storage_target_check;

  alter table public.generated_images
    add constraint generated_images_storage_target_check
    check (storage_ref is not null or drive_file_id is not null);
end;
$$;

alter table public.generated_images
  add column if not exists generation_id uuid not null default gen_random_uuid();

alter table public.canvas_designs
  add column if not exists user_id uuid references auth.users(id) on delete cascade,
  add column if not exists canvas_json text not null default '{}',
  add column if not exists width integer not null default 1080,
  add column if not exists height integer not null default 1080,
  add column if not exists thumbnail_url text,
  add column if not exists updated_at timestamptz not null default now();

alter table public.canvas_pages
  add column if not exists user_id uuid references auth.users(id) on delete cascade,
  add column if not exists updated_at timestamptz not null default now();

alter table public.canvas_assets
  add column if not exists storage_provider text not null default 'google-drive',
  add column if not exists drive_file_id text,
  add column if not exists drive_file_name text,
  add column if not exists drive_web_view_link text,
  add column if not exists drive_status text not null default 'available',
  add column if not exists storage_kind text,
  add column if not exists storage_status text,
  add column if not exists storage_ref jsonb,
  add column if not exists storage_metadata jsonb not null default '{}'::jsonb,
  add column if not exists storage_external_id text,
  add column if not exists storage_external_url text;

alter table public.canvas_assets
  alter column storage_provider set default 'google-drive',
  alter column bucket set default 'google-drive';

do $$
begin
  alter table public.canvas_assets
    drop constraint if exists canvas_assets_bucket_check;

  alter table public.canvas_assets
    add constraint canvas_assets_bucket_check
    check (bucket in ('canvas-assets', 'google-drive', 'kavero-canvas-assets'));

  alter table public.canvas_assets
    drop constraint if exists canvas_assets_storage_provider_check;

  alter table public.canvas_assets
    add constraint canvas_assets_storage_provider_check
    check (storage_provider in ('supabase-storage', 'google-drive', 'kavero-managed'));

  alter table public.canvas_assets
    drop constraint if exists canvas_assets_drive_status_check;

  alter table public.canvas_assets
    add constraint canvas_assets_drive_status_check
    check (drive_status in ('available', 'missing', 'unknown'));

  alter table public.canvas_assets
    drop constraint if exists canvas_assets_storage_kind_check;

  alter table public.canvas_assets
    add constraint canvas_assets_storage_kind_check
    check (storage_kind is null or storage_kind in ('managed', 'connected'));

  alter table public.canvas_assets
    drop constraint if exists canvas_assets_storage_status_check;

  alter table public.canvas_assets
    add constraint canvas_assets_storage_status_check
    check (storage_status is null or storage_status in ('available', 'missing', 'unknown', 'reconnect_required', 'unavailable'));

  alter table public.canvas_assets
    drop constraint if exists canvas_assets_storage_ref_object;

  alter table public.canvas_assets
    add constraint canvas_assets_storage_ref_object
    check (storage_ref is null or jsonb_typeof(storage_ref) = 'object');

  alter table public.canvas_assets
    drop constraint if exists canvas_assets_storage_metadata_object;

  alter table public.canvas_assets
    add constraint canvas_assets_storage_metadata_object
    check (jsonb_typeof(storage_metadata) = 'object');

  alter table public.canvas_assets
    drop constraint if exists canvas_assets_content_type;

  alter table public.canvas_assets
    add constraint canvas_assets_content_type
    check (content_type in ('image/png', 'image/jpeg', 'image/webp'));

  alter table public.canvas_assets
    drop constraint if exists canvas_assets_size_check;

  alter table public.canvas_assets
    add constraint canvas_assets_size_check
    check (size_bytes > 0 and size_bytes <= 10485760);
end;
$$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'canvas-assets',
  'canvas-assets',
  false,
  1048576,
  array['image/png', 'image/jpeg', 'image/webp']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

insert into public.canvas_templates (id, name, category, canvas_json, width, height, sort_order) values
('quote-card', 'Quote Card', 'linkedin', '{"version":"6.0.0","objects":[{"type":"rect","left":0,"top":0,"width":1080,"height":1080,"fill":"#1a1a2e"},{"type":"textbox","left":80,"top":300,"width":920,"text":"Your inspiring quote goes here","fontSize":48,"fontFamily":"Playfair Display","fontWeight":"700","fill":"#ffffff","textAlign":"center"},{"type":"textbox","left":80,"top":900,"width":920,"text":"- Author Name","fontSize":24,"fontFamily":"Inter","fontWeight":"500","fill":"#a0a0b0","textAlign":"center"}]}', 1080, 1080, 1),
('stats-highlight', 'Stats Highlight', 'linkedin', '{"version":"6.0.0","objects":[{"type":"rect","left":0,"top":0,"width":1080,"height":1080,"fill":"#0f172a"},{"type":"textbox","left":80,"top":200,"width":920,"text":"87%","fontSize":120,"fontFamily":"Montserrat","fontWeight":"900","fill":"#3b82f6","textAlign":"center"},{"type":"textbox","left":80,"top":400,"width":920,"text":"of professionals agree that AI\nwill transform their industry","fontSize":36,"fontFamily":"Inter","fontWeight":"500","fill":"#e2e8f0","textAlign":"center"},{"type":"textbox","left":80,"top":900,"width":920,"text":"Source: Industry Report 2026","fontSize":18,"fontFamily":"Inter","fontWeight":"400","fill":"#64748b","textAlign":"center"}]}', 1080, 1080, 2),
('announcement', 'Announcement', 'linkedin', '{"version":"6.0.0","objects":[{"type":"rect","left":0,"top":0,"width":1200,"height":627,"fill":"#ffffff"},{"type":"rect","left":0,"top":0,"width":8,"height":627,"fill":"#2563eb"},{"type":"textbox","left":60,"top":80,"width":400,"text":"NEW","fontSize":16,"fontFamily":"Montserrat","fontWeight":"800","fill":"#2563eb","letterSpacing":4},{"type":"textbox","left":60,"top":120,"width":1080,"text":"We are excited to announce\nsomething big","fontSize":48,"fontFamily":"Montserrat","fontWeight":"700","fill":"#0f172a"},{"type":"textbox","left":60,"top":500,"width":1080,"text":"Learn more at yourcompany.com","fontSize":20,"fontFamily":"Inter","fontWeight":"500","fill":"#64748b"}]}', 1200, 627, 3),
('tips-list', 'Tips List', 'linkedin', '{"version":"6.0.0","objects":[{"type":"rect","left":0,"top":0,"width":1080,"height":1080,"fill":"#fafaf9"},{"type":"textbox","left":80,"top":80,"width":920,"text":"5 Tips for Better\nProductivity","fontSize":44,"fontFamily":"Montserrat","fontWeight":"800","fill":"#1c1917"},{"type":"textbox","left":80,"top":280,"width":920,"text":"1. Start with the hardest task\n\n2. Time-block your calendar\n\n3. Limit notifications\n\n4. Take regular breaks\n\n5. Review and reflect daily","fontSize":28,"fontFamily":"Inter","fontWeight":"400","fill":"#44403c","lineHeight":1.6}]}', 1080, 1080, 4),
('profile-card', 'Profile Card', 'linkedin', '{"version":"6.0.0","objects":[{"type":"rect","left":0,"top":0,"width":1080,"height":1080,"fill":"#18181b"},{"type":"circle","left":440,"top":180,"radius":100,"fill":"#3f3f46"},{"type":"textbox","left":80,"top":420,"width":920,"text":"Jane Smith","fontSize":40,"fontFamily":"Montserrat","fontWeight":"700","fill":"#fafafa","textAlign":"center"},{"type":"textbox","left":80,"top":490,"width":920,"text":"Product Designer @ TechCo","fontSize":22,"fontFamily":"Inter","fontWeight":"400","fill":"#a1a1aa","textAlign":"center"},{"type":"textbox","left":140,"top":600,"width":800,"text":"Passionate about creating intuitive user experiences that make complex tools feel simple.","fontSize":20,"fontFamily":"Inter","fontWeight":"400","fill":"#d4d4d8","textAlign":"center"}]}', 1080, 1080, 5),
('minimal-text', 'Minimal Text', 'linkedin', '{"version":"6.0.0","objects":[{"type":"rect","left":0,"top":0,"width":1080,"height":1080,"fill":"#f8fafc"},{"type":"textbox","left":120,"top":380,"width":840,"text":"Less is more.","fontSize":64,"fontFamily":"Playfair Display","fontWeight":"600","fill":"#0f172a","textAlign":"center"},{"type":"textbox","left":120,"top":520,"width":840,"text":"Sometimes the simplest message\nhas the biggest impact.","fontSize":22,"fontFamily":"Inter","fontWeight":"400","fill":"#64748b","textAlign":"center"}]}', 1080, 1080, 6)
on conflict (id) do update set
  name = excluded.name,
  category = excluded.category,
  canvas_json = excluded.canvas_json,
  width = excluded.width,
  height = excluded.height,
  sort_order = excluded.sort_order;

do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'generated_images'
      and column_name = 'prompt'
  ) then
    insert into public.generation_runs (
      id,
      user_id,
      prompt,
      model_id,
      model_label,
      settings,
      generated_text,
      reference_images,
      storage_provider,
      created_at
    )
    select
      image.generation_id,
      image.user_id,
      max(image.prompt),
      max(image.model_id),
      max(image.model_label),
      coalesce((array_agg(image.settings order by image.created_at asc))[1], '{}'::jsonb),
      nullif(string_agg(distinct image.generated_text, E'\n\n'), ''),
      coalesce((array_agg(image.reference_images order by image.created_at asc))[1], '[]'::jsonb),
      coalesce(max(image.storage_provider), 'google-drive'),
      min(image.created_at)
    from public.generated_images image
    where not exists (
      select 1
      from public.generation_runs run
      where run.id = image.generation_id
    )
    group by image.generation_id, image.user_id;

    alter table public.generated_images
      drop column if exists prompt,
      drop column if exists model_id,
      drop column if exists model_label,
      drop column if exists settings,
      drop column if exists generated_text,
      drop column if exists reference_images,
      drop column if exists storage_provider;
  end if;
end;
$$;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'generated_images_generation_id_fkey'
      and conrelid = 'public.generated_images'::regclass
  ) then
    alter table public.generated_images
      add constraint generated_images_generation_id_fkey
      foreign key (generation_id)
      references public.generation_runs(id)
      on delete cascade;
  end if;
end;
$$;

alter table public.profiles enable row level security;
alter table public.user_metadata enable row level security;
alter table public.user_secret_refs enable row level security;
alter table public.user_provider_keys enable row level security;
alter table public.user_drive_connections enable row level security;
alter table public.prompt_templates enable row level security;
alter table public.canvas_designs enable row level security;
alter table public.canvas_pages enable row level security;
alter table public.canvas_assets enable row level security;
alter table public.canvas_templates enable row level security;
alter table public.generation_runs enable row level security;
alter table public.generated_images enable row level security;
alter table public.sequence_runs enable row level security;

grant usage on schema public to anon, authenticated, service_role;

grant select, insert, update on public.profiles to authenticated, service_role;
grant select, insert, update on public.user_metadata to authenticated, service_role;
grant select, insert, delete on public.user_secret_refs to authenticated, service_role;
grant select, insert, update, delete on public.user_provider_keys to service_role;
grant select on public.user_drive_connections to authenticated;
grant select, insert, update, delete on public.user_drive_connections to service_role;
grant select, insert, update, delete on public.prompt_templates to authenticated, service_role;
grant select, insert, update, delete on public.canvas_designs to authenticated, service_role;
grant select, insert, update, delete on public.canvas_pages to authenticated, service_role;
grant select, insert, update, delete on public.canvas_assets to authenticated, service_role;
grant select on public.canvas_templates to anon, authenticated, service_role;
grant select, insert, update, delete on public.generation_runs to authenticated, service_role;
grant select, insert, update, delete on public.generated_images to authenticated, service_role;
grant select, insert, update, delete on public.sequence_runs to authenticated, service_role;
revoke all on vault.decrypted_secrets from anon;
revoke all on vault.decrypted_secrets from authenticated;
revoke all on vault.decrypted_secrets from service_role;

create index if not exists idx_user_provider_keys_user
  on public.user_provider_keys (user_id);

create index if not exists idx_user_drive_connections_user
  on public.user_drive_connections (user_id, provider, status);

create index if not exists idx_prompt_templates_user_sort
  on public.prompt_templates (user_id, sort_order, created_at desc);

create index if not exists idx_canvas_designs_user_updated
  on public.canvas_designs (user_id, updated_at desc);

create index if not exists idx_canvas_pages_design_sort
  on public.canvas_pages (user_id, design_id, sort_order);

create index if not exists idx_canvas_assets_user_created
  on public.canvas_assets (user_id, created_at desc);

create index if not exists idx_canvas_assets_user_last_used
  on public.canvas_assets (user_id, last_used_at);

create index if not exists idx_canvas_templates_sort
  on public.canvas_templates (sort_order);

create index if not exists idx_generation_runs_user_created
  on public.generation_runs (user_id, created_at desc);

create index if not exists idx_sequence_runs_user_updated
  on public.sequence_runs (user_id, updated_at desc);

create index if not exists idx_generated_images_user_created
  on public.generated_images (user_id, created_at desc);

create index if not exists idx_generated_images_user_generation
  on public.generated_images (user_id, generation_id, created_at desc);

drop policy if exists "Profiles are viewable by owner" on public.profiles;
create policy "Profiles are viewable by owner"
  on public.profiles for select
  using ((select auth.uid()) = id);

drop policy if exists "Profiles are updatable by owner" on public.profiles;
create policy "Profiles are updatable by owner"
  on public.profiles for update
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

drop policy if exists "Metadata is viewable by owner" on public.user_metadata;
create policy "Metadata is viewable by owner"
  on public.user_metadata for select
  using ((select auth.uid()) = user_id);

drop policy if exists "Metadata is insertable by owner" on public.user_metadata;
create policy "Metadata is insertable by owner"
  on public.user_metadata for insert
  with check ((select auth.uid()) = user_id);

drop policy if exists "Metadata is updatable by owner" on public.user_metadata;
create policy "Metadata is updatable by owner"
  on public.user_metadata for update
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Secret references are viewable by owner" on public.user_secret_refs;
create policy "Secret references are viewable by owner"
  on public.user_secret_refs for select
  using ((select auth.uid()) = user_id);

drop policy if exists "Secret references are insertable by owner" on public.user_secret_refs;
create policy "Secret references are insertable by owner"
  on public.user_secret_refs for insert
  with check ((select auth.uid()) = user_id);

drop policy if exists "Secret references are deletable by owner" on public.user_secret_refs;
create policy "Secret references are deletable by owner"
  on public.user_secret_refs for delete
  using ((select auth.uid()) = user_id);

drop policy if exists "Provider keys are viewable by owner" on public.user_provider_keys;
create policy "Provider keys are viewable by owner"
  on public.user_provider_keys for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Drive connections are viewable by owner" on public.user_drive_connections;
create policy "Drive connections are viewable by owner"
  on public.user_drive_connections for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Prompt templates are viewable by owner" on public.prompt_templates;
create policy "Prompt templates are viewable by owner"
  on public.prompt_templates for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Prompt templates are insertable by owner" on public.prompt_templates;
create policy "Prompt templates are insertable by owner"
  on public.prompt_templates for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Prompt templates are updatable by owner" on public.prompt_templates;
create policy "Prompt templates are updatable by owner"
  on public.prompt_templates for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Prompt templates are deletable by owner" on public.prompt_templates;
create policy "Prompt templates are deletable by owner"
  on public.prompt_templates for delete
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Canvas designs are viewable by owner" on public.canvas_designs;
create policy "Canvas designs are viewable by owner"
  on public.canvas_designs for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Canvas designs are insertable by owner" on public.canvas_designs;
create policy "Canvas designs are insertable by owner"
  on public.canvas_designs for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Canvas designs are updatable by owner" on public.canvas_designs;
create policy "Canvas designs are updatable by owner"
  on public.canvas_designs for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Canvas designs are deletable by owner" on public.canvas_designs;
create policy "Canvas designs are deletable by owner"
  on public.canvas_designs for delete
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Canvas pages are viewable by owner" on public.canvas_pages;
create policy "Canvas pages are viewable by owner"
  on public.canvas_pages for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Canvas pages are insertable by owner" on public.canvas_pages;
create policy "Canvas pages are insertable by owner"
  on public.canvas_pages for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Canvas pages are updatable by owner" on public.canvas_pages;
create policy "Canvas pages are updatable by owner"
  on public.canvas_pages for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Canvas pages are deletable by owner" on public.canvas_pages;
create policy "Canvas pages are deletable by owner"
  on public.canvas_pages for delete
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Canvas assets are viewable by owner" on public.canvas_assets;
create policy "Canvas assets are viewable by owner"
  on public.canvas_assets for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Canvas assets are insertable by owner" on public.canvas_assets;
create policy "Canvas assets are insertable by owner"
  on public.canvas_assets for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Canvas assets are updatable by owner" on public.canvas_assets;
create policy "Canvas assets are updatable by owner"
  on public.canvas_assets for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Canvas assets are deletable by owner" on public.canvas_assets;
create policy "Canvas assets are deletable by owner"
  on public.canvas_assets for delete
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Canvas templates are public" on public.canvas_templates;
create policy "Canvas templates are public"
  on public.canvas_templates for select
  using (true);

drop policy if exists "Canvas assets are publicly readable" on storage.objects;
create policy "Canvas assets are publicly readable"
  on storage.objects for select
  using (bucket_id = 'canvas-assets');

drop policy if exists "Generated images are viewable by owner" on public.generated_images;
create policy "Generated images are viewable by owner"
  on public.generated_images for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Generation runs are viewable by owner" on public.generation_runs;
create policy "Generation runs are viewable by owner"
  on public.generation_runs for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Generated images are insertable by owner" on public.generated_images;
create policy "Generated images are insertable by owner"
  on public.generated_images for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Generation runs are insertable by owner" on public.generation_runs;
create policy "Generation runs are insertable by owner"
  on public.generation_runs for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Generated images are deletable by owner" on public.generated_images;
create policy "Generated images are deletable by owner"
  on public.generated_images for delete
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Generated images are updatable by owner" on public.generated_images;
create policy "Generated images are updatable by owner"
  on public.generated_images for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Generation runs are deletable by owner" on public.generation_runs;
create policy "Generation runs are deletable by owner"
  on public.generation_runs for delete
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Sequence runs are viewable by owner" on public.sequence_runs;
create policy "Sequence runs are viewable by owner"
  on public.sequence_runs for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Sequence runs are insertable by owner" on public.sequence_runs;
create policy "Sequence runs are insertable by owner"
  on public.sequence_runs for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Sequence runs are updatable by owner" on public.sequence_runs;
create policy "Sequence runs are updatable by owner"
  on public.sequence_runs for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Sequence runs are deletable by owner" on public.sequence_runs;
create policy "Sequence runs are deletable by owner"
  on public.sequence_runs for delete
  to authenticated
  using ((select auth.uid()) = user_id);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists user_metadata_set_updated_at on public.user_metadata;
create trigger user_metadata_set_updated_at
  before update on public.user_metadata
  for each row execute function public.set_updated_at();

drop trigger if exists user_provider_keys_set_updated_at on public.user_provider_keys;
create trigger user_provider_keys_set_updated_at
  before update on public.user_provider_keys
  for each row execute function public.set_updated_at();

drop trigger if exists user_drive_connections_set_updated_at on public.user_drive_connections;
create trigger user_drive_connections_set_updated_at
  before update on public.user_drive_connections
  for each row execute function public.set_updated_at();

drop trigger if exists prompt_templates_set_updated_at on public.prompt_templates;
create trigger prompt_templates_set_updated_at
  before update on public.prompt_templates
  for each row execute function public.set_updated_at();

drop trigger if exists sequence_runs_set_updated_at on public.sequence_runs;
create trigger sequence_runs_set_updated_at
  before update on public.sequence_runs
  for each row execute function public.set_updated_at();

drop trigger if exists canvas_designs_set_updated_at on public.canvas_designs;
create trigger canvas_designs_set_updated_at
  before update on public.canvas_designs
  for each row execute function public.set_updated_at();

drop trigger if exists canvas_pages_set_updated_at on public.canvas_pages;
create trigger canvas_pages_set_updated_at
  before update on public.canvas_pages
  for each row execute function public.set_updated_at();

create or replace function public.touch_canvas_design_from_page()
returns trigger
language plpgsql
as $$
begin
  update public.canvas_designs
  set updated_at = now()
  where id = coalesce(new.design_id, old.design_id);

  if tg_op = 'DELETE' then
    return old;
  end if;

  return new;
end;
$$;

drop trigger if exists canvas_pages_touch_design on public.canvas_pages;
-- Page revisions are independent. The editor explicitly updates the parent
-- after page saves/operations, using its expected design revision.

create or replace function public.delete_canvas_asset_storage_object()
returns trigger
language plpgsql
security definer
set search_path = public, storage
as $$
begin
  if old.storage_provider <> 'supabase-storage' or old.bucket <> 'canvas-assets' then
    return old;
  end if;

  delete from storage.objects
  where bucket_id = old.bucket
    and name = old.storage_path;

  return old;
end;
$$;

drop trigger if exists canvas_assets_delete_storage_object on public.canvas_assets;
create trigger canvas_assets_delete_storage_object
  after delete on public.canvas_assets
  for each row execute function public.delete_canvas_asset_storage_object();

drop trigger if exists canvas_assets_limit on public.canvas_assets;
drop function if exists public.enforce_canvas_asset_limit();

create or replace function public.shift_canvas_pages_after(
  p_design_id uuid,
  p_user_id uuid,
  p_after_sort_order integer
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.canvas_pages
  set sort_order = sort_order + 1,
      updated_at = now()
  where design_id = p_design_id
    and user_id = p_user_id
    and sort_order > p_after_sort_order;
end;
$$;

revoke all on function public.shift_canvas_pages_after(uuid, uuid, integer) from public;
revoke all on function public.shift_canvas_pages_after(uuid, uuid, integer) from anon;
revoke all on function public.shift_canvas_pages_after(uuid, uuid, integer) from authenticated;
grant execute on function public.shift_canvas_pages_after(uuid, uuid, integer) to service_role;

create or replace function public.delete_canvas_data_for_user(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.canvas_assets
  where user_id = p_user_id;

  delete from public.canvas_designs
  where user_id = p_user_id;
end;
$$;

revoke all on function public.delete_canvas_data_for_user(uuid) from public;
revoke all on function public.delete_canvas_data_for_user(uuid) from anon;
revoke all on function public.delete_canvas_data_for_user(uuid) from authenticated;
grant execute on function public.delete_canvas_data_for_user(uuid) to service_role;

create or replace function public.delete_stale_canvas_assets(p_older_than interval default interval '90 days')
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  deleted_count integer;
begin
  delete from public.canvas_assets
  where last_used_at < now() - p_older_than;

  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;

revoke all on function public.delete_stale_canvas_assets(interval) from public;
revoke all on function public.delete_stale_canvas_assets(interval) from anon;
revoke all on function public.delete_stale_canvas_assets(interval) from authenticated;
grant execute on function public.delete_stale_canvas_assets(interval) to service_role;

drop function if exists public.delete_inactive_free_canvas_data(interval);

drop trigger if exists prompt_templates_limit on public.prompt_templates;
drop function if exists public.enforce_prompt_template_limit();

create or replace function public.upsert_provider_key(
  p_user_id uuid,
  p_provider_id text,
  p_secret text,
  p_key_hint text default null
)
returns public.user_provider_keys
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  existing_key public.user_provider_keys;
  next_secret_id uuid;
  next_provider_label text;
  next_secret_name text;
  next_secret_description text;
  credentials_json jsonb;
  saved_key public.user_provider_keys;
begin
  if p_user_id is null then
    raise exception 'User is required';
  end if;

  if p_provider_id is null or p_provider_id not in (
    'google-gemini',
    'openai',
    'groq',
    'azure-openai',
    'azure-openai-image',
    'openai-compatible'
  ) then
    raise exception 'Provider is not available yet';
  end if;

  if p_secret is null or char_length(trim(p_secret)) = 0 then
    raise exception 'Provider credentials are required';
  end if;

  if p_provider_id in ('google-gemini', 'openai', 'groq')
    and char_length(trim(p_secret)) < 20 then
    raise exception 'API key is too short';
  end if;

  if p_provider_id in ('azure-openai', 'azure-openai-image', 'openai-compatible') then
    begin
      credentials_json := p_secret::jsonb;
    exception when others then
      raise exception 'Provider credentials must be valid JSON';
    end;

    if jsonb_typeof(credentials_json) <> 'object'
      or nullif(trim(credentials_json ->> 'apiBase'), '') is null then
      raise exception 'Provider API base is required';
    end if;

    if p_provider_id in ('azure-openai', 'azure-openai-image') and (
      nullif(trim(credentials_json ->> 'apiKey'), '') is null
      or char_length(trim(credentials_json ->> 'apiKey')) < 20
      or nullif(trim(credentials_json ->> 'apiVersion'), '') is null
    ) then
      raise exception 'Azure OpenAI credentials are incomplete';
    end if;

    if p_provider_id = 'openai-compatible'
      and credentials_json ? 'apiKey'
      and (
        nullif(trim(credentials_json ->> 'apiKey'), '') is null
        or char_length(trim(credentials_json ->> 'apiKey')) < 20
      ) then
      raise exception 'OpenAI-compatible API key is too short';
    end if;
  end if;

  next_provider_label := case p_provider_id
    when 'google-gemini' then 'Google Gemini'
    when 'openai' then 'OpenAI'
    when 'groq' then 'Groq'
    when 'azure-openai' then 'Azure OpenAI'
    when 'azure-openai-image' then 'Azure OpenAI (Image)'
    when 'openai-compatible' then 'OpenAI-compatible'
  end;
  next_secret_name := 'user:' || p_user_id::text || ':provider:' || p_provider_id;
  next_secret_description := next_provider_label || case
    when p_provider_id in ('azure-openai', 'azure-openai-image', 'openai-compatible') then ' credentials'
    else ' API key'
  end;

  select *
  into existing_key
  from public.user_provider_keys
  where user_id = p_user_id
    and provider_id = p_provider_id;

  if existing_key.id is null then
    select vault.create_secret(
      p_secret,
      next_secret_name,
      next_secret_description
    )
    into next_secret_id;
  else
    next_secret_id := existing_key.vault_secret_id;

    perform vault.update_secret(
      next_secret_id,
      p_secret,
      next_secret_name,
      next_secret_description
    );
  end if;

  insert into public.user_provider_keys (
    user_id,
    provider_id,
    provider_label,
    key_hint,
    vault_secret_id,
    status,
    last_checked_at
  )
  values (
    p_user_id,
    p_provider_id,
    next_provider_label,
    p_key_hint,
    next_secret_id,
    'active',
    now()
  )
  on conflict (user_id, provider_id) do update set
    provider_label = excluded.provider_label,
    key_hint = excluded.key_hint,
    vault_secret_id = excluded.vault_secret_id,
    status = 'active',
    last_checked_at = excluded.last_checked_at,
    updated_at = now()
  returning *
  into saved_key;

  return saved_key;
end;
$$;

revoke all on function public.upsert_provider_key(uuid, text, text, text) from public;
revoke all on function public.upsert_provider_key(uuid, text, text, text) from anon;
revoke all on function public.upsert_provider_key(uuid, text, text, text) from authenticated;
grant execute on function public.upsert_provider_key(uuid, text, text, text) to service_role;

create or replace function public.get_provider_key(
  p_user_id uuid,
  p_provider_id text
)
returns text
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  stored_secret text;
begin
  if p_user_id is null then
    raise exception 'User is required';
  end if;

  select decrypted.decrypted_secret
  into stored_secret
  from public.user_provider_keys provider_key
  join vault.decrypted_secrets decrypted
    on decrypted.id = provider_key.vault_secret_id
  where provider_key.user_id = p_user_id
    and provider_key.provider_id = p_provider_id
    and provider_key.status = 'active'
  limit 1;

  return stored_secret;
end;
$$;

revoke all on function public.get_provider_key(uuid, text) from public;
revoke all on function public.get_provider_key(uuid, text) from anon;
revoke all on function public.get_provider_key(uuid, text) from authenticated;
grant execute on function public.get_provider_key(uuid, text) to service_role;

create or replace function public.upsert_google_drive_connection(
  p_user_id uuid,
  p_refresh_token text,
  p_google_email text,
  p_folder_id text,
  p_folder_name text default 'Kavero Generated Images',
  p_scope text default 'https://www.googleapis.com/auth/drive.file'
)
returns public.user_drive_connections
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  existing_connection public.user_drive_connections;
  next_secret_id uuid;
  next_secret_name text;
  saved_connection public.user_drive_connections;
begin
  if p_user_id is null then
    raise exception 'User is required';
  end if;

  if p_refresh_token is null or char_length(trim(p_refresh_token)) < 20 then
    raise exception 'Refresh token is too short';
  end if;

  if p_folder_id is null or char_length(trim(p_folder_id)) < 3 then
    raise exception 'Google Drive folder is required';
  end if;

  next_secret_name := 'user:' || p_user_id::text || ':integration:google-drive';

  select *
  into existing_connection
  from public.user_drive_connections
  where user_id = p_user_id
    and provider = 'google-drive';

  if existing_connection.id is null then
    select vault.create_secret(
      p_refresh_token,
      next_secret_name,
      'Google Drive refresh token'
    )
    into next_secret_id;
  else
    next_secret_id := existing_connection.vault_secret_id;

    perform vault.update_secret(
      next_secret_id,
      p_refresh_token,
      next_secret_name,
      'Google Drive refresh token'
    );
  end if;

  insert into public.user_drive_connections (
    user_id,
    provider,
    google_email,
    folder_id,
    folder_name,
    scope,
    vault_secret_id,
    status,
    connected_at
  )
  values (
    p_user_id,
    'google-drive',
    p_google_email,
    p_folder_id,
    coalesce(nullif(trim(p_folder_name), ''), 'Kavero Generated Images'),
    coalesce(nullif(trim(p_scope), ''), 'https://www.googleapis.com/auth/drive.file'),
    next_secret_id,
    'active',
    now()
  )
  on conflict (user_id, provider) do update set
    google_email = excluded.google_email,
    folder_id = excluded.folder_id,
    folder_name = excluded.folder_name,
    scope = excluded.scope,
    vault_secret_id = excluded.vault_secret_id,
    status = 'active',
    connected_at = excluded.connected_at,
    updated_at = now()
  returning *
  into saved_connection;

  return saved_connection;
end;
$$;

revoke all on function public.upsert_google_drive_connection(uuid, text, text, text, text, text) from public;
revoke all on function public.upsert_google_drive_connection(uuid, text, text, text, text, text) from anon;
revoke all on function public.upsert_google_drive_connection(uuid, text, text, text, text, text) from authenticated;
grant execute on function public.upsert_google_drive_connection(uuid, text, text, text, text, text) to service_role;

create or replace function public.get_google_drive_refresh_token(
  p_user_id uuid
)
returns text
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  stored_secret text;
begin
  if p_user_id is null then
    raise exception 'User is required';
  end if;

  select decrypted.decrypted_secret
  into stored_secret
  from public.user_drive_connections connection
  join vault.decrypted_secrets decrypted
    on decrypted.id = connection.vault_secret_id
  where connection.user_id = p_user_id
    and connection.provider = 'google-drive'
    and connection.status = 'active'
  limit 1;

  return stored_secret;
end;
$$;

revoke all on function public.get_google_drive_refresh_token(uuid) from public;
revoke all on function public.get_google_drive_refresh_token(uuid) from anon;
revoke all on function public.get_google_drive_refresh_token(uuid) from authenticated;
grant execute on function public.get_google_drive_refresh_token(uuid) to service_role;

create or replace function public.disconnect_google_drive(
  p_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_user_id is null then
    raise exception 'User is required';
  end if;

  update public.user_drive_connections
  set status = 'revoked',
      folder_status = 'unknown',
      updated_at = now()
  where user_id = p_user_id
    and provider = 'google-drive';
end;
$$;

revoke all on function public.disconnect_google_drive(uuid) from public;
revoke all on function public.disconnect_google_drive(uuid) from anon;
revoke all on function public.disconnect_google_drive(uuid) from authenticated;
grant execute on function public.disconnect_google_drive(uuid) to service_role;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, avatar_url)
  values (
    new.id,
    new.email,
    new.raw_user_meta_data ->> 'full_name',
    new.raw_user_meta_data ->> 'avatar_url'
  )
  on conflict (id) do update set
    email = excluded.email,
    full_name = excluded.full_name,
    avatar_url = excluded.avatar_url,
    updated_at = now();

  insert into public.user_metadata (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Provider API keys are written through public.upsert_provider_key by trusted server code.
notify pgrst, 'reload schema';

-- PD-1. Apply to existing installations before running the new page routes.
begin;

create or replace function public.canvas_revision_stamp()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  new.updated_at := greatest(clock_timestamp(), old.updated_at + interval '1 microsecond');
  return new;
end;
$$;
drop trigger if exists zz_canvas_revision_stamp on public.canvas_pages;
create trigger zz_canvas_revision_stamp before update on public.canvas_pages
for each row execute function public.canvas_revision_stamp();
drop trigger if exists zz_canvas_revision_stamp on public.canvas_designs;
create trigger zz_canvas_revision_stamp before update on public.canvas_designs
for each row execute function public.canvas_revision_stamp();

-- The parent lock serializes membership changes for a design. Each operation
-- includes its shift, insert or delete in the same transaction.
create or replace function public.mutate_canvas_pages(
  p_user_id uuid, p_design_id uuid, p_action text,
  p_page_id uuid default null, p_payload jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  original public.canvas_pages;
  result public.canvas_pages;
  insert_order integer;
  page_count integer;
begin
  perform 1 from public.canvas_designs
    where id = p_design_id and user_id = p_user_id for update;
  if not found then return jsonb_build_object('error', 'not-found'); end if;
  if p_action in ('duplicate', 'delete') then
    select * into original from public.canvas_pages
      where id = p_page_id and design_id = p_design_id and user_id = p_user_id;
    if not found then
      if p_action = 'delete' then return jsonb_build_object('ok', true); end if;
      return jsonb_build_object('error', 'not-found');
    end if;
  end if;
  select count(*) into page_count from public.canvas_pages
    where design_id = p_design_id;
  if p_action = 'delete' then
    if page_count <= 1 then return jsonb_build_object('error', 'last-page'); end if;
    delete from public.canvas_pages where id = original.id and user_id = p_user_id;
    return jsonb_build_object('ok', true);
  elsif p_action = 'duplicate' then
    insert_order := original.sort_order + 1;
    update public.canvas_pages set sort_order = sort_order + 1
      where design_id = p_design_id and sort_order >= insert_order;
    insert into public.canvas_pages(user_id, design_id, title, canvas_json, metadata, sort_order)
    values(p_user_id, p_design_id, left(original.title, 73) || ' (copy)',
      coalesce(p_payload->>'canvas_json', original.canvas_json), original.metadata, insert_order) returning * into result;
  elsif p_action = 'create' then
    if p_payload ? 'after_sort_order' then
      insert_order := (p_payload->>'after_sort_order')::integer + 1;
    else
      select coalesce(max(sort_order) + 1, 0) into insert_order
        from public.canvas_pages where design_id = p_design_id;
    end if;
    update public.canvas_pages set sort_order = sort_order + 1
      where design_id = p_design_id and sort_order >= insert_order;
    insert into public.canvas_pages(user_id, design_id, title, canvas_json, metadata, sort_order)
    values(p_user_id, p_design_id, coalesce(p_payload->>'title', 'Page ' || (page_count + 1)::text),
      coalesce(p_payload->>'canvas_json', '{}'), coalesce(p_payload->'metadata', '{}'::jsonb), insert_order)
      returning * into result;
  else
    raise exception 'invalid-canvas-page-action';
  end if;
  return to_jsonb(result);
end;
$$;
revoke all on function public.mutate_canvas_pages(uuid, uuid, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.mutate_canvas_pages(uuid, uuid, text, uuid, jsonb) to service_role;

-- Also protect direct authenticated table deletes, including clients predating
-- this RPC. Cascading deletion of the parent design is allowed.
create or replace function public.protect_last_canvas_page()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform 1 from public.canvas_designs where id = old.design_id for update;
  if found and (select count(*) from public.canvas_pages where design_id = old.design_id) <= 1 then
    raise exception 'Cannot delete the last page' using errcode = '23514';
  end if;
  return old;
end;
$$;
drop trigger if exists canvas_pages_keep_last on public.canvas_pages;
create trigger canvas_pages_keep_last before delete on public.canvas_pages
for each row execute function public.protect_last_canvas_page();
commit;

-- Prompt reference files are owned independently of prompt rows. Old inline
-- records remain readable and are not rewritten by this migration.
begin;

create table if not exists public.prompt_reference_files (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  mime_type text not null check (mime_type in ('image/png','image/jpeg','image/webp','image/heic','image/heif')),
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 7340032),
  state text not null default 'uploading' check (state in ('uploading','available','deleting')),
  storage_ref jsonb,
  upload_context jsonb not null default '{}'::jsonb,
  unreferenced_at timestamptz not null default clock_timestamp(),
  cleanup_token uuid,
  lease_until timestamptz,
  created_at timestamptz not null default clock_timestamp()
);
create table if not exists public.prompt_reference_links (
  prompt_id uuid not null references public.prompt_templates(id) on delete cascade,
  reference_id uuid not null references public.prompt_reference_files(id),
  primary key (prompt_id, reference_id)
);
create index if not exists prompt_reference_files_owner_gc on public.prompt_reference_files(user_id, state, unreferenced_at);
create index if not exists prompt_reference_links_file on public.prompt_reference_links(reference_id);
alter table public.prompt_reference_files enable row level security;
alter table public.prompt_reference_links enable row level security;
revoke all on public.prompt_reference_files, public.prompt_reference_links from public, anon, authenticated;
grant all on public.prompt_reference_files, public.prompt_reference_links to service_role;

create or replace function public.protect_prompt_reference_file()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if (new.id,new.user_id,new.name,new.mime_type,new.size_bytes,new.upload_context,new.created_at)
     is distinct from (old.id,old.user_id,old.name,old.mime_type,old.size_bytes,old.upload_context,old.created_at)
     or (old.state <> 'uploading' and new.storage_ref is distinct from old.storage_ref)
     or (old.state = 'deleting' and new.state <> 'deleting') then
    raise exception 'immutable-prompt-reference' using errcode='23514';
  end if;
  if new.state = 'available' and new.storage_ref is null then
    raise exception 'missing-prompt-reference-receipt' using errcode='23514';
  end if;
  return new;
end;
$$;
drop trigger if exists prompt_reference_file_guard on public.prompt_reference_files;
create trigger prompt_reference_file_guard before update on public.prompt_reference_files
for each row execute function public.protect_prompt_reference_file();

create or replace function public.bind_prompt_references()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare entry jsonb; file public.prompt_reference_files;
begin
  if tg_op = 'DELETE' then
    update public.prompt_reference_files set unreferenced_at = clock_timestamp()
      where id::text in (select value->>'assetId' from jsonb_array_elements(old.reference_images));
    return old;
  end if;
  -- Validate every next reference before replacing any old link. Lock files in
  -- a stable order. Cleanup takes the same file lock before excluding new binds.
  for entry in select value from jsonb_array_elements(new.reference_images)
      order by value->>'assetId' loop
    if entry ? 'dataUrl' then
      raise exception 'inline-prompt-reference-write' using errcode='23514';
    end if;
    if entry ? 'assetId' then
      select * into file from public.prompt_reference_files
        where id::text = entry->>'assetId' and user_id = new.user_id for update;
      if not found or file.state <> 'available'
        or entry->>'src' is distinct from '/api/prompt-references/' || file.id::text
        or entry->>'mimeType' is distinct from file.mime_type
        or (entry->>'size')::integer is distinct from file.size_bytes then
        raise exception 'unavailable-prompt-reference' using errcode='23514';
      end if;
    end if;
  end loop;
  update public.prompt_reference_files set unreferenced_at = clock_timestamp()
    where id in (select reference_id from public.prompt_reference_links where prompt_id = new.id)
    and id::text not in (select value->>'assetId' from jsonb_array_elements(new.reference_images) where value ? 'assetId');
  delete from public.prompt_reference_links where prompt_id = new.id
    and reference_id::text not in (select value->>'assetId' from jsonb_array_elements(new.reference_images) where value ? 'assetId');
  insert into public.prompt_reference_links(prompt_id,reference_id)
    select new.id, (value->>'assetId')::uuid from jsonb_array_elements(new.reference_images)
      where value ? 'assetId'
    on conflict do nothing;
  return new;
end;
$$;
drop trigger if exists prompt_reference_bind on public.prompt_templates;
create trigger prompt_reference_bind after insert or update of reference_images,user_id on public.prompt_templates
for each row execute function public.bind_prompt_references();
drop trigger if exists prompt_reference_detach on public.prompt_templates;
create trigger prompt_reference_detach after delete on public.prompt_templates
for each row execute function public.bind_prompt_references();

create or replace function public.claim_unused_prompt_references(p_user_id uuid)
returns setof public.prompt_reference_files language plpgsql security definer
set search_path = public, pg_temp as $$
declare file public.prompt_reference_files;
begin
  for file in select * from public.prompt_reference_files f
    where f.user_id = p_user_id and f.storage_ref is not null
      and ((f.state = 'available' and f.unreferenced_at < clock_timestamp() - interval '24 hours')
        or (f.state = 'deleting' and f.lease_until < clock_timestamp()))
    order by f.created_at limit 20 for update skip locked loop
    if exists(select 1 from public.prompt_reference_links where reference_id = file.id) then continue; end if;
    update public.prompt_reference_files
      set state = 'deleting', cleanup_token = gen_random_uuid(), lease_until = clock_timestamp() + interval '2 minutes'
      where id = file.id returning * into file;
    return next file;
  end loop;
end;
$$;
create or replace function public.finish_prompt_reference_cleanup(p_user_id uuid,p_id uuid,p_token uuid,p_deleted boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_deleted then
    delete from public.prompt_reference_files
      where id = p_id and user_id = p_user_id and state = 'deleting' and cleanup_token = p_token;
  else
    update public.prompt_reference_files set lease_until = clock_timestamp() + interval '5 minutes'
      where id = p_id and user_id = p_user_id and state = 'deleting' and cleanup_token = p_token;
  end if;
end;
$$;
revoke all on function public.claim_unused_prompt_references(uuid) from public,anon,authenticated;
revoke all on function public.finish_prompt_reference_cleanup(uuid,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.claim_unused_prompt_references(uuid) to service_role;
grant execute on function public.finish_prompt_reference_cleanup(uuid,uuid,uuid,boolean) to service_role;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('kavero-prompt-references','kavero-prompt-references',false,7340032,
  array['image/png','image/jpeg','image/webp','image/heic','image/heif'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
commit;

-- Read-only library aggregates and literal prompt search.
begin;
create or replace function public.canvas_library_usage(p_user_id uuid)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  select jsonb_build_object(
    'designs',(select count(*) from public.canvas_designs where user_id=p_user_id),
    'pages',(select count(*) from public.canvas_pages where user_id=p_user_id),
    'assets',(select count(*) from public.canvas_assets where user_id=p_user_id),
    'assetBytes',(select coalesce(sum(size_bytes),0) from public.canvas_assets where user_id=p_user_id));
$$;
revoke all on function public.canvas_library_usage(uuid) from public,anon,authenticated;
grant execute on function public.canvas_library_usage(uuid) to service_role;

create or replace function public.search_prompt_summaries(
  p_user_id uuid, p_query text, p_limit integer,
  p_sort_order integer default null, p_created_at timestamptz default null, p_id uuid default null
) returns table(id uuid,name text,prompt text,thumbnail_icon jsonb,sort_order integer,created_at timestamptz,updated_at timestamptz)
language sql stable security invoker set search_path=public,pg_temp as $$
  select t.id,t.name,t.prompt,t.thumbnail_icon,t.sort_order,t.created_at,t.updated_at
  from public.prompt_templates t
  where t.user_id=p_user_id
    and (strpos(lower(t.name),lower(p_query))>0 or strpos(lower(t.prompt),lower(p_query))>0)
    and (p_sort_order is null or t.sort_order>p_sort_order
      or (t.sort_order=p_sort_order and t.created_at<p_created_at)
      or (t.sort_order=p_sort_order and t.created_at=p_created_at and t.id<p_id))
  order by t.sort_order,t.created_at desc,t.id desc
  limit least(greatest(p_limit,1),101);
$$;
revoke all on function public.search_prompt_summaries(uuid,text,integer,integer,timestamptz,uuid) from public,anon;
grant execute on function public.search_prompt_summaries(uuid,text,integer,integer,timestamptz,uuid) to authenticated,service_role;

create index if not exists canvas_designs_owner_page on public.canvas_designs(user_id,updated_at desc,id desc);
create index if not exists canvas_assets_owner_page on public.canvas_assets(user_id,created_at desc,id desc);
create index if not exists prompt_templates_owner_page on public.prompt_templates(user_id,sort_order,created_at desc,id desc);
commit;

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

-- A provider may return several images for one requested variant. The stable
-- output ID is unique; the display/request variant is deliberately not unique.
begin;
alter table public.generation_save_outputs drop constraint if exists generation_save_outputs_batch_id_variant_key;
commit;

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
