interface LogoProps {
  size?: number;
  className?: string;
}

export default function Logo({ size = 72, className }: LogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 128 128"
      fill="none"
      width={size}
      height={size}
      className={className}
    >
      {/* Background circle */}
      <circle cx="64" cy="64" r="60" fill="#1a1a2e" />

      {/* Outer ring (gauge track) */}
      <circle cx="64" cy="64" r="48" stroke="#2d2d44" strokeWidth="8" fill="none" />

      {/* Gauge fill (evaluation progress) */}
      <circle
        cx="64"
        cy="64"
        r="48"
        stroke="url(#logo-gradient)"
        strokeWidth="8"
        fill="none"
        strokeLinecap="round"
        strokeDasharray="226 301"
        transform="rotate(-90 64 64)"
      />

      {/* Center icon: three horizontal lines with checkmarks (test results) */}
      <g strokeLinecap="round" strokeLinejoin="round">
        {/* Line 1 with check */}
        <line x1="40" y1="52" x2="68" y2="52" stroke="#e8e8e8" strokeWidth="6" />
        <path d="M76 48 L82 54 L92 42" stroke="#4ade80" strokeWidth="4" fill="none" />

        {/* Line 2 with check */}
        <line x1="40" y1="68" x2="68" y2="68" stroke="#e8e8e8" strokeWidth="6" />
        <path d="M76 64 L82 70 L92 58" stroke="#4ade80" strokeWidth="4" fill="none" />

        {/* Line 3 with check */}
        <line x1="40" y1="84" x2="68" y2="84" stroke="#e8e8e8" strokeWidth="6" />
        <path d="M76 80 L82 86 L92 74" stroke="#4ade80" strokeWidth="4" fill="none" />
      </g>

      {/* Gradient definition */}
      <defs>
        <linearGradient id="logo-gradient" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#6366f1" />
          <stop offset="100%" stopColor="#4ade80" />
        </linearGradient>
      </defs>
    </svg>
  );
}
