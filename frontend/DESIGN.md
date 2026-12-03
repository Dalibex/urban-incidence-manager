# 🎨 Design System

The rules both clients follow so that every screen looks and behaves the same: who each app is for,
the design tokens, the shared components, the states of a screen, how things move, how they are
worded, and the *UI done* checklist a pull request ticks.

> [!NOTE]
> For anyone who changes a screen of the web or the mobile app, with or without design experience.
> The actors and the screens of each role are in [`docs/requirements.md`](../docs/requirements.md);
> how the clients are organised, in ADR-0007; how to run them, in
> [`docs/development.md`](../docs/development.md).

## 📑 Contents

- **[Who uses each app](#-who-uses-each-app)**: the two settings every decision starts from.
- **[Principles](#-principles)**: the five ideas behind the rest.
- **[Accessibility level](#-accessibility-level)**: what is met everywhere and what goes further.
- **[Tokens](#-tokens)**: colour with its measured contrast, type, spacing, shape, size and motion.
- **[Components](#-components)**: the shared components, their props and their states.
- **[States of a screen](#-states-of-a-screen)**: loading, empty, error, offline and success.
- **[Interaction and motion](#-interaction-and-motion)**: the six rules and what may move.
- **[Copy](#-copy)**: how buttons, errors and empty screens are worded.
- **[UI done checklist](#-ui-done-checklist)**: what every pull request that changes a screen ticks.
- **[Adding a token](#-adding-a-token)**: what to do when a value is missing.

## 👥 Who uses each app

- **The web app is for staff** (operators, technicians, administrators, analysts) at a desk, with a
  mouse and the keyboard, in long sessions of repetitive triage. It is **dense and keyboard
  first**: more rows on screen, every action reachable without the mouse, nothing that moves on
  its own. Staff do not use it on a phone.
- **The mobile app is for citizens** on the street, often with one hand and in a hurry. It has
  **large targets and short flows**, follows the text size of the system, and keeps the primary
  action where a thumb reaches it.

**Supported widths.** The web app is designed for windows of 1024 px or more. At 640 px or
narrower (`breakpoints.narrow`) the side panel becomes a bar above the page, and nothing breaks
down to 320 px (WCAG 1.4.10, reflow).

Both are in English, show dates and times in the time zone of Málaga, and are light mode only.

## 🧭 Principles

1. **Legible before anything else.** Text contrast, the size of the targets and the focus ring
   are decided first; decoration never costs any of them.
2. **One strong frame, quiet pages.** The working surfaces are white and separated by hairlines,
   not by boxes or shadows; the brand lives in the frame of the web app, an ink side panel.
3. **Colour means something.** The green marks what can be acted on (buttons, links, focus); each
   incident status has its own colour, always next to its name.
4. **Nothing moves on its own.** Motion only answers what the user does, briefly, and what people
   do dozens of times a day does not animate at all. The one exception is the pulse of a loading
   skeleton.
5. **One source.** Every value comes from the tokens and every rule from this file. A pull request
   does not add a raw colour, size, spacing or duration.

## ♿ Accessibility level

**WCAG 2.2 AA everywhere**, plus the AAA criteria that cost little and are noticed:

- **Text contrast of 7:1** (1.4.6) for every text colour on `background` and `surface`.
- **A focus ring apart from the control** (2.4.13) on every interactive element of the web.
- **Targets of 44 × 44 points or more on the mobile app** (2.5.5).

Web controls stay at AA for their size (2.5.8, 24 px at least), so that more rows fit for triage
with a mouse and the keyboard. The values are in [Tokens](#-tokens). Status is never told by colour
alone, every function works with the keyboard on the web and with the screen reader on the mobile
app, and the mobile app stays usable at the largest text size.

## 🎨 Tokens

The tokens are plain values in [`packages/ui/src/tokens.ts`](packages/ui/src/tokens.ts). The mobile
app reads them in its `StyleSheet`s; the web reads them as CSS variables, which
[`apps/web/src/theme.ts`](apps/web/src/theme.ts) publishes with a prefix per group and the name in
kebab case: `colors.textMuted` is `--color-text-muted`, `durations.press` is `--duration-press`.

### Colour

The ratios are checked by [`tokens.test.ts`](packages/ui/src/tokens.test.ts), not copied by hand.

| Token | Value | Role | On `background` | On `surface` |
| --- | --- | --- | --- | --- |
| `text` | `#0B1F33` | Text | 16.7:1 | 15.3:1 |
| `textMuted` | `#3D4B5C` | Hints, table headers, metadata, placeholders | 8.9:1 | 8.1:1 |
| `primary` | `#0B5446` | Primary buttons, links, the focus ring | 8.9:1 | 8.1:1 |
| `success` | `#155E30` | Messages of a confirmed result | 7.9:1 | 7.2:1 |
| `warning` | `#78350F` | Messages that need attention | 9.1:1 | 8.3:1 |
| `danger` | `#991B1B` | Errors, invalid fields, destructive buttons | 8.3:1 | 7.6:1 |
| `border` | `#5B6B7D` | Edges of inputs and buttons (3:1 needed, WCAG 1.4.11) | 5.5:1 | 5.0:1 |
| `neutral` | `#7C8A9A` | A mark for data without a value, such as a chart bar; never text (3:1 needed) | 3.5:1 | 3.2:1 |
| `chartIncidents` | `#257DE0` | The incident changes in the audit chart, with no fill pattern; a mark, never text (3:1 needed) | 4.1:1 | 3.8:1 |
| `chartUsers` | `#D9601F` | The user changes in the audit chart, with a `/` fill pattern; a mark, never text (3:1 needed) | 3.7:1 | 3.4:1 |
| `chartSecurity` | `#00917A` | The security changes in the audit chart, with an `x` fill pattern; a mark, never text (3:1 needed) | 3.9:1 | 3.6:1 |
| `line` | `#D5DCE3` | Dividers between rows and panels | decorative | decorative |
| `background` | `#FFFFFF` | Pages, panels, inputs; the label of a filled button | — | — |
| `surface` | `#F3F5F7` | Row hover, quiet states, disabled controls | — | — |

The side panel of the web app is ink, so its text has its own colours, measured on `navBackground`
by the same test:

| Token | Value | Role | On `navBackground` |
| --- | --- | --- | --- |
| `navBackground` | `#0B1F33` | The side panel, the same ink as `text` | — |
| `navText` | `#E6ECF2` | Names and icons on the panel | 14.0:1 |
| `navTextStrong` | `#FFFFFF` | The user's name and the mark on the panel | 16.7:1 |
| `navFocus` | `#7FD3BE` | The focus ring on the panel; `primary` is 1.9:1 on ink and fails | 9.5:1 |

The label of a filled button is `background` on `primary` (8.9:1) or on `danger` (8.3:1). On hover
a filled control mixes its colour with 15 % of `text`, and an outlined one takes `surface`. On the
ink panel the same 15 % works the other way: a hover, the circle of the initials and the divider
above the account mix 15 % of `navTextStrong` into the ink.

**Status colours** live in [`status-color.ts`](packages/ui/src/status-color.ts), one per status,
also told apart under colour blindness. Each reaches at least **4.5:1** on both page colours
([`status-color.test.ts`](packages/ui/src/status-color.test.ts)), and it colours the icon of the
status (one per status, [`status-icon.ts`](packages/ui/src/status-icon.ts)) beside the status
name, which is written in `text`.

| Status | On `background` | On `surface` |
| --- | --- | --- |
| Reported | 5.0:1 | 4.6:1 |
| Validated | 5.9:1 | 5.4:1 |
| Rejected | 7.9:1 | 7.2:1 |
| Assigned | 8.7:1 | 8.0:1 |
| In progress | 5.2:1 | 4.7:1 |
| Resolved | 5.0:1 | 4.6:1 |
| Reopened | 8.3:1 | 7.6:1 |
| Closed | 5.5:1 | 5.0:1 |

### Type

- **Face.** The web uses Atkinson Hyperlegible Next, variable and self-hosted
  (`@fontsource-variable/atkinson-hyperlegible-next`), with `system-ui` as fallback: its letters
  are drawn to be told apart. The mobile app keeps the font of its system.
- **Scale** (`fontSizes`): `small` 14, `body` 16, `heading` 20, `title` 24, `pageTitle` 32. On the
  web a page has one `pageTitle` and its panels a `heading`; the mobile app titles with `title`.
  Nothing is smaller than `small`, which is for labels, table headers and metadata.
- **Line height** (`lineHeights`): `body` 1.5 for text, `tight` 1.25 for titles and one-line
  controls. **Weight** (`fontWeights`): `regular`, `semibold` for labels and buttons, `bold` for
  titles.
- Numbers are tabular on the web, so dates and counts align. The mobile app never turns the
  system text scaling off, and no height is fixed where text can grow.

### Spacing, shape and size

- **Spacing** (`spacing`): `xs` 4, `sm` 8, `md` 16, `lg` 24, `xl` 32. No other gap or padding.
- **Radius** (`radii`): `control` 6 for buttons and inputs, `panel` 8 for panels and floating
  layers, `pill` for chips.
- **Borders** (`borderWidths`): `hairline` 1 in `line` for dividers and panels, `control` 1.5 in
  `border` for inputs and buttons. In-flow panels use borders, never shadows.
- **Elevation** (`elevations.floating`): only for layers that float over the page, such as a
  dialog or a menu. **Width** (`widths`): `dialog` 440, the widest a dialog gets; `sidePanel` 208
  and `sidePanelFolded` 68, the side panel open and folded to its icons; `page` 1100, the widest
  the content of a page gets, such as the incident detail; `photoTile` 180, the narrowest photo of
  a gallery. The photo viewer of the incident detail is the one layer wider than `dialog`: it takes
  90% of the window, and the photo up to 60% of the window's height, leaving room for its caption and
  buttons, because a photo needs the room.
- **Icon size** (`iconSizes`): `small` 20, the icon beside a name in the side panel
  (`--icon-size-small`); `inline` 16 (`--icon-size-inline`), an icon beside text, such as the one of
  a status badge. The web draws its icons with Lucide.
- **Breakpoints** (`breakpoints`): `narrow` 640, below which the side panel becomes a bar; `wide`
  900, from which the incident detail shows its actions in a second column. They are not CSS
  variables, because a media query cannot read one: the stylesheet writes the number and a test
  checks it equals the token.
- **Focus ring**: `focusRing` 3 px in `primary`, `focusOffset` 2 px apart from the control. It is
  global on the web (`global.css`); a component does not restyle or remove it. Two exceptions,
  both in the shell: on the ink panel, and on the skip link when it shows over the bar, the ring
  takes `navFocus`, because `primary` is 1.9:1 on ink; and the `h1` or the `main` that the shell
  focuses by script after a navigation have no ring, because they are not controls and a ring there
  would look like one.
- **Control height** (`controlSizes`): `web` 36 (`--control-height`) for buttons, inputs and table
  rows; `touch` 48, the Android minimum, for anything pressed on the mobile app, with `hitSlop`
  when the drawing is smaller.

### Motion

- **Durations** (`durations`, in ms): `hover` 80, `press` 120, `tooltip` 150, `overlay` 200 for a
  dialog or a menu entering, `exit` 120 for anything leaving. No transition lasts more than
  300 ms. The only thing that repeats is the pulse of a `LoadingSkeleton` while its data loads:
  opacity only, and off with reduced motion.
- **Easing** (`easings`): `out` for entering and leaving, `inOut` for moving on screen. Never
  ease-in, which delays the moment people watch.
- **Scale** (`scales`): `pressed` 0.97 for a pressable, `enter` 0.95 for where a dialog or a
  popover starts from. **Opacity** (`opacities.pressed`): the pressed state of the mobile app.

## 🧩 Components

Both apps have the same components, with the same names, props and states. The props are types in
[`packages/ui/src/components.ts`](packages/ui/src/components.ts); each app implements them
(`apps/web/src/components`, `apps/mobile/src/components`), so `pnpm typecheck` fails when an app
renames a prop or uses one the contract does not have. That a new prop or state is built on both
apps is checked in review. An app may add what only its platform has, never rename or drop a prop.

- **`Button`**: `primary` (one per view), `secondary`, `destructive` and `link`. While `loading` it
  keeps its size and the look of its variant, shows its `loadingLabel` (the types ask for one
  with `loading`) and ignores a second press; it stays focusable, and its accessible name does
  not change. A `disabled` button is grey and gives its `disabledReason`.
- **`TextField`**: a label that is always visible, a mark on `required` fields beside the label
  (not part of the field's name) and, under the field, the `error` and then an optional `hint`. On
  the web the line of the error is always reserved, one line of `small` text, so nothing below
  jumps when an error appears. It validates when the field is left, not on every key, clears the
  message as soon as it no longer applies (the value is right, or wrong in another way, whose
  message waits for the field to be left), and announces the error. The mobile app has no required
  state for screen readers, so there the name says it, as in *Email, required*: a hint would be
  lost to anyone who turns hints off, and the mark itself is never read.
- **`StatusBadge`**: the icon of the status in its colour, and the status name. The icons are in
  [`status-icon.ts`](packages/ui/src/status-icon.ts), one per status, and the map markers carry
  the same one.
- **`LoadingSkeleton`**: the shape of what is loading, the size of what replaces it; screen readers
  hear what is loading, and a slow answer says so.
- **`LoadFailure`**: what could not be loaded and *Try again*.
- **`EmptyState`**: what is missing, in plain text, and, when there is one, the next action.
- **`FormMessage`**: the one message for the result of an action or what stops a form, announced
  politely; `error`, `info` or `success`, never told by colour alone.
- **`ConfirmDialog`**: asks before an action that destroys or is hard to undo. A native `<dialog>`
  on the web and the system alert on the mobile app: the focus stays inside and returns to where
  it was, Escape, the back button or a click outside cancels, and the first focus is on *Cancel*
  when the action is destructive. The screen keeps it mounted and opens it with `open`.
- **`Tooltip`** (web only, `apps/web/src/components/Tooltip.tsx`): a short text beside a control,
  for the pointer after a short wait and at once on keyboard focus; Escape, leaving or blurring
  closes it (WCAG 1.4.13). It never holds the only name of the control: when it repeats the name
  (`repeatsName`) it is hidden from screen readers, otherwise the control points to it with
  `aria-describedby`. The mobile app has no hover, so it has no tooltip.

On the web, `StatusBadge`, `LoadingSkeleton` and `LoadFailure` live in `src/components` with the
other shared components; the staff lists share their table, count and pagination in `src/lists`.

## 🚦 States of a screen

Every screen that reads or sends data has all of these (`AGENTS.md`, section 7):

- **Loading**: a `LoadingSkeleton` with the shape of the content, never a blank page or a spinner
  over old data.
- **Empty**: an `EmptyState` that says why there is nothing and offers the next action.
- **Error**: a `LoadFailure` that says what failed, with *Try again*. A failed reload of data that
  is already on screen keeps the data and says when it was read.
- **Offline**: the message says the server cannot be reached, and what is kept and what is not.
- **Success**: shown only after the server confirms, in place, with a `FormMessage`; never in a
  browser alert and never before the answer.

## 🎬 Interaction and motion

Before animating anything, ask how often people see it: keyboard moves, navigation, tab switches
and row focus do not animate. Neither app has a motion library: CSS transitions on the web; the
pressed style of `Pressable`, the native stack's transitions and `RefreshControl` on the mobile
app. Add one only for a real need and write down why (Reanimated, installed with
`npx expo install`, the day something follows a finger; never core `Animated` for that).

Every interaction keeps six rules:

1. **Reserve the space of every state.** A button that changes from *Send* to *Sending…* keeps
   its size; nothing jumps when data arrives.
2. **Interruptible, never queued.** A new input starts from where the motion is now.
3. **Motion is optional, information is not.** With reduced motion the movement goes; the
   confirmation, the value and the announcement still arrive.
4. **A safe way out.** Escape, a click outside or releasing early cancels with no side effect;
   one-shot and destructive actions cannot fire twice.
5. **Keyboard and screen reader parity.** Every pointer behaviour has a key; the accessible name
   stays the same across states; important changes are announced politely; the focus is never
   lost (`aria-disabled` rather than `disabled` while an action runs).
6. **Named numbers.** Durations, easings and scales are tokens, not values in the code.

What may move, and how:

- Only `transform` (or `scale`, `translate`) and `opacity` animate; never `transition: all`, never
  width, height or margin. Nothing enters from `scale(0)`: from `scales.enter` with `opacity: 0`.
- Popovers and tooltips grow from the control that opened them; dialogs stay centred.
- Pressables respond on press with `scales.pressed`. On the web, hover effects only under
  `@media (hover: hover) and (pointer: fine)`.
- **Reduced motion** is decided rule by rule, never with a global override: a movement is written
  inside `@media (prefers-reduced-motion: no-preference)`, and the colour and opacity changes that
  explain a state stay. On the mobile app, `useReducedMotion()` reads *Reduce Motion*.

## 💬 Copy

- **One language and one voice**: English, plain verbs, sentence case, no filler.
- **A button says what happens**: *Validate incident*, not *Submit*. The action keeps its name in
  the result: the button *Validate* leads to *Validated*.
- **An error says what happened and how to fix it**, without apologising and without blaming:
  *The incidents could not be loaded. Try again in a moment.*
- **An empty screen says why it is empty and what to do next.**
- **Unknown is never shown as a value**: pending, missing or stale data says so (`AGENTS.md`,
  section 3).
- **Things are named as the user knows them**, not as the system builds them.

## ✅ UI done checklist

A pull request that changes a screen ticks every item for its screens, with before and after
screenshots:

**Tokens**

- [ ] No raw colour, size, spacing, radius or duration: every value is a token.
- [ ] Text is one of the text colours of the table above, on `background` or `surface`.

**Components and states**

- [ ] Buttons, fields, badges, dialogs and messages are the shared components.
- [ ] The screen has its loading, empty, error and offline states, and shows success only after
      the server confirms.
- [ ] An action that runs shows it in place, keeps its size and cannot be sent twice; a
      destructive one asks with `ConfirmDialog`.

**Accessibility**

- [ ] Web: every action works with the keyboard only, the focus ring is always visible and the
      focus is never lost.
- [ ] Mobile: targets are at least 44 × 44, nothing is cut at the largest text size, and every
      control has a name the screen reader says.
- [ ] Nothing is told by colour alone; results and errors are announced.

**Motion**

- [ ] Only `transform` and `opacity` move, with the duration and easing tokens, and nothing
      animates on what people do dozens of times a day.
- [ ] With reduced motion the movement is gone and the information still arrives.

**Copy and layout**

- [ ] Buttons, errors and empty states follow the copy rules.
- [ ] Nothing jumps when data arrives, and the screen holds its layout at its narrowest supported
      width.

## ➕ Adding a token

A screen that needs a value the tokens do not have adds the token first, in the same pull request:
the value in `tokens.ts` with its role, its row or bullet here, and, for a colour, its pair in
`tokens.test.ts`. Never inline.
