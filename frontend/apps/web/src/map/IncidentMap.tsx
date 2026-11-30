import 'maplibre-gl/dist/maplibre-gl.css';

import type { components } from '@urbanpulse/api-client';
import { colors, fontSizes, iconSizes, spacing } from '@urbanpulse/ui';
import {
  addProtocol,
  setWorkerUrl,
  type ExpressionSpecification,
  type GeoJSONSource,
  type Map as MapLibreMap,
} from 'maplibre-gl';
import mapWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { Protocol } from 'pmtiles';
import { useCallback, useMemo, useRef, useState, type Ref } from 'react';
import Map, {
  Layer,
  Source,
  type LayerProps,
  type MapLayerMouseEvent,
  type MapRef,
} from 'react-map-gl/maplibre';

import type { MapArea } from '../incidents/incident-queries';
import { cameraMotion, prefersReducedMotion } from './camera-motion';
import { iconDataUrl } from './category-icons';
import {
  CLUSTER_COLOR,
  COLLISION_IMAGE_ID,
  HIGH_BORDER,
  MARKER_STROKE_WIDTH,
  markerIconImages,
  PRIORITY_MARKS,
  PRIORITY_RANK,
  statusBadgeImages,
  toFeatureCollection,
  type IncidentFeatureProperties,
  type PriorityMark,
} from './incident-features';
import styles from './Map.module.css';
import { areaOf } from './map-area';
import { MapControls } from './MapControls';
import { CLUSTER_MAX_ZOOM, MALAGA_VIEW, mapStyleUrl } from './map-config';
import { statusBadgeDataUrl } from './status-icons';

type IncidentPosition = components['schemas']['IncidentPosition'];
type Category = components['schemas']['CategoryResponse'];

// MapLibre looks for its worker next to its own module, which Vite moves when it bundles it, so
// the map would not draw. Vite serves the worker file as it is and gives its address here.
setWorkerUrl(mapWorkerUrl);

// The style loads the tiles as `pmtiles://.../malaga.pmtiles`: one file read with range requests,
// with no tile server (ADR-0016). MapLibre keeps the protocols globally, so it is added once.
addProtocol('pmtiles', new Protocol().tile);

const SOURCE_ID = 'incidents';
const CLUSTER_LAYER = 'incident-clusters';
const POINT_LAYER = 'incident-points';
/** Clusters merge the incidents within this many pixels. */
const CLUSTER_RADIUS = 50;

/** The highest priority of a cluster's incidents, as a cluster property. */
const MAX_PRIORITY = 'maxPriorityRank';

// One meaning per visual channel (#196): the color of a marker is its status, as in the badges of
// the lists, the priority is its size, a dark border for `HIGH` and, on a cluster, a label, and the
// icon inside it is its category (#267). A cluster has no icon: its incidents mix categories.

/** An offset as a `literal` expression, the way a `step` can return an array. */
type PixelPair = ['literal', [number, number]];

/**
 * A `step` expression over a priority rank: the value of the highest rank not above it, read from
 * {@link PRIORITY_MARKS} so the map and its legend never disagree.
 */
function byPriority(
  rank: ExpressionSpecification,
  valueOf: (mark: PriorityMark) => string | number | PixelPair,
): ExpressionSpecification {
  const [none, ...levels] = PRIORITY_MARKS;
  return [
    'step',
    rank,
    valueOf(none!),
    ...levels.flatMap((mark) => [mark.rank, valueOf(mark)]),
  ] as ExpressionSpecification;
}

/** Cluster radius by the number of incidents, in three steps so sizes stay comparable. */
const CLUSTER_SIZES = { small: 16, medium: 22, large: 28, mediumFrom: 10, largeFrom: 50 } as const;
/**
 * The labels of a cluster, in pixels: the smallest size of the type scale. MapLibre draws on a
 * canvas and cannot read the CSS variables, so the geometry of the map stays in named constants
 * here, with the values of the shared tokens where there is one.
 */
const CLUSTER_LABEL_SIZE = fontSizes.small;
/** Room around a label that another label may not enter, so two never overlap. */
const LABEL_PADDING = spacing.xs;

const clusterLayer: LayerProps = {
  id: CLUSTER_LAYER,
  type: 'circle',
  source: SOURCE_ID,
  filter: ['has', 'point_count'],
  paint: {
    'circle-color': CLUSTER_COLOR,
    'circle-radius': [
      'step',
      ['get', 'point_count'],
      CLUSTER_SIZES.small,
      CLUSTER_SIZES.mediumFrom,
      CLUSTER_SIZES.medium,
      CLUSTER_SIZES.largeFrom,
      CLUSTER_SIZES.large,
    ],
    'circle-stroke-width': MARKER_STROKE_WIDTH,
    'circle-stroke-color': colors.background,
  },
};

/** A font of the self-hosted glyphs (tiles/Dockerfile), never one from an external host. */
const LABEL_FONT = ['Noto Sans Bold'];

const clusterCountLayer: LayerProps = {
  id: 'incident-cluster-count',
  type: 'symbol',
  source: SOURCE_ID,
  filter: ['has', 'point_count'],
  layout: {
    'text-field': ['get', 'point_count_abbreviated'],
    'text-font': LABEL_FONT,
    'text-size': CLUSTER_LABEL_SIZE,
    // The count is always there: it is the cluster.
    'text-allow-overlap': true,
  },
  paint: { 'text-color': colors.background },
};

/** A step over the size of a cluster, with the value `valueOf` gives for each radius. */
function byClusterSize(valueOf: (radius: number) => number): ExpressionSpecification {
  return [
    'step',
    ['get', 'point_count'],
    valueOf(CLUSTER_SIZES.small),
    CLUSTER_SIZES.mediumFrom,
    valueOf(CLUSTER_SIZES.medium),
    CLUSTER_SIZES.largeFrom,
    valueOf(CLUSTER_SIZES.large),
  ] as ExpressionSpecification;
}

/**
 * The circles are drawn by `circle` layers, which take no part in the collision of labels: a label
 * would be drawn over the next circle. So each cluster and each marker also has an invisible
 * `symbol` whose box is its circle, which the labels avoid. MapLibre places the top layers of the
 * style first, so these sit above the labels they keep away. One transparent image, scaled to the
 * size of each circle, is all they draw.
 */
const COLLISION_IMAGE_PX = 4;

/** The size to scale the transparent image to, for a circle of this radius and edge, in pixels. */
function collisionScale(radius: number, edge: number): number {
  return (2 * radius + edge) / COLLISION_IMAGE_PX;
}

/** Adds the transparent image the collision symbols are drawn with. */
function addCollisionImage(map: MapLibreMap): void {
  if (!map.hasImage(COLLISION_IMAGE_ID)) {
    map.addImage(COLLISION_IMAGE_ID, {
      width: COLLISION_IMAGE_PX,
      height: COLLISION_IMAGE_PX,
      data: new Uint8Array(COLLISION_IMAGE_PX * COLLISION_IMAGE_PX * 4),
    });
  }
}

/**
 * MapLibre pulls a label anchored `top` or `bottom` back toward its point by `baselineOffset`, 7 of
 * the 24 units of an em (`maplibre-gl` `evaluateVariableOffset`). Without this much more offset the
 * padded label would overlap the box of its own cluster, and those two sides would never fit.
 */
const TEXT_BASELINE_EM = 7 / 24;

/** The ways a priority label may sit around its cluster, in the order it tries them. */
const LABEL_ANCHORS: ('top' | 'bottom' | 'right' | 'left')[] = ['top', 'bottom', 'right', 'left'];

/**
 * The highest priority of a cluster in words, beside it (a cluster without priority has none). The
 * label avoids the boxes of every cluster and marker, its own included, which sit in layers above
 * it: it tries the sides in turn, and when none is free it is left out, while the cluster keeps its
 * count. The bigger cluster places first, so it keeps its label.
 */
const clusterPriorityLayer: LayerProps = {
  id: 'incident-cluster-priority',
  type: 'symbol',
  source: SOURCE_ID,
  filter: ['has', 'point_count'],
  layout: {
    'symbol-sort-key': ['-', ['get', 'point_count']],
    'text-field': byPriority(['get', MAX_PRIORITY], ({ rank, label }) => (rank > 0 ? label : '')),
    'text-font': LABEL_FONT,
    'text-size': CLUSTER_LABEL_SIZE,
    'text-variable-anchor': LABEL_ANCHORS,
    // Just outside the box of each size, whose padding is also kept clear, in ems of the label.
    'text-radial-offset': byClusterSize(
      (radius) =>
        (radius + MARKER_STROKE_WIDTH / 2 + LABEL_PADDING + 1) / CLUSTER_LABEL_SIZE +
        TEXT_BASELINE_EM,
    ),
    'text-optional': true,
    'text-allow-overlap': false,
    'text-padding': LABEL_PADDING,
  },
  paint: {
    'text-color': CLUSTER_COLOR,
    'text-halo-color': colors.background,
    'text-halo-width': MARKER_STROKE_WIDTH,
  },
};

/**
 * The invisible box of each cluster, which the priority labels avoid. It is its own layer, above
 * the labels: a box enters the collision only when its symbol is placed, and in the layer of the
 * labels a big cluster would place its label before the box of a smaller one existed.
 */
const clusterCollisionLayer: LayerProps = {
  id: 'incident-cluster-collision',
  type: 'symbol',
  source: SOURCE_ID,
  filter: ['has', 'point_count'],
  layout: {
    'icon-image': COLLISION_IMAGE_ID,
    'icon-size': byClusterSize((radius) => collisionScale(radius, MARKER_STROKE_WIDTH)),
    'icon-allow-overlap': true,
    'icon-ignore-placement': false,
  },
};

const isHigh: ExpressionSpecification = ['==', ['get', 'priorityRank'], PRIORITY_RANK.HIGH];

const pointLayer: LayerProps = {
  id: POINT_LAYER,
  type: 'circle',
  source: SOURCE_ID,
  filter: ['!', ['has', 'point_count']],
  paint: {
    'circle-color': ['get', 'color'],
    'circle-radius': byPriority(['get', 'priorityRank'], ({ radius }) => radius),
    'circle-stroke-width': ['case', isHigh, HIGH_BORDER.width, MARKER_STROKE_WIDTH],
    'circle-stroke-color': ['case', isHigh, HIGH_BORDER.color, colors.background],
  },
};

/** The invisible box of each marker, which the priority labels of the clusters avoid. */
const markerCollisionLayer: LayerProps = {
  id: 'incident-marker-collision',
  type: 'symbol',
  source: SOURCE_ID,
  filter: ['!', ['has', 'point_count']],
  layout: {
    'icon-image': COLLISION_IMAGE_ID,
    // The widest edge, so the box also covers the dark border of `HIGH`.
    'icon-size': byPriority(['get', 'priorityRank'], ({ radius }) =>
      collisionScale(radius, HIGH_BORDER.width),
    ),
    'icon-allow-overlap': true,
    'icon-ignore-placement': false,
  },
};

/** Icons are drawn at twice their size on screen, so they stay sharp on high-density screens. */
const ICON_PIXEL_RATIO = 2;
/** The size on screen of an icon image, in pixels, at `icon-size` 1. */
const ICON_IMAGE_SIZE = 24;
/** How wide the icon is against the radius of its marker: it fits inside the circle. */
const ICON_TO_RADIUS = 1.2;

const iconLayer: LayerProps = {
  id: 'incident-icons',
  type: 'symbol',
  source: SOURCE_ID,
  filter: ['!', ['has', 'point_count']],
  layout: {
    'icon-image': ['get', 'icon'],
    'icon-size': byPriority(
      ['get', 'priorityRank'],
      ({ radius }) => (radius * ICON_TO_RADIUS) / ICON_IMAGE_SIZE,
    ),
    // Every marker has its icon, like its circle, however close the markers are.
    'icon-allow-overlap': true,
    'icon-ignore-placement': true,
  },
};

/** The size on screen of the status badge at the edge of a marker, in pixels (#384). */
const STATUS_BADGE_PX = iconSizes.inline;
/** The badge sits on the edge of its marker, at 45 degrees up and to the right. */
const BADGE_DIAGONAL = Math.SQRT1_2;

/** The distance of the badge from the centre of a marker along each axis, to a tenth of a pixel. */
function badgeOffset(radius: number): PixelPair {
  const distance = Math.round(radius * BADGE_DIAGONAL * 10) / 10;
  return ['literal', [distance, -distance]];
}

/**
 * The small mark of the status at the upper-right edge of each marker, so the status is not told by
 * the colour alone. Its centre is on the circle of the marker, which changes with the priority.
 */
const statusBadgeLayer: LayerProps = {
  id: 'incident-status-badges',
  type: 'symbol',
  source: SOURCE_ID,
  filter: ['!', ['has', 'point_count']],
  layout: {
    'icon-image': ['get', 'statusIcon'],
    'icon-anchor': 'center',
    'icon-offset': byPriority(['get', 'priorityRank'], ({ radius }) => badgeOffset(radius)),
    // Like the icon, every marker has its badge, however close the markers are; but a priority
    // label does not cover it.
    'icon-allow-overlap': true,
    'icon-ignore-placement': false,
  },
};

/** Loads an SVG as an image and adds it to the map under `id`: MapLibre draws images, not markup. */
async function addImage(map: MapLibreMap, id: string, source: string): Promise<void> {
  const image = new Image();
  image.src = source;
  await image.decode();
  if (!map.hasImage(id)) {
    map.addImage(id, image, { pixelRatio: ICON_PIXEL_RATIO });
  }
}

/** Adds an image of every category icon in each glyph colour. */
async function addCategoryIcons(map: MapLibreMap): Promise<void> {
  await Promise.all(
    markerIconImages().map(({ id, key, color }) =>
      addImage(map, id, iconDataUrl(key, color, ICON_IMAGE_SIZE * ICON_PIXEL_RATIO)),
    ),
  );
}

/** Adds the badge of every status. */
async function addStatusBadges(map: MapLibreMap): Promise<void> {
  await Promise.all(
    statusBadgeImages().map(({ id, status, color }) =>
      addImage(map, id, statusBadgeDataUrl(status, color, STATUS_BADGE_PX * ICON_PIXEL_RATIO)),
    ),
  );
}

/** The gap between the edge of a marker, or of its badge, and the ring of the selected incident. */
const SELECTED_GAP = 3;

/**
 * A ring around the selected incident, with a gap so it never reads as the border of `HIGH` and
 * outside the status badge on the edge of its marker.
 */
function selectedLayer(incidentId: string | null): LayerProps {
  return {
    id: 'incident-selected',
    type: 'circle',
    source: SOURCE_ID,
    filter: ['all', ['!', ['has', 'point_count']], ['==', ['get', 'id'], incidentId ?? '']],
    paint: {
      'circle-color': 'rgba(0, 0, 0, 0)',
      // Outside the marker of its size, its `HIGH` border and its badge, which is centred on the
      // edge and reaches half its size beyond it.
      'circle-radius': byPriority(
        ['get', 'priorityRank'],
        ({ radius }) => radius + STATUS_BADGE_PX / 2 + SELECTED_GAP,
      ),
      'circle-stroke-width': MARKER_STROKE_WIDTH,
      'circle-stroke-color': colors.text,
    },
  };
}

export interface IncidentMapProps {
  positions: readonly IncidentPosition[];
  /** The categories, for the icon of each marker; without them every marker has the generic one. */
  categories?: readonly Category[];
  selectedId: string | null;
  onSelect: (incidentId: string) => void;
  /** The part of the map on screen, once it has drawn and after each move or zoom ends (#360). */
  onAreaChange?: (area: MapArea) => void;
  ref?: Ref<MapRef>;
}

/**
 * The incidents on the self-hosted base map (ADR-0016), clustered by zoom: each cluster shows how
 * many incidents it holds and, beside it, the highest priority among them (left out when there is
 * no room: zoom in to read it), and a click on it zooms in until it splits. A click on a marker
 * selects its incident. If the base map cannot load, a notice says so and the
 * rest of the screen keeps working. The category icons and the status badges load apart: if one
 * group cannot load, the markers lack only that group, and the category or the status stays in
 * words in the panel and the list.
 */
export function IncidentMap({
  positions,
  categories,
  selectedId,
  onSelect,
  onAreaChange,
  ref,
}: IncidentMapProps) {
  const data = useMemo(() => toFeatureCollection(positions, categories), [positions, categories]);
  const styleUrl = useMemo(() => mapStyleUrl(), []);
  const [cursor, setCursor] = useState<string>('');
  const [baseMapFailed, setBaseMapFailed] = useState(false);
  // Each layer waits for its own images, and one group failing leaves the other: without the
  // category icons the markers keep their colour and size and the category stays in words in the
  // panel and the list; without the badges the status is told by colour alone on the map, and in
  // words in the panel and the list.
  const [iconsReady, setIconsReady] = useState(false);
  const [badgesReady, setBadgesReady] = useState(false);
  // The invisible boxes need only an image made in memory, so they never wait for the icons.
  const [collisionReady, setCollisionReady] = useState(false);
  // The controls move the map as much as the page that holds it does, so both get the same ref.
  const mapRef = useRef<MapRef | null>(null);
  const setMapRef = useCallback(
    (instance: MapRef | null) => {
      mapRef.current = instance;
      if (typeof ref === 'function') {
        ref(instance);
      } else if (ref) {
        ref.current = instance;
      }
    },
    [ref],
  );

  const handleClick = (event: MapLayerMouseEvent) => {
    const feature = event.features?.[0];
    if (!feature) {
      return;
    }
    if (feature.layer.id === POINT_LAYER) {
      onSelect((feature.properties as IncidentFeatureProperties).id);
      return;
    }
    if (feature.geometry.type !== 'Point') {
      return;
    }
    // GeoJSON order: [longitude, latitude].
    const center = feature.geometry.coordinates as [number, number];
    const clusterId = feature.properties.cluster_id as number;
    const source = event.target.getSource<GeoJSONSource>(SOURCE_ID);
    void source?.getClusterExpansionZoom(clusterId).then((zoom) => {
      event.target.easeTo({ center, zoom, ...cameraMotion() });
    });
  };

  return (
    <div className={styles.mapFrame}>
      {baseMapFailed && (
        <p className={styles.mapNotice} role="alert">
          The base map could not be loaded. The incidents are still in the list of the incidents on
          the map.
        </p>
      )}
      <Map
        ref={setMapRef}
        initialViewState={MALAGA_VIEW}
        // The labels fade in and out as they find room; with less motion they change at once. The
        // option is left out otherwise: MapLibre takes an `undefined` as the value, not as its default,
        // and every symbol then fades to nothing.
        {...(prefersReducedMotion() && { fadeDuration: 0 })}
        mapStyle={styleUrl}
        // The OpenStreetMap attribution stays visible, as its licence requires (ADR-0016).
        attributionControl={{ compact: false }}
        interactiveLayerIds={[CLUSTER_LAYER, POINT_LAYER]}
        cursor={cursor}
        onMouseEnter={() => setCursor('pointer')}
        onMouseLeave={() => setCursor('')}
        onClick={handleClick}
        onError={(event) => {
          setBaseMapFailed(true);
          // A style that cannot be loaded never fires the load, and the incidents are only read
          // once the map reports its area: without the base map they are still read and listed.
          onAreaChange?.(areaOf(event.target.getBounds()));
        }}
        // Once a move ends, not while it lasts, so a drag asks the API once.
        onMoveEnd={(event) => onAreaChange?.(areaOf(event.target.getBounds()))}
        // The load does not clear a failure: tiles that cannot be reached fail before the map
        // finishes loading its style, and the notice must stay.
        onLoad={(event) => {
          onAreaChange?.(areaOf(event.target.getBounds()));
          addCollisionImage(event.target);
          setCollisionReady(true);
          addCategoryIcons(event.target).then(
            () => setIconsReady(true),
            (error: unknown) => {
              console.warn('The category icons of the map could not be loaded', error);
              setIconsReady(false);
            },
          );
          addStatusBadges(event.target).then(
            () => setBadgesReady(true),
            (error: unknown) => {
              console.warn('The status badges of the map could not be loaded', error);
              setBadgesReady(false);
            },
          );
        }}
      >
        <Source
          id={SOURCE_ID}
          type="geojson"
          data={data}
          cluster
          clusterMaxZoom={CLUSTER_MAX_ZOOM}
          clusterRadius={CLUSTER_RADIUS}
          clusterProperties={{ [MAX_PRIORITY]: ['max', ['get', 'priorityRank']] }}
        >
          <Layer {...clusterLayer} />
          <Layer {...clusterCountLayer} />
          {collisionReady && <Layer {...clusterPriorityLayer} />}
          {collisionReady && <Layer {...clusterCollisionLayer} />}
          <Layer {...pointLayer} />
          {collisionReady && <Layer {...markerCollisionLayer} />}
          {iconsReady && <Layer {...iconLayer} />}
          {badgesReady && <Layer {...statusBadgeLayer} />}
          <Layer {...selectedLayer(selectedId)} />
        </Source>
      </Map>
      <MapControls mapRef={mapRef} />
    </div>
  );
}
