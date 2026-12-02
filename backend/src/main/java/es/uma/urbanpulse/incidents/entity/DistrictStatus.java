package es.uma.urbanpulse.incidents.entity;

/**
 * Whether the district and neighbourhood of a location are there, and why not (#59). A missing
 * district is never shown as current.
 */
public enum DistrictStatus {
    /**
     * There was no copy of the boundaries when the incident was reported; the boundary job resolves
     * it after a load.
     */
    PENDING,
    /**
     * A district covers the position: the district is set, the neighbourhood when one covers it.
     */
    AVAILABLE,
    /** No district of Málaga covers the position: there is no district or neighbourhood to give. */
    OUTSIDE_AREA
}
