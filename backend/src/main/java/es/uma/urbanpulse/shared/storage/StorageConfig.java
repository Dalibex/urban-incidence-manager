package es.uma.urbanpulse.shared.storage;

import jakarta.servlet.MultipartConfigElement;
import java.nio.file.Path;
import java.time.Clock;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.servlet.MultipartConfigFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.util.unit.DataSize;
import tools.jackson.databind.json.JsonMapper;

/**
 * The {@link StorageService} of the application, chosen by {@code STORAGE_PROVIDER} ({@code local}
 * by default, ADR-0027), and the limits of the evidence policy.
 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties({EvidenceProperties.class, CloudinaryProperties.class})
class StorageConfig {

    // Room for the multipart boundaries and headers around the file.
    private static final DataSize MULTIPART_OVERHEAD = DataSize.ofKilobytes(64);

    @Bean
    StorageProviders storageProviders(
            @Value("${urbanpulse.storage.base-path}") Path basePath,
            CloudinaryProperties cloudinary,
            JsonMapper json,
            Clock clock) {
        return new StorageProviders(basePath, cloudinary, json, clock);
    }

    @Bean
    StorageService storageService(
            StorageProviders providers, @Value("${urbanpulse.storage.provider}") String provider) {
        return providers.create(provider);
    }

    /**
     * The server refuses an upload over {@code EVIDENCE_MAX_FILE_SIZE} while reading it, before it
     * is held in memory; {@code ApiExceptionHandler} answers it with {@code 413}. Replaces Spring
     * Boot's default of 1 MB.
     */
    @Bean
    MultipartConfigElement multipartConfigElement(EvidenceProperties evidence) {
        var factory = new MultipartConfigFactory();
        factory.setMaxFileSize(evidence.maxFileSize());
        factory.setMaxRequestSize(
                DataSize.ofBytes(evidence.maxFileSize().toBytes() + MULTIPART_OVERHEAD.toBytes()));
        return factory.createMultipartConfig();
    }
}
