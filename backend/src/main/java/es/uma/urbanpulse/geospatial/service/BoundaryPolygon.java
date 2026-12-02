package es.uma.urbanpulse.geospatial.service;

/**
 * One district or neighbourhood of a file of the portal, already checked.
 *
 * @param number its number in the portal ({@code NUMERO}, {@code NUMBARRIO})
 * @param name its name, trimmed and never blank
 * @param geoJsonGeometry its geometry: a GeoJSON {@code Polygon} or {@code MultiPolygon} in
 *     EPSG:4326
 */
public record BoundaryPolygon(int number, String name, String geoJsonGeometry) {}
