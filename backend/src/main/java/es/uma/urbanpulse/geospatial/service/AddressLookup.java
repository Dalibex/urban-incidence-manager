package es.uma.urbanpulse.geospatial.service;

import java.util.Objects;

/** What the address source answered for a position (#375). */
public sealed interface AddressLookup {

    /** A street in Málaga, written as the normalized address, such as "Calle Larios, 5". */
    record Found(String address) implements AddressLookup {
        public Found {
            Objects.requireNonNull(address, "address");
            if (address.isBlank()) {
                throw new IllegalArgumentException("address must not be blank");
            }
        }
    }

    /** The source places the position outside the municipality of Málaga. */
    record OutsideArea() implements AddressLookup {}

    /**
     * The source has no street there: a place of Málaga without one (a park, the port), or no place
     * at all (the sea).
     */
    record NoStreet() implements AddressLookup {}
}
