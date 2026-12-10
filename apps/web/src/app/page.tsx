"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Chat } from "@/components/Chat";
import { DeleteAccount } from "@/components/DeleteAccount";
import { Documents } from "@/components/Documents";
import { Spinner } from "@/components/Icons";
import { Logo } from "@/components/Logo";
import { UserMenu } from "@/components/UserMenu";
import { notice } from "@/components/ui";
import { api, ApiError, type DocumentSummary, type User } from "@/lib/api";

export default function HomePage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [documents, setDocuments] = useState<DocumentSummary[] | null>(null);
  const [deletingAccount, setDeletingAccount] = useState(false);
  // On a phone only one panel fits, so the two become tabs. Until the user
  // picks one, the app opens on Documents when there is nothing to ask about
  // yet and on Chat otherwise.
  const [tab, setTab] = useState<"documents" | "chat" | null>(null);

  const onDocuments = useCallback((loaded: DocumentSummary[]) => {
    setDocuments(loaded);
    setTab((current) => current ?? (loaded.some((doc) => doc.current !== null) ? "chat" : "documents"));
  }, []);

  useEffect(() => {
    let cancelled = false;
    api<{ user: User }>("/auth/me")
      .then((reply) => {
        if (!cancelled) setUser(reply.user);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) router.replace("/login");
        else setError(err instanceof ApiError ? err.message : "Something went wrong.");
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  async function logOut() {
    await api("/auth/logout", { method: "POST", body: {} }).catch(() => undefined);
    router.replace("/login");
  }

  if (error) {
    return (
      <main className="flex flex-1 items-center justify-center px-4">
        <p role="alert" className={notice.error}>
          {error}
        </p>
      </main>
    );
  }

  if (!user) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 px-4 text-ink-3">
        <Logo className="text-ink" />
        <span role="status" className="flex items-center gap-2 text-sm">
          <Spinner /> Loading…
        </span>
      </main>
    );
  }

  const shownTab = tab ?? "documents";

  return (
    <>
      <header className="z-10 flex h-14 shrink-0 items-center justify-between border-b border-line bg-surface px-4 sm:px-6">
        <Logo />
        <UserMenu email={user.email} onLogOut={() => void logOut()} onDeleteAccount={() => setDeletingAccount(true)} />
      </header>
      <div role="tablist" aria-label="Panels" className="grid shrink-0 grid-cols-2 gap-1 border-b border-line bg-surface p-1.5 md:hidden">
        {(["documents", "chat"] as const).map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={shownTab === name}
            onClick={() => setTab(name)}
            className={
              "rounded-lg py-2 text-sm font-medium outline-none transition-colors focus-visible:outline-2 focus-visible:outline-accent " +
              (shownTab === name ? "bg-accent-soft text-accent-ink" : "text-ink-2 hover:bg-surface-2")
            }
          >
            {name === "documents" ? `Documents${documents ? ` (${documents.length})` : ""}` : "Chat"}
          </button>
        ))}
      </div>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {/* Both panels stay mounted, so an upload keeps its progress and the chat keeps its place. */}
        <aside
          className={
            "min-h-0 flex-1 bg-surface md:block md:w-[22.5rem] md:flex-none md:border-r md:border-line " +
            (shownTab === "documents" ? "" : "hidden")
          }
        >
          <Documents onChange={onDocuments} />
        </aside>
        <main className={"min-h-0 flex-1 flex-col md:flex " + (shownTab === "chat" ? "flex" : "hidden")}>
          <Chat documents={documents} />
        </main>
      </div>
      {deletingAccount && <DeleteAccount onClose={() => setDeletingAccount(false)} />}
    </>
  );
}
