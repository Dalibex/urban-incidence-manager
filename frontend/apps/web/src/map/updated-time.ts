/**
 * Time zone of Málaga, as `formatInstant` of `@urbanpulse/ui` uses it. That one has no time-only
 * format, and the map line only needs the hour.
 */
const CITY_TIME_ZONE = 'Europe/Madrid';

const TIME_OF_DAY = new Intl.DateTimeFormat('en-GB', {
  timeStyle: 'short',
  timeZone: CITY_TIME_ZONE,
});

/** The hour of an instant, in Málaga: `19:25`. */
export function formatTimeOfDay(instant: Date | number): string {
  return TIME_OF_DAY.format(instant);
}
