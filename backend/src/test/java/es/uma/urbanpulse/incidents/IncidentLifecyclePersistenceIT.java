package es.uma.urbanpulse.incidents;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import es.uma.urbanpulse.PersistenceTestSupport;
import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.identity.entity.User;
import es.uma.urbanpulse.incidents.entity.Category;
import es.uma.urbanpulse.incidents.entity.Department;
import es.uma.urbanpulse.incidents.entity.Incident;
import es.uma.urbanpulse.incidents.entity.IncidentStatus;
import es.uma.urbanpulse.incidents.entity.IncidentTransition;
import es.uma.urbanpulse.incidents.entity.Location;
import es.uma.urbanpulse.incidents.entity.Priority;
import es.uma.urbanpulse.incidents.entity.PrioritySource;
import es.uma.urbanpulse.incidents.entity.StatusChange;
import es.uma.urbanpulse.incidents.entity.TransitionDetails;
import es.uma.urbanpulse.incidents.repository.IncidentRepository;
import es.uma.urbanpulse.incidents.repository.StatusChangeRepository;
import es.uma.urbanpulse.incidents.service.IncidentQueryService;
import es.uma.urbanpulse.shared.web.PageRequests;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.locationtech.jts.geom.Coordinate;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataAccessException;

/**
 * The history and the assignments that {@link Incident} creates are saved with it, by cascade, so
 * saving the incident is enough to write the status, the history and the assignment together.
 */
class IncidentLifecyclePersistenceIT extends PersistenceTestSupport {

    private static final Instant REPORTED_AT = Instant.parse("2026-11-02T09:00:00Z");
    private static final Instant LATER = Instant.parse("2026-11-02T10:00:00Z");

    @Autowired private IncidentRepository incidents;
    @Autowired private StatusChangeRepository statusChanges;

    @Test
    void savingTheIncidentWritesItsHistoryAndAssignment() {
        User citizen = persistedUser(Role.CITIZEN);
        User operator = persistedUser(Role.MUNICIPAL_OPERATOR);
        User technician = persistedUser(Role.TECHNICIAN);
        Department department = persistedDepartment();

        Incident incident =
                Incident.report(
                        citizen,
                        "Street light off",
                        "Off since Monday.",
                        null,
                        locationAt(36.7213, -4.4214),
                        REPORTED_AT);
        incident.classify(persistedCategory(), REPORTED_AT);
        incident.prioritize(
                Priority.LOW, "Side street", PrioritySource.MANUAL, operator, REPORTED_AT);
        incident = incidents.save(incident);
        incident.changeStatus(
                IncidentTransition.VALIDATION, operator, TransitionDetails.none(), LATER);
        incident.changeStatus(
                IncidentTransition.ASSIGNMENT,
                operator,
                TransitionDetails.assignment(department, technician),
                LATER.plusSeconds(60));
        Long id = incident.getId();
        flushAndClear();

        Incident found = incidents.findById(id).orElseThrow();
        assertThat(found.getStatus()).isEqualTo(IncidentStatus.ASSIGNED);
        assertThat(found.getStatusChanges())
                .extracting(StatusChange::getNewStatus)
                .containsExactly(
                        IncidentStatus.REPORTED, IncidentStatus.VALIDATED, IncidentStatus.ASSIGNED);
        assertThat(found.isAssignedTo(technician)).isTrue();
        assertThat(
                        queryNative(
                                "SELECT associated_data ->> 'technicianId' FROM status_change"
                                        + " WHERE incident_id = ? AND new_status = 'ASSIGNED'",
                                String.class,
                                id))
                .isEqualTo(technician.getPublicId().toString());
    }

    // #180: the history is never rewritten, not even with native SQL (V17).
    @Test
    void theDatabaseRefusesToRewriteTheHistory() {
        Incident incident = incidents.save(reported(persistedUser(Role.CITIZEN)));
        Long id = incident.getId();
        flushAndClear();

        assertThatThrownBy(
                        () ->
                                queryNative(
                                        "UPDATE status_change SET reason = 'Rewritten'"
                                                + " WHERE incident_id = ? RETURNING id",
                                        Long.class,
                                        id))
                .isInstanceOf(DataAccessException.class)
                .hasMessageContaining("status_change is append-only: UPDATE");
    }

    // #323: nor cut, one entry at a time.
    @Test
    void theDatabaseRefusesToDeleteAnEntryOfTheHistory() {
        Incident incident = incidents.save(reported(persistedUser(Role.CITIZEN)));
        Long id = incident.getId();
        flushAndClear();

        assertThatThrownBy(
                        () ->
                                queryNative(
                                        "DELETE FROM status_change WHERE incident_id = ?"
                                                + " RETURNING id",
                                        Long.class,
                                        id))
                .isInstanceOf(DataAccessException.class)
                .hasMessageContaining("status_change is append-only: DELETE");
    }

    // #180: entries of the same instant come in the order of the timeline (instant, then id), not
    // in whatever order the database returns them.
    @Test
    void entriesOfTheSameInstantKeepTheOrderOfTheTimeline() {
        User operator = persistedUser(Role.MUNICIPAL_OPERATOR);
        Incident incident = reported(persistedUser(Role.CITIZEN));
        incident.classify(persistedCategory(), REPORTED_AT);
        incident.prioritize(
                Priority.LOW, "Side street", PrioritySource.MANUAL, operator, REPORTED_AT);
        incident = incidents.save(incident);
        incident.changeStatus(
                IncidentTransition.VALIDATION, operator, TransitionDetails.none(), LATER);
        incident.changeStatus(
                IncidentTransition.ASSIGNMENT,
                operator,
                TransitionDetails.assignment(persistedDepartment(), null),
                LATER);
        Long id = incident.getId();
        flushAndClear();

        assertThat(incidents.findById(id).orElseThrow().getStatusChanges())
                .extracting(StatusChange::getId)
                .containsExactlyElementsOf(
                        statusChanges
                                .findHistory(
                                        id,
                                        false,
                                        PageRequests.of(0, 100, IncidentQueryService.HISTORY_ORDER))
                                .map(StatusChange::getId)
                                .toList());
    }

    private Incident reported(User citizen) {
        return Incident.report(
                citizen,
                "Street light off",
                "Off since Monday.",
                null,
                locationAt(36.7213, -4.4214),
                REPORTED_AT);
    }

    private User persistedUser(Role role) {
        User user = new User();
        user.setName(role + " user");
        user.setEmail(role.name().toLowerCase() + "-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("not-a-real-hash");
        user.setRole(role);
        entityManager.persist(user);
        return user;
    }

    private Category persistedCategory() {
        Category category = new Category();
        category.setName("Lighting");
        entityManager.persist(category);
        return category;
    }

    private static Location locationAt(double latitude, double longitude) {
        Location location = new Location();
        location.setCoordinates(Location.WGS84.createPoint(new Coordinate(longitude, latitude)));
        return location;
    }

    private Department persistedDepartment() {
        Department department = new Department();
        department.setName("Public lighting");
        entityManager.persist(department);
        return department;
    }
}
