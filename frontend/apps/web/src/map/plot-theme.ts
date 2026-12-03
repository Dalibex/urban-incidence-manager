import { colors, fontFamilies, fontSizes } from '@urbanpulse/ui';
import type { Config, Layout } from 'plotly.js-basic-dist-min';

// The chart only reads: no zoom, pan or toolbar, which a few bars do not need. Not `responsive`:
// that makes Plotly take the height of its container, which has none of its own, so the chart
// collapsed to 0 px and the charts were drawn over each other. `useResizeHandler` follows the width.
export const PLOT_CONFIG: Partial<Config> = { displayModeBar: false, displaylogo: false };

/** The type, tooltip and page colours every chart of the web shares (the map and the audit log). */
export const PLOT_THEME: Partial<Layout> = {
  font: { family: fontFamilies.web, size: fontSizes.small, color: colors.text },
  separators: '.,',
  hoverlabel: {
    bgcolor: colors.text,
    bordercolor: colors.text,
    font: { family: fontFamilies.web, size: fontSizes.small, color: colors.background },
  },
  paper_bgcolor: colors.background,
  plot_bgcolor: colors.background,
};

/** Room at the end of the longest bar for its count, in pixels. */
export const COUNT_ROOM_PX = 56;
