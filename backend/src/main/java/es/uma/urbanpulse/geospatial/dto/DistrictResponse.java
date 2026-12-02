package es.uma.urbanpulse.geospatial.dto;

/**
 * {@code DistrictResponse}: a district of Málaga from its official boundaries (#59).
 *
 * @param name the official name, as {@code location.district} and the {@code district} filter use
 *     it
 */
public record DistrictResponse(String name) {}
