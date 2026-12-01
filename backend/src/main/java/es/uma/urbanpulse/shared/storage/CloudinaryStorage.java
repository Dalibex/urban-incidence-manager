package es.uma.urbanpulse.shared.storage;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.ProxySelector;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpResponse.BodyHandler;
import java.net.http.HttpResponse.BodySubscriber;
import java.net.http.HttpResponse.BodySubscribers;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Flow;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.Supplier;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Stores the files in Cloudinary through its REST API (ADR-0027), as {@code authenticated} image
 * assets, which Cloudinary only delivers through a signed URL. Each file is the asset {@code
 * <prefix>/<key>}; the backend reads it back and serves it itself, so no URL of Cloudinary ever
 * leaves this class: the signed delivery URL is built for one call and is never returned, stored or
 * logged. No transformation is ever asked for: Cloudinary only stores and returns the bytes.
 *
 * <p>Failures (ADR-0027, *Failures*): every call has a connection timeout and a total timeout. No
 * network, a timeout, a {@code 5xx} or a {@code 429} is a {@link StorageUnavailableException}; any
 * other refusal is a {@link StorageException}, and a {@code 400} to an upload whose message is
 * about the image or the file (such as {@code Invalid image file}), the content itself refused, a
 * {@link StorageRefusedContentException}. An upload is never retried here (the mobile app retries
 * it, and a repeated photo is answered from its SHA-256); a read is retried once, because it is
 * idempotent.
 *
 * <p>The upload and the deletion are signed with the API secret as Cloudinary's signature
 * specification says (SHA-1 of the sorted parameters followed by the secret); the admin API, which
 * lists the files and tells whether one exists, takes the key and the secret as Basic credentials.
 * The admin API is limited to 500 calls an hour on the Free plan: only the one-off processes call
 * it, and they list a page of 500 files per call.
 */
class CloudinaryStorage implements StorageService {

    private static final String RESOURCE_TYPE = "image";
    private static final String DELIVERY_TYPE = "authenticated";
    private static final int BAD_REQUEST = 400;
    // How Cloudinary names a refusal of the uploaded content itself (Invalid image file, Image file
    // is corrupt, Maximum image size, File size too large).
    private static final Pattern CONTENT_REFUSAL =
            Pattern.compile("\\b(image|file)\\b", Pattern.CASE_INSENSITIVE);
    private static final int NOT_FOUND = 404;
    private static final int TOO_MANY_REQUESTS = 429;
    // The largest file Cloudinary Free accepts is 10 MB, and the backend refuses larger photos
    // first; the limit keeps a hostile or misrouted answer from filling the memory.
    private static final long MAX_BODY_BYTES = 32L * 1024 * 1024;
    // The largest page of the admin API.
    private static final int PAGE_SIZE = 500;
    // A delivery signature is the first 8 characters of the digest (delivery_url_signatures).
    private static final int DELIVERY_SIGNATURE_LENGTH = 8;

    private final CloudinaryProperties account;
    private final HttpClient http;
    private final JsonMapper json;
    private final Clock clock;
    private final String apiRoot;
    private final String deliveryRoot;
    private final String basicCredentials;

    CloudinaryStorage(CloudinaryProperties account, JsonMapper json, Clock clock) {
        account.requireComplete();
        this.account = account;
        this.json = json;
        this.clock = clock;
        // The JDK client never follows a redirect by default, so a 3xx is an answer it refuses.
        var builder = HttpClient.newBuilder().connectTimeout(account.connectTimeout());
        if (account.proxy() != null) {
            // The deployment has no other way out (ADR-0011). Unresolved, so the JDK resolves the
            // name when it connects.
            builder.proxy(
                    ProxySelector.of(
                            InetSocketAddress.createUnresolved(
                                    account.proxy().getHost(), account.proxy().getPort())));
        }
        this.http = builder.build();
        this.apiRoot = withoutTrailingSlash(account.apiBaseUrl()) + "/v1_1/" + account.cloudName();
        this.deliveryRoot =
                withoutTrailingSlash(account.deliveryBaseUrl()) + "/" + account.cloudName();
        this.basicCredentials =
                "Basic "
                        + Base64.getEncoder()
                                .encodeToString(
                                        (account.apiKey() + ":" + account.apiSecret())
                                                .getBytes(StandardCharsets.UTF_8));
    }

    @Override
    public String put(byte[] content) {
        var key = StorageKeys.newKey();
        upload(key, content);
        return key;
    }

    @Override
    public void put(String key, byte[] content) {
        upload(StorageKeys.require(key), content);
    }

    @Override
    public byte[] get(String key) {
        var publicId = publicIdOf(key);
        var what = "read " + key;
        return onceMore(
                () -> {
                    var response =
                            send(
                                    request(deliveryUrl(publicId), account.readTimeout()).GET(),
                                    account.readTimeout(),
                                    what);
                    if (response.statusCode() == NOT_FOUND) {
                        throw new StorageException("There is no content for " + key);
                    }
                    requireSuccess(response, what);
                    return response.body();
                });
    }

    @Override
    public boolean exists(String key) {
        var publicId = publicIdOf(key);
        var what = "find " + key;
        return onceMore(
                () -> {
                    var response =
                            send(
                                    admin(resourcesPath() + "/" + publicId),
                                    account.readTimeout(),
                                    what);
                    if (response.statusCode() == NOT_FOUND) {
                        return false;
                    }
                    requireSuccess(response, what);
                    return true;
                });
    }

    @Override
    public void delete(String key) {
        var what = "delete " + key;
        var params = new TreeMap<String, String>();
        params.put("public_id", publicIdOf(key));
        params.put("type", DELIVERY_TYPE);
        var response =
                send(
                        request(apiUrl("/" + RESOURCE_TYPE + "/destroy"), account.readTimeout())
                                .header("Content-Type", "application/x-www-form-urlencoded")
                                .POST(HttpRequest.BodyPublishers.ofString(formOf(signed(params)))),
                        account.readTimeout(),
                        what);
        requireSuccess(response, what);
        // "not found" is a deletion with nothing to do, as in the local storage.
        var result = read(response, what).path("result").asString("");
        if (!"ok".equals(result) && !"not found".equals(result)) {
            throw new StorageException("Cloudinary did not " + what + ": " + result);
        }
    }

    @Override
    public List<StoredFile> list() {
        var what = "list the files";
        var files = new ArrayList<StoredFile>();
        var folder = account.prefix() + "/";
        String cursor = null;
        do {
            var query =
                    "?prefix="
                            + encode(folder)
                            + "&max_results="
                            + PAGE_SIZE
                            + (cursor == null ? "" : "&next_cursor=" + encode(cursor));
            var page =
                    onceMore(
                            () -> {
                                var response =
                                        send(
                                                admin(resourcesPath() + query),
                                                account.readTimeout(),
                                                what);
                                requireSuccess(response, what);
                                return read(response, what);
                            });
            for (var resource : page.path("resources")) {
                var publicId = resource.path("public_id").asString("");
                var key = publicId.startsWith(folder) ? publicId.substring(folder.length()) : "";
                if (StorageKeys.isKey(key)) {
                    files.add(
                            new StoredFile(
                                    key, instantOf(resource.path("created_at").asString(""))));
                }
            }
            cursor = page.path("next_cursor").asString("");
        } while (!cursor.isEmpty());
        return files;
    }

    /**
     * Uploads the bytes as the asset of the key. With {@code overwrite=false} Cloudinary answers an
     * asset that already exists without storing anything; a file must never be replaced, so that
     * answer is refused.
     */
    private void upload(String key, byte[] content) {
        var what = "store " + key;
        var params = new TreeMap<String, String>();
        params.put("overwrite", "false");
        params.put("public_id", publicIdOf(key));
        params.put("type", DELIVERY_TYPE);
        var boundary = "urbanpulse-" + UUID.randomUUID();
        var response =
                send(
                        request(apiUrl("/" + RESOURCE_TYPE + "/upload"), account.uploadTimeout())
                                .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                                .POST(
                                        HttpRequest.BodyPublishers.ofByteArray(
                                                multipartOf(boundary, signed(params), content))),
                        account.uploadTimeout(),
                        what);
        if (response.statusCode() == BAD_REQUEST && refusesTheContent(response)) {
            throw new StorageRefusedContentException(
                    "Cloudinary refused the content to " + what + " with " + BAD_REQUEST);
        }
        requireSuccess(response, what);
        if (read(response, what).path("existing").asBoolean(false)) {
            throw new StorageException("There is already content for " + key);
        }
    }

    /**
     * Whether a {@code 400} names the image or the file, such as {@code Invalid image file}: the
     * same photo would be refused again. Any other {@code 400}, a parameter of this class for
     * instance, is a fault of the backend, not of the photo.
     */
    private boolean refusesTheContent(HttpResponse<byte[]> response) {
        try {
            var message = json.readTree(response.body()).path("error").path("message").asString("");
            return CONTENT_REFUSAL.matcher(message).find();
        } catch (JacksonException e) {
            return false;
        }
    }

    /** The parameters with the timestamp, the signature of the secret and the API key. */
    private Map<String, String> signed(TreeMap<String, String> params) {
        params.put("timestamp", String.valueOf(clock.instant().getEpochSecond()));
        var toSign =
                params.entrySet().stream()
                        .map(param -> param.getKey() + "=" + param.getValue())
                        .collect(Collectors.joining("&"));
        var all = new TreeMap<>(params);
        all.put("signature", HexFormat.of().formatHex(sha1(toSign + account.apiSecret())));
        all.put("api_key", account.apiKey());
        return all;
    }

    /**
     * The signed URL of the original file. The signature covers the path after it, here only the
     * public id: no version and no transformation (Cloudinary, delivery URL signatures).
     */
    private URI deliveryUrl(String publicId) {
        var signature =
                Base64.getUrlEncoder()
                        .withoutPadding()
                        .encodeToString(sha1(publicId + account.apiSecret()))
                        .substring(0, DELIVERY_SIGNATURE_LENGTH);
        return URI.create(
                deliveryRoot
                        + "/"
                        + RESOURCE_TYPE
                        + "/"
                        + DELIVERY_TYPE
                        + "/s--"
                        + signature
                        + "--/"
                        + publicId);
    }

    private String publicIdOf(String key) {
        return account.prefix() + "/" + StorageKeys.require(key);
    }

    private static String resourcesPath() {
        return "/resources/" + RESOURCE_TYPE + "/" + DELIVERY_TYPE;
    }

    private HttpRequest.Builder admin(String path) {
        return request(apiUrl(path), account.readTimeout())
                .header("Authorization", basicCredentials)
                .GET();
    }

    private URI apiUrl(String path) {
        return URI.create(apiRoot + path);
    }

    private static HttpRequest.Builder request(URI url, Duration timeout) {
        return HttpRequest.newBuilder(url).timeout(timeout);
    }

    /**
     * Sends the request and waits for the whole answer at most {@code timeout}.
     *
     * @throws StorageUnavailableException without the network, past the timeout, or on a {@code
     *     5xx} or a {@code 429}
     */
    private HttpResponse<byte[]> send(HttpRequest.Builder builder, Duration timeout, String what) {
        CompletableFuture<HttpResponse<byte[]>> call =
                http.sendAsync(builder.build(), boundedBody());
        HttpResponse<byte[]> response;
        try {
            response = call.get(timeout.toMillis(), TimeUnit.MILLISECONDS);
        } catch (TimeoutException e) {
            call.cancel(true);
            throw new StorageUnavailableException("Cloudinary did not answer in time to " + what);
        } catch (ExecutionException e) {
            // The cause is named by its type only: the message of some causes holds the URL, which
            // may be a signed delivery URL.
            throw new StorageUnavailableException(
                    "Cloudinary could not be reached to "
                            + what
                            + " ("
                            + e.getCause().getClass().getSimpleName()
                            + ")");
        } catch (InterruptedException e) {
            call.cancel(true);
            Thread.currentThread().interrupt();
            throw new StorageUnavailableException("Interrupted while waiting to " + what);
        }
        if (response.statusCode() == TOO_MANY_REQUESTS || response.statusCode() >= 500) {
            throw new StorageUnavailableException(
                    "Cloudinary answered " + response.statusCode() + " to " + what);
        }
        if (response.body() == null) {
            throw new StorageException("Cloudinary answered more than the limit to " + what);
        }
        return response;
    }

    // A declared length over the limit is refused before the body is read; an answer without one
    // (chunked) is read up to the limit and dropped past it.
    private static BodyHandler<byte[]> boundedBody() {
        return info -> {
            long length = info.headers().firstValueAsLong("Content-Length").orElse(-1);
            if (length > MAX_BODY_BYTES) {
                return BodySubscribers.replacing(null);
            }
            return new BoundedBody(MAX_BODY_BYTES);
        };
    }

    /**
     * Collects a body up to a limit. Past it, it stops reading and completes with {@code null},
     * which {@link #send} refuses.
     */
    private static final class BoundedBody implements BodySubscriber<byte[]> {

        private final long limit;
        private final ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        private final CompletableFuture<byte[]> body = new CompletableFuture<>();
        private Flow.Subscription subscription;

        BoundedBody(long limit) {
            this.limit = limit;
        }

        @Override
        public CompletionStage<byte[]> getBody() {
            // A view that cannot complete the body: only this subscriber does.
            return body.minimalCompletionStage();
        }

        @Override
        public void onSubscribe(Flow.Subscription subscription) {
            this.subscription = subscription;
            subscription.request(Long.MAX_VALUE);
        }

        @Override
        public void onNext(List<ByteBuffer> buffers) {
            if (body.isDone()) {
                return;
            }
            for (var buffer : buffers) {
                if (bytes.size() + (long) buffer.remaining() > limit) {
                    subscription.cancel();
                    body.complete(null);
                    return;
                }
                var chunk = new byte[buffer.remaining()];
                buffer.get(chunk);
                bytes.writeBytes(chunk);
            }
        }

        @Override
        public void onError(Throwable throwable) {
            body.completeExceptionally(throwable);
        }

        @Override
        public void onComplete() {
            body.complete(bytes.toByteArray());
        }
    }

    private static void requireSuccess(HttpResponse<byte[]> response, String what) {
        if (response.statusCode() < 200 || response.statusCode() >= 300) {
            throw new StorageException(
                    "Cloudinary refused to " + what + " with " + response.statusCode());
        }
    }

    private JsonNode read(HttpResponse<byte[]> response, String what) {
        try {
            return json.readTree(response.body());
        } catch (JacksonException e) {
            throw new StorageException("Cloudinary answered what cannot be read to " + what);
        }
    }

    /** Runs a read, and once more if the provider was unavailable (ADR-0027, *Failures*). */
    private static <T> T onceMore(Supplier<T> read) {
        try {
            return read.get();
        } catch (StorageUnavailableException firstFailure) {
            return read.get();
        }
    }

    private static byte[] multipartOf(String boundary, Map<String, String> fields, byte[] file) {
        var body = new ByteArrayOutputStream(file.length + 1024);
        try {
            for (var field : fields.entrySet()) {
                body.write(
                        ("--"
                                        + boundary
                                        + "\r\nContent-Disposition: form-data; name=\""
                                        + field.getKey()
                                        + "\"\r\n\r\n"
                                        + field.getValue()
                                        + "\r\n")
                                .getBytes(StandardCharsets.UTF_8));
            }
            body.write(
                    ("--"
                                    + boundary
                                    + "\r\nContent-Disposition: form-data; name=\"file\";"
                                    + " filename=\"file\"\r\n"
                                    + "Content-Type: application/octet-stream\r\n\r\n")
                            .getBytes(StandardCharsets.UTF_8));
            body.write(file);
            body.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
        } catch (IOException e) {
            // A ByteArrayOutputStream never fails to write.
            throw new IllegalStateException(e);
        }
        return body.toByteArray();
    }

    private static String formOf(Map<String, String> fields) {
        return fields.entrySet().stream()
                .map(field -> encode(field.getKey()) + "=" + encode(field.getValue()))
                .collect(Collectors.joining("&"));
    }

    private static String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }

    private static Instant instantOf(String createdAt) {
        try {
            return Instant.parse(createdAt);
        } catch (DateTimeParseException e) {
            throw new StorageException("Cloudinary listed a file without a valid created_at");
        }
    }

    private static String withoutTrailingSlash(URI url) {
        var text = url.toString();
        return text.endsWith("/") ? text.substring(0, text.length() - 1) : text;
    }

    // SHA-1 is the digest of Cloudinary's signature specification, not a choice of this class: the
    // secret is what makes the signature unforgeable.
    private static byte[] sha1(String text) {
        try {
            return MessageDigest.getInstance("SHA-1").digest(text.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException e) {
            // Every Java platform must provide SHA-1 (MessageDigest specification).
            throw new IllegalStateException("SHA-1 is not available", e);
        }
    }
}
