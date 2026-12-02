import React, { useState, useMemo, useEffect } from 'react';
import { useApp } from '../context/AppContext';
import { apiService, type PertemuanItem, type JadwalSayaKelas } from '../services/api';
import { PenyesuaianSksModal } from '../components/PenyesuaianSksModal';
import { JadwalPenggantiModal, type PertemuanTarget } from '../components/JadwalPenggantiModal';
import { addDaysIso, buildSemesterWeeks, buildWeekDateMapping, formatDdMmYyyy } from '../utils/weekDates';
import { WeekPicker } from '../components/WeekPicker';
import { cetakJadwalPribadi } from '../utils/cetakJadwal';
import {
  resolveDepartment,
  getDepartmentLabel,
  CAMPUS_SESSION_SLOTS,
  calculateEndTime,
  getSessionDefaultStartTime,
} from '../utils/departmentHelper';
import {
  Calendar,
  Table as TableIcon,
  Search,
  Printer,
  Download,
  CheckCircle2,
  Clock,
  Building,
  Compass,
  User,
  GraduationCap,
  Sparkles,
  Layers,
  AlertCircle,
  Info,
  ArrowLeftRight,
  FileSpreadsheet,
  ArrowUpDown,
} from 'lucide-react';

// ─── Types ───────────────────────────────────────────────────────────────────
interface PersonalCourseItem {
  id: string;
  courseCode: string;
  courseName: string;
  classLabel: string;
  shortClass?: string;
  semester?: number;
  sks: number;
  day: 'SENIN' | 'SELASA' | 'RABU' | 'KAMIS' | 'JUMAT';
  sessionIndex: number;
  timeStart: string; // e.g. "07:30"
  timeEnd: string;   // e.g. "09:10"
  timeLabel: string; // e.g. "07:30 - 09:10"
  roomCode: string;  // e.g. "G-203"
  roomName: string;
  building: string;
  floor: number;
  capacity: number;
  lecturerName: string;
  allLecturers?: string;
  lecturerNip?: string;
  studentCount?: number;
  department: 'SI' | 'IF' | 'TK' | 'GKB';
  attendanceStatus?: string;
  type: 'Teori' | 'Praktikum' | 'Seminar';
  // Data dari database (jadwal_kuliah + pertemuan_kuliah)
  idJadwal?: number;
  meetings?: PertemuanItem[];
  currentMeeting?: number;
  totalMeetings?: number;
  pertemuanKe?: number;
  tanggal?: string;
  tanggalAsli?: string;
  isPengganti?: boolean;
}

const toMinutesJt = (t: string) => {
  const [h, m] = (t || '').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

/** Sesi kalender = slot kampus dengan jam mulai yang sama (atau terdekat). */
const nearestSessionIndex = (start: string) => {
  const s = toMinutesJt(start);
  let best = CAMPUS_SESSION_SLOTS[0];
  CAMPUS_SESSION_SLOTS.forEach((slot) => {
    if (Math.abs(toMinutesJt(slot.startTime) - s) < Math.abs(toMinutesJt(best.startTime) - s)) best = slot;
  });
  return best.id;
};

/**
 * Satu pertemuan (tanggal nyata) menjadi satu kartu jadwal.
 * Pertemuan yang sudah dipindahkan memakai hari/jam/ruang pengganti,
 * sehingga jadwal semula tidak tampil lagi.
 */
function mapMeetingToItem(c: JadwalSayaKelas, m: PertemuanItem): PersonalCourseItem {
  const dept = (['SI', 'IF', 'TK'].includes(c.department) ? c.department : 'SI') as 'SI' | 'IF' | 'TK';
  return {
    id: `db-${c.id_jadwal}-p${m.pertemuan_ke}`,
    courseCode: c.course_code,
    courseName: c.course_name,
    classLabel: c.class_label,
    semester: c.semester,
    sks: c.sks,
    day: m.hari.toUpperCase() as PersonalCourseItem['day'],
    sessionIndex: nearestSessionIndex(m.jam_mulai),
    timeStart: m.jam_mulai,
    timeEnd: m.jam_selesai,
    timeLabel: `${m.jam_mulai} – ${m.jam_selesai}`,
    roomCode: m.kode_ruang,
    roomName: m.kode_ruang,
    building: m.is_pengganti ? '' : c.building,
    floor: c.floor,
    capacity: c.capacity,
    lecturerName: c.lecturers.join(', ') || '-',
    allLecturers: c.lecturers.join(', '),
    studentCount: c.enrolled,
    department: dept,
    attendanceStatus: `Pertemuan ke-${m.pertemuan_ke}`,
    type: 'Teori',
    idJadwal: c.id_jadwal,
    meetings: c.meetings,
    currentMeeting: c.current_meeting,
    totalMeetings: c.total_meetings,
    pertemuanKe: m.pertemuan_ke,
    tanggal: m.tanggal,
    tanggalAsli: m.tanggal_asli,
    isPengganti: m.is_pengganti,
  };
}

// ─── Main Page Component ─────────────────────────────────────────────────────
export const JadwalTerpaduPage: React.FC = () => {
  const {
    currentRole,
    currentUser,
    schedule: masterSchedule,
    setSelectedRoomForNav,
    setIsRoomNavModalOpen,
    showToast,
    rooms,
    conflicts,
    validationReport,
    scheduleApprovalStatus,
    updateScheduleClassSksAndTime,
    swapScheduleItems,
    pendingManualEditScheduleId,
    setPendingManualEditScheduleId,
    backendStatus,
  } = useApp();

  const [rosterView, setRosterView] = useState<'dosen' | 'mahasiswa' | 'master'>(
    currentRole === 'dosen' ? 'dosen' : currentRole === 'mahasiswa' ? 'mahasiswa' : 'master'
  );

  useEffect(() => {
    if (currentRole === 'dosen') {
      setRosterView('dosen');
    } else if (currentRole === 'mahasiswa') {
      setRosterView('mahasiswa');
    } else if (currentRole !== 'admin') {
      setRosterView('master');
    }
  }, [currentRole]);

  const isAdmin = currentRole === 'admin';
  const canAdminEditMaster = isAdmin && rosterView === 'master';
  const isDosen = (currentRole === 'dosen' || (currentRole === 'admin' && rosterView === 'dosen')) && rosterView !== 'mahasiswa';
  // Jadwal pengganti per pertemuan tersedia di jadwal pribadi dosen & mahasiswa
  // Jadwal pengganti hanya dapat diubah oleh dosen pengampu (mahasiswa hanya melihat)
  const canRequestReplacement = rosterView === 'dosen';

  const [viewMode, setViewMode] = useState<'calendar' | 'table'>('calendar');
  const [excelSort, setExcelSort] = useState<{
    key: 'no' | 'courseCode' | 'courseName' | 'sks' | 'lecturer' | 'semester' | 'day';
    dir: 'asc' | 'desc';
  }>({ key: 'no', dir: 'asc' });
  const [selectedDept, setSelectedDept] = useState<'SI' | 'IF' | 'TK'>('SI');
  const [selectedSemester, setSelectedSemester] = useState<'Semua' | number>('Semua');
  const [selectedSks, setSelectedSks] = useState<'Semua' | 1 | 2 | 3 | 4>('Semua');
  const [searchTerm, setSearchTerm] = useState('');
  const [filterDay, setFilterDay] = useState('Semua');

  // Cari Ruang Modal state
  const [replacementTarget, setReplacementTarget] = useState<PertemuanTarget | null>(null);
  const openReplacement = (item: PersonalCourseItem) => {
    if (!item.idJadwal || !item.pertemuanKe) return;
    setReplacementTarget({
      idJadwal: item.idJadwal,
      pertemuanKe: item.pertemuanKe,
      code: item.courseCode,
      name: item.courseName,
      classLabel: item.classLabel,
      sks: item.sks,
      enrolled: item.studentCount || 0,
      roomCode: item.roomCode,
      tanggalAsli: item.tanggal,
      jamMulai: item.timeStart,
      jamSelesai: item.timeEnd,
      isPengganti: item.isPengganti,
    });
  };

  // Penyesuaian & Tukar Jadwal Manual (khusus Admin)
  const [isAdjustSksModalOpen, setIsAdjustSksModalOpen] = useState(false);
  const [adjustTargetId, setAdjustTargetId] = useState<string | null>(null);
  const [pickedOpponentId, setPickedOpponentId] = useState<string | null>(null);
  const [previewOpponentId, setPreviewOpponentId] = useState<string | null>(null);
  const [isPickingFromGrid, setIsPickingFromGrid] = useState(false);

  useEffect(() => {
    if (!canAdminEditMaster && isAdjustSksModalOpen) {
      setIsAdjustSksModalOpen(false);
      setIsPickingFromGrid(false);
      setPickedOpponentId(null);
      setPreviewOpponentId(null);
    }
  }, [canAdminEditMaster, isAdjustSksModalOpen]);

  // Buka panel edit/tukar otomatis jika Admin melompat dari halaman Validasi & Konflik
  useEffect(() => {
    if (!pendingManualEditScheduleId || !isAdmin) return;
    setRosterView('master');
    const targetItem = masterSchedule.find(
      (item, idx) => (item.id || `sch-${idx}`) === pendingManualEditScheduleId
    );
    if (targetItem) {
      const targetDept = resolveDepartment(targetItem.department, targetItem.courseCode);
      setSelectedDept(targetDept);
    }
    setSelectedSemester('Semua');
    setSelectedSks('Semua');
    setFilterDay('Semua');
    setSearchTerm('');
    setAdjustTargetId(pendingManualEditScheduleId);
    setPickedOpponentId(null);
    setPreviewOpponentId(null);
    setIsPickingFromGrid(false);
    setIsAdjustSksModalOpen(true);
    setPendingManualEditScheduleId(null);
  }, [pendingManualEditScheduleId, isAdmin, masterSchedule, setPendingManualEditScheduleId]);

  const days: Array<'SENIN' | 'SELASA' | 'RABU' | 'KAMIS' | 'JUMAT'> = [
    'SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT',
  ];

  // Kolom sesi fleksibel menyesuaikan SKS yang dipilih (50 menit/SKS)
  // Jam mulai standar kampus FTI: 07:30, 09:10, 10:00, 11:10, 13:30, 16:00
  const sessionColumns = useMemo(() => {
    return CAMPUS_SESSION_SLOTS.map((slot) => {
      let timeDesc = slot.startTime;
      if (selectedSks !== 'Semua') {
        const endTime = calculateEndTime(slot.startTime, selectedSks);
        timeDesc = `${slot.startTime} – ${endTime} • ${selectedSks} SKS (${selectedSks * 50}m)`;
      } else {
        timeDesc = slot.startTime;
      }
      return {
        id: slot.id,
        label: `${slot.name} (${timeDesc})`,
        startTime: slot.startTime,
      };
    });
  }, [selectedSks]);


  // Jadwal pribadi dosen/mahasiswa dari database (pengampu_kelas / rombel angkatan + pertemuan_kuliah)
  const [dbClasses, setDbClasses] = useState<JadwalSayaKelas[] | null>(null);
  const [semesterLabel, setSemesterLabel] = useState<string | null>(null);
  const [semesterRange, setSemesterRange] = useState<{ mulai: string; selesai: string } | null>(null);
  const [dbPersonalError, setDbPersonalError] = useState<string | null>(null);
  // Minggu yang ditampilkan pada jadwal pribadi (Senin, YYYY-MM-DD)
  const [weekStart, setWeekStart] = useState<string>(() => buildWeekDateMapping().Senin.dateStr);
  const weekDates = useMemo(() => {
    const out: Record<string, string> = {};
    ['SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT'].forEach((d, i) => {
      out[d] = addDaysIso(weekStart, i);
    });
    return out;
  }, [weekStart]);

  // Daftar minggu perkuliahan dalam semester aktif (untuk pemilih minggu)
  const weekOptions = useMemo(
    () => (semesterRange ? buildSemesterWeeks(semesterRange.mulai, semesterRange.selesai) : []),
    [semesterRange]
  );

  // Minggu terpilih dijaga tetap di dalam masa semester
  useEffect(() => {
    if (!weekOptions.length) return;
    const first = weekOptions[0].start;
    const last = weekOptions[weekOptions.length - 1].start;
    if (weekStart < first) setWeekStart(first);
    else if (weekStart > last) setWeekStart(last);
  }, [weekOptions, weekStart]);
  const isPersonalRole = currentRole === 'dosen' || currentRole === 'mahasiswa';
  const loadJadwalSaya = React.useCallback(() => {
    if (!isPersonalRole || backendStatus !== 'connected' || !currentUser.email) return;
    apiService
      .getJadwalSaya(currentUser.email)
      .then((res) => {
        setDbClasses(res.classes);
        setSemesterLabel(res.semester?.label || null);
        setSemesterRange(res.semester ? { mulai: res.semester.tgl_mulai, selesai: res.semester.tgl_selesai } : null);
        setDbPersonalError(null);
      })
      .catch((err: any) => {
        setDbClasses(null);
        setDbPersonalError(err.message || 'Gagal memuat jadwal pribadi dari database.');
      });
  }, [isPersonalRole, backendStatus, currentUser.email]);
  useEffect(() => {
    loadJadwalSaya();
  }, [loadJadwalSaya]);

  // Jadwal pribadi per pertemuan pada minggu terpilih (pertemuan yang diganti tampil di waktu penggantinya)
  const dbPersonal = useMemo<PersonalCourseItem[] | null>(() => {
    if (!dbClasses) return null;
    const weekEnd = addDaysIso(weekStart, 4);
    const out: PersonalCourseItem[] = [];
    dbClasses.forEach((c) => {
      c.meetings
        .filter((m) => m.tanggal >= weekStart && m.tanggal <= weekEnd)
        .forEach((m) => out.push(mapMeetingToItem(c, m)));
    });
    return out.sort((a, b) => (a.tanggal || '').localeCompare(b.tanggal || '') || a.timeStart.localeCompare(b.timeStart));
  }, [dbClasses, weekStart]);

  const currentItems: PersonalCourseItem[] = useMemo(() => {
    if (rosterView === 'dosen' || rosterView === 'mahasiswa') {
      return isPersonalRole && dbPersonal ? dbPersonal : [];
    }
    return masterSchedule.map((s, idx) => {
      const sksVal = s.sks || 2;
      const parts = (s.timeLabel || s.time || '').split(' - ').map((x) => x.trim()).filter(Boolean);
      const rawStart = parts[0] || getSessionDefaultStartTime(s.sessionIndex || 1);
      const computedEnd = parts[1] || calculateEndTime(rawStart, sksVal);
      const formattedLabel = `${rawStart} - ${computedEnd}`;

      return {
        id: s.id || `sch-${idx}`,
        courseCode: s.courseCode,
        courseName: s.courseName,
        classLabel: s.classLabel || `Kelas ${s.className || 'A'}`,
        shortClass: s.className || (s.classLabel || '').replace(/^Kelas\s+/i, '').trim() || 'A',
        semester: s.semester,
        sks: sksVal,
        day: ((s.day || 'SENIN').toUpperCase()) as 'SENIN' | 'SELASA' | 'RABU' | 'KAMIS' | 'JUMAT',
        sessionIndex: s.sessionIndex || 1,
        timeStart: rawStart,
        timeEnd: computedEnd,
        timeLabel: formattedLabel,
        roomCode: (s.roomName || '').split('(')[0].trim() || 'R-101',
        roomName: s.roomName,
        building: s.building || 'Gedung FTI',
        floor: s.floor || 1,
        capacity: (s as any).capacity || 60,
        lecturerName: s.primaryLecturer || s.lecturerName || 'Dosen Pengampu',
        allLecturers:
          s.lecturerName ||
          (s.lecturerNames && s.lecturerNames.length > 0 ? s.lecturerNames.join(' / ') : '') ||
          s.primaryLecturer ||
          'Dosen Pengampu',
        studentCount: s.studentCount,
        department: resolveDepartment(s.department, s.courseCode),
        type: 'Teori' as const,
      };
    });
  }, [dbPersonal, isPersonalRole, rosterView, masterSchedule]);

  const deptCounts = useMemo(() => {
    return {
      SI: currentItems.filter((i) => i.department === 'SI').length,
      IF: currentItems.filter((i) => i.department === 'IF').length,
      TK: currentItems.filter((i) => i.department === 'TK').length,
    };
  }, [currentItems]);

  const deptScopedItems = useMemo(() => {
    if (rosterView !== 'master') return currentItems;
    return currentItems.filter((item) => item.department === selectedDept);
  }, [currentItems, rosterView, selectedDept]);

  const { semesterOptions, semesterCounts } = useMemo(() => {
    const counts: Record<number, number> = {};
    for (const item of deptScopedItems) {
      if (typeof item.semester === 'number' && item.semester > 0) {
        counts[item.semester] = (counts[item.semester] || 0) + 1;
      }
    }
    const opts = Object.keys(counts)
      .map(Number)
      .sort((a, b) => a - b);
    return { semesterOptions: opts, semesterCounts: counts };
  }, [deptScopedItems]);

  const handleSelectDept = (dept: 'SI' | 'IF' | 'TK') => {
    setSelectedDept(dept);
    if (selectedSemester !== 'Semua') {
      const hasSemesterInNextDept = currentItems.some(
        (i) => i.department === dept && i.semester === selectedSemester
      );
      if (!hasSemesterInNextDept) {
        setSelectedSemester('Semua');
      }
    }
  };

  const sksCounts = useMemo(() => {
    const scoped = deptScopedItems.filter(
      (item) =>
        rosterView !== 'master' ||
        selectedSemester === 'Semua' ||
        item.semester === selectedSemester
    );
    return {
      Semua: scoped.length,
      1: scoped.filter((i) => i.sks === 1).length,
      2: scoped.filter((i) => i.sks === 2).length,
      3: scoped.filter((i) => i.sks === 3).length,
      4: scoped.filter((i) => i.sks === 4).length,
    };
  }, [deptScopedItems, rosterView, selectedSemester]);

  const filteredSchedule = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return deptScopedItems.filter((item) => {
      const matchesSemester =
        rosterView !== 'master' ||
        selectedSemester === 'Semua' ||
        item.semester === selectedSemester;
      const matchesSks = selectedSks === 'Semua' || item.sks === selectedSks;
      const matchesSearch =
        !q ||
        item.courseCode.toLowerCase().includes(q) ||
        item.courseName.toLowerCase().includes(q) ||
        item.lecturerName.toLowerCase().includes(q) ||
        (item.allLecturers || '').toLowerCase().includes(q) ||
        item.roomName.toLowerCase().includes(q) ||
        (item.roomCode || '').toLowerCase().includes(q) ||
        item.classLabel.toLowerCase().includes(q);
      const matchesDay = filterDay === 'Semua' || item.day === filterDay;
      return matchesSemester && matchesSks && matchesSearch && matchesDay;
    });
  }, [deptScopedItems, rosterView, selectedSemester, selectedSks, searchTerm, filterDay]);

  const excelSortedSchedule = useMemo(() => {
    const dayRank: Record<string, number> = {
      SENIN: 1,
      SELASA: 2,
      RABU: 3,
      KAMIS: 4,
      JUMAT: 5,
    };
    const list = [...filteredSchedule];
    list.sort((a, b) => {
      let cmp = 0;
      switch (excelSort.key) {
        case 'courseCode':
          cmp = a.courseCode.localeCompare(b.courseCode);
          break;
        case 'courseName':
          cmp = a.courseName.localeCompare(b.courseName);
          break;
        case 'sks':
          cmp = a.sks - b.sks;
          break;
        case 'lecturer':
          cmp = (a.allLecturers || a.lecturerName).localeCompare(b.allLecturers || b.lecturerName);
          break;
        case 'semester':
          cmp = (a.semester || 99) - (b.semester || 99);
          break;
        case 'day':
          cmp = (dayRank[a.day] || 9) - (dayRank[b.day] || 9) || a.sessionIndex - b.sessionIndex;
          break;
        case 'no':
        default:
          cmp = (a.semester || 99) - (b.semester || 99) || a.courseCode.localeCompare(b.courseCode);
          break;
      }
      if (cmp === 0) {
        cmp = (a.shortClass || a.classLabel).localeCompare(b.shortClass || b.classLabel);
      }
      return excelSort.dir === 'asc' ? cmp : -cmp;
    });
    return list;
  }, [filteredSchedule, excelSort]);

  const toggleExcelSort = (
    key: 'no' | 'courseCode' | 'courseName' | 'sks' | 'lecturer' | 'semester' | 'day'
  ) => {
    setExcelSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: 'asc' }
    );
  };

  const handleExportExcelCsv = () => {
    const escapeCsv = (val: string | number | undefined) => {
      const str = String(val ?? '');
      return `"${str.replace(/"/g, '""')}"`;
    };
    const headers = [
      'NO',
      'KODE MATKUL',
      'NAMA MATKUL',
      'SKS',
      'NAMA DOSEN PENGAMPU',
      'KELAS',
      'SEMESTER',
      'HARI',
      'WAKTU',
      'RUANG',
      'JUMLAH MHS',
    ];
    const rows = excelSortedSchedule.map((item, idx) => [
      idx + 1,
      item.courseCode,
      item.courseName,
      item.sks,
      item.allLecturers || item.lecturerName,
      item.shortClass || item.classLabel,
      item.semester ? `Semester ${item.semester}` : '-',
      item.day.charAt(0) + item.day.slice(1).toLowerCase(),
      item.timeLabel,
      item.roomCode || item.roomName,
      item.studentCount ?? '',
    ]);
    const csvContent =
      '\uFEFF' + [headers, ...rows].map((r) => r.map(escapeCsv).join(',')).join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const semPart = selectedSemester === 'Semua' ? 'Semua-Sem' : `Sem-${selectedSemester}`;
    link.download = `Master-Jadwal-${selectedDept}-${semPart}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    showToast(`File Excel (.CSV) jadwal ${selectedDept} berhasil diunduh.`, 'success');
  };

  const masterMetrics = useMemo(() => {
    const hardCount = validationReport
      ? validationReport.summary.hard_conflicts_count
      : conflicts.filter((c) => !c.isResolved && c.severity === 'hard').length;
    const softCount = validationReport
      ? validationReport.summary.soft_warnings_count
      : conflicts.filter((c) => !c.isResolved && c.severity === 'soft').length;
    const totalMaster = masterSchedule.length;
    const compliancePct = validationReport
      ? validationReport.summary.compliance_pct
      : totalMaster > 0
        ? Math.max(0, Math.round(((totalMaster - hardCount) / totalMaster) * 1000) / 10)
        : 100;
    const activeRooms = rooms.filter(
      (r) => r.status !== 'Pemeliharaan' && r.status !== 'Pemeliharaan Berkala'
    ).length;
    const totalSlots = Math.max(1, activeRooms) * 5 * CAMPUS_SESSION_SLOTS.length;
    const occupancyPct = Math.min(100, Math.round((totalMaster / totalSlots) * 1000) / 10);

    let authTitle = 'Menunggu Persetujuan';
    let authSub = validationReport?.version_number
      ? `Draft Versi #${validationReport.version_number}`
      : 'Siap Divalidasi Admin';
    let authTone = 'text-amber-700';

    if (scheduleApprovalStatus === 'Resmi') {
      authTitle = 'Resmi Diterbitkan';
      authSub = 'Roster Resmi Berlaku';
      authTone = 'text-emerald-700';
    } else if (scheduleApprovalStatus === 'Disetujui') {
      authTitle = 'Disetujui Wadek I';
      authSub = 'Siap Dipublikasikan';
      authTone = 'text-emerald-700';
    } else if (scheduleApprovalStatus === 'Revisi') {
      authTitle = 'Perlu Revisi';
      authSub = 'Catatan dari Wadek I';
      authTone = 'text-rose-700';
    }

    return {
      hardCount,
      softCount,
      compliancePct,
      activeRooms,
      totalMaster,
      occupancyPct,
      authTitle,
      authSub,
      authTone,
    };
  }, [validationReport, conflicts, masterSchedule.length, rooms, scheduleApprovalStatus]);

  // Ringkasan jadwal pribadi dihitung dari kelas di database (bukan per minggu)
  const isPersonalView = rosterView === 'dosen' || rosterView === 'mahasiswa';
  const personalClasses = isPersonalView && isPersonalRole ? dbClasses || [] : [];
  const totalSks = isPersonalView
    ? personalClasses.reduce((acc, c) => acc + c.sks, 0)
    : currentItems.reduce((acc, curr) => acc + curr.sks, 0);
  const totalCourses = isPersonalView ? personalClasses.length : currentItems.length;
  const teachingDays = ['SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT']
    .filter((d) =>
      isPersonalView ? personalClasses.some((c) => c.day.toUpperCase() === d) : currentItems.some((i) => i.day === d)
    )
    .map((d) => d.charAt(0) + d.slice(1).toLowerCase());

  const handleOpenAdjustSksModal = (item?: PersonalCourseItem | null) => {
    if (!canAdminEditMaster) {
      showToast('Hanya Admin yang diizinkan mengubah atau menukar jadwal secara manual.', 'error');
      return;
    }
    const target = item || (filteredSchedule.length > 0 ? filteredSchedule[0] : currentItems[0]) || null;
    if (isAdjustSksModalOpen && isPickingFromGrid && target && adjustTargetId && target.id !== adjustTargetId) {
      setPickedOpponentId(target.id);
      setPreviewOpponentId(target.id);
      setIsPickingFromGrid(false);
      return;
    }
    setAdjustTargetId(target ? target.id : null);
    setPickedOpponentId(null);
    setPreviewOpponentId(null);
    setIsPickingFromGrid(false);
    setIsAdjustSksModalOpen(true);
  };

  const handleCloseAdjustDrawer = () => {
    setIsAdjustSksModalOpen(false);
    setIsPickingFromGrid(false);
    setPickedOpponentId(null);
    setPreviewOpponentId(null);
  };

  const handleSaveAdjustSks = async (
    scheduleId: string,
    params: {
      sks: number;
      day: string;
      sessionIndex: number;
      startTime: string;
      endTime: string;
      roomId?: string;
      roomName?: string;
      reason?: string;
    }
  ): Promise<boolean> => {
    return updateScheduleClassSksAndTime(scheduleId, params);
  };

  const handleSwapScheduleItems = async (
    scheduleIdA: string,
    scheduleIdB: string,
    params?: { aSks?: number; reason?: string }
  ): Promise<boolean> => {
    return swapScheduleItems(scheduleIdA, scheduleIdB, params);
  };

  const handleOpenNavForRoom = (roomName: string) => {
    // Akun dosen & mahasiswa tidak memakai fitur navigasi ruang
    if (currentRole === 'dosen' || currentRole === 'mahasiswa') return;
    const foundRoom =
      rooms.find(
        (r) =>
          r.name.toLowerCase().includes(roomName.toLowerCase()) ||
          r.code.toLowerCase().includes(roomName.toLowerCase())
      ) || rooms[0];
    setSelectedRoomForNav(foundRoom);
    setIsRoomNavModalOpen(true);
  };

  const handlePrint = () => {
    // Jadwal pribadi dosen/mahasiswa: dokumen resmi dengan kop surat
    if ((rosterView === 'dosen' || rosterView === 'mahasiswa') && isPersonalRole) {
      if (!dbClasses) {
        showToast('Jadwal belum termuat dari database.', 'warning');
        return;
      }
      cetakJadwalPribadi({
        peran: rosterView,
        nama: currentUser.name,
        nomorInduk: currentUser.nipOrNim,
        departemen: currentUser.department || '',
        semesterLabel,
        kelas: dbClasses,
      });
      return;
    }
    window.print();
  };

  // Render the action button column in both views
  const renderCourseActions = (item: PersonalCourseItem) => {
    return (
      <div className="flex items-center gap-1.5 flex-wrap">
        {/* Navigate to room (tidak untuk dosen & mahasiswa) */}
        {currentRole !== 'dosen' && currentRole !== 'mahasiswa' && (
        <button
          onClick={() => handleOpenNavForRoom(item.roomName)}
          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
          title="Panduan arah & denah ruang"
        >
          <Compass className="w-3.5 h-3.5" />
          <span>Rute</span>
        </button>
        )}

        {/* Edit / Tukar Jadwal Manual – HANYA ADMIN */}
        {canAdminEditMaster && (
          <button
            onClick={() => handleOpenAdjustSksModal(item)}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors border border-blue-200"
            title="Ubah jadwal manual atau tukar posisi dengan kelas lain"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            <span>
              {isAdjustSksModalOpen && isPickingFromGrid && item.id !== adjustTargetId
                ? 'Pilih Lawan'
                : 'Ubah / Tukar'}
            </span>
          </button>
        )}

        {/* Jadwal Pengganti per pertemuan – dosen & mahasiswa */}
        {canRequestReplacement && isPersonalRole && item.pertemuanKe && (
          <button
            onClick={() => openReplacement(item)}
            className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-bold text-white bg-[#082c78] hover:bg-blue-800 rounded-lg transition-colors shadow-xs"
            title="Cari ruang kosong untuk jadwal pengganti pada pertemuan yang dipilih"
          >
            <Search className="w-3.5 h-3.5" />
            <span>{item.isPengganti ? 'Ubah Jadwal Pengganti' : 'Cari Jadwal Pengganti'}</span>
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-8">

      {/* ── Cari Ruang Kosong Modal ── */}
      {replacementTarget && canRequestReplacement && isPersonalRole && (
        <JadwalPenggantiModal
          course={replacementTarget}
          userEmail={currentUser.email}
          onSaved={loadJadwalSaya}
          onClose={() => setReplacementTarget(null)}
          showToast={showToast}
        />
      )}

      {isPersonalRole && dbPersonalError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
          {dbPersonalError}
        </div>
      )}
      {isPersonalRole && dbPersonal && dbPersonal.length === 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800">
          Belum ada kelas yang terhubung dengan akun Anda di database
          {currentRole === 'dosen' ? ' (tabel pengampu_kelas).' : ' (rombel angkatan pada prodi Anda).'}
        </div>
      )}

      {/* ── Panel Edit & Tukar Jadwal Manual (Khusus Admin) ── */}
      <PenyesuaianSksModal
        isOpen={isAdjustSksModalOpen && canAdminEditMaster}
        onClose={handleCloseAdjustDrawer}
        isAdmin={isAdmin}
        targetCourseId={adjustTargetId}
        schedule={masterSchedule}
        rooms={rooms}
        pickedOpponentId={pickedOpponentId}
        isPickingFromGrid={isPickingFromGrid}
        onTogglePickFromGrid={(active) => setIsPickingFromGrid(active)}
        onTargetCourseChange={(id) => {
          setAdjustTargetId(id);
          setPickedOpponentId(null);
          setPreviewOpponentId(null);
        }}
        onPreviewOpponentChange={(id) => setPreviewOpponentId(id)}
        onSave={handleSaveAdjustSks}
        onSwap={handleSwapScheduleItems}
      />

      {/* ── Top Header (master) ── */}
      {!isPersonalView && (
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-blue-600 mb-1">
            <span className="bg-blue-100 px-2 py-0.5 rounded font-mono">
              MASTER ROSTER TERPUSAT
            </span>
            <span>•</span>
            {semesterLabel && <span className="text-slate-500">Semester {semesterLabel}</span>}
          </div>


          <p className="text-xs md:text-sm text-slate-500 mt-1 max-w-3xl leading-relaxed">
            Master jadwal perkuliahan terintegrasi seluruh departemen FTI.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
          <button
            onClick={handlePrint}
            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-xl hover:bg-slate-50 shadow-2xs transition-colors"
          >
            <Printer className="w-4 h-4 text-slate-500" />
            <span>Cetak Jadwal</span>
          </button>
        </div>
      </div>
      )}

      {/* ── Mode Switcher Bar (khusus admin) ── */}
      {currentRole === 'admin' && (
      <div className="bg-slate-100 p-1.5 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-slate-200">
        <div className="flex items-center gap-1.5 text-xs">
          {currentRole === 'admin' ? (
            <>
              <span className="font-bold text-slate-600 px-2 flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                <span>Simulasi Tampilan Peran:</span>
              </span>
              <div className="flex items-center bg-white p-1 rounded-xl shadow-2xs border border-slate-200">
                <button
                  onClick={() => setRosterView('dosen')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${rosterView === 'dosen' ? 'bg-blue-700 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                >
                  <User className="w-3.5 h-3.5" />
                  <span>Dosen Pribadi</span>
                </button>
                <button
                  onClick={() => setRosterView('mahasiswa')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${rosterView === 'mahasiswa' ? 'bg-blue-700 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                >
                  <GraduationCap className="w-3.5 h-3.5" />
                  <span>Mahasiswa (KRS)</span>
                </button>
                <button
                  onClick={() => setRosterView('master')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${rosterView === 'master' ? 'bg-blue-700 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Master FTI</span>
                </button>
              </div>
            </>
          ) : currentRole === 'mahasiswa' ? (
            <div className="flex items-center gap-2 text-xs">
              <span className="font-bold text-slate-600 px-2 flex items-center gap-1">
                <GraduationCap className="w-4 h-4 text-blue-600" />
                <span>Mode Tampilan:</span>
              </span>
              <span className="bg-white px-3 py-1.5 rounded-xl shadow-2xs border border-slate-200 font-bold text-blue-700 text-xs flex items-center gap-1.5">
                <GraduationCap className="w-3.5 h-3.5" />
                <span>Kartu Rencana Studi (KRS Mahasiswa) — Hanya Lihat</span>
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-xs">
              <span className="font-bold text-slate-600 px-2 flex items-center gap-1">
                {rosterView === 'dosen' ? <User className="w-4 h-4 text-blue-600" /> : <Layers className="w-4 h-4 text-blue-600" />}
                <span>Mode Tampilan:</span>
              </span>
              <span className="bg-white px-3 py-1.5 rounded-xl shadow-2xs border border-slate-200 font-bold text-blue-700 text-xs flex items-center gap-1.5">
                {rosterView === 'dosen' ? <User className="w-3.5 h-3.5" /> : <Layers className="w-3.5 h-3.5" />}
                <span>{rosterView === 'dosen' ? 'Jadwal Mengajar Pribadi Dosen' : 'Master Jadwal FTI — Hanya Lihat'}</span>
              </span>
            </div>
          )}
        </div>

        {/* Quick note about the button */}
        {canAdminEditMaster ? (
          <div className="text-xs text-slate-600 flex items-center gap-1.5 px-2">
            <Info className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span>
              Admin dapat memindahkan atau menukar posisi jadwal melalui tombol <strong className="text-blue-800">Ubah / Tukar</strong>. Perubahan hanya tersimpan jika bebas bentrok.
            </span>
          </div>
        ) : isDosen ? (
          <div className="text-xs text-slate-500 flex items-center gap-1.5 px-2">
            <Info className="w-3.5 h-3.5 text-blue-500 shrink-0" />
            <span>Gunakan tombol <strong className="text-blue-700">Jadwal Pengganti</strong> untuk mencari ruang kosong bagi pertemuan tertentu yang perlu diganti.</span>
          </div>
        ) : (
          <div className="text-xs text-slate-500 flex items-center gap-1.5 px-2">
            <Info className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span>{rosterView === 'mahasiswa' ? <>Jadwal pengganti diatur oleh dosen pengampu dan langsung tampil di sini. Ruang kosong dapat dilihat di menu <strong className="text-blue-700">Ketersediaan Ruang</strong>.</> : 'Tampilan jadwal bersifat hanya lihat (read-only). Hanya Admin yang memiliki hak ubah dan tukar jadwal master.'}</span>
          </div>
        )}
      </div>
      )}

      {/* ── 4 Summary Cards ── */}
      <div className={`grid grid-cols-2 gap-3.5 ${rosterView === 'dosen' || rosterView === 'mahasiswa' ? 'lg:grid-cols-3' : 'lg:grid-cols-4'}`}>
        {rosterView === 'dosen' ? (
          <>
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs">
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Beban BKD Mengajar</div>
              <div className="text-2xl font-black text-slate-900 mt-1">{totalSks} SKS</div>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs">
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Kelas Diampu</div>
              <div className="text-2xl font-black text-blue-700 mt-1">{totalCourses} Kelas</div>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs">
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Hari Mengajar Rutin</div>
              <div className="text-2xl font-black text-slate-900 mt-1">{teachingDays.length} Hari</div>
            </div>
          </>
        ) : rosterView === 'mahasiswa' ? (
          <>
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs">
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Total SKS Diambil</div>
              <div className="text-2xl font-black text-blue-700 mt-1">{totalSks} SKS</div>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs">
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Mata Kuliah Aktif</div>
              <div className="text-2xl font-black text-slate-900 mt-1">{totalCourses} MK</div>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs">
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Hari Kuliah Rutin</div>
              <div className="text-2xl font-black text-slate-900 mt-1">{teachingDays.length} Hari</div>
            </div>
          </>
        ) : (
          <>
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs">
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                Seksi Terjadwal ({selectedDept})
                {selectedSemester !== 'Semua' ? ` · Sem ${selectedSemester}` : ''}
              </div>
              <div className="text-2xl font-black text-slate-900 mt-1 tabular-nums">
                {filteredSchedule.length} Kelas
              </div>
              <div className="text-xs text-slate-500 mt-0.5 truncate">
                {getDepartmentLabel(selectedDept)}
                {selectedSks !== 'Semua' ? ` · ${selectedSks} SKS` : ''}
              </div>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs">
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Kepatuhan Jadwal</div>
              <div
                className={`text-2xl font-black mt-1 tabular-nums ${
                  masterMetrics.hardCount === 0 ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {masterMetrics.compliancePct}% Bebas Bentrok
              </div>
              <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                {masterMetrics.hardCount} Bentrok Wajib · {masterMetrics.softCount} Peringatan
              </div>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs">
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Okupansi Ruang FTI</div>
              <div className="text-2xl font-black text-blue-700 mt-1 tabular-nums">
                {masterMetrics.occupancyPct}%
              </div>
              <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                {masterMetrics.totalMaster} kelas di {masterMetrics.activeRooms} ruang aktif
              </div>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs">
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Status Otorisasi</div>
              <div className={`text-sm font-black mt-1 ${masterMetrics.authTone}`}>
                {masterMetrics.authTitle}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">{masterMetrics.authSub}</div>
            </div>
          </>
        )}
      </div>

      {/* ── Bar jadwal pribadi: minggu, pencarian, hari, tampilan (satu baris) ── */}
      {isPersonalView ? (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-3 flex flex-col lg:flex-row lg:items-center gap-2">
          {/* Pemilih minggu perkuliahan */}
          <WeekPicker weekStart={weekStart} weeks={weekOptions} onChange={setWeekStart} />

          <div className="relative flex-1 min-w-0 w-full">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Cari kode / nama mata kuliah, ruang, atau kelas..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full h-8 pl-9 pr-3 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500 bg-slate-50 focus:bg-white"
            />
          </div>


          <div className="flex items-center bg-slate-100 p-0.5 rounded-lg w-fit shrink-0" role="tablist" aria-label="Pilih Versi Tampilan Jadwal">
            <button
              onClick={() => setViewMode('calendar')}
              className={`flex items-center gap-1.5 h-7 px-3 rounded-md text-xs font-bold transition-all ${
                viewMode === 'calendar' ? 'bg-white text-blue-700 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>Kalender</span>
            </button>
            <button
              onClick={() => setViewMode('table')}
              className={`flex items-center gap-1.5 h-7 px-3 rounded-md text-xs font-bold transition-all ${
                viewMode === 'table' ? 'bg-white text-blue-700 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <TableIcon className="w-3.5 h-3.5" />
              <span>Tabel</span>
            </button>
          </div>

          <button
            onClick={handlePrint}
            className="h-8 flex items-center gap-1.5 px-3 text-xs font-bold text-white bg-[#082c78] hover:bg-blue-900 rounded-lg shadow-2xs transition-colors shrink-0 whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Cetak Jadwal</span>
          </button>
        </div>
      ) : (
      <>
      {/* ── Jurusan Tabs + Filter Toolbar ── */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {rosterView === 'master' ? (
            <div className="flex items-center gap-1.5 flex-wrap">
              {(['SI', 'IF', 'TK'] as const).map((dept) => {
                const isSelected = selectedDept === dept;
                return (
                  <button
                    key={dept}
                    onClick={() => handleSelectDept(dept)}
                    className={`px-3.5 py-2 text-xs font-bold rounded-xl transition-colors inline-flex items-center gap-2 ${
                      isSelected
                        ? 'bg-[#082c78] text-white shadow-xs'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    <span>
                      {dept === 'SI'
                        ? 'Sistem Informasi'
                        : dept === 'IF'
                          ? 'Informatika'
                          : 'Teknik Komputer'}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${
                        isSelected ? 'bg-white/20 text-white' : 'bg-white text-slate-700'
                      }`}
                    >
                      {deptCounts[dept]}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className="flex items-center gap-2 flex-wrap">
            <div
              className="flex items-center bg-slate-100 p-1 rounded-xl w-fit"
              role="tablist"
              aria-label="Pilih Versi Tampilan Jadwal"
            >
              <button
                onClick={() => setViewMode('calendar')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  viewMode === 'calendar'
                    ? 'bg-white text-blue-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Calendar className="w-3.5 h-3.5" />
                <span>{canAdminEditMaster ? 'Versi Kalender' : 'Kalender'}</span>
              </button>
              <button
                onClick={() => setViewMode('table')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  viewMode === 'table'
                    ? canAdminEditMaster
                      ? 'bg-emerald-700 text-white shadow-2xs'
                      : 'bg-white text-blue-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {canAdminEditMaster ? (
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                ) : (
                  <TableIcon className="w-3.5 h-3.5" />
                )}
                <span>{canAdminEditMaster ? 'Versi Tabel Excel' : 'Tabel'}</span>
              </button>
            </div>

            {canAdminEditMaster && (
              <button
                onClick={() => handleOpenAdjustSksModal(null)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-[#082c78] hover:bg-blue-900 rounded-xl transition-all shadow-xs shrink-0"
                title="Ubah jadwal secara manual atau tukar jadwal antar kelas tanpa bentrok"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                <span>Ubah / Tukar Jadwal</span>
              </button>
            )}
          </div>
        </div>

        {/* ── Row 2: Semester Pills + Pencarian, SKS, & Hari ── */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-2.5 border-t border-slate-100">
          {rosterView === 'master' && semesterOptions.length > 0 ? (
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs text-slate-500 mr-1 font-medium">Semester:</span>
              <button
                onClick={() => setSelectedSemester('Semua')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors inline-flex items-center gap-1.5 ${
                  selectedSemester === 'Semua'
                    ? 'bg-blue-700 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                <span>Semua</span>
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold tabular-nums ${
                    selectedSemester === 'Semua' ? 'bg-blue-800 text-blue-100' : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {deptCounts[selectedDept]}
                </span>
              </button>
              {semesterOptions.map((sem) => {
                const isSelected = selectedSemester === sem;
                return (
                  <button
                    key={sem}
                    onClick={() => setSelectedSemester(sem)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors inline-flex items-center gap-1.5 ${
                      isSelected
                        ? 'bg-blue-700 text-white shadow-xs'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    <span>Sem {sem}</span>
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold tabular-nums ${
                        isSelected ? 'bg-blue-800 text-blue-100' : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {semesterCounts[sem]}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2 flex-1 lg:justify-end">
            <div className="relative flex-1 min-w-[200px] lg:max-w-xs">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder={isDosen ? 'Cari mata kuliah...' : 'Cari mata kuliah, ruang, atau dosen...'}
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-200 rounded-xl focus:outline-none focus:border-blue-500 bg-slate-50 focus:bg-white"
              />
            </div>

            <select
              value={String(selectedSks)}
              onChange={(e) => {
                const val = e.target.value;
                setSelectedSks(val === 'Semua' ? 'Semua' : (Number(val) as 1 | 2 | 3 | 4));
              }}
              aria-label="Filter Bobot SKS"
              className="text-xs border border-slate-200 rounded-xl px-3 py-1.5 text-slate-700 bg-white focus:outline-none focus:border-blue-500"
            >
              <option value="Semua">Semua SKS ({sksCounts.Semua})</option>
              {([1, 2, 3, 4] as const).map((sksVal) => (
                <option key={sksVal} value={String(sksVal)}>
                  {sksVal} SKS · {sksVal * 50}m ({sksCounts[sksVal]})
                </option>
              ))}
            </select>

            <select
              value={filterDay}
              onChange={(e) => setFilterDay(e.target.value)}
              aria-label="Filter Hari"
              className="text-xs border border-slate-200 rounded-xl px-3 py-1.5 text-slate-700 bg-white focus:outline-none focus:border-blue-500"
            >
              <option value="Semua">Semua Hari</option>
              {['SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT'].map((d) => (
                <option key={d} value={d}>{d.charAt(0) + d.slice(1).toLowerCase()}</option>
              ))}
            </select>
          </div>
        </div>
      </div>
      </>
      )}

      {/* ── Main View ── */}
      {searchTerm.trim() && filteredSchedule.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-10 text-center space-y-2">
          <Search className="w-6 h-6 text-slate-300 mx-auto" />
          <div className="text-sm font-bold text-slate-700">Tidak ada jadwal yang cocok</div>
          <p className="text-xs text-slate-500">
            Tidak ditemukan jadwal untuk &ldquo;{searchTerm.trim()}&rdquo;
            {isPersonalView ? ' pada minggu ini' : ''}. Coba kata kunci lain
            {isPersonalView ? ' atau pilih minggu lain' : ''}.
          </p>
          <button
            type="button"
            onClick={() => setSearchTerm('')}
            className="text-xs font-semibold text-blue-700 hover:underline"
          >
            Hapus pencarian
          </button>
        </div>
      ) : viewMode === 'calendar' ? (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600 text-left">
                  <th className="p-3 w-32 min-w-[120px] whitespace-nowrap border-r border-slate-200">
                    <div className="flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-slate-400" />
                      <span>HARI / SESI</span>
                    </div>
                  </th>
                  {sessionColumns.map((col) => (
                    <th key={col.id} className="p-3 border-r border-slate-200 min-w-[220px]">
                      {col.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {days.map((day) => {
                  const dayItems = filteredSchedule.filter((item) => item.day === day);
                  return (
                    <tr key={day} className="hover:bg-slate-50/50 transition-colors">
                      <td className="p-3 min-w-[120px] whitespace-nowrap border-r border-slate-200 bg-slate-50/70 align-top">
                        <div className="font-extrabold text-sm text-slate-800">{day}</div>
                        {isPersonalView && (
                          <div className="text-[11px] font-semibold text-slate-500 tabular-nums">{formatDdMmYyyy(weekDates[day])}</div>
                        )}
                        <div className="text-[11px] text-slate-400 mt-0.5">{dayItems.length} Sesi Terjadwal</div>
                      </td>
                      {sessionColumns.map((session) => {
                        const classesInSlot = dayItems.filter((item) => item.sessionIndex === session.id);

                        return (
                          <td key={session.id} className="p-2 border-r border-slate-200 align-top min-h-[110px]">
                            {isPersonalView ? (
                              classesInSlot.length > 0 ? (
                                <div className="space-y-2">
                                  {classesInSlot.map((c) => (
                                    <div
                                      key={c.id}
                                      className={`h-[138px] p-2.5 rounded-xl border bg-white shadow-2xs flex flex-col gap-1 overflow-hidden ${
                                        c.isPengganti ? 'border-rose-200' : 'border-slate-200'
                                      }`}
                                    >
                                      <div className="flex items-center justify-between gap-1">
                                        <span className="font-mono text-[11px] font-black text-blue-700">{c.courseCode}</span>
                                        {c.isPengganti && (
                                          <span className="text-[9px] font-bold text-white bg-rose-500 rounded px-1.5">Pengganti</span>
                                        )}
                                      </div>
                                      <div className="font-bold text-slate-900 text-xs leading-snug line-clamp-2" title={c.courseName}>
                                        {c.courseName}
                                      </div>
                                      <div className="text-[10px] text-slate-600 truncate">
                                        {c.timeStart} – {c.timeEnd} • {c.roomCode} • {c.classLabel}
                                      </div>
                                      <div className="text-[10px] text-slate-500">Pertemuan ke-{c.pertemuanKe}</div>
                                      {rosterView === 'mahasiswa' && (
                                        <div className="text-[10px] text-slate-500 truncate" title={c.lecturerName}>
                                          {c.lecturerName}
                                        </div>
                                      )}
                                      {canRequestReplacement && isPersonalRole && c.pertemuanKe && (
                                        <button
                                          onClick={() => openReplacement(c)}
                                          className="mt-auto w-full inline-flex items-center justify-center gap-1 px-2 py-1 text-[10px] font-bold text-white bg-[#082c78] hover:bg-blue-800 rounded-md"
                                        >
                                          <Search className="w-3 h-3" />
                                          <span>{c.isPengganti ? 'Ubah Jadwal Pengganti' : 'Cari Jadwal Pengganti'}</span>
                                        </button>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <div className="h-[138px] rounded-xl border border-dashed border-slate-100 flex items-center justify-center">
                                  <span className="text-[11px] text-slate-300 italic">Bebas Kuliah</span>
                                </div>
                              )
                            ) : classesInSlot.length > 0 ? (
                              <div className="space-y-2">
                                {classesInSlot.map((classInSlot) => {
                                  const isEditingTarget = isAdjustSksModalOpen && adjustTargetId === classInSlot.id;
                                  const isSwapCandidate = isAdjustSksModalOpen && previewOpponentId === classInSlot.id;
                                  const canPickClick = canAdminEditMaster && isAdjustSksModalOpen && isPickingFromGrid && !isEditingTarget;
                                  return (
                                  <div
                                    key={classInSlot.id}
                                    onClick={canPickClick ? () => handleOpenAdjustSksModal(classInSlot) : undefined}
                                    className={`p-2.5 rounded-xl border bg-white shadow-2xs space-y-2 transition-all ${
                                      isEditingTarget
                                        ? 'ring-2 ring-blue-600 border-blue-500 bg-blue-50/30'
                                        : isSwapCandidate
                                          ? 'ring-2 ring-amber-500 border-amber-400 bg-amber-50/40'
                                          : canPickClick
                                            ? 'border-amber-300 cursor-pointer hover:ring-2 hover:ring-amber-400 hover:bg-amber-50/30'
                                            : 'border-slate-200 hover:border-blue-300'
                                    }`}
                                  >
                                    {(isEditingTarget || isSwapCandidate) && (
                                      <div className="flex justify-end">
                                        <span
                                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                            isEditingTarget
                                              ? 'bg-blue-700 text-white'
                                              : 'bg-amber-500 text-white'
                                          }`}
                                        >
                                          {isEditingTarget ? 'Sedang Diatur' : 'Target Tukar'}
                                        </span>
                                      </div>
                                    )}
                                    {/* Course header */}
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="font-mono text-[11px] font-black text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                                        {classInSlot.courseCode}
                                      </span>
                                      <div className="flex items-center gap-1">
                                        <span
                                          className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${classInSlot.department === 'SI'
                                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                            : classInSlot.department === 'IF'
                                              ? 'bg-sky-50 text-sky-700 border-sky-200'
                                              : 'bg-purple-50 text-purple-700 border-purple-200'
                                            }`}
                                        >
                                          {classInSlot.department}
                                        </span>
                                        <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                                          {classInSlot.sks} SKS
                                        </span>
                                      </div>
                                    </div>

                                    {/* Course name */}
                                    <div className="font-bold text-slate-900 text-xs leading-snug">
                                      {classInSlot.courseName}
                                    </div>

                                    {/* Jam & Durasi Menit */}
                                    <div className="text-[10px] font-semibold text-slate-600 flex items-center gap-1 bg-slate-50 px-2 py-0.5 rounded border border-slate-100">
                                      <Clock className="w-3 h-3 text-blue-600 shrink-0" />
                                      <span className="font-mono">{classInSlot.timeLabel}</span>
                                      <span className="text-slate-400 font-normal">({classInSlot.sks * 50}m)</span>
                                    </div>

                                    {/* Class & count */}
                                    <div className="text-[11px] text-slate-500">
                                      {classInSlot.classLabel}
                                      {classInSlot.semester ? ` · Sem ${classInSlot.semester}` : ''}
                                      {classInSlot.studentCount ? ` • ${classInSlot.studentCount} Mhs` : ''}
                                    </div>

                                    {/* Room info */}
                                    <div className="flex items-center justify-between gap-1 text-[11px]">
                                      <div className="flex items-center gap-1">
                                        <Building className="w-3 h-3 text-slate-400 shrink-0" />
                                        <button
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleOpenNavForRoom(classInSlot.roomName);
                                          }}
                                          className="font-semibold text-blue-700 hover:underline truncate max-w-[105px]"
                                          title="Klik untuk navigasi ruang"
                                        >
                                          {classInSlot.roomCode || classInSlot.roomName.split('(')[0].trim()}
                                        </button>
                                      </div>
                                      {canAdminEditMaster && (
                                        <button
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleOpenAdjustSksModal(classInSlot);
                                          }}
                                          className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-800 hover:text-blue-950 bg-blue-50 hover:bg-blue-100 px-2 py-0.5 rounded-md border border-blue-200 transition-colors"
                                        >
                                          <ArrowLeftRight className="w-2.5 h-2.5" />
                                          <span>{canPickClick ? 'Pilih Lawan' : 'Ubah / Tukar'}</span>
                                        </button>
                                      )}
                                    </div>

                                    {/* Status badge */}
                                    {(classInSlot.attendanceStatus || classInSlot.isPengganti) && (
                                      <div className="flex items-center gap-1 flex-wrap">
                                        {classInSlot.attendanceStatus && (
                                          <span className="text-[10px] font-semibold text-slate-500 bg-slate-50 rounded px-1.5 py-0.5">
                                            {classInSlot.attendanceStatus}
                                          </span>
                                        )}
                                        {classInSlot.isPengganti && (
                                          <span className="text-[10px] font-bold text-white bg-rose-500 rounded px-1.5 py-0.5">
                                            Pengganti
                                          </span>
                                        )}
                                      </div>
                                    )}

                                    {/* Jadwal pengganti per pertemuan – dosen pengampu */}
                                    {canRequestReplacement && isPersonalRole && classInSlot.pertemuanKe && (
                                      <button
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          openReplacement(classInSlot);
                                        }}
                                        className="w-full inline-flex items-center justify-center gap-1 px-2 py-1 text-[10px] font-bold text-white bg-[#082c78] hover:bg-blue-800 rounded-md"
                                      >
                                        <Search className="w-3 h-3" />
                                        <span>{classInSlot.isPengganti ? 'Ubah Jadwal Pengganti' : 'Cari Jadwal Pengganti'}</span>
                                      </button>
                                    )}

                                  </div>
                                  );
                                })}
                              </div>
                            ) : (
                              <div className="h-full min-h-[95px] rounded-xl border border-dashed border-slate-100 flex items-center justify-center">
                                <span className="text-[11px] text-slate-300 italic">Bebas Kuliah</span>
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : canAdminEditMaster ? (
        /* Admin Microsoft Excel-Style Roster View */
        <div className="bg-white rounded-2xl border border-slate-300 shadow-xs overflow-hidden">
          {/* Excel Top Workbook Bar */}
          <div className="bg-[#185c37] text-white px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <FileSpreadsheet className="w-4 h-4 text-emerald-200 shrink-0" />
              <span className="text-xs font-bold truncate">
                Master_Jadwal_{selectedDept}_Ganjil_2026.xlsx —{' '}
                {selectedDept === 'SI'
                  ? 'Sistem Informasi'
                  : selectedDept === 'IF'
                    ? 'Informatika'
                    : 'Teknik Komputer'}
              </span>
              <span className="text-[11px] bg-white/15 px-2 py-0.5 rounded font-medium shrink-0 tabular-nums">
                {excelSortedSchedule.length} baris
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setExcelSort({ key: 'no', dir: 'asc' })}
                className="text-[11px] font-semibold bg-white/10 hover:bg-white/20 px-2.5 py-1 rounded-lg transition-colors"
                title="Kembalikan urutan default (Semester & Kode MK)"
              >
                Urut Default
              </button>
              <button
                type="button"
                onClick={handleExportExcelCsv}
                className="inline-flex items-center gap-1.5 text-[11px] font-bold bg-white text-[#185c37] hover:bg-emerald-50 px-3 py-1 rounded-lg transition-colors shadow-2xs"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Unduh Excel (.CSV)</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs text-slate-800">
              <thead>
                {/* Referensi Kolom ala Excel (A - L) */}
                <tr className="bg-slate-100 text-[10px] font-mono text-slate-400 text-center">
                  {['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'].map((colLetter) => (
                    <th
                      key={colLetter}
                      className="border border-slate-300 py-1 px-2 font-medium select-none"
                    >
                      {colLetter}
                    </th>
                  ))}
                </tr>

                {/* Header Kolom Utama — diawali NO, Kode Matkul, Nama Matkul, SKS, Nama Dosen Pengampu */}
                <tr className="bg-slate-200/75 text-[11px] font-extrabold text-slate-800 uppercase tracking-wide">
                  <th className="border border-slate-300 px-2.5 py-2 text-center w-11">NO</th>
                  <th className="border border-slate-300 px-2.5 py-2 text-left whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleExcelSort('courseCode')}
                      className="inline-flex items-center gap-1 hover:text-[#185c37]"
                    >
                      <span>KODE MATKUL</span>
                      <ArrowUpDown className="w-3 h-3 text-slate-500" />
                    </button>
                  </th>
                  <th className="border border-slate-300 px-2.5 py-2 text-left min-w-[200px]">
                    <button
                      type="button"
                      onClick={() => toggleExcelSort('courseName')}
                      className="inline-flex items-center gap-1 hover:text-[#185c37]"
                    >
                      <span>NAMA MATKUL</span>
                      <ArrowUpDown className="w-3 h-3 text-slate-500" />
                    </button>
                  </th>
                  <th className="border border-slate-300 px-2.5 py-2 text-center whitespace-nowrap w-16">
                    <button
                      type="button"
                      onClick={() => toggleExcelSort('sks')}
                      className="inline-flex items-center gap-1 hover:text-[#185c37]"
                    >
                      <span>SKS</span>
                      <ArrowUpDown className="w-3 h-3 text-slate-500" />
                    </button>
                  </th>
                  <th className="border border-slate-300 px-2.5 py-2 text-left min-w-[210px]">
                    <button
                      type="button"
                      onClick={() => toggleExcelSort('lecturer')}
                      className="inline-flex items-center gap-1 hover:text-[#185c37]"
                    >
                      <span>NAMA DOSEN PENGAMPU</span>
                      <ArrowUpDown className="w-3 h-3 text-slate-500" />
                    </button>
                  </th>
                  <th className="border border-slate-300 px-2.5 py-2 text-center whitespace-nowrap w-16">
                    KELAS
                  </th>
                  <th className="border border-slate-300 px-2.5 py-2 text-center whitespace-nowrap w-16">
                    <button
                      type="button"
                      onClick={() => toggleExcelSort('semester')}
                      className="inline-flex items-center gap-1 hover:text-[#185c37]"
                    >
                      <span>SEM</span>
                      <ArrowUpDown className="w-3 h-3 text-slate-500" />
                    </button>
                  </th>
                  <th className="border border-slate-300 px-2.5 py-2 text-left whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleExcelSort('day')}
                      className="inline-flex items-center gap-1 hover:text-[#185c37]"
                    >
                      <span>HARI</span>
                      <ArrowUpDown className="w-3 h-3 text-slate-500" />
                    </button>
                  </th>
                  <th className="border border-slate-300 px-2.5 py-2 text-left whitespace-nowrap">
                    WAKTU
                  </th>
                  <th className="border border-slate-300 px-2.5 py-2 text-left whitespace-nowrap">
                    RUANG
                  </th>
                  <th className="border border-slate-300 px-2.5 py-2 text-center whitespace-nowrap w-16">
                    MHS
                  </th>
                  <th className="border border-slate-300 px-2.5 py-2 text-center whitespace-nowrap">
                    AKSI
                  </th>
                </tr>
              </thead>

              <tbody>
                {excelSortedSchedule.length === 0 ? (
                  <tr>
                    <td
                      colSpan={12}
                      className="border border-slate-300 p-10 text-center text-xs text-slate-500 bg-white"
                    >
                      Tidak ada baris jadwal yang cocok dengan filter jurusan, semester, atau pencarian saat ini.
                    </td>
                  </tr>
                ) : (
                  excelSortedSchedule.map((item, idx) => {
                    const isEditingTarget = isAdjustSksModalOpen && adjustTargetId === item.id;
                    const isSwapCandidate = isAdjustSksModalOpen && previewOpponentId === item.id;
                    const isPickOpponent =
                      isAdjustSksModalOpen && isPickingFromGrid && item.id !== adjustTargetId;
                    return (
                      <tr
                        key={item.id}
                        className={`transition-colors ${
                          isEditingTarget
                            ? 'bg-blue-50'
                            : isSwapCandidate
                              ? 'bg-amber-50'
                              : idx % 2 === 0
                                ? 'bg-white hover:bg-emerald-50/45'
                                : 'bg-slate-50/70 hover:bg-emerald-50/45'
                        }`}
                      >
                        <td className="border border-slate-300 px-2.5 py-2 text-center font-mono text-[11px] font-semibold text-slate-500 bg-slate-100/70 tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="border border-slate-300 px-2.5 py-2 font-mono font-bold text-slate-900 whitespace-nowrap">
                          {item.courseCode}
                        </td>
                        <td className="border border-slate-300 px-2.5 py-2 font-semibold text-slate-900">
                          {item.courseName}
                        </td>
                        <td className="border border-slate-300 px-2.5 py-2 text-center font-bold text-slate-800 tabular-nums">
                          {item.sks}
                        </td>
                        <td className="border border-slate-300 px-2.5 py-2 text-slate-700 leading-snug">
                          {item.allLecturers || item.lecturerName}
                        </td>
                        <td className="border border-slate-300 px-2.5 py-2 text-center font-semibold text-slate-800 whitespace-nowrap">
                          {item.shortClass || item.classLabel}
                        </td>
                        <td className="border border-slate-300 px-2.5 py-2 text-center text-slate-700 tabular-nums whitespace-nowrap">
                          {item.semester ?? '-'}
                        </td>
                        <td className="border border-slate-300 px-2.5 py-2 font-medium text-slate-800 whitespace-nowrap">
                          {item.day.charAt(0) + item.day.slice(1).toLowerCase()}
                        </td>
                        <td className="border border-slate-300 px-2.5 py-2 font-mono text-[11px] text-slate-700 whitespace-nowrap tabular-nums">
                          {item.timeLabel}
                        </td>
                        <td className="border border-slate-300 px-2.5 py-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleOpenNavForRoom(item.roomName)}
                            className="font-mono font-semibold text-blue-700 hover:underline"
                            title="Lihat denah & detail ruang"
                          >
                            {item.roomCode || item.roomName.split('(')[0].trim()}
                          </button>
                        </td>
                        <td className="border border-slate-300 px-2.5 py-2 text-center text-slate-700 tabular-nums whitespace-nowrap">
                          {item.studentCount ?? '-'}
                        </td>
                        <td className="border border-slate-300 px-2 py-1.5 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleOpenAdjustSksModal(item)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded-md border transition-colors ${
                              isPickOpponent
                                ? 'bg-amber-100 text-amber-900 border-amber-300 hover:bg-amber-200'
                                : 'bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100'
                            }`}
                          >
                            <ArrowLeftRight className="w-3 h-3" />
                            <span>{isPickOpponent ? 'Pilih Lawan' : 'Ubah / Tukar'}</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Excel Bottom Sheet Tabs + Status Bar */}
          <div className="bg-slate-100 border-t border-slate-300 px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1 flex-wrap">
              <span className="text-slate-500 font-semibold mr-1.5">Sheet:</span>
              {(['SI', 'IF', 'TK'] as const).map((dept) => {
                const active = selectedDept === dept;
                return (
                  <button
                    key={dept}
                    type="button"
                    onClick={() => handleSelectDept(dept)}
                    className={`px-3 py-1 rounded-md font-bold border transition-colors ${
                      active
                        ? 'bg-white text-[#185c37] border-slate-300 shadow-2xs'
                        : 'bg-slate-200/70 text-slate-600 border-transparent hover:bg-slate-200'
                    }`}
                  >
                    {dept === 'SI' ? 'SI' : dept === 'IF' ? 'IF' : 'TK'} ({deptCounts[dept]})
                  </button>
                );
              })}
            </div>

            <div className="text-slate-600 font-medium tabular-nums">
              Total Tampil: <strong className="text-slate-900">{excelSortedSchedule.length} Kelas</strong> ·{' '}
              <strong className="text-slate-900">
                {excelSortedSchedule.reduce((sum, r) => sum + r.sks, 0)} SKS
              </strong>
            </div>
          </div>
        </div>
      ) : (
        /* Table Detail View */
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[11px]">
                <tr>
                  <th className="p-3.5">Hari & Jam</th>
                  <th className="p-3.5">Kode MK</th>
                  <th className="p-3.5">Mata Kuliah</th>
                  <th className="p-3.5">Kelas & SKS</th>
                  <th className="p-3.5">Ruang Kuliah</th>
                  <th className="p-3.5">{rosterView === 'dosen' ? 'Peserta' : 'Dosen Pengampu'}</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSchedule.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-10 text-center text-xs text-slate-500">
                      Tidak ada kelas yang cocok dengan filter jurusan, semester, atau pencarian saat ini.
                    </td>
                  </tr>
                ) : (
                  filteredSchedule.map((item) => {
                  const isEditingTarget = isAdjustSksModalOpen && adjustTargetId === item.id;
                  const isSwapCandidate = isAdjustSksModalOpen && previewOpponentId === item.id;
                  return (
                  <tr
                    key={item.id}
                    className={`transition-colors ${
                      isEditingTarget
                        ? 'bg-blue-50/70'
                        : isSwapCandidate
                          ? 'bg-amber-50/70'
                          : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="p-3.5 font-bold text-slate-800">
                      <div>{item.day.charAt(0) + item.day.slice(1).toLowerCase()}</div>
                      {item.tanggal && (
                        <div className="text-[10px] text-slate-500 font-semibold tabular-nums">{formatDdMmYyyy(item.tanggal)}</div>
                      )}
                      <div className="text-[10px] text-slate-400 font-normal whitespace-nowrap">{item.timeLabel}</div>
                      {!isPersonalView && (
                        <div className="text-[10px] text-blue-600 font-semibold mt-0.5">Sesi {item.sessionIndex}</div>
                      )}
                    </td>
                    <td className="p-3.5">
                      <div className="font-mono font-bold text-blue-700">{item.courseCode}</div>
                      {!isPersonalView && (
                      <span
                        className={`text-[9px] font-bold px-1.5 py-0.5 rounded border inline-block mt-0.5 ${item.department === 'SI'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : item.department === 'IF'
                            ? 'bg-sky-50 text-sky-700 border-sky-200'
                            : 'bg-purple-50 text-purple-700 border-purple-200'
                          }`}
                      >
                        {item.department === 'SI' ? 'SI' : item.department === 'IF' ? 'IF' : 'TK'}
                      </span>
                      )}
                    </td>
                    <td className="p-3.5 font-semibold text-slate-900">
                      <div>{item.courseName}</div>
                      {!isPersonalView && (
                      <span className={`text-[10px] font-normal px-1.5 py-0.5 rounded mt-0.5 inline-block ${item.type === 'Praktikum' ? 'bg-purple-50 text-purple-700' :
                        item.type === 'Seminar' ? 'bg-orange-50 text-orange-700' :
                          'bg-sky-50 text-sky-700'
                        }`}>{item.type}</span>
                      )}
                    </td>
                    <td className="p-3.5 text-slate-700">
                      <div className="font-semibold">
                        {item.classLabel}
                        {item.semester ? ` · Sem ${item.semester}` : ''}
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                          {item.sks} SKS
                        </span>
                        {!isPersonalView && (
                          <span className="text-[10px] text-slate-500 font-medium">
                            ({item.sks * 50} Menit)
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-3.5">
                      <button
                        onClick={() => handleOpenNavForRoom(item.roomName)}
                        className="text-blue-700 hover:underline font-semibold flex items-center gap-1"
                      >
                        <Building className="w-3.5 h-3.5 shrink-0" />
                        <span className="font-mono">{item.roomCode || item.roomName.split('(')[0].trim()}</span>
                      </button>
                      {!isPersonalView && (
                        <>
                          <div className="text-[10px] text-slate-400 mt-0.5">Lt. {item.floor} • {item.building}</div>
                          <div className="text-[10px] text-slate-400">Kapasitas: {item.capacity}</div>
                        </>
                      )}
                    </td>
                    <td className="p-3.5 text-slate-700">
                      {rosterView === 'dosen' ? (
                        <div>
                          <div className="font-semibold">{item.studentCount} Mahasiswa</div>
                        </div>
                      ) : (
                        <div>
                          <div className="font-semibold text-slate-900 text-xs">{item.lecturerName}</div>
                          {item.lecturerNip && <div className="text-[10px] text-slate-400">NIP: {item.lecturerNip}</div>}
                        </div>
                      )}
                    </td>
                    <td className="p-3.5">
                      {item.attendanceStatus && (
                        <span className="text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-full">
                          {item.attendanceStatus}
                        </span>
                      )}
                      {item.isPengganti && (
                        <span className="ml-1 text-[10px] font-bold text-white bg-rose-500 px-2 py-0.5 rounded-full">
                          Pengganti
                        </span>
                      )}
                    </td>
                    <td className="p-3.5">{renderCourseActions(item)}</td>
                  </tr>
                  );
                }))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Bottom Banner (master) ── */}
      {!isPersonalView && (
      <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600">
        <div className="flex items-center gap-2">
          {rosterView === 'master' && masterMetrics.hardCount > 0 ? (
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          )}
          <span>
            {masterMetrics.hardCount === 0
                  ? 'Master jadwal FTI telah tervalidasi 0 bentrok wajib dan siap diajukan ke Wakil Dekan I.'
                  : `Terdapat ${masterMetrics.hardCount} bentrok wajib dan ${masterMetrics.softCount} peringatan yang perlu diselesaikan di menu Validasi & Konflik.`}
          </span>
        </div>
        <button onClick={handlePrint} className="font-bold text-blue-700 hover:underline flex items-center gap-1 shrink-0">
          <Printer className="w-3.5 h-3.5" />
          <span>Cetak Salinan Resmi</span>
        </button>
      </div>
      )}
    </div>
  );
};
