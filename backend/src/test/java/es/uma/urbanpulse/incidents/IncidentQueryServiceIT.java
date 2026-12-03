package es.uma.urbanpulse.incidents;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import es.uma.urbanpulse.PersistenceTestSupport;
import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.identity.entity.User;
import es.uma.urbanpulse.incidents.dto.IncidentResponse;
import es.uma.urbanpulse.incidents.dto.IncidentSummaryResponse;
import es.uma.urbanpulse.incidents.dto.StatusChangeResponse;
import es.uma.urbanpulse.incidents.entity.Category;
import es.uma.urbanpulse.incidents.entity.Department;
import es.uma.urbanpulse.incidents.entity.Incident;
import es.uma.urbanpulse.incidents.entity.IncidentStatus;
import es.uma.urbanpulse.incidents.entity.IncidentTransition;
import es.uma.urbanpulse.incidents.entity.Location;
import es.uma.urbanpulse.incidents.entity.Priority;
import es.uma.urbanpulse.incidents.entity.PrioritySource;
import es.uma.urbanpulse.incidents.entity.Report;
import es.uma.urbanpulse.incidents.entity.TransitionDetails;
import es.uma.urbanpulse.incidents.service.IncidentFilter;
import es.uma.urbanpulse.incidents.service.IncidentNotFoundException;
import es.uma.urbanpulse.incidents.service.IncidentQueryService;
import es.uma.urbanpulse.shared.web.PageRequests;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.locationtech.jts.geom.Coordinate;
import org.locationtech.jts.geom.GeometryFactory;
import org.locationtech.jts.geom.PrecisionModel;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;

/**
 * The access rule of {@code IncidentReadAccess} run as SQL against PostGIS, and the response built
 * for each role. The HTTP behaviour (status codes, paging parameters, serialization) is covered by
 * the acceptance tests of #103.
 */
class IncidentQueryServiceIT extends PersistenceTestSupport {

    private static final Instant MONDAY = Instant.parse("2026-11-02T09:00:00Z");
    private static final Instant TUESDAY = Instant.parse("2026-11-03T09:00:00Z");
    private static final Instant WEDNESDAY = Instant.parse("2026-11-04T09:00:00Z");
    private static final Pageable HISTORY_PAGE =
            PageRequests.of(0, 100, IncidentQueryService.HISTORY_ORDER);
    private static final PageRequest FIRST_PAGE =
            PageRequest.of(0, 20, Sort.by(Sort.Direction.DESC, "reportedAt").and(Sort.by("id")));
    private static final IncidentFilter NO_FILTER =
            new IncidentFilter(Set.of(), Set.of(), Set.of(), null, null, Set.of(), Set.of(), null);
    private static final GeometryFactory WGS84 = new GeometryFactory(new PrecisionModel(), 4326);

    @Autowired private IncidentQueryService queries;

    private User citizen;
    private User otherCitizen;
    private User operator;
    private User technician;
    private User otherTechnician;
    private Department department;
    private Category category;

    /** Reported by the citizen, still {@code REPORTED}. */
    private Incident reported;

    /** Reported by the citizen, assigned to the technician. */
    private Incident assigned;

    /** Reported by the other citizen, assigned to the technician and then to the other one. */
    private Incident reassigned;

    @BeforeEach
    void createIncidents() {
        citizen = persistedUser(Role.CITIZEN);
        otherCitizen = persistedUser(Role.CITIZEN);
        operator = persistedUser(Role.MUNICIPAL_OPERATOR);
        technician = persistedUser(Role.TECHNICIAN);
        otherTechnician = persistedUser(Role.TECHNICIAN);
        department = new Department();
        department.setName("Public lighting");
        entityManager.persist(department);
        category = new Category();
        category.setName("Lighting");
        entityManager.persist(category);

        reported = persistedIncident(citizen, MONDAY);
        assigned = persistedIncident(citizen, TUESDAY);
        assign(assigned, technician, TUESDAY);
        reassigned = persistedIncident(otherCitizen, WEDNESDAY);
        assign(reassigned, technician, WEDNESDAY);
        assign(reassigned, otherTechnician, WEDNESDAY.plusSeconds(600));
        flushAndClear();
    }

    // #266: the text is a bound parameter, and a generic plan cannot see it. A text no incident has
    // then walks the whole date index (401 ms against 0.2 ms with 100,000 incidents), so a search
    // plans each of its statements for its values; the setting ends with the transaction.
    @Test
    void aTextSearchPlansItsStatementsForTheirValues() {
        var search =
                new IncidentFilter(
                        Set.of(), Set.of(), Set.of(), null, null, Set.of(), Set.of(), "abc");

        queries.list(operator.getPublicId(), Role.MUNICIPAL_OPERATOR, search, FIRST_PAGE);
        assertThat(planCacheMode()).isEqualTo("force_custom_plan");
    }

    @Test
    void aListWithoutTextKeepsTheUsualPlans() {
        queries.list(operator.getPublicId(), Role.MUNICIPAL_OPERATOR, NO_FILTER, FIRST_PAGE);

        assertThat(planCacheMode()).isEqualTo("auto");
    }

    private String planCacheMode() {
        return queryNative("SELECT current_setting('plan_cache_mode')", String.class);
    }

    @Test
    void eachRoleListsOnlyTheIncidentsItMaySee() {
        assertThat(listedIds(citizen.getPublicId(), Role.CITIZEN))
                .containsExactly(assigned.getPublicId(), reported.getPublicId());
        assertThat(listedIds(otherCitizen.getPublicId(), Role.CITIZEN))
                .containsExactly(reassigned.getPublicId());
        assertThat(listedIds(technician.getPublicId(), Role.TECHNICIAN))
                .containsExactly(assigned.getPublicId());
        assertThat(listedIds(otherTechnician.getPublicId(), Role.TECHNICIAN))
                .containsExactly(reassigned.getPublicId());
        assertThat(listedIds(operator.getPublicId(), Role.MUNICIPAL_OPERATOR))
                .contains(reassigned.getPublicId(), assigned.getPublicId(), reported.getPublicId());
        assertThat(listedIds(UUID.randomUUID(), Role.ADMINISTRATOR))
                .contains(reassigned.getPublicId(), assigned.getPublicId(), reported.getPublicId());
        assertThat(listedIds(UUID.randomUUID(), Role.ANALYST)).isEmpty();
    }

    @Test
    void theStatusFilterAppliesInsideWhatTheCallerMaySee() {
        var page =
                queries.list(
                        citizen.getPublicId(),
                        Role.CITIZEN,
                        new IncidentFilter(
                                Set.of(IncidentStatus.REPORTED),
                                Set.of(),
                                Set.of(),
                                null,
                                null,
                                Set.of(),
                                Set.of(),
                                null),
                        FIRST_PAGE);

        assertThat(page.content())
                .extracting(IncidentSummaryResponse.Citizen.class::cast)
                .extracting(IncidentSummaryResponse.Citizen::id)
                .containsExactly(reported.getPublicId());
        assertThat(page.page().totalElements()).isEqualTo(1);
    }

    @Test
    void anIncidentTheCallerMayNotSeeIsNotFound() {
        assertThatThrownBy(
                        () ->
                                queries.get(
                                        reported.getPublicId(),
                                        otherCitizen.getPublicId(),
                                        Role.CITIZEN))
                .isInstanceOf(IncidentNotFoundException.class);
        assertThatThrownBy(
                        () ->
                                queries.history(
                                        reassigned.getPublicId(),
                                        technician.getPublicId(),
                                        Role.TECHNICIAN,
                                        HISTORY_PAGE))
                .isInstanceOf(IncidentNotFoundException.class);
        assertThatThrownBy(
                        () ->
                                queries.get(
                                        UUID.randomUUID(),
                                        operator.getPublicId(),
                                        Role.MUNICIPAL_OPERATOR))
                .isInstanceOf(IncidentNotFoundException.class);
    }

    @Test
    void theCitizenGetsTheirIncidentWithoutStaffData() {
        var response = queries.get(reported.getPublicId(), citizen.getPublicId(), Role.CITIZEN);

        assertThat(response)
                .isInstanceOfSatisfying(
                        IncidentResponse.Citizen.class,
                        incident -> {
                            assertThat(incident.category().name()).isEqualTo("Lighting");
                            assertThat(incident.location().latitude()).isEqualTo(36.7213);
                            assertThat(incident.location().longitude()).isEqualTo(-4.4214);
                            assertThat(incident.location().district()).isNull();
                            assertThat(incident.reportedAt()).isEqualTo(MONDAY);
                        });
        assertThat(
                        queries.get(
                                reported.getPublicId(),
                                operator.getPublicId(),
                                Role.MUNICIPAL_OPERATOR))
                .isInstanceOfSatisfying(
                        IncidentResponse.Staff.class,
                        incident -> assertThat(incident.priority()).isEqualTo(Priority.LOW));
    }

    @Test
    void theCitizenHistoryHidesTheInternalReasonsAndTheStaffData() {
        var incident = entityManager.find(Incident.class, assigned.getId());
        incident.changeStatus(
                IncidentTransition.ACCEPTANCE, technician, TransitionDetails.none(), WEDNESDAY);
        incident.changeStatus(
                IncidentTransition.RESOLUTION,
                technician,
                TransitionDetails.withReason("Bulb replaced"),
                WEDNESDAY.plusSeconds(60));
        flushAndClear();

        var citizenView =
                queries.history(
                                assigned.getPublicId(),
                                citizen.getPublicId(),
                                Role.CITIZEN,
                                HISTORY_PAGE)
                        .content();
        var staffView =
                queries.history(
                                assigned.getPublicId(),
                                operator.getPublicId(),
                                Role.MUNICIPAL_OPERATOR,
                                HISTORY_PAGE)
                        .content();

        assertThat(citizenView)
                .allSatisfy(
                        change ->
                                assertThat(change).isInstanceOf(StatusChangeResponse.Citizen.class))
                .extracting(change -> ((StatusChangeResponse.Citizen) change).newStatus())
                .containsExactly(
                        IncidentStatus.REPORTED,
                        IncidentStatus.VALIDATED,
                        IncidentStatus.ASSIGNED,
                        IncidentStatus.IN_PROGRESS,
                        IncidentStatus.RESOLVED);
        assertThat(((StatusChangeResponse.Citizen) citizenView.getLast()).reason()).isNull();
        assertThat(staffView.getLast())
                .isInstanceOfSatisfying(
                        StatusChangeResponse.Staff.class,
                        change -> {
                            assertThat(change.reason()).isEqualTo("Bulb replaced");
                            assertThat(change.actor().id()).isEqualTo(technician.getPublicId());
                            assertThat(change.visibleToCitizen()).isTrue();
                        });
    }

    private List<UUID> listedIds(UUID userId, Role role) {
        return queries.list(userId, role, NO_FILTER, FIRST_PAGE).content().stream()
                .map(
                        summary ->
                                switch (summary) {
                                    case IncidentSummaryResponse.Staff staff -> staff.id();
                                    case IncidentSummaryResponse.Citizen own -> own.id();
                                })
                .toList();
    }

    private Incident persistedIncident(User reporter, Instant reportedAt) {
        var location = new Location();
        location.setCoordinates(WGS84.createPoint(new Coordinate(-4.4214, 36.7213)));

        var incident =
                Incident.report(
                        reporter,
                        "Street light off",
                        "Off since Monday.",
                        null,
                        location,
                        reportedAt);
        incident.classify(category, reportedAt);
        incident.prioritize(
                Priority.LOW, "Side street", PrioritySource.MANUAL, operator, reportedAt);
        // The report cascades to its location.
        entityManager.persist(incident);
        // What the citizen sent, through which they see the incident (ADR-0029).
        entityManager.persist(Report.opening(incident, null));
        return incident;
    }

    /** Validates the incident if needed and assigns it, one minute apart, after {@code after}. */
    private void assign(Incident incident, User assignee, Instant after) {
        if (incident.getStatus() == IncidentStatus.REPORTED) {
            incident.changeStatus(
                    IncidentTransition.VALIDATION,
                    operator,
                    TransitionDetails.none(),
                    after.plusSeconds(60));
        }
        incident.changeStatus(
                IncidentTransition.ASSIGNMENT,
                operator,
                TransitionDetails.assignment(department, assignee),
                after.plusSeconds(120));
    }

    private User persistedUser(Role role) {
        var user = new User();
        user.setName(role + " user");
        user.setEmail(role.name().toLowerCase() + "-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("not-a-real-hash");
        user.setRole(role);
        entityManager.persist(user);
        return user;
    }
}
