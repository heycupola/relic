export const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground";

const disabledState = "disabled:opacity-50 disabled:cursor-not-allowed";

export const primaryButton = `border border-foreground bg-foreground text-background font-medium hover:bg-foreground/90 active:bg-foreground/80 transition-colors ${disabledState} ${focusRing}`;

export const secondaryButton = `border border-foreground/20 bg-background text-foreground hover:bg-muted/50 hover:border-foreground/40 active:bg-muted transition-colors ${disabledState} ${focusRing}`;

export const dangerButton = `border border-red-700 bg-red-700 text-white font-medium hover:border-red-800 hover:bg-red-800 transition-colors ${disabledState} ${focusRing}`;

const rowActionBase = `inline-flex min-h-11 items-center justify-center gap-1.5 px-3 py-1.5 text-[13px] font-medium border border-foreground/15 text-foreground transition-colors ${disabledState} ${focusRing}`;

/** Goes around a form in a dialog: its buttons share the width there, as in every dialog. */
export const dialogForm = "[&_form>div:last-child>button]:flex-1";

/** Small bordered action used in card headers and list rows. */
export const rowActionButton = `${rowActionBase} hover:border-foreground hover:bg-muted/50 disabled:hover:border-border disabled:hover:bg-transparent`;

export const rowDangerButton = `${rowActionBase} hover:border-red-700 hover:text-red-700 dark:hover:border-red-400 dark:hover:text-red-400`;
