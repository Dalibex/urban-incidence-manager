import type { IncidentStatus } from '@urbanpulse/domain';

/**
 * The contract of the components both apps have (`frontend/DESIGN.md`, *Components*). Each app
 * implements them with its own platform (the DOM, React Native) and types its props with these, so
 * `pnpm typecheck` keeps the web and the mobile app alike. An app may add what only its platform
 * has (the `type` of a web button, the keyboard of a mobile field), never rename or drop a prop.
 */

export type ButtonVariant = 'primary' | 'secondary' | 'destructive' | 'link';

interface ButtonBaseProps {
  /** What happens on a press, as a verb: *Validate incident*, not *Submit*. */
  label: string;
  /** Not needed on a web button that submits its form. */
  onPress?: () => void;
  variant?: ButtonVariant;
  disabled?: boolean;
  /**
   * Why the action is not available. Shown with the button and read by screen readers only while
   * it is {@link disabled}; it never disables the button by itself.
   */
  disabledReason?: string;
}

/**
 * A button that can be loading always says so: `loading` comes with its `loadingLabel`, because a
 * loading button keeps the look of its variant and would otherwise ignore a press in silence.
 */
type ButtonLoadingProps =
  | { loading?: false; loadingLabel?: string }
  | {
      /**
       * The action is running. The button keeps its size and the look of its variant, shows
       * `loadingLabel`, and a second press does nothing. It stays focusable, so the focus is not
       * lost.
       */
      loading: boolean;
      /** Shown while loading, as in *Signing in…*. */
      loadingLabel: string;
    };

export type ButtonProps = ButtonBaseProps & ButtonLoadingProps;

export interface TextFieldProps {
  /** Always visible; never replaced by a placeholder. */
  label: string;
  /** Shown under the field, after the error. */
  hint?: string;
  /** What is wrong and how to fix it, shown under the field and announced. */
  error?: string;
  required?: boolean;
  /**
   * Checks the value when the field is left, not on every key, and returns the message of what is
   * wrong, if anything. While its message shows, typing checks again only to clear it. An
   * {@link error} given by the form wins over its result.
   */
  validate?: (value: string) => string | undefined;
}

export interface StatusBadgeProps {
  status: IncidentStatus;
}

/** `Shape` is what the platform renders: a React node on both apps. */
export interface LoadingSkeletonProps<Shape> {
  /** What is loading, as in *incidents*: screen readers hear "Loading incidents…". */
  what: string;
  /** The shape of the part that is loading, the size of what replaces it. */
  children: Shape;
}

export interface LoadFailureProps {
  /** What could not be loaded, as in *The incidents*. */
  what: string;
  error: unknown;
  retrying: boolean;
  onRetry: () => void;
}

export interface FormMessageProps {
  /** The result of an action or what stops a form; nothing shows without it. */
  message: string | null;
  /** `error` by default. Every tone is announced politely, and none by color alone. */
  tone?: 'error' | 'info' | 'success';
}

export interface EmptyStateProps {
  /** What is missing, as in *No incidents match these filters*. Plain text, not a heading. */
  title: string;
  /** Why it is empty or what to do, in one sentence. */
  description?: string;
  /** The next step, as in *Clear filters*. */
  action?: { label: string; onPress: () => void };
}

export interface ConfirmDialogProps {
  /**
   * Keep the dialog mounted and drive it with this prop, so the focus returns where it was when
   * it closes. The system alert of the mobile app cannot be closed from code: it stays until the
   * user answers it.
   */
  open: boolean;
  /** The question, naming the action: *Reject this incident?*. */
  title: string;
  /** What the action does and whether it can be undone. */
  message: string;
  /** The same verb as the button that opened the dialog. */
  confirmLabel: string;
  /** *Cancel* by default. */
  cancelLabel?: string;
  /** The action destroys or is hard to undo: the confirm button is the destructive one. */
  destructive?: boolean;
  onConfirm: () => void;
  /** Also what Escape, the back button and a dismissal do. */
  onCancel: () => void;
}
