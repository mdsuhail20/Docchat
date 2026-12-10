"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDownIcon, LogOutIcon, TrashIcon } from "./Icons";

/** The account button in the header, with log out and delete account behind it. */
export function UserMenu({
  email,
  onLogOut,
  onDeleteAccount,
}: {
  email: string;
  onLogOut: () => void;
  onDeleteAccount: () => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const item =
    "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm outline-none hover:bg-surface-2 focus-visible:bg-surface-2";

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex items-center gap-2 rounded-full border border-line bg-surface py-1 pl-1 pr-2.5 text-sm outline-none transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <span className="grid size-7 place-items-center rounded-full bg-accent text-xs font-semibold uppercase text-on-accent">
          {email.slice(0, 1)}
        </span>
        <span className="hidden max-w-52 truncate text-ink-2 sm:block">{email}</span>
        <ChevronDownIcon size={14} className={"text-ink-3 transition-transform " + (open ? "rotate-180" : "")} />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Account"
          className="absolute right-0 z-20 mt-2 w-64 animate-rise rounded-xl border border-line bg-surface p-1.5 shadow-xl"
        >
          <p className="truncate px-3 pb-2 pt-1.5 text-xs text-ink-3">
            Signed in as
            <span className="block truncate text-sm font-medium text-ink">{email}</span>
          </p>
          <div className="my-1 border-t border-line" />
          <button
            type="button"
            role="menuitem"
            className={item}
            onClick={() => {
              setOpen(false);
              onLogOut();
            }}
          >
            <LogOutIcon size={15} className="text-ink-3" />
            Log out
          </button>
          <button
            type="button"
            role="menuitem"
            className={item + " text-danger hover:bg-danger-soft focus-visible:bg-danger-soft"}
            onClick={() => {
              setOpen(false);
              onDeleteAccount();
            }}
          >
            <TrashIcon size={15} />
            Delete account…
          </button>
        </div>
      )}
    </div>
  );
}
