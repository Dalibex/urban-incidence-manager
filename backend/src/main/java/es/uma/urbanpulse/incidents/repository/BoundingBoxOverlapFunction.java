package es.uma.urbanpulse.incidents.repository;

import org.hibernate.boot.model.FunctionContributions;
import org.hibernate.boot.model.FunctionContributor;
import org.hibernate.type.StandardBasicTypes;

/**
 * Registers {@value #NAME}, the PostGIS operator {@code &&} that JPA cannot write: true when the
 * bounding boxes of two geometries share a point, edges included. For a point it is the same as
 * {@code ST_Intersects} with a box, without the exact test of each row, so a count of 70,000 points
 * takes about 40 ms instead of 190 ms (#360, {@code docs/datasets.md}, "Map Area"). Hibernate finds
 * it through {@code META-INF/services/org.hibernate.boot.model.FunctionContributor}.
 */
public class BoundingBoxOverlapFunction implements FunctionContributor {

    /**
     * The name of the function in a criteria query: {@code function(NAME, Boolean.class, a, b)}.
     */
    public static final String NAME = "bounding_boxes_overlap";

    @Override
    public void contributeFunctions(FunctionContributions functions) {
        var bool =
                functions
                        .getTypeConfiguration()
                        .getBasicTypeRegistry()
                        .resolve(StandardBasicTypes.BOOLEAN);
        functions.getFunctionRegistry().registerPattern(NAME, "(?1 && ?2)", bool);
    }
}
