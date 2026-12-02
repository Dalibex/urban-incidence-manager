import {
  Camera,
  Map,
  type CameraRef,
  type ViewStateChangeEvent,
} from '@maplibre/maplibre-react-native';
import type { ApiResult, Place } from '@urbanpulse/api-client';
import { Ionicons } from '@expo/vector-icons';
import { colors, controlSizes, durations, fontSizes, radii, spacing } from '@urbanpulse/ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, StyleSheet, Text, View, type NativeSyntheticEvent } from 'react-native';

import {
  COVERED_AREA,
  fromLngLat,
  MALAGA_CENTER,
  toLngLat,
  type Coordinates,
  type GpsFix,
  type MapPin,
  type PinSource,
} from '../location/report-location';
import { AddressSearch } from './AddressSearch';
import { Button } from './Button';
import { useReducedMotion } from './useReducedMotion';

/**
 * Required by the ODbL licence of the tiles (ADR-0016). It stays on screen as text: the native
 * attribution button hides it behind a tap.
 */
export const MAP_ATTRIBUTION = '© OpenMapTiles © OpenStreetMap contributors';

export const MAP_NOT_CONFIGURED = 'The map is not configured.';
export const MAP_LOAD_FAILED = 'The map could not load.';
export const MOVE_THE_MAP = 'Move the map to put the pin on the incident.';
/**
 * Said by the screen reader when the citizen leaves the pin somewhere, since the map itself is
 * silent: the place they chose, or else the position. No address can be looked up from a position
 * (the API only searches by text), so a move by hand says the coordinates, to about 10 m.
 */
export function pinPlacedOn(place: Place): string {
  return `Pin placed on ${place.displayName}.`;
}

export function pinPlacedAt({ latitude, longitude }: Coordinates): string {
  return `Pin placed at ${latitude.toFixed(4)}, ${longitude.toFixed(4)}.`;
}
export const MAP_LABEL = 'Map of Málaga with the pin of the incident.';
/** A screen reader cannot drag the map, so it is pointed to the search, which moves it. */
export const MAP_LABEL_WITH_SEARCH = `${MAP_LABEL} To place the pin with a screen reader, search the address above the map.`;

const CITY_ZOOM = 12;
const STREET_ZOOM = 16;
/** Width to height: the map follows the width of the screen instead of a fixed height. */
const MAP_ASPECT_RATIO = 4 / 3;
const PIN_SIZE = controlSizes.touch;
/**
 * Where the tip of the `location-sharp` glyph is, as a share of its height: y = 480 in its
 * 512-unit box. That point, not the middle of the icon, sits on the centre of the map.
 */
const PIN_TIP = 480 / 512;

export interface BaseMapProps {
  /**
   * The last GPS fix. A new fix centres the map and the pin on it, unless the citizen placed the pin,
   * by moving the map or choosing a place, after the last time they asked for their position (#434).
   */
  gpsFix: GpsFix | null;
  /** The tap of *Use my position* that `gpsFix` answers; `null` for a fix read on its own. */
  gpsFixRequest: number | null;
  /** How many times the citizen tapped *Use my position*, counted from the tap. */
  locationRequest: number;
  /** Where the pin points; `null` while the map is not on screen. */
  onPinChange: (pin: MapPin | null) => void;
  /** What the form can still do when the map is not on screen. */
  unavailableHint: string;
  /**
   * Searches an address (`listPlaces`, #179). With it, an address search above the map moves the
   * map to the place the citizen chooses, once the map is on screen.
   */
  searchPlaces?: (query: string) => Promise<ApiResult<Place[]>>;
}

/**
 * Self-hosted OpenStreetMap base map (ADR-0016) with a pin fixed in its centre: the citizen moves
 * the map under the pin. The style comes from `EXPO_PUBLIC_MAP_STYLE_URL` and loads the tiles
 * through `pmtiles://`. A map that is missing or fails to load never blocks the form around it: it
 * shows a notice and, when it failed to load, offers to try again.
 */
export function BaseMap({
  gpsFix,
  gpsFixRequest,
  locationRequest,
  onPinChange,
  unavailableHint,
  searchPlaces,
}: BaseMapProps) {
  // Expo inlines EXPO_PUBLIC_* variables at build time, only when written out in full like this.
  const styleUrl = process.env.EXPO_PUBLIC_MAP_STYLE_URL;
  const [failed, setFailed] = useState(false);
  // A new key mounts a new native map, which loads the style again.
  const [attempt, setAttempt] = useState(0);
  // The address search waits for the map: before it loads, the camera can miss the move.
  const [loaded, setLoaded] = useState(false);
  const reduceMotion = useReducedMotion();
  const cameraRef = useRef<CameraRef>(null);
  const loadedRef = useRef(false);
  const pinSourceRef = useRef<PinSource>('startPoint');
  const latestFixRef = useRef(gpsFix);
  // The `locationRequest` the citizen had made when they last placed the pin: a fix answering that
  // tap or an earlier one was asked for before their choice, which wins.
  const placedAtRequestRef = useRef(0);
  // Where the map was centred after its last move: a zoom about the centre leaves the pin in place.
  const centerRef = useRef<readonly [number, number] | null>(null);

  useEffect(() => {
    // A failed read leaves no fix: a map loaded again must not jump back to the old one.
    if (gpsFix === null) {
      latestFixRef.current = null;
      return;
    }
    if (gpsFix === latestFixRef.current) {
      return;
    }
    latestFixRef.current = gpsFix;
    // A fix can arrive seconds after the citizen chose where the incident is, even one they asked
    // for before choosing: their latest choice wins until they ask for their position again.
    const askedAfterPlacing = gpsFixRequest !== null && gpsFixRequest > placedAtRequestRef.current;
    if (pinSourceRef.current === 'citizen' && !askedAfterPlacing) {
      return;
    }
    recenter(cameraRef.current, gpsFix, reduceMotion);
    if (loadedRef.current) {
      pinSourceRef.current = 'gpsFix';
      onPinChange({ latitude: gpsFix.latitude, longitude: gpsFix.longitude, source: 'gpsFix' });
    }
  }, [gpsFix, gpsFixRequest, onPinChange, reduceMotion]);

  function placedByCitizen() {
    pinSourceRef.current = 'citizen';
    placedAtRequestRef.current = locationRequest;
  }

  function handleLoaded() {
    loadedRef.current = true;
    setLoaded(true);
    const fix = latestFixRef.current;
    // Where the pin is now, so the first zoom about it is not taken for a move (also after *Try
    // again*, which loads a new map).
    centerRef.current = toLngLat(fix ?? MALAGA_CENTER);
    if (fix === null) {
      pinSourceRef.current = 'startPoint';
      onPinChange({ ...MALAGA_CENTER, source: 'startPoint' });
      return;
    }
    // A fix that arrived while the style was loading may have missed the camera.
    cameraRef.current?.jumpTo({ center: toLngLat(fix), zoom: STREET_ZOOM });
    pinSourceRef.current = 'gpsFix';
    onPinChange({ latitude: fix.latitude, longitude: fix.longitude, source: 'gpsFix' });
  }

  function handleRegionChanged({ nativeEvent }: NativeSyntheticEvent<ViewStateChangeEvent>) {
    // A zoom that leaves the centre where it was did not place the pin.
    const moved = !sameCenter(centerRef.current, nativeEvent.center);
    centerRef.current = nativeEvent.center;
    if (!loadedRef.current) {
      return;
    }
    // The map also moves on its own, when it is centred on a new fix or kept inside its bounds;
    // that keeps the source. Only a move by the citizen makes the position theirs.
    // The event comes once, when the gesture ends, so the announcement is not repeated while the
    // citizen drags.
    const position = fromLngLat(nativeEvent.center);
    if (nativeEvent.userInteraction && moved) {
      placedByCitizen();
      AccessibilityInfo.announceForAccessibility(pinPlacedAt(position));
    }
    onPinChange({
      ...position,
      source: pinSourceRef.current,
      placedAtRequest: placedAtRequestRef.current,
    });
  }

  // The citizen chose the place, so the position is theirs, as when they move the map by hand.
  function moveToPlace(place: Place) {
    if (!loadedRef.current) {
      return;
    }
    recenter(cameraRef.current, place, reduceMotion);
    placedByCitizen();
    onPinChange({
      latitude: place.latitude,
      longitude: place.longitude,
      source: 'citizen',
      placedAtRequest: locationRequest,
    });
    AccessibilityInfo.announceForAccessibility(pinPlacedOn(place));
  }

  function handleFailed() {
    loadedRef.current = false;
    setLoaded(false);
    setFailed(true);
    onPinChange(null);
  }

  if (!styleUrl) {
    return <Notice message={`${MAP_NOT_CONFIGURED} ${unavailableHint}`} />;
  }

  if (failed) {
    return (
      <Notice message={`${MAP_LOAD_FAILED} ${unavailableHint}`}>
        <Button
          label="Try again"
          variant="secondary"
          onPress={() => {
            setFailed(false);
            setAttempt((current) => current + 1);
          }}
        />
      </Notice>
    );
  }

  // Read only when the native map mounts; later fixes move it through the camera.
  const start = gpsFix;
  return (
    <View style={styles.withSearch}>
      {searchPlaces && loaded ? (
        <AddressSearch search={searchPlaces} onSelect={moveToPlace} />
      ) : null}
      <Text style={styles.hint}>{MOVE_THE_MAP}</Text>
      <View style={styles.container}>
        <Map
          key={attempt}
          style={styles.map}
          // Named on the map itself: a wrapping View would take its touches (see below).
          accessible
          accessibilityLabel={searchPlaces ? MAP_LABEL_WITH_SEARCH : MAP_LABEL}
          mapStyle={styleUrl}
          attribution={false}
          logo={false}
          onDidFinishLoadingMap={handleLoaded}
          onDidFailLoadingMap={handleFailed}
          onRegionDidChange={handleRegionChanged}
          // The map sits inside the form's ScrollView, which on Android takes a vertical drag for
          // itself. The native map holding the JS responder, with a grant that returns `true`, makes
          // React Native ask its parents not to intercept the touch, so the drag reaches the map.
          // It goes on the map, not on a wrapping View: a View that holds the responder takes the
          // touches of its children, and the map would stop moving.
          onStartShouldSetResponder={() => true}
          onResponderGrant={() => true}
          onResponderTerminationRequest={() => false}
        >
          <Camera
            ref={cameraRef}
            initialViewState={{
              center: toLngLat(start ?? MALAGA_CENTER),
              zoom: start !== null ? STREET_ZOOM : CITY_ZOOM,
            }}
            maxBounds={COVERED_AREA}
          />
        </Map>
        <View style={styles.pin} pointerEvents="none" testID="map-pin">
          <Ionicons
            name="location-sharp"
            size={PIN_SIZE}
            color={colors.primary}
            // The text box is exactly the glyph's size, so `PIN_TIP` holds: no Android font padding.
            style={styles.pinGlyph}
            accessible={false}
            importantForAccessibility="no"
          />
        </View>
      </View>
      <Text style={styles.attribution}>{MAP_ATTRIBUTION}</Text>
    </View>
  );
}

/** Moves the map to a place: briefly, or at once when the phone asks for less motion. */
function recenter(camera: CameraRef | null, place: GpsFix | Place, reduceMotion: boolean) {
  const target = { center: toLngLat(place), zoom: STREET_ZOOM };
  if (reduceMotion) {
    camera?.jumpTo(target);
    return;
  }
  camera?.easeTo({ ...target, duration: durations.overlay });
}

/** About a tenth of a metre: a zoom about the centre may move it by less than that. */
const SAME_CENTER_DEGREES = 1e-6;

function sameCenter(
  previous: readonly [number, number] | null,
  current: readonly [number, number],
): boolean {
  return (
    previous !== null &&
    Math.abs(previous[0] - current[0]) < SAME_CENTER_DEGREES &&
    Math.abs(previous[1] - current[1]) < SAME_CENTER_DEGREES
  );
}

function Notice({ message, children }: { message: string; children?: ReactNode }) {
  return (
    <View style={styles.notice}>
      <Text accessibilityLiveRegion="polite" style={styles.noticeText}>
        {message}
      </Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  withSearch: {
    gap: spacing.sm,
  },
  container: {
    aspectRatio: MAP_ASPECT_RATIO,
    borderRadius: radii.panel,
    overflow: 'hidden',
    backgroundColor: colors.surface,
  },
  map: {
    flex: 1,
  },
  // The tip of the glyph sits on the centre of the map, which is the position sent.
  pin: {
    position: 'absolute',
    left: '50%',
    top: '50%',
    width: PIN_SIZE,
    height: PIN_SIZE,
    marginLeft: -PIN_SIZE / 2,
    marginTop: -PIN_SIZE * PIN_TIP,
  },
  pinGlyph: {
    lineHeight: PIN_SIZE,
    includeFontPadding: false,
  },
  hint: {
    color: colors.textMuted,
    fontSize: fontSizes.body,
  },
  attribution: {
    color: colors.textMuted,
    fontSize: fontSizes.small,
  },
  // No fixed height: the notice grows with its text at a large text size.
  notice: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.panel,
    backgroundColor: colors.surface,
  },
  noticeText: {
    color: colors.text,
    fontSize: fontSizes.body,
  },
});
