package es.uma.urbanpulse.urbancontext.service;

import java.net.URI;
import java.time.Duration;
import java.util.Locale;
import java.util.Set;

/**
 * The checks of the settings that say where an external source answers and through which proxy
 * (ADR-0011), shared by every source of this module. A setting that fails one stops the backend
 * from starting.
 */
final class OutboundUrls {

    private static final Set<String> LOOPBACK_HOSTS = Set.of("localhost", "127.0.0.1", "[::1]");

    private OutboundUrls() {}

    /**
     * A mistaken value must not send a call in clear text to a remote host, to a place the URL
     * smuggles in (user info, query) or to anything but HTTP. Plain http is only for a fake server
     * on this machine.
     */
    static void requireSafeBaseUrl(URI url, String name) {
        if (url == null) {
            throw new IllegalArgumentException(name + " is required");
        }
        if (url.getHost() == null) {
            throw new IllegalArgumentException(name + " must have a host");
        }
        boolean https = "https".equalsIgnoreCase(url.getScheme());
        boolean loopbackHttp =
                "http".equalsIgnoreCase(url.getScheme())
                        && LOOPBACK_HOSTS.contains(url.getHost().toLowerCase(Locale.ROOT));
        if (!https && !loopbackHttp) {
            throw new IllegalArgumentException(name + " must be https, or http only for localhost");
        }
        if (url.getRawUserInfo() != null
                || url.getRawQuery() != null
                || url.getRawFragment() != null) {
            throw new IllegalArgumentException(
                    name + " must not have user info, a query or a fragment");
        }
    }

    /**
     * The proxy only tunnels the HTTPS calls with CONNECT, so TLS stays end to end with the source
     * and the proxy never sees what is sent.
     *
     * @return the proxy, or null when it is unset: an unset variable reaches the binder as an empty
     *     string
     */
    static URI optionalProxy(URI url, String name) {
        if (url == null || url.toString().isBlank()) {
            return null;
        }
        if (!"http".equalsIgnoreCase(url.getScheme())) {
            throw new IllegalArgumentException(name + " must be http");
        }
        if (url.getHost() == null || url.getPort() < 0) {
            throw new IllegalArgumentException(name + " must have a host and a port");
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
                    name + " must not have user info, a path, a query or a fragment");
        }
        return url;
    }

    static void requirePositive(Duration value, String name) {
        if (value == null || value.isNegative() || value.isZero()) {
            throw new IllegalArgumentException(name + " must be a positive duration");
        }
    }
}
