-- The bounding box of the map positions (#360): the backend compares geometry(coordinates) with an
-- envelope of parallels and meridians, which the geography index of V3 cannot serve. Without this
-- index every page of the map and its count read all the locations: about 320 ms a page with
-- 100,000 incidents. With it, about 95 ms the page of the whole city and 58 ms the page of a
-- district, its count included (docs/datasets.md, "Map Area").
CREATE INDEX ix_location_coordinates_geometry ON location USING gist ((coordinates::geometry));

-- The statistics of the indexed expression. Until autovacuum analyzes the table, the planner has
-- none and takes a box of the whole city for a few rows: it reads the index and sorts every
-- location again, about 350 ms a page.
ANALYZE location;
