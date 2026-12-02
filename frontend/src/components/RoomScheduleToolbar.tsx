import React from 'react';
import { Download, Search, X } from 'lucide-react';

/**
 * Bar di atas heatmap ruang — dipakai bersama oleh halaman Ketersediaan Ruang & Utilisasi Ruang
 * agar ukuran dan tata letaknya seragam, dalam satu baris:
 * [ pemilih tanggal (minggu + hari) ] [ pencarian | tombol unduh | aksi tambahan ]
 * Filter gedung hanya tampil bila `buildingOptions` & `onBuildingChange` diberikan.
 */
export interface RoomScheduleToolbarProps {
  /** Pemilih tanggal di sisi kiri (mis. pemilih minggu + dropdown hari) */
  dateSelector: React.ReactNode;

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
  dateSelector,
  buildingOptions,
  building,
  onBuildingChange,
  searchQuery,
  onSearchChange,
  download,
  extraActions,
}) => (
  <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-xs flex flex-col lg:flex-row lg:items-center gap-2">
    {/* Pemilih tanggal di kiri (ukuran tetap), sisanya mengisi ruang */}
    <div className="flex items-center gap-2 shrink-0">{dateSelector}</div>

    {/* Filter gedung, pencarian, unduh, aksi tambahan */}
    <div className="flex items-center gap-2 flex-1 min-w-0">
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

      <div className="relative flex-1 min-w-[6rem]">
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
