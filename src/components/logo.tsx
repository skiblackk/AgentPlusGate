import { cn } from '@/lib/cn';

/**
 * AgentPlus Gate mark: a gate/archway with a light beam through it,
 * drawn as inline SVG so it survives the sandboxed preview and offline use.
 */
export function GateMark({ className, size = 32 }: { className?: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      <defs>
        <linearGradient id="gate-g1" x1="4" y1="36" x2="36" y2="4" gradientUnits="userSpaceOnUse">
          <stop stopColor="#1F6FEB" />
          <stop offset="1" stopColor="#22D3EE" />
        </linearGradient>
      </defs>
      <rect x="1.25" y="1.25" width="37.5" height="37.5" rx="11" fill="#07101F" />
      <rect
        x="1.25"
        y="1.25"
        width="37.5"
        height="37.5"
        rx="11"
        stroke="url(#gate-g1)"
        strokeOpacity="0.55"
        strokeWidth="1.2"
      />
      {/* archway */}
      <path
        d="M12 29V17.5a8 8 0 0 1 16 0V29"
        stroke="url(#gate-g1)"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      {/* light beam through the gate */}
      <path d="M20 13.5v6.5" stroke="#66E4F5" strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="20" cy="24.5" r="2.1" fill="#22D3EE" />
      <path d="M20 26.6v2.9" stroke="#22D3EE" strokeWidth="1.6" strokeLinecap="round" opacity="0.7" />
    </svg>
  );
}

export function Logo({
  size = 32,
  className,
  showText = true,
}: {
  size?: number;
  className?: string;
  showText?: boolean;
}) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <GateMark size={size} />
      {showText && (
        <span className="flex flex-col leading-none">
          <span className="text-[15px] font-semibold tracking-tight text-white">
            AgentPlus <span className="text-cyan-300">Gate</span>
          </span>
          <span className="mt-0.5 text-[10px] font-medium uppercase tracking-[0.18em] text-slate-500">
            Connect to home
          </span>
        </span>
      )}
    </span>
  );
}
