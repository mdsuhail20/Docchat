"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api, ApiError } from "@/lib/api";
import { AlertIcon, Spinner } from "./Icons";
import { button, input, notice } from "./ui";

/** A dialog that deletes the account and everything in it, after the password is entered again. */
export function DeleteAccount({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/auth/account", { method: "DELETE", body: { password } });
      router.replace("/signup");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not delete the account.");
      setBusy(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-account-title"
      className="fixed inset-0 z-30 flex items-center justify-center bg-black/45 px-4 backdrop-blur-[2px]"
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <form onSubmit={submit} className="w-full max-w-sm animate-rise rounded-2xl border border-line bg-surface p-6 shadow-2xl">
        <span className="grid size-10 place-items-center rounded-full bg-danger-soft text-danger">
          <AlertIcon size={20} />
        </span>
        <h2 id="delete-account-title" className="mt-4 text-lg font-semibold tracking-tight">
          Delete your account?
        </h2>
        <p className="mt-1.5 text-sm leading-relaxed text-ink-2">
          This removes your account, every document you uploaded, and your chat history. It cannot be undone.
        </p>
        <label className="mt-5 mb-1.5 block text-sm font-medium" htmlFor="delete-account-password">
          Enter your password to confirm
        </label>
        <input
          id="delete-account-password"
          type="password"
          autoComplete="current-password"
          autoFocus
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className={input}
        />
        {error && (
          <p role="alert" className={notice.error + " mt-3"}>
            {error}
          </p>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={button.secondary}>
            Cancel
          </button>
          <button type="submit" disabled={busy || password === ""} className={button.danger}>
            {busy && <Spinner />}
            {busy ? "Deleting…" : "Delete everything"}
          </button>
        </div>
      </form>
    </div>
  );
}
