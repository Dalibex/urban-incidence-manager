import { describe, expect, it } from 'vitest';

import { areaOf } from './map-area';

function bounds(south: number, west: number, north: number, east: number) {
  return {
    getSouth: () => south,
    getWest: () => west,
    getNorth: () => north,
    getEast: () => east,
  };
}

describe('areaOf', () => {
  it('names each limit of the view, latitude and longitude in their place', () => {
    expect(areaOf(bounds(36.68, -4.52, 36.76, -4.34))).toEqual({
      minLatitude: 36.68,
      minLongitude: -4.52,
      maxLatitude: 36.76,
      maxLongitude: -4.34,
    });
  });

  it('clamps a view past the poles or the antimeridian to the ranges the API accepts', () => {
    expect(areaOf(bounds(-95, -200, 95, 200))).toEqual({
      minLatitude: -90,
      minLongitude: -180,
      maxLatitude: 90,
      maxLongitude: 180,
    });
  });
});
