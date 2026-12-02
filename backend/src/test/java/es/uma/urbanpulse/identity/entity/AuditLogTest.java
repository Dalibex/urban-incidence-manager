package es.uma.urbanpulse.identity.entity;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.UUID;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

/** #355: an {@code audit_log} row is never one of the actions the audit read derives. */
class AuditLogTest {

    private static final OffsetDateTime NOW =
            OffsetDateTime.of(2026, 11, 30, 10, 0, 0, 0, ZoneOffset.UTC);

    @ParameterizedTest
    @EnumSource(
            value = AuditAction.class,
            names = {
                "CHANGE_INCIDENT_STATUS",
                "ASSIGN_INCIDENT",
                "REQUEST_INCIDENT_INFORMATION",
                "COMMENT_INCIDENT"
            })
    void refusesADerivedAction(AuditAction action) {
        assertThatThrownBy(() -> auditLogOf(action))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining(action.name());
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
    void keepsTheDataOfAnyOtherAction(AuditAction action) {
        var targetId = UUID.randomUUID();

        var log =
                AuditLog.record(new User(), NOW, action, AuditTargetType.INCIDENT, targetId, "{}");

        assertThat(log.getAction()).isEqualTo(action);
        assertThat(log.getInstant()).isEqualTo(NOW);
        assertThat(log.getTargetId()).isEqualTo(targetId);
    }

    private static AuditLog auditLogOf(AuditAction action) {
        return AuditLog.record(
                new User(), NOW, action, AuditTargetType.INCIDENT, UUID.randomUUID(), "{}");
    }
}
