package es.uma.urbanpulse.urbancontext.service;

import es.uma.urbanpulse.urbancontext.entity.WeatherGridPoint;
import java.util.List;

/**
 * What a weather source answered for one grid point.
 *
 * @param point the point asked for
 * @param steps one reading per 15-minute step of the period, oldest first; {@code observedAt} is
 *     the instant of the step
 */
public record GridWeather(WeatherGridPoint point, List<WeatherReading> steps) {

    public GridWeather {
        steps = List.copyOf(steps);
    }
}
