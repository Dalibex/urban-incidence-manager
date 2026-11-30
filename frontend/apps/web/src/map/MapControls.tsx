import { iconSizes } from '@urbanpulse/ui';
import { Maximize, Minimize, Minus, Plus, type IconNode } from 'lucide';
import { createElement, useEffect, useState, type RefObject } from 'react';
import type { MapRef } from 'react-map-gl/maplibre';

import { Tooltip } from '../components/Tooltip';
import { ICON_STROKE_WIDTH } from './category-icons';
import { cameraMotion } from './camera-motion';
import styles from './Map.module.css';
import { MAP_SCREEN_ID } from './map-config';

function ControlIcon({ drawing }: { drawing: IconNode }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={iconSizes.inline}
      height={iconSizes.inline}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={ICON_STROKE_WIDTH}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {drawing.map(([tag, attributes], index) => createElement(tag, { key: index, ...attributes }))}
    </svg>
  );
}

interface MapControlButtonProps {
  label: string;
  drawing: IconNode;
  onPress: () => void;
  /** For a control that toggles: whether it is on. Its name stays the same in both states. */
  pressed?: boolean;
}

function MapControlButton({ label, drawing, onPress, pressed }: MapControlButtonProps) {
  return (
    // The name is on the button and the tooltip repeats it for the pointer and the keyboard, so
    // the tooltip stays out of the way of a screen reader (see Tooltip).
    <Tooltip text={label} position="left" repeatsName>
      {(trigger) => (
        <button
          type="button"
          className={styles.mapControl}
          aria-label={label}
          aria-pressed={pressed}
          onClick={onPress}
          {...trigger}
        >
          <ControlIcon drawing={drawing} />
        </button>
      )}
    </Tooltip>
  );
}

/** Whether the map screen is the element on the whole screen, following the browser's own event. */
function useScreenFullscreen(): boolean {
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const update = () => setFullscreen(document.fullscreenElement?.id === MAP_SCREEN_ID);
    update();
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, []);
  return fullscreen;
}

interface MapControlsProps {
  mapRef: RefObject<MapRef | null>;
}

/**
 * Zoom and full screen, over the top-right corner of the map. They replace the controls MapLibre
 * draws, whose only explanation is a native `title` that a keyboard never opens: these have an
 * accessible name and a {@link Tooltip} that opens with the pointer and with the keyboard. The map
 * canvas keeps its own keyboard handling (arrows and +/-), so the buttons are one way to zoom, not
 * the only one.
 *
 * Full screen takes the whole map screen, with its filters and side column, not the map alone
 * (#177), and Escape brings the page back. It is left out where the browser has no full screen.
 */
export function MapControls({ mapRef }: MapControlsProps) {
  const fullscreen = useScreenFullscreen();

  const toggleFullscreen = () => {
    const screenElement = document.getElementById(MAP_SCREEN_ID);
    const change = fullscreen ? document.exitFullscreen() : screenElement?.requestFullscreen();
    change?.catch((error: unknown) => {
      console.warn('The full screen of the map could not change', error);
    });
  };

  return (
    <div className={styles.mapControls} role="group" aria-label="Map controls">
      <MapControlButton
        label="Zoom in"
        drawing={Plus}
        onPress={() => mapRef.current?.zoomIn(cameraMotion())}
      />
      <MapControlButton
        label="Zoom out"
        drawing={Minus}
        onPress={() => mapRef.current?.zoomOut(cameraMotion())}
      />
      {document.fullscreenEnabled && (
        // One name in both states (DESIGN.md, rule 5): `aria-pressed` says whether it is on, and
        // the drawing changes for the eye.
        <MapControlButton
          label="Full screen"
          drawing={fullscreen ? Minimize : Maximize}
          onPress={toggleFullscreen}
          pressed={fullscreen}
        />
      )}
    </div>
  );
}
