package es.uma.urbanpulse.notifications;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import es.uma.urbanpulse.identity.entity.Role;
import java.util.Locale;
import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;

/**
 * Accounts with a real password that sign in through the API, so a test holds the access and
 * refresh tokens of a real session: the push token tests need a session the server can end.
 */
final class SignedInAccounts {

    static final String PASSWORD = "Correct-Horse-Battery-9";

    record Account(UUID id, String email) {}

    record Session(String accessToken, String refreshToken) {}

    private SignedInAccounts() {}

    /** A new account of {@code role} with {@link #PASSWORD}; the caller deletes it. */
    static Account create(JdbcTemplate jdbc, PasswordEncoder passwordEncoder, Role role) {
        String email =
                role.name().toLowerCase(Locale.ROOT) + "-" + UUID.randomUUID() + "@example.com";
        UUID id =
                jdbc.queryForObject(
                        "INSERT INTO users (name, email, password_hash, role)"
                                + " VALUES (?, ?, ?, ?) RETURNING public_id",
                        UUID.class,
                        "Test " + role,
                        email,
                        passwordEncoder.encode(PASSWORD),
                        role.name());
        return new Account(id, email);
    }

    static Session signIn(MockMvc mvc, Account account) throws Exception {
        String answer =
                mvc.perform(
                                post("/api/v1/sessions")
                                        .contentType(MediaType.APPLICATION_JSON)
                                        .content(
                                                "{\"email\": \"%s\", \"password\": \"%s\"}"
                                                        .formatted(account.email(), PASSWORD)))
                        .andExpect(status().isCreated())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        return new Session(
                JsonPath.read(answer, "$.accessToken"), JsonPath.read(answer, "$.refreshToken"));
    }

    static String bearer(Session session) {
        return "Bearer " + session.accessToken();
    }
}
