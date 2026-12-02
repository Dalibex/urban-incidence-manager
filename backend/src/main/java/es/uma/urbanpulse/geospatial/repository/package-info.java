/**
 * Spring Data JPA repositories for the geospatial module.
 *
 * <p>Independent repositories for each entity to manage persistence without complex cascading
 * operations, aligned with the MVC design. The polygons of ADR-0028 are read and written in native
 * SQL ({@code BoundaryRepository}), because PostGIS reads their GeoJSON.
 *
 * <p>Decisions: ADR-0010 ({@code docs/adr/}).
 */
package es.uma.urbanpulse.geospatial.repository;
