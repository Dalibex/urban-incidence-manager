import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useRef, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { IncidentMap } from './IncidentMap';
import { COLLISION_IMAGE_ID, markerIconImages, statusBadgeImages } from './incident-features';
import { MAP_SCREEN_ID } from './map-config';

// MapLibre draws with WebGL, which jsdom does not have. These stand-ins keep what the icons depend
// on: the map calls `onLoad` with itself, and each layer shows up by its id.
const map = {
  hasImage: vi.fn<(id: string) => boolean>(),
  addImage: vi.fn(),
  zoomIn: vi.fn(),
  zoomOut: vi.fn(),
};

/** The props the stand-in of the map received last, to check the options the page passes. */
let mapProps: Record<string, unknown> = {};

vi.mock('maplibre-gl', () => ({ addProtocol: vi.fn(), setWorkerUrl: vi.fn() }));
vi.mock('pmtiles', () => ({ Protocol: class {} }));
vi.mock('react-map-gl/maplibre', () => ({
  default: function MapStandIn(props: {
    children: ReactNode;
    onLoad: (event: { target: typeof map }) => void;
    ref: (instance: unknown) => void;
  }) {
    const { children, onLoad, ref } = props;
    mapProps = props;
    // MapLibre fires `load` once, whatever the component renders afterwards.
    const loaded = useRef(false);
    useEffect(() => {
      ref(map);
      if (!loaded.current) {
        loaded.current = true;
        onLoad({ target: map });
      }
    }, [onLoad, ref]);
    return <div>{children}</div>;
  },
  Source: ({ children }: { children: ReactNode }) => <>{children}</>,
  Layer: ({ id }: { id: string }) => <p>layer {id}</p>,
}));

const decode = vi.fn<() => Promise<void>>();

beforeEach(() => {
  map.hasImage.mockReturnValue(false);
  // jsdom loads no images, so decoding one is what each test decides.
  Object.defineProperty(HTMLImageElement.prototype, 'decode', {
    configurable: true,
    value: decode,
  });
});

afterEach(() => {
  vi.clearAllMocks();
  delete (HTMLImageElement.prototype as Partial<HTMLImageElement>).decode;
});

function renderMap() {
  render(<IncidentMap positions={[]} selectedId={null} onSelect={() => {}} />);
}

// #267: the icon layer waits for its images; without them the markers keep colour and size.
describe('the category icons of the map', () => {
  it('adds an image of every icon in each glyph colour, then draws the icon layer', async () => {
    decode.mockResolvedValue();

    renderMap();

    expect(await screen.findByText('layer incident-icons')).toBeDefined();
    // The icon of each category in each glyph colour, the badge of each status (#384) and the
    // transparent box the labels avoid.
    expect(map.addImage.mock.calls.map(([id]) => id).sort()).toEqual(
      [...markerIconImages(), ...statusBadgeImages()]
        .map(({ id }) => id)
        .concat(COLLISION_IMAGE_ID)
        .sort(),
    );
  });

  it('draws the status badges after the icons, so they sit on top of the markers', async () => {
    decode.mockResolvedValue();

    renderMap();

    await screen.findByText('layer incident-status-badges');
    const layers = screen.getAllByText(/^layer /).map((layer) => layer.textContent);
    expect(layers.indexOf('layer incident-status-badges')).toBeGreaterThan(
      layers.indexOf('layer incident-icons'),
    );
  });

  // A `circle` layer takes no part in the collision of labels, so the priority label of a cluster
  // would cover the next circle. MapLibre places the top layers first, so the invisible boxes of
  // the markers and the badges must come after (above) the layer of that label.
  it('keeps the boxes of clusters, markers and badges above the priority labels, which avoid them', async () => {
    decode.mockResolvedValue();

    renderMap();

    await screen.findByText('layer incident-status-badges');
    const layers = screen.getAllByText(/^layer /).map((layer) => layer.textContent);
    const label = layers.indexOf('layer incident-cluster-priority');
    expect(label).toBeGreaterThan(-1);
    // A box counts only once its own symbol is placed: the boxes of every cluster, not just the
    // label's own, must be placed before any label.
    expect(layers.indexOf('layer incident-cluster-collision')).toBeGreaterThan(label);
    expect(layers.indexOf('layer incident-marker-collision')).toBeGreaterThan(label);
    expect(layers.indexOf('layer incident-status-badges')).toBeGreaterThan(label);
  });

  it('still draws the priority labels when the icons cannot be loaded', async () => {
    decode.mockRejectedValue(new Error('EncodingError'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    renderMap();

    expect(await screen.findByText('layer incident-cluster-priority')).toBeDefined();
    expect(screen.getByText('layer incident-marker-collision')).toBeDefined();
    expect(screen.getByText('layer incident-cluster-collision')).toBeDefined();
  });

  it('still adds the status badges when a category icon cannot be loaded', async () => {
    // The icons are loaded first: the first image to decode is one of them.
    decode.mockRejectedValueOnce(new Error('EncodingError')).mockResolvedValue();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    renderMap();

    expect(await screen.findByText('layer incident-status-badges')).toBeDefined();
    expect(warn).toHaveBeenCalledWith(
      'The category icons of the map could not be loaded',
      expect.anything(),
    );
    expect(screen.queryByText('layer incident-icons')).toBeNull();
  });

  it('still adds the category icons when a status badge cannot be loaded', async () => {
    let decoded = 0;
    const icons = markerIconImages().length;
    decode.mockImplementation(() =>
      decoded++ < icons ? Promise.resolve() : Promise.reject(new Error('EncodingError')),
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    renderMap();

    expect(await screen.findByText('layer incident-icons')).toBeDefined();
    await waitFor(() =>
      expect(warn).toHaveBeenCalledWith(
        'The status badges of the map could not be loaded',
        expect.anything(),
      ),
    );
    expect(screen.queryByText('layer incident-status-badges')).toBeNull();
  });

  it('does not add an image the map already has', async () => {
    decode.mockResolvedValue();
    map.hasImage.mockReturnValue(true);

    renderMap();

    expect(await screen.findByText('layer incident-icons')).toBeDefined();
    expect(map.addImage).not.toHaveBeenCalled();
  });

  it('leaves the icons out, with a warning, when an image cannot be loaded', async () => {
    decode.mockRejectedValueOnce(new Error('EncodingError')).mockResolvedValue();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    renderMap();

    await waitFor(() => expect(warn).toHaveBeenCalled());
    expect(screen.queryByText('layer incident-icons')).toBeNull();
    expect(screen.getByText('layer incident-points')).toBeDefined();
  });
});

// #384: our own controls, with a name and a tooltip that opens with the keyboard.
describe('the controls of the map', () => {
  beforeEach(() => {
    decode.mockResolvedValue();
    vi.stubGlobal('matchMedia', undefined);
    Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: true });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    for (const property of ['fullscreenEnabled', 'fullscreenElement', 'exitFullscreen']) {
      Reflect.deleteProperty(document, property);
    }
    document.getElementById(MAP_SCREEN_ID)?.remove();
  });

  it('names each one, and zooms the map', async () => {
    renderMap();

    await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    await userEvent.click(screen.getByRole('button', { name: 'Zoom out' }));

    expect(map.zoomIn).toHaveBeenCalledWith({});
    expect(map.zoomOut).toHaveBeenCalledWith({});
    expect(screen.getByRole('button', { name: 'Full screen' })).toBeDefined();
  });

  it('zooms without travel when the system asks for less motion', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true })),
    );
    renderMap();

    await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    await userEvent.click(screen.getByRole('button', { name: 'Zoom out' }));

    expect(map.zoomIn).toHaveBeenCalledWith({ duration: 0 });
    expect(map.zoomOut).toHaveBeenCalledWith({ duration: 0 });
  });

  // One name in both states: a screen reader hears whether it is on, not a second control.
  it('keeps the name of full screen and says whether it is on, following the browser', async () => {
    renderMap();
    const button = screen.getByRole('button', { name: 'Full screen' });
    expect(button.getAttribute('aria-pressed')).toBe('false');

    const mapScreen = document.createElement('div');
    mapScreen.id = MAP_SCREEN_ID;
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: mapScreen });
    act(() => {
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    expect(screen.getByRole('button', { name: 'Full screen' }).getAttribute('aria-pressed')).toBe(
      'true',
    );

    // Escape, or the browser's own control, leaves full screen without the button.
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
    act(() => {
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    expect(screen.getByRole('button', { name: 'Full screen' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
  });

  it('is not on when another element than the map screen takes the whole screen', () => {
    const video = document.createElement('video');
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: video });

    renderMap();

    expect(screen.getByRole('button', { name: 'Full screen' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
  });

  it('puts the whole map screen on the screen, and leaves it on the second press', async () => {
    const mapScreen = document.createElement('div');
    mapScreen.id = MAP_SCREEN_ID;
    const requestFullscreen = vi.fn(() => Promise.resolve());
    mapScreen.requestFullscreen = requestFullscreen;
    document.body.append(mapScreen);
    const exitFullscreen = vi.fn(() => Promise.resolve());
    Object.defineProperty(document, 'exitFullscreen', {
      configurable: true,
      value: exitFullscreen,
    });
    renderMap();

    await userEvent.click(screen.getByRole('button', { name: 'Full screen' }));
    expect(requestFullscreen).toHaveBeenCalledTimes(1);

    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: mapScreen });
    act(() => {
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    await userEvent.click(screen.getByRole('button', { name: 'Full screen' }));
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
  });

  it('warns, and keeps the map, when the browser refuses full screen', async () => {
    const mapScreen = document.createElement('div');
    mapScreen.id = MAP_SCREEN_ID;
    mapScreen.requestFullscreen = vi.fn(() => Promise.reject(new TypeError('Permissions check')));
    document.body.append(mapScreen);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    renderMap();

    await userEvent.click(screen.getByRole('button', { name: 'Full screen' }));

    await waitFor(() =>
      expect(warn).toHaveBeenCalledWith(
        'The full screen of the map could not change',
        expect.any(TypeError),
      ),
    );
    expect(screen.getByRole('button', { name: 'Full screen' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
  });

  it('shows the name in a tooltip when the keyboard reaches a control, and Escape closes it', async () => {
    renderMap();

    await userEvent.tab();

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Zoom in' }));
    // Hidden from assistive technology: the button already has the name.
    const tooltip = screen.getByRole('tooltip', { hidden: true });
    expect(tooltip.textContent).toBe('Zoom in');
    await userEvent.keyboard('{Escape}');
    expect(tooltip.isConnected).toBe(false);
  });

  it('leaves the full screen button out where the browser has none', () => {
    Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: false });

    renderMap();

    expect(screen.queryByRole('button', { name: 'Full screen' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeDefined();
  });
});

// #384, found in the running app: MapLibre takes `fadeDuration: undefined` as the value, not as
// its default of 300 ms, and after the first idle every symbol (icons, badges, cluster counts,
// base-map labels) faded to nothing.
describe('the fading of the labels of the map', () => {
  beforeEach(() => {
    decode.mockResolvedValue();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('leaves the option to MapLibre when the system asks for nothing', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false })),
    );

    renderMap();

    expect('fadeDuration' in mapProps).toBe(false);
  });

  it('leaves the option to MapLibre in a browser without matchMedia', () => {
    vi.stubGlobal('matchMedia', undefined);

    renderMap();

    expect('fadeDuration' in mapProps).toBe(false);
  });

  it('changes the labels at once when the system asks for less motion', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true })),
    );

    renderMap();

    expect(mapProps.fadeDuration).toBe(0);
  });
});

// Regression of #384: with the tiles down, MapLibre reports the failure before it fires `load`, and
// the load used to clear it, so the notice never showed.
describe('the notice of a base map that cannot be loaded', () => {
  beforeEach(() => {
    decode.mockResolvedValue();
  });

  it('stays when the map finishes loading after the failure', () => {
    renderMap();

    act(() => {
      (mapProps.onError as () => void)();
      (mapProps.onLoad as (event: { target: typeof map }) => void)({ target: map });
    });

    expect(screen.getByRole('alert').textContent).toContain('The base map could not be loaded.');
  });
});
