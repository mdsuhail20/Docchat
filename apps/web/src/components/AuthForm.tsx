"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api, ApiError, type User } from "@/lib/api";
import { CheckIcon, EyeIcon, EyeOffIcon, LockIcon, QuoteIcon, Spinner, TrashIcon } from "./Icons";
import { Logo, LogoMark } from "./Logo";
import { button, input, notice } from "./ui";

const copy = {
  login: {
    title: "Welcome back",
    subtitle: "Log in to pick up where you left off.",
    submit: "Log in",
    busy: "Logging in…",
    path: "/auth/login",
    switchText: "New here?",
    switchLink: "Create an account",
    switchHref: "/signup",
  },
  signup: {
    title: "Create your account",
    subtitle: "Upload your documents and get answers you can check.",
    submit: "Create account",
    busy: "Creating account…",
    path: "/auth/signup",
    switchText: "Already have an account?",
    switchLink: "Log in",
    switchHref: "/login",
  },
} as const;

const points = [
  {
    icon: QuoteIcon,
    title: "Every answer shows its source",
    text: "See the document, the page and the exact words behind each statement.",
  },
  {
    icon: LockIcon,
    title: "Private to you",
    text: "Only you can see, search or ask about the documents you upload.",
  },
  {
    icon: TrashIcon,
    title: "Delete means gone",
    text: "Remove a document and its text and quoted answers are removed with it.",
  },
];

/** The left half of the sign-in pages: what the product does, shown as a real example. */
function BrandPanel() {
  return (
    <aside className="relative hidden overflow-hidden bg-[#0b3f3a] text-white lg:flex lg:flex-col lg:justify-between lg:p-12 xl:p-16">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(60rem_40rem_at_110%_-10%,rgba(45,212,191,0.28),transparent_60%),radial-gradient(40rem_30rem_at_-10%_110%,rgba(13,148,136,0.35),transparent_60%)]"
      />
      <div className="relative flex items-center gap-2.5">
        <LogoMark size={30} />
        <span className="text-lg font-semibold tracking-tight">DocChat</span>
      </div>

      <div className="relative py-10">
        <h2 className="max-w-md text-4xl font-semibold leading-[1.12] tracking-tight xl:text-[2.75rem]">
          Ask your documents. Check every answer.
        </h2>
        <p className="mt-4 max-w-md text-base leading-relaxed text-teal-50/80">
          Upload a PDF, ask a question in plain words, and see the exact passage the answer came from.
        </p>

        {/* An example of a real answer, so the idea is clear before signing up. */}
        <div aria-hidden="true" className="mt-9 max-w-md rounded-2xl bg-white p-5 text-[#1b1b18] shadow-2xl shadow-black/30">
          <p className="ml-auto w-fit rounded-2xl rounded-br-md bg-[#0f766e] px-4 py-2 text-sm text-white">
            What was North revenue in Q2?
          </p>
          <p className="mt-4 text-sm leading-relaxed">
            North revenue in Q2 2026 was 1,350 thousand dollars.
            <span className="ml-1 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-md bg-[#e3f3f0] px-1 align-text-top text-[11px] font-semibold text-[#0b5f58]">
              1
            </span>
          </p>
          <div className="mt-3 rounded-xl border border-[#e3e3dd] bg-[#f6f6f3] p-3">
            <p className="flex items-center gap-1.5 text-xs text-[#53534c]">
              <CheckIcon size={13} className="text-[#0f766e]" strokeWidth={2.6} />
              <span className="font-semibold text-[#1b1b18]">report.pdf</span> · Version 1 · Page 1
            </p>
            <p className="mt-2 border-l-2 border-[#0f766e] pl-3 font-mono text-xs text-[#1b1b18]">
              North | 1,200 | 1,350 | 12.5%
            </p>
          </div>
        </div>
      </div>

      <ul className="relative grid max-w-xl gap-5">
        {points.map((point) => (
          <li key={point.title} className="flex gap-3.5">
            <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-white/10 text-teal-100">
              <point.icon size={16} />
            </span>
            <span>
              <span className="block text-sm font-semibold">{point.title}</span>
              <span className="mt-0.5 block text-sm leading-relaxed text-teal-50/70">{point.text}</span>
            </span>
          </li>
        ))}
      </ul>
    </aside>
  );
}

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const text = copy[mode];
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api<{ user: User }>(text.path, { method: "POST", body: { email, password } });
      router.replace("/");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-0 flex-1 overflow-y-auto lg:grid-cols-2">
      <BrandPanel />

      <div className="flex flex-col items-center justify-center bg-surface px-6 py-10">
        <div className="w-full max-w-sm animate-rise">
          <Logo className="mb-10 lg:hidden" />
          <h1 className="text-[1.7rem] font-semibold tracking-tight">{text.title}</h1>
          <p className="mt-1.5 text-sm text-ink-2">{text.subtitle}</p>

          <form onSubmit={onSubmit} className="mt-8 space-y-5" noValidate>
            <div>
              <label htmlFor="email" className="mb-1.5 block text-sm font-medium">
                Email
              </label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={input}
              />
            </div>
            <div>
              <label htmlFor="password" className="mb-1.5 block text-sm font-medium">
                Password
              </label>
              <div className="relative">
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={mode === "signup" ? "new-password" : "current-password"}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={input + " pr-11"}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((shown) => !shown)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-r-lg text-ink-3 outline-none hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                >
                  {showPassword ? <EyeOffIcon size={17} /> : <EyeIcon size={17} />}
                </button>
              </div>
              {mode === "signup" && <p className="mt-1.5 text-xs text-ink-3">At least 10 characters.</p>}
            </div>

            {error && (
              <p role="alert" className={notice.error}>
                {error}
              </p>
            )}

            <button type="submit" disabled={busy} className={button.primary + " w-full"}>
              {busy && <Spinner />}
              {busy ? text.busy : text.submit}
            </button>
          </form>

          <p className="mt-8 text-center text-sm text-ink-2">
            {text.switchText}{" "}
            <Link
              href={text.switchHref}
              className="font-semibold text-accent-ink underline-offset-4 outline-none hover:underline focus-visible:underline"
            >
              {text.switchLink}
            </Link>
          </p>

          {/* On small screens the panel on the left is hidden, so the three promises are repeated here in short form. */}
          <ul className="mt-10 space-y-2.5 border-t border-line pt-6 lg:hidden">
            {points.map((point) => (
              <li key={point.title} className="flex items-center gap-2.5 text-sm text-ink-2">
                <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent-ink">
                  <point.icon size={14} />
                </span>
                {point.title}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </main>
  );
}
