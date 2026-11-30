package es.uma.urbanpulse.urbancontext.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.InputStream;
import java.net.URI;
import java.security.MessageDigest;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.time.Duration;
import java.util.HexFormat;
import org.junit.jupiter.api.Test;

/** The settings of the load of the polygons (ADR-0028, #350), and the root the portal needs. */
class OpenDataPropertiesTest {

    private static final URI PORTAL = URI.create("https://datosabiertos.malaga.eu");
    private static final Duration WEEK = Duration.ofDays(7);
    private static final Duration TIMEOUT = Duration.ofSeconds(30);

    @Test
    void anEmptyProxyMeansDirectDownloads() {
        var properties = new OpenDataProperties(true, PORTAL, URI.create(""), WEEK, TIMEOUT);

        assertThat(properties.proxy()).isNull();
    }

    @Test
    void acceptsTheProxyOfTheDeployment() {
        var proxy = URI.create("http://egress-proxy:3128");

        assertThat(new OpenDataProperties(true, PORTAL, proxy, WEEK, TIMEOUT).proxy())
                .isEqualTo(proxy);
    }

    @Test
    void refusesPlainHttpToARemoteHost() {
        var plain = URI.create("http://datosabiertos.malaga.eu");

        assertThatThrownBy(() -> new OpenDataProperties(true, plain, null, WEEK, TIMEOUT))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage(
                        "urbanpulse.open-data.base-url must be https, or http only for localhost");
    }

    @Test
    void refusesARefreshIntervalThatIsNotPositive() {
        assertThatThrownBy(() -> new OpenDataProperties(true, PORTAL, null, Duration.ZERO, TIMEOUT))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("urbanpulse.open-data.refresh-interval must be a positive duration");
    }

    @Test
    void refusesATimeoutThatIsNotPositive() {
        assertThatThrownBy(
                        () ->
                                new OpenDataProperties(
                                        true, PORTAL, null, WEEK, Duration.ofSeconds(-1)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("urbanpulse.open-data.timeout must be a positive duration");
    }

    /**
     * The SSL bundle of the portal trusts this file alone: it must stay the root of the FNMT whose
     * fingerprint application.yaml names, the one the portal's certificate comes from.
     */
    @Test
    void theTrustedRootIsTheOneOfTheFnmt() throws Exception {
        X509Certificate root;
        try (InputStream pem = getClass().getResourceAsStream("/tls/ac-raiz-fnmt-rcm.pem")) {
            root =
                    (X509Certificate)
                            CertificateFactory.getInstance("X.509").generateCertificate(pem);
        }

        assertThat(root.getSubjectX500Principal().getName())
                .isEqualTo("OU=AC RAIZ FNMT-RCM,O=FNMT-RCM,C=ES");
        assertThat(
                        HexFormat.of()
                                .formatHex(
                                        MessageDigest.getInstance("SHA-256")
                                                .digest(root.getEncoded())))
                .isEqualTo("ebc5570c29018c4d67b1aa127baf12f703b4611ebc17b7dab5573894179b93fa");
    }
}
