package es.uma.urbanpulse.identity.repository;

import es.uma.urbanpulse.identity.entity.Role;
import es.uma.urbanpulse.identity.entity.User;
import jakarta.persistence.LockModeType;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Lock;

public interface UserRepository extends JpaRepository<User, Long>, JpaSpecificationExecutor<User> {

    /**
     * Locks the user row until the transaction ends ({@code SELECT ... FOR UPDATE}). Lock the user
     * before any of its refresh tokens, so two transactions never wait for each other.
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<User> findLockedById(Long id);

    /** Locks like {@link #findLockedById}, for a user named by its public id. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<User> findLockedByPublicId(UUID publicId);

    Optional<User> findByPublicId(UUID publicId);

    boolean existsByPublicId(UUID publicId);

    List<User> findByPublicIdIn(Collection<UUID> publicIds);

    /** Emails are stored in lower case, so the caller passes the normalised email. */
    Optional<User> findByEmail(String email);

    boolean existsByEmail(String email);

    boolean existsByRoleAndEnabledTrue(Role role);

    /** The enabled users of one role, in the order of {@code page}. */
    Page<User> findByRoleAndEnabledTrue(Role role, Pageable page);
}
