/** The product mark: a page with a tick, for "answers checked against your documents". */
export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="9" fill="#0f766e" />
      <path d="M11.5 7H18l5.5 5.5V23a2 2 0 0 1-2 2h-10a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z" fill="#ffffff" />
      <path d="M18 7v3.5a2 2 0 0 0 2 2h3.5z" fill="#a7dbd3" />
      <path d="m12.9 18.4 2.5 2.5 4.6-5" fill="none" stroke="#0f766e" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Logo({ size = 28, className = "" }: { size?: number; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <LogoMark size={size} />
      <span className="text-[17px] font-semibold tracking-tight">DocChat</span>
    </span>
  );
}
