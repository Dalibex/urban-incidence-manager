-- The district and neighbourhood polygons of the Málaga open data portal (ADR-0028, #350). The
-- backend downloads them, checks them and replaces the copy of a file in one transaction; the
-- report never calls the portal. Neither table leaves the database: no public_id.

-- One row per file of the portal: the copy in use, and what the next check sends to the portal.
CREATE TABLE boundary_file (
    id            bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    kind          varchar     NOT NULL,
    source_url    varchar     NOT NULL,
    -- Both may be missing from an answer; the hash alone tells whether the content changed.
    etag          varchar,
    last_modified timestamptz,
    -- SHA-256 of the downloaded bytes, in lowercase hexadecimal.
    content_hash  varchar     NOT NULL,
    loaded_at     timestamptz NOT NULL,
    checked_at    timestamptz NOT NULL,
    CONSTRAINT uq_boundary_file_kind UNIQUE (kind),
    CONSTRAINT ck_boundary_file_kind CHECK (kind IN ('DISTRICT', 'NEIGHBOURHOOD')),
    CONSTRAINT ck_boundary_file_content_hash CHECK (content_hash ~ '^[0-9a-f]{64}$')
);

-- The polygons of each file, with their number and their name as the portal gives them, trimmed.
-- Every geometry is stored as a two-dimensional MultiPolygon: the portal mixes Polygon and
-- MultiPolygon, and adds a third coordinate.
CREATE TABLE boundary (
    id               bigint                      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    boundary_file_id bigint                      NOT NULL,
    number           integer                     NOT NULL,
    name             varchar                     NOT NULL,
    geometry         geometry(MultiPolygon, 4326) NOT NULL,
    CONSTRAINT fk_boundary_boundary_file FOREIGN KEY (boundary_file_id) REFERENCES boundary_file (id),
    CONSTRAINT uq_boundary_file_number UNIQUE (boundary_file_id, number),
    CONSTRAINT ck_boundary_name CHECK (name <> '' AND name = btrim(name))
);
