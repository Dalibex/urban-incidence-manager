package es.uma.urbanpulse.urbancontext.client;

import es.uma.urbanpulse.geospatial.entity.BoundaryKind;
import es.uma.urbanpulse.geospatial.service.BoundaryCopy;
import es.uma.urbanpulse.urbancontext.service.BoundaryDownload;
import es.uma.urbanpulse.urbancontext.service.BoundaryDownloadException;
import es.uma.urbanpulse.urbancontext.service.BoundarySource;
import es.uma.urbanpulse.urbancontext.service.OpenDataProperties;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.net.ProxySelector;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.EnumMap;
import java.util.HexFormat;
import java.util.Map;
import java.util.Optional;
import org.springframework.boot.ssl.SslBundles;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import tools.jackson.databind.json.JsonMapper;

/**
 * The district and neighbourhood polygons from the Málaga open data portal (ADR-0028): one {@code
 * GET} per file, the GeoJSON in EPSG:4326, with {@code If-None-Match} so a file that did not change
 * is not downloaded again.
 *
 * <p>The portal's certificate comes from the root of the FNMT, which the JDK does not trust, so
 * this client trusts that root alone (the SSL bundle {@code open-data}, application.yaml); the
 * other sources keep the trust of the JDK.
 */
@Component
final class OpenDataMalagaClient implements BoundarySource {

    /** The SSL bundle with the root the portal's certificate comes from. */
    static final String SSL_BUNDLE = "open-data";

    private static final String FOLDER =
            "/recursos/urbanismoEInfraestructura/planimetria/callejero/";

    // The files of the datasets "Distrito Municipal" and "Barrio" (checked on 2026-11-30), with the
    // properties that hold the number and the name of each feature.
    private static final Map<BoundaryKind, Dataset> DATASETS = new EnumMap<>(BoundaryKind.class);

    static {
        DATASETS.put(
                BoundaryKind.DISTRICT,
                new Dataset(
                        FOLDER + "da_cartografiaDistritoMunicipal-4326.geojson",
                        "NUMERO",
                        "NOMBRE"));
        DATASETS.put(
                BoundaryKind.NEIGHBOURHOOD,
                new Dataset(
                        FOLDER + "da_cartografiaBarrio-4326.geojson", "NUMBARRIO", "NOMBARRIO"));
    }

    // The files are 0.6 MB and 1.8 MB; the limit keeps a hostile or misrouted answer from filling
    // the memory of the backend.
    private static final int MAX_BODY_BYTES = 20 * 1024 * 1024;

    private record Dataset(String path, String numberField, String nameField) {}

    private final RestClient http;
    private final String baseUrl;
    private final BoundaryFileReader reader;

    OpenDataMalagaClient(OpenDataProperties properties, SslBundles sslBundles, JsonMapper json) {
        // The JDK client never follows a redirect by default, so a 3xx is an answer it cannot read.
        var builder =
                HttpClient.newBuilder()
                        .connectTimeout(properties.timeout())
                        .sslContext(sslBundles.getBundle(SSL_BUNDLE).createSslContext());
        var proxy = properties.proxy();
        if (proxy != null) {
            // The deployment has no other way out (ADR-0011): the proxy is the only service with
            // internet. Unresolved, so the name is resolved by the JDK when it connects.
            builder.proxy(
                    ProxySelector.of(
                            InetSocketAddress.createUnresolved(proxy.getHost(), proxy.getPort())));
        }
        var requests = new JdkClientHttpRequestFactory(builder.build());
        requests.setReadTimeout(properties.timeout());
        // No Accept-Encoding: the portal (Apache) adds -gzip to the ETag of a compressed answer and
        // then never matches that ETag in If-None-Match, so every check would download the whole
        // file instead of getting a 304 (seen on 2026-11-30).
        requests.enableCompression(false);
        this.baseUrl = properties.baseUrl().toString().replaceAll("/+$", "");
        this.http = RestClient.builder().requestFactory(requests).build();
        this.reader = new BoundaryFileReader(json);
    }

    @Override
    public BoundaryDownload download(BoundaryKind kind, Optional<String> etag) {
        var dataset = DATASETS.get(kind);
        var url = baseUrl + dataset.path();
        try {
            return http.get()
                    .uri(url)
                    .headers(headers -> etag.ifPresent(headers::setIfNoneMatch))
                    .exchange(
                            (request, response) -> {
                                var status = response.getStatusCode();
                                if (status.isSameCodeAs(HttpStatus.NOT_MODIFIED)
                                        && etag.isPresent()) {
                                    return new BoundaryDownload.NotModified();
                                }
                                if (!status.isSameCodeAs(HttpStatus.OK)) {
                                    throw new BoundaryDownloadException(
                                            "the portal answered " + status.value());
                                }
                                var bytes = boundedBody(response.getBody());
                                var headers = response.getHeaders();
                                var polygons =
                                        reader.read(
                                                new String(bytes, StandardCharsets.UTF_8),
                                                dataset.numberField(),
                                                dataset.nameField());
                                return new BoundaryDownload.Downloaded(
                                        new BoundaryCopy(
                                                kind,
                                                url,
                                                headers.getETag(),
                                                lastModified(headers),
                                                sha256(bytes),
                                                polygons));
                            });
        } catch (ResourceAccessException e) {
            throw unreachable("the portal could not be reached", e);
        } catch (RestClientException e) {
            // The headers arrived but the body did not, for example past the read timeout.
            throw unreachable("the portal stopped answering", e);
        }
    }

    // Content-Length can be missing (chunked) or false, so the limit is on the bytes actually read.
    private static byte[] boundedBody(InputStream stream) throws IOException {
        byte[] bytes = stream.readNBytes(MAX_BODY_BYTES + 1);
        if (bytes.length > MAX_BODY_BYTES) {
            throw new BoundaryDownloadException(
                    "the portal answered more than " + MAX_BODY_BYTES + " bytes");
        }
        return bytes;
    }

    // A date the backend cannot read is not an error: the hash still tells whether the file
    // changed.
    private static Instant lastModified(HttpHeaders headers) {
        var value = headers.getFirst(HttpHeaders.LAST_MODIFIED);
        if (value == null) {
            return null;
        }
        try {
            return ZonedDateTime.parse(value, DateTimeFormatter.RFC_1123_DATE_TIME).toInstant();
        } catch (DateTimeParseException e) {
            return null;
        }
    }

    private static String sha256(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException e) {
            // Every JDK must provide SHA-256 (java.security.MessageDigest).
            throw new IllegalStateException("SHA-256 is not available", e);
        }
    }

    // The message names the type of the cause (a timeout, a refused connection, a certificate the
    // client does not trust), which is what tells an outage from a misconfiguration.
    private static BoundaryDownloadException unreachable(String what, Exception e) {
        Throwable cause = e;
        while (cause.getCause() != null) {
            cause = cause.getCause();
        }
        return new BoundaryDownloadException(
                what + " (" + cause.getClass().getSimpleName() + ": " + cause.getMessage() + ")",
                e);
    }
}
