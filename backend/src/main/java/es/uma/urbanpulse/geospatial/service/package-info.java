/**
 * Services of the geospatial module: the worker that resolves the normalized address of each new
 * incident from its position after the report, without ever delaying the report (RF04, RF26), and
 * the store of the district and neighbourhood polygons (ADR-0028).
 *
 * <p>Decisions: ADR-0010 ({@code docs/adr/}).
 */
package es.uma.urbanpulse.geospatial.service;
