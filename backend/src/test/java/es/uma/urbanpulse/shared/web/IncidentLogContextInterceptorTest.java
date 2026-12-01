package es.uma.urbanpulse.shared.web;

import static org.assertj.core.api.Assertions.assertThat;

import es.uma.urbanpulse.shared.logging.IncidentLogContext;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.servlet.HandlerMapping;

/** #365: which requests put an {@code incidentId} in the log context. */
class IncidentLogContextInterceptorTest {

    private final IncidentLogContextInterceptor interceptor = new IncidentLogContextInterceptor();

    @AfterEach
    void clearTheContext() {
        MDC.clear();
    }

    @Test
    void anIncidentRequestPutsItsIdInTheLogContext() {
        var incidentId = UUID.randomUUID();

        handle(Map.of("incidentId", incidentId.toString()));

        assertThat(MDC.get(IncidentLogContext.MDC_KEY)).isEqualTo(incidentId.toString());
    }

    // The client's text could forge a field or a line: only a UUID is written.
    @Test
    void aValueThatIsNotAUuidIsNeverWritten() {
        handle(Map.of("incidentId", "forged\"} {\"level\":\"ERROR"));

        assertThat(MDC.get(IncidentLogContext.MDC_KEY)).isNull();
    }

    @Test
    void aRequestWithoutAnIncidentLeavesTheContextAlone() {
        handle(Map.of("userId", UUID.randomUUID().toString()));

        assertThat(MDC.get(IncidentLogContext.MDC_KEY)).isNull();
    }

    @Test
    void aRequestWithoutPathVariablesLeavesTheContextAlone() {
        interceptor.preHandle(
                new MockHttpServletRequest(), new MockHttpServletResponse(), new Object());

        assertThat(MDC.get(IncidentLogContext.MDC_KEY)).isNull();
    }

    private void handle(Map<String, String> pathVariables) {
        var request = new MockHttpServletRequest();
        request.setAttribute(HandlerMapping.URI_TEMPLATE_VARIABLES_ATTRIBUTE, pathVariables);
        assertThat(interceptor.preHandle(request, new MockHttpServletResponse(), new Object()))
                .isTrue();
    }
}
