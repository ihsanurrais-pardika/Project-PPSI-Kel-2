import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { useApp } from '../context/AppContext';
import type { Room, ScheduleItem } from '../types';
import { resolveDepartment } from '../utils/departmentHelper';
import { apiService, type OkupansiItem, type JadwalSayaKelas, type AvailableRoomsByDayResponse } from '../services/api';
import { matchesRoomSearch, rawRoomName } from '../utils/roomSearch';
import { RoomScheduleToolbar } from '../components/RoomScheduleToolbar';
import { InputJam, PesanKolom, cekJamMulai, cekJamSelesai, formatJamSah, type InputJamHandle } from '../components/PilihJam';
import { WeekPicker } from '../components/WeekPicker';
import {
  JadwalPenggantiModal,
  jamSelesaiDariSks,
  validasiRentangPengganti,
  type PertemuanTarget,
} from '../components/JadwalPenggantiModal';
import {
  buildSemesterWeeks,
  clampSearchDate,
  formatDdMmYyyy,
  isBeforeToday,
  mondayOf,
  todayIso,
  weekDateMappingFrom,
  type HariKerja,
  type MingguKuliah,
} from '../utils/weekDates';
import {
  Calendar,
  Layers,
  Search,
  AlertCircle,
  PlusCircle,
  X,
  Info,
  Filter,
} from 'lucide-react';

interface CourseScheduleCell {
  id: string;
  code: string;
  name: string;
  classLabel: string;
  lecturer: string;
  dept: 'SI' | 'IF' | 'TK' | 'GKB';
  enrolled: number;
  capacity: number;
  roomName: string;
  sessionTime: string;
  type?: string;
  // Data pertemuan dari database (pertemuan_kuliah)
  idJadwal?: number;
  pertemuanKe?: number;
  tanggalAsli?: string;
  isPengganti?: boolean;
  sks?: number;
  /** Menit sejak 00:00 untuk posisi pada garis waktu heatmap */
  startMin?: number;
  endMin?: number;
}

interface RoomDefinition {
  id: string;
  code: string;
  name: string;
  /** Nilai asli kolom nama_ruang di database (dipakai untuk pencarian) */
  rawName?: string;
  type: 'Teori' | 'Lab' | 'Seminar';
  building: string;
  floor: number;
  capacity: number;
  dept: 'SI' | 'IF' | 'TK' | 'GKB'; // Department ownership / priority
  isShared?: boolean; // Ruang bersama (tanpa departemen pengelola di database)
  accentColor: string;
  facilities: string[];
  schedules: {
    [day: string]: {
      sesi1?: CourseScheduleCell;
      sesi2?: CourseScheduleCell;
      sesi3?: CourseScheduleCell;
      sesi4?: CourseScheduleCell;
      sesi5?: CourseScheduleCell;
    };
  };
  /** Semua kelas per hari dengan jam sebenarnya (untuk heatmap garis waktu) */
  timeline: { [day: string]: CourseScheduleCell[] };
}


// ─── Mapping data ruang & jadwal dari database (via AppContext) ────────────────
const HEATMAP_SESSIONS: Array<{ key: 'sesi1' | 'sesi2' | 'sesi3' | 'sesi4' | 'sesi5'; start: string; end: string }> = [
  { key: 'sesi1', start: '07:30', end: '09:10' },
  { key: 'sesi2', start: '09:20', end: '11:00' },
  { key: 'sesi3', start: '11:10', end: '12:50' },
  { key: 'sesi4', start: '13:30', end: '15:10' },
  { key: 'sesi5', start: '15:30', end: '17:10' },
];

const toMinutes = (t: string) => {
  const [h, m] = (t || '').trim().split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

// ─── Garis waktu heatmap: 07:30–17:40, pembagian 50 menit (1 SKS), ishoma 12:30–13:30 ──
const TIMELINE_START = 7 * 60 + 30; // 07:30
const TIMELINE_END = 17 * 60 + 40; // 17:40
const TIMELINE_STEP = 50;
const ISHOMA = { start: 12 * 60 + 30, end: 13 * 60 + 30 }; // 12:30–13:30
const toHHMM = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
/**
 * Slot 50 menit:
 * - pagi  : 07:30, 08:20, 09:10, 10:00, 10:50, 11:40 (s.d. 12:30)
 * - siang : 13:30, 14:20, 15:10, 16:00, 16:50 (s.d. 17:40)
 */
const TIMELINE_SLOTS: Array<{ start: number; end: number }> = (() => {
  const out: Array<{ start: number; end: number }> = [];
  for (const [from, to] of [[TIMELINE_START, ISHOMA.start], [ISHOMA.end, TIMELINE_END]]) {
    for (let t = from; t + TIMELINE_STEP <= to; t += TIMELINE_STEP) {
      out.push({ start: t, end: t + TIMELINE_STEP });
    }
  }
  return out;
})();
const TIMELINE_SPAN = TIMELINE_END - TIMELINE_START;
const pctOf = (min: number) => ((Math.min(Math.max(min, TIMELINE_START), TIMELINE_END) - TIMELINE_START) / TIMELINE_SPAN) * 100;

const DEPT_ACCENT: Record<'SI' | 'IF' | 'TK' | 'GKB', string> = {
  SI: 'bg-orange-500',
  IF: 'bg-blue-900',
  TK: 'bg-green-800',
  GKB: 'bg-amber-500',
};

// Departemen kelas: nilai dari database (prodi pengaju kelas); awalan kode MK hanya cadangan
const classDept = (dbDept: string | undefined, courseCode: string): 'SI' | 'IF' | 'TK' => {
  const d = String(dbDept || '').trim().toUpperCase();
  return d === 'SI' || d === 'IF' || d === 'TK' ? d : resolveDepartment(dbDept, courseCode);
};

const roomDeptCode = (room: Room): 'SI' | 'IF' | 'TK' | 'GKB' => {
  const p = (room.priorityDepartment || '').toLowerCase();
  if (p.includes('sistem informasi')) return 'SI';
  if (p.includes('komputer')) return 'TK';
  if (p.includes('informatika')) return 'IF';
  return 'GKB';
};

function buildRoomsFromDb(rooms: Room[], schedule: ScheduleItem[]): RoomDefinition[] {
  return rooms.map((room) => {
    const dept = roomDeptCode(room);
    const isLab = /lab/i.test(room.type || '') || /lab/i.test(room.name || '');
    const schedules: RoomDefinition['schedules'] = {};
    const timeline: RoomDefinition['timeline'] = {};

    schedule
      .filter((s) => (s.roomId && s.roomId === room.id) || s.roomName === room.code || s.roomName === room.name)
      .forEach((s) => {
        const [startRaw, endRaw] = (s.timeLabel || s.time || '').split('-').map((x) => x.trim());
        const sStart = toMinutes(startRaw);
        const sEnd = toMinutes(endRaw);
        // Tandai SEMUA sesi heatmap yang beririsan dengan jam kuliah sebenarnya
        // (mis. kuliah 3 SKS 07:30-10:00 menempati Sesi 1 dan Sesi 2).
        let sessions = HEATMAP_SESSIONS.filter(
          (ses) => sStart < toMinutes(ses.end) && sEnd > toMinutes(ses.start)
        );
        if (!sessions.length && s.sessionIndex >= 1 && s.sessionIndex <= 5) {
          sessions = [HEATMAP_SESSIONS[s.sessionIndex - 1]];
        }
        const day = String(s.day);
        const hasRealTime = sEnd > sStart;
        if (!sessions.length && !hasRealTime) return;

        if (!schedules[day]) schedules[day] = {};
        const cell: CourseScheduleCell = {
          id: s.id,
          code: s.courseCode,
          name: s.courseName,
          classLabel: s.classLabel || s.className || '-',
          lecturer: s.lecturerName || s.primaryLecturer || '-',
          dept: classDept(String(s.department || ''), s.courseCode),
          enrolled: s.studentCount,
          capacity: s.capacity || room.capacity,
          roomName: room.code,
          sessionTime: s.timeLabel || (sessions.length ? `${sessions[0].start} - ${sessions[sessions.length - 1].end}` : ''),
          startMin: hasRealTime ? sStart : sessions.length ? toMinutes(sessions[0].start) : undefined,
          endMin: hasRealTime ? sEnd : sessions.length ? toMinutes(sessions[sessions.length - 1].end) : undefined,
        };
        sessions.forEach((ses) => {
          if (!schedules[day][ses.key]) schedules[day][ses.key] = cell;
        });
        if (cell.startMin !== undefined && cell.endMin !== undefined) {
          (timeline[day] = timeline[day] || []).push(cell);
        }
      });

    return {
      id: room.id,
      code: room.code,
      name: room.name,
      rawName: rawRoomName(room.name, room.rawName),
      type: isLab ? 'Lab' : 'Teori',
      building: room.building || 'Gedung FTI',
      floor: room.floor,
      capacity: room.capacity,
      dept,
      isShared: dept === 'GKB',
      accentColor: DEPT_ACCENT[dept],
      facilities: room.facilities || [],
      schedules,
      timeline,
    };
  });
}

// Ganti jadwal hari terpilih dengan okupansi nyata pada tanggal tersebut
function applyDateOccupancy(baseRooms: RoomDefinition[], items: OkupansiItem[], day: string): RoomDefinition[] {
  return baseRooms.map((room) => {
    const daySched: RoomDefinition['schedules'][string] = {};
    const dayTimeline: CourseScheduleCell[] = [];
    items
      .filter((it) => String(it.id_ruang) === room.id || it.kode_ruang === room.code)
      .forEach((it) => {
        const sStart = toMinutes(it.jam_mulai);
        const sEnd = toMinutes(it.jam_selesai);
        const cell: CourseScheduleCell = {
          id: `jdw-${it.id_jadwal}-p${it.pertemuan_ke}`,
          code: it.course_code,
          name: it.course_name,
          classLabel: it.class_label,
          lecturer: it.lecturers.join(', ') || '-',
          dept: classDept(it.department, it.course_code),
          enrolled: it.enrolled,
          capacity: room.capacity,
          roomName: room.code,
          sessionTime: `${it.jam_mulai} - ${it.jam_selesai}`,
          idJadwal: it.id_jadwal,
          pertemuanKe: it.pertemuan_ke,
          tanggalAsli: it.tanggal_asli,
          isPengganti: it.is_pengganti,
          sks: it.sks,
          startMin: sStart,
          endMin: sEnd,
        };
        dayTimeline.push(cell);
        HEATMAP_SESSIONS.filter((ses) => sStart < toMinutes(ses.end) && sEnd > toMinutes(ses.start)).forEach((ses) => {
          if (!daySched[ses.key]) daySched[ses.key] = cell;
        });
      });
    return {
      ...room,
      schedules: { ...room.schedules, [day]: daySched },
      timeline: { ...room.timeline, [day]: dayTimeline },
    };
  });
}


// ─── Pop-up Cari Ruang Kosong (Admin): per tanggal & jam, langsung dari database ──
const NAMA_HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const hariDariTanggal = (iso: string) => {
  const [y, m, d] = (iso || '').split('-').map(Number);
  if (!y || !m || !d) return '';
  return NAMA_HARI[new Date(y, m - 1, d).getDay()];
};

const AdminCariRuangKosongModal: React.FC<{
  defaultDate: string;
  onClose: () => void;
}> = ({ defaultDate, onClose }) => {
  const [date, setDate] = useState<string>(clampSearchDate(defaultDate));
  const [timeStart, setTimeStart] = useState('07:30');
  const [timeEnd, setTimeEnd] = useState('09:10');
  // Disimpan sebagai teks agar kolom bisa dikosongkan saat mengetik (kosong = tanpa batas)
  const [minCapacityText, setMinCapacityText] = useState('');
  const [building, setBuilding] = useState<'Semua' | 'G' | 'H'>('Semua');
  const [accessibleOnly, setAccessibleOnly] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AvailableRoomsByDayResponse | null>(null);

  const dayName = hariDariTanggal(date);
  const isWeekend = dayName === 'Sabtu' || dayName === 'Minggu';

  // Peringatan per kolom (tampil di bawah kolomnya masing-masing, langsung saat nilai dipilih)
  const [fieldErrors, setFieldErrors] = useState<{ date?: string; start?: string; end?: string }>({});
  const startRef = useRef<InputJamHandle>(null);
  const endRef = useRef<InputJamHandle>(null);
  const cekTanggal = (v: string, namaHari: string): string | undefined => {
    if (!v) return 'Tanggal wajib diisi.';
    if (isBeforeToday(v)) return `Tanggal paling cepat hari ini (${formatDdMmYyyy(todayIso())}). Pilih tanggal lain.`;
    if (namaHari === 'Sabtu' || namaHari === 'Minggu') return `Hari ${namaHari}. Pilih tanggal Senin sampai Jumat.`;
    return undefined;
  };
  // Jam mulai berubah: cek jam mulai, lalu cek ulang jam selesai terhadap jam mulai yang baru
  const commitStart = (v: string) => {
    setTimeStart(v);
    const errStart = cekJamMulai(v);
    const errEnd = timeEnd && formatJamSah(timeEnd) ? cekJamSelesai(timeEnd, v) : fieldErrors.end;
    setFieldErrors((f) => ({ ...f, start: errStart, end: errEnd }));
    // Arahkan pengguna langsung ke kolom yang perlu diperbaiki
    if (errStart) startRef.current?.focus();
    else if (errEnd && formatJamSah(timeEnd)) endRef.current?.focus();
  };
  const commitEnd = (v: string) => {
    setTimeEnd(v);
    const errEnd = cekJamSelesai(v, timeStart);
    setFieldErrors((f) => ({ ...f, end: errEnd }));
    if (errEnd && v) endRef.current?.focus();
  };
  const validateFields = () => ({
    date: cekTanggal(date, dayName),
    start: cekJamMulai(timeStart),
    end: cekJamSelesai(timeEnd, timeStart),
  });

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs = validateFields();
    setFieldErrors(errs);
    if (errs.date || errs.start || errs.end) return;
    const minCapacity = minCapacityText.trim() === '' ? 0 : Number(minCapacityText);
    setError(null);
    setIsSearching(true);
    try {
      const res = await apiService.findAvailableRoomsByDay({
        tanggal: date,
        jam_mulai: timeStart,
        jam_selesai: timeEnd,
        min_kapasitas: minCapacity,
        gedung: building,
        ramah_disabilitas: accessibleOnly,
      });
      setResult(res);
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : 'Gagal mencari ruang kosong.');
    } finally {
      setIsSearching(false);
    }
  };

  const fieldClass =
    'w-full h-9 text-xs px-2.5 border border-slate-200 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500';
  const labelClass = 'block text-[11px] font-semibold text-slate-600 mb-1';
  const roomLabel = (r: { gedung: string; nama_ruang: string; kode_ruang: string }) => {
    const g = (r.gedung || '').replace(/^Gedung\s+/i, '').trim();
    return r.nama_ruang ? `Ruang ${g ? `${g} ` : ''}${r.nama_ruang}` : r.kode_ruang;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-cari-ruang-title"
    >
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header — gaya sama dengan modal sistem lain (navy) */}
        <div className="bg-[#082c78] text-white px-5 py-4 flex items-start justify-between gap-4 shrink-0">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-white/10 flex items-center justify-center shrink-0">
              <Search className="w-4 h-4" />
            </div>
            <div>
              <h2 id="admin-cari-ruang-title" className="text-base font-black leading-snug">Cari Ruang Kosong</h2>
              <p className="text-[11px] text-blue-100 mt-0.5 leading-snug">
                Berdasarkan jadwal kuliah rutin dan pertemuan pengganti pada tanggal yang dipilih.
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20" aria-label="Tutup">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto">
          <form onSubmit={handleSearch} noValidate className="p-5 space-y-3.5">
            <div>
              <label htmlFor="acr-tanggal" className={labelClass}>
                Tanggal{dayName && <span className={isWeekend ? 'text-rose-600' : 'text-slate-400'}> ({dayName})</span>}
              </label>
              <input
                id="acr-tanggal"
                type="date"
                min={todayIso()}
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  setFieldErrors((f) => ({ ...f, date: cekTanggal(e.target.value, hariDariTanggal(e.target.value)) }));
                }}
                className={`${fieldClass} ${fieldErrors.date ? 'border-rose-400' : ''}`}
              />
              <PesanKolom pesan={fieldErrors.date} />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="acr-mulai" className={labelClass}>Jam Mulai</label>
                <InputJam
                  ref={startRef}
                  id="acr-mulai"
                  value={timeStart}
                  hasError={!!fieldErrors.start}
                  onChange={(t) => {
                    setTimeStart(t);
                    setFieldErrors((f) => ({ ...f, start: undefined }));
                  }}
                  onCommit={commitStart}
                />
                <PesanKolom pesan={fieldErrors.start} />
              </div>
              <div>
                <label htmlFor="acr-selesai" className={labelClass}>Jam Selesai</label>
                <InputJam
                  ref={endRef}
                  id="acr-selesai"
                  value={timeEnd}
                  hasError={!!fieldErrors.end}
                  onChange={(t) => {
                    setTimeEnd(t);
                    setFieldErrors((f) => ({ ...f, end: undefined }));
                  }}
                  onCommit={commitEnd}
                />
                <PesanKolom pesan={fieldErrors.end} />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="acr-kapasitas" className={labelClass}>Kapasitas Minimum</label>
                <input
                  id="acr-kapasitas"
                  type="text"
                  inputMode="numeric"
                  placeholder="0"
                  value={minCapacityText}
                  onChange={(e) => setMinCapacityText(e.target.value.replace(/\D/g, ''))}
                  className={fieldClass}
                />
              </div>
              <div>
                <label htmlFor="acr-gedung" className={labelClass}>Gedung</label>
                <select id="acr-gedung" value={building} onChange={(e) => setBuilding(e.target.value as 'Semua' | 'G' | 'H')} className={fieldClass}>
                  <option value="Semua">Semua Gedung</option>
                  <option value="G">Gedung G</option>
                  <option value="H">Gedung H</option>
                </select>
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
              <input
                id="acr-ramah"
                type="checkbox"
                checked={accessibleOnly}
                onChange={(e) => setAccessibleOnly(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 accent-blue-600"
              />
              Hanya ruang ramah disabilitas
            </label>

            {error && (
              <div className="text-xs text-rose-700 bg-rose-50 border border-rose-100 rounded-lg px-3 py-2 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={isSearching}
              className="w-full flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-sm transition-colors disabled:opacity-60"
            >
              <Search className="w-3.5 h-3.5" />
              {isSearching ? 'Mencari...' : 'Cari Ruang Kosong'}
            </button>
          </form>

          {result && (
            <div className="px-5 pb-5 space-y-2.5">
              <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-4">
                <span className="text-xs font-bold text-slate-800">Hasil Pencarian</span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-100">
                  {result.rooms.length} dari {result.total_ruang_sesuai_kriteria} ruang kosong
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                {result.hari}
                {result.tanggal
                  ? `, ${new Date(`${result.tanggal}T00:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}`
                  : ''}
                {' '}• {result.jam_mulai}–{result.jam_selesai} WIB
              </p>
              {result.rooms.length === 0 ? (
                <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-3">
                  Tidak ada ruang kosong pada waktu tersebut. Coba jam lain, kurangi kapasitas minimum, atau pilih semua gedung.
                </div>
              ) : (
                <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                  {[...result.rooms]
                    .sort((a, b) => roomLabel(a).localeCompare(roomLabel(b), 'id', { numeric: true }))
                    .map((r) => (
                    <li key={r.id_ruang} className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-slate-50">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900">{roomLabel(r)}</div>
                        <div className="text-[11px] text-slate-500">
                          {r.gedung} • Lantai {r.lantai} • {r.kapasitas} kursi
                        </div>
                      </div>
                      {r.ramah_disabilitas && (
                        <span className="shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700">
                          Ramah disabilitas
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export const KetersediaanRuangPage: React.FC = () => {
  const {
    currentUser,
    currentRole,
    showToast,
    rooms: ctxRooms,
    schedule: ctxSchedule,
    backendStatus,
    latestCPSATResult,
  } = useApp();

  // Data ruang & jadwal diambil dari database (MySQL) saat backend terhubung.
  const isDbConnected = backendStatus === 'connected';
  // Semua peran (termasuk admin) memakai jadwal nyata per tanggal: rutin + pertemuan pengganti.
  const baseRooms = useMemo<RoomDefinition[]>(() => {
    // Tanpa koneksi database tidak ada data yang ditampilkan (tidak memakai data contoh)
    if (!isDbConnected) return [];
    return buildRoomsFromDb(ctxRooms, latestCPSATResult ? ctxSchedule : []);
  }, [isDbConnected, ctxRooms, ctxSchedule, latestCPSATResult]);

  // Active prodi filter: for Dosen & Mahasiswa, this is locked to their own prodi,
  // but we provide a demo switcher so evaluators can test how IF & TK look!
  const [activeProdiView, setActiveProdiView] = useState<'SI' | 'IF' | 'TK' | 'ALL'>(
    'ALL'
  );

  // Minggu perkuliahan & hari terpilih (default: minggu dan hari ini)
  const todayName = (['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat'] as const)[new Date().getDay() - 1];
  const [weekStart, setWeekStart] = useState<string>(() => mondayOf(todayIso()));
  const [selectedDay, setSelectedDay] = useState<HariKerja>(todayName || 'Senin');
  const dayDateMapping = useMemo(() => weekDateMappingFrom(weekStart), [weekStart]);
  const selectedDate = dayDateMapping[selectedDay].dateStr;
  const [searchQuery, setSearchQuery] = useState<string>('');
  // Minggu yang sudah lewat / tanggal sebelum hari ini: slot kosong tidak bisa dipakai untuk kelas pengganti
  const isPastDate = isBeforeToday(selectedDate);

  // Daftar minggu perkuliahan dari semester aktif di database: sampai tgl_selesai
  // semester, karena minggu setelah pertemuan ke-16 tetap dibutuhkan dosen untuk
  // mencari ruang kosong bagi jadwal pengganti.
  const [semesterWeeks, setSemesterWeeks] = useState<MingguKuliah[]>([]);
  useEffect(() => {
    if (!isDbConnected) return;
    apiService
      .getSemesterAktif()
      .then((res) => {
        if (!res.semester) {
          setSemesterWeeks([]);
          return;
        }
        // Seluruh minggu semester; tampilan awal tetap minggu berjalan
        setSemesterWeeks(buildSemesterWeeks(res.semester.tgl_mulai, res.semester.tgl_selesai));
      })
      .catch(() => setSemesterWeeks([]));
  }, [isDbConnected]);
  // Minggu terpilih dijaga tetap di dalam masa semester
  useEffect(() => {
    if (!semesterWeeks.length) return;
    const first = semesterWeeks[0].start;
    const last = semesterWeeks[semesterWeeks.length - 1].start;
    if (weekStart < first) setWeekStart(first);
    else if (weekStart > last) setWeekStart(last);
  }, [semesterWeeks, weekStart]);

  // Okupansi ruang pada tanggal terpilih (jadwal rutin + pertemuan pengganti dari database)
  // Data disimpan bersama tanggalnya agar data tanggal lain tidak pernah ditampilkan.
  const [okupansi, setOkupansi] = useState<{ tanggal: string; items: OkupansiItem[] } | null>(null);
  const [okupansiError, setOkupansiError] = useState<string | null>(null);
  const [okupansiVersion, setOkupansiVersion] = useState(0);
  const refreshOkupansi = useCallback(() => setOkupansiVersion((v) => v + 1), []);
  useEffect(() => {
    if (!isDbConnected || !selectedDate) return;
    let cancelled = false;
    setOkupansiError(null);
    apiService
      .getOkupansiTanggal(selectedDate)
      .then((res) => {
        if (!cancelled) setOkupansi({ tanggal: selectedDate, items: res.items });
      })
      .catch((err: any) => {
        if (!cancelled) setOkupansiError(err?.message || 'Gagal memuat jadwal pada tanggal ini.');
      });
    return () => {
      cancelled = true;
    };
  }, [isDbConnected, selectedDate, okupansiVersion]);
  const isOkupansiReady = okupansi?.tanggal === selectedDate;

  // Heatmap SELALU memakai jadwal nyata tanggal terpilih (jadwal rutin + pertemuan pengganti,
  // tanpa pertemuan yang sudah dipindahkan). Jadwal rutin mingguan tidak pernah dipakai langsung.
  const allRooms = useMemo<RoomDefinition[]>(
    () => applyDateOccupancy(baseRooms, isOkupansiReady ? okupansi!.items : [], selectedDay),
    [baseRooms, isOkupansiReady, okupansi, selectedDay]
  );

  // Kelas milik akun dosen = kelas yang diampu (dari database).
  // Mahasiswa tidak disorot: jadwal pribadi mahasiswa di luar scope (tanpa KRS).
  const [myClasses, setMyClasses] = useState<JadwalSayaKelas[]>([]);
  const myJadwalIds = useMemo(() => new Set(myClasses.map((c) => c.id_jadwal)), [myClasses]);
  // Hari pada minggu ini yang berisi pertemuan kelas milik akun (sudah memperhitungkan jadwal pengganti)
  const myClassDays = useMemo(() => {
    const out: Record<string, string> = {};
    (['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat'] as const).forEach((d) => {
      const iso = dayDateMapping[d].dateStr;
      const n = myClasses.reduce((acc, c) => acc + c.meetings.filter((m) => m.tanggal === iso).length, 0);
      if (n > 0) out[d] = `${n} kelas saya`;
    });
    return out;
  }, [myClasses, dayDateMapping]);
  const loadMyClasses = useCallback(() => {
    if (currentRole !== 'dosen' || !isDbConnected || !currentUser.email) return;
    apiService
      .getJadwalSaya()
      .then((res) => setMyClasses(res.classes))
      .catch(() => setMyClasses([]));
  }, [currentRole, isDbConnected, currentUser.email]);
  useEffect(() => {
    loadMyClasses();
  }, [loadMyClasses]);
  const afterReplacementSaved = useCallback(() => {
    refreshOkupansi();
    loadMyClasses();
  }, [refreshOkupansi, loadMyClasses]);

  // Form slot kosong (dosen): kelas & pertemuan dari database
  const [slotClassId, setSlotClassId] = useState<number | null>(null);
  const [slotMeeting, setSlotMeeting] = useState<number>(1);
  const [isSavingSlot, setIsSavingSlot] = useState(false);

  // Modal states
  const [selectedCourseDetail, setSelectedCourseDetail] = useState<CourseScheduleCell | null>(null);
  const [replacementTarget, setReplacementTarget] = useState<PertemuanTarget | null>(null);
  const [isGeneralSearchModalOpen, setIsGeneralSearchModalOpen] = useState(false);
  const [selectedSlotForBooking, setSelectedSlotForBooking] = useState<{
    room: RoomDefinition;
    start: string; // "HH:MM" awal slot 50 menit yang diklik
    end: string;
  } | null>(null);

  const days: Array<'Senin' | 'Selasa' | 'Rabu' | 'Kamis' | 'Jumat'> = [
    'Senin',
    'Selasa',
    'Rabu',
    'Kamis',
    'Jumat',
  ];

  // ── FILTERING: GEDUNG G & H ONLY (TANPA GKB & LAB) ──
  const visibleRooms = useMemo(() => {
    // Selama jadwal tanggal terpilih belum termuat, jangan tampilkan slot (bisa menyesatkan)
    if (!isOkupansiReady) return [];
    return allRooms.filter((room) => {
      if (room.building === 'GKB' || room.type === 'Lab') {
        return false;
      }

      // 1. Prodi Filter Rule (ruang bersama tetap ditampilkan)
      if (activeProdiView !== 'ALL' && room.dept !== activeProdiView && room.dept !== 'GKB') {
        return false;
      }

      // 2. Pencarian: hanya kode ruang, nama ruang, dan gedung (sama dengan halaman Inventaris)
      if (
        !matchesRoomSearch(searchQuery, {
          code: room.code,
          rawName: rawRoomName(room.name, room.rawName),
          building: room.building,
        })
      ) {
        return false;
      }

      return true;
    });
  }, [allRooms, activeProdiView, searchQuery, isOkupansiReady]);

  // Unduh matriks pemakaian ruang dari database (Excel, semua gedung)
  const [isDownloadingMatrix, setIsDownloadingMatrix] = useState(false);
  const handleDownloadMatrix = async () => {
    if (isDownloadingMatrix) return;
    setIsDownloadingMatrix(true);
    try {
      const filename = await apiService.exportRoomMatrixExcel({
        hari: selectedDay,
        building: 'Semua',
        tanggal: selectedDate,
      });
      showToast(`Tabel pemakaian ruang berhasil diunduh (${filename}).`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal mengunduh matriks pemakaian ruang.', 'error');
    } finally {
      setIsDownloadingMatrix(false);
    }
  };

  // Calculate dynamic metrics based on visible rooms
  const totalVisibleRooms = visibleRooms.length;

  // Slot 50 menit (07:30–17:40) yang beririsan dengan kelas dihitung terisi
  const isSlotBusy = (items: CourseScheduleCell[], slot: { start: number; end: number }) =>
    items.some((c) => (c.startMin ?? 0) < slot.end && (c.endMin ?? 0) > slot.start);
  const totalPossibleSlots = totalVisibleRooms * TIMELINE_SLOTS.length;
  const occupiedSlotsCount = visibleRooms.reduce((acc, r) => {
    const items = r.timeline[selectedDay] || [];
    return acc + TIMELINE_SLOTS.filter((slot) => isSlotBusy(items, slot)).length;
  }, 0);
  const freeSlotsCount = Math.max(0, totalPossibleSlots - occupiedSlotsCount);

  // Klik slot kosong (dosen): tanggal = tanggal heatmap, jam mulai = awal slot 50 menit
  const handleSlotClick = (room: RoomDefinition, start: string, end: string) => {
    if (isBeforeToday(selectedDate)) return;
    setSelectedSlotForBooking({ room, start, end });
    setConfirmMove(false);
    if (myClasses.length > 0) {
      const first = myClasses[0];
      setSlotClassId(first.id_jadwal);
      setSlotMeeting(first.current_meeting);
    }
  };

  // Kelas & rentang waktu pengganti dari slot yang diklik: durasi = SKS × 50 menit
  const slotClass = myClasses.find((c) => c.id_jadwal === slotClassId) || null;
  // Jadwal pengganti aktif milik pertemuan terpilih (bila ada)
  const slotActiveReplacement =
    slotClass?.meetings.find((m) => m.pertemuan_ke === slotMeeting && m.is_pengganti) || null;
  const [confirmMove, setConfirmMove] = useState(false);
  const slotPlan = useMemo(() => {
    if (!selectedSlotForBooking || !slotClass) return null;
    const jamMulai = selectedSlotForBooking.start;
    const jamSelesai = jamSelesaiDariSks(jamMulai, slotClass.sks);
    let error: string | null = null;
    if (isBeforeToday(selectedDate)) {
      error = `Tanggal ${formatDdMmYyyy(selectedDate)} sudah lewat. Pilih tanggal mulai hari ini.`;
    } else {
      error = validasiRentangPengganti(jamMulai, jamSelesai);
    }
    if (!error) {
      // Ruang harus kosong selama seluruh durasi (kecuali pertemuan yang dipindahkan itu sendiri)
      const s = toMinutes(jamMulai);
      const e = toMinutes(jamSelesai);
      const bentrok = (selectedSlotForBooking.room.timeline[selectedDay] || []).find(
        (c) =>
          !(c.idJadwal === slotClass.id_jadwal && c.pertemuanKe === slotMeeting) &&
          (c.startMin ?? 0) < e &&
          (c.endMin ?? 0) > s
      );
      if (bentrok) {
        error = `Ruang ${selectedSlotForBooking.room.code} terpakai ${bentrok.sessionTime} (${bentrok.name}). Durasi ${slotClass.sks} SKS tidak muat mulai ${jamMulai}.`;
      }
    }
    return { jamMulai, jamSelesai, error };
  }, [selectedSlotForBooking, slotClass, slotMeeting, selectedDate, selectedDay]);

  // Simpan jadwal pengganti dari slot kosong ke pertemuan_kuliah
  const handleConfirmDosenReplacement = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSlotForBooking || !slotClass || !slotPlan) return;
    if (slotPlan.error) {
      showToast(slotPlan.error, 'warning');
      return;
    }
    // Pertemuan sudah punya jadwal pengganti aktif: minta konfirmasi pemindahan dulu
    if (slotActiveReplacement && !confirmMove) {
      setConfirmMove(true);
      return;
    }
    setIsSavingSlot(true);
    apiService
      .simpanJadwalPengganti({
        email: currentUser.email,
        id_jadwal: slotClass.id_jadwal,
        pertemuan_ke: slotMeeting,
        tanggal: selectedDate,
        jam_mulai: slotPlan.jamMulai,
        jam_selesai: slotPlan.jamSelesai,
        id_ruang: Number(selectedSlotForBooking.room.id),
      })
      .then((res) => {
        showToast(res.message, 'success');
        setSelectedSlotForBooking(null);
        afterReplacementSaved();
      })
      .catch((err: any) => showToast(err.message || 'Gagal menyimpan jadwal pengganti.', 'error'))
      .finally(() => setIsSavingSlot(false));
  };

  // Kelas yang diampu dosen pemilik akun (dari database)
  const isOwnClass = (item: CourseScheduleCell): boolean =>
    item.idJadwal !== undefined && myJadwalIds.has(item.idJadwal);

  // Helper for pastel card style based on Department (Exact KetersediaanRuangPage Pastel Design)
  const getDeptCardStyle = (dept: 'SI' | 'IF' | 'TK' | 'GKB') => {
    switch (dept) {
      case 'SI':
        return 'bg-orange-50/90 hover:bg-orange-100/90 border-orange-200 border-l-orange-500 text-orange-950';
      case 'IF':
        return 'bg-blue-50/90 hover:bg-blue-100/90 border-blue-200 border-l-blue-900 text-blue-950';
      case 'TK':
        return 'bg-green-50/90 hover:bg-green-100/90 border-green-200 border-l-green-800 text-green-950';
      case 'GKB':
        return 'bg-amber-50/90 hover:bg-amber-100/90 border-amber-200 border-l-amber-500 text-amber-950';
      default:
        return 'bg-slate-50 hover:bg-slate-100 border-slate-200 border-l-slate-400 text-slate-800';
    }
  };

  // Helper component for schedule cell (Pastel card, click for details)
  const RenderCourseCell: React.FC<{ item: CourseScheduleCell; fill?: boolean }> = ({ item, fill }) => {
    // fill: isi penuh tinggi blok pada garis waktu
    const sizing = fill ? 'h-full overflow-hidden' : 'min-h-[58px]';
    // Filter departemen: kelas departemen lain tetap ditandai terisi, tapi diredam
    if (activeProdiView !== 'ALL' && item.dept !== activeProdiView) {
      const deptName = item.dept === 'GKB' ? 'Bersama' : getProdiFullName(item.dept);
      return (
        <div
          className={`w-full ${sizing} p-2 rounded-lg border border-slate-200 bg-slate-100 text-slate-400 flex flex-col justify-center`}
          title={`Terisi oleh kelas departemen ${deptName}`}
        >
          <div className="text-[11px] font-semibold">Terisi</div>
          <div className="text-[10px]">{deptName}</div>
        </div>
      );
    }
    const own = isOwnClass(item);
    const cardColor = own
      ? 'bg-yellow-50 hover:bg-yellow-100 border-yellow-300 border-l-yellow-500 text-yellow-950 ring-1 ring-yellow-300'
      : getDeptCardStyle(item.dept);

    return (
      <button
        type="button"
        onClick={() => setSelectedCourseDetail(item)}
        className={`w-full ${fill ? 'h-full overflow-hidden' : ''} text-left p-2 rounded-lg border border-l-4 transition-all shadow-2xs cursor-pointer group ${cardColor}`}
        title={`${item.name} • ${item.classLabel} • ${item.sessionTime} — klik untuk detail`}
      >
        {(own || item.isPengganti) && (
          <div className="mb-0.5 flex items-center gap-1 overflow-hidden whitespace-nowrap">
            {own && (
              <span className="shrink-0 text-[9px] font-medium leading-3 bg-yellow-100 text-yellow-800 border border-yellow-200 px-1.5 rounded">
                Kelas Saya
              </span>
            )}
            {item.isPengganti && (
              <span
                className="shrink-0 text-[9px] font-medium leading-3 bg-rose-50 text-rose-700 border border-rose-200 px-1.5 rounded"
                title={item.pertemuanKe ? `Pengganti pertemuan ke-${item.pertemuanKe}` : undefined}
              >
                Pengganti
              </span>
            )}
          </div>
        )}
        <div className="font-bold text-xs truncate leading-tight group-hover:text-blue-700 transition-colors">
          {item.name}
        </div>
        <div className="text-[10px] text-slate-600 truncate mt-1 leading-tight">
          {item.classLabel} • {item.lecturer}
        </div>
        <div className="text-[10px] text-slate-500 font-mono mt-0.5 leading-tight">{item.sessionTime}</div>
      </button>
    );
  };

  // Helper component for empty slot (Clean, hover-only "+ Pilih Ruang")
  const RenderEmptySlot: React.FC<{
    room: RoomDefinition;
    start: string;
    end: string;
  }> = ({ room, start, end }) => {
    const sessionLabel = `${start} – ${end}`;
    if (currentRole === 'admin' || currentRole === 'mahasiswa' || isPastDate) {
      return (
        <div
          className="w-full h-full rounded-lg border border-dashed border-slate-200"
          title={`Slot Kosong: ${room.code} (${sessionLabel})${
            currentRole === 'dosen' && isPastDate ? ' — tanggal sudah lewat, tidak bisa dipakai untuk kelas pengganti' : ''
          }`}
        />
      );
    }
    return (
      <div
        onClick={() => handleSlotClick(room, start, end)}
        className="group relative w-full h-full rounded-lg border border-dashed border-slate-200 hover:border-blue-400 hover:bg-blue-50/50 flex items-center justify-center transition-all cursor-pointer p-1"
        title={`Slot Kosong: ${room.code} (${sessionLabel}) - Klik untuk ${
          currentRole === 'dosen' ? 'tetapkan kelas pengganti' : 'cek ruang & reservasi'
        }`}
      >
        <span className="opacity-0 group-hover:opacity-100 transition-opacity inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-blue-700 bg-white border border-blue-200 rounded-md shadow-xs">
          <PlusCircle className="w-3.5 h-3.5 text-blue-600" />
          <span>{currentRole === 'dosen' ? '+ Kelas Pengganti' : '+ Cek Ruang'}</span>
        </span>
      </div>
    );
  };

  // Filter departemen: admin & mahasiswa. Mahasiswa melihat jadwal semua departemen
  // (default), dan bisa menyaring ke departemennya sendiri.
  const showDeptFilter = currentRole === 'admin' || currentRole === 'mahasiswa';
  const ownDeptCode =
    currentRole === 'mahasiswa' && ['SI', 'IF', 'TK'].includes((currentUser.departmentCode || '').toUpperCase())
      ? (currentUser.departmentCode || '').toUpperCase()
      : null;

  const getProdiFullName = (p: 'SI' | 'IF' | 'TK' | 'ALL') => {
    if (p === 'SI') return 'Sistem Informasi';
    if (p === 'IF') return 'Informatika';
    if (p === 'TK') return 'Teknik Komputer';
    return 'Semua Departemen';
  };

  return (
    <div className="space-y-5 max-w-7xl mx-auto pb-8">

      {/* ── Metric Cards + Filter Departemen ───────────────── */}
      <div className={`grid grid-cols-1 gap-3.5 ${showDeptFilter ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
              Jumlah Ruang
            </span>
            <div className="w-7 h-7 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
              <Layers className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-xl font-bold text-slate-900">{totalVisibleRooms}</span>
            <span className="text-xs font-medium text-slate-500">Ruangan</span>
          </div>
        </div>

        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
              Slot Kosong {selectedDay} {formatDdMmYyyy(selectedDate)}
            </span>
            <div className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <Calendar className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-xl font-bold text-emerald-700">{freeSlotsCount}</span>
            <span className="text-xs font-medium text-slate-500">Sesi Kosong (50 menit)</span>
          </div>
        </div>

        {/* Filter per departemen (sejajar dengan kartu metrik) – admin & mahasiswa */}
        {showDeptFilter && (
        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
              Filter Departemen
            </span>
            <div className="w-7 h-7 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
              <Filter className="w-3.5 h-3.5" />
            </div>
          </div>
          <select
            value={activeProdiView}
            onChange={(e) => setActiveProdiView(e.target.value as any)}
            className="mt-2 w-full text-xs bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-slate-800 font-semibold focus:outline-none focus:border-blue-500 cursor-pointer"
          >
            <option value="ALL">Semua Departemen</option>
            {(['SI', 'IF', 'TK'] as const).map((code) => (
              <option key={code} value={code}>
                {getProdiFullName(code)}
                {code === ownDeptCode ? ' (Departemen Saya)' : ''}
              </option>
            ))}
          </select>
        </div>
        )}
      </div>

      {/* ── Bar: hari (memanjang) + pencarian, unduh matriks, cari ruang kosong ── */}
      <RoomScheduleToolbar
        dateSelector={
          <>
            <WeekPicker weekStart={weekStart} weeks={semesterWeeks} onChange={setWeekStart} size="md" />
            <select
              value={selectedDay}
              onChange={(e) => setSelectedDay(e.target.value as HariKerja)}
              aria-label="Pilih hari"
              className="h-9 pl-3 pr-8 whitespace-nowrap text-xs font-semibold border border-slate-200 rounded-lg bg-white text-slate-800 focus:outline-none focus:border-blue-500 cursor-pointer tabular-nums"
            >
              {days.map((d) => (
                <option key={d} value={d}>
                  {d}, {dayDateMapping[d].displayDate}
                  {myClassDays[d] ? ' · Kelas Saya' : ''}
                </option>
              ))}
            </select>
          </>
        }
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        download={{
          label: 'Unduh Tabel',
          busy: isDownloadingMatrix,
          disabled: !isDbConnected,
          title: `Unduh matriks pemakaian ruang minggu ${dayDateMapping.Senin.displayDate} s.d. ${dayDateMapping.Jumat.displayDate} (Excel, jadwal nyata per tanggal; sheet ${selectedDay} dibuka pertama)`,
          onClick: () => void handleDownloadMatrix(),
        }}
        extraActions={
          <>
            <button
              type="button"
              onClick={() => setIsGeneralSearchModalOpen(true)}
              className="h-9 flex items-center gap-2 px-3.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-sm transition-colors whitespace-nowrap"
            >
              <Search className="w-3.5 h-3.5" />
              <span>Cari Ruang Kosong</span>
            </button>
            {/* Petunjuk Cari Jadwal Pengganti (khusus dosen) */}
            {currentRole === 'dosen' && (
              <button
                type="button"
                onClick={() => showToast('Klik kartu Kelas Saya di tabel untuk mencari jadwal pengganti, atau klik sesi kosong untuk langsung memilihnya.', 'info')}
                title="Cara Cari Jadwal Pengganti"
                aria-label="Cara Cari Jadwal Pengganti"
                className="h-9 w-9 flex items-center justify-center text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors shrink-0"
              >
                <Info className="w-4 h-4" />
              </button>
            )}
          </>
        }
      />

      {/* ── Heatmap Garis Waktu 07:30–17:40 (pembagian 50 menit) ───── */}
      {/* isolate: z-index judul tabel hanya berlaku di dalam kotak ini (tidak menutupi header halaman).
          Scroll dua arah di dalam kotak: judul waktu menempel di atas, kolom ruang menempel di kiri.
          Garis sel sticky memakai inset shadow karena border pada border-collapse tidak ikut bergerak. */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden isolate">
        <div className="overflow-auto max-h-[75vh]">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                <th className="py-3 px-4 min-w-[200px] whitespace-nowrap sticky top-0 left-0 z-30 bg-slate-50 shadow-[inset_-1px_-1px_0_#e2e8f0]">
                  Ruang Perkuliahan
                </th>
                <th className="py-3 px-4 sticky top-0 z-20 bg-slate-50 shadow-[inset_0_-1px_0_#e2e8f0]">
                  {/* Label waktu tiap 50 menit (07:30–17:40) + ishoma 12:30–13:30 */}
                  <div className="relative h-5 min-w-[1040px]">
                    <span
                      className="absolute top-0 bottom-0 flex items-center justify-center text-[9px] font-bold text-amber-700 bg-amber-50 rounded normal-case tracking-normal"
                      style={{ left: `${pctOf(ISHOMA.start)}%`, width: `${pctOf(ISHOMA.end) - pctOf(ISHOMA.start)}%` }}
                    >
                      Ishoma
                    </span>
                    <span
                      className="absolute top-0 -translate-x-1/2 font-mono text-[10px] text-slate-500 normal-case tracking-normal"
                      style={{ left: `${pctOf(ISHOMA.start)}%` }}
                    >
                      {toHHMM(ISHOMA.start)}
                    </span>
                    {TIMELINE_SLOTS.map((slot) => (
                      <span
                        key={slot.start}
                        className="absolute top-0 -translate-x-1/2 font-mono text-[10px] text-slate-500 normal-case tracking-normal"
                        style={{ left: `${pctOf(slot.start)}%` }}
                      >
                        {toHHMM(slot.start)}
                      </span>
                    ))}
                    <span
                      className="absolute top-0 -translate-x-full font-mono text-[10px] text-slate-500 normal-case tracking-normal"
                      style={{ left: '100%' }}
                    >
                      {toHHMM(TIMELINE_END)}
                    </span>
                  </div>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {visibleRooms.map((room) => {
                const items = [...(room.timeline[selectedDay] || [])].sort(
                  (a, b) => (a.startMin ?? 0) - (b.startMin ?? 0)
                );
                // Kelas yang tumpang tindih di ruang yang sama ditumpuk pada baris (lane) berbeda
                const laneEnds: number[] = [];
                const placed = items.map((item) => {
                  let lane = laneEnds.findIndex((end) => end <= (item.startMin ?? 0));
                  if (lane === -1) {
                    lane = laneEnds.length;
                    laneEnds.push(0);
                  }
                  laneEnds[lane] = item.endMin ?? 0;
                  return { item, lane };
                });
                const laneCount = Math.max(1, laneEnds.length);
                // Tinggi baris seragam untuk semua ruang, cukup untuk kartu yang memakai label:
                // padding 16 + label 16 + nama 15 + kelas/dosen 17 + jam 15 ≈ 79px (kartu = LANE_H - 8)
                const LANE_H = 88;

                return (
                  <tr key={room.id} className="hover:bg-slate-50/50 transition-colors">
                    {/* Room Header Info Cell */}
                    <td className="p-3 whitespace-nowrap min-w-[200px] sticky left-0 bg-white z-10 shadow-[inset_-1px_0_0_#f1f5f9]">
                      <div className="flex items-center gap-2">
                        <div>
                          <div className="font-bold text-slate-800 flex items-center gap-1.5">
                            <span>{room.code}</span>
                            {!room.isShared && (
                              <span className={`text-[9px] px-1.5 py-0.2 rounded font-semibold ${
                                room.dept === 'SI'
                                  ? 'bg-orange-100 text-orange-800'
                                  : room.dept === 'IF'
                                  ? 'bg-blue-100 text-blue-900'
                                  : 'bg-green-100 text-green-800'
                              }`}>
                                {room.dept}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            {room.capacity} Kursi • {room.building}
                          </div>
                        </div>
                      </div>
                    </td>

                    {/* Garis waktu 07:30–17:40 */}
                    <td className="p-3 align-top">
                      <div className="relative min-w-[1040px]" style={{ height: laneCount * LANE_H }}>
                        {/* Ishoma 12:30–13:30 (bukan slot kuliah) */}
                        <div
                          className="absolute top-0 bottom-0 bg-amber-50/70 border-x border-amber-100 flex items-center justify-center"
                          style={{ left: `${pctOf(ISHOMA.start)}%`, width: `${pctOf(ISHOMA.end) - pctOf(ISHOMA.start)}%` }}
                          title="Ishoma 12:30–13:30"
                        >
                          <span className="text-[9px] font-semibold text-amber-600 [writing-mode:vertical-rl] rotate-180">
                            ISHOMA
                          </span>
                        </div>

                        {/* Garis bantu tiap 50 menit */}
                        {TIMELINE_SLOTS.map((slot) => (
                          <div
                            key={`g-${slot.start}`}
                            className="absolute top-0 bottom-0 border-l border-slate-100"
                            style={{ left: `${pctOf(slot.start)}%` }}
                            aria-hidden="true"
                          />
                        ))}

                        {/* Slot 50 menit yang kosong */}
                        {TIMELINE_SLOTS.filter((slot) => !isSlotBusy(items, slot)).map((slot) => (
                          <div
                            key={`e-${slot.start}`}
                            className="absolute top-1 bottom-1 px-0.5"
                            style={{ left: `${pctOf(slot.start)}%`, width: `${pctOf(slot.end) - pctOf(slot.start)}%` }}
                          >
                            <RenderEmptySlot room={room} start={toHHMM(slot.start)} end={toHHMM(slot.end)} />
                          </div>
                        ))}

                        {/* Kelas pada jam sebenarnya */}
                        {placed.map(({ item, lane }) => (
                          <div
                            key={`${item.id}-${item.startMin}`}
                            className="absolute px-0.5"
                            style={{
                              left: `${pctOf(item.startMin ?? TIMELINE_START)}%`,
                              width: `${Math.max(pctOf(item.endMin ?? TIMELINE_START) - pctOf(item.startMin ?? TIMELINE_START), 1)}%`,
                              top: lane * LANE_H + 4,
                              height: LANE_H - 8,
                            }}
                          >
                            <RenderCourseCell item={item} fill />
                          </div>
                        ))}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {visibleRooms.length === 0 && (
          <div className="p-6 text-center text-xs text-slate-500 border-t border-slate-100">
            {backendStatus === 'checking' ? (
              'Memuat data ruang dan jadwal...'
            ) : isDbConnected && okupansiError ? (
              <span className="text-rose-600 font-semibold">
                {okupansiError}{' '}
                <button type="button" onClick={refreshOkupansi} className="underline">
                  Coba lagi
                </button>
              </span>
            ) : isDbConnected && !isOkupansiReady ? (
              `Memuat jadwal ${selectedDay}, ${formatDdMmYyyy(selectedDate)}...`
            ) : !isDbConnected ? (
              <span className="text-rose-600 font-semibold">
                Gagal memuat data ruang. Silakan muat ulang halaman, atau hubungi admin bila masalah berlanjut.
              </span>
            ) : allRooms.length === 0 ? (
              'Belum ada ruang yang terdaftar.'
            ) : (
              'Tidak ada ruang yang cocok dengan pencarian atau filter.'
            )}
          </div>
        )}
      </div>

      {/* ── Indikator heatmap (di bawah heatmap) ── */}
      <div className="bg-white px-3 py-2.5 rounded-xl border border-slate-200 shadow-xs">
        <div className="flex items-center gap-3 text-xs text-slate-600 flex-wrap">
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-xs bg-orange-100 border border-orange-300 border-l-2 border-l-orange-500" />
            <span className="font-medium text-slate-700">Sistem Informasi</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-xs bg-blue-100 border border-blue-300 border-l-2 border-l-blue-900" />
            <span className="font-medium text-slate-700">Informatika</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-xs bg-green-100 border border-green-300 border-l-2 border-l-green-800" />
            <span className="font-medium text-slate-700">Teknik Komputer</span>
          </div>
          {currentRole === 'dosen' && (
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-xs bg-yellow-100 border border-yellow-300 border-l-2 border-l-yellow-500" />
              <span className="font-semibold text-slate-700">Kelas Saya</span>
            </div>
          )}
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-xs border border-dashed border-slate-300 bg-slate-50" />
            <span className="text-slate-500">Sesi Kosong (50 menit)</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-xs bg-amber-50 border border-amber-200" />
            <span className="text-slate-500">Ishoma 12:30–13:30</span>
          </div>
        </div>
      </div>

      {/* ── Modal 1: Kelas Pengganti dari Slot Kosong (Khusus Dosen) ─────────── */}
      {selectedSlotForBooking && currentRole === 'dosen' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <div className="text-xs text-slate-500 font-medium mb-1">
                  {selectedDay}, {formatDdMmYyyy(selectedDate)}
                </div>
                <h3 className="text-base font-extrabold text-slate-900 leading-tight">
                  Tetapkan Kelas Pengganti
                </h3>
              </div>
              <button
                onClick={() => setSelectedSlotForBooking(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Ruang & waktu terpilih */}
            <div className="p-3 bg-blue-50/70 rounded-xl border border-blue-200 flex items-center justify-between gap-3 text-xs">
              <div>
                <span className="text-[10px] font-bold text-blue-700 uppercase">Ruang Terpilih</span>
                <div className="font-black text-slate-900 text-sm">{selectedSlotForBooking.room.name}</div>
                <div className="text-slate-500 text-[11px]">
                  Kapasitas: {selectedSlotForBooking.room.capacity} Kursi • {selectedSlotForBooking.room.building}
                </div>
              </div>
              <div className="text-right shrink-0">
                <span className="text-[10px] text-slate-500 block mb-1.5">Sesi Waktu</span>
                <span className="inline-block font-bold text-blue-900 bg-white px-2 py-0.5 rounded border border-blue-200">
                  {slotPlan ? `${slotPlan.jamMulai} – ${slotPlan.jamSelesai}` : `${selectedSlotForBooking.start} – ${selectedSlotForBooking.end}`}
                </span>
                {slotClass && (
                  <span className="block text-[10px] text-slate-500 mt-1">
                    {slotClass.sks} SKS × 50 menit
                  </span>
                )}
              </div>
            </div>

            <form onSubmit={handleConfirmDosenReplacement} className="space-y-3 text-xs">
              {myClasses.length === 0 ? (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800">
                  Belum ada kelas yang Anda ampu.
                </div>
              ) : (
                <>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Kelas yang Diampu</label>
                    <select
                      value={slotClassId ?? ''}
                      onChange={(e) => {
                        const id = Number(e.target.value);
                        setSlotClassId(id);
                        const c = myClasses.find((x) => x.id_jadwal === id);
                        if (c) setSlotMeeting(c.current_meeting);
                        setConfirmMove(false);
                      }}
                      className="w-full border border-slate-200 rounded-lg p-2 bg-white text-slate-800 focus:outline-none focus:border-blue-600"
                    >
                      {myClasses.map((c) => (
                        <option key={c.id_jadwal} value={c.id_jadwal}>
                          {c.course_code} - {c.course_name} ({c.class_label}) • {c.sks} SKS • {c.day} {c.start_time}–{c.end_time}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Pertemuan yang Diganti</label>
                    <select
                      value={slotMeeting}
                      onChange={(e) => {
                        setSlotMeeting(Number(e.target.value));
                        setConfirmMove(false);
                      }}
                      className="w-full border border-slate-200 rounded-lg p-2 bg-white text-slate-800"
                    >
                      {(slotClass?.meetings || []).map((m) => (
                        <option key={m.pertemuan_ke} value={m.pertemuan_ke}>
                          Pertemuan ke-{m.pertemuan_ke} • {new Date(`${m.tanggal_asli}T00:00:00`).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' })}
                        </option>
                      ))}
                    </select>
                  </div>
                  {slotPlan?.error && (
                    <div className="flex items-start gap-2 p-2.5 rounded-lg bg-rose-50 border border-rose-100 text-rose-700">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{slotPlan.error}</span>
                    </div>
                  )}
                </>
              )}
              {confirmMove && slotActiveReplacement && slotPlan ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-2.5">
                  <div className="flex items-start gap-2 text-amber-900">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                    <div className="space-y-1">
                      <div className="font-bold">Pertemuan ke-{slotMeeting} sudah punya jadwal pengganti</div>
                      <div>
                        Saat ini:{' '}
                        <strong>
                          {new Date(`${slotActiveReplacement.tanggal}T00:00:00`).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' })},{' '}
                          {slotActiveReplacement.jam_mulai} – {slotActiveReplacement.jam_selesai} di {slotActiveReplacement.kode_ruang}
                        </strong>
                      </div>
                      <div>
                        Pindahkan ke:{' '}
                        <strong>
                          {selectedDay}, {formatDdMmYyyy(selectedDate)}, {slotPlan.jamMulai} – {slotPlan.jamSelesai} di {selectedSlotForBooking.room.code}
                        </strong>
                        ?
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmMove(false)}
                      disabled={isSavingSlot}
                      className="px-3.5 py-1.5 border border-slate-200 bg-white rounded-lg text-slate-600 hover:bg-slate-50 font-semibold"
                    >
                      Tidak
                    </button>
                    <button
                      type="submit"
                      disabled={isSavingSlot}
                      className="px-4 py-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold rounded-lg shadow-xs transition-colors"
                    >
                      {isSavingSlot ? 'Memindahkan...' : 'Ya, Pindahkan'}
                    </button>
                  </div>
                </div>
              ) : (
              <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setSelectedSlotForBooking(null)}
                  className="px-3.5 py-1.5 border border-slate-200 rounded-lg text-slate-600 hover:bg-slate-50 font-semibold"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={myClasses.length === 0 || isSavingSlot || !slotPlan || Boolean(slotPlan.error)}
                  className="px-4 py-2 bg-[#082c78] hover:bg-blue-900 disabled:opacity-50 text-white font-bold rounded-lg shadow-xs transition-colors"
                >
                  {isSavingSlot ? 'Menyimpan...' : 'Tetapkan Kelas Pengganti'}
                </button>
              </div>
              )}
            </form>
          </div>
        </div>
      )}

      {/* ── Modal / Popover: Detail Lengkap Mata Kuliah ─────────────── */}
      {selectedCourseDetail && (
        <div className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center p-4">
          <div
            onClick={() => setSelectedCourseDetail(null)}
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs transition-opacity animate-in fade-in duration-150"
          />

          <div className="relative bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full p-5 space-y-4 animate-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="flex items-start justify-between pb-3 border-b border-slate-100">
              <div className="pr-4">
                <div className="flex items-center gap-2 mb-1">
                  <span className="font-mono text-xs font-extrabold text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                    {selectedCourseDetail.code}
                  </span>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                    selectedCourseDetail.dept === 'SI' ? 'bg-orange-100 text-orange-800' :
                    selectedCourseDetail.dept === 'IF' ? 'bg-blue-100 text-blue-900' :
                    selectedCourseDetail.dept === 'TK' ? 'bg-green-100 text-green-800' :
                    'bg-amber-100 text-amber-800'
                  }`}>
                    {selectedCourseDetail.dept === 'SI' ? 'Sistem Informasi' :
                     selectedCourseDetail.dept === 'IF' ? 'Informatika' :
                     selectedCourseDetail.dept === 'TK' ? 'Teknik Komputer' : 'GKB Bersama'}
                  </span>
                </div>
                <h3 className="text-base font-extrabold text-slate-900 leading-tight">
                  {selectedCourseDetail.name}
                </h3>
              </div>

              <button
                onClick={() => setSelectedCourseDetail(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Specs */}
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2.5">
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                  <div className="text-[10px] text-slate-400 font-semibold uppercase">Kelas &amp; SKS</div>
                  <div className="font-bold text-slate-800 mt-0.5">{selectedCourseDetail.classLabel}
                    {selectedCourseDetail.sks ? ` (${selectedCourseDetail.sks} SKS)` : ''}
                  </div>
                </div>

                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                  <div className="text-[10px] text-slate-400 font-semibold uppercase">Ruang &amp; Sesi</div>
                  <div className="font-bold text-slate-800 mt-0.5">
                    {selectedCourseDetail.roomName} • {selectedCourseDetail.sessionTime}
                  </div>
                </div>
              </div>

              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                <div className="text-[10px] text-slate-400 font-semibold uppercase">Dosen Pengampu</div>
                <div className="font-bold text-slate-800 mt-0.5">{selectedCourseDetail.lecturer}</div>
              </div>

              {/* Kapasitas bar */}
              <div className="p-3 rounded-lg bg-blue-50/50 border border-blue-100 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700">Kapasitas Peserta</span>
                  <strong className="text-blue-900">
                    {selectedCourseDetail.enrolled} / {selectedCourseDetail.capacity} Mahasiswa
                  </strong>
                </div>
                <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-600 rounded-full"
                    style={{
                      width: `${Math.min(100, (selectedCourseDetail.enrolled / selectedCourseDetail.capacity) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            </div>

            {/* Modal Actions */}
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                onClick={() => setSelectedCourseDetail(null)}
                className="px-3.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
              >
                Tutup
              </button>

              {/* Cari Jadwal Pengganti – hanya dosen; aktif untuk kelas yang diampu */}
              {currentRole === 'dosen' &&
                (isOwnClass(selectedCourseDetail) && selectedCourseDetail.idJadwal && selectedCourseDetail.pertemuanKe ? (
                  <button
                    onClick={() => {
                      const c = selectedCourseDetail;
                      const [jamMulai = '', jamSelesai = ''] = c.sessionTime.split('-').map((x) => x.trim());
                      setSelectedCourseDetail(null);
                      setReplacementTarget({
                        idJadwal: c.idJadwal!,
                        pertemuanKe: c.pertemuanKe!,
                        code: c.code,
                        name: c.name,
                        classLabel: c.classLabel,
                        sks: c.sks || Math.max(1, Math.round(((c.endMin ?? 0) - (c.startMin ?? 0)) / 50)),
                        enrolled: c.enrolled,
                        roomCode: c.roomName,
                        tanggalAsli: c.tanggalAsli,
                        jamMulai,
                        jamSelesai,
                        isPengganti: c.isPengganti,
                      });
                    }}
                    className="px-3.5 py-1.5 text-xs font-bold text-white bg-[#082c78] hover:bg-blue-800 rounded-lg transition-colors flex items-center gap-1.5 shadow-xs"
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>{selectedCourseDetail.isPengganti ? 'Ubah Jadwal Pengganti' : 'Cari Jadwal Pengganti'}</span>
                  </button>
                ) : (
                  <button
                    disabled
                    className="px-3.5 py-1.5 text-xs font-semibold text-slate-400 bg-slate-100 border border-slate-200 rounded-lg cursor-not-allowed flex items-center gap-1.5"
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>Cari Jadwal Pengganti</span>
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* ── Pop-up: Cari Jadwal Pengganti untuk pertemuan yang diklik ── */}
      {replacementTarget && currentRole === 'dosen' && (
        <JadwalPenggantiModal
          course={replacementTarget}
          userEmail={currentUser.email}
          onSaved={afterReplacementSaved}
          onClose={() => setReplacementTarget(null)}
          showToast={showToast}
        />
      )}

      {/* ── Pop-up: Cari Ruang Kosong (sama untuk semua peran) ── */}
      {isGeneralSearchModalOpen && (
        <AdminCariRuangKosongModal
          defaultDate={selectedDate || dayDateMapping[selectedDay].dateStr}
          onClose={() => setIsGeneralSearchModalOpen(false)}
        />
      )}
    </div>
  );
};
