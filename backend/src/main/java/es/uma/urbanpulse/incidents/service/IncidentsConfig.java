package es.uma.urbanpulse.incidents.service;

import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Configuration;

/** The configuration of the merge suggestions (ADR-0029, #337). */
@Configuration
@EnableConfigurationProperties(MergeSuggestionProperties.class)
class IncidentsConfig {}
