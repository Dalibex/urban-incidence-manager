-- The district and neighbourhood of an incident, resolved from its position with the official
-- boundaries of Málaga that #350 keeps in the tables boundary_file and boundary (#59, ADR-0028).
-- The report looks them up in the same transaction and never calls the portal.
--
-- district_status says why there is no district, so a missing one is never shown as current:
--   PENDING      there was no copy of the polygons yet when the incident was reported; the
--                boundary job resolves it after a load
--   AVAILABLE    a district polygon covers the position: district is set, neighborhood when a
--                neighbourhood polygon covers it too
--   OUTSIDE_AREA no district polygon covers the position: both are empty
ALTER TABLE location
    ADD COLUMN district_status varchar;

-- No district or neighbourhood came from the boundaries before this migration: the only ones set
-- were sample data, with names that are not the official ones ("Centro" for "CENTRO"), so the
-- filter by district would never find them. They wait for the first load like a new report.
UPDATE location
SET district_status = 'PENDING',
    district        = NULL,
    neighborhood    = NULL;

ALTER TABLE location
    ALTER COLUMN district_status SET NOT NULL,
    ALTER COLUMN district_status SET DEFAULT 'PENDING',
    ADD CONSTRAINT ck_location_district_status
        CHECK (district_status IN ('PENDING', 'AVAILABLE', 'OUTSIDE_AREA')),
    -- A district only when it is available, and a neighbourhood only with a district.
    ADD CONSTRAINT ck_location_district_with_status
        CHECK ((district_status = 'AVAILABLE') = (district IS NOT NULL)
           AND (district IS NOT NULL OR neighborhood IS NULL));

-- Which polygon covers a point (ST_Covers), at every report and for every PENDING location. With
-- the real polygons (11 districts, 419 neighbourhoods) and 100,000 PENDING locations, resolving them
-- all takes about 24 s with it and 76 s without it (docs/datasets.md, "District Lookup"). The
-- PENDING locations need no index of their own: the job looks for them once an hour, and a scan of
-- 100,000 locations takes about 4 ms.
CREATE INDEX ix_boundary_geometry ON boundary USING gist (geometry);
