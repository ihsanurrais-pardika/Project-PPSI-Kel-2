import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useApp } from '../context/AppContext';
import { apiService, RoomUtilizationResponse, type AvailableRoomByDay } from '../services/api';
import { matchesRoomSearch } from '../utils/roomSearch';
import { RoomScheduleToolbar } from '../components/RoomScheduleToolbar';
import {
  buildSemesterWeeks,
  dayNameOf,
  formatDdMmYyyy,
  HARI_KERJA,
  isBeforeToday,
  mondayOf,
  todayIso,
  weekDateMappingFrom,
  type HariKerja,
  type MingguKuliah,
} from '../utils/weekDates';
import { WeekPicker } from '../components/WeekPicker';
import {
  Grid3X3,
  CheckCircle2,
  Layers,
  BarChart3,
  Search,
  RefreshCw,
  Building2,
  AlertTriangle,
  BookOpen,
  X,
} from 'lucide-react';

// ─── Types ───────────────────────────────────────────────────────────────────
type SlotType = 'occupied' | 'free' | 'break' | 'overload' | 'maintenance';

interface SlotData {
  type: SlotType;
  /** ID kelas & jam slot dari API (untuk menghitung rentang jam kuliah sebenarnya) */
  classId?: string;
  startTime?: string;
  endTime?: string;
  /** Jam mulai & selesai kuliah sebenarnya (dari jadwal di database) */
  classStart?: string;
  classEnd?: string;
  code?: string;
  name?: string;
  classLabel?: string;
  lecturer?: string;
  lecturers?: string[];
  dept?: 'SI' | 'IF' | 'TK';
  capacity?: number;
  enrolled?: number;
  unit?: string; // 'Mahasiswa' | 'PC' | 'Meja'
}

interface RoomRow {
  id: string;
  /** Kode ruang di database (kolom kode_ruang, mis. "G-1.1") — dipakai untuk pencarian */
  code: string;
  name: string;
  fullName: string;
  /** Nilai asli kolom nama_ruang di database (mis. "1.2") */
  rawName?: string;
  type: 'Teori' | 'Lab Software' | 'Lab Hardware';
  building: string;
  floor: number;
  capacity: number;
  unit: string;
  utilPct: number;
  accentColor: string;
  isOverload?: boolean;
  slots: SlotData[]; // indices 0-7: 07:30, 08:30, 09:30, 10:30, 11:30, [12:30 BREAK], 13:30, 14:30
}


// Jam kuliah "mulai – selesai"; bila tidak tersedia, pakai jam kolom sebagai cadangan
const classTimeLabel = (slot: SlotData, fallback: string) =>
  slot.classStart && slot.classEnd ? `${slot.classStart} – ${slot.classEnd}` : fallback;

// ─── Time columns (aligned with backend SLOT_TIMES) ──────────────────────────
const TIME_COLS = [
  { time: '07:30', label: '07:30' },
  { time: '09:10', label: '09:10' },
  { time: '10:00', label: '10:00' },
  { time: '11:10', label: '11:10' },
  { time: '12:30', label: '12:30', isBreak: true },
  { time: '13:30', label: '13:30' },
  { time: '16:00', label: '16:00' },
];


export const UtilisasiHeatmapPage: React.FC = () => {
  const {
    showToast,
  } = useApp();

  // Data ruang selalu dari database (tanpa data contoh)
  const [rooms, setRooms] = useState<RoomRow[]>([]);
  // Hari awal = hari ini (Sabtu/Minggu -> Senin)
  const [selectedDay, setSelectedDay] = useState<string>(() => {
    const today = dayNameOf(todayIso());
    return (HARI_KERJA as string[]).includes(today) ? today : 'Senin';
  });
  const [filterType, setFilterType] = useState<string>('Semua');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedRoomDetail, setSelectedRoomDetail] = useState<RoomRow | null>(null);

  // Tooltip state on hover
  const [tooltip, setTooltip] = useState<{
    roomName: string;
    col: string;
    slot: SlotData;
    x: number;
    y: number;
  } | null>(null);

  // Selected items for Modals
  const [selectedOccupiedSlot, setSelectedOccupiedSlot] = useState<{
    room: RoomRow;
    colTime: string;
    slot: SlotData;
  } | null>(null);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);

  // Kelas yang melebihi kapasitas ruang (data nyata dari slot yang diklik)
  const [overloadInfo, setOverloadInfo] = useState<{
    room: RoomRow;
    slot: SlotData;
    startTime: string;
    endTime: string;
  } | null>(null);
  const [overloadAlternatives, setOverloadAlternatives] = useState<AvailableRoomByDay[] | null>(null);
  const [overloadAltError, setOverloadAltError] = useState<string | null>(null);

  const days = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat'];
  // Minggu perkuliahan terpilih (default: minggu ini) & tanggal Senin–Jumat-nya
  const [weekStart, setWeekStart] = useState<string>(() => mondayOf(todayIso()));
  const weekDates = React.useMemo(() => weekDateMappingFrom(weekStart), [weekStart]);
  // Data utilisasi memakai jadwal nyata pada tanggal hari terpilih (rutin + pertemuan pengganti)
  const selectedDate = weekDates[selectedDay as HariKerja]?.dateStr;
  const isPastDate = isBeforeToday(selectedDate);

  // Daftar minggu perkuliahan dari semester aktif di database
  const [semesterWeeks, setSemesterWeeks] = useState<MingguKuliah[]>([]);
  useEffect(() => {
    apiService
      .getSemesterAktif()
      .then((res) =>
        // Sampai pertemuan terakhir seluruh jadwal, bukan tgl_selesai semester
        // (minggu setelah pertemuan ke-16 selalu kosong)
        setSemesterWeeks(
          res.semester
            ? buildSemesterWeeks(
                res.semester.tgl_mulai,
                res.semester.tgl_pertemuan_terakhir || res.semester.tgl_selesai
              )
            : []
        )
      )
      .catch(() => setSemesterWeeks([]));
  }, []);
  // Minggu terpilih dijaga tetap di dalam masa semester
  useEffect(() => {
    if (!semesterWeeks.length) return;
    const first = semesterWeeks[0].start;
    const last = semesterWeeks[semesterWeeks.length - 1].start;
    if (weekStart < first) setWeekStart(first);
    else if (weekStart > last) setWeekStart(last);
  }, [semesterWeeks, weekStart]);

  // ── API Integration (UC-16: Real-time + Auto-refresh + Error Fallback) ──
  const [apiData, setApiData] = useState<RoomUtilizationResponse | null>(null);
  const [isLoadingApi, setIsLoadingApi] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);

  const mapApiToRoomRows = useCallback((data: RoomUtilizationResponse): RoomRow[] => {
    if (!data.rooms || data.rooms.length === 0) return [];

    const accentColors = [
      'bg-blue-600', 'bg-indigo-500', 'bg-teal-500', 'bg-cyan-500',
      'bg-purple-600', 'bg-rose-600', 'bg-emerald-500', 'bg-amber-500',
    ];

    return data.rooms.map((r, idx) => {
      // Map slots from API ke format TIME_COLS (8 kolom per hari)
      const mappedSlots: SlotData[] = TIME_COLS.map((col) => {
        if (col.isBreak) return { type: 'break' as SlotType };

        // Cari slot API yang cocok dengan jam kolom ini
        const apiSlot = r.slots.find(
          (s) => s.start_time === col.time || s.time_label.startsWith(col.time)
        );

        if (!apiSlot || apiSlot.status === 'free') {
          return { type: 'free' as SlotType };
        }

        return {
          type: apiSlot.status === 'overload' ? 'overload' as SlotType : 'occupied' as SlotType,
          classId: apiSlot.class_id,
          startTime: apiSlot.start_time,
          endTime: apiSlot.end_time,
          classStart: apiSlot.class_start_time,
          classEnd: apiSlot.class_end_time,
          code: apiSlot.course_code || '',
          name: apiSlot.course_name || '',
          classLabel: apiSlot.class_label || '',
          lecturer: apiSlot.lecturer_name || '',
          lecturers: apiSlot.lecturer_names || [],
          dept: (apiSlot.department || 'FTI') as 'SI' | 'IF' | 'TK',
          capacity: apiSlot.capacity || r.capacity,
          enrolled: apiSlot.enrolled_count || 0,
          unit: r.room_type?.includes('Lab') ? 'PC' : 'Mahasiswa',
        };
      });

      const roomType: 'Teori' | 'Lab Software' | 'Lab Hardware' =
        r.room_type === 'Lab Software' ? 'Lab Software' :
        r.room_type === 'Lab Hardware' ? 'Lab Hardware' : 'Teori';

      // Nama tampilan disamakan dengan halaman Inventaris: "Ruang {gedung} {nama_ruang}" (dari database)
      const gedungCode = (r.building || '').replace(/^Gedung\s+/i, '').trim();
      const displayName = r.room_name
        ? `Ruang ${gedungCode ? `${gedungCode} ` : ''}${r.room_name}`
        : r.room_code;

      return {
        id: r.room_id || r.room_code,
        code: r.room_code,
        name: displayName,
        fullName: displayName,
        rawName: r.room_name,
        type: roomType,
        building: r.building,
        floor: r.floor,
        capacity: r.capacity,
        unit: roomType.includes('Lab') ? 'PC' : 'Mahasiswa',
        utilPct: Math.round(r.utilization_percentage),
        accentColor: r.is_overload ? 'bg-rose-600' : accentColors[idx % accentColors.length],
        isOverload: r.is_overload,
        slots: mappedSlots,
      };
    });
  }, []);

  // Status muat terakhir: bila gagal, pemeriksaan berikutnya mencoba memuat ulang
  const lastFetchFailedRef = useRef(false);
  // Nomor permintaan terakhir: jawaban permintaan lama (mis. minggu sebelum
  // pemilih minggu menyesuaikan diri) diabaikan agar tidak menimpa data terbaru
  const latestRequestRef = useRef(0);

  const fetchUtilization = useCallback(async (isSilent = false) => {
    const requestId = ++latestRequestRef.current;
    const isStale = () => requestId !== latestRequestRef.current;
    if (!isSilent) setIsLoadingApi(true);
    try {
      const data = await apiService.getRoomUtilization({
        day: selectedDay,
        tanggal: selectedDate,
      });
      if (isStale()) return;
      setApiData(data);
      const mapped = mapApiToRoomRows(data);
      setRooms(mapped);
      setApiError(null);
      lastFetchFailedRef.current = false;
      setLastUpdatedAt(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    } catch {
      if (isStale()) return;
      // UC-16 EF-1: Pertahankan tampilan terakhir & tampilkan pesan galat
      lastFetchFailedRef.current = true;
      setApiError('Gagal mengambil data utilisasi terbaru dari server. Menampilkan data terakhir dan mencoba ulang otomatis.');
    } finally {
      // Indikator muat dimatikan oleh permintaan terbaru saja
      if (!isStale()) setIsLoadingApi(false);
    }
  }, [selectedDay, selectedDate, mapApiToRoomRows]);

  // Muat data saat halaman dibuka atau hari berganti
  useEffect(() => {
    fetchUtilization(false);
  }, [fetchUtilization]);

  // UC-16 AF-3: Auto-sync hanya saat data di database berubah.
  // Tiap 30 detik cukup memeriksa penanda perubahan (ringan); data lengkap dimuat ulang
  // hanya jika penandanya berbeda dari sebelumnya, atau jika pemuatan terakhir gagal.
  const fingerprintRef = useRef<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    const checkForChanges = async () => {
      try {
        const fp = await apiService.getUtilizationFingerprint();
        if (cancelled) return;
        const changed = fingerprintRef.current !== null && fp !== fingerprintRef.current;
        fingerprintRef.current = fp;
        if (changed || lastFetchFailedRef.current) fetchUtilization(true);
      } catch {
        // Server belum bisa dihubungi; coba lagi pada pemeriksaan berikutnya
      }
    };
    void checkForChanges();
    const timer = setInterval(() => void checkForChanges(), 30000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [fetchUtilization]);

  const [isDownloadingReport, setIsDownloadingReport] = useState(false);
  const handleDownloadReport = async () => {
    if (isDownloadingReport) return;
    setIsDownloadingReport(true);
    try {
      const filename = await apiService.exportUtilizationPdf({ day: selectedDay, tanggal: selectedDate });
      showToast(`Laporan utilisasi ${selectedDay} ${formatDdMmYyyy(selectedDate)} berhasil diunduh (${filename}).`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal mengunduh laporan utilisasi.', 'error');
    } finally {
      setIsDownloadingReport(false);
    }
  };

  // Filtering UC-16 AF-1 (Hari, Tipe, Pencarian)
  const filteredRooms = rooms.filter((r) => {
    if (filterType === 'Teori' && r.type !== 'Teori') return false;
    if (filterType === 'Lab' && r.type === 'Teori') return false;
    // Pencarian hanya di kode ruang, nama ruang, dan gedung (sama dengan halaman Inventaris)
    if (!matchesRoomSearch(searchQuery, { code: r.code, rawName: r.rawName, building: r.building })) {
      return false;
    }
    return true;
  });

  const totalRooms = apiData?.summary?.total_rooms ?? rooms.length;
  const freeSlotsCount = apiData?.summary?.total_free_slots ?? rooms.reduce((acc, r) => acc + r.slots.filter((s) => s.type === 'free').length, 0);
  const overloadCount = apiData?.summary?.overload_classes_count ?? rooms.filter((r) => r.isOverload).length;
  const avgUtil = apiData?.summary?.average_utilization_percentage != null
    ? Math.round(apiData.summary.average_utilization_percentage)
    : rooms.length > 0
    ? Math.round(rooms.reduce((acc, r) => acc + r.utilPct, 0) / rooms.length)
    : 0;

  // Handle slot click
  // Kelas melebihi kapasitas: tampilkan data kelas sebenarnya + ruang kosong yang cukup besar
  // pada hari & jam yang sama (dari database, sebagai rekomendasi relokasi)
  const openOverload = async (room: RoomRow, slot: SlotData) => {
    const sameClass = room.slots.filter((s) => s.type !== 'free' && s.type !== 'break' && s.classId && s.classId === slot.classId);
    const toMin = (t?: string) => {
      const [h, m] = (t || '0:0').split(':').map(Number);
      return (h || 0) * 60 + (m || 0);
    };
    const starts = sameClass.map((s) => s.startTime).filter(Boolean) as string[];
    const ends = sameClass.map((s) => s.endTime).filter(Boolean) as string[];
    // Utamakan jam kuliah sebenarnya dari database; perkiraan dari slot hanya cadangan
    const startTime = slot.classStart || starts.sort((a, b) => toMin(a) - toMin(b))[0] || slot.startTime || '';
    const endTime = slot.classEnd || ends.sort((a, b) => toMin(b) - toMin(a))[0] || slot.endTime || '';
    setOverloadInfo({ room, slot, startTime, endTime });
    setOverloadAlternatives(null);
    setOverloadAltError(null);
    if (!startTime || !endTime || isBeforeToday(selectedDate)) return;
    try {
      const res = await apiService.findAvailableRoomsByDay({
        tanggal: selectedDate,
        jam_mulai: startTime,
        jam_selesai: endTime,
        min_kapasitas: slot.enrolled || 0,
      });
      setOverloadAlternatives(res.rooms);
    } catch (err) {
      setOverloadAltError(err instanceof Error ? err.message : 'Gagal mencari ruang alternatif.');
    }
  };

  const handleSlotClick = (room: RoomRow, slot: SlotData, colIdx: number) => {
    const col = TIME_COLS[colIdx];

    if (slot.type === 'break') {
      showToast('Slot 12:30 merupakan jeda istirahat, shalat, dan buffer pemeliharaan ruangan.', 'info');
      return;
    }

    // Slot kosong: admin hanya memantau (tidak ada pemesanan dari halaman ini)
    if (slot.type === 'free') return;

    if (slot.type === 'overload') {
      void openOverload(room, slot);
      return;
    }

    // Occupied
    setSelectedOccupiedSlot({ room, colTime: col.time, slot });
    setIsDetailModalOpen(true);
  };


  return (
    <div className="space-y-5 max-w-7xl mx-auto pb-8">
      {/* ── 4 Metric Summary Cards ──────────────────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Total Ruang</span>
            <div className="w-7 h-7 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
              <Layers className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-xl font-bold text-slate-900">{totalRooms}</span>
            <span className="text-xs font-medium text-slate-500">Ruangan</span>
          </div>
        </div>

        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Slot Kosong Siap Pakai</span>
            <div className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <CheckCircle2 className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-xl font-bold text-emerald-700">{freeSlotsCount}</span>
            <span className="text-xs font-medium text-slate-500">Slot</span>
          </div>
        </div>

        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Ruang Overload / Penuh</span>
            <div className="w-7 h-7 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
              <AlertTriangle className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-xl font-bold text-rose-700">{overloadCount}</span>
            <span className="text-xs font-medium text-slate-500">Ruangan</span>
            <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded border ${
              overloadCount > 0
                ? 'text-rose-700 bg-rose-50 border-rose-200'
                : 'text-emerald-700 bg-emerald-50 border-emerald-200'
            }`}>
              {overloadCount > 0 ? 'Butuh Aksi' : 'Aman'}
            </span>
          </div>
        </div>
      </div>

      {/* ── Bar: hari (memanjang) + pencarian, unduh laporan ── */}
      <RoomScheduleToolbar
        dateSelector={
          <>
            <WeekPicker weekStart={weekStart} weeks={semesterWeeks} onChange={setWeekStart} size="md" />
            <select
              value={selectedDay}
              onChange={(e) => setSelectedDay(e.target.value)}
              aria-label="Pilih hari"
              className="h-9 pl-3 pr-8 whitespace-nowrap text-xs font-semibold border border-slate-200 rounded-lg bg-white text-slate-800 focus:outline-none focus:border-blue-500 cursor-pointer tabular-nums"
            >
              {days.map((d) => (
                <option key={d} value={d}>
                  {d}, {weekDates[d as HariKerja].displayDate}
                </option>
              ))}
            </select>
          </>
        }
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        download={{
          label: 'Unduh PDF',
          busy: isDownloadingReport,
          title: `Unduh laporan utilisasi ${selectedDay} ${formatDdMmYyyy(selectedDate)}`,
          onClick: () => void handleDownloadReport(),
        }}
      />

      {/* ── UC-16 EF-1: Error Banner (Pertahankan tampilan terakhir) ───── */}
      {apiError && (
        <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded-xl px-4 py-2.5 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{apiError}</span>
          </div>
          <button
            type="button"
            onClick={() => fetchUtilization(false)}
            className="px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold text-[11px] shrink-0"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {/* ── Utilisasi Ruang FTI (Card Grid ala Wadek 1 + Hover Detail) ── */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold text-[#082c78]">
              <Grid3X3 className="w-4 h-4" />
              <span>Utilisasi Ruang FTI</span>
            </h2>
          </div>
          <div className="flex items-center gap-2">
            {lastUpdatedAt && !isLoadingApi && (
              <span className="text-[10px] font-medium text-slate-400 bg-slate-50 px-2.5 py-1 rounded-full border border-slate-100">
                Auto-sync · {lastUpdatedAt}
              </span>
            )}
            {isLoadingApi && (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-blue-600 bg-blue-50 px-2.5 py-1 rounded-full">
                <RefreshCw className="w-3 h-3 animate-spin" />
                Memuat data...
              </span>
            )}
          </div>
        </div>

        {!apiData ? (
          <div className="rounded-xl border border-dashed border-slate-200 p-10 text-center space-y-2">
            {apiError ? (
              <>
                <AlertTriangle className="w-6 h-6 text-amber-400 mx-auto" />
                <div className="text-xs font-bold text-slate-700">Data utilisasi belum bisa dimuat dari database</div>
                <p className="text-[11px] text-slate-500">
                  Pastikan server backend berjalan. Halaman akan mencoba lagi otomatis, atau tekan Coba Lagi di atas.
                </p>
              </>
            ) : (
              <>
                <RefreshCw className="w-6 h-6 text-slate-300 mx-auto animate-spin" />
                <div className="text-xs font-bold text-slate-700">Memuat data utilisasi dari database...</div>
              </>
            )}
          </div>
        ) : rooms.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 p-10 text-center space-y-2">
            <Search className="w-6 h-6 text-slate-300 mx-auto" />
            <div className="text-xs font-bold text-slate-700">Belum ada ruang terdaftar di database</div>
            <p className="text-[11px] text-slate-500">
              Tambahkan ruang lewat halaman Inventaris &amp; Spek Ruang, lalu data utilisasinya akan muncul di sini.
            </p>
          </div>
        ) : filteredRooms.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 p-10 text-center space-y-2">
            <Search className="w-6 h-6 text-slate-300 mx-auto" />
            <div className="text-xs font-bold text-slate-700">Tidak ada data utilisasi untuk filter yang dipilih</div>
            <p className="text-[11px] text-slate-500">
              Ubah hari atau kata kunci pencarian untuk menampilkan data.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setFilterType('Semua');
              }}
              className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 text-xs font-semibold transition-colors"
            >
              Reset Filter
            </button>
          </div>
        ) : (
          <div className="grid gap-3.5 md:grid-cols-2 xl:grid-cols-3">
            {filteredRooms.map((room) => {
              const activeSlots = room.slots.filter((s) => s.type !== 'break');
              const usedSlots = activeSlots.filter((s) => s.type === 'occupied' || s.type === 'overload').length;
              const totalSlots = activeSlots.length || 6;
              const pct = room.utilPct ?? Math.round((usedSlots / totalSlots) * 100);
              const heatColor =
                pct >= 60
                  ? 'bg-blue-600 text-white'
                  : pct >= 40
                  ? 'bg-blue-400 text-white'
                  : pct >= 20
                  ? 'bg-blue-200 text-blue-900'
                  : pct > 0
                  ? 'bg-blue-100 text-blue-800'
                  : 'bg-slate-100 text-slate-500';
              const barColor =
                pct >= 60
                  ? 'bg-blue-600'
                  : pct >= 40
                  ? 'bg-blue-400'
                  : pct >= 20
                  ? 'bg-blue-300'
                  : 'bg-blue-200';

              return (
                <div key={`card-${room.id}`} className="rounded-xl border border-slate-200/80 p-4 hover:border-blue-300 transition-colors bg-white">
                  <div
                    onClick={() => setSelectedRoomDetail(room)}
                    className="cursor-pointer group"
                    title="Klik untuk melihat detail jadwal pemakaian ruang ini"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-bold text-slate-800 group-hover:text-blue-700 truncate transition-colors">
                        {room.name}
                      </div>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold shrink-0 ${heatColor}`}>
                        {pct}%
                      </span>
                    </div>
                    <div className="mt-1 text-[10px] text-slate-500">
                      {room.type} · Kapasitas {room.capacity} · {room.building} Lt. {room.floor}
                    </div>
                  </div>
                  <div className="mt-2 h-2.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${barColor}`}
                      style={{ width: `${Math.max(pct, 2)}%` }}
                    />
                  </div>

                  {/* Indikator sesi per jam (diperlebar + hover tooltip ala matriks sebelumnya) */}
                  <div className="mt-3 grid grid-cols-6 gap-1.5">
                    {TIME_COLS.filter((c) => !c.isBreak).slice(0, 6).map((col, idx) => {
                      const colIdx = TIME_COLS.findIndex((t) => t.time === col.time);
                      const slot = room.slots[colIdx] || { type: 'free' as SlotType };
                      const isUsed = slot.type === 'occupied' || slot.type === 'overload';
                      const isOver = slot.type === 'overload';
                      return (
                        <div key={`${room.id}-${col.time}-${idx}`} className="text-center">
                          <div className="text-[9px] font-medium text-slate-500 mb-1">{col.label}</div>
                          <button
                            type="button"
                            onClick={() => handleSlotClick(room, slot, colIdx)}
                            onMouseEnter={(e) => {
                              if (!isUsed) return;
                              const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                              setTooltip({
                                roomName: room.name,
                                col: col.time,
                                slot,
                                x: rect.left,
                                y: rect.bottom + 200 > window.innerHeight ? rect.top - 175 : rect.bottom + 8,
                              });
                            }}
                            onMouseLeave={() => setTooltip(null)}
                            className={`w-full h-7 rounded-md transition-all flex items-center justify-center ${
                              isOver
                                ? 'cursor-pointer bg-rose-500 hover:bg-rose-600 text-white shadow-2xs'
                                : isUsed
                                ? 'cursor-pointer bg-blue-500 hover:bg-blue-600 text-white shadow-2xs'
                                : 'cursor-default bg-slate-100 border border-slate-200/80 text-slate-400'
                            }`}
                          >
                            {isUsed && (
                              <span className="text-[9px] font-bold truncate px-0.5">
                                {slot.code?.split('-')[0] || 'MK'}
                              </span>
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 border border-slate-100 px-4 py-2.5 text-[10px] text-slate-600">
          <div className="flex flex-wrap items-center gap-4">
            <span className="font-bold text-slate-800">Keterangan Slot:</span>
            <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-blue-500" />Biru: Terisi Kuliah (Occupied)</span>
            <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-rose-500" />Merah: Overload (Melebihi Kapasitas)</span>
            <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-slate-100 border border-slate-200" />Abu-abu: Kosong (Tersedia)</span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-bold text-slate-800">Tingkat Utilisasi:</span>
            <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-blue-600" />≥ 60%</span>
            <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-blue-400" />40–59%</span>
            <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-blue-200" />20–39%</span>
            <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-slate-200" />0%</span>
          </div>
        </div>
      </section>

      {/* ── Hover Tooltip (Desain Pop-up Detail Jadwal Perkuliahan Admin) ── */}
      {tooltip && tooltip.slot.type !== 'free' && tooltip.slot.type !== 'break' && (
        <div
          className="fixed z-50 w-72 rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden pointer-events-none"
          style={{
            top: Math.max(8, tooltip.y),
            left: Math.min(tooltip.x, window.innerWidth - 300),
          }}
        >
          <div className="bg-[#082c78] text-white px-4 py-2.5">
            <div className="flex items-center justify-between gap-2 text-[10px] text-blue-200 font-semibold">
              <span className="font-mono bg-blue-900/60 px-1.5 py-0.5 rounded text-white">
                {tooltip.slot.code || '-'}
              </span>
              {tooltip.slot.classLabel && (
                <span className="bg-white/15 px-1.5 py-0.5 rounded text-white">
                  {tooltip.slot.classLabel}
                </span>
              )}
            </div>
            <div className="font-black text-xs text-white mt-1 leading-snug">
              {tooltip.slot.name}
            </div>
          </div>
          <div className="bg-blue-50 px-4 py-2.5 grid grid-cols-2 gap-2.5 text-[11px]">
            <div>
              <div className="text-[9px] font-semibold text-slate-500 uppercase tracking-wider">Hari &amp; Waktu</div>
              <div className="font-bold text-slate-900 mt-0.5">{selectedDay}</div>
              <div className="text-slate-600 text-[10px]">{classTimeLabel(tooltip.slot, tooltip.col)} WIB</div>
            </div>
            <div>
              <div className="text-[9px] font-semibold text-slate-500 uppercase tracking-wider">Ruang</div>
              <div className="font-bold text-slate-900 mt-0.5 truncate">{tooltip.roomName}</div>
              <div className="text-slate-600 text-[10px]">
                {tooltip.slot.enrolled} / {tooltip.slot.capacity} Mahasiswa
              </div>
            </div>
            <div className="col-span-2 pt-1 border-t border-blue-100">
              <div className="text-[9px] font-semibold text-slate-500 uppercase tracking-wider">Dosen Pengampu</div>
              {(tooltip.slot.lecturers?.length ? tooltip.slot.lecturers : [tooltip.slot.lecturer || '—']).map((name, i) => (
                <div key={i} className="font-bold text-slate-900 mt-0.5 leading-snug">{name}</div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ── UC-16 AF-2: Modal Detail Jadwal Pemakaian Ruang ─────────────── */}
      {selectedRoomDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm">
          <div className="bg-white rounded-2xl max-w-xl w-full shadow-2xl border border-slate-200 overflow-hidden">
            <div className="bg-[#082c78] text-white px-5 py-4 flex items-start justify-between gap-4">
              <div>
                <div className="text-[11px] font-semibold text-blue-200 uppercase tracking-wider">
                  Detail Jadwal Pemakaian Ruang • {selectedDay}
                </div>
                <h3 className="text-base font-black mt-0.5">{selectedRoomDetail.fullName}</h3>
                <div className="text-xs text-blue-100 mt-1">
                  {selectedRoomDetail.building} Lt. {selectedRoomDetail.floor} · Kapasitas {selectedRoomDetail.capacity} {selectedRoomDetail.unit} · Utilisasi {selectedRoomDetail.utilPct}%
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRoomDetail(null)}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-2.5 max-h-[65vh] overflow-y-auto">
              {TIME_COLS.filter((c) => !c.isBreak).map((col) => {
                const colIdx = TIME_COLS.findIndex((t) => t.time === col.time);
                const slot = selectedRoomDetail.slots[colIdx] || { type: 'free' as SlotType };
                const isUsed = slot.type === 'occupied' || slot.type === 'overload';
                return (
                  <div
                    key={col.time}
                    className={`rounded-xl border p-3 flex items-center justify-between gap-3 text-xs ${
                      slot.type === 'overload'
                        ? 'bg-rose-50 border-rose-200'
                        : isUsed
                        ? 'bg-blue-50/70 border-blue-200'
                        : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div>
                      <div className="font-mono font-bold text-slate-700 text-[11px]">
                        {isUsed ? classTimeLabel(slot, col.label) : col.label} WIB
                      </div>
                      {isUsed ? (
                        <>
                          <div className="font-bold text-slate-900 mt-0.5">
                            {slot.code} — {slot.name} ({slot.classLabel})
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Dosen: {slot.lecturer || 'Tim Dosen FTI'} · {slot.enrolled}/{slot.capacity} Mahasiswa
                          </div>
                        </>
                      ) : (
                        <div className="text-slate-500 mt-0.5">Kosong (Tersedia untuk perkuliahan/pengganti)</div>
                      )}
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                        slot.type === 'overload'
                          ? 'bg-rose-600 text-white'
                          : isUsed
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {slot.type === 'overload' ? 'Overload' : isUsed ? 'Terpakai' : 'Kosong'}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedRoomDetail(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL 3: Detail Perkuliahan (Klik Sel Biru) ─────────────── */}
      {isDetailModalOpen && selectedOccupiedSlot && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center font-bold">
                  <BookOpen className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Detail Jadwal Perkuliahan
                  </h3>
                  <p className="text-xs text-slate-500">
                    Informasi kelas yang sedang berlangsung di ruangan ini
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsDetailModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                <span className="font-mono text-xs font-bold text-blue-700 bg-blue-100 px-2 py-0.5 rounded">
                  {selectedOccupiedSlot.slot.code}
                </span>
                <h4 className="text-base font-black text-slate-900 mt-1">
                  {selectedOccupiedSlot.slot.name}
                </h4>
                <div className="text-slate-600 mt-1 font-semibold">
                  {selectedOccupiedSlot.slot.classLabel} • Departemen {selectedOccupiedSlot.slot.dept === 'SI' ? 'Sistem Informasi' : selectedOccupiedSlot.slot.dept === 'IF' ? 'Informatika' : 'Teknik Komputer'}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
                  <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                    Dosen Pengampu
                  </span>
                  <span className="font-bold text-slate-800 text-xs mt-0.5 block">
                    {selectedOccupiedSlot.slot.lecturer || 'Tim Dosen FTI'}
                  </span>
                </div>

                <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
                  <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                    Ruang &amp; Jam Kuliah
                  </span>
                  <span className="font-bold text-slate-800 text-xs mt-0.5 block">
                    {selectedOccupiedSlot.room.name} ·{' '}
                    {classTimeLabel(selectedOccupiedSlot.slot, selectedOccupiedSlot.colTime)} WIB
                  </span>
                </div>
              </div>

              <div className="p-3 bg-blue-50/70 rounded-xl border border-blue-200">
                <div className="flex items-center justify-between text-xs font-semibold mb-1">
                  <span className="text-blue-900">Keterisian Kursi</span>
                  <span className="text-blue-700">
                    {selectedOccupiedSlot.slot.enrolled} / {selectedOccupiedSlot.slot.capacity} Peserta
                  </span>
                </div>
                <div className="w-full bg-blue-200/60 h-2 rounded-full overflow-hidden">
                  <div
                    className="bg-blue-600 h-full rounded-full"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          ((selectedOccupiedSlot.slot.enrolled ?? 0) /
                            (selectedOccupiedSlot.slot.capacity ?? 1)) *
                            100
                        )
                      )}%`,
                    }}
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                <span />

                <button
                  type="button"
                  onClick={() => setIsDetailModalOpen(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white font-semibold rounded-xl"
                >
                  Tutup
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL 4: Kelas Melebihi Kapasitas Ruang (data nyata) ───────── */}
      {overloadInfo && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="overload-title"
        >
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-rose-200 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-rose-100 text-rose-700 flex items-center justify-center">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div>
                  <h3 id="overload-title" className="text-base font-bold text-slate-900">
                    Ruang {overloadInfo.room.name} melebihi kapasitas
                  </h3>
                  <p className="text-xs text-slate-500">
                    {selectedDay}, {overloadInfo.startTime}–{overloadInfo.endTime}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setOverloadInfo(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
                aria-label="Tutup"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-900 space-y-1.5 leading-relaxed">
              <div className="font-bold">
                {overloadInfo.slot.code} {overloadInfo.slot.name} (Kelas {overloadInfo.slot.classLabel}
                {overloadInfo.slot.dept ? `, ${overloadInfo.slot.dept}` : ''})
              </div>
              <div>
                Peserta <strong>{overloadInfo.slot.enrolled ?? 0} mahasiswa</strong>, sedangkan kapasitas ruang{' '}
                {overloadInfo.room.name} hanya <strong>{overloadInfo.room.capacity} kursi</strong>
                {' '}(kurang {Math.max(0, (overloadInfo.slot.enrolled ?? 0) - overloadInfo.room.capacity)} kursi).
              </div>
              <div className="text-rose-800">
                Dosen: {(overloadInfo.slot.lecturers && overloadInfo.slot.lecturers.length > 0
                  ? overloadInfo.slot.lecturers.join(', ')
                  : overloadInfo.slot.lecturer) || '-'}
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-bold text-slate-800">
                Ruang kosong yang cukup besar pada waktu yang sama
              </div>
              {isPastDate ? (
                <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                  Tanggal {formatDdMmYyyy(selectedDate)} sudah lewat. Pencarian ruang alternatif hanya tersedia mulai hari ini.
                </div>
              ) : overloadAltError ? (
                <div className="text-xs text-rose-700 bg-rose-50 border border-rose-100 rounded-lg px-3 py-2">{overloadAltError}</div>
              ) : overloadAlternatives === null ? (
                <div className="text-xs text-slate-500 flex items-center gap-2">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Mencari ruang kosong di database...
                </div>
              ) : overloadAlternatives.length === 0 ? (
                <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  Tidak ada ruang kosong berkapasitas minimal {overloadInfo.slot.enrolled ?? 0} kursi pada waktu ini.
                  Pertimbangkan memindahkan jadwal ke hari/jam lain atau membagi kelas.
                </div>
              ) : (
                <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                  {overloadAlternatives.map((alt) => (
                    <li key={alt.id_ruang} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                      <span className="font-bold text-slate-800">{alt.kode_ruang}</span>
                      <span className="text-slate-500">
                        {alt.gedung} • Lantai {alt.lantai} • {alt.kapasitas} kursi
                        {alt.ramah_disabilitas ? ' • Ramah disabilitas' : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button
                onClick={() => setOverloadInfo(null)}
                className="px-4 py-2 border border-slate-200 rounded-xl text-slate-600 hover:bg-slate-50 font-semibold text-xs"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
