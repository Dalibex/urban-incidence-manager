import type { MapArea } from '../incidents/incident-queries';

/** The limits of the part of a map on screen, as MapLibre's `LngLatBounds` gives them. */
export interface ScreenBounds {
  getSouth(): number;
  getWest(): number;
  getNorth(): number;
  getEast(): number;
}

/**
 * The part of the map on screen as a bounding box the API accepts. Zoomed far out, MapLibre can
 * report a view past the poles or across the antimeridian, which the API rejects with `400`, so
 * each limit is clamped to its range.
 */
export function areaOf(bounds: ScreenBounds): MapArea {
  return {
    minLatitude: clamp(bounds.getSouth(), 90),
    minLongitude: clamp(bounds.getWest(), 180),
    maxLatitude: clamp(bounds.getNorth(), 90),
    maxLongitude: clamp(bounds.getEast(), 180),
  };
}

function clamp(value: number, limit: number): number {
  return Math.min(limit, Math.max(-limit, value));
}
