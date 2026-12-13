export default function BrandMark({ size = 28, variant = "badge", className = "" }) {
  const isBare = variant === "bare";
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="eduledger-crest-bg" x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0f766e" />
          <stop offset="100%" stopColor="#0f172a" />
        </linearGradient>
        <linearGradient id="eduledger-mint-stroke" x1="16" y1="16" x2="48" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#99f6e4" />
          <stop offset="100%" stopColor="#2dd4bf" />
        </linearGradient>
      </defs>
      {!isBare && (
        <rect x="2" y="2" width="60" height="60" rx="15" fill="url(#eduledger-crest-bg)" stroke="#14b8a6" strokeOpacity="0.38" strokeWidth="2" />
      )}
      {/* Academic ledger shield frame */}
      <path
        d="M32 12L49 18.5V31.5C49 41.8 41.8 49.8 32 53C22.2 49.8 15 41.8 15 31.5V18.5L32 12Z"
        fill="#ffffff"
        fillOpacity="0.08"
        stroke="url(#eduledger-mint-stroke)"
        strokeWidth="2.8"
        strokeLinejoin="round"
      />
      {/* Open ledger spine + ruled lines */}
      <path d="M32 22V44" stroke="#99f6e4" strokeOpacity="0.7" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M21 26.5L32 23L43 26.5" stroke="#ffffff" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M21.5 33L28.5 30.8" stroke="#ccfbf1" strokeWidth="2.3" strokeLinecap="round" />
      <path d="M21.5 38.5L28.5 36.3" stroke="#ccfbf1" strokeWidth="2.3" strokeLinecap="round" />
      {/* Verified ledger checkmark on right folio */}
      <path d="M35.5 35L38.8 38.2L44.2 31.5" stroke="#5eead4" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
