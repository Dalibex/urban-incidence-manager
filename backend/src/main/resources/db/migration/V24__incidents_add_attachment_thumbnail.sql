-- The storage key of the small version of each photo, for the thumbnails of the citizen's list
-- (#423, ADR-0027). It is stored through StorageService like the photo, under a key of its own.
-- NULL means the photo has none: a WebP, an image over the pixel limit, one that could not be
-- read, or one uploaded before this migration until the one-off process generates it; the API then
-- answers the photo itself. Unique like storage_key, so two photos never share a file.
ALTER TABLE attachment ADD COLUMN thumbnail_storage_key varchar(255) UNIQUE;
