import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { useApp } from '../context/AppContext';
import type { Room, ScheduleItem } from '../types';
import { resolveDepartment } from '../utils/departmentHelper';
import { apiService, type OkupansiItem, type JadwalSayaKelas, type AvailableRoomsByDayResponse } from '../services/api';
import { matchesRoomSearch, rawRoomName } from '../utils/roomSearch';
import { RoomScheduleToolbar } from '../components/RoomScheduleToolbar';
import {
  buildWeekDateMapping,
  clampSearchDate,
  dayNameOf,
  formatDdMmYyyy,
  isBeforeToday,
  todayIso,
  upcomingDateOf,
  type HariKerja,
} from '../utils/weekDates';
import {
  Calendar,
  Layers,
  Search,
  CheckCircle2,
  AlertCircle,
  PlusCircle,
  X,
  Building,
  Users,
  Check,
  ChevronRight,
  RefreshCw,
  Info,
  MapPin,
  Filter,
} from 'lucide-react';

// ─── KRS Mahasiswa (Faris Alfath – digunakan untuk validasi "Cari Kelas Pengganti") ──
// Key: courseCode (kode MK di heatmap), value: info kelas
const MAHASISWA_KRS: Record<string, { courseCode: string; courseName: string; classLabel: string; day: string; sessionTime: string; roomCode: string }> = {
  'SI-2114': { courseCode: 'SI-2114', courseName: 'Basis Data Terdistribusi', classLabel: 'Kelas A', day: 'Senin', sessionTime: '07:30 - 09:10', roomCode: 'G-203' },
  'SI211':   { courseCode: 'SI211',   courseName: 'Basis Data Terdistribusi', classLabel: 'Kelas A', day: 'Senin', sessionTime: '07:30 - 09:10', roomCode: 'G-203' },
  'SI-3105': { courseCode: 'SI-3105', courseName: 'Analisis Proses Bisnis',   classLabel: 'Kelas A', day: 'Senin', sessionTime: '09:20 - 11:00', roomCode: 'G-101' },
  'SI-2102': { courseCode: 'SI-2102', courseName: 'Rekayasa Web Terintegrasi', classLabel: 'Kelas C', day: 'Selasa', sessionTime: '09:20 - 11:00', roomCode: 'G-102' },
  'PRAK-SI201': { courseCode: 'PRAK-SI201', courseName: 'Praktikum Basis Data', classLabel: 'Shift 1', day: 'Selasa', sessionTime: '13:30 - 15:10', roomCode: 'LAB-SI-01' },
  'PRAK-SI101': { courseCode: 'PRAK-SI101', courseName: 'Praktikum Basis Data', classLabel: 'Shift 1', day: 'Selasa', sessionTime: '13:30 - 15:10', roomCode: 'LAB-SI-01' },
  'SI-3208': { courseCode: 'SI-3208', courseName: 'Audit Sistem Informasi', classLabel: 'Kelas A', day: 'Rabu', sessionTime: '13:30 - 15:10', roomCode: 'G-204' },
  'UNAND-101': { courseCode: 'UNAND-101', courseName: 'Pendidikan Pancasila', classLabel: 'Kelas FTI Bersama', day: 'Kamis', sessionTime: '11:10 - 12:50', roomCode: 'GKB-101' },
  'SI-3205': { courseCode: 'SI-3205', courseName: 'Etika Profesi & Hukum Siber', classLabel: 'Kelas A', day: 'Jumat', sessionTime: '07:30 - 09:10', roomCode: 'G-101' },
};

// ─── KRS Dosen (Dr. Eng. Rahmad – digunakan untuk validasi "Cari Kelas Pengganti") ──
const DOSEN_MENGAJAR: Record<string, { courseCode: string; courseName: string; classLabel: string; day: string; sessionTime: string; roomCode: string }> = {
  'SI-2114': { courseCode: 'SI-2114', courseName: 'Basis Data Terdistribusi', classLabel: 'Kelas A', day: 'Senin', sessionTime: '07:30 - 09:10', roomCode: 'G-203' },
  'SI211':   { courseCode: 'SI211',   courseName: 'Basis Data Terdistribusi', classLabel: 'Kelas A', day: 'Senin', sessionTime: '07:30 - 09:10', roomCode: 'G-203' },
  'IF-2101': { courseCode: 'IF-2101', courseName: 'Algoritma & Struktur Data', classLabel: 'Kelas B', day: 'Rabu', sessionTime: '09:20 - 11:00', roomCode: 'G-101' },
  'SI-3105': { courseCode: 'SI-3105', courseName: 'Analisis Proses Bisnis', classLabel: 'Kelas C', day: 'Jumat', sessionTime: '07:30 - 09:10', roomCode: 'G-203' },
  'SI-1202': { courseCode: 'SI-1202', courseName: 'Algoritma & Struktur Data SI', classLabel: 'Kelas A', day: 'Kamis', sessionTime: '11:10 - 12:50', roomCode: 'G-203' },
};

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


// ─── Pop-up Modal Cari Kelas Pengganti (Flow 3-Step: Form -> Results -> Confirm) ──
interface CariKelasPenggantiModalProps {
  course: CourseScheduleCell;
  userRole: string;
  userProdi: 'SI' | 'IF' | 'TK';
  allRooms: RoomDefinition[];
  dayDateMapping: Record<'Senin' | 'Selasa' | 'Rabu' | 'Kamis' | 'Jumat', { dateStr: string; displayDate: string }>;
  /** Email dosen pengampu: bila ada, jadwal pengganti disimpan ke database */
  userEmail?: string;
  onSaved?: () => void;
  onClose: () => void;
  showToast: (msg: string, type?: 'success' | 'info' | 'error' | 'warning' | any) => void;
}

const CariKelasPenggantiModal: React.FC<CariKelasPenggantiModalProps> = ({
  course,
  userRole,
  userProdi,
  allRooms,
  dayDateMapping,
  userEmail,
  onSaved,
  onClose,
  showToast,
}) => {
  const [step, setStep] = useState<'form' | 'results' | 'confirm'>('form');
  // Mode database: kelas punya id_jadwal & nomor pertemuan, dan pengguna adalah dosen pengampu
  const backendMode = Boolean(course.idJadwal && course.pertemuanKe && userEmail);
  const [dbResults, setDbResults] = useState<RoomDefinition[]>([]);
  const [isBusy, setIsBusy] = useState(false);

  // Find original day of this course from allRooms
  const originalDay = useMemo<'Senin' | 'Selasa' | 'Rabu' | 'Kamis' | 'Jumat'>(() => {
    for (const r of allRooms) {
      for (const [day, sched] of Object.entries(r.schedules)) {
        if (Object.values(sched).some((c) => c?.id === course.id || c?.code === course.code)) {
          return day as any;
        }
      }
    }
    return 'Senin';
  }, [course, allRooms]);

  // Form states
  // Pencarian hanya mulai hari ini: tanggal yang sudah lewat digeser ke hari kerja terdekat
  const initialFormDate = clampSearchDate(course.tanggalAsli || dayDateMapping[originalDay]?.dateStr);
  const [formDay, setFormDay] = useState<'Senin' | 'Selasa' | 'Rabu' | 'Kamis' | 'Jumat'>(
    (dayNameOf(initialFormDate) as HariKerja) || originalDay
  );
  const [formDate, setFormDate] = useState<string>(initialFormDate);

  // Parse time
  const timeParts = (course.sessionTime || '07:30 - 09:10').split(' - ');
  const [formTimeStart, setFormTimeStart] = useState(timeParts[0]?.trim() || '07:30');
  const [formTimeEnd, setFormTimeEnd] = useState(timeParts[1]?.trim() || '09:10');
  const [formMinCapacity, setFormMinCapacity] = useState(course.enrolled || 30);
  const [formBuilding, setFormBuilding] = useState<'Semua' | 'Gedung G' | 'Gedung H'>('Semua');
  const [formAccessibility, setFormAccessibility] = useState(false);

  // Validation error (E1 flow)
  const [validationError, setValidationError] = useState<string | null>(null);

  // Selected room
  const [selectedRoom, setSelectedRoom] = useState<RoomDefinition | null>(null);
  // UC-18: Prodi Pemohon untuk mencari Ruang Alternatif Prodi Lain (khusus Admin)
  const [altProdiMode, setAltProdiMode] = useState<'ALL' | 'SI' | 'IF' | 'TK'>('ALL');
  // UC-17: Jenis penggantian & opsi ruang alternatif prodi lain (khusus Admin)
  const [replacementScope, setReplacementScope] = useState<'Sementara' | 'Permanen'>('Sementara');
  const [showAltProdi, setShowAltProdi] = useState<boolean>(userRole === 'admin');

  const timeToMin = (t: string) => {
    const [h, m] = t.split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  };

  const SESSION_TIMES = [
    { key: 'sesi1', start: '07:30', end: '09:10' },
    { key: 'sesi2', start: '09:20', end: '11:00' },
    { key: 'sesi3', start: '11:10', end: '12:50' },
    { key: 'sesi4', start: '13:30', end: '15:10' },
    { key: 'sesi5', start: '15:30', end: '17:10' },
  ];

  // Available rooms calculation
  const availableRooms = useMemo(() => {
    if (step !== 'results') return [];

    const reqStart = timeToMin(formTimeStart);
    const reqEnd = timeToMin(formTimeEnd);
    const conflictingSessions = SESSION_TIMES
      .filter((s) => reqStart < timeToMin(s.end) && reqEnd > timeToMin(s.start))
      .map((s) => s.key);

    if (backendMode) {
      // Ketersediaan sudah dicek per tanggal oleh backend
      return dbResults
        .filter((room) => {
          const roomGedung = room.code.startsWith('H') ? 'Gedung H' : 'Gedung G';
          if (formBuilding !== 'Semua' && roomGedung !== formBuilding) return false;
          if (formAccessibility && room.floor !== 1) return false;
          return true;
        })
        .sort((a, b) => Math.abs(a.capacity - (course.enrolled || 40)) - Math.abs(b.capacity - (course.enrolled || 40)));
    }

    return allRooms
      .filter((room) => {
        // Sistem hanya menggunakan Gedung G & Gedung H (tanpa GKB dan tanpa Lab)
        if ((room.dept === 'GKB' && !room.isShared) || room.building === 'GKB' || room.type === 'Lab') return false;

        // 1. Hak Akses: Admin bisa mengakses seluruh ruang prodi (atau filter prodi asal bila showAltProdi dimatikan)
        if (userRole === 'admin') {
          if (!room.isShared && !showAltProdi && room.dept !== course.dept) return false;
        } else {
          if (!room.isShared && room.dept !== userProdi) return false;
        }

        // 2. Filter Gedung (Gedung G / Gedung H)
        const roomGedung = room.code.startsWith('H') ? 'Gedung H' : 'Gedung G';
        if (formBuilding !== 'Semua' && roomGedung !== formBuilding) return false;

        // 3. Aksesibilitas
        if (formAccessibility && room.floor !== 1) {
          return false;
        }

        // 4. Kapasitas
        if (room.capacity < formMinCapacity) return false;

        // 5. Bebas bentrok pada sesi waktu terpilih
        const daySched = room.schedules[formDay] || {};
        const hasConflict = conflictingSessions.some((sk) => !!(daySched as any)[sk]);
        if (hasConflict) return false;

        // 6. Lewati ruang asal jika hari sama
        if (room.code === course.roomName && formDay === originalDay) return false;

        return true;
      })
      .sort((a, b) => {
        const aDiff = Math.abs(a.capacity - (course.enrolled || 40));
        const bDiff = Math.abs(b.capacity - (course.enrolled || 40));
        return aDiff - bDiff;
      });
  }, [step, formDay, formTimeStart, formTimeEnd, formMinCapacity, formBuilding, formAccessibility, userRole, userProdi, showAltProdi, allRooms, course, originalDay, backendMode, dbResults]);

  const handleSearch = () => {
    if (!formDate) {
      setValidationError('Tanggal pelaksanaan wajib diisi.');
      return;
    }
    if (isBeforeToday(formDate)) {
      setValidationError(`Pencarian hanya bisa mulai hari ini (${formatDdMmYyyy(todayIso())}).`);
      return;
    }
    if (!formTimeStart || !formTimeEnd) {
      setValidationError('Jam mulai dan jam selesai wajib diisi.');
      return;
    }
    const start = timeToMin(formTimeStart);
    const end = timeToMin(formTimeEnd);
    if (end <= start) {
      setValidationError('Jam selesai harus lebih akhir dari jam mulai.');
      return;
    }
    if (end - start < 30) {
      setValidationError('Durasi minimal pencarian ruang adalah 30 menit.');
      return;
    }
    setValidationError(null);
    if (backendMode) {
      setIsBusy(true);
      apiService
        .getRuangTersedia({
          tanggal: formDate,
          jam_mulai: formTimeStart,
          jam_selesai: formTimeEnd,
          min_kapasitas: formMinCapacity,
          id_jadwal: course.idJadwal,
          pertemuan_ke: course.pertemuanKe,
        })
        .then((res) => {
          setDbResults(
            res.rooms.map((r) => {
              const base = allRooms.find((x) => x.id === String(r.id_ruang) || x.code === r.kode_ruang);
              return base || {
                id: String(r.id_ruang), code: r.kode_ruang, name: r.kode_ruang, type: 'Teori' as const,
                building: r.gedung, floor: r.lantai, capacity: r.kapasitas, dept: 'GKB' as const,
                isShared: true, accentColor: 'bg-amber-500', facilities: [], schedules: {}, timeline: {},
              };
            })
          );
          setStep('results');
        })
        .catch((err: any) => setValidationError(err.message || 'Gagal mencari ruang kosong.'))
        .finally(() => setIsBusy(false));
      return;
    }
    setStep('results');
  };

  const handleSelectRoom = (room: RoomDefinition) => {
    setSelectedRoom(room);
    setStep('confirm');
  };

  const handleConfirm = () => {
    if (!selectedRoom) return;
    if (backendMode && course.idJadwal && course.pertemuanKe && userEmail) {
      setIsBusy(true);
      apiService
        .simpanJadwalPengganti({
          email: userEmail,
          id_jadwal: course.idJadwal,
          pertemuan_ke: course.pertemuanKe,
          tanggal: formDate,
          jam_mulai: formTimeStart,
          jam_selesai: formTimeEnd,
          id_ruang: Number(selectedRoom.id),
        })
        .then((res) => {
          showToast(res.message, 'success');
          onSaved?.();
          onClose();
        })
        .catch((err: any) => showToast(err.message || 'Gagal menyimpan jadwal pengganti.', 'error'))
        .finally(() => setIsBusy(false));
      return;
    }
    const formattedDate = formDate
      ? new Date(formDate).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })
      : formDay;
    const actionLabel = userRole === 'dosen' ? 'Pengajuan kelas pengganti' : 'Konfirmasi kelas pengganti';
    showToast(
      `Berhasil! ${actionLabel} ${course.name} (${course.classLabel}) dialokasikan ke ruang ${selectedRoom.code} pada ${formDay}, ${formattedDate} (${formTimeStart}–${formTimeEnd}).`,
      'success'
    );
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm animate-in fade-in duration-150">
      <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="bg-[#082c78] text-white px-6 py-4 flex items-start justify-between gap-4 shrink-0">
          <div>
            <div className="flex items-center gap-2 text-blue-200 text-xs font-semibold mb-1">
              <Search className="w-3.5 h-3.5" />
              <span>Cari Ruang Kosong untuk Kelas Pengganti{course.pertemuanKe ? ` • Pertemuan ke-${course.pertemuanKe}` : ' (Per Pertemuan)'}</span>
            </div>
            <h2 className="text-base font-black leading-snug">{course.name}</h2>
            <div className="flex flex-wrap items-center gap-2 mt-1.5 text-xs text-blue-200">
              <span className="font-mono font-bold bg-blue-900/50 px-2 py-0.5 rounded">{course.code}</span>
              <span>•</span>
              <span>{course.classLabel}</span>
              <span>•</span>
              <span>{course.enrolled} Mahasiswa</span>
              <span>•</span>
              <span className="bg-blue-800/60 px-2 py-0.5 rounded font-semibold">{userRole === 'dosen' ? 'Mode Dosen' : 'Mode Mahasiswa (KRS)'}</span>
              {course.tanggalAsli && (
                <span className="bg-blue-800/60 px-2 py-0.5 rounded font-semibold">
                  Semula {new Date(`${course.tanggalAsli}T00:00:00`).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' })}
                </span>
              )}
            </div>
          </div>
          <button
            onClick={onClose}
            className="shrink-0 w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Info Jadwal Asli */}
        <div className="bg-blue-50 border-b border-blue-100 px-6 py-3 shrink-0">
          <p className="text-[11px] font-bold text-blue-700 uppercase tracking-wider mb-2">
            Informasi Jadwal yang Akan Digantikan
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <div className="text-slate-500 text-[10px] font-semibold uppercase tracking-wider">Hari & Waktu Asli</div>
              <div className="font-bold text-slate-900 mt-0.5">{originalDay}</div>
              <div className="text-slate-600">{course.sessionTime}</div>
            </div>
            <div>
              <div className="text-slate-500 text-[10px] font-semibold uppercase tracking-wider">Ruang Semula</div>
              <div className="font-bold text-slate-900 mt-0.5">{course.roomName}</div>
              <div className="text-slate-600">Kapasitas: {course.capacity} Mhs</div>
            </div>
            <div>
              <div className="text-slate-500 text-[10px] font-semibold uppercase tracking-wider">Dosen Pengampu</div>
              <div className="font-bold text-slate-900 mt-0.5 truncate">{course.lecturer}</div>
              <div className="text-slate-600">{course.dept === 'SI' ? 'Sistem Informasi' : course.dept === 'IF' ? 'Informatika' : 'Teknik Komputer'}</div>
            </div>
            <div>
              <div className="text-slate-500 text-[10px] font-semibold uppercase tracking-wider">Sifat Perubahan</div>
              {userRole === 'admin' ? (
                <select
                  value={replacementScope}
                  onChange={(e) => setReplacementScope(e.target.value as 'Sementara' | 'Permanen')}
                  className="mt-0.5 text-[11px] font-bold text-emerald-700 bg-white border border-blue-200 rounded-lg px-2 py-0.5 focus:outline-none"
                >
                  <option value="Sementara">Sementara (Per Pertemuan)</option>
                  <option value="Permanen">Permanen (Satu Semester)</option>
                </select>
              ) : (
                <>
                  <div className="font-bold text-emerald-700 mt-0.5">Per Pertemuan</div>
                  <div className="text-slate-600">Kuliah Pengganti</div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Step Indicator */}
        <div className="px-6 pt-4 pb-2 shrink-0">
          <div className="flex items-center gap-2 text-xs">
            {(['form', 'results', 'confirm'] as const).map((s, i) => (
              <React.Fragment key={s}>
                <div className={`flex items-center gap-1.5 ${step === s ? 'text-blue-700 font-bold' : step > s ? 'text-emerald-600 font-semibold' : 'text-slate-400'}`}>
                  <div className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black shrink-0 ${
                    step === s ? 'bg-blue-700 text-white' :
                    (step === 'results' && s === 'form') || (step === 'confirm' && (s === 'form' || s === 'results')) ? 'bg-emerald-500 text-white' :
                    'bg-slate-200 text-slate-500'
                  }`}>
                    {(step === 'results' && s === 'form') || (step === 'confirm' && (s === 'form' || s === 'results'))
                      ? <Check className="w-3 h-3" /> : i + 1}
                  </div>
                  <span className="hidden sm:inline">
                    {s === 'form' ? 'Kriteria Pencarian' : s === 'results' ? 'Pilih Ruang' : 'Konfirmasi'}
                  </span>
                </div>
                {i < 2 && <ChevronRight className="w-3 h-3 text-slate-300 shrink-0" />}
              </React.Fragment>
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
          {step === 'form' && (
            <div className="space-y-4">
              {validationError && (
                <div className="flex items-start gap-2.5 bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-700">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-500" />
                  <div>
                    <div className="font-bold">Masukan Tidak Valid</div>
                    <div className="mt-0.5">{validationError} Silakan perbaiki dan coba lagi.</div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">

                {/* Tanggal Pelaksanaan */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Tanggal Pelaksanaan <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="date"
                    min={todayIso()}
                    value={formDate}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFormDate(val);
                      if (val) {
                        const d = new Date(val).getDay();
                        const dayNames: Array<'Senin' | 'Selasa' | 'Rabu' | 'Kamis' | 'Jumat'> = [
                          'Senin', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Senin'
                        ];
                        if (d >= 1 && d <= 5) setFormDay(dayNames[d]);
                      }
                      setValidationError(null);
                    }}
                    className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2.5 text-slate-800 bg-white focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-200 font-bold"
                  />
                </div>

                {/* Gedung */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Gedung (Opsional)</label>
                  <select
                    value={formBuilding}
                    onChange={(e) => setFormBuilding(e.target.value as any)}
                    className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2.5 text-slate-800 bg-white focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-200"
                  >
                    <option value="Semua">Semua Gedung</option>
                    <option value="Gedung G">Gedung G</option>
                    <option value="Gedung H">Gedung H</option>
                  </select>
                </div>

                {/* Kapasitas minimum */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Kapasitas Minimum (Opsional)
                  </label>
                  <div className="relative">
                    <Users className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="number"
                      min={1}
                      max={150}
                      value={formMinCapacity}
                      onChange={(e) => setFormMinCapacity(Number(e.target.value))}
                      className="w-full pl-9 pr-3 text-xs border border-slate-200 rounded-xl py-2.5 text-slate-800 bg-white focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-200"
                      placeholder="Min. mahasiswa"
                    />
                  </div>
                  <div className="text-[10px] text-slate-400 mt-1">
                    Peserta kelas: {course.enrolled} Mahasiswa
                  </div>
                </div>

                {/* Jam Mulai */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Jam Mulai <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="time"
                    value={formTimeStart}
                    onChange={(e) => { setFormTimeStart(e.target.value); setValidationError(null); }}
                    className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2.5 text-slate-800 bg-white focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-200"
                  />
                </div>

                {/* Jam Selesai */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Jam Selesai <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="time"
                    value={formTimeEnd}
                    onChange={(e) => { setFormTimeEnd(e.target.value); setValidationError(null); }}
                    className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2.5 text-slate-800 bg-white focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-200"
                  />
                </div>

                {/* Aksesibilitas */}
                <div className="sm:col-span-2 pt-1">
                  <label className="flex items-center gap-2.5 cursor-pointer group">
                    <div
                      onClick={() => setFormAccessibility(!formAccessibility)}
                      className={`w-9 h-5 rounded-full transition-colors relative ${formAccessibility ? 'bg-blue-700' : 'bg-slate-200'}`}
                    >
                      <div className={`w-3.5 h-3.5 rounded-full bg-white absolute top-0.75 transition-all shadow-xs ${formAccessibility ? 'left-4.5' : 'left-0.75'}`} />
                    </div>
                    <span className="text-xs text-slate-700 group-hover:text-slate-900">
                      Ramah Disabilitas (Lantai 1 / Akses Kursi Roda)
                    </span>
                  </label>
                </div>
              </div>

            </div>
          )}

          {step === 'results' && (
            <div className="space-y-3">
              <div className="bg-slate-50 rounded-xl border border-slate-200 p-3 flex flex-wrap items-center gap-2 text-xs">
                <span className="font-bold text-slate-600">Filter aktif:</span>
                {formDate && (
                  <span className="bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full font-semibold border border-blue-200">
                    {new Date(formDate).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}
                  </span>
                )}
                <span className="bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full font-semibold border border-blue-200">{formTimeStart} – {formTimeEnd}</span>
                <span className="bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full font-semibold border border-blue-200">Min. {formMinCapacity} kursi</span>
                {formBuilding !== 'Semua' && (
                  <span className="bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full font-semibold border border-blue-200">{formBuilding}</span>
                )}
                {formAccessibility && (
                  <span className="bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full font-semibold border border-emerald-200">Ramah Disabilitas</span>
                )}
                  <div className="ml-auto flex items-center gap-2">
                    {userRole === 'admin' && (
                      <button
                        type="button"
                        onClick={() => setShowAltProdi((v) => !v)}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-colors ${
                          showAltProdi
                            ? 'bg-blue-700 text-white border-blue-800'
                            : 'bg-white text-blue-700 border-blue-200 hover:bg-blue-50'
                        }`}
                      >
                        {showAltProdi ? '✓ Ruang Alternatif Prodi Lain Aktif' : 'Lihat Ruang Alternatif Prodi Lain'}
                      </button>
                    )}
                    <button
                      onClick={() => setStep('form')}
                      className="flex items-center gap-1 text-slate-500 hover:text-blue-700 font-semibold"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Ubah Kriteria</span>
                    </button>
                  </div>
              </div>

              {availableRooms.length === 0 ? (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 text-center space-y-3">
                  <div className="w-12 h-12 mx-auto rounded-full bg-amber-100 flex items-center justify-center">
                    <AlertCircle className="w-6 h-6 text-amber-500" />
                  </div>
                  <div>
                    <div className="font-bold text-slate-900 text-sm">Tidak Ada Ruang Kosong</div>
                    <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                      Tidak ditemukan ruang yang tersedia pada <strong>{formDay} ({formDate}), {formTimeStart}–{formTimeEnd}</strong> dengan kapasitas minimal {formMinCapacity} kursi.
                    </p>
                  </div>
                  <div className="flex flex-col sm:flex-row items-center justify-center gap-2 text-xs">
                    <span className="text-slate-500">Saran:</span>
                    <button
                      onClick={() => { setFormDay('Selasa'); setFormDate(upcomingDateOf('Selasa')); setStep('form'); }}
                      className="text-blue-700 hover:underline font-semibold"
                    >Coba hari Selasa</button>
                    <span className="text-slate-300">|</span>
                    <button
                      onClick={() => { setFormMinCapacity(Math.max(1, formMinCapacity - 10)); setStep('form'); }}
                      className="text-blue-700 hover:underline font-semibold"
                    >Kurangi kapasitas minimum</button>
                    <span className="text-slate-300">|</span>
                    <button onClick={() => setStep('form')} className="text-blue-700 hover:underline font-semibold">
                      Ubah jam
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Ditemukan <strong className="text-slate-800">{availableRooms.length} ruang kosong</strong> yang sesuai</span>
                    <span className="text-[10px]">Diurutkan berdasarkan kesesuaian kapasitas</span>
                  </div>
                  <div className="space-y-2.5">
                    {availableRooms.map((room) => (
                      <div
                        key={room.code}
                        className="border border-slate-200 rounded-xl p-3.5 hover:border-blue-400 hover:bg-blue-50/30 transition-all group cursor-pointer"
                        onClick={() => handleSelectRoom(room)}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-black text-sm text-slate-900 font-mono">{room.code}</span>
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                room.dept === 'GKB' ? 'bg-amber-100 text-amber-800 border-amber-200' : 'bg-sky-100 text-sky-800 border-sky-200'
                              }`}>
                                {room.dept === 'GKB' ? 'GKB Bersama' : `Prodi ${room.dept}`}
                              </span>
                              {room.floor === 1 && (
                                <span className="text-[10px] font-bold bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded-full border border-emerald-200">
                                  ♿ Aksesibel
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-600 mt-0.5">{room.name}</div>
                            <div className="flex flex-wrap items-center gap-3 mt-2 text-xs text-slate-500">
                              <span className="flex items-center gap-1">
                                <Building className="w-3 h-3 text-slate-400" />
                                <span>{room.building}</span>
                              </span>
                              <span className="flex items-center gap-1">
                                <MapPin className="w-3 h-3 text-slate-400" />
                                <span>Lantai {room.floor}</span>
                              </span>
                              <span className="flex items-center gap-1">
                                <Users className="w-3 h-3 text-slate-400" />
                                <span className={`font-semibold ${room.capacity >= course.enrolled ? 'text-emerald-700' : 'text-amber-600'}`}>
                                  {room.capacity} Kursi
                                </span>
                                {room.capacity >= course.enrolled && (
                                  <Check className="w-3 h-3 text-emerald-500" />
                                )}
                              </span>
                            </div>
                            <div className="mt-2 flex flex-wrap gap-1">
                              {room.facilities.slice(0, 3).map((f) => (
                                <span key={f} className="text-[10px] bg-slate-100 text-slate-600 px-2 py-0.5 rounded-md">{f}</span>
                              ))}
                            </div>
                          </div>
                          <button className="shrink-0 mt-1 px-3 py-1.5 text-xs font-bold text-white bg-[#082c78] group-hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap">
                            Pilih Ruang →
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {step === 'confirm' && selectedRoom && (
            <div className="space-y-4">
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 text-center space-y-1">
                <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto" />
                <div className="font-bold text-slate-900">Konfirmasi Pemilihan Ruang Pengganti</div>
                <p className="text-xs text-slate-500">
                  Periksa rincian jadwal pengganti di bawah ini sebelum mengirimkan konfirmasi.
                </p>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden text-xs">
                <div className="bg-slate-50 px-4 py-2.5 font-bold text-slate-700 text-[11px] uppercase tracking-wider">
                  Detail Pengajuan Ruang Pengganti
                </div>
                <div className="divide-y divide-slate-100">
                  <div className="grid grid-cols-2 gap-x-4 px-4 py-3">
                    <div>
                      <div className="text-slate-400 text-[10px] font-semibold uppercase tracking-wider">Mata Kuliah</div>
                      <div className="font-bold text-slate-900 mt-0.5">{course.name}</div>
                      <div className="text-slate-500 font-mono">{course.code} • {course.classLabel}</div>
                    </div>
                    <div>
                      <div className="text-slate-400 text-[10px] font-semibold uppercase tracking-wider">Jumlah Peserta</div>
                      <div className="font-bold text-slate-900 mt-0.5">{course.enrolled} Mahasiswa</div>
                      <div className={`font-semibold ${selectedRoom.capacity >= course.enrolled ? 'text-emerald-600' : 'text-amber-600'}`}>
                        {selectedRoom.capacity >= course.enrolled ? '✓ Kapasitas ruang mencukupi' : '⚠ Kapasitas ruang lebih kecil'}
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 px-4 py-3">
                    <div>
                      <div className="text-slate-400 text-[10px] font-semibold uppercase tracking-wider">Ruang Semula</div>
                      <div className="font-bold text-slate-500 mt-0.5 line-through">{course.roomName}</div>
                      <div className="text-slate-400">Jadwal resmi semester</div>
                    </div>
                    <div>
                      <div className="text-slate-400 text-[10px] font-semibold uppercase tracking-wider">Ruang Pengganti</div>
                      <div className="font-bold text-emerald-700 mt-0.5">{selectedRoom.code}</div>
                      <div className="text-slate-600">Lt. {selectedRoom.floor} • {selectedRoom.building}</div>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 px-4 py-3">
                    <div>
                      <div className="text-slate-400 text-[10px] font-semibold uppercase tracking-wider">Waktu Semula</div>
                      <div className="font-bold text-slate-500 mt-0.5">{originalDay}, {course.sessionTime}</div>
                    </div>
                    <div>
                      <div className="text-slate-400 text-[10px] font-semibold uppercase tracking-wider">Waktu Pelaksanaan Baru</div>
                      <div className="font-bold text-blue-700 mt-0.5">
                        {formDate && new Date(formDate).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}, {formTimeStart} – {formTimeEnd}
                      </div>
                    </div>
                  </div>
                  <div className="px-4 py-3">
                    <div className="text-slate-400 text-[10px] font-semibold uppercase tracking-wider mb-1.5">Fasilitas Ruang Pengganti</div>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedRoom.facilities.map((f) => (
                        <span key={f} className="text-[10px] bg-blue-50 text-blue-700 px-2 py-0.5 rounded-md border border-blue-100">{f}</span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <button
                onClick={() => setStep('results')}
                className="text-xs text-slate-500 hover:text-blue-700 hover:underline flex items-center gap-1"
              >
                ← Kembali pilih ruang lain
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-slate-200 px-6 py-4 flex items-center justify-between gap-3 shrink-0 bg-slate-50">
          <button onClick={onClose} className="text-xs font-semibold text-slate-600 hover:text-slate-900 px-4 py-2 rounded-xl hover:bg-slate-100 transition-colors">
            Batal
          </button>
          <div className="flex items-center gap-2">
            {step === 'form' && (
              <button
                onClick={handleSearch}
                className="flex items-center gap-2 px-5 py-2 text-xs font-bold text-white bg-[#082c78] hover:bg-blue-800 rounded-xl transition-colors shadow-xs"
              >
                <Search className="w-3.5 h-3.5" />
                <span>Cari Ruang Kosong</span>
              </button>
            )}
            {step === 'results' && availableRooms.length === 0 && (
              <button
                onClick={() => setStep('form')}
                className="flex items-center gap-2 px-5 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-xl transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Ubah Kriteria Pencarian</span>
              </button>
            )}
            {step === 'confirm' && (
              <button
                onClick={handleConfirm}
                className="flex items-center gap-2 px-5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl transition-colors shadow-xs"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{userRole === 'dosen' ? 'Ajukan Ruang Pengganti' : 'Konfirmasi Ruang Pengganti'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

// ─── Pop-up Modal Cari Ruang Kosong Umum (Flow 3-Step: Form -> Results -> Confirm) ──
interface CariRuangKosongModalProps {
  userRole: string;
  userProdi: 'SI' | 'IF' | 'TK';
  allRooms: RoomDefinition[];
  dayDateMapping: Record<'Senin' | 'Selasa' | 'Rabu' | 'Kamis' | 'Jumat', { dateStr: string; displayDate: string }>;
  defaultDate?: string;
  onClose: () => void;
  showToast: (msg: string, type?: 'success' | 'info' | 'error' | 'warning' | any) => void;
}

const CariRuangKosongModal: React.FC<CariRuangKosongModalProps> = ({
  userRole,
  userProdi,
  allRooms,
  dayDateMapping,
  defaultDate,
  onClose,
  showToast,
}) => {
  const [step, setStep] = useState<'form' | 'results' | 'confirm'>('form');

  // Form states - ONLY uses Tanggal Pelaksanaan
  const [formDate, setFormDate] = useState<string>(clampSearchDate(defaultDate));
  const [formTimeStart, setFormTimeStart] = useState('07:30');
  const [formTimeEnd, setFormTimeEnd] = useState('09:10');
  const [formMinCapacity, setFormMinCapacity] = useState(30);
  const [formBuilding, setFormBuilding] = useState<'Semua' | 'Gedung G' | 'Gedung H'>('Semua');
  const [formAccessibility, setFormAccessibility] = useState(false);
  const [usageActivity, setUsageActivity] = useState('Belajar Mandiri & Diskusi Akademik');

  // Validation error (E1 flow)
  const [validationError, setValidationError] = useState<string | null>(null);

  // Selected room
  const [selectedRoom, setSelectedRoom] = useState<RoomDefinition | null>(null);
  // UC-18: Prodi Pemohon untuk mencari Ruang Alternatif Prodi Lain (khusus Admin)
  const [altProdiMode, setAltProdiMode] = useState<'ALL' | 'SI' | 'IF' | 'TK'>('ALL');
  // UC-17: Jenis penggantian & opsi ruang alternatif prodi lain (khusus Admin)
  const [replacementScope, setReplacementScope] = useState<'Sementara' | 'Permanen'>('Sementara');
  const [showAltProdi, setShowAltProdi] = useState<boolean>(userRole === 'admin');

  const timeToMin = (t: string) => {
    const [h, m] = t.split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  };

  const SESSION_TIMES = [
    { key: 'sesi1', start: '07:30', end: '09:10' },
    { key: 'sesi2', start: '09:20', end: '11:00' },
    { key: 'sesi3', start: '11:10', end: '12:50' },
    { key: 'sesi4', start: '13:30', end: '15:10' },
    { key: 'sesi5', start: '15:30', end: '17:10' },
  ];

  const getDayFromDate = (dateStr: string): 'Senin' | 'Selasa' | 'Rabu' | 'Kamis' | 'Jumat' => {
    if (!dateStr) return 'Senin';
    const d = new Date(dateStr).getDay();
    const map: Record<number, 'Senin' | 'Selasa' | 'Rabu' | 'Kamis' | 'Jumat'> = {
      1: 'Senin', 2: 'Selasa', 3: 'Rabu', 4: 'Kamis', 5: 'Jumat',
    };
    return map[d] || 'Senin';
  };

  // Available rooms calculation
  const availableRooms = useMemo(() => {
    if (step !== 'results') return [];

    const computedDay = getDayFromDate(formDate);
    const reqStart = timeToMin(formTimeStart);
    const reqEnd = timeToMin(formTimeEnd);
    const conflictingSessions = SESSION_TIMES
      .filter((s) => reqStart < timeToMin(s.end) && reqEnd > timeToMin(s.start))
      .map((s) => s.key);

    return allRooms
      .filter((room) => {
        // Sistem hanya menggunakan Gedung G & Gedung H (tanpa GKB dan tanpa Lab)
        if ((room.dept === 'GKB' && !room.isShared) || room.building === 'GKB' || room.type === 'Lab') return false;

        // 1. Hak Akses: Admin bisa melihat semua ruang atau ruang alternatif prodi lain (UC-18)
        if (userRole === 'admin') {
          if (!room.isShared && altProdiMode !== 'ALL' && room.dept === altProdiMode) return false;
        } else {
          if (!room.isShared && room.dept !== userProdi) return false;
        }

        // 2. Filter Gedung (Gedung G / Gedung H)
        const roomGedung = room.code.startsWith('H') ? 'Gedung H' : 'Gedung G';
        if (formBuilding !== 'Semua' && roomGedung !== formBuilding) return false;

        // 3. Aksesibilitas
        if (formAccessibility && room.floor !== 1) {
          return false;
        }

        // 4. Kapasitas
        if (room.capacity < formMinCapacity) return false;

        // 5. Bebas bentrok pada sesi waktu terpilih
        const daySched = room.schedules[computedDay] || {};
        const hasConflict = conflictingSessions.some((sk) => !!(daySched as any)[sk]);
        if (hasConflict) return false;

        return true;
      })
      .sort((a, b) => a.capacity - b.capacity);
  }, [step, formDate, formTimeStart, formTimeEnd, formMinCapacity, formBuilding, formAccessibility, userRole, userProdi, altProdiMode, allRooms]);

  const handleSearch = () => {
    if (!formDate) {
      setValidationError('Tanggal pelaksanaan wajib diisi.');
      return;
    }
    if (isBeforeToday(formDate)) {
      setValidationError(`Pencarian hanya bisa mulai hari ini (${formatDdMmYyyy(todayIso())}).`);
      return;
    }
    if (!formTimeStart || !formTimeEnd) {
      setValidationError('Jam mulai dan jam selesai wajib diisi.');
      return;
    }
    const start = timeToMin(formTimeStart);
    const end = timeToMin(formTimeEnd);
    if (end <= start) {
      setValidationError('Jam selesai harus lebih akhir dari jam mulai.');
      return;
    }
    if (end - start < 30) {
      setValidationError('Durasi minimal pencarian ruang adalah 30 menit.');
      return;
    }
    setValidationError(null);
    setStep('results');
  };

  const handleSelectRoom = (room: RoomDefinition) => {
    setSelectedRoom(room);
    setStep('confirm');
  };

  const handleConfirm = () => {
    if (!selectedRoom) return;
    const formattedDate = formDate
      ? new Date(formDate).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })
      : '';
    showToast(
      `Berhasil! Ruang ${selectedRoom.code} (${selectedRoom.name}) berhasil dipilih untuk kegiatan "${usageActivity}" pada tanggal ${formattedDate} (${formTimeStart}–${formTimeEnd}).`,
      'success'
    );
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm animate-in fade-in duration-150">
      <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="bg-emerald-700 text-white px-6 py-4 flex items-start justify-between gap-4 shrink-0">
          <div>
            <div className="flex items-center gap-2 text-emerald-100 text-xs font-semibold mb-1">
              <Search className="w-3.5 h-3.5" />
              <span>Cari Ruang Kosong (Monitoring &amp; Peminjaman Ruang)</span>
            </div>
            <h2 className="text-base font-black leading-snug">Pencarian Ruang Kosong Luang</h2>
            <p className="text-xs text-emerald-100 mt-0.5">
              Identifikasi ruang yang tidak terpakai pada slot waktu untuk kebutuhan kegiatan akademik &amp; mandiri
            </p>
          </div>
          <button
            onClick={onClose}
            className="shrink-0 w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Step Indicator */}
        <div className="px-6 pt-4 pb-2 shrink-0 border-b border-slate-100">
          <div className="flex items-center gap-2 text-xs">
            {(['form', 'results', 'confirm'] as const).map((s, i) => (
              <React.Fragment key={s}>
                <div className={`flex items-center gap-1.5 ${step === s ? 'text-emerald-700 font-bold' : step > s ? 'text-emerald-600 font-semibold' : 'text-slate-400'}`}>
                  <div className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black shrink-0 ${
                    step === s ? 'bg-emerald-700 text-white' :
                    (step === 'results' && s === 'form') || (step === 'confirm' && (s === 'form' || s === 'results')) ? 'bg-emerald-500 text-white' :
                    'bg-slate-200 text-slate-500'
                  }`}>
                    {(step === 'results' && s === 'form') || (step === 'confirm' && (s === 'form' || s === 'results'))
                      ? <Check className="w-3 h-3" /> : i + 1}
                  </div>
                  <span className="hidden sm:inline">
                    {s === 'form' ? 'Kriteria Pencarian' : s === 'results' ? 'Pilih Ruang' : 'Konfirmasi'}
                  </span>
                </div>
                {i < 2 && <ChevronRight className="w-3 h-3 text-slate-300 shrink-0" />}
              </React.Fragment>
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
          {step === 'form' && (
            <div className="space-y-4">
              {validationError && (
                <div className="flex items-start gap-2.5 bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-700">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-500" />
                  <div>
                    <div className="font-bold">Masukan Tidak Valid</div>
                    <div className="mt-0.5">{validationError} Silakan perbaiki dan coba lagi.</div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">

                {/* Tanggal Pelaksanaan */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Tanggal Pelaksanaan <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="date"
                    min={todayIso()}
                    value={formDate}
                    onChange={(e) => {
                      setFormDate(e.target.value);
                      setValidationError(null);
                    }}
                    className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2.5 text-slate-800 bg-white focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-200 font-bold"
                  />
                </div>

                {/* Gedung */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Gedung (Opsional)</label>
                  <select
                    value={formBuilding}
                    onChange={(e) => setFormBuilding(e.target.value as any)}
                    className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2.5 text-slate-800 bg-white focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-200"
                  >
                    <option value="Semua">Semua Gedung</option>
                    <option value="Gedung G">Gedung G</option>
                    <option value="Gedung H">Gedung H</option>
                  </select>
                </div>

                {/* Jam Mulai */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Jam Mulai <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="time"
                    value={formTimeStart}
                    onChange={(e) => { setFormTimeStart(e.target.value); setValidationError(null); }}
                    className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2.5 text-slate-800 bg-white focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-200"
                  />
                </div>

                {/* Jam Selesai */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Jam Selesai <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="time"
                    value={formTimeEnd}
                    onChange={(e) => { setFormTimeEnd(e.target.value); setValidationError(null); }}
                    className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2.5 text-slate-800 bg-white focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-200"
                  />
                </div>

                {/* Kapasitas minimum */}
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Kapasitas Minimum Kursi
                  </label>
                  <div className="relative">
                    <Users className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="number"
                      min={1}
                      max={150}
                      value={formMinCapacity}
                      onChange={(e) => setFormMinCapacity(Number(e.target.value))}
                      className="w-full pl-9 pr-3 text-xs border border-slate-200 rounded-xl py-2.5 text-slate-800 bg-white focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-200"
                      placeholder="Min. kapasitas peserta"
                    />
                  </div>
                </div>

                {/* Aksesibilitas */}
                <div className="sm:col-span-2 pt-1">
                  <label className="flex items-center gap-2.5 cursor-pointer group">
                    <div
                      onClick={() => setFormAccessibility(!formAccessibility)}
                      className={`w-9 h-5 rounded-full transition-colors relative ${formAccessibility ? 'bg-emerald-600' : 'bg-slate-200'}`}
                    >
                      <div className={`w-3.5 h-3.5 rounded-full bg-white absolute top-0.75 transition-all shadow-xs ${formAccessibility ? 'left-4.5' : 'left-0.75'}`} />
                    </div>
                    <span className="text-xs text-slate-700 group-hover:text-slate-900">
                      Ramah Disabilitas (Lantai 1 / Akses Kursi Roda)
                    </span>
                  </label>
                </div>
              </div>

            </div>
          )}

          {step === 'results' && (
            <div className="space-y-3">
              <div className="bg-slate-50 rounded-xl border border-slate-200 p-3 flex flex-wrap items-center gap-2 text-xs">
                <span className="font-bold text-slate-600">Filter aktif:</span>
                {formDate && (
                  <span className="bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full font-semibold border border-emerald-200">
                    {new Date(formDate).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}
                  </span>
                )}
                <span className="bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full font-semibold border border-emerald-200">{formTimeStart} – {formTimeEnd}</span>
                <span className="bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full font-semibold border border-emerald-200">Min. {formMinCapacity} kursi</span>
                {formBuilding !== 'Semua' && (
                  <span className="bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full font-semibold border border-emerald-200">{formBuilding}</span>
                )}
                {formAccessibility && (
                  <span className="bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full font-semibold border border-emerald-200">Ramah Disabilitas</span>
                )}
                <button
                  onClick={() => setStep('form')}
                  className="ml-auto flex items-center gap-1 text-slate-500 hover:text-emerald-700 font-semibold"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Ubah Kriteria</span>
                </button>
              </div>

              {availableRooms.length === 0 ? (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 text-center space-y-3">
                  <div className="w-12 h-12 mx-auto rounded-full bg-amber-100 flex items-center justify-center">
                    <AlertCircle className="w-6 h-6 text-amber-500" />
                  </div>
                  <div>
                    <div className="font-bold text-slate-900 text-sm">Tidak Ada Ruang Kosong</div>
                    <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                      Tidak ditemukan ruang yang luang pada tanggal <strong>{new Date(formDate).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}, {formTimeStart}–{formTimeEnd}</strong> dengan kapasitas minimal {formMinCapacity} kursi.
                    </p>
                  </div>
                  <div className="flex flex-col sm:flex-row items-center justify-center gap-2 text-xs">
                    <span className="text-slate-500">Saran:</span>
                    <button
                      onClick={() => { setFormMinCapacity(Math.max(1, formMinCapacity - 10)); setStep('form'); }}
                      className="text-emerald-700 hover:underline font-semibold"
                    >Kurangi kapasitas minimum</button>
                    <span className="text-slate-300">|</span>
                    <button onClick={() => setStep('form')} className="text-emerald-700 hover:underline font-semibold">
                      Ubah jam atau tanggal
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Ditemukan <strong className="text-slate-800">{availableRooms.length} ruang kosong</strong> yang luang</span>
                    <span className="text-[10px]">Diurutkan berdasarkan kapasitas</span>
                  </div>
                  <div className="space-y-2.5">
                    {availableRooms.map((room) => (
                      <div
                        key={room.code}
                        className="border border-slate-200 rounded-xl p-3.5 hover:border-emerald-400 hover:bg-emerald-50/20 transition-all group"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-black text-sm text-slate-900 font-mono">{room.code}</span>
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                room.dept === 'GKB' ? 'bg-amber-100 text-amber-800 border-amber-200' : room.dept === 'SI' ? 'bg-orange-100 text-orange-800 border-orange-200' : room.dept === 'IF' ? 'bg-blue-100 text-blue-900 border-blue-200' : 'bg-green-100 text-green-800 border-green-200'
                              }`}>
                                {room.dept === 'GKB' ? 'GKB Bersama' : `Prodi ${room.dept}`}
                              </span>
                              {room.floor === 1 && (
                                <span className="text-[10px] font-bold bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded-full border border-emerald-200">
                                  ♿ Aksesibel
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-600 mt-0.5">{room.name}</div>
                            <div className="flex flex-wrap items-center gap-3 mt-2 text-xs text-slate-500">
                              <span className="flex items-center gap-1">
                                <Building className="w-3 h-3 text-slate-400" />
                                <span>{room.building}</span>
                              </span>
                              <span className="flex items-center gap-1">
                                <MapPin className="w-3 h-3 text-slate-400" />
                                <span>Lantai {room.floor}</span>
                              </span>
                              <span className="flex items-center gap-1">
                                <Users className="w-3 h-3 text-slate-400" />
                                <span className="font-semibold text-emerald-700">
                                  {room.capacity} Kursi
                                </span>
                              </span>
                            </div>
                            <div className="mt-2 flex flex-wrap gap-1">
                              {room.facilities.slice(0, 3).map((f) => (
                                <span key={f} className="text-[10px] bg-slate-100 text-slate-600 px-2 py-0.5 rounded-md">{f}</span>
                              ))}
                            </div>
                          </div>
                          {false && (
                          <div className="flex flex-col gap-1.5 shrink-0">
                            <button
                              onClick={() => handleSelectRoom(room)}
                              className="px-3.5 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors whitespace-nowrap shadow-xs"
                            >
                              Pilih Ruang →
                            </button>
                          </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {step === 'confirm' && selectedRoom && (
            <div className="space-y-4">
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 text-center space-y-1">
                <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
                <div className="font-bold text-slate-900">Konfirmasi Pemilihan Ruang Kosong</div>
                <p className="text-xs text-slate-500">
                  Rincian ruang terpilih untuk penggunaan pada slot waktu yang ditentukan
                </p>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden text-xs">
                <div className="bg-slate-50 px-4 py-2.5 font-bold text-slate-700 text-[11px] uppercase tracking-wider">
                  Rincian Ruangan
                </div>
                <div className="divide-y divide-slate-100">
                  <div className="grid grid-cols-2 gap-x-4 px-4 py-3">
                    <div>
                      <div className="text-slate-400 text-[10px] font-semibold uppercase tracking-wider">Ruang Terpilih</div>
                      <div className="font-bold text-emerald-800 text-sm mt-0.5">{selectedRoom.code}</div>
                      <div className="text-slate-600">{selectedRoom.name}</div>
                    </div>
                    <div>
                      <div className="text-slate-400 text-[10px] font-semibold uppercase tracking-wider">Kapasitas Kursi</div>
                      <div className="font-bold text-slate-900 mt-0.5">{selectedRoom.capacity} Kursi</div>
                      <div className="text-emerald-700 font-semibold">Tersedia / Bebas Bentrok</div>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 px-4 py-3">
                    <div>
                      <div className="text-slate-400 text-[10px] font-semibold uppercase tracking-wider">Lokasi Gedung</div>
                      <div className="font-semibold text-slate-800 mt-0.5">{selectedRoom.building} • Lantai {selectedRoom.floor}</div>
                      <div className="text-slate-500">{selectedRoom.dept === 'GKB' ? 'Gedung Kuliah Bersama' : `Departemen ${selectedRoom.dept}`}</div>
                    </div>
                    <div>
                      <div className="text-slate-400 text-[10px] font-semibold uppercase tracking-wider">Waktu Pelaksanaan</div>
                      <div className="font-bold text-slate-900 mt-0.5">
                        {new Date(formDate).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}
                      </div>
                      <div className="text-emerald-700 font-semibold">{formTimeStart} – {formTimeEnd}</div>
                    </div>
                  </div>
                  <div className="px-4 py-3">
                    <label className="block text-slate-600 text-[11px] font-bold mb-1">Keperluan Penggunaan Ruang</label>
                    <input
                      type="text"
                      value={usageActivity}
                      onChange={(e) => setUsageActivity(e.target.value)}
                      placeholder="Contoh: Belajar mandiri, Rapat kelompok, Kegiatan praktikum susulan..."
                      className="w-full text-xs border border-slate-200 rounded-lg p-2 text-slate-800 bg-white focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                  <div className="px-4 py-3">
                    <div className="text-slate-400 text-[10px] font-semibold uppercase tracking-wider mb-1.5">Fasilitas Ruang</div>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedRoom.facilities.map((f) => (
                        <span key={f} className="text-[10px] bg-slate-100 text-slate-700 px-2 py-0.5 rounded-md border border-slate-200">{f}</span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <button
                onClick={() => setStep('results')}
                className="text-xs text-slate-500 hover:text-emerald-700 hover:underline flex items-center gap-1"
              >
                ← Kembali pilih ruang lain
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-slate-200 px-6 py-4 flex items-center justify-between gap-3 shrink-0 bg-slate-50">
          <button onClick={onClose} className="text-xs font-semibold text-slate-600 hover:text-slate-900 px-4 py-2 rounded-xl hover:bg-slate-100 transition-colors">
            Batal
          </button>
          <div className="flex items-center gap-2">
            {step === 'form' && (
              <button
                onClick={handleSearch}
                className="flex items-center gap-2 px-5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl transition-colors shadow-xs"
              >
                <Search className="w-3.5 h-3.5" />
                <span>Cari Ruang Kosong</span>
              </button>
            )}
            {step === 'results' && availableRooms.length === 0 && (
              <button
                onClick={() => setStep('form')}
                className="flex items-center gap-2 px-5 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-xl transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Ubah Kriteria Pencarian</span>
              </button>
            )}
            {step === 'confirm' && (
              <button
                onClick={handleConfirm}
                className="flex items-center gap-2 px-5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl transition-colors shadow-xs"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Konfirmasi Pemilihan Ruang</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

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
  const [minCapacity, setMinCapacity] = useState(0);
  const [building, setBuilding] = useState<'Semua' | 'G' | 'H'>('Semua');
  const [accessibleOnly, setAccessibleOnly] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AvailableRoomsByDayResponse | null>(null);

  const dayName = hariDariTanggal(date);
  const isWeekend = dayName === 'Sabtu' || dayName === 'Minggu';

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!date) {
      setError('Tanggal wajib diisi.');
      return;
    }
    if (isBeforeToday(date)) {
      setError(`Pencarian hanya bisa mulai hari ini (${formatDdMmYyyy(todayIso())}).`);
      return;
    }
    if (isWeekend) {
      setError(`Tanggal yang dipilih jatuh pada hari ${dayName}. Pilih tanggal Senin sampai Jumat.`);
      return;
    }
    if (!timeStart || !timeEnd || toMinutes(timeEnd) <= toMinutes(timeStart)) {
      setError('Jam selesai harus lebih akhir dari jam mulai.');
      return;
    }
    setError(null);
    setIsSearching(true);
    try {
      const res = await apiService.findAvailableRoomsByDay({
        tanggal: date,
        jam_mulai: timeStart,
        jam_selesai: timeEnd,
        min_kapasitas: minCapacity || 0,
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
    'w-full text-xs px-2.5 py-2 border border-slate-200 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-cari-ruang-title"
    >
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="bg-emerald-700 text-white px-6 py-4 flex items-start justify-between gap-4 shrink-0">
          <div>
            <h2 id="admin-cari-ruang-title" className="text-base font-black leading-snug">Cari Ruang Kosong</h2>
            <p className="text-xs text-emerald-100 mt-0.5">
              Berdasarkan jadwal nyata pada tanggal yang dipilih: jadwal kuliah rutin dan pertemuan pengganti.
            </p>
          </div>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-emerald-600" aria-label="Tutup">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSearch} className="p-5 space-y-3 border-b border-slate-100 shrink-0">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="col-span-2">
              <label htmlFor="acr-tanggal" className="block text-[11px] font-semibold text-slate-600 mb-1">
                Tanggal{dayName && <span className={isWeekend ? 'text-rose-600' : 'text-slate-400'}> ({dayName})</span>}
              </label>
              <input
                id="acr-tanggal"
                type="date"
                min={todayIso()}
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className={fieldClass}
                required
              />
            </div>
            <div>
              <label htmlFor="acr-mulai" className="block text-[11px] font-semibold text-slate-600 mb-1">Jam Mulai</label>
              <input
                id="acr-mulai"
                type="time"
                min="07:30"
                max="17:40"
                value={timeStart}
                onChange={(e) => setTimeStart(e.target.value)}
                className={fieldClass}
                required
              />
            </div>
            <div>
              <label htmlFor="acr-selesai" className="block text-[11px] font-semibold text-slate-600 mb-1">Jam Selesai</label>
              <input
                id="acr-selesai"
                type="time"
                min="07:30"
                max="17:40"
                value={timeEnd}
                onChange={(e) => setTimeEnd(e.target.value)}
                className={fieldClass}
                required
              />
            </div>
            <div>
              <label htmlFor="acr-kapasitas" className="block text-[11px] font-semibold text-slate-600 mb-1">Kapasitas Min.</label>
              <input
                id="acr-kapasitas"
                type="number"
                min={0}
                value={minCapacity}
                onChange={(e) => setMinCapacity(Math.max(0, Number(e.target.value) || 0))}
                className={fieldClass}
              />
            </div>
            <div>
              <label htmlFor="acr-gedung" className="block text-[11px] font-semibold text-slate-600 mb-1">Gedung</label>
              <select id="acr-gedung" value={building} onChange={(e) => setBuilding(e.target.value as 'Semua' | 'G' | 'H')} className={fieldClass}>
                <option value="Semua">Semua Gedung</option>
                <option value="G">Gedung G</option>
                <option value="H">Gedung H</option>
              </select>
            </div>
            <label className="col-span-2 flex items-center gap-2 self-end pb-2 text-xs font-semibold text-slate-700 cursor-pointer">
              <input
                id="acr-ramah"
                type="checkbox"
                checked={accessibleOnly}
                onChange={(e) => setAccessibleOnly(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300"
              />
              Hanya ruang ramah disabilitas
            </label>
          </div>
          {error && (
            <div className="text-xs text-rose-700 bg-rose-50 border border-rose-100 rounded-lg px-3 py-2 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isSearching}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-60"
            >
              <Search className="w-3.5 h-3.5" />
              {isSearching ? 'Mencari...' : 'Cari Ruang Kosong'}
            </button>
          </div>
        </form>

        <div className="p-5 overflow-y-auto min-h-[120px]">
          {!result && !isSearching && (
            <p className="text-xs text-slate-500 text-center py-6">
              Pilih hari dan jam, lalu tekan <strong>Cari Ruang Kosong</strong>.
            </p>
          )}
          {result && (
            <div className="space-y-3">
              <p className="text-xs text-slate-600">
                <strong className="text-slate-900">{result.rooms.length}</strong> dari {result.total_ruang_sesuai_kriteria} ruang
                yang sesuai kriteria kosong pada{' '}
                <strong>
                  {result.hari}
                  {result.tanggal
                    ? `, ${new Date(`${result.tanggal}T00:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}`
                    : ''}
                  , {result.jam_mulai}–{result.jam_selesai}
                </strong>
                .
              </p>
              {result.rooms.length === 0 ? (
                <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-3">
                  Tidak ada ruang kosong pada waktu tersebut. Coba sesi lain, kurangi kapasitas minimum, atau pilih semua gedung.
                </div>
              ) : (
                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {result.rooms.map((r) => (
                    <li key={r.id_ruang} className="border border-slate-200 rounded-lg p-3 flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-slate-900">{r.kode_ruang}</div>
                        <div className="text-[11px] text-slate-500">
                          {r.gedung} • Lantai {r.lantai} • {r.kapasitas} kursi
                        </div>
                      </div>
                      <span
                        className={`shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                          r.ramah_disabilitas ? 'bg-blue-50 text-blue-700' : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {r.ramah_disabilitas ? 'Ramah disabilitas' : 'Akses tangga'}
                      </span>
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

export const HeatmapRuangPage: React.FC = () => {
  const {
    currentUser,
    currentRole,
    setIsRoomReplacementModalOpen,
    showToast,
    setActivePage,
    rooms: ctxRooms,
    schedule: ctxSchedule,
    backendStatus,
    latestCPSATResult,
  } = useApp();

  // Data ruang & jadwal diambil dari database (MySQL) saat backend terhubung.
  const isDbConnected = backendStatus === 'connected';
  // Semua peran (termasuk admin) memakai jadwal nyata per tanggal: rutin + pertemuan pengganti.
  const isAdmin = currentRole === 'admin';
  const baseRooms = useMemo<RoomDefinition[]>(() => {
    // Tanpa koneksi database tidak ada data yang ditampilkan (tidak memakai data contoh)
    if (!isDbConnected) return [];
    return buildRoomsFromDb(ctxRooms, latestCPSATResult ? ctxSchedule : []);
  }, [isDbConnected, ctxRooms, ctxSchedule, latestCPSATResult]);

  // Detect user's prodi from profile (SI, IF, or TK)
  const userProdiKey = useMemo<'SI' | 'IF' | 'TK'>(() => {
    const dept = (currentUser.department || '').toLowerCase();
    if (dept.includes('informatika') || dept.includes('if')) return 'IF';
    if (dept.includes('komputer') || dept.includes('tk')) return 'TK';
    return 'SI'; // Default for Dr. Rahmad & Faris Alfath (Sistem Informasi)
  }, [currentUser]);

  // Active prodi filter: for Dosen & Mahasiswa, this is locked to their own prodi,
  // but we provide a demo switcher so evaluators can test how IF & TK look!
  const [activeProdiView, setActiveProdiView] = useState<'SI' | 'IF' | 'TK' | 'ALL'>(
    'ALL'
  );

  // Tanggal nyata minggu berjalan (bukan data contoh)
  const dayDateMapping = useMemo(() => buildWeekDateMapping(), []);
  const todayName = (['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat'] as const)[new Date().getDay() - 1];
  const [selectedDay, setSelectedDay] = useState<'Senin' | 'Selasa' | 'Rabu' | 'Kamis' | 'Jumat'>(todayName || 'Senin');
  const [selectedDate, setSelectedDate] = useState<string>(dayDateMapping[todayName || 'Senin'].dateStr);
  const [selectedBuilding, setSelectedBuilding] = useState<string>('Semua');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const handleSelectDayWithDate = (day: 'Senin' | 'Selasa' | 'Rabu' | 'Kamis' | 'Jumat') => {
    setSelectedDay(day);
    setSelectedDate(dayDateMapping[day].dateStr);
  };

  const handleDateChange = (newDateStr: string) => {
    setSelectedDate(newDateStr);
    if (!newDateStr) return;
    const d = new Date(newDateStr);
    const dayIndex = d.getDay(); // 0 Sun, 1 Mon, 2 Tue, 3 Wed, 4 Thu, 5 Fri, 6 Sat
    if (dayIndex === 1) setSelectedDay('Senin');
    else if (dayIndex === 2) setSelectedDay('Selasa');
    else if (dayIndex === 3) setSelectedDay('Rabu');
    else if (dayIndex === 4) setSelectedDay('Kamis');
    else if (dayIndex === 5) setSelectedDay('Jumat');
  };

  // Okupansi ruang pada tanggal terpilih (jadwal rutin + pertemuan pengganti dari database)
  const [dateItems, setDateItems] = useState<OkupansiItem[] | null>(null);
  const [okupansiVersion, setOkupansiVersion] = useState(0);
  const refreshOkupansi = useCallback(() => setOkupansiVersion((v) => v + 1), []);
  useEffect(() => {
    if (!isDbConnected || !selectedDate) {
      setDateItems(null);
      return;
    }
    let cancelled = false;
    apiService
      .getOkupansiTanggal(selectedDate)
      .then((res) => !cancelled && setDateItems(res.items))
      .catch(() => !cancelled && setDateItems(null));
    return () => {
      cancelled = true;
    };
  }, [isDbConnected, selectedDate, okupansiVersion]);

  const allRooms = useMemo<RoomDefinition[]>(
    () => (isDbConnected && dateItems ? applyDateOccupancy(baseRooms, dateItems, selectedDay) : baseRooms),
    [isDbConnected, dateItems, baseRooms, selectedDay]
  );

  // Kelas yang diampu dosen (untuk pengajuan pengganti dari slot kosong)
  const [myClasses, setMyClasses] = useState<JadwalSayaKelas[]>([]);
  const loadMyClasses = useCallback(() => {
    if (currentRole !== 'dosen' || !isDbConnected || !currentUser.email) return;
    apiService
      .getJadwalSaya(currentUser.email)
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
  const [slotDate, setSlotDate] = useState<string>('');
  const [isSavingSlot, setIsSavingSlot] = useState(false);

  // Modal states
  const [selectedCourseDetail, setSelectedCourseDetail] = useState<CourseScheduleCell | null>(null);
  const [replacementModalCourse, setReplacementModalCourse] = useState<CourseScheduleCell | null>(null);
  const [isGeneralSearchModalOpen, setIsGeneralSearchModalOpen] = useState(false);
  const [selectedSlotForBooking, setSelectedSlotForBooking] = useState<{
    room: RoomDefinition;
    start: string; // "HH:MM" awal slot 50 menit yang diklik
    end: string;
    sessionLabel: string;
  } | null>(null);

  // Dosen replacement form state
  const [replacementCourse, setReplacementCourse] = useState('SI-1204 - Basis Data Terdistribusi');
  const [replacementClass, setReplacementClass] = useState('Kelas A');
  const [replacementDate, setReplacementDate] = useState('2024-11-25');
  const [replacementStudents, setReplacementStudents] = useState(45);
  const [replacementReason, setReplacementReason] = useState('Tugas Dinas / Konferensi Luar Kota');

  // Mahasiswa study reservation form state
  const [studentGroup, setStudentGroup] = useState('Kelompok Tugas Akhir / Proyek');
  const [studentActivity, setStudentActivity] = useState('Belajar Mandiri & Diskusi Tugas Besar');
  const [studentHeadcount, setStudentHeadcount] = useState(5);

  const days: Array<'Senin' | 'Selasa' | 'Rabu' | 'Kamis' | 'Jumat'> = [
    'Senin',
    'Selasa',
    'Rabu',
    'Kamis',
    'Jumat',
  ];

  // ── FILTERING: GEDUNG G & H ONLY (TANPA GKB & LAB) ──
  const visibleRooms = useMemo(() => {
    return allRooms.filter((room) => {
      if (room.building === 'GKB' || room.type === 'Lab') {
        return false;
      }

      // 1. Prodi Filter Rule (ruang bersama tetap ditampilkan)
      if (activeProdiView !== 'ALL' && room.dept !== activeProdiView && room.dept !== 'GKB') {
        return false;
      }

      // 2. Building Dropdown Filter (Gedung G & Gedung H)
      const roomGedung = room.code.startsWith('H') ? 'Gedung H' : 'Gedung G';
      if (selectedBuilding !== 'Semua' && roomGedung !== selectedBuilding) return false;

      // 3. Pencarian: hanya kode ruang, nama ruang, dan gedung (sama dengan halaman Inventaris)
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
  }, [allRooms, activeProdiView, selectedBuilding, searchQuery]);

  // Unduh matriks pemakaian ruang dari database (Excel, sesuai filter gedung)
  const [isDownloadingMatrix, setIsDownloadingMatrix] = useState(false);
  const handleDownloadMatrix = async () => {
    if (isDownloadingMatrix) return;
    setIsDownloadingMatrix(true);
    try {
      const filename = await apiService.exportRoomMatrixExcel({
        hari: selectedDay,
        building: selectedBuilding,
        tanggal: selectedDate,
      });
      showToast(`Matriks pemakaian ruang berhasil diunduh (${filename}).`, 'success');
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

  // Handle slot action
  const handleSlotClick = (room: RoomDefinition, start: string, end: string) => {
    setSelectedSlotForBooking({ room, start, end, sessionLabel: `${start}–${end}` });
    if (currentRole === 'dosen' && myClasses.length > 0) {
      const first = myClasses[0];
      setSlotClassId(first.id_jadwal);
      setSlotMeeting(first.current_meeting);
      setSlotDate(clampSearchDate(selectedDate));
    }
  };


  // Submit Dosen Replacement
  const handleConfirmDosenReplacement = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSlotForBooking) return;

    // Mode database: simpan ke pertemuan_kuliah
    if (isDbConnected && currentRole === 'dosen') {
      const cls = myClasses.find((c) => c.id_jadwal === slotClassId);
      if (!cls) {
        showToast('Pilih kelas yang Anda ampu terlebih dahulu.', 'warning');
        return;
      }
      const tanggalPengganti = slotDate || selectedDate;
      if (isBeforeToday(tanggalPengganti)) {
        showToast(`Tanggal pengganti tidak boleh sebelum hari ini (${formatDdMmYyyy(todayIso())}).`, 'warning');
        return;
      }
      // Mulai pada awal slot 50 menit yang diklik, durasi mengikuti durasi kelas
      const jamMulai = selectedSlotForBooking.start;
      const durasi = toMinutes(cls.end_time) - toMinutes(cls.start_time);
      const endMin = toMinutes(jamMulai) + (durasi > 0 ? durasi : 100);
      const jamSelesai = `${String(Math.floor(endMin / 60)).padStart(2, '0')}:${String(endMin % 60).padStart(2, '0')}`;
      setIsSavingSlot(true);
      apiService
        .simpanJadwalPengganti({
          email: currentUser.email,
          id_jadwal: cls.id_jadwal,
          pertemuan_ke: slotMeeting,
          tanggal: tanggalPengganti,
          jam_mulai: jamMulai,
          jam_selesai: jamSelesai,
          id_ruang: Number(selectedSlotForBooking.room.id),
        })
        .then((res) => {
          showToast(res.message, 'success');
          setSelectedSlotForBooking(null);
          afterReplacementSaved();
        })
        .catch((err: any) => showToast(err.message || 'Gagal menyimpan jadwal pengganti.', 'error'))
        .finally(() => setIsSavingSlot(false));
      return;
    }

    showToast('Server belum terhubung ke database. Jadwal pengganti tidak dapat disimpan.', 'error');
  };

  // Submit Student Study Reservation
  const handleConfirmStudentReservation = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSlotForBooking) return;

    showToast(
      `Ruang ${selectedSlotForBooking.room.code} berhasil dipesan untuk kegiatan "${studentActivity}" pada ${selectedDay}, ${selectedSlotForBooking.sessionLabel}!`,
      'success'
    );
    setSelectedSlotForBooking(null);
  };

  // Kelas milik pemilik akun (dosen: nama pengampu dari database; mahasiswa: KRS)
  const normalizeName = (n: string) => n.toLowerCase().replace(/\s+/g, ' ').trim();
  const isOwnClass = (item: CourseScheduleCell): boolean => {
    if (currentRole === 'dosen') {
      const me = normalizeName(currentUser.name || '');
      if (!me) return false;
      return (item.lecturer || '')
        .split(/\n/)
        .some((l) => normalizeName(l).includes(me));
    }
    if (currentRole === 'mahasiswa') {
      const code = item.code.toUpperCase().replace(/\s+/g, '');
      return Object.keys(MAHASISWA_KRS).some((k) => k.toUpperCase().replace(/\s+/g, '') === code);
    }
    return false;
  };

  // Helper for pastel card style based on Department (Exact HeatmapRuangPage Pastel Design)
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
        {own && (
          <div className="mb-0.5 mr-1 inline-block text-[9px] font-extrabold uppercase tracking-wide bg-yellow-400 text-yellow-950 px-1.5 rounded">
            Kelas Saya
          </div>
        )}
        {item.isPengganti && (
          <div className="mb-0.5 inline-block text-[9px] font-extrabold uppercase tracking-wide bg-rose-500 text-white px-1.5 rounded">
            Pengganti P{item.pertemuanKe}
          </div>
        )}
        <div className="font-bold text-xs truncate leading-tight group-hover:text-blue-700 transition-colors">
          {item.name}
        </div>
        <div className="text-[10px] text-slate-600 truncate mt-1 leading-tight">
          {item.classLabel} • {item.lecturer}
        </div>
        <div className="text-[10px] text-slate-500 font-mono mt-0.5">{item.sessionTime}</div>
      </button>
    );
  };

  // Helper component for empty slot (Clean, hover-only "+ Pilih Ruang")
  const RenderEmptySlot: React.FC<{
    room: RoomDefinition;
    start: string;
    end: string;
  }> = ({ room, start, end }) => {
    const sessionLabel = `${start}–${end}`;
    if (currentRole === 'admin' || currentRole === 'mahasiswa') {
      return (
        <div
          className="w-full h-full rounded-lg border border-dashed border-slate-200"
          title={`Slot Kosong: ${room.code} (${sessionLabel})`}
        />
      );
    }
    return (
      <div
        onClick={() => handleSlotClick(room, start, end)}
        className="group relative w-full h-full rounded-lg border border-dashed border-slate-200 hover:border-blue-400 hover:bg-blue-50/50 flex items-center justify-center transition-all cursor-pointer p-1"
        title={`Slot Kosong: ${room.code} (${sessionLabel}) - Klik untuk ${
          currentRole === 'dosen' ? 'ajukan ruang pengganti' : 'cek ruang & reservasi'
        }`}
      >
        <span className="opacity-0 group-hover:opacity-100 transition-opacity inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-blue-700 bg-white border border-blue-200 rounded-md shadow-xs">
          <PlusCircle className="w-3.5 h-3.5 text-blue-600" />
          <span>{currentRole === 'dosen' ? '+ Ajukan Pengganti' : '+ Cek Ruang'}</span>
        </span>
      </div>
    );
  };

  const getProdiFullName = (p: 'SI' | 'IF' | 'TK' | 'ALL') => {
    if (p === 'SI') return 'Sistem Informasi';
    if (p === 'IF') return 'Informatika';
    if (p === 'TK') return 'Teknik Komputer';
    return 'Semua Departemen';
  };

  return (
    <div className="space-y-5 max-w-7xl mx-auto pb-8">
      {/* ── Aksi Halaman ───────────────── */}
      <div className="flex flex-col md:flex-row md:items-center justify-end gap-4">
        <div className="flex items-center gap-2.5 flex-wrap">
          {/* Cari Ruang Kosong – general */}
          <button
            onClick={() => setIsGeneralSearchModalOpen(true)}
            className="flex items-center gap-2 px-3.5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg shadow-sm active:scale-98 transition-all"
          >
            <Search className="w-3.5 h-3.5" />
            <span>Cari Ruang Kosong</span>
          </button>

          {/* Info hint for Cari Kelas Pengganti (admin tidak membuat kelas pengganti) */}
          {!isAdmin && (
            <button
              onClick={() => showToast('Klik kartu mata kuliah di heatmap untuk membuka fitur Cari Kelas Pengganti.', 'info')}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 shadow-xs transition-colors"
            >
              <Info className="w-3.5 h-3.5 text-slate-500" />
              <span>Cara Cari Kelas Pengganti</span>
            </button>
          )}

        </div>
      </div>

      {/* ── Metric Cards + Filter Departemen ───────────────── */}
      <div className={`grid grid-cols-1 gap-3.5 ${currentRole === 'admin' ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
              Total Ruang Pantau
            </span>
            <div className="w-7 h-7 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
              <Layers className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-black text-slate-900">{totalVisibleRooms}</span>
            <span className="text-xs text-slate-500">Ruangan</span>
          </div>
        </div>

        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
              Slot Kosong {selectedDay} {formatDdMmYyyy(selectedDate)}
            </span>
            <div className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <Calendar className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-black text-emerald-700">{freeSlotsCount}</span>
            <span className="text-xs text-slate-500">Slot 50 Menit</span>
          </div>
        </div>

        {/* Filter per departemen (sejajar dengan kartu metrik) – khusus admin */}
        {currentRole === 'admin' && (
        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
              Filter Departemen
            </span>
            <div className="w-7 h-7 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
              <Filter className="w-3.5 h-3.5" />
            </div>
          </div>
          <select
            value={activeProdiView}
            onChange={(e) => setActiveProdiView(e.target.value as any)}
            className="mt-2 w-full text-xs bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-slate-800 font-bold focus:outline-none focus:border-blue-500 cursor-pointer"
          >
            {currentRole === 'admin' && <option value="ALL">Semua Departemen</option>}
            <option value="SI">Sistem Informasi</option>
            <option value="IF">Informatika</option>
            <option value="TK">Teknik Komputer</option>
          </select>
        </div>
        )}
      </div>

      {/* ── Bar: hari (memanjang) + filter gedung, pencarian, unduh matriks ── */}
      <RoomScheduleToolbar
        days={days}
        selectedDay={selectedDay}
        onSelectDay={(day) => handleSelectDayWithDate(day as HariKerja)}
        dayDates={Object.fromEntries(days.map((d) => [d, dayDateMapping[d].displayDate]))}
        buildingOptions={['Semua', 'Gedung G', 'Gedung H']}
        building={selectedBuilding}
        onBuildingChange={setSelectedBuilding}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        download={{
          label: 'Unduh Matriks',
          busy: isDownloadingMatrix,
          disabled: !isDbConnected,
          title: `Unduh matriks pemakaian ruang minggu ${dayDateMapping.Senin.displayDate} s.d. ${dayDateMapping.Jumat.displayDate} (Excel, jadwal nyata per tanggal; sheet ${selectedDay} dibuka pertama)`,
          onClick: () => void handleDownloadMatrix(),
        }}
      />

      {/* ── Heatmap Garis Waktu 07:30–17:40 (pembagian 50 menit) ───── */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                <th className="py-3 px-4 min-w-[200px] whitespace-nowrap sticky left-0 bg-slate-50 z-10 border-r border-slate-100">
                  Ruang Perkuliahan
                </th>
                <th className="py-3 px-3">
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
                const LANE_H = 64;

                return (
                  <tr key={room.id} className="hover:bg-slate-50/50 transition-colors">
                    {/* Room Header Info Cell */}
                    <td className="p-3 border-r border-slate-100 whitespace-nowrap min-w-[200px] sticky left-0 bg-white z-10">
                      <div className="flex items-center gap-2">
                        <span className={`w-1.5 h-8 rounded-full ${room.accentColor}`} />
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
                    <td className="p-2 align-top">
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
              'Memuat data ruang dan jadwal dari database...'
            ) : !isDbConnected ? (
              <span className="text-rose-600 font-semibold">
                Gagal memuat data ruang dari database. Pastikan server backend berjalan, lalu muat ulang halaman.
              </span>
            ) : allRooms.length === 0 ? (
              'Belum ada ruang terdaftar di database.'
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
          {(currentRole === 'dosen' || currentRole === 'mahasiswa') && (
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-xs bg-yellow-100 border border-yellow-300 border-l-2 border-l-yellow-500" />
              <span className="font-semibold text-slate-700">Kelas Saya</span>
            </div>
          )}
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-xs border border-dashed border-slate-300 bg-slate-50" />
            <span className="text-slate-500">Slot Kosong (50 menit)</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-xs bg-amber-50 border border-amber-200" />
            <span className="text-slate-500">Ishoma 12:30–13:30</span>
          </div>
        </div>
      </div>

      {/* ── Modal 1: Pengajuan Ruang Pengganti (Khusus Dosen) ─────────── */}
      {selectedSlotForBooking && currentRole === 'dosen' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className="bg-blue-100 text-blue-800 text-[10px] font-bold px-2 py-0.5 rounded">
                    Mode Dosen Pengampu
                  </span>
                  <span className="text-xs text-slate-500 font-medium">{selectedDay}</span>
                </div>
                <h3 className="text-base font-extrabold text-slate-900 leading-tight">
                  Pengajuan Kuliah Pengganti (Make-up Class)
                </h3>
              </div>
              <button
                onClick={() => setSelectedSlotForBooking(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Target Room Info Box */}
            <div className="p-3 bg-blue-50/70 rounded-xl border border-blue-200 flex items-center justify-between text-xs">
              <div>
                <span className="text-[10px] font-bold text-blue-700 uppercase">Ruang Terpilih</span>
                <div className="font-black text-slate-900 text-sm">{selectedSlotForBooking.room.name}</div>
                <div className="text-slate-500 text-[11px]">
                  Kapasitas: {selectedSlotForBooking.room.capacity} Kursi • {selectedSlotForBooking.room.building}
                </div>
              </div>
              <div className="text-right">
                <span className="text-[10px] text-slate-500 block">Sesi Waktu</span>
                <span className="font-bold text-blue-900 bg-white px-2 py-0.5 rounded border border-blue-200">
                  {selectedSlotForBooking.sessionLabel}
                </span>
              </div>
            </div>

            {isDbConnected ? (
            <form onSubmit={handleConfirmDosenReplacement} className="space-y-3 text-xs">
              {myClasses.length === 0 ? (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800">
                  Belum ada kelas yang Anda ampu di database (tabel pengampu_kelas).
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
                      }}
                      className="w-full border border-slate-200 rounded-lg p-2 bg-white text-slate-800 focus:outline-none focus:border-blue-600"
                    >
                      {myClasses.map((c) => (
                        <option key={c.id_jadwal} value={c.id_jadwal}>
                          {c.course_code} - {c.course_name} ({c.class_label}) • {c.day} {c.start_time}–{c.end_time}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Pertemuan yang Diganti</label>
                      <select
                        value={slotMeeting}
                        onChange={(e) => setSlotMeeting(Number(e.target.value))}
                        className="w-full border border-slate-200 rounded-lg p-2 bg-white text-slate-800"
                      >
                        {(myClasses.find((x) => x.id_jadwal === slotClassId)?.meetings || []).map((m) => (
                          <option key={m.pertemuan_ke} value={m.pertemuan_ke}>
                            Ke-{m.pertemuan_ke} • {new Date(`${m.tanggal}T00:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })} • {m.status}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Tanggal Pengganti</label>
                      <input
                        type="date"
                        min={todayIso()}
                        value={slotDate || selectedDate}
                        onChange={(e) => setSlotDate(e.target.value)}
                        className="w-full border border-slate-200 rounded-lg p-2 bg-white text-slate-800"
                      />
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Jam mulai mengikuti sesi terpilih; durasi mengikuti durasi kelas. Ruang dicek ulang di server sebelum disimpan.
                  </div>
                </>
              )}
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
                  disabled={myClasses.length === 0 || isSavingSlot}
                  className="px-4 py-2 bg-[#082c78] hover:bg-blue-900 disabled:opacity-50 text-white font-bold rounded-lg shadow-xs transition-colors"
                >
                  {isSavingSlot ? 'Menyimpan...' : 'Simpan Jadwal Pengganti'}
                </button>
              </div>
            </form>
            ) : (
            <form onSubmit={handleConfirmDosenReplacement} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Mata Kuliah
                </label>
                <select
                  value={replacementCourse}
                  onChange={(e) => setReplacementCourse(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg p-2 bg-white text-slate-800 focus:outline-none focus:border-blue-600"
                >
                  <option value="SI-1204 - Basis Data Terdistribusi">SI-1204 - Basis Data Terdistribusi (3 SKS)</option>
                  <option value="SI-2102 - Rekayasa Web">SI-2102 - Rekayasa Web (3 SKS)</option>
                  <option value="SI-3105 - Analisis Proses Bisnis">SI-3105 - Analisis Proses Bisnis (3 SKS)</option>
                  <option value="IF-2101 - Algoritma Pemrograman">IF-2101 - Algoritma Pemrograman (3 SKS)</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Kelas</label>
                  <select
                    value={replacementClass}
                    onChange={(e) => setReplacementClass(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg p-2 bg-white text-slate-800"
                  >
                    <option value="Kelas A">Kelas A</option>
                    <option value="Kelas B">Kelas B</option>
                    <option value="Kelas C">Kelas C</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Estimasi Mahasiswa</label>
                  <input
                    type="number"
                    value={replacementStudents}
                    onChange={(e) => setReplacementStudents(Number(e.target.value))}
                    min={1}
                    max={100}
                    className="w-full border border-slate-200 rounded-lg p-2 bg-white text-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Tanggal Pengganti</label>
                <input
                  type="date"
                  min={todayIso()}
                  value={replacementDate}
                  onChange={(e) => setReplacementDate(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg p-2 bg-white text-slate-800"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Alasan Penggantian</label>
                <select
                  value={replacementReason}
                  onChange={(e) => setReplacementReason(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg p-2 bg-white text-slate-800"
                >
                  <option value="Tugas Dinas / Konferensi Luar Kota">Tugas Dinas / Konferensi Luar Kota</option>
                  <option value="Kuliah Pengganti Libur Nasional">Kuliah Pengganti Libur Nasional</option>
                  <option value="Kuliah Responsi / Pengayaan Materi">Kuliah Responsi / Pengayaan Materi</option>
                  <option value="Ujian Susulan / Praktikum">Ujian Susulan / Praktikum</option>
                </select>
              </div>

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
                  className="px-4 py-2 bg-[#082c78] hover:bg-blue-900 text-white font-bold rounded-lg shadow-xs transition-colors"
                >
                  Konfirmasi Pengajuan Ruang
                </button>
              </div>
            </form>
            )}
          </div>
        </div>
      )}

      {/* ── Modal 2: Cek Ruang & Reservasi Belajar (Khusus Mahasiswa) ──── */}
      {selectedSlotForBooking && currentRole === 'mahasiswa' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className="bg-sky-100 text-sky-800 text-[10px] font-bold px-2 py-0.5 rounded">
                    Mode Mahasiswa
                  </span>
                  <span className="text-xs text-slate-500 font-medium">{selectedDay}</span>
                </div>
                <h3 className="text-base font-extrabold text-slate-900 leading-tight">
                  Ketersediaan Ruang Belajar &amp; Diskusi
                </h3>
              </div>
              <button
                onClick={() => setSelectedSlotForBooking(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Target Room Info Box */}
            <div className="p-3 bg-sky-50 rounded-xl border border-sky-200 flex items-center justify-between text-xs">
              <div>
                <span className="text-[10px] font-bold text-sky-700 uppercase">Ruangan Bebas</span>
                <div className="font-black text-slate-900 text-sm">{selectedSlotForBooking.room.name}</div>
                <div className="text-slate-500 text-[11px]">
                  Kapasitas: {selectedSlotForBooking.room.capacity} Kursi • Lantai {selectedSlotForBooking.room.floor}
                </div>
              </div>
              <div className="text-right">
                <span className="text-[10px] text-slate-500 block">Jadwal Sesi</span>
                <span className="font-bold text-sky-900 bg-white px-2 py-0.5 rounded border border-sky-200">
                  {selectedSlotForBooking.sessionLabel}
                </span>
              </div>
            </div>

            <form onSubmit={handleConfirmStudentReservation} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Nama Kelompok / Kegiatan
                </label>
                <input
                  type="text"
                  value={studentGroup}
                  onChange={(e) => setStudentGroup(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg p-2 bg-white text-slate-800"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Keperluan Penggunaan
                </label>
                <select
                  value={studentActivity}
                  onChange={(e) => setStudentActivity(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg p-2 bg-white text-slate-800"
                >
                  <option value="Belajar Mandiri & Diskusi Tugas Besar">Belajar Mandiri &amp; Diskusi Tugas Besar</option>
                  <option value="Diskusi Skripsi / Proyek Akhir">Diskusi Skripsi / Proyek Akhir</option>
                  <option value="Rapat Himpunan Mahasiswa / UKM">Rapat Himpunan Mahasiswa / UKM</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Jumlah Mahasiswa</label>
                <input
                  type="number"
                  value={studentHeadcount}
                  onChange={(e) => setStudentHeadcount(Number(e.target.value))}
                  min={1}
                  max={25}
                  className="w-full border border-slate-200 rounded-lg p-2 bg-white text-slate-800"
                />
              </div>

              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-600 space-y-1">
                <div className="font-bold text-slate-800">Fasilitas Ruang:</div>
                <div>{selectedSlotForBooking.room.facilities.join(' • ')}</div>
              </div>

              <div className="pt-2 flex items-center justify-between border-t border-slate-100">
                <span />

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedSlotForBooking(null)}
                    className="px-3 py-1.5 border border-slate-200 rounded-lg text-slate-600 hover:bg-slate-50 font-semibold"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    className="px-3.5 py-1.5 bg-sky-600 hover:bg-sky-700 text-white font-bold rounded-lg shadow-xs"
                  >
                    Catat Reservasi Belajar
                  </button>
                </div>
              </div>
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
                  <div className="font-bold text-slate-800 mt-0.5">{selectedCourseDetail.classLabel} (3 SKS)</div>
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
                <div className="text-[10px] text-slate-500">
                  Okupansi {Math.round((selectedCourseDetail.enrolled / selectedCourseDetail.capacity) * 100)}% dari kapasitas ruang
                </div>
              </div>
            </div>

            {/* Modal Actions */}
            {(() => {
              // Check if user is authorized to request replacement:
              // For mahasiswa: must take this course (in MAHASISWA_KRS)
              // For dosen: must be lecturer for this course (in DOSEN_MENGAJAR or current user's name matches)
              const isMahasiswaEnrolled = currentRole === 'mahasiswa' && isOwnClass(selectedCourseDetail);
              const isDosenPengampu = currentRole === 'dosen' && isOwnClass(selectedCourseDetail);

              void isMahasiswaEnrolled;
              // Jadwal pengganti hanya dapat diubah dosen pengampu; mahasiswa hanya melihat
              const canRequestReplacement = currentRole === 'dosen' && isDosenPengampu;

              return (
                <div className="space-y-2 pt-2 border-t border-slate-100">
                  {/* Status Banner for Replacement Eligibility */}
                  {currentRole === 'mahasiswa' && (
                    <div className="p-2.5 rounded-xl border text-[11px] bg-slate-50 border-slate-200 text-slate-500 flex items-center gap-1.5">
                      <Info className="w-4 h-4 text-slate-400 shrink-0" />
                      <span>Jadwal pengganti hanya dapat diatur oleh dosen pengampu.</span>
                    </div>
                  )}
                  {false && (
                    <div className={`p-2.5 rounded-xl border text-[11px] flex items-center justify-between gap-2 ${
                      isMahasiswaEnrolled
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-slate-50 border-slate-200 text-slate-500'
                    }`}>
                      <div className="flex items-center gap-1.5">
                        {isMahasiswaEnrolled ? (
                          <>
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                            <span><strong>Terdaftar di KRS:</strong> Anda mengambil kelas ini</span>
                          </>
                        ) : (
                          <>
                            <Info className="w-4 h-4 text-slate-400 shrink-0" />
                            <span>Bukan mata kuliah pada KRS aktif Anda</span>
                          </>
                        )}
                      </div>
                      {isMahasiswaEnrolled && (
                        <span className="font-bold text-[10px] bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full border border-emerald-200">
                          Bisa Ajukan Pengganti
                        </span>
                      )}
                    </div>
                  )}

                  {currentRole === 'dosen' && (
                    <div className={`p-2.5 rounded-xl border text-[11px] flex items-center justify-between gap-2 ${
                      isDosenPengampu
                        ? 'bg-blue-50 border-blue-200 text-blue-800'
                        : 'bg-slate-50 border-slate-200 text-slate-500'
                    }`}>
                      <div className="flex items-center gap-1.5">
                        {isDosenPengampu ? (
                          <>
                            <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0" />
                            <span><strong>Dosen Pengampu:</strong> Anda mengampu kelas ini</span>
                          </>
                        ) : (
                          <>
                            <Info className="w-4 h-4 text-slate-400 shrink-0" />
                            <span>Bukan kelas ampu utama Anda</span>
                          </>
                        )}
                      </div>
                      {isDosenPengampu && (
                        <span className="font-bold text-[10px] bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full border border-blue-200">
                          Hak Akses Pengganti
                        </span>
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2">
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => setSelectedCourseDetail(null)}
                        className="px-3.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
                      >
                        Tutup
                      </button>

                      {/* BUTTON CARI KELAS PENGGANTI – HANYA DOSEN PENGAMPU; ADMIN TIDAK MEMBUAT KELAS PENGGANTI */}
                      {isAdmin ? null : canRequestReplacement ? (
                        <button
                          onClick={() => {
                            const courseToReplace = selectedCourseDetail;
                            setSelectedCourseDetail(null);
                            setReplacementModalCourse(courseToReplace);
                          }}
                          className="px-3.5 py-1.5 text-xs font-bold text-white bg-[#082c78] hover:bg-blue-800 rounded-lg transition-colors flex items-center gap-1.5 shadow-xs"
                          title="Buka form pencarian ruang kosong untuk kelas pengganti ini"
                        >
                          <Search className="w-3.5 h-3.5" />
                          <span>Cari Kelas Pengganti</span>
                        </button>
                      ) : (
                        <button
                          disabled
                          className="px-3.5 py-1.5 text-xs font-medium text-slate-400 bg-slate-100 border border-slate-200 rounded-lg cursor-not-allowed flex items-center gap-1"
                          title="Hanya mahasiswa yang mengambil mata kuliah & jadwal ini yang dapat mencari kelas pengganti"
                        >
                          <span>Cari Kelas Pengganti</span>
                          <span className="text-[10px] bg-slate-200 text-slate-500 px-1.5 py-0.2 rounded font-mono">Terkunci</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* ── Pop-up Modal: Cari Kelas Pengganti (Flow 3-Step Form -> Results -> Confirm) ── */}
      {replacementModalCourse && (
        <CariKelasPenggantiModal
          course={replacementModalCourse}
          userRole={currentRole}
          userProdi={activeProdiView === 'ALL' ? 'SI' : activeProdiView}
          allRooms={allRooms}
          dayDateMapping={dayDateMapping}
          userEmail={isDbConnected && currentRole === 'dosen' ? currentUser.email : undefined}
          onSaved={afterReplacementSaved}
          onClose={() => setReplacementModalCourse(null)}
          showToast={showToast}
        />
      )}

      {/* ── Pop-up Modal: Cari Ruang Kosong Umum (Flow 3-Step: Form -> Results -> Confirm) ── */}
      {isGeneralSearchModalOpen && isAdmin && (
        <AdminCariRuangKosongModal
          defaultDate={dayDateMapping[selectedDay].dateStr}
          onClose={() => setIsGeneralSearchModalOpen(false)}
        />
      )}
      {isGeneralSearchModalOpen && !isAdmin && (
        <CariRuangKosongModal
          userRole={currentRole}
          userProdi={activeProdiView === 'ALL' ? 'SI' : activeProdiView}
          allRooms={allRooms}
          dayDateMapping={dayDateMapping}
          defaultDate={selectedDate || '2024-11-25'}
          onClose={() => setIsGeneralSearchModalOpen(false)}
          showToast={showToast}
        />
      )}
    </div>
  );
};
