package es.uma.urbanpulse.identity.service;

import es.uma.urbanpulse.identity.dto.AuditEntryResponse;
import es.uma.urbanpulse.identity.entity.AuditAction;
import es.uma.urbanpulse.identity.entity.AuditEntry;
import es.uma.urbanpulse.identity.entity.AuditTargetType;
import es.uma.urbanpulse.identity.entity.User;
import es.uma.urbanpulse.identity.repository.AuditEntryRepository;
import es.uma.urbanpulse.identity.repository.UserRepository;
import es.uma.urbanpulse.incidents.entity.Department;
import es.uma.urbanpulse.incidents.repository.DepartmentRepository;
import es.uma.urbanpulse.incidents.repository.IncidentRepository;
import es.uma.urbanpulse.shared.web.PageResponse;
import java.util.EnumMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;

/**
 * Reads the audit trail for the audit log screen (#41, RF18): the entries written by {@link
 * AuditService} and the changes of the incidents, which the {@code audit_entry} view derives
 * (#355). It only reads. {@code ApiAuthorizationRules} lets only administrators and auditors reach
 * it.
 */
@Service
@Transactional(readOnly = true)
public class AuditEntryQueryService {

    private static final String DEPARTMENT_ID = "departmentId";
    private static final String TECHNICIAN_ID = "technicianId";
    private static final String DEPARTMENT_NAME = "departmentName";
    private static final String TECHNICIAN_NAME = "technicianName";

    private final AuditEntryRepository auditEntries;
    private final UserRepository users;
    private final IncidentRepository incidents;
    private final DepartmentRepository departments;
    private final JsonMapper jsonMapper;

    AuditEntryQueryService(
            AuditEntryRepository auditEntries,
            UserRepository users,
            IncidentRepository incidents,
            DepartmentRepository departments,
            JsonMapper jsonMapper) {
        this.auditEntries = auditEntries;
        this.users = users;
        this.incidents = incidents;
        this.departments = departments;
        this.jsonMapper = jsonMapper;
    }

    /**
     * One page of the entries that match {@code filter}. The actors' names and the targets' labels
     * are the current ones, read with the page: one query for the page with its actors, and one per
     * kind of target, whatever the number of rows. The same goes for the department and technician
     * of an assignment.
     */
    public PageResponse<AuditEntryResponse> list(AuditEntryFilter filter, Pageable page) {
        var entries =
                auditEntries.findMatching(
                        filter.from(),
                        filter.to(),
                        filter.actorId(),
                        filter.actions(),
                        filter.incidentId(),
                        page);
        var labels = labelsOf(entries.getContent());
        var assignees = assigneesOf(entries.getContent());
        return PageResponse.of(entries, entry -> toResponse(entry, labels, assignees));
    }

    private AuditEntryResponse toResponse(
            AuditEntry entry, Map<AuditTargetType, Map<UUID, String>> labels, Assignees assignees) {
        var actor = entry.getActor();
        return new AuditEntryResponse(
                entry.getId(),
                entry.getInstant().toInstant(),
                new AuditEntryResponse.Actor(actor.getPublicId(), actor.getName()),
                entry.getAction(),
                targetOf(entry, labels),
                detailsOf(entry, assignees));
    }

    private static AuditEntryResponse.Target targetOf(
            AuditEntry entry, Map<AuditTargetType, Map<UUID, String>> labels) {
        if (entry.getTargetType() == null || entry.getTargetId() == null) {
            return null;
        }
        var label = labels.getOrDefault(entry.getTargetType(), Map.of()).get(entry.getTargetId());
        return new AuditEntryResponse.Target(entry.getTargetType(), entry.getTargetId(), label);
    }

    /** The labels of the targets of {@code entries}, by kind and id; a missing record has none. */
    private Map<AuditTargetType, Map<UUID, String>> labelsOf(List<AuditEntry> entries) {
        var ids = new EnumMap<AuditTargetType, Set<UUID>>(AuditTargetType.class);
        for (var entry : entries) {
            if (entry.getTargetType() != null && entry.getTargetId() != null) {
                ids.computeIfAbsent(entry.getTargetType(), type -> new HashSet<>())
                        .add(entry.getTargetId());
            }
        }
        var labels = new EnumMap<AuditTargetType, Map<UUID, String>>(AuditTargetType.class);
        ids.forEach((type, targetIds) -> labels.put(type, labelsOf(type, targetIds)));
        return labels;
    }

    private Map<UUID, String> labelsOf(AuditTargetType type, Set<UUID> ids) {
        return switch (type) {
            case USER ->
                    users.findByPublicIdIn(ids).stream()
                            .collect(Collectors.toMap(User::getPublicId, User::getName));
            case INCIDENT ->
                    incidents.findTitlesByPublicIdIn(ids).stream()
                            .collect(
                                    Collectors.toMap(
                                            IncidentRepository.Title::getId,
                                            IncidentRepository.Title::getTitle));
        };
    }

    /**
     * The current names of the departments and technicians of the assignments of {@code entries},
     * one query per kind; a missing record has none.
     */
    private Assignees assigneesOf(List<AuditEntry> entries) {
        var departmentIds = new HashSet<UUID>();
        var technicianIds = new HashSet<UUID>();
        for (var entry : entries) {
            if (entry.getAction() == AuditAction.ASSIGN_INCIDENT && entry.getDetails() != null) {
                var after = stored(entry).after();
                addIfId(departmentIds, after.get(DEPARTMENT_ID));
                addIfId(technicianIds, after.get(TECHNICIAN_ID));
            }
        }
        return new Assignees(
                departmentIds.isEmpty()
                        ? Map.of()
                        : departments.findByPublicIdIn(departmentIds).stream()
                                .collect(
                                        Collectors.toMap(
                                                Department::getPublicId, Department::getName)),
                technicianIds.isEmpty()
                        ? Map.of()
                        : users.findByPublicIdIn(technicianIds).stream()
                                .collect(Collectors.toMap(User::getPublicId, User::getName)));
    }

    private static void addIfId(Set<UUID> ids, Object value) {
        var id = idOf(value);
        if (id != null) {
            ids.add(id);
        }
    }

    /**
     * The id a stored value holds, or {@code null} when it holds none. A value that is not an id
     * only gets no name: the entry still shows it as stored, and one bad row must not fail the
     * page.
     */
    private static UUID idOf(Object value) {
        try {
            return value instanceof String text ? UUID.fromString(text) : null;
        } catch (IllegalArgumentException notAnId) {
            return null;
        }
    }

    /**
     * The stored {@code {"before": {...}, "after": {...}}}. {@code AuditService} and the view
     * always write both sides; a missing one reads as empty, the same as a side that does not
     * exist. An assignment also gets the current names of its department and technician.
     */
    private AuditEntryResponse.Details detailsOf(AuditEntry entry, Assignees assignees) {
        if (entry.getDetails() == null) {
            return null;
        }
        var stored = stored(entry);
        var after = stored.after();
        if (entry.getAction() == AuditAction.ASSIGN_INCIDENT) {
            after = new LinkedHashMap<>(after);
            addName(after, DEPARTMENT_NAME, assignees.departments(), after.get(DEPARTMENT_ID));
            addName(after, TECHNICIAN_NAME, assignees.technicians(), after.get(TECHNICIAN_ID));
        }
        return new AuditEntryResponse.Details(stored.before(), after);
    }

    private static void addName(
            Map<String, Object> after, String field, Map<UUID, String> names, Object id) {
        var uuid = idOf(id);
        if (uuid != null && names.containsKey(uuid)) {
            after.put(field, names.get(uuid));
        }
    }

    private StoredDetails stored(AuditEntry entry) {
        var stored = jsonMapper.readValue(entry.getDetails(), StoredDetails.class);
        return new StoredDetails(
                stored.before() == null ? Map.of() : stored.before(),
                stored.after() == null ? Map.of() : stored.after());
    }

    private record StoredDetails(Map<String, Object> before, Map<String, Object> after) {}

    private record Assignees(Map<UUID, String> departments, Map<UUID, String> technicians) {}
}
