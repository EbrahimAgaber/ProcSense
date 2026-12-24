import React from 'react';

interface BrandMarkProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_MAP = {
  sm: 'h-6 w-6',
  md: 'h-7 w-7',
  lg: 'h-11 w-11',
} as const;

/**
 * Process Workbench Emblem ("ProcessLoop Mark")
 * Unified geometric SVG mark combining an ISA-5.1 reactor silhouette,
 * calibrated step-response inflection curve, and closed-loop sensor node.
 */
export const BrandMark: React.FC<BrandMarkProps> = ({ size = 'md', className = '' }) => (
  <svg
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={`shrink-0 ${SIZE_MAP[size]} ${className}`}
  >
    <rect width="64" height="64" rx="14" fill="#0F172A" />
    <rect x="2.5" y="2.5" width="59" height="59" rx="11.5" stroke="#1E293B" strokeWidth="1.5" />
    <path
      d="M18 22C18 17.5817 21.5817 14 26 14H34C38.4183 14 42 17.5817 42 22V41C42 45.4183 38.4183 49 34 49H26C21.5817 49 18 45.4183 18 41V22Z"
      stroke="#F1F5F9"
      strokeWidth="3"
    />
    <path
      d="M22 36.5C25 36.5 26.5 29 30 29C33.5 29 35 34 38 25"
      stroke="#3B82F6"
      strokeWidth="3.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M42 25H48C49.6569 25 51 26.3431 51 28V39C51 40.6569 49.6569 42 48 42H42"
      stroke="#93C5FD"
      strokeWidth="2.5"
      strokeLinecap="round"
    />
    <circle cx="51" cy="33.5" r="4.5" fill="#2563EB" stroke="#0F172A" strokeWidth="2" />
    <path d="M11 31.5H18" stroke="#94A3B8" strokeWidth="3" strokeLinecap="round" />
  </svg>
);

export const BrandLockup: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div className={`flex items-center gap-2.5 whitespace-nowrap shrink-0 ${className}`}>
    <BrandMark size="md" />
    <span className="font-display text-[15px] font-bold tracking-[-0.02em] text-piw-ink">
      Process Workbench
    </span>
  </div>
);
