package es.uma.urbanpulse.urbancontext.service;

import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Configuration;

/**
 * The configuration of the weather enrichment (ADR-0018) and of the load of the district and
 * neighbourhood polygons (ADR-0028).
 */
@Configuration
@EnableConfigurationProperties({WeatherEnrichmentProperties.class, OpenDataProperties.class})
class UrbanContextConfig {}
