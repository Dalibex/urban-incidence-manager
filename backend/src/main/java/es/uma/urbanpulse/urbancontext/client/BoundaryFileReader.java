package es.uma.urbanpulse.urbancontext.client;

import es.uma.urbanpulse.geospatial.service.BoundaryPolygon;
import es.uma.urbanpulse.urbancontext.service.BoundaryDownloadException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The checks of ADR-0028 on a file of the portal, before anyone uses it: a {@code
 * FeatureCollection} in EPSG:4326 whose features are each a {@code Polygon} or a {@code
 * MultiPolygon}, with closed rings, and with its number and its name. Any file that fails one is
 * rejected whole, with the reason, so a broken file never replaces a good copy. Whether it has
 * enough features against the copy in use is decided by the job, which knows that copy.
 */
final class BoundaryFileReader {

    // The names the portal writes in its crs member (the GeoJSON of 2008); RFC 7946 drops the
    // member, and without it the coordinates are WGS 84 longitude and latitude.
    private static final Set<String> WGS84_CRS_NAMES =
            Set.of(
                    "urn:ogc:def:crs:EPSG::4326",
                    "EPSG:4326",
                    "urn:ogc:def:crs:OGC:1.3:CRS84",
                    "urn:ogc:def:crs:OGC::CRS84");
    private static final Set<String> POLYGON_TYPES = Set.of("Polygon", "MultiPolygon");
    private static final double MAX_LONGITUDE = 180;
    private static final double MAX_LATITUDE = 90;
    // A closed ring repeats its first position at the end, so a triangle has four.
    private static final int MIN_RING_POSITIONS = 4;

    private final JsonMapper json;

    BoundaryFileReader(JsonMapper json) {
        this.json = json;
    }

    /**
     * @param numberField the property with the number of each feature
     * @param nameField the property with its name
     * @throws BoundaryDownloadException if the file fails a check
     */
    List<BoundaryPolygon> read(String body, String numberField, String nameField) {
        var root = parse(body);
        if (!"FeatureCollection".equals(text(root.path("type")))) {
            throw rejected("it is not a GeoJSON FeatureCollection");
        }
        requireWgs84(root.path("crs"));
        var features = root.path("features");
        if (!features.isArray() || features.isEmpty()) {
            throw rejected("it has no features");
        }
        var polygons = new ArrayList<BoundaryPolygon>(features.size());
        Set<Integer> numbers = new HashSet<>();
        for (int i = 0; i < features.size(); i++) {
            var polygon = polygon(features.get(i), i, numberField, nameField);
            if (!numbers.add(polygon.number())) {
                throw rejected("feature " + i + " repeats " + numberField + " " + polygon.number());
            }
            polygons.add(polygon);
        }
        return polygons;
    }

    private JsonNode parse(String body) {
        try {
            var root = json.readTree(body);
            if (root == null || !root.isObject()) {
                throw rejected("it is not a JSON object");
            }
            return root;
        } catch (JacksonException e) {
            throw rejected("it is not JSON");
        }
    }

    private static void requireWgs84(JsonNode crs) {
        if (crs.isMissingNode() || crs.isNull()) {
            return;
        }
        var name = text(crs.path("properties").path("name"));
        if (name == null || !WGS84_CRS_NAMES.contains(name)) {
            throw rejected("it is not in EPSG:4326 (crs " + name + ")");
        }
    }

    private static BoundaryPolygon polygon(
            JsonNode feature, int index, String numberField, String nameField) {
        var where = "feature " + index;
        var geometry = feature.path("geometry");
        var type = text(geometry.path("type"));
        if (type == null || !POLYGON_TYPES.contains(type)) {
            throw rejected(where + " is a " + type + ", not a Polygon or a MultiPolygon");
        }
        // Polygon: a list of rings; MultiPolygon: a list of polygons, each a list of rings. The
        // depth is the number of lists above a ring.
        int depth = "Polygon".equals(type) ? 1 : 2;
        requirePositions(geometry.path("coordinates"), depth, where);

        var properties = feature.path("properties");
        var number = properties.path(numberField);
        if (!number.isIntegralNumber() || !number.canConvertToInt()) {
            throw rejected(where + " has no " + numberField);
        }
        var name = text(properties.path(nameField));
        if (name == null || name.isBlank()) {
            throw rejected(where + " has no " + nameField);
        }
        return new BoundaryPolygon(number.asInt(), name.strip(), geometry.toString());
    }

    /**
     * Every position must be a longitude and a latitude within their ranges: a file in another
     * reference system, such as EPSG:25830 in metres, fails here.
     */
    private static void requirePositions(JsonNode node, int depth, String where) {
        if (!node.isArray() || node.isEmpty()) {
            throw rejected(where + " has coordinates it cannot read");
        }
        if (depth > 0) {
            for (var child : node) {
                requirePositions(child, depth - 1, where);
            }
            return;
        }
        // A ring is a list of positions, so at depth 0 each element is one position.
        for (var position : node) {
            if (!position.isArray()
                    || position.size() < 2
                    || !position.get(0).isNumber()
                    || !position.get(1).isNumber()) {
                throw rejected(where + " has coordinates it cannot read");
            }
            double longitude = position.get(0).asDouble();
            double latitude = position.get(1).asDouble();
            if (!(Math.abs(longitude) <= MAX_LONGITUDE) || !(Math.abs(latitude) <= MAX_LATITUDE)) {
                throw rejected(where + " has coordinates outside EPSG:4326");
            }
        }
        // RFC 7946, 3.1.6. PostGIS stores an open ring without complaint, and a point-in-polygon
        // query on it gives wrong answers, so it is refused here.
        if (node.size() < MIN_RING_POSITIONS
                || !samePosition(node.get(0), node.get(node.size() - 1))) {
            throw rejected(where + " has a ring that is not closed");
        }
    }

    private static boolean samePosition(JsonNode first, JsonNode last) {
        return first.get(0).asDouble() == last.get(0).asDouble()
                && first.get(1).asDouble() == last.get(1).asDouble();
    }

    private static String text(JsonNode node) {
        return node.isString() ? node.asString() : null;
    }

    private static BoundaryDownloadException rejected(String reason) {
        return new BoundaryDownloadException("the file was rejected: " + reason);
    }
}
