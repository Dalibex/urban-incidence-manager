package es.uma.urbanpulse.urbancontext.service;

/**
 * The weather source refused the request ({@code 4xx} other than {@code 429}) or sent an answer
 * that cannot be read. The same request would fail again; the grid job stores nothing from that run
 * and logs the cause (ADR-0028).
 */
public class WeatherAnswerRejectedException extends RuntimeException {

    public WeatherAnswerRejectedException(String message) {
        super(message);
    }

    public WeatherAnswerRejectedException(String message, Throwable cause) {
        super(message, cause);
    }
}
