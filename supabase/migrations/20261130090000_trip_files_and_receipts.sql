-- Import Itinerary: the original document behind a trip. A private storage bucket and a table linking files to trips. Ops roles only.
create table if not exists public.trip_files (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  storage_path text not null,
  file_name text not null,
  content_type text,
  uploaded_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists trip_files_trip_idx on public.trip_files (trip_id);
create index if not exists trip_files_path_idx on public.trip_files (storage_path);

alter table public.trip_files enable row level security;
drop policy if exists ops_only on public.trip_files;
create policy ops_only on public.trip_files for all to authenticated
  using (public.is_ops()) with check (public.is_ops());

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('travel-receipts', 'travel-receipts', false, 4194304, array['application/pdf','image/png','image/jpeg','text/plain'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists travel_receipts_ops on storage.objects;
create policy travel_receipts_ops on storage.objects for all to authenticated
  using (bucket_id = 'travel-receipts' and public.is_ops())
  with check (bucket_id = 'travel-receipts' and public.is_ops());
