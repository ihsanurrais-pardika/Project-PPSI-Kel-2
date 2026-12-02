import React from 'react';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import { addDaysIso, formatDdMmYyyy, type MingguKuliah } from '../utils/weekDates';

/**
 * Pemilih minggu perkuliahan: [‹] [Minggu ke-N · 30 Nov – 4 Des ▾] [›]
 * Dipakai bersama oleh halaman Jadwal dan Ketersediaan Ruang.
 */
export const WeekPicker: React.FC<{
  weekStart: string;
  weeks: MingguKuliah[];
  onChange: (weekStart: string) => void;
  /** 'md' = tinggi 36px, menyamai bar Ketersediaan Ruang */
  size?: 'sm' | 'md';
}> = ({ weekStart, weeks, onChange, size = 'sm' }) => {
  const h = size === 'md' ? 'h-9' : 'h-8';
  const lebar = size === 'md' ? 'w-9' : 'w-8';
  const index = weeks.findIndex((w) => w.start === weekStart);
  const rangeLabel = `${formatDdMmYyyy(weekStart)} – ${formatDdMmYyyy(addDaysIso(weekStart, 4))}`;
  const navClass =
    `${h} ${lebar} flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed shrink-0`;

  return (
    <div className="flex items-center gap-1 shrink-0">
      <button
        type="button"
        onClick={() => onChange(addDaysIso(weekStart, -7))}
        disabled={weeks.length > 0 && index <= 0}
        className={navClass}
        aria-label="Minggu sebelumnya"
        title="Minggu sebelumnya"
      >
        <ChevronLeft className="w-4 h-4" />
      </button>
      {weeks.length > 0 ? (
        <div className="relative">
          <Calendar className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-blue-600 pointer-events-none" />
          <select
            value={index >= 0 ? weekStart : ''}
            onChange={(e) => onChange(e.target.value)}
            aria-label="Pilih minggu perkuliahan"
            className={`${h} pl-8 pr-8 whitespace-nowrap text-xs font-semibold border border-slate-200 rounded-lg bg-white text-slate-800 focus:outline-none focus:border-blue-500 cursor-pointer tabular-nums`}
          >
            {index < 0 && <option value="">{rangeLabel}</option>}
            {weeks.map((w) => (
              <option key={w.start} value={w.start}>
                {w.label}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <span className={`${h} px-3 flex items-center whitespace-nowrap text-xs font-semibold text-slate-700 border border-slate-200 rounded-lg tabular-nums`}>
          {rangeLabel}
        </span>
      )}
      <button
        type="button"
        onClick={() => onChange(addDaysIso(weekStart, 7))}
        disabled={weeks.length > 0 && index >= weeks.length - 1}
        className={navClass}
        aria-label="Minggu berikutnya"
        title="Minggu berikutnya"
      >
        <ChevronRight className="w-4 h-4" />
      </button>
    </div>
  );
};
