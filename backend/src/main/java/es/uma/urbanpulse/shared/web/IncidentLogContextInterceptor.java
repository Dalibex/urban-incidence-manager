package es.uma.urbanpulse.shared.web;

import es.uma.urbanpulse.shared.logging.IncidentLogContext;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.MDC;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.HandlerMapping;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * Puts the incident of a request under {@code /incidents/{incidentId}} in the log context, so its
 * log lines carry {@code incidentId} next to {@code requestId} (ADR-0030).
 *
 * <p>Only a value that is a UUID is written: anything else is the client's text, which could forge
 * a field. {@link RequestIdFilter} removes it when the request ends, after its own line for an
 * error response, so that line carries the incident too.
 */
@Component
public class IncidentLogContextInterceptor implements HandlerInterceptor, WebMvcConfigurer {

    static final String PATH_VARIABLE = "incidentId";

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(this);
    }

    @Override
    public boolean preHandle(
            HttpServletRequest request, HttpServletResponse response, Object handler) {
        incidentOf(request).ifPresent(id -> MDC.put(IncidentLogContext.MDC_KEY, id.toString()));
        return true;
    }

    private static Optional<UUID> incidentOf(HttpServletRequest request) {
        if (!(request.getAttribute(HandlerMapping.URI_TEMPLATE_VARIABLES_ATTRIBUTE)
                instanceof Map<?, ?> variables)) {
            return Optional.empty();
        }
        if (!(variables.get(PATH_VARIABLE) instanceof String value)) {
            return Optional.empty();
        }
        try {
            return Optional.of(UUID.fromString(value));
        } catch (IllegalArgumentException notAUuid) {
            return Optional.empty();
        }
    }
}
