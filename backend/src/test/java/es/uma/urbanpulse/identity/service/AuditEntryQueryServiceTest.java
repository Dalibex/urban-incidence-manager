package es.uma.urbanpulse.identity.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anySet;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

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
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.BeanUtils;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.test.util.ReflectionTestUtils;
import tools.jackson.databind.json.JsonMapper;

/**
 * How {@link AuditEntryQueryService} turns stored entries into responses: labels, targets and
 * details. The queries and the filters are covered against the database by the tests of #64.
 */
class AuditEntryQueryServiceTest {

    private static final OffsetDateTime INSTANT =
            OffsetDateTime.of(2026, 11, 2, 9, 58, 31, 0, ZoneOffset.UTC);
    private static final AuditEntryFilter NO_FILTER =
            new AuditEntryFilter(null, null, null, Set.of(), null);

    private final AuditEntryRepository auditEntries = mock(AuditEntryRepository.class);
    private final UserRepository users = mock(UserRepository.class);
    private final IncidentRepository incidents = mock(IncidentRepository.class);
    private final DepartmentRepository departments = mock(DepartmentRepository.class);
    private final AuditEntryQueryService service =
            new AuditEntryQueryService(
                    auditEntries, users, incidents, departments, JsonMapper.builder().build());

    private User admin;

    @BeforeEach
    void createActor() {
        admin = user("Lucía Martín");
    }

    @Test
    void returnsTheActorWithTheCurrentNameAndTheInstantInUtc() {
        pageOf(entry(AuditAction.CREATE_USER, AuditTargetType.USER, admin.getPublicId(), null));
        when(users.findByPublicIdIn(anyCollection())).thenReturn(List.of(admin));

        var response = onlyEntry();

        assertThat(response.actor())
                .isEqualTo(new AuditEntryResponse.Actor(admin.getPublicId(), "Lucía Martín"));
        assertThat(response.instant()).isEqualTo(INSTANT.toInstant());
        assertThat(response.action()).isEqualTo(AuditAction.CREATE_USER);
    }

    @Test
    void labelsAUserTargetWithItsNameAndAnIncidentWithItsTitle() {
        var pedro = user("Pedro Gómez");
        var incidentId = UUID.randomUUID();
        pageOf(
                entry(AuditAction.CHANGE_ROLE, AuditTargetType.USER, pedro.getPublicId(), null),
                entry(AuditAction.CLASSIFY_INCIDENT, AuditTargetType.INCIDENT, incidentId, null));
        when(users.findByPublicIdIn(anyCollection())).thenReturn(List.of(pedro));
        when(incidents.findTitlesByPublicIdIn(anyCollection()))
                .thenReturn(List.of(title(incidentId, "Broken streetlight")));

        var content = service.list(NO_FILTER, PageRequest.of(0, 20)).content();

        assertThat(content.get(0).target())
                .isEqualTo(
                        new AuditEntryResponse.Target(
                                AuditTargetType.USER, pedro.getPublicId(), "Pedro Gómez"));
        assertThat(content.get(1).target())
                .isEqualTo(
                        new AuditEntryResponse.Target(
                                AuditTargetType.INCIDENT, incidentId, "Broken streetlight"));
    }

    // Unknown data is not invented: the record is gone, so the label says nothing.
    @Test
    void leavesTheLabelEmptyWhenTheRecordNoLongerExists() {
        var missing = UUID.randomUUID();
        pageOf(entry(AuditAction.CLASSIFY_INCIDENT, AuditTargetType.INCIDENT, missing, null));
        when(incidents.findTitlesByPublicIdIn(anyCollection())).thenReturn(List.of());

        assertThat(onlyEntry().target())
                .isEqualTo(new AuditEntryResponse.Target(AuditTargetType.INCIDENT, missing, null));
    }

    @Test
    void hasNoTargetAndQueriesNoLabelWhenTheEntryIsNotAboutARecord() {
        pageOf(entry(AuditAction.CREATE_USER, null, null, null));

        assertThat(onlyEntry().target()).isNull();
        verify(users, never()).findAllById(any());
        verify(incidents, never()).findTitlesByPublicIdIn(any());
    }

    @Test
    void hasNoDetailsWhenTheEntryHasNone() {
        pageOf(entry(AuditAction.CREATE_USER, null, null, null));

        assertThat(onlyEntry().details()).isNull();
    }

    // AuditService records a field without value as null: the response keeps it, not drops it.
    @Test
    void keepsTheBeforeAndAfterValuesIncludingNulls() {
        pageOf(
                entry(
                        AuditAction.CLASSIFY_INCIDENT,
                        null,
                        null,
                        "{\"before\": {\"priority\": null, \"category\": \"Lighting\"},"
                                + " \"after\": {\"priority\": \"HIGH\", \"count\": 2}}"));

        var details = onlyEntry().details();

        // In the order they were recorded, as the screen lists them.
        assertThat(details.before().keySet()).containsExactly("priority", "category");
        assertThat(details.before())
                .containsEntry("priority", null)
                .containsEntry("category", "Lighting");
        assertThat(details.after()).containsEntry("priority", "HIGH").containsEntry("count", 2);
    }

    @Test
    void readsAMissingSideAsEmpty() {
        pageOf(entry(AuditAction.CREATE_USER, null, null, "{\"after\": {\"role\": \"ANALYST\"}}"));

        var details = onlyEntry().details();

        assertThat(details.before()).isEmpty();
        assertThat(details.after()).containsEntry("role", "ANALYST");
    }

    // #355: the page the service asks for is the one the filter describes, incident included.
    @Test
    void asksTheRepositoryForTheIncidentOfTheFilter() {
        var incidentId = UUID.randomUUID();
        var actorId = UUID.randomUUID();
        var actions = Set.of(AuditAction.ASSIGN_INCIDENT);
        var page = PageRequest.of(0, 20);
        pageOf();

        service.list(new AuditEntryFilter(null, null, actorId, actions, incidentId), page);

        verify(auditEntries).findMatching(null, null, actorId, actions, incidentId, page);
    }

    // #355: an entry the view derives is an entry of an incident like any other: labelled by title,
    // with the details the view built.
    @Test
    void readsAnEntryDerivedFromAnIncidentChangeWithItsTitleAndDetails() {
        var incidentId = UUID.randomUUID();
        pageOf(
                entry(
                        AuditAction.ASSIGN_INCIDENT,
                        AuditTargetType.INCIDENT,
                        incidentId,
                        "{\"before\": {}, \"after\": {\"departmentId\": \"d-1\","
                                + " \"teamGiven\": true}}"));
        when(incidents.findTitlesByPublicIdIn(anyCollection()))
                .thenReturn(List.of(title(incidentId, "Broken streetlight")));

        var response = onlyEntry();

        assertThat(response.action()).isEqualTo(AuditAction.ASSIGN_INCIDENT);
        assertThat(response.target().label()).isEqualTo("Broken streetlight");
        assertThat(response.details().before()).isEmpty();
        assertThat(response.details().after())
                .containsEntry("departmentId", "d-1")
                .containsEntry("teamGiven", true);
    }

    // The auditor cannot read /departments or /users: the entry carries the current names.
    @Test
    void addsTheCurrentNamesOfTheDepartmentAndTheTechnicianOfEveryAssignmentWithOneQueryEach() {
        var department = department("Street lighting");
        var otherDepartment = department("Roads");
        var technician = user("Sergio Molina");
        pageOf(
                assignment(department.getPublicId(), technician.getPublicId()),
                assignment(otherDepartment.getPublicId(), technician.getPublicId()));
        when(departments.findByPublicIdIn(anyCollection()))
                .thenReturn(List.of(department, otherDepartment));
        when(users.findByPublicIdIn(anyCollection())).thenReturn(List.of(technician));

        var content = service.list(NO_FILTER, PageRequest.of(0, 20)).content();

        assertThat(content.get(0).details().after())
                .containsEntry("departmentId", department.getPublicId().toString())
                .containsEntry("departmentName", "Street lighting")
                .containsEntry("technicianId", technician.getPublicId().toString())
                .containsEntry("technicianName", "Sergio Molina");
        assertThat(content.get(1).details().after()).containsEntry("departmentName", "Roads");
        verify(departments, times(1)).findByPublicIdIn(anyCollection());
        verify(users, times(1)).findByPublicIdIn(anyCollection());
    }

    // Unknown data is not invented: the record is gone, so the id stays and the name is left out.
    @Test
    void leavesTheNamesOutWhenTheDepartmentOrTheTechnicianNoLongerExists() {
        var department = UUID.randomUUID();
        var technician = UUID.randomUUID();
        pageOf(assignment(department, technician));

        var after = onlyEntry().details().after();

        assertThat(after)
                .containsEntry("departmentId", department.toString())
                .containsEntry("technicianId", technician.toString())
                .doesNotContainKeys("departmentName", "technicianName");
    }

    @Test
    void queriesNoNameWhenTheEntriesAreNotAssignments() {
        pageOf(entry(AuditAction.CHANGE_INCIDENT_STATUS, null, null, "{\"before\": {}}"));

        onlyEntry();

        verify(departments, never()).findByPublicIdIn(any());
        verify(users, never()).findByPublicIdIn(any());
    }

    private AuditEntry assignment(UUID department, UUID technician) {
        return entry(
                AuditAction.ASSIGN_INCIDENT,
                null,
                null,
                "{\"before\": {}, \"after\": {\"departmentId\": \"%s\", \"technicianId\": \"%s\"}}"
                        .formatted(department, technician));
    }

    private AuditEntryResponse onlyEntry() {
        var content = service.list(NO_FILTER, PageRequest.of(0, 20)).content();
        assertThat(content).hasSize(1);
        return content.get(0);
    }

    private void pageOf(AuditEntry... entries) {
        when(auditEntries.findMatching(any(), any(), any(), anySet(), any(), any()))
                .thenReturn(
                        new PageImpl<>(List.of(entries), PageRequest.of(0, 20), entries.length));
    }

    // AuditEntry maps a view and has no public constructor, so the test fills its fields.
    private AuditEntry entry(
            AuditAction action, AuditTargetType targetType, UUID targetId, String details) {
        var entry = BeanUtils.instantiateClass(AuditEntry.class);
        ReflectionTestUtils.setField(entry, "id", UUID.randomUUID());
        ReflectionTestUtils.setField(entry, "actor", admin);
        ReflectionTestUtils.setField(entry, "instant", INSTANT);
        ReflectionTestUtils.setField(entry, "action", action);
        ReflectionTestUtils.setField(entry, "targetType", targetType);
        ReflectionTestUtils.setField(entry, "targetId", targetId);
        ReflectionTestUtils.setField(entry, "details", details);
        return entry;
    }

    private static User user(String name) {
        var user = new User();
        user.setPublicId(UUID.randomUUID());
        user.setName(name);
        return user;
    }

    private static Department department(String name) {
        var department = new Department();
        department.setPublicId(UUID.randomUUID());
        department.setName(name);
        return department;
    }

    private static IncidentRepository.Title title(UUID id, String title) {
        return new IncidentRepository.Title() {
            @Override
            public UUID getId() {
                return id;
            }

            @Override
            public String getTitle() {
                return title;
            }
        };
    }
}
