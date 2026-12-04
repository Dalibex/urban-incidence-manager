package es.uma.urbanpulse.notifications.repository;

import es.uma.urbanpulse.notifications.entity.PushToken;
import java.time.OffsetDateTime;
import java.util.Collection;
import java.util.List;
import java.util.Set;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface PushTokenRepository extends JpaRepository<PushToken, Long> {

    /** The ids of those among these users that have at least one token. */
    @Query("select distinct t.user.id from PushToken t where t.user.id in :userIds")
    Set<Long> findUserIdsWithToken(@Param("userIds") Collection<Long> userIds);

    /** The most tokens a citizen keeps; the newest ones win. */
    int MAX_TOKENS_PER_CITIZEN = 5;

    /**
     * The newest {@link #MAX_TOKENS_PER_CITIZEN} tokens of each of these users, ordered by token id
     * (the order of insertion, so stable between calls).
     */
    default List<RecipientToken> findTokensOf(Collection<Long> userIds) {
        return findNewestTokensOf(userIds, MAX_TOKENS_PER_CITIZEN).stream()
                .map(row -> new RecipientToken(((Number) row[0]).longValue(), (String) row[1]))
                .toList();
    }

    @Query(
            value =
                    """
                    SELECT ranked.user_id, ranked.token
                    FROM (
                        SELECT t.id, t.user_id, t.token,
                               ROW_NUMBER() OVER (
                                   PARTITION BY t.user_id ORDER BY t.created_at DESC, t.id DESC) AS position
                        FROM push_token t
                        WHERE t.user_id IN (:userIds)
                    ) ranked
                    WHERE ranked.position <= :limit
                    ORDER BY ranked.id
                    """,
            nativeQuery = true)
    List<Object[]> findNewestTokensOf(
            @Param("userIds") Collection<Long> userIds, @Param("limit") int limit);

    /**
     * Deletes the user's tokens other than {@code keep} that are not among the {@code limit} newest
     * (by {@code created_at}, then id) of those; {@code keep} itself is never deleted.
     */
    @Modifying
    @Query(
            value =
                    """
                    DELETE FROM push_token
                    WHERE user_id = :userId AND token <> :keep
                      AND id NOT IN (
                          SELECT id FROM push_token
                          WHERE user_id = :userId AND token <> :keep
                          ORDER BY created_at DESC, id DESC
                          LIMIT :limit)
                    """,
            nativeQuery = true)
    void deleteOlderThanNewest(
            @Param("userId") Long userId, @Param("keep") String keep, @Param("limit") int limit);

    /**
     * Stores the token for the user, or, if it is already stored, moves it to the user and renews
     * {@code last_registered_at}. {@code created_at} is the first registration by the current
     * holder: it stays when the same user registers again and restarts when the token changes user.
     */
    @Modifying
    @Query(
            value =
                    """
                    INSERT INTO push_token (user_id, token, created_at, last_registered_at)
                    VALUES (:userId, :token, :now, :now)
                    ON CONFLICT (token) DO UPDATE
                    SET created_at = CASE WHEN push_token.user_id <> EXCLUDED.user_id
                                          THEN EXCLUDED.created_at ELSE push_token.created_at END,
                        user_id = EXCLUDED.user_id,
                        last_registered_at = EXCLUDED.last_registered_at
                    """,
            nativeQuery = true)
    void register(
            @Param("userId") Long userId,
            @Param("token") String token,
            @Param("now") OffsetDateTime now);

    /**
     * @return how many it deleted
     */
    @Modifying
    @Query("DELETE FROM PushToken t WHERE t.user.id = :userId")
    int deleteAllOf(@Param("userId") Long userId);

    /**
     * @return how many it deleted, 0 or 1
     */
    @Modifying
    @Query("DELETE FROM PushToken t WHERE t.token = :token")
    int deleteByToken(@Param("token") String token);

    /**
     * Deletes the token unless its device registered it again at {@code before} or later.
     *
     * @return how many it deleted, 0 or 1
     */
    @Modifying
    @Query("DELETE FROM PushToken t WHERE t.token = :token AND t.lastRegisteredAt < :before")
    int deleteIfRegisteredBefore(
            @Param("token") String token, @Param("before") OffsetDateTime before);

    /**
     * @return how many it deleted
     */
    @Modifying
    @Query("DELETE FROM PushToken t WHERE t.lastRegisteredAt < :cutoff")
    int deleteRegisteredBefore(@Param("cutoff") OffsetDateTime cutoff);
}
