-- Shared rides on Ground Transport: legs with the same ride_group_id are shown and edited as one ride. Additive.
alter table public.ground_legs
  add column if not exists ride_group_id uuid;
