/**
 * Design tokens as plain values, so the web (CSS variables, through `theme.ts`) and React Native
 * (StyleSheet) read the same palette and scales. Their roles and the measured contrast of every
 * pair are in `frontend/DESIGN.md`; `tokens.test.ts` checks those ratios.
 */
export const colors = {
  /** Actions, links and the focus ring. Also the fill of a primary button. */
  primary: '#0B5446',
  /** Pages, panels and inputs; the label of a filled button. */
  background: '#FFFFFF',
  /** Row hover, quiet states and disabled controls. */
  surface: '#F3F5F7',
  text: '#0B1F33',
  /** Secondary text: hints, table headers, metadata. */
  textMuted: '#3D4B5C',
  /** Edges of inputs and buttons: 3:1 against the page at least (WCAG 1.4.11). */
  border: '#5B6B7D',
  /** Dividers that only separate rows and panels; they carry no meaning. */
  line: '#D5DCE3',
  /** A mark for data without a value, such as the bar of the incidents without category. Never text. */
  neutral: '#7C8A9A',
  /** Marks of the audit chart of incident changes: categorical slots 1 to 3, 3:1 on the page. Never text. */
  chartIncidents: '#257DE0',
  /** The mark of the changes of users in the audit chart. */
  chartUsers: '#D9601F',
  /** The mark of the security changes in the audit chart. */
  chartSecurity: '#00917A',
  success: '#155E30',
  warning: '#78350F',
  /** Errors and invalid fields. Also the fill of a destructive button. */
  danger: '#991B1B',
  /** The side panel of the web app: the ink of `text`, so the frame is the brand. */
  navBackground: '#0B1F33',
  /** Text and icons on the side panel: 7:1 or more on `navBackground`. */
  navText: '#E6ECF2',
  /** The user's name and the mark on the side panel. */
  navTextStrong: '#FFFFFF',
  /** The focus ring on the side panel: `primary` is too dark on ink, this one reaches 3:1. */
  navFocus: '#7FD3BE',
} as const;

/** Spacing scale in pixels (web) or density-independent pixels (React Native). */
export const spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
} as const;

/** The one webfont of the web app; the mobile app keeps the font of its system. */
export const fontFamilies = {
  web: "'Atkinson Hyperlegible Next Variable', system-ui, sans-serif",
} as const;

/**
 * Type scale in pixels (web) or scalable points (React Native, where the system text size
 * multiplies it). `pageTitle` and `heading` are web roles; the mobile app titles with `title`.
 */
export const fontSizes = {
  small: 14,
  body: 16,
  heading: 20,
  title: 24,
  pageTitle: 32,
} as const;

/** Line heights as a multiple of the font size. */
export const lineHeights = {
  /** Titles, headings and one-line controls. */
  tight: 1.25,
  body: 1.5,
} as const;

export const fontWeights = {
  regular: 400,
  semibold: 600,
  bold: 700,
} as const;

export const radii = {
  /** Buttons, inputs and other controls. */
  control: 6,
  /** Panels and floating layers. */
  panel: 8,
  pill: 999,
} as const;

export const borderWidths = {
  /** Dividers and the edge of a panel. */
  hairline: 1,
  /** The edge of an input or a button. */
  control: 1.5,
  /** The focus ring, apart from the control (WCAG 2.4.13). */
  focusRing: 3,
  /** The gap between a control and its focus ring. */
  focusOffset: 2,
} as const;

/** Widths in pixels, on the web. */
export const widths = {
  /** Widest a floating layer gets. */
  dialog: 440,
  /** The side panel, unfolded. */
  sidePanel: 208,
  /** The side panel, folded to its icons. */
  sidePanelFolded: 68,
  /** Widest the content of a page gets, such as the incident detail. */
  page: 1100,
  /** Narrowest a photo of a gallery gets; the row fits as many as it can. */
  photoTile: 180,
} as const;

/** Sizes of an icon, in pixels (web) or density-independent pixels (React Native). */
export const iconSizes = {
  /** An icon beside the name of a menu entry, such as a section of the web side panel. */
  small: 20,
  /** An icon beside text, such as the mark of a status or a category. */
  inline: 16,
} as const;

/**
 * Window widths in pixels where the web layout changes. CSS cannot read a variable in a media
 * query, so the stylesheets write the number and a test checks it equals this one.
 */
export const breakpoints = {
  /** Below it the side panel becomes a bar above the page. */
  narrow: 640,
  /** From it the incident detail shows its actions beside the report, in a second column. */
  wide: 900,
} as const;

/** Height of a control: buttons, inputs and, on the web, table rows. */
export const controlSizes = {
  /** Staff work with a mouse and the keyboard: dense, and still above the 24 px of WCAG 2.5.8. */
  web: 36,
  /** The Android minimum, which also covers the 44 points of iOS and of WCAG 2.5.5. */
  touch: 48,
} as const;

/**
 * Durations in milliseconds. Nothing in the interface moves for longer than 300 ms, and leaving is
 * faster than entering. What people do dozens of times a day does not animate at all.
 */
export const durations = {
  /** A hover or focus color change. */
  hover: 80,
  /** The answer to a press. */
  press: 120,
  /** A tooltip opening. */
  tooltip: 150,
  /** A dialog or a menu entering. */
  overlay: 200,
  /** Anything leaving. */
  exit: 120,
} as const;

/** Easing curves. Never ease-in: it delays the moment people are watching. */
export const easings = {
  /** Entering and leaving. */
  out: 'cubic-bezier(0.23, 1, 0.32, 1)',
  /** Moving on screen. */
  inOut: 'cubic-bezier(0.77, 0, 0.175, 1)',
} as const;

/** Scale factors of the two movements the interface has. */
export const scales = {
  /** A pressable while it is pressed. */
  pressed: 0.97,
  /** Where a dialog or a popover starts from; nothing enters from zero. */
  enter: 0.95,
} as const;

/** Opacity changes that explain a state without moving anything. */
export const opacities = {
  /** A pressable while it is pressed, on the mobile app. */
  pressed: 0.8,
} as const;

/** Shadow of a floating layer (menu, dialog), on the web. In-flow panels use borders, not shadows. */
export const elevations = {
  floating: '0 8px 24px rgb(11 31 51 / 0.16)',
} as const;

export type ColorToken = keyof typeof colors;
