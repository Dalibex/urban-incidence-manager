package es.uma.urbanpulse.incidents.dto;

import es.uma.urbanpulse.incidents.entity.Report;

/**
 * {@code ReportPosition}: the position as the citizen sent it, in WGS 84 decimal degrees.
 *
 * @param accuracy in metres; {@code null} when the device did not report one
 */
public record ReportPosition(double latitude, double longitude, Double accuracy) {

    static ReportPosition of(Report report) {
        var point = report.getCoordinates();
        return new ReportPosition(point.getY(), point.getX(), report.getAccuracy());
    }
}
