# Complete GTFS fixture

A small, hand-written static GTFS feed in which **every `gtfs-schedule` table has rows
and every column holds a non-null value**.

The real-agency fixture (`caltrain_20160406.zip`) populates only 10 of the
36 GTFS Schedule tables. Even in those tables, some columns are always NULL.
This fixture verifies that real values survive import, storage, and export.

Values are deliberately distinctive (`safe_duration_factor=1.25`,
`shape_dist_traveled=1500.75`, `route_sort_order=1`) so a column that gets
dropped, truncated, or coerced to the wrong type is visible in a diff.

## Not a validity example

This static GTFS feed is **not** spec-conformant, and should not be copied as a model of
valid GTFS. To reach full column coverage it populates fields the spec marks
conditionally forbidden in combination — for example both `routes.network_id`
and `route_networks.txt`. Use validation off when testing this fixture's value
round trips. Use `caltrain_20160406.zip` when a test needs a realistic static GTFS feed.

## Stored unzipped

Kept as plain files rather than a zip so changes are reviewable in a diff.
`importGtfs` accepts a directory path directly.
