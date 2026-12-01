package es.uma.urbanpulse.urbancontext.service;

import es.uma.urbanpulse.urbancontext.entity.WeatherGridPoint;
import java.time.Instant;
import java.util.List;

/**
 * The weather of the grid of ADR-0028. Open-Meteo is the only implementation (ADR-0018); changing
 * to another source, such as AEMET, replaces it and its {@code ContextSource}, whose name is the
 * stored {@code source}.
 */
public interface WeatherProvider {

    /** The name stored as the {@code source} of each observation. */
    String source();

    /**
     * The forecast of every point of the grid in one call.
     *
     * @param points the points to ask for
     * @param from the first 15-minute step, inclusive, UTC
     * @param to the last 15-minute step, inclusive, UTC
     * @return one answer per point, in the order of {@code points}; any value the source did not
     *     send is {@code null}
     * @throws WeatherSourceUnavailableException if the source does not answer in time, or answers
     *     that it cannot now ({@code 429}, {@code 5xx}): worth trying again later
     * @throws WeatherAnswerRejectedException if the source refuses the request, its answer cannot
     *     be read, or it has a number of locations different from the points
     */
    List<GridWeather> gridWeather(List<WeatherGridPoint> points, Instant from, Instant to);
}
