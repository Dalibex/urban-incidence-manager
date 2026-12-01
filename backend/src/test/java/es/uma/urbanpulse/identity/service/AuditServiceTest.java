package es.uma.urbanpulse.identity.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import es.uma.urbanpulse.identity.entity.AuditAction;
import es.uma.urbanpulse.identity.entity.AuditLog;
import es.uma.urbanpulse.identity.entity.User;
import es.uma.urbanpulse.identity.repository.AuditLogRepository;
import es.uma.urbanpulse.identity.repository.UserRepository;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.mockito.ArgumentCaptor;
import tools.jackson.databind.json.JsonMapper;

/**
 * #355: the actions the audit read derives from other tables (status changes, assignments,
 * comments) are never written to {@code audit_log}: the entry would show twice.
 */
class AuditServiceTest {

    private static final Instant NOW = Instant.parse("2026-11-30T10:00:00Z");

    private final AuditLogRepository auditLogs = mock(AuditLogRepository.class);
    private final UserRepository users = mock(UserRepository.class);
    private final AuditService service =
            new AuditService(
                    auditLogs,
                    users,
                    JsonMapper.builder().build(),
                    Clock.fixed(NOW, ZoneOffset.UTC));

    private UUID actorId;
    private AuditTarget incident;

    @BeforeEach
    void createActor() {
        actorId = UUID.randomUUID();
        incident = AuditTarget.incident(UUID.randomUUID());
        var actor = new User();
        actor.setPublicId(actorId);
        when(users.findByPublicId(actorId)).thenReturn(Optional.of(actor));
    }

    @ParameterizedTest
    @EnumSource(
            value = AuditAction.class,
            names = {
                "CHANGE_INCIDENT_STATUS",
                "ASSIGN_INCIDENT",
                "REQUEST_INCIDENT_INFORMATION",
                "COMMENT_INCIDENT"
            })
    void refusesToRecordAnActionTheReadDerives(AuditAction action) {
        assertThatThrownBy(() -> service.record(actorId, action, incident, Map.of(), Map.of()))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining(action.name());

        verify(auditLogs, never()).save(any());
    }

    @ParameterizedTest
    @EnumSource(
            value = AuditAction.class,
            mode = EnumSource.Mode.EXCLUDE,
            names = {
                "CHANGE_INCIDENT_STATUS",
                "ASSIGN_INCIDENT",
                "REQUEST_INCIDENT_INFORMATION",
                "COMMENT_INCIDENT"
            })
    void recordsEveryOtherAction(AuditAction action) {
        service.record(actorId, action, incident, Map.of(), Map.of("priority", "HIGH"));

        var saved = ArgumentCaptor.forClass(AuditLog.class);
        verify(auditLogs).save(saved.capture());
        assertThat(saved.getValue().getAction()).isEqualTo(action);
    }

    @Test
    void marksExactlyTheFourIncidentActionsAsDerived() {
        var derived = Arrays.stream(AuditAction.values()).filter(AuditAction::derived);

        assertThat(derived)
                .containsExactlyInAnyOrder(
                        AuditAction.CHANGE_INCIDENT_STATUS,
                        AuditAction.ASSIGN_INCIDENT,
                        AuditAction.REQUEST_INCIDENT_INFORMATION,
                        AuditAction.COMMENT_INCIDENT);
    }
}
