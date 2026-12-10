"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import {
  api,
  ApiError,
  type ChatMessage,
  type Citation,
  type Conversation,
  type DocumentSummary,
} from "@/lib/api";
import {
  AlertIcon,
  ArrowUpIcon,
  CheckIcon,
  CloseIcon,
  FileIcon,
  InfoIcon,
  MessageIcon,
  SearchIcon,
  ShieldCheckIcon,
  Spinner,
  TrashIcon,
  UploadIcon,
} from "./Icons";
import { LogoMark } from "./Logo";
import { button, notice } from "./ui";

function pageLabel(citation: Citation): string | null {
  if (citation.pageStart === null) return null;
  return citation.pageEnd !== null && citation.pageEnd !== citation.pageStart
    ? `Pages ${citation.pageStart}–${citation.pageEnd}`
    : `Page ${citation.pageStart}`;
}

const userBubble =
  "ml-auto w-fit max-w-[85%] animate-rise whitespace-pre-wrap wrap-anywhere rounded-2xl rounded-br-md bg-accent px-4 py-2.5 text-sm leading-relaxed text-on-accent shadow-sm";

/** The assistant's side of the conversation: the mark on the left, content on the right. */
function AssistantRow({ children }: { children: ReactNode }) {
  return (
    <div className="flex animate-rise gap-3">
      <span className="mt-0.5 shrink-0">
        <LogoMark size={28} />
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

const answerCard = "rounded-2xl rounded-tl-md border border-line bg-surface px-4 py-3.5 text-sm leading-relaxed shadow-xs";

/** One answer. All text is rendered as plain text: nothing from a document or the model becomes a link, image, or markup. */
function Answer({ message, documents }: { message: ChatMessage; documents: DocumentSummary[] | null }) {
  const [open, setOpen] = useState<number | null>(null);

  if (message.kind === "removed") {
    return (
      <AssistantRow>
        <p className="flex items-center gap-2 rounded-2xl rounded-tl-md border border-dashed border-line-strong px-4 py-3 text-sm text-ink-3">
          <TrashIcon size={14} className="shrink-0" />
          This answer was removed because a document it quoted was deleted.
        </p>
      </AssistantRow>
    );
  }
  if (message.kind === "not_found" || !message.segments) {
    return (
      <AssistantRow>
        <div className={answerCard + " flex gap-2.5"}>
          <InfoIcon size={16} className="mt-0.5 shrink-0 text-ink-3" />
          <div>
            <p>{message.content}</p>
            {message.kind === "not_found" && (
              <p className="mt-1 text-xs text-ink-3">
                Nothing was guessed. Try different words, or check that the right document is uploaded.
              </p>
            )}
          </div>
        </div>
      </AssistantRow>
    );
  }

  // Number the sources in the order they are first used.
  const sources: Citation[] = [];
  const numbered = message.segments.map((segment) => ({
    ...segment,
    numbers: segment.citations.map((citation) => {
      sources.push(citation);
      return sources.length;
    }),
  }));
  const shown = open === null ? null : sources[open - 1];
  const currentVersionOf = (citation: Citation) =>
    documents?.find((doc) => doc.id === citation.documentId)?.current?.versionNo;
  // Documents that have been replaced since this answer was written.
  const outdated = [
    ...new Set(
      sources
        .filter((source) => {
          const current = currentVersionOf(source);
          return current !== undefined && current !== source.versionNo;
        })
        .map((source) => source.documentTitle),
    ),
  ];

  return (
    <AssistantRow>
      <div className={answerCard}>
        <p>
          {numbered.map((segment, index) => (
            <span key={index}>
              {segment.text}
              {segment.numbers.map((number) => (
                <button
                  key={number}
                  type="button"
                  aria-label={`Show source ${number}`}
                  aria-pressed={open === number}
                  onClick={() => setOpen(open === number ? null : number)}
                  className={
                    "mx-0.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-md px-1 align-text-top text-[11px] font-semibold outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent " +
                    (open === number
                      ? "bg-accent text-on-accent"
                      : "bg-accent-soft text-accent-ink hover:bg-accent hover:text-on-accent")
                  }
                >
                  {number}
                </button>
              ))}
              {segment.flag === "unmatched_number" && (
                <span className="mx-1 inline-flex items-center gap-1 rounded-md border border-warn-line bg-warn-soft px-1.5 py-0.5 align-middle text-[11px] leading-snug text-warn-ink">
                  <AlertIcon size={11} className="shrink-0" />
                  Contains a figure that is not in the quoted source. It may be a calculation. Check it.
                </span>
              )}{" "}
            </span>
          ))}
        </p>

        {message.removedCount > 0 && (
          <p className="mt-2 text-xs text-ink-3">
            Part of the drafted answer was left out because it could not be matched to your documents.
          </p>
        )}
        {outdated.length > 0 && (
          <p className="mt-2.5 flex gap-1.5 rounded-lg border border-warn-line bg-warn-soft px-2.5 py-1.5 text-xs leading-relaxed text-warn-ink">
            <AlertIcon size={13} className="mt-0.5 shrink-0" />
            <span>
              {outdated.join(", ")} {outdated.length === 1 ? "has" : "have"} been replaced by a newer version since this
              answer. Ask again for an up-to-date answer.
            </span>
          </p>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line pt-3">
          <span className="mr-1 inline-flex items-center gap-1 text-xs font-medium text-ink-2">
            <ShieldCheckIcon size={14} className="text-accent" />
            {sources.length === 1 ? "Source" : "Sources"}
          </span>
          {sources.map((source, index) => {
            const number = index + 1;
            return (
              <button
                key={number}
                type="button"
                aria-label={`Show source ${number}: ${source.documentTitle}`}
                aria-pressed={open === number}
                onClick={() => setOpen(open === number ? null : number)}
                className={
                  "inline-flex max-w-full items-center gap-1.5 rounded-full border py-0.5 pl-0.5 pr-2.5 text-xs outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent " +
                  (open === number
                    ? "border-accent bg-accent-soft text-accent-ink"
                    : "border-line bg-bg text-ink-2 hover:border-accent hover:text-ink")
                }
              >
                <span className="grid size-[18px] shrink-0 place-items-center rounded-full bg-accent text-[10px] font-semibold text-on-accent">
                  {number}
                </span>
                <span className="max-w-44 truncate font-medium">{source.documentTitle}</span>
                {pageLabel(source) && <span className="shrink-0 text-ink-3">{pageLabel(source)}</span>}
              </button>
            );
          })}
        </div>

        {shown && (
          <figure className="mt-3 animate-rise rounded-xl border border-line bg-bg p-3.5">
            <figcaption className="flex items-start gap-2 text-xs text-ink-2">
              <FileIcon size={14} className="mt-0.5 shrink-0 text-ink-3" />
              <span className="min-w-0 flex-1 leading-relaxed">
                <span className="font-semibold text-ink wrap-anywhere">{shown.documentTitle}</span>
                {` · Version ${shown.versionNo}`}
                {pageLabel(shown) && ` · ${pageLabel(shown)}`}
                {shown.heading && ` · ${shown.heading}`}
              </span>
              <button
                type="button"
                aria-label="Hide source"
                onClick={() => setOpen(null)}
                className="-m-1 rounded-md p-1 text-ink-3 outline-none hover:bg-surface-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
              >
                <CloseIcon size={14} />
              </button>
            </figcaption>
            <blockquote
              className={
                "mt-2.5 whitespace-pre-wrap wrap-anywhere border-l-2 border-accent pl-3 text-[13px] leading-relaxed text-ink " +
                (shown.quote.includes(" | ") ? "font-mono text-xs" : "")
              }
            >
              {shown.quote}
            </blockquote>
            <p className="mt-2.5 flex items-center gap-1.5 text-[11px] text-ink-3">
              <CheckIcon size={12} className="text-ok" strokeWidth={2.6} />
              These exact words were found in the document.
            </p>
          </figure>
        )}
      </div>
    </AssistantRow>
  );
}

const steps = [
  { icon: UploadIcon, title: "Upload", text: "Add a PDF, text or Markdown file under Documents." },
  { icon: MessageIcon, title: "Ask", text: "Type a question about it in plain words." },
  { icon: ShieldCheckIcon, title: "Check", text: "Open the source to read the exact words behind the answer." },
];

const tips = [
  "Ask for a specific fact, figure, date or clause.",
  "Click a numbered source to read the quoted passage.",
  "If the answer is not in your documents, you will be told so.",
];

/** What the chat area shows before the first question. */
function EmptyState({ ready }: { ready: boolean }) {
  return (
    <div className="mx-auto flex max-w-xl animate-rise flex-col items-center px-2 py-10 text-center sm:py-16">
      <span className="grid size-12 place-items-center rounded-2xl bg-accent-soft text-accent-ink">
        {ready ? <SearchIcon size={22} /> : <UploadIcon size={22} />}
      </span>
      <h3 className="mt-5 text-xl font-semibold tracking-tight">
        {ready ? "Ask anything about your documents" : "Start by uploading a document"}
      </h3>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-ink-2">
        {ready
          ? "Answers come only from what you uploaded, and each one shows the exact text it is based on."
          : "Once a document shows as Ready, you can ask questions about it here. It takes three steps."}
      </p>

      {ready ? (
        <ul className="mt-7 w-full max-w-md space-y-2 text-left">
          {tips.map((tip) => (
            <li key={tip} className="flex items-center gap-2.5 rounded-xl border border-line bg-surface px-3.5 py-2.5 text-sm text-ink-2">
              <CheckIcon size={14} className="shrink-0 text-accent" strokeWidth={2.4} />
              {tip}
            </li>
          ))}
        </ul>
      ) : (
        <ol className="mt-8 grid w-full gap-3 text-left sm:grid-cols-3">
          {steps.map((step, index) => (
            <li key={step.title} className="rounded-xl border border-line bg-surface p-4">
              <span className="flex items-center gap-2 text-xs font-semibold text-accent-ink">
                <span className="grid size-6 place-items-center rounded-full bg-accent-soft">{index + 1}</span>
                <step.icon size={14} />
              </span>
              <p className="mt-3 text-sm font-semibold">{step.title}</p>
              <p className="mt-1 text-xs leading-relaxed text-ink-3">{step.text}</p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function Chat({ documents }: { documents: DocumentSummary[] | null }) {
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  // The question box grows with its text, up to a few lines.
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 160)}px`;
  }, [question]);

  useEffect(() => {
    let cancelled = false;
    api<{ conversation: Conversation | null }>("/chat/latest").then(
      (reply) => {
        if (cancelled) return;
        setConversation(reply.conversation);
        setLoaded(true);
      },
      () => {
        if (!cancelled) setLoaded(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const messageCount = conversation?.messages.length ?? 0;
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messageCount, asking]);

  // Answers that quoted a document disappear when it is deleted, so reload after the list shrinks.
  const documentCount = documents?.length ?? null;
  const previousCount = useRef<number | null>(null);
  useEffect(() => {
    const before = previousCount.current;
    previousCount.current = documentCount;
    if (before === null || documentCount === null || documentCount >= before) return;
    let cancelled = false;
    api<{ conversation: Conversation | null }>("/chat/latest").then(
      (reply) => {
        if (!cancelled) setConversation(reply.conversation);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [documentCount]);

  async function ask(event?: FormEvent) {
    event?.preventDefault();
    const text = question.trim();
    if (text === "" || asking !== null) return;
    setError(null);
    setAsking(text);
    setQuestion("");
    try {
      const reply = await api<{ conversation: Conversation }>("/chat", {
        method: "POST",
        body: { question: text, conversationId: conversation?.id ?? null },
      });
      setConversation(reply.conversation);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
      setQuestion(text);
    } finally {
      setAsking(null);
    }
  }

  async function clear() {
    setConfirmClear(false);
    if (!conversation) return;
    try {
      await api(`/chat/${conversation.id}`, { method: "DELETE" });
      setConversation(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not clear the chat.");
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void ask();
    }
  }

  const hasReadyDocument = documents?.some((doc) => doc.current !== null) ?? false;
  const messages = conversation?.messages ?? [];

  return (
    <section aria-label="Chat" className="flex h-full min-h-0 flex-1 flex-col">
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-line bg-surface/70 px-4 sm:px-6">
        <h2 className="text-sm font-semibold">Ask your documents</h2>
        {messages.length > 0 &&
          (confirmClear ? (
            <span className="flex items-center gap-2 text-xs font-medium text-ink-2">
              Delete this chat permanently?
              <button type="button" onClick={() => void clear()} className={button.smallDanger}>
                Yes, delete
              </button>
              <button type="button" onClick={() => setConfirmClear(false)} className={button.smallSecondary}>
                Cancel
              </button>
            </span>
          ) : (
            <button type="button" onClick={() => setConfirmClear(true)} className={button.quiet}>
              <TrashIcon size={13} />
              Clear chat
            </button>
          ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6">
        <div className="mx-auto max-w-3xl space-y-6">
          {loaded && messages.length === 0 && asking === null && <EmptyState ready={hasReadyDocument} />}

          {messages.map((message) =>
            message.role === "user" ? (
              <p key={message.id} className={userBubble}>
                {message.content}
              </p>
            ) : (
              <Answer key={message.id} message={message} documents={documents} />
            ),
          )}

          {asking !== null && (
            <>
              <p className={userBubble}>{asking}</p>
              <AssistantRow>
                <p role="status" className="flex h-7 items-center gap-2.5 text-sm text-ink-3">
                  <span className="flex gap-1" aria-hidden="true">
                    <span className="size-1.5 animate-dot rounded-full bg-accent" />
                    <span className="size-1.5 animate-dot rounded-full bg-accent [animation-delay:150ms]" />
                    <span className="size-1.5 animate-dot rounded-full bg-accent [animation-delay:300ms]" />
                  </span>
                  Searching your documents and checking the sources…
                </p>
              </AssistantRow>
            </>
          )}
          <div ref={bottom} />
        </div>
      </div>

      <form onSubmit={ask} className="shrink-0 px-4 pb-3 pt-1 sm:px-6">
        <div className="mx-auto max-w-3xl">
          {error && (
            <p role="alert" className={notice.error + " mb-2 text-xs"}>
              {error}
            </p>
          )}
          <div className="flex items-end gap-2 rounded-2xl border border-line-strong bg-surface p-2 pl-4 shadow-sm transition-shadow focus-within:border-accent focus-within:ring-3 focus-within:ring-accent/20">
            <label htmlFor="question" className="sr-only">
              Your question
            </label>
            <textarea
              id="question"
              ref={box}
              rows={1}
              maxLength={2000}
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={onKeyDown}
              placeholder={hasReadyDocument ? "Ask about your documents" : "Upload a document first"}
              className="max-h-40 min-h-9 flex-1 resize-none bg-transparent py-2 text-sm leading-5 text-ink outline-none placeholder:text-ink-3"
            />
            <button
              type="submit"
              aria-label="Ask"
              disabled={asking !== null || question.trim() === ""}
              className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent text-on-accent shadow-sm outline-none transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40"
            >
              {asking !== null ? <Spinner size={16} /> : <ArrowUpIcon size={18} strokeWidth={2.2} />}
            </button>
          </div>
          <p className="mt-2 text-center text-[11px] text-ink-3">
            Answers come only from your documents.
            <span className="hidden sm:inline"> Press Enter to send, Shift + Enter for a new line.</span>
          </p>
        </div>
      </form>
    </section>
  );
}
