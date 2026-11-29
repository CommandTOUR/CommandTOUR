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
