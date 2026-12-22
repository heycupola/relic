export const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground";

const disabledState = "disabled:opacity-50 disabled:cursor-not-allowed";

export const primaryButton = `rounded-[0.625rem] bg-foreground text-background font-medium shadow-[inset_0_1px_0_rgb(255_255_255/0.22),0_1px_2px_rgb(20_10_50/0.25),0_8px_20px_-10px_rgb(20_10_50/0.5)] hover:bg-foreground/88 active:translate-y-px transition-[background-color,translate] ${disabledState} ${focusRing}`;

export const secondaryButton = `rounded-[0.625rem] bg-card text-foreground shadow-[inset_0_1px_0_rgb(255_255_255/0.08),0_0_0_1px_var(--input),0_1px_2px_rgb(20_10_50/0.06)] hover:bg-muted active:translate-y-px transition-[background-color,translate] ${disabledState} ${focusRing}`;

export const dangerButton = `rounded-[0.625rem] bg-red-700 text-white font-medium shadow-[inset_0_1px_0_rgb(255_255_255/0.2)] hover:bg-red-800 transition-colors ${disabledState} ${focusRing}`;

const rowActionBase = `rounded-lg inline-flex min-h-11 items-center justify-center gap-1.5 px-3 py-1.5 text-[13px] font-medium border border-input text-foreground transition-colors ${disabledState} ${focusRing}`;

/** Small bordered action used in card headers and list rows. */
export const rowActionButton = `${rowActionBase} hover:bg-muted disabled:hover:bg-transparent`;

export const rowDangerButton = `${rowActionBase} hover:border-red-700 hover:text-red-700 dark:hover:border-red-400 dark:hover:text-red-400`;
