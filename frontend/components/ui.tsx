import React, { useEffect } from 'react';
import { X, AlertCircle, CheckCircle2 } from 'lucide-react';
import type { LeaderboardEntry } from '../types.ts';

const AVATAR_TONES = [
  'bg-blue-600 text-white',
  'bg-sky-600 text-white',
  'bg-indigo-600 text-white',
  'bg-cyan-700 text-white',
  'bg-slate-700 text-white',
  'bg-blue-800 text-white',
];

export function getInitials(name: string): string {
  const parts = (name || '?').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function Avatar({
  name,
  size = 'md',
  className = '',
}: {
  name: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) % AVATAR_TONES.length;
  }
  const tone = AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length];
  const sizeClass =
    size === 'sm'
      ? 'w-8 h-8 text-xs'
      : size === 'lg'
        ? 'w-12 h-12 text-base'
        : size === 'xl'
          ? 'w-16 h-16 text-lg'
          : 'w-9 h-9 text-xs';

  return (
    <div
      className={`${sizeClass} ${tone} rounded-full inline-flex items-center justify-center font-semibold shrink-0 select-none ${className}`}
      aria-hidden="true"
    >
      {getInitials(name)}
    </div>
  );
}

export function AttendanceRing({
  percentage,
  size = 168,
  strokeWidth = 14,
  threshold = 75,
  label = 'Overall',
  sublabel,
}: {
  percentage: number;
  size?: number;
  strokeWidth?: number;
  threshold?: number;
  label?: string;
  sublabel?: string;
}) {
  const clamped = Math.max(0, Math.min(100, percentage));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;
  const below = clamped < threshold;
  const strokeColor = below ? '#DC2626' : '#2563EB';

  return (
    <div className="relative inline-flex items-center justify-center shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" role="img" aria-label={`${label} attendance ${clamped}%`}>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          className="stroke-slate-200 dark:stroke-slate-800"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          style={{ transition: 'stroke-dashoffset 450ms cubic-bezier(0.16, 1, 0.3, 1)' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-3">
        <span className={`font-mono font-semibold tabular-nums text-3xl tracking-tight ${below ? 'text-red-600 dark:text-red-400' : 'text-slate-900 dark:text-white'}`}>
          {clamped.toFixed(1)}%
        </span>
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400 mt-0.5">{label}</span>
        {sublabel && <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">{sublabel}</span>}
      </div>
    </div>
  );
}

export function Podium({
  entries,
  highlightStudentId,
}: {
  entries: LeaderboardEntry[];
  highlightStudentId?: number;
}) {
  const top3 = entries.slice(0, 3);
  if (top3.length === 0) return null;

  // Arrange 2nd, 1st, 3rd for classic podium visual hierarchy
  const slots = [
    top3[1] ? { entry: top3[1], place: 2, heightClass: 'h-24', barClass: 'bg-slate-200 dark:bg-slate-800' } : null,
    top3[0] ? { entry: top3[0], place: 1, heightClass: 'h-32', barClass: 'bg-blue-600 text-white' } : null,
    top3[2] ? { entry: top3[2], place: 3, heightClass: 'h-20', barClass: 'bg-sky-100 dark:bg-slate-800/80' } : null,
  ].filter(Boolean) as { entry: LeaderboardEntry; place: number; heightClass: string; barClass: string }[];

  return (
    <div className="grid grid-cols-3 gap-2 sm:gap-4 items-end pt-4 pb-2">
      {slots.map(({ entry, place, heightClass, barClass }) => {
        const isMe = entry.studentId === highlightStudentId;
        return (
          <div key={entry.studentId} className="flex flex-col items-center text-center min-w-0">
            <Avatar name={entry.fullName} size={place === 1 ? 'lg' : 'md'} className="mb-2" />
            <p className={`text-xs sm:text-sm font-semibold truncate max-w-full ${isMe ? 'text-blue-600 dark:text-blue-400' : 'text-slate-900 dark:text-slate-100'}`}>
              {entry.fullName}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate max-w-full">
              {entry.rollNumber} · {entry.attended}/{entry.held}
            </p>
            <div className={`w-full mt-2 rounded-t-lg flex flex-col items-center justify-center px-1 ${heightClass} ${barClass} border border-slate-200/60 dark:border-slate-700/60 border-b-0`}>
              <span className={`font-mono text-lg sm:text-xl font-semibold tabular-nums ${place === 1 ? 'text-white' : 'text-slate-900 dark:text-slate-100'}`}>
                #{place}
              </span>
              <span className={`font-mono text-xs sm:text-sm tabular-nums font-medium ${place === 1 ? 'text-blue-100' : 'text-slate-600 dark:text-slate-300'}`}>
                {entry.percentage.toFixed(1)}%
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function Toast({
  message,
  type = 'success',
  onClose,
}: {
  message: string;
  type?: 'success' | 'error';
  onClose: () => void;
}) {
  useEffect(() => {
    const t = setTimeout(onClose, 4500);
    return () => clearTimeout(t);
  }, [message, onClose]);

  return (
    <div
      role={type === 'error' ? 'alert' : 'status'}
      className={`fixed bottom-20 md:bottom-6 right-4 left-4 md:left-auto md:max-w-md z-50 flex items-start gap-3 px-4 py-3 rounded-lg border shadow-lg text-sm font-medium ${
        type === 'error'
          ? 'bg-white dark:bg-slate-900 border-red-300 dark:border-red-800 text-red-700 dark:text-red-300'
          : 'bg-white dark:bg-slate-900 border-blue-200 dark:border-blue-800 text-slate-900 dark:text-slate-100'
      }`}
    >
      {type === 'error' ? (
        <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
      ) : (
        <CheckCircle2 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
      )}
      <span className="flex-1">{message}</span>
      <button
        type="button"
        onClick={onClose}
        className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0"
        aria-label="Dismiss notification"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className={`w-full ${maxWidth} max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white truncate">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-white dark:hover:bg-slate-800"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto flex-1">{children}</div>
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="text-center py-10 px-4">
      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
      <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function SectionCard({
  title,
  subtitle,
  action,
  children,
  className = '',
}: {
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 ${className}`}
    >
      {(title || action) && (
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div className="min-w-0">
            {title && <h2 className="text-base font-semibold text-slate-900 dark:text-white">{title}</h2>}
            {subtitle && <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function formatBytes(bytes: number | null): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatRoleLabel(role: string): string {
  if (role === 'student') return 'Student';
  if (role === 'teacher') return 'Teacher';
  if (role === 'admin') return 'Administrator';
  return role;
}
