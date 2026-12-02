import React from 'react';
import { Download, Search, X } from 'lucide-react';

/**
 * Bar di atas heatmap ruang — dipakai bersama oleh halaman Ketersediaan Ruang & Utilisasi Ruang
 * agar ukuran dan tata letaknya seragam:
 * [ toggle hari (memanjang, tanggal dd-mm-yyyy) ] [ pencarian | tombol unduh | aksi tambahan ]
 * Filter gedung hanya tampil bila `buildingOptions` & `onBuildingChange` diberikan.
 */
export interface RoomScheduleToolbarProps {
  days: string[];
  selectedDay: string;
  onSelectDay: (day: string) => void;
  /** Tanggal dd-mm-yyyy per hari, ditampilkan di bawah nama hari */
  dayDates: Record<string, string>;

  buildingOptions?: string[]; // termasuk 'Semua'
  building?: string;
  onBuildingChange?: (value: string) => void;

  searchQuery: string;
  onSearchChange: (value: string) => void;

  download: {
    label: string;
    busyLabel?: string;
    busy?: boolean;
    disabled?: boolean;
    title?: string;
    onClick: () => void;
  };

  /** Tombol tambahan di kanan tombol unduh (mis. "Cari Ruang Kosong") */
  extraActions?: React.ReactNode;
}

export const RoomScheduleToolbar: React.FC<RoomScheduleToolbarProps> = ({
  days,
  selectedDay,
  onSelectDay,
  dayDates,
  buildingOptions,
  building,
  onBuildingChange,
  searchQuery,
  onSearchChange,
  download,
  extraActions,
}) => (
  <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-xs flex flex-col lg:flex-row lg:items-center gap-3">
    {/* Toggle hari: memanjang mengisi sisa ruang */}
    <div
      className="flex-1 min-w-0 grid gap-1 bg-slate-100 p-1 rounded-lg"
      style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
      role="group"
      aria-label="Pilih hari"
    >
      {days.map((day) => {
        const isSelected = selectedDay === day;
        return (
          <button
            key={day}
            type="button"
            onClick={() => onSelectDay(day)}
            aria-pressed={isSelected}
            className={`w-full px-2 py-1.5 rounded-md text-xs font-bold text-center transition-all ${
              isSelected ? 'bg-[#082c78] text-white shadow-xs' : 'text-slate-600 hover:text-slate-900 hover:bg-white'
            }`}
          >
            {day}
            <span className={`block text-[10px] font-medium tabular-nums ${isSelected ? 'text-blue-100' : 'text-slate-400'}`}>
              {dayDates[day]}
            </span>
          </button>
        );
      })}
    </div>

    {/* Filter gedung, pencarian, unduh, aksi tambahan.
        Lebar bagian kanan dibuat tetap (34rem) di semua halaman, kolom pencarian mengisi sisanya,
        sehingga panjang toggle hari sama di Ketersediaan Ruang & Utilisasi Ruang. */}
    <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 lg:ml-auto shrink-0 lg:w-[34rem]">
      {buildingOptions && onBuildingChange && (
        <select
          value={building}
          onChange={(e) => onBuildingChange(e.target.value)}
          aria-label="Filter gedung"
          className="h-9 text-xs font-medium border border-slate-200 rounded-lg px-2.5 text-slate-700 bg-white focus:outline-none focus:border-blue-500"
        >
          {buildingOptions.map((b) => (
            <option key={b} value={b}>
              {b === 'Semua' ? 'Semua Gedung' : b}
            </option>
          ))}
        </select>
      )}

      <div className="relative flex-1 min-w-[12rem]">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Cari kode, nama ruang, gedung..."
          aria-label="Cari ruang"
          className="h-9 w-full text-xs border border-slate-200 rounded-lg pl-8 pr-7 text-slate-700 bg-white focus:outline-none focus:border-blue-500"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => onSearchChange('')}
            title="Hapus pencarian"
            aria-label="Hapus pencarian"
            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <button
        type="button"
        onClick={download.onClick}
        disabled={download.disabled || download.busy}
        title={download.title}
        className="h-9 flex items-center gap-1.5 px-3 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
      >
        <Download className="w-3.5 h-3.5 text-slate-500" />
        <span>{download.busy ? download.busyLabel || 'Mengunduh...' : download.label}</span>
      </button>

      {extraActions}
    </div>
  </div>
);
