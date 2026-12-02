/**
 * Geospatial module: location and territory. Districts, neighbourhoods, urban assets and spatial
 * queries over local data with PostGIS ({@code geography(Point, 4326)}, ADR-0003). It keeps the
 * copy of the district and neighbourhood polygons that the urbancontext module downloads
 * (ADR-0028).
 *
 * <p>Decisions: ADR-0003, ADR-0010, ADR-0028 ({@code docs/adr/}).
 */
package es.uma.urbanpulse.geospatial;
