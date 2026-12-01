package es.uma.urbanpulse.identity.service;

import es.uma.urbanpulse.identity.dto.CreateUserMfaResetRequest;
import es.uma.urbanpulse.identity.dto.CreateUserRequest;
import es.uma.urbanpulse.identity.dto.UpdateUserRequest;
import es.uma.urbanpulse.identity.dto.UserResponse;
import es.uma.urbanpulse.identity.entity.AuditAction;
import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.identity.entity.User;
import es.uma.urbanpulse.identity.repository.MfaChallengeRepository;
import es.uma.urbanpulse.identity.repository.UserRepository;
import es.uma.urbanpulse.incidents.repository.IncidentRepository;
import es.uma.urbanpulse.shared.error.FieldError;
import es.uma.urbanpulse.shared.text.Texts;
import es.uma.urbanpulse.shared.web.PageResponse;
import jakarta.validation.Validator;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Pageable;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * User management by administrators (#40): list, read, create staff accounts and change them. The
 * controller lets only {@code ADMINISTRATOR} in; every change records its audit entry in the same
 * transaction ({@code docs/security.md}, "Audit trail").
 */
@Service
public class UserAdministrationService {

    // Audit details: identifiers and domain values only, never a name, an email or a password.
    private static final String ROLE = "role";
    private static final String ENABLED = "enabled";
    private static final String PASSWORD_CHANGE_REQUIRED = "passwordChangeRequired";
    private static final String NAME = "name";
    private static final String CHANGED = "changed";
    private static final String REASON = "reason";

    /** How many incident titles a refused change lists; the rest are only counted. */
    private static final int LISTED_INCIDENTS = 5;

    private final UserRepository users;
    private final IncidentRepository incidents;
    private final PasswordEncoder passwordEncoder;
    private final SessionService sessions;
    private final AuditService audit;
    private final Validator validator;
    private final TransactionTemplate transactions;
    private final MfaChallengeRepository challenges;
    private final MfaService mfa;
    private final Clock clock;

    UserAdministrationService(
            UserRepository users,
            IncidentRepository incidents,
            PasswordEncoder passwordEncoder,
            SessionService sessions,
            AuditService audit,
            Validator validator,
            PlatformTransactionManager transactionManager,
            MfaChallengeRepository challenges,
            MfaService mfa,
            Clock clock) {
        this.users = users;
        this.incidents = incidents;
        this.passwordEncoder = passwordEncoder;
        this.sessions = sessions;
        this.audit = audit;
        this.validator = validator;
        this.transactions = new TransactionTemplate(transactionManager);
        this.challenges = challenges;
        this.mfa = mfa;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public PageResponse<UserResponse> list(UserFilter filter, Pageable page) {
        return PageResponse.of(users.findAll(filter.specification(), page), UserResponse::from);
    }

    @Transactional(readOnly = true)
    public UserResponse get(UUID userId) {
        return users.findByPublicId(userId)
                .map(UserResponse::from)
                .orElseThrow(() -> new UserNotFoundException(userId));
    }

    /**
     * Creates an enabled staff account that must change its password at the first sign-in (#165),
     * and records {@code CREATE_USER}.
     *
     * <p>bcrypt runs before the transaction, so it does not hold a database connection for about
     * 200 ms. The email is checked first so a duplicate does not spend that time, and the unique
     * constraint settles two creations with the same email at once.
     *
     * @throws InvalidUserChangeException if a field is not valid or the role is {@code CITIZEN}:
     *     citizens sign up
     * @throws EmailAlreadyExistsException if an account already has the email
     */
    public UserResponse create(UUID administratorId, CreateUserRequest request) {
        var errors = constraintErrors(request);
        if (request.role() == Role.CITIZEN) {
            errors.add(
                    new FieldError(ROLE, "must be a staff role: citizens sign up by themselves"));
        }
        if (!errors.isEmpty()) {
            throw new InvalidUserChangeException(errors);
        }
        var email = EmailAddresses.normalize(request.email());
        if (users.existsByEmail(email)) {
            throw new EmailAlreadyExistsException();
        }
        var user = new User();
        user.setName(Texts.strip(request.name()));
        user.setEmail(email);
        user.setPasswordHash(passwordEncoder.encode(request.password()));
        user.setRole(request.role());
        user.setEnabled(true);
        user.setPasswordChangeRequired(true);
        try {
            return transactions.execute(status -> insert(administratorId, user));
        } catch (DataIntegrityViolationException e) {
            throw new EmailAlreadyExistsException();
        }
    }

    private UserResponse insert(UUID administratorId, User user) {
        // Flushed here, so a duplicate email fails before the audit entry is written.
        var saved = users.saveAndFlush(user);
        audit.record(
                administratorId,
                AuditAction.CREATE_USER,
                AuditTarget.user(saved.getPublicId()),
                Map.of(),
                Map.of(
                        ROLE, saved.getRole(),
                        ENABLED, true,
                        PASSWORD_CHANGE_REQUIRED, true));
        return UserResponse.from(saved);
    }

    /**
     * Applies the properties present in the request that differ from the stored ones, with one
     * audit entry per kind of change; a request that changes nothing records nothing. Disabling
     * revokes every refresh token of the user, so the account cannot refresh again.
     *
     * <p>The user row is locked first: of two changes at once, the second waits and its {@code
     * before} is the result of the first (#63, T16). The acceptance of an incident locks the
     * technician's row too, so it either finishes before and its incident is seen here, or waits
     * and is refused because the account is no longer an enabled technician (#274).
     *
     * @throws UserNotFoundException if no user has the id
     * @throws InvalidUserChangeException if a field is not valid, administrators change their own
     *     role or disable themselves, the role changes from or to {@code CITIZEN}, or a technician
     *     with incidents in progress is disabled or loses the role: only they can resolve them
     *     (ADR-0020, #274); nothing changes then
     */
    @Transactional
    public UserResponse update(UUID administratorId, UUID userId, UpdateUserRequest request) {
        var user =
                users.findLockedByPublicId(userId)
                        .orElseThrow(() -> new UserNotFoundException(userId));
        var self = user.getPublicId().equals(administratorId);

        var newName = request.name() == null ? null : Texts.strip(request.name());
        var renames = newName != null && !newName.equals(user.getName());
        var changesRole = request.role() != null && request.role() != user.getRole();
        var wasEnabled = Boolean.TRUE.equals(user.getEnabled());
        var changesEnabled = request.enabled() != null && request.enabled() != wasEnabled;

        // A blank name, also of no-break spaces, is refused here by @Text, never stored empty.
        var errors = constraintErrors(request);
        if (changesRole && self) {
            errors.add(new FieldError(ROLE, "you cannot change your own role"));
        } else if (changesRole
                && (request.role() == Role.CITIZEN || user.getRole() == Role.CITIZEN)) {
            errors.add(
                    new FieldError(
                            ROLE,
                            "cannot change from or to CITIZEN: citizens sign up by themselves"));
        }
        if (changesEnabled && self && wasEnabled) {
            errors.add(new FieldError(ENABLED, "you cannot disable your own account"));
        }
        var disablesTechnician = changesEnabled && wasEnabled && user.getRole() == Role.TECHNICIAN;
        var demotesTechnician = changesRole && user.getRole() == Role.TECHNICIAN;
        if (disablesTechnician || demotesTechnician) {
            var inProgress = incidents.findTitlesInProgressFor(user.getId());
            if (!inProgress.isEmpty()) {
                if (demotesTechnician) {
                    errors.add(
                            new FieldError(ROLE, inProgressMessage("Change the role", inProgress)));
                }
                if (disablesTechnician) {
                    errors.add(
                            new FieldError(
                                    ENABLED,
                                    inProgressMessage("Deactivate the account", inProgress)));
                }
            }
        }
        if (!errors.isEmpty()) {
            throw new InvalidUserChangeException(errors);
        }

        var target = AuditTarget.user(userId);
        if (renames) {
            user.setName(newName);
            // Which field changed, never the name itself: the trail cannot be erased.
            audit.record(
                    administratorId,
                    AuditAction.UPDATE_USER,
                    target,
                    Map.of(),
                    Map.of(NAME, CHANGED));
        }
        if (changesRole) {
            var oldRole = user.getRole();
            user.setRole(request.role());
            audit.record(
                    administratorId,
                    AuditAction.CHANGE_ROLE,
                    target,
                    Map.of(ROLE, oldRole),
                    Map.of(ROLE, request.role()));
        }
        if (changesEnabled) {
            user.setEnabled(request.enabled());
            if (wasEnabled) {
                sessions.revokeAllSessions(user.getId());
            }
            audit.record(
                    administratorId,
                    wasEnabled ? AuditAction.DISABLE_USER : AuditAction.ENABLE_USER,
                    target,
                    Map.of(ENABLED, wasEnabled),
                    Map.of(ENABLED, !wasEnabled));
        }
        return UserResponse.from(user);
    }

    /**
     * Removes the second factor of a user who lost their phone (#57, ADR-0021), or unlocks one
     * whose code step was locked by consecutive wrong codes (#435): clears the secret and that
     * count, spends every open sign-in challenge, revokes every refresh token and records {@code
     * RESET_MFA} with the reason, in one transaction. An account still enrolling has no secret to
     * clear but may have wrong codes, and is unlocked the same way. Once it commits, the account
     * gets back its wrong-code attempts of the window, also when it had no second factor yet (its
     * first enrolment may have used them up). The user enrols again at the next sign-in. A user
     * without a second factor and without wrong codes is left as it is otherwise, and nothing is
     * recorded.
     *
     * <p>The user row is locked first, like {@link #update}, so a verification of a code that runs
     * at the same time either finishes before or finds the secret gone.
     *
     * @throws UserNotFoundException if no user has the id
     * @throws InvalidUserChangeException if the reason is not valid; nothing changes then
     */
    @Transactional
    public void resetMfa(UUID administratorId, UUID userId, CreateUserMfaResetRequest request) {
        var user =
                users.findLockedByPublicId(userId)
                        .orElseThrow(() -> new UserNotFoundException(userId));
        var errors = constraintErrors(request);
        if (!errors.isEmpty()) {
            throw new InvalidUserChangeException(errors);
        }
        // After the commit: a reset that rolls back leaves the limit as it was.
        TransactionSynchronizationManager.registerSynchronization(
                new TransactionSynchronization() {
                    @Override
                    public void afterCommit() {
                        mfa.restoreCodeAttempts(userId);
                    }
                });
        if (user.getMfaSecret() == null && user.getMfaFailedCodes() == 0) {
            return;
        }
        user.setMfaSecret(null);
        user.setMfaLastTimeStep(null);
        user.setMfaFailedCodes(0);
        challenges.spendOpen(
                user.getId(), OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC));
        sessions.revokeAllSessions(user.getId());
        audit.record(
                administratorId,
                AuditAction.RESET_MFA,
                AuditTarget.user(userId),
                Map.of(),
                Map.of(REASON, Texts.strip(request.reason())));
    }

    /**
     * Why a technician with incidents in progress keeps the account as it is, with the first
     * {@value #LISTED_INCIDENTS} titles so the administrator can find them. Titles only: the
     * administrator sees every incident, and its id says nothing to a person.
     */
    private static String inProgressMessage(
            String action, List<IncidentRepository.Title> inProgress) {
        var titles =
                inProgress.stream()
                        .limit(LISTED_INCIDENTS)
                        .map(incident -> "\u201C" + incident.getTitle() + "\u201D")
                        .collect(Collectors.joining(", "));
        var more = inProgress.size() - LISTED_INCIDENTS;
        var one = inProgress.size() == 1;
        return "This technician has "
                + (one ? "1 incident" : inProgress.size() + " incidents")
                + " in progress that only they can resolve: "
                + titles
                + (more > 0 ? " and " + more + " more" : "")
                + ". "
                + action
                + (one ? " once it is resolved." : " once they are resolved.");
    }

    /**
     * The Bean Validation errors of a body, ordered by field. The controller has no {@code @Valid}:
     * it would answer a {@code 422} with these errors alone, and the client would learn of the
     * rules of the service (a staff role, the administrator's own role or account) only after
     * fixing them. Checked here, they are joined with those rules in one {@code 422}.
     */
    private ArrayList<FieldError> constraintErrors(Object body) {
        return validator.validate(body).stream()
                .map(
                        violation ->
                                new FieldError(
                                        violation.getPropertyPath().toString(),
                                        violation.getMessage()))
                .sorted(Comparator.comparing(FieldError::field))
                .collect(Collectors.toCollection(ArrayList::new));
    }
}
