-- Receipt files must not outlive their trips. Deleting a trip, an event or a staff member removes the trip_files rows (cascade);
-- these triggers note each file that no trip points at any more, in the same transaction, so nothing is lost if the browser closes.
-- The files themselves can only be removed through the Storage API: the app does that from receipts_to_remove() while an ops user has it open.
create table if not exists public.receipt_cleanup (
  storage_path text primary key,
  queued_at timestamptz not null default now()
);
alter table public.receipt_cleanup enable row level security;
drop policy if exists ops_only on public.receipt_cleanup;
create policy ops_only on public.receipt_cleanup for all to authenticated
  using (public.is_ops()) with check (public.is_ops());

-- security definer: the note is written whoever (or whatever cascade) deletes the row
create or replace function public.track_receipt_cleanup() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if not exists (select 1 from public.trip_files f where f.storage_path = old.storage_path) then
      insert into public.receipt_cleanup (storage_path) values (old.storage_path)
      on conflict (storage_path) do update set queued_at = now();
    end if;
    return old;
  end if;
  delete from public.receipt_cleanup c where c.storage_path = new.storage_path; -- linked again (Undo)
  return new;
end $$;
revoke all on function public.track_receipt_cleanup() from public, anon, authenticated;

drop trigger if exists trip_files_track_cleanup on public.trip_files;
create trigger trip_files_track_cleanup after insert or delete on public.trip_files
  for each row execute function public.track_receipt_cleanup();

-- The files that are safe to remove now: unlinked more than 2 minutes ago (well past Undo), or uploaded more than an hour ago and
-- never linked at all (an import that was interrupted). Never a file that a trip still points at.
create or replace function public.receipts_to_remove() returns table (storage_path text)
language sql stable security invoker set search_path = public as $$
  select c.path from (
    select q.storage_path as path from public.receipt_cleanup q
      where q.queued_at < now() - interval '2 minutes'
    union
    select o.name as path from storage.objects o
      where o.bucket_id = 'travel-receipts' and o.created_at < now() - interval '1 hour'
        and not exists (select 1 from public.receipt_cleanup q where q.storage_path = o.name)
  ) c
  where public.is_ops() and not exists (select 1 from public.trip_files f where f.storage_path = c.path)
  limit 100
$$;
revoke all on function public.receipts_to_remove() from public, anon;
grant execute on function public.receipts_to_remove() to authenticated;
