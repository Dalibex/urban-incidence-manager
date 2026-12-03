package es.uma.urbanpulse.identity.entity;

/**
 * What an audit entry records (RF18). The column only refuses the {@link #derived() derived}
 * actions ({@code CHECK} of migration V28), so a new recorded action needs no migration: add it
 * here with the feature that records it.
 *
 * <p>Never rename or remove a constant: old entries keep the name, and loading an entry with an
 * unknown name fails. The V8 trigger also stops a migration from rewriting them unless it disables
 * the trigger on purpose.
 */
public enum AuditAction {
    // User management (#40).
    CREATE_USER,
    UPDATE_USER,
    CHANGE_ROLE,
    DISABLE_USER,
    ENABLE_USER,

    // Password change (#165).
    CHANGE_PASSWORD,

    // Incident classification (#47).
    CLASSIFY_INCIDENT,

    // Second factor of the staff (#57).
    ENROLL_MFA,
    RESET_MFA,

    // The code step locked after too many consecutive wrong codes (#435).
    LOCK_MFA,

    // An operator merged an incident into another one (ADR-0029, #336). Its two status changes
    // are left out of the audit view (V32), so the merge is this one entry.
    MERGE_INCIDENT,

    // Derived on read from the status changes and comments of the incidents (#355, view
    // audit_entry, migration V28); AuditService never writes them.
    CHANGE_INCIDENT_STATUS,
    ASSIGN_INCIDENT,
    REQUEST_INCIDENT_INFORMATION,
    COMMENT_INCIDENT;

    /** Whether the audit read derives this action from another table instead of audit_log. */
    public boolean derived() {
        return switch (this) {
            case CHANGE_INCIDENT_STATUS,
                    ASSIGN_INCIDENT,
                    REQUEST_INCIDENT_INFORMATION,
                    COMMENT_INCIDENT ->
                    true;
            default -> false;
        };
    }
}
