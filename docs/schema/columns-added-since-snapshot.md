# Columns Added Since The Snapshot

Reference only, like the snapshot. All are nullable with no default.

## trips

| Column | Type | Added by | Use |
|---|---|---|---|
| depart_date | date | 20261129090000 | Departure of a trip without segments |
| depart_time | time | 20261129090000 | Local time, as entered |
| arrive_date | date | 20261129090000 | Arrival of a trip without segments |
| arrive_time | time | 20261129090000 | Local time, as entered |

Flying and Rail trips take their dates from `trip_segments` and ignore these. `lib/travel/trips.js` (`tripEnds`) is the only place that decides which applies.

## ground_legs

| Column | Type | Added by | Use |
|---|---|---|---|
| ride_group_id | uuid | 20261129090100 | Legs with the same value are one shared ride (no foreign key) |

## trip_files (new table, 20261130090000)

One row per stored document per trip. One file can serve several trips; the file is removed from storage when no row points at it. `lib/travel/receipts.js` is the only code that reads or writes it, apart from Undo.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | uuid | No | gen_random_uuid() |
| trip_id | uuid | No | references trips, cascade delete |
| storage_path | text | No | path in the `travel-receipts` bucket (`<event id>/<random id>.<ext>`) |
| file_name | text | No |  |
| content_type | text | Yes |  |
| uploaded_by | uuid | Yes | auth.uid() |
| created_at | timestamptz | No | now() |

Row-level security: ops roles only (`is_ops()`), read and write.

## Storage bucket travel-receipts (20261130090000)

Private. 4 MB file limit; PDF, PNG, JPG and TXT only. Ops roles only. Files are opened through signed links that expire after 5 minutes.

