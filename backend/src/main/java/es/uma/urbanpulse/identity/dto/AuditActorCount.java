package es.uma.urbanpulse.identity.dto;

/** {@code AuditActorCount}: the entries made by one actor. */
public record AuditActorCount(AuditEntryResponse.Actor actor, long count) {}
