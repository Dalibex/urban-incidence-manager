package es.uma.urbanpulse.urbancontext;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Queue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * A fake Málaga open data portal on the loopback interface, with the JDK {@code HttpServer}: no
 * test reaches the real one. Each path serves a file with its {@code ETag}, and answers {@code 304}
 * to an {@code If-None-Match} with that tag, as the portal does; a scripted answer takes the place
 * of the next call to its path. The server keeps every request.
 *
 * <p>Like the Apache of the portal, it answers a request that accepts gzip with {@code -gzip} added
 * to the tag, and never matches that tag again; the body stays uncompressed, which is all the tests
 * need.
 */
final class FakeOpenDataPortal implements AutoCloseable {

    static final String FOLDER = "/recursos/urbanismoEInfraestructura/planimetria/callejero/";
    static final String DISTRICTS = FOLDER + "da_cartografiaDistritoMunicipal-4326.geojson";
    static final String NEIGHBOURHOODS = FOLDER + "da_cartografiaBarrio-4326.geojson";

    static final String LAST_MODIFIED = "Thu, 08 Oct 2026 11:58:40 GMT";

    record Answer(int status, String body, String etag, Duration delay) {

        Answer after(Duration wait) {
            return new Answer(status, body, etag, wait);
        }
    }

    /** One request: its path and the {@code If-None-Match} it sent, or null. */
    record Request(String path, String ifNoneMatch) {}

    static Answer file(String body, String etag) {
        return new Answer(200, body, etag, Duration.ZERO);
    }

    static Answer httpStatus(int status) {
        return new Answer(status, "<html>scripted</html>", null, Duration.ZERO);
    }

    private final HttpServer server;
    private final ExecutorService threads = Executors.newCachedThreadPool();
    private final Map<String, Answer> files = new ConcurrentHashMap<>();
    private final Map<String, Queue<Answer>> scripts = new ConcurrentHashMap<>();
    private final List<Request> requests = new ArrayList<>();
    private volatile CountDownLatch gate;

    private FakeOpenDataPortal() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/", this::answer);
        // One thread per call, so two checks at once are answered at once.
        server.setExecutor(threads);
        server.start();
    }

    static FakeOpenDataPortal start() {
        try {
            return new FakeOpenDataPortal();
        } catch (IOException e) {
            throw new IllegalStateException("The fake portal could not start", e);
        }
    }

    URI baseUrl() {
        return URI.create("http://127.0.0.1:" + server.getAddress().getPort());
    }

    /** No file, no script, no requests kept and no gate: every path answers 404. */
    void reset() {
        files.clear();
        scripts.clear();
        synchronized (requests) {
            requests.clear();
        }
        gate = null;
    }

    /** From now on, this path serves this file. */
    void serve(String path, String body, String etag) {
        files.put(path, file(body, etag));
    }

    /** The next calls to this path take these answers, in order; after them, the file it serves. */
    void answerNext(String path, Answer... answers) {
        scripts.computeIfAbsent(path, p -> new ConcurrentLinkedQueue<>()).addAll(List.of(answers));
    }

    /** No call is answered until {@code calls} calls have arrived, or 5 s have passed. */
    void holdAnswersUntil(int calls) {
        gate = new CountDownLatch(calls);
    }

    List<Request> requests() {
        synchronized (requests) {
            return List.copyOf(requests);
        }
    }

    @Override
    public void close() {
        server.stop(0);
        threads.shutdownNow();
    }

    private void answer(HttpExchange exchange) throws IOException {
        var path = exchange.getRequestURI().getPath();
        var ifNoneMatch = exchange.getRequestHeaders().getFirst("If-None-Match");
        synchronized (requests) {
            requests.add(new Request(path, ifNoneMatch));
        }
        try {
            CountDownLatch waiting = gate;
            if (waiting != null) {
                waiting.countDown();
                waiting.await(5, TimeUnit.SECONDS);
            }
            var answer = next(path);
            Thread.sleep(answer.delay().toMillis());
            var acceptEncoding = exchange.getRequestHeaders().getFirst("Accept-Encoding");
            var etag =
                    answer.etag() != null
                                    && acceptEncoding != null
                                    && acceptEncoding.contains("gzip")
                            ? answer.etag().replaceAll("\"$", "-gzip\"")
                            : answer.etag();
            if (answer.status() == 200
                    && answer.etag() != null
                    && answer.etag().equals(ifNoneMatch)) {
                exchange.getResponseHeaders().add("ETag", etag);
                exchange.sendResponseHeaders(304, -1);
                return;
            }
            byte[] bytes = answer.body().getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/geo+json");
            if (etag != null) {
                exchange.getResponseHeaders().add("ETag", etag);
                exchange.getResponseHeaders().add("Last-Modified", LAST_MODIFIED);
            }
            exchange.sendResponseHeaders(answer.status(), bytes.length);
            exchange.getResponseBody().write(bytes);
        } catch (IOException e) {
            // The client gave up first (a timeout): there is nobody left to answer.
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } finally {
            exchange.close();
        }
    }

    private Answer next(String path) {
        var script = scripts.get(path);
        var scripted = script == null ? null : script.poll();
        if (scripted != null) {
            return scripted;
        }
        return files.getOrDefault(path, httpStatus(404));
    }
}
