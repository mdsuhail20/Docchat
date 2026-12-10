/** Shared class names, so every button and field in the app looks and behaves the same. */

const focus = "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const base = `inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${focus}`;

export const button = {
  primary: `${base} bg-accent px-4 py-2.5 text-sm font-semibold text-on-accent shadow-sm hover:bg-accent-strong`,
  secondary: `${base} border border-line-strong bg-surface px-3.5 py-2 text-sm text-ink hover:bg-surface-2`,
  danger: `${base} bg-danger px-3.5 py-2 text-sm font-semibold text-on-danger hover:opacity-90`,
  /** Small, quiet actions inside cards and toolbars. */
  quiet: `${base} px-2 py-1 text-xs text-ink-2 hover:bg-surface-2 hover:text-ink`,
  quietDanger: `${base} px-2 py-1 text-xs text-ink-2 hover:bg-danger-soft hover:text-danger`,
  smallSecondary: `${base} border border-line-strong bg-surface px-2.5 py-1 text-xs text-ink hover:bg-surface-2`,
  smallDanger: `${base} bg-danger px-2.5 py-1 text-xs font-semibold text-on-danger hover:opacity-90`,
};

export const input =
  "w-full rounded-lg border border-line-strong bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-3 " +
  "outline-none transition-shadow focus:border-accent focus:ring-3 focus:ring-accent/20";

export const notice = {
  error: "rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-sm text-danger",
  info: "rounded-lg border border-line bg-surface-2 px-3 py-2 text-sm text-ink-2",
  warning: "rounded-lg border border-warn-line bg-warn-soft px-3 py-2 text-sm text-warn-ink",
};
