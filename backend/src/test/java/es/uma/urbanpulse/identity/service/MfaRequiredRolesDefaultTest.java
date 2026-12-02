package es.uma.urbanpulse.identity.service;

import static org.assertj.core.api.Assertions.assertThat;

import es.uma.urbanpulse.identity.entity.Role;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.List;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.core.io.ClassPathResource;

/**
 * A new staff role must not ship without the second factor (#355): the list of {@code
 * MFA_REQUIRED_ROLES} is copied in five files, and each copy has to name every role but the
 * citizen. The tests run from {@code backend/}, so the root files are read from {@code ..}.
 */
class MfaRequiredRolesDefaultTest {

    private static final Pattern APPLICATION_DEFAULT =
            Pattern.compile("required-roles:\\s*\\$\\{MFA_REQUIRED_ROLES:([^}]*)}");
    private static final Pattern COMPOSE_DEFAULT =
            Pattern.compile("MFA_REQUIRED_ROLES:\\s*\\$\\{MFA_REQUIRED_ROLES-([^}]*)}");
    private static final Pattern ENV_EXAMPLE =
            Pattern.compile("^MFA_REQUIRED_ROLES=(.*)$", Pattern.MULTILINE);

    @Test
    void theApplicationDefaultAsksEveryRoleButTheCitizenForACode() throws IOException {
        // Arrange
        var yaml =
                new ClassPathResource("application.yaml")
                        .getContentAsString(StandardCharsets.UTF_8);

        // Act
        var listed = rolesListedIn(yaml, APPLICATION_DEFAULT);

        // Assert
        assertThat(listed).containsExactlyInAnyOrderElementsOf(staffRoles());
    }

    @ParameterizedTest
    @ValueSource(strings = {"../docker-compose.yaml", "docker-compose.yaml"})
    void aComposeFileDefaultAsksEveryRoleButTheCitizenForACode(String file) throws IOException {
        // Arrange
        var text = Files.readString(Path.of(file), StandardCharsets.UTF_8);

        // Act
        var listed = rolesListedIn(text, COMPOSE_DEFAULT);

        // Assert
        assertThat(listed).as(file).containsExactlyInAnyOrderElementsOf(staffRoles());
    }

    @ParameterizedTest
    @ValueSource(strings = {"../.env.example", ".env.example"})
    void anEnvExampleAsksEveryRoleButTheCitizenForACode(String file) throws IOException {
        // Arrange
        var text = Files.readString(Path.of(file), StandardCharsets.UTF_8);

        // Act
        var listed = rolesListedIn(text, ENV_EXAMPLE);

        // Assert
        assertThat(listed).as(file).containsExactlyInAnyOrderElementsOf(staffRoles());
    }

    private static List<String> staffRoles() {
        return Arrays.stream(Role.values())
                .filter(role -> role != Role.CITIZEN)
                .map(Enum::name)
                .toList();
    }

    private static List<String> rolesListedIn(String text, Pattern pattern) {
        var matcher = pattern.matcher(text);
        if (!matcher.find()) {
            throw new IllegalStateException("no MFA_REQUIRED_ROLES list matches " + pattern);
        }
        return Arrays.stream(matcher.group(1).split(",")).map(String::trim).toList();
    }
}
