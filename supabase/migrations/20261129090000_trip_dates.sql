-- Depart and arrive date and time for trips without segments (Driving, Carpool, Books Own, Other). Local time, as entered. Additive.
alter table public.trips
  add column if not exists depart_date date,
  add column if not exists depart_time time,
  add column if not exists arrive_date date,
  add column if not exists arrive_time time;
