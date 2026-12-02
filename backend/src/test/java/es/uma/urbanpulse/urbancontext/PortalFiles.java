package es.uma.urbanpulse.urbancontext;

import java.util.Locale;
import java.util.StringJoiner;

/**
 * GeoJSON files shaped like those of the portal (checked on 2026-11-30): a {@code
 * FeatureCollection} with the {@code crs} member of EPSG:4326, names padded with trailing spaces, a
 * third coordinate in every position, and mostly {@code Polygon} with one {@code MultiPolygon}.
 * Feature {@code i} is a small square near the centre of Málaga, numbered {@code i + 1}.
 */
final class PortalFiles {

    private PortalFiles() {}

    static String districts(int count) {
        return collection(count, "NUMERO", "NOMBRE", "DISTRICT");
    }

    static String neighbourhoods(int count) {
        return collection(count, "NUMBARRIO", "NOMBARRIO", "BARRIO");
    }

    /** A collection whose features have the given text, already formatted, for the odd cases. */
    static String collectionOf(String... features) {
        return "{\"type\":\"FeatureCollection\",\"features\":["
                + String.join(",", features)
                + "],\"crs\":{\"type\":\"name\",\"properties\":{\"name\":\"urn:ogc:def:crs:EPSG::4326\"}}}";
    }

    static String feature(String geometry, String properties) {
        return "{\"type\":\"Feature\",\"geometry\":"
                + geometry
                + ",\"properties\":"
                + properties
                + "}";
    }

    static String square(int index) {
        return "{\"type\":\"Polygon\",\"coordinates\":[" + ring(index) + "]}";
    }

    /** A ring that does not end where it starts, which PostGIS would store as it is. */
    static String unclosedSquare() {
        return "{\"type\":\"Polygon\",\"coordinates\":[[[-4.42,36.72,0.0],[-4.41,36.72,0.0],"
                + "[-4.41,36.73,0.0],[-4.42,36.73,0.0]]]}";
    }

    private static String collection(int count, String numberField, String nameField, String name) {
        var features = new String[count];
        for (int i = 0; i < count; i++) {
            // The last one is a MultiPolygon, as in both files of the portal.
            String geometry =
                    i == count - 1
                            ? "{\"type\":\"MultiPolygon\",\"coordinates\":[[" + ring(i) + "]]}"
                            : square(i);
            String properties =
                    String.format(
                            Locale.ROOT,
                            "{\"%s\":%d,\"%s\":\"%s %d          \"}",
                            numberField,
                            i + 1,
                            nameField,
                            name,
                            i + 1);
            features[i] = feature(geometry, properties);
        }
        return collectionOf(features);
    }

    private static String ring(int index) {
        double west = -4.45 + index * 0.001;
        double south = 36.70;
        double east = west + 0.0009;
        double north = south + 0.0009;
        var ring = new StringJoiner(",", "[", "]");
        for (double[] corner :
                new double[][] {
                    {west, south}, {east, south}, {east, north}, {west, north}, {west, south}
                }) {
            ring.add(String.format(Locale.ROOT, "[%.5f,%.5f,3.728E-5]", corner[0], corner[1]));
        }
        return ring.toString();
    }
}
