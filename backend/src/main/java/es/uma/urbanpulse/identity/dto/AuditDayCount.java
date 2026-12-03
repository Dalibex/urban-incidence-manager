package es.uma.urbanpulse.identity.dto;

import es.uma.urbanpulse.identity.entity.AuditAction;
import java.time.LocalDate;

/**
 * {@code AuditDayCount}: the entries of one action on one calendar day in Málaga.
 *
 * @param day calendar day in {@code Europe/Madrid}
 */
public record AuditDayCount(LocalDate day, AuditAction action, long count) {}
