package es.uma.urbanpulse.shared.web;

import java.net.URI;
import java.util.Locale;
import java.util.Set;

/**
 * The rules for the addresses the backend calls out to, from the environment: the base URL of an
 * external provider and the forward proxy in front of it (ADR-0011, ADR-0018, ADR-0027). One place,
 * so a fix reaches every provider.
 */
public final class OutboundUrls {

    private static final Set<String> LOOPBACK_HOSTS = Set.of("localhost", "127.0.0.1", "[::1]");

    private OutboundUrls() {}

    /**
     * A base URL that does not send what the backend sends (positions, photos, the signature of a
     * secret) in clear text to a remote host, to a place the URL smuggles in (user info, query) or
     * to anything but HTTP. Plain http is only for a fake server on this machine.
     *
     * @param property the name of the property, for the message
     * @throws IllegalArgumentException naming the property and the reason
     */
    public static void requireSafeBaseUrl(URI url, String property) {
        if (url == null) {
            throw new IllegalArgumentException(property + " is required");
        }
        if (url.getHost() == null) {
            throw new IllegalArgumentException(property + " must have a host");
        }
        boolean https = "https".equalsIgnoreCase(url.getScheme());
        boolean loopbackHttp =
                "http".equalsIgnoreCase(url.getScheme())
                        && LOOPBACK_HOSTS.contains(url.getHost().toLowerCase(Locale.ROOT));
        if (!https && !loopbackHttp) {
            throw new IllegalArgumentException(
                    property + " must be https, or http only for localhost");
        }
        if (url.getRawUserInfo() != null
                || url.getRawQuery() != null
                || url.getRawFragment() != null) {
            throw new IllegalArgumentException(
                    property + " must not have user info, a query or a fragment");
        }
    }

    /**
     * A forward proxy that only tunnels the HTTPS calls with CONNECT, so TLS stays end to end with
     * the provider and the proxy never sees the content: {@code http://host:port} and nothing else.
     *
     * @param property the name of the property, for the message
     * @throws IllegalArgumentException naming the property and the reason
     */
    public static void requireProxy(URI url, String property) {
        if (!"http".equalsIgnoreCase(url.getScheme())) {
            throw new IllegalArgumentException(property + " must be http");
        }
        if (url.getHost() == null || url.getPort() < 0) {
            throw new IllegalArgumentException(property + " must have a host and a port");
        }
        boolean emptyPath =
                url.getRawPath() == null
                        || url.getRawPath().isEmpty()
                        || "/".equals(url.getRawPath());
        if (url.getRawUserInfo() != null
                || !emptyPath
                || url.getRawQuery() != null
                || url.getRawFragment() != null) {
            throw new IllegalArgumentException(
                    property + " must not have user info, a path, a query or a fragment");
        }
    }
}
