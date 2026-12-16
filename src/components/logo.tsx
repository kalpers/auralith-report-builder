/** The name mark: rising bars joined by a line, in the family's rounded square. */
export function LogoGlyph({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden focusable="false">
      <rect width="32" height="32" rx="7" fill="var(--color-accent)" />
      <g fill="none" stroke="var(--color-on-accent)" strokeLinecap="round" strokeLinejoin="round">
        <path d="M9 24v-4M16 24v-8M23 24V13" strokeWidth="3" />
        <path d="M8 14l7-5 8-2" strokeWidth="1.6" />
      </g>
    </svg>
  );
}
