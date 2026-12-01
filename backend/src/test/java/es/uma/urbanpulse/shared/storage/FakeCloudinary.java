package es.uma.urbanpulse.shared.storage;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Queue;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.stream.Collectors;

/**
 * A fake Cloudinary on the loopback interface, with the JDK {@code HttpServer}: no test reaches the
 * real one (ADR-0027). It keeps the assets in memory and answers the calls {@link
 * CloudinaryStorage} makes, checking their signatures and credentials as Cloudinary does: upload,
 * destroy, the admin listing and lookup, and the signed delivery of {@code authenticated} assets.
 *
 * <p>A test can script the next answers ({@link #failNext}), refuse every upload of a key ({@link
 * #refuseEveryUploadOf}), deliver other bytes than the stored ones ({@link #deliverOtherBytesFor})
 * and read every request it received ({@link #requests()}).
 */
public final class FakeCloudinary implements AutoCloseable {

    public static final String CLOUD = "urbanpulse-test";
    public static final String API_KEY = "123456789012345";
    public static final String API_SECRET = "fake-secret-never-real";
    public static final String PREFIX = "urbanpulse/evidence";

    /** A scripted answer to the next request, instead of the real one. */
    public record Failure(int status, Duration delay, String message) {

        /** A status after a delay, with a message that names neither the image nor the file. */
        public Failure(int status, Duration delay) {
            this(status, delay, "scripted");
        }

        public static Failure status(int status) {
            return status(status, "scripted");
        }

        /** An answer with this status and the error message Cloudinary would write. */
        public static Failure status(int status, String message) {
            return new Failure(status, Duration.ZERO, message);
        }

        public static Failure slow(Duration delay) {
            return new Failure(0, delay, "");
        }
    }

    /** A request as the fake received it: method, path and query. */
    public record Request(String method, String path) {}

    private record Asset(byte[] bytes, Instant createdAt) {}

    private final HttpServer server;
    private final ExecutorService threads = Executors.newCachedThreadPool();
    private final Map<String, Asset> assets = new ConcurrentHashMap<>();
    private final Queue<Failure> script = new ConcurrentLinkedQueue<>();
    private final List<Request> requests = new CopyOnWriteArrayList<>();
    private final Set<String> refusedUploads = ConcurrentHashMap.newKeySet();
    private final Set<String> otherBytesDelivered = ConcurrentHashMap.newKeySet();
    private final Map<String, Integer> deliveredWithoutLength = new ConcurrentHashMap<>();
    private volatile int pageSize = 500;
    private volatile Instant now = Instant.parse("2026-11-30T10:00:00Z");

    private FakeCloudinary() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/", this::answer);
        server.setExecutor(threads);
        server.start();
    }

    public static FakeCloudinary start() throws IOException {
        return new FakeCloudinary();
    }

    public URI baseUrl() {
        return URI.create("http://localhost:" + server.getAddress().getPort());
    }

    /** The properties of a {@link CloudinaryStorage} that talks to this fake. */
    public CloudinaryProperties properties(Duration timeout) {
        return properties(timeout, PREFIX);
    }

    /** The same, under another folder of the account, as another environment would use. */
    public CloudinaryProperties properties(Duration timeout, String prefix) {
        return new CloudinaryProperties(
                CLOUD,
                API_KEY,
                API_SECRET,
                prefix,
                baseUrl(),
                baseUrl(),
                null,
                timeout,
                timeout,
                timeout);
    }

    /** A {@link CloudinaryStorage} that talks to this fake, for the tests of other packages. */
    public StorageService storage(Duration timeout, java.time.Clock clock) {
        return storage(timeout, clock, PREFIX);
    }

    /** A {@link CloudinaryStorage} on another folder of the same account. */
    public StorageService storage(Duration timeout, java.time.Clock clock, String prefix) {
        return new CloudinaryStorage(
                properties(timeout, prefix),
                tools.jackson.databind.json.JsonMapper.builder().build(),
                clock);
    }

    /** The answers of the next requests, one per request, before the real ones resume. */
    public void failNext(Failure... failures) {
        script.addAll(List.of(failures));
    }

    /** Refuses with {@code 400} every upload of the key, as Cloudinary does with a bad image. */
    public void refuseEveryUploadOf(String key) {
        refusedUploads.add(PREFIX + "/" + key);
    }

    /** Delivers other bytes than the stored ones for the key, as a corrupt copy would. */
    public void deliverOtherBytesFor(String key) {
        otherBytesDelivered.add(PREFIX + "/" + key);
    }

    /** Delivers {@code size} bytes for the key, chunked, without a {@code Content-Length}. */
    public void deliverWithoutLengthFor(String key, int size) {
        deliveredWithoutLength.put(PREFIX + "/" + key, size);
    }

    /** How many assets a page of the listing holds, to test the pages. */
    public void pageSize(int size) {
        this.pageSize = size;
    }

    /** The instant the next stored assets get as {@code created_at}. */
    public void now(Instant instant) {
        this.now = instant;
    }

    public List<Request> requests() {
        return List.copyOf(requests);
    }

    public void clearRequests() {
        requests.clear();
    }

    public boolean has(String key) {
        return assets.containsKey(PREFIX + "/" + key);
    }

    /** Whether there is an asset for the key under another folder of the account. */
    public boolean has(String prefix, String key) {
        return assets.containsKey(prefix + "/" + key);
    }

    public byte[] bytesOf(String key) {
        return assets.get(PREFIX + "/" + key).bytes();
    }

    /** Stores an asset as if uploaded earlier, at {@code createdAt}. */
    public void store(String key, byte[] bytes, Instant createdAt) {
        store(PREFIX, key, bytes, createdAt);
    }

    /** Stores an asset under another folder of the account, as another environment would. */
    public void store(String prefix, String key, byte[] bytes, Instant createdAt) {
        assets.put(prefix + "/" + key, new Asset(bytes.clone(), createdAt));
    }

    public void reset() {
        assets.clear();
        script.clear();
        requests.clear();
        refusedUploads.clear();
        otherBytesDelivered.clear();
        deliveredWithoutLength.clear();
        pageSize = 500;
    }

    @Override
    public void close() {
        server.stop(0);
        threads.shutdownNow();
    }

    private void answer(HttpExchange exchange) throws IOException {
        try (exchange) {
            var uri = exchange.getRequestURI();
            requests.add(
                    new Request(
                            exchange.getRequestMethod(),
                            uri.getRawPath()
                                    + (uri.getRawQuery() == null ? "" : "?" + uri.getRawQuery())));
            var body = exchange.getRequestBody().readAllBytes();
            var failure = script.poll();
            if (failure != null) {
                if (!failure.delay().isZero()) {
                    sleep(failure.delay());
                }
                if (failure.status() > 0) {
                    send(
                            exchange,
                            failure.status(),
                            "{\"error\":{\"message\":\"" + failure.message() + "\"}}");
                    return;
                }
            }
            route(exchange, uri, body);
        }
    }

    private void route(HttpExchange exchange, URI uri, byte[] body) throws IOException {
        var path = uri.getRawPath();
        var api = "/v1_1/" + CLOUD;
        var resources = api + "/resources/image/authenticated";
        var delivery = "/" + CLOUD + "/image/authenticated/";
        if (path.equals(api + "/image/upload") && isPost(exchange)) {
            upload(exchange, body);
        } else if (path.equals(api + "/image/destroy") && isPost(exchange)) {
            destroy(exchange, body);
        } else if (path.equals(resources) && isGet(exchange)) {
            if (requireBasic(exchange)) {
                list(exchange, query(uri.getRawQuery()));
            }
        } else if (path.startsWith(resources + "/") && isGet(exchange)) {
            if (requireBasic(exchange)) {
                var publicId = path.substring(resources.length() + 1);
                if (assets.containsKey(publicId)) {
                    send(exchange, 200, "{\"public_id\":\"" + publicId + "\"}");
                } else {
                    send(exchange, 404, "{\"error\":{\"message\":\"Resource not found\"}}");
                }
            }
        } else if (path.startsWith(delivery) && isGet(exchange)) {
            deliver(exchange, path.substring(delivery.length()));
        } else {
            send(exchange, 404, "{\"error\":{\"message\":\"no route\"}}");
        }
    }

    private void upload(HttpExchange exchange, byte[] body) throws IOException {
        var contentType = exchange.getRequestHeaders().getFirst("Content-Type");
        var boundary = contentType.substring(contentType.indexOf("boundary=") + 9);
        var fields = new HashMap<String, String>();
        byte[] file = null;
        var text = new String(body, StandardCharsets.ISO_8859_1);
        for (var part : text.split("--" + boundary)) {
            int headersEnd = part.indexOf("\r\n\r\n");
            if (headersEnd < 0) {
                continue;
            }
            var headers = part.substring(0, headersEnd);
            var value = part.substring(headersEnd + 4, part.length() - 2);
            var name = headers.replaceAll("(?s).*name=\"([^\"]+)\".*", "$1");
            if ("file".equals(name)) {
                file = value.getBytes(StandardCharsets.ISO_8859_1);
            } else {
                fields.put(
                        name,
                        new String(
                                value.getBytes(StandardCharsets.ISO_8859_1),
                                StandardCharsets.UTF_8));
            }
        }
        if (!validSignature(fields) || file == null) {
            send(exchange, 401, "{\"error\":{\"message\":\"Invalid Signature\"}}");
            return;
        }
        if (!"authenticated".equals(fields.get("type"))) {
            send(exchange, 400, "{\"error\":{\"message\":\"only authenticated in this fake\"}}");
            return;
        }
        var publicId = fields.get("public_id");
        if (refusedUploads.contains(publicId)) {
            send(exchange, 400, "{\"error\":{\"message\":\"Invalid image file\"}}");
            return;
        }
        if (assets.containsKey(publicId) && "false".equals(fields.get("overwrite"))) {
            send(exchange, 200, "{\"public_id\":\"" + publicId + "\",\"existing\":true}");
            return;
        }
        assets.put(publicId, new Asset(file, now));
        send(exchange, 200, "{\"public_id\":\"" + publicId + "\",\"existing\":false}");
    }

    private void destroy(HttpExchange exchange, byte[] body) throws IOException {
        var fields = query(new String(body, StandardCharsets.UTF_8));
        if (!validSignature(fields)) {
            send(exchange, 401, "{\"error\":{\"message\":\"Invalid Signature\"}}");
            return;
        }
        var removed = assets.remove(fields.get("public_id")) != null;
        send(exchange, 200, "{\"result\":\"" + (removed ? "ok" : "not found") + "\"}");
    }

    private void list(HttpExchange exchange, Map<String, String> query) throws IOException {
        var prefix = query.getOrDefault("prefix", "");
        var all =
                new TreeMap<>(assets)
                        .entrySet().stream()
                                .filter(asset -> asset.getKey().startsWith(prefix))
                                .toList();
        int from = Integer.parseInt(query.getOrDefault("next_cursor", "0"));
        int size = Math.min(pageSize, Integer.parseInt(query.getOrDefault("max_results", "10")));
        var page = all.subList(Math.min(from, all.size()), Math.min(from + size, all.size()));
        var resources =
                page.stream()
                        .map(
                                asset ->
                                        "{\"public_id\":\""
                                                + asset.getKey()
                                                + "\",\"created_at\":\""
                                                + asset.getValue().createdAt()
                                                + "\"}")
                        .collect(Collectors.joining(","));
        var next = from + size < all.size() ? ",\"next_cursor\":\"" + (from + size) + "\"" : "";
        send(exchange, 200, "{\"resources\":[" + resources + "]" + next + "}");
    }

    private void deliver(HttpExchange exchange, String signedPath) throws IOException {
        if (!signedPath.startsWith("s--") || signedPath.indexOf("--/", 3) < 0) {
            send(exchange, 401, "");
            return;
        }
        int end = signedPath.indexOf("--/", 3);
        var signature = signedPath.substring(3, end);
        var publicId = signedPath.substring(end + 3);
        var expected =
                Base64.getUrlEncoder()
                        .withoutPadding()
                        .encodeToString(sha1(publicId + API_SECRET))
                        .substring(0, 8);
        if (!expected.equals(signature)) {
            send(exchange, 401, "");
            return;
        }
        var asset = assets.get(publicId);
        if (asset == null) {
            send(exchange, 404, "");
            return;
        }
        var withoutLength = deliveredWithoutLength.get(publicId);
        if (withoutLength != null) {
            exchange.getResponseHeaders().set("Content-Type", "application/octet-stream");
            // 0: chunked, without a Content-Length.
            exchange.sendResponseHeaders(200, 0);
            var chunk = new byte[64 * 1024];
            try {
                for (int sent = 0; sent < withoutLength; sent += chunk.length) {
                    exchange.getResponseBody().write(chunk);
                }
            } catch (IOException clientStoppedReading) {
                // The storage drops the answer past its limit.
            }
            return;
        }
        var bytes = asset.bytes();
        if (otherBytesDelivered.contains(publicId)) {
            bytes = bytes.clone();
            bytes[bytes.length - 1] ^= 1;
        }
        exchange.getResponseHeaders().set("Content-Type", "application/octet-stream");
        exchange.sendResponseHeaders(200, bytes.length);
        exchange.getResponseBody().write(bytes);
    }

    private static boolean validSignature(Map<String, String> fields) {
        if (!API_KEY.equals(fields.get("api_key")) || fields.get("signature") == null) {
            return false;
        }
        var toSign =
                new TreeMap<>(fields)
                        .entrySet().stream()
                                .filter(
                                        field ->
                                                !List.of("signature", "api_key", "file")
                                                        .contains(field.getKey()))
                                .map(field -> field.getKey() + "=" + field.getValue())
                                .collect(Collectors.joining("&"));
        return HexFormat.of().formatHex(sha1(toSign + API_SECRET)).equals(fields.get("signature"));
    }

    private static boolean requireBasicCredentials(HttpExchange exchange) {
        var expected =
                "Basic "
                        + Base64.getEncoder()
                                .encodeToString(
                                        (API_KEY + ":" + API_SECRET)
                                                .getBytes(StandardCharsets.UTF_8));
        return expected.equals(exchange.getRequestHeaders().getFirst("Authorization"));
    }

    private boolean requireBasic(HttpExchange exchange) throws IOException {
        if (requireBasicCredentials(exchange)) {
            return true;
        }
        send(exchange, 401, "{\"error\":{\"message\":\"Invalid credentials\"}}");
        return false;
    }

    private static Map<String, String> query(String raw) {
        var values = new HashMap<String, String>();
        if (raw == null || raw.isEmpty()) {
            return values;
        }
        for (var pair : raw.split("&")) {
            int equals = pair.indexOf('=');
            values.put(
                    URLDecoder.decode(pair.substring(0, equals), StandardCharsets.UTF_8),
                    URLDecoder.decode(pair.substring(equals + 1), StandardCharsets.UTF_8));
        }
        return values;
    }

    private static boolean isPost(HttpExchange exchange) {
        return "POST".equals(exchange.getRequestMethod());
    }

    private static boolean isGet(HttpExchange exchange) {
        return "GET".equals(exchange.getRequestMethod());
    }

    private static void send(HttpExchange exchange, int status, String body) throws IOException {
        var bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, bytes.length == 0 ? -1 : bytes.length);
        if (bytes.length > 0) {
            exchange.getResponseBody().write(bytes);
        }
    }

    private static void sleep(Duration delay) {
        try {
            Thread.sleep(delay);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private static byte[] sha1(String text) {
        try {
            return MessageDigest.getInstance("SHA-1").digest(text.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Whether a text holds the address of this fake: a URL of the provider. */
    public boolean appearsIn(String text) {
        return text.contains(baseUrl().getAuthority()) || text.contains("/image/authenticated/");
    }

    /** The paths of the requests received, for assertions. */
    public List<String> paths() {
        var paths = new ArrayList<String>();
        requests.forEach(request -> paths.add(request.method() + " " + request.path()));
        return paths;
    }
}
