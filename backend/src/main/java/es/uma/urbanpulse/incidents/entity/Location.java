package es.uma.urbanpulse.incidents.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.OneToOne;
import jakarta.persistence.Table;
import java.time.OffsetDateTime;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.locationtech.jts.geom.GeometryFactory;
import org.locationtech.jts.geom.Point;
import org.locationtech.jts.geom.PrecisionModel;

@Entity
@Table(name = "location")
@Getter
@Setter
@NoArgsConstructor
public class Location {

    public static final GeometryFactory WGS84 = new GeometryFactory(new PrecisionModel(), 4326);

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @OneToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "incident_id", nullable = false, unique = true)
    private Incident incident;

    @Column(nullable = false, columnDefinition = "geography(Point,4326)")
    private Point coordinates;

    private Double accuracy;

    /** Set only while {@code addressStatus} is {@code AVAILABLE}. */
    private String address;

    // A new location waits for the address worker (#375): the report never calls the source.
    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private AddressStatus addressStatus = AddressStatus.PENDING;

    /** Where the address comes from; set only with the address. */
    private String addressSource;

    /** The instant the backend stored the address; set only with the address. */
    private OffsetDateTime addressResolvedAt;

    // Resolved with the report from the boundaries in the database (#59), never from the portal.
    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private DistrictStatus districtStatus = DistrictStatus.PENDING;

    /** Set only while {@code districtStatus} is {@code AVAILABLE}, and only with a district. */
    private String neighborhood;

    /** The official name; set only while {@code districtStatus} is {@code AVAILABLE}. */
    private String district;
}
