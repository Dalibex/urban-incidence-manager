package es.uma.urbanpulse.urbancontext.client;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import es.uma.urbanpulse.geospatial.service.BoundaryPolygon;
import es.uma.urbanpulse.urbancontext.service.BoundaryDownloadException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import tools.jackson.databind.json.JsonMapper;

/** The checks of ADR-0028 on a file of the portal (#350), one at a time. */
class BoundaryFileReaderTest {

    private static final String SQUARE =
            "{\"type\":\"Polygon\",\"coordinates\":[[[-4.42,36.72,3.7E-5],[-4.41,36.72,3.7E-5],"
                    + "[-4.41,36.73,3.7E-5],[-4.42,36.72,3.7E-5]]]}";
    private static final String MULTI_SQUARE =
            "{\"type\":\"MultiPolygon\",\"coordinates\":[[[[-4.42,36.72],[-4.41,36.72],"
                    + "[-4.41,36.73],[-4.42,36.72]]]]}";
    private static final String EPSG_4326 =
            "{\"type\":\"name\",\"properties\":{\"name\":\"urn:ogc:def:crs:EPSG::4326\"}}";

    private final BoundaryFileReader reader = new BoundaryFileReader(JsonMapper.builder().build());

    @Test
    void readsTheNumberTheTrimmedNameAndTheGeometryOfEachFeature() {
        var body =
                collection(
                        EPSG_4326,
                        feature(
                                SQUARE,
                                "{\"ID_DISMUNI\":91,\"NUMERO\":8,\"NOMBRE\":\"CHURRIANA   \"}"),
                        feature(MULTI_SQUARE, "{\"NUMERO\":1,\"NOMBRE\":\" CENTRO\"}"));

        var polygons = reader.read(body, "NUMERO", "NOMBRE");

        assertThat(polygons)
                .extracting(BoundaryPolygon::number, BoundaryPolygon::name)
                .containsExactly(
                        org.assertj.core.groups.Tuple.tuple(8, "CHURRIANA"),
                        org.assertj.core.groups.Tuple.tuple(1, "CENTRO"));
        assertThat(polygons.get(0).geoJsonGeometry()).startsWith("{\"type\":\"Polygon\"");
        assertThat(polygons.get(1).geoJsonGeometry()).startsWith("{\"type\":\"MultiPolygon\"");
    }

    /** RFC 7946 drops the crs member: without it the coordinates are WGS 84. */
    @Test
    void acceptsAFileWithoutACrsMember() {
        var body = collection(null, feature(SQUARE, "{\"NUMERO\":1,\"NOMBRE\":\"CENTRO\"}"));

        assertThat(reader.read(body, "NUMERO", "NOMBRE")).hasSize(1);
    }

    @ParameterizedTest(name = "{0}")
    @CsvSource(
            delimiter = '|',
            textBlock =
                    """
                    not JSON                | <html>Mantenimiento</html>                                                     | it is not JSON
                    a JSON array            | []                                                                             | it is not a JSON object
                    not a FeatureCollection | {"type":"Feature"}                                                             | it is not a GeoJSON FeatureCollection
                    another crs             | {"type":"FeatureCollection","crs":{"type":"name","properties":{"name":"urn:ogc:def:crs:EPSG::25830"}},"features":[]} | it is not in EPSG:4326 (crs urn:ogc:def:crs:EPSG::25830)
                    no features             | {"type":"FeatureCollection","features":[]}                                     | it has no features
                    """)
    void rejectsAFileThatIsNotAFeatureCollectionInEpsg4326(
            String what, String body, String reason) {
        assertRejected(body, reason);
    }

    @Test
    void rejectsAFeatureThatIsNotAPolygon() {
        assertRejected(
                collection(
                        EPSG_4326,
                        feature(
                                "{\"type\":\"Point\",\"coordinates\":[-4.42,36.72]}",
                                "{\"NUMERO\":1,\"NOMBRE\":\"CENTRO\"}")),
                "feature 0 is a Point, not a Polygon or a MultiPolygon");
    }

    @Test
    void rejectsAFeatureWithoutAGeometry() {
        assertRejected(
                collection(EPSG_4326, feature("null", "{\"NUMERO\":1,\"NOMBRE\":\"CENTRO\"}")),
                "feature 0 is a null, not a Polygon or a MultiPolygon");
    }

    /** A file in EPSG:25830 (metres) published by mistake under the name of the 4326 one. */
    @Test
    void rejectsCoordinatesOutsideEpsg4326() {
        var metres =
                "{\"type\":\"Polygon\",\"coordinates\":[[[372000,4064000],[373000,4064000],"
                        + "[373000,4065000],[372000,4064000]]]}";

        assertRejected(
                collection(null, feature(metres, "{\"NUMERO\":1,\"NOMBRE\":\"CENTRO\"}")),
                "feature 0 has coordinates outside EPSG:4326");
    }

    @Test
    void rejectsCoordinatesItCannotRead() {
        var nested = "{\"type\":\"MultiPolygon\",\"coordinates\":[[[-4.42,36.72],[-4.41,36.72]]]}";

        assertRejected(
                collection(null, feature(nested, "{\"NUMERO\":1,\"NOMBRE\":\"CENTRO\"}")),
                "feature 0 has coordinates it cannot read");
    }

    @ParameterizedTest(name = "{0}")
    @CsvSource(
            delimiter = '|',
            textBlock =
                    """
                    no number          | {"NOMBRE":"CENTRO"}                  | feature 0 has no NUMERO
                    a text number      | {"NUMERO":"1","NOMBRE":"CENTRO"}     | feature 0 has no NUMERO
                    a decimal number   | {"NUMERO":1.5,"NOMBRE":"CENTRO"}     | feature 0 has no NUMERO
                    a number too big   | {"NUMERO":3000000000,"NOMBRE":"C"}   | feature 0 has no NUMERO
                    no name            | {"NUMERO":1}                         | feature 0 has no NOMBRE
                    a blank name       | {"NUMERO":1,"NOMBRE":"     "}         | feature 0 has no NOMBRE
                    a name not text    | {"NUMERO":1,"NOMBRE":7}              | feature 0 has no NOMBRE
                    """)
    void rejectsAFeatureWithoutItsNumberOrItsName(String what, String properties, String reason) {
        assertRejected(collection(EPSG_4326, feature(SQUARE, properties)), reason);
    }

    @Test
    void rejectsARingThatDoesNotEndWhereItStarts() {
        var open =
                "{\"type\":\"Polygon\",\"coordinates\":[[[-4.42,36.72],[-4.41,36.72],"
                        + "[-4.41,36.73],[-4.42,36.73]]]}";

        assertRejected(
                collection(null, feature(open, "{\"NUMERO\":1,\"NOMBRE\":\"CENTRO\"}")),
                "feature 0 has a ring that is not closed");
    }

    @Test
    void rejectsARingWithFewerThanFourPositions() {
        var line =
                "{\"type\":\"MultiPolygon\",\"coordinates\":[[[[-4.42,36.72],[-4.41,36.72],"
                        + "[-4.42,36.72]]]]}";

        assertRejected(
                collection(null, feature(line, "{\"NUMERO\":1,\"NOMBRE\":\"CENTRO\"}")),
                "feature 0 has a ring that is not closed");
    }

    @Test
    void rejectsTwoFeaturesWithTheSameNumber() {
        assertRejected(
                collection(
                        EPSG_4326,
                        feature(SQUARE, "{\"NUMERO\":1,\"NOMBRE\":\"CENTRO\"}"),
                        feature(SQUARE, "{\"NUMERO\":1,\"NOMBRE\":\"ESTE\"}")),
                "feature 1 repeats NUMERO 1");
    }

    private void assertRejected(String body, String reason) {
        assertThatThrownBy(() -> reader.read(body, "NUMERO", "NOMBRE"))
                .isInstanceOf(BoundaryDownloadException.class)
                .hasMessage("the file was rejected: " + reason);
    }

    private static String collection(String crs, String... features) {
        var crsMember = crs == null ? "" : ",\"crs\":" + crs;
        return "{\"type\":\"FeatureCollection\",\"features\":["
                + String.join(",", features)
                + "]"
                + crsMember
                + "}";
    }

    private static String feature(String geometry, String properties) {
        return "{\"type\":\"Feature\",\"geometry\":"
                + geometry
                + ",\"properties\":"
                + properties
                + "}";
    }
}
