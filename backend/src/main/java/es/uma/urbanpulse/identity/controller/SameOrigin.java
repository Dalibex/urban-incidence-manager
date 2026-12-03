package es.uma.urbanpulse.identity.controller;

import jakarta.servlet.http.HttpServletRequest;
import java.util.Locale;
import org.springframework.http.HttpHeaders;

/**
 * The CSRF check of the endpoints that read the refresh token cookie (ADR-0033): the {@code Origin}
 * header must be the origin the request reached, the scheme, host and port of the API. In the
 * deployment Tomcat takes them from the {@code X-Forwarded-*} headers that nginx writes, and only
 * from nginx ({@code SERVER_FORWARD_HEADERS_STRATEGY=native}); in development the Vite proxy keeps
 * the {@code Host} of the page. A missing {@code Origin} fails too: browsers send it on every
 * {@code POST} and {@code DELETE} of {@code fetch}.
 */
final class SameOrigin {

    private SameOrigin() {}

    static boolean of(HttpServletRequest request) {
        var origin = request.getHeader(HttpHeaders.ORIGIN);
        return origin != null && origin.toLowerCase(Locale.ROOT).equals(originOf(request));
    }

    private static String originOf(HttpServletRequest request) {
        var scheme = request.getScheme().toLowerCase(Locale.ROOT);
        var host = request.getServerName().toLowerCase(Locale.ROOT);
        if (host.contains(":") && !host.startsWith("[")) {
            host = "[" + host + "]";
        }
        var port = request.getServerPort();
        var defaultPort =
                ("https".equals(scheme) && port == 443) || ("http".equals(scheme) && port == 80);
        return scheme + "://" + host + (defaultPort || port < 0 ? "" : ":" + port);
    }
}
