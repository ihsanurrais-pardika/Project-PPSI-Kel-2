import React, { useState, useMemo, useEffect } from 'react';
import { useApp } from '../context/AppContext';
import { apiService, type PertemuanItem, type JadwalSayaKelas, type BackendClassItem } from '../services/api';
import { PenyesuaianSksModal } from '../components/PenyesuaianSksModal';
import { JadwalPenggantiModal, type PertemuanTarget } from '../components/JadwalPenggantiModal';
import { addDaysIso, buildSemesterWeeks, buildWeekDateMapping, formatDdMmYyyy } from '../utils/weekDates';
import { WeekPicker } from '../components/WeekPicker';
import { cetakJadwalMaster, cetakJadwalPribadi } from '../utils/cetakJadwal';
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
  BookOpen,
  ShieldCheck,
  Building,
  AlertCircle,
  ArrowLeftRight,
  FileSpreadsheet,
  ArrowUpDown,
  GripVertical,
  Sparkles,
  X,
  Send,
  Loader2,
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
  studentCount?: number;
  department: 'SI' | 'IF' | 'TK';
  attendanceStatus?: string;
  // Data dari database (jadwal_kuliah + pertemuan_kuliah)
  idJadwal?: number;
  pertemuanKe?: number;
  tanggal?: string;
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
    idJadwal: c.id_jadwal,
    pertemuanKe: m.pertemuan_ke,
    tanggal: m.tanggal,
    isPengganti: m.is_pengganti,
  };
}

// ─── Main Page Component ─────────────────────────────────────────────────────
export const JadwalTerpaduPage: React.FC = () => {
  const {
    currentRole,
    currentUser,
    schedule: masterSchedule,
    showToast,
    rooms,
    conflicts,
    validationReport,
    scheduleApprovalStatus,
    backendClasses,
    latestCPSATResult,
    submitScheduleToWadek,
    setActivePage,
    createManualScheduleItem,
    updateScheduleClassSksAndTime,
    swapScheduleItems,
    pendingManualEditScheduleId,
    setPendingManualEditScheduleId,
    backendStatus,
  } = useApp();

  // Jadwal pribadi mahasiswa di luar scope (tanpa KRS): hanya tampilan dosen & master
  const [rosterView, setRosterView] = useState<'dosen' | 'master'>(
    currentRole === 'dosen' ? 'dosen' : 'master'
  );

  useEffect(() => {
    setRosterView(currentRole === 'dosen' ? 'dosen' : 'master');
  }, [currentRole]);

  const isAdmin = currentRole === 'admin';
  const canAdminEditMaster = isAdmin && rosterView === 'master';
  // Jadwal pengganti per pertemuan hanya dapat diubah oleh dosen pengampu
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
  const [manualTrayToggle, setManualTrayToggle] = useState<boolean | null>(null);
  const [selectedTrayClassId, setSelectedTrayClassId] = useState<string | null>(null);
  const [dragPayload, setDragPayload] = useState<
    { kind: 'new'; classId: string } | { kind: 'move'; scheduleId: string } | null
  >(null);
  const [dragOverCell, setDragOverCell] = useState<string | null>(null);
  const [quickPlacePending, setQuickPlacePending] = useState<{
    day: string;
    sessionId: number;
    startTime: string;
    classItem: BackendClassItem;
  } | null>(null);
  const [isPlacingManual, setIsPlacingManual] = useState(false);
  const [isSubmittingWadek, setIsSubmittingWadek] = useState(false);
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
    if (!canAdminEditMaster) {
      setSelectedTrayClassId(null);
      setDragPayload(null);
      setDragOverCell(null);
      setQuickPlacePending(null);
    }
  }, [canAdminEditMaster, isAdjustSksModalOpen]);

  const unscheduledClasses = useMemo(() => {
    const normClassLabel = (lbl?: string) =>
      (lbl || '').replace(/^kelas\s+/i, '').trim().toUpperCase();
    const scheduledKeys = new Set(
      masterSchedule.map(
        (s) => `${(s.courseCode || '').trim().toUpperCase()}|${normClassLabel(s.classLabel || s.className)}`
      )
    );
    return backendClasses.filter((c) => {
      const status = (c.status_kelas || 'TERBUKA').toUpperCase();
      if (!c.requires_room || status === 'DIBATALKAN' || status === 'DRAFT') return false;
      const key = `${(c.course_code || '').trim().toUpperCase()}|${normClassLabel(c.class_label)}`;
      return !scheduledKeys.has(key);
    });
  }, [backendClasses, masterSchedule]);

  const isManualTrayOpen =
    manualTrayToggle !== null ? manualTrayToggle : unscheduledClasses.length > 0;

  const deptUnscheduledClasses = useMemo(
    () => unscheduledClasses.filter((c) => c.department.toUpperCase() === selectedDept),
    [unscheduledClasses, selectedDept]
  );

  const activeRoomsList = useMemo(
    () =>
      rooms
        .filter((r) => r.status !== 'Pemeliharaan' && r.status !== 'Pemeliharaan Berkala')
        .slice()
        .sort((a, b) => a.capacity - b.capacity || a.code.localeCompare(b.code)),
    [rooms]
  );

  const toDayTitle = (dayUpper: string) =>
    dayUpper.charAt(0).toUpperCase() + dayUpper.slice(1).toLowerCase();

  const findFreeRoomsForSlot = (
    dayUpper: string,
    startTime: string,
    endTime: string,
    enrolledCount: number,
    ignoreScheduleId?: string
  ) => {
    const sMin = toMinutesJt(startTime);
    const eMin = toMinutesJt(endTime);
    const busyRoomKeys = new Set<string>();

    masterSchedule.forEach((item) => {
      if (ignoreScheduleId && item.id === ignoreScheduleId) return;
      if ((item.day || '').toUpperCase() !== dayUpper.toUpperCase()) return;
      const parts = (item.timeLabel || item.time || '')
        .split(' - ')
        .map((x) => x.trim())
        .filter(Boolean);
      const oStart = toMinutesJt(parts[0] || getSessionDefaultStartTime(item.sessionIndex || 1));
      const oEnd = toMinutesJt(parts[1] || calculateEndTime(parts[0] || '07:30', item.sks || 2));
      if (sMin < oEnd && eMin > oStart) {
        if (item.dbRuangId) busyRoomKeys.add(String(item.dbRuangId));
        if (item.roomId) busyRoomKeys.add(String(item.roomId));
        if (item.roomName) busyRoomKeys.add(item.roomName.split('(')[0].trim().toUpperCase());
      }
    });

    const isBusy = (r: typeof activeRoomsList[number]) =>
      busyRoomKeys.has(String(r.id)) || busyRoomKeys.has(r.code.trim().toUpperCase());

    const allFreeRooms = activeRoomsList.filter((r) => !isBusy(r));
    const fitFreeRooms = allFreeRooms.filter((r) => r.capacity >= enrolledCount);
    return { fitFreeRooms, allFreeRooms, isBusy };
  };

  const placeUnscheduledClassAtSlot = async (
    classItem: BackendClassItem,
    dayUpper: string,
    sessionId: number,
    startTime: string,
    forcedRoomId?: string
  ) => {
    if (!canAdminEditMaster || isPlacingManual) return;
    const sksVal = classItem.sks || 2;
    const endTime = calculateEndTime(startTime, sksVal);

    if (!forcedRoomId) {
      setQuickPlacePending({ day: dayUpper, sessionId, startTime, classItem });
      return;
    }

    setIsPlacingManual(true);
    const ok = await createManualScheduleItem({
      classId: classItem.id,
      day: toDayTitle(dayUpper),
      startTime,
      endTime,
      roomId: forcedRoomId,
      sks: sksVal,
    });
    setIsPlacingManual(false);
    if (ok) {
      setSelectedTrayClassId(null);
      setQuickPlacePending(null);
    }
  };

  const moveExistingCardToSlot = async (
    scheduleId: string,
    dayUpper: string,
    sessionId: number,
    startTime: string
  ) => {
    if (!canAdminEditMaster || isPlacingManual) return;
    const item = masterSchedule.find((s) => s.id === scheduleId);
    if (!item) return;

    const sksVal = item.sks || 2;
    const endTime = calculateEndTime(startTime, sksVal);
    const parts = (item.timeLabel || item.time || '').split(' - ').map((x) => x.trim());
    const currentStart = parts[0] || getSessionDefaultStartTime(item.sessionIndex || 1);
    if ((item.day || '').toUpperCase() === dayUpper.toUpperCase() && currentStart === startTime) {
      return;
    }

    const { fitFreeRooms, isBusy } = findFreeRoomsForSlot(
      dayUpper,
      startTime,
      endTime,
      item.studentCount || 0,
      scheduleId
    );
    const currentRoom = activeRoomsList.find(
      (r) =>
        String(r.id) === String(item.dbRuangId ?? item.roomId) ||
        r.code.trim().toUpperCase() === (item.roomName || '').split('(')[0].trim().toUpperCase()
    );
    let targetRoom = currentRoom;
    if ((!currentRoom || isBusy(currentRoom)) && fitFreeRooms.length > 0) {
      targetRoom = fitFreeRooms[0];
    }

    setIsPlacingManual(true);
    await updateScheduleClassSksAndTime(scheduleId, {
      sks: sksVal,
      day: toDayTitle(dayUpper),
      sessionIndex: sessionId,
      startTime,
      endTime,
      roomId: targetRoom ? String(targetRoom.id) : item.roomId,
      roomName: targetRoom?.code || item.roomName,
    });
    setIsPlacingManual(false);
  };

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


  // Jadwal pribadi dosen dari database (pengampu_kelas + pertemuan_kuliah)
  const [dbClasses, setDbClasses] = useState<JadwalSayaKelas[] | null>(null);
  const [semesterLabel, setSemesterLabel] = useState<string | null>(null);
  const [semesterRange, setSemesterRange] = useState<{ mulai: string; selesai: string } | null>(null);
  const [dbPersonalError, setDbPersonalError] = useState<string | null>(null);
  const [isSchedulePublished, setIsSchedulePublished] = useState<boolean>(true);
  // Minggu yang ditampilkan pada jadwal pribadi (Senin, YYYY-MM-DD)
  const [weekStart, setWeekStart] = useState<string>(() => buildWeekDateMapping().Senin.dateStr);
  const weekDates = useMemo(() => {
    const out: Record<string, string> = {};
    ['SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT'].forEach((d, i) => {
      out[d] = addDaysIso(weekStart, i);
    });
    return out;
  }, [weekStart]);

  // Daftar minggu perkuliahan (untuk pemilih minggu): seluruh minggu semester.
  // Tampilan awal tetap minggu berjalan.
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
  const isPersonalRole = currentRole === 'dosen';
  const loadJadwalSaya = React.useCallback(() => {
    if (!isPersonalRole || backendStatus !== 'connected' || !currentUser.email) return;
    apiService
      .getJadwalSaya()
      .then((res) => {
        setIsSchedulePublished(res.published !== false);
        setDbClasses(res.classes);
        setSemesterLabel(res.semester?.label || null);
        setSemesterRange(res.semester ? { mulai: res.semester.tgl_mulai, selesai: res.semester.tgl_selesai } : null);
        setDbPersonalError(null);
      })
      .catch((err: any) => {
        setDbClasses(null);
        setDbPersonalError(err.message || 'Gagal memuat jadwal Anda. Silakan coba lagi.');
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
    if (rosterView === 'dosen') {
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

    if (scheduleApprovalStatus === 'Draf') {
      authTitle = 'Draf';
      authSub = 'Belum Diajukan ke Wakil Dekan I';
      authTone = 'text-slate-600';
    } else if (scheduleApprovalStatus === 'Resmi') {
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

  const isAlreadySubmittedToWadek = latestCPSATResult?.tahap === 'VERIFIKASI_WD1';
  const isApprovedOrPublished =
    scheduleApprovalStatus === 'Disetujui' || scheduleApprovalStatus === 'Resmi';
  const showSubmitWadekAction =
    canAdminEditMaster && masterSchedule.length > 0 && !isApprovedOrPublished;

  const handleSubmitToWadek = async () => {
    if (isSubmittingWadek) return;
    if (masterMetrics.hardCount > 0) {
      showToast(
        'Masih terdapat bentrok wajib. Selesaikan terlebih dahulu di menu Cek Bentrok Jadwal.',
        'warning'
      );
      return;
    }
    setIsSubmittingWadek(true);
    const ok = await submitScheduleToWadek();
    setIsSubmittingWadek(false);
    if (ok) {
      setActivePage('approval_wadek');
    }
  };

  // Ringkasan jadwal pribadi dihitung dari kelas di database (bukan per minggu)
  const isPersonalView = rosterView === 'dosen';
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

  const handlePrint = () => {
    // Jadwal pribadi dosen: dokumen resmi dengan kop surat
    if (rosterView === 'dosen' && isPersonalRole) {
      if (!dbClasses) {
        showToast('Jadwal belum termuat.', 'warning');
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
    // Jadwal master (admin): dokumen resmi dengan kop surat, sesuai filter yang tampil
    const filterLain: string[] = [];
    if (selectedSks !== 'Semua') filterLain.push(`${selectedSks} SKS`);
    if (filterDay !== 'Semua') filterLain.push(`Hari ${filterDay.charAt(0)}${filterDay.slice(1).toLowerCase()}`);
    if (searchTerm.trim()) filterLain.push(`Pencarian "${searchTerm.trim()}"`);
    cetakJadwalMaster({
      departemen: getDepartmentLabel(selectedDept),
      semesterLabel: validationReport?.semester_label || null,
      semesterPaket: selectedSemester === 'Semua' ? null : selectedSemester,
      versiLabel: validationReport?.version_number ? `Versi #${validationReport.version_number}` : null,
      statusLabel: masterMetrics.authTitle,
      filterLain,
      items: filteredSchedule.map((it) => ({
        courseCode: it.courseCode,
        courseName: it.courseName,
        classLabel: it.classLabel,
        semester: it.semester,
        sks: it.sks,
        day: it.day,
        timeStart: it.timeStart,
        timeEnd: it.timeEnd,
        roomCode: it.roomCode || it.roomName,
        lecturers: it.allLecturers || it.lecturerName,
        studentCount: it.studentCount,
      })),
    });
  };

  // Render the action button column in both views
  const renderCourseActions = (item: PersonalCourseItem) => {
    return (
      <div className="flex items-center gap-1.5 flex-wrap">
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

        {/* Jadwal Pengganti per pertemuan – dosen pengampu */}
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
          {!isSchedulePublished
            ? 'Jadwal perkuliahan resmi belum dipublikasikan oleh Admin Fakultas. Jadwal akan muncul otomatis setelah disetujui Wakil Dekan I dan dipublikasikan.'
            : dbClasses && dbClasses.length > 0
              ? (
                // Dosen punya kelas, hanya minggu terpilih yang tidak berisi pertemuan (mis. masa ujian atau di luar 16 pertemuan)
                <>
                  Tidak ada pertemuan kuliah pada{' '}
                  {weekOptions.find((w) => w.start === weekStart)?.label || 'minggu ini'}. Anda mengampu{' '}
                  {dbClasses.length} kelas; pilih minggu lain untuk melihat jadwalnya.
                </>
              )
              : (
                <>
                  Belum ada kelas yang terhubung dengan akun Anda
                  {currentRole === 'dosen' ? ' (tabel pengampu_kelas).' : ' (kelas angkatan di prodi Anda).'}
                </>
              )}
        </div>
      )}

      {/* ── Popup Pilihan Ruang Ringkas (Otomatis atau Pilih Manual) ── */}
      {quickPlacePending && canAdminEditMaster && (() => {
        const endT = calculateEndTime(quickPlacePending.startTime, quickPlacePending.classItem.sks || 2);
        const { fitFreeRooms, isBusy } = findFreeRoomsForSlot(
          quickPlacePending.day,
          quickPlacePending.startTime,
          endT,
          quickPlacePending.classItem.enrolled_count
        );
        const bestRoom = fitFreeRooms[0] || null;
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-xs">
            <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-md w-full p-5 space-y-3.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h4 className="text-sm font-bold text-slate-900">Pilih Ruang Kuliah</h4>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    <strong>{quickPlacePending.classItem.course_code}</strong> ({quickPlacePending.classItem.class_label}) •{' '}
                    {toDayTitle(quickPlacePending.day)} {quickPlacePending.startTime}–{endT} ({quickPlacePending.classItem.enrolled_count} Mhs)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setQuickPlacePending(null)}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {bestRoom ? (
                <button
                  type="button"
                  disabled={isPlacingManual}
                  onClick={() =>
                    void placeUnscheduledClassAtSlot(
                      quickPlacePending.classItem,
                      quickPlacePending.day,
                      quickPlacePending.sessionId,
                      quickPlacePending.startTime,
                      String(bestRoom.id)
                    )
                  }
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl font-bold text-white bg-[#082c78] hover:bg-blue-900 shadow-xs disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <Sparkles className="w-4 h-4 text-blue-200" />
                  <span>
                    Pilih Ruang Otomatis ({bestRoom.code} · {bestRoom.capacity} kursi)
                  </span>
                </button>
              ) : (
                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-medium">
                  Tidak ada ruang kosong yang kapasitasnya mencukupi di slot ini.
                </div>
              )}

              <div className="text-[11px] font-semibold text-slate-500 pt-0.5">
                Atau pilih ruang secara manual:
              </div>

              <div className="grid grid-cols-2 gap-2 max-h-60 overflow-y-auto pr-1">
                {activeRoomsList.map((r) => {
                  const busy = isBusy(r);
                  const tooSmall = r.capacity < quickPlacePending.classItem.enrolled_count;
                  const disabled = busy || tooSmall || isPlacingManual;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      disabled={disabled}
                      onClick={() =>
                        void placeUnscheduledClassAtSlot(
                          quickPlacePending.classItem,
                          quickPlacePending.day,
                          quickPlacePending.sessionId,
                          quickPlacePending.startTime,
                          String(r.id)
                        )
                      }
                      className={`p-2.5 rounded-xl border text-left transition-all ${
                        disabled
                          ? 'bg-slate-50 border-slate-200 text-slate-400 cursor-not-allowed'
                          : 'bg-white border-slate-200 hover:border-blue-600 hover:bg-blue-50/70 text-slate-800 cursor-pointer'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 font-bold">
                        <span>{r.code}</span>
                        <span className="text-[10px] font-semibold">
                          {busy ? 'Dipakai' : tooSmall ? 'Kurang' : `${r.capacity} kursi`}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-500 mt-0.5">
                        {r.building} · Lt. {r.floor}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}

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

      {/* ── 4 Summary Cards ── */}
      <div className={`grid grid-cols-2 gap-3.5 ${rosterView === 'dosen' ? 'lg:grid-cols-3' : 'lg:grid-cols-4'}`}>
        {rosterView === 'dosen' ? (
          <>
            <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Beban BKD Mengajar</span>
                <div className="w-7 h-7 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                  <Clock className="w-3.5 h-3.5" />
                </div>
              </div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="text-xl font-bold tabular-nums text-slate-900">{totalSks}</span>
                <span className="text-xs font-medium text-slate-500">SKS</span>
              </div>
            </div>
            <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Kelas Diampu</span>
                <div className="w-7 h-7 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                  <BookOpen className="w-3.5 h-3.5" />
                </div>
              </div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="text-xl font-bold tabular-nums text-blue-700">{totalCourses}</span>
                <span className="text-xs font-medium text-slate-500">Kelas</span>
              </div>
            </div>
            <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Hari Mengajar Rutin</span>
                <div className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                  <Calendar className="w-3.5 h-3.5" />
                </div>
              </div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="text-xl font-bold tabular-nums text-slate-900">{teachingDays.length}</span>
                <span className="text-xs font-medium text-slate-500">Hari</span>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Seksi Terjadwal ({selectedDept})
                {selectedSemester !== 'Semua' ? ` · Sem ${selectedSemester}` : ''}</span>
                <div className="w-7 h-7 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                  <BookOpen className="w-3.5 h-3.5" />
                </div>
              </div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="text-xl font-bold tabular-nums text-slate-900">{filteredSchedule.length}</span>
                <span className="text-xs font-medium text-slate-500">Kelas</span>
              </div>
              <div className="text-xs font-medium text-slate-500 mt-0.5 truncate">
                {getDepartmentLabel(selectedDept)}
                {selectedSks !== 'Semua' ? ` · ${selectedSks} SKS` : ''}
              </div>
            </div>
            <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Kepatuhan Jadwal</span>
                <div className={`w-7 h-7 rounded-lg ${masterMetrics.hardCount === 0 ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'} flex items-center justify-center shrink-0`}>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                </div>
              </div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className={`text-xl font-bold tabular-nums ${masterMetrics.hardCount === 0 ? 'text-emerald-700' : 'text-rose-700'}`}>{masterMetrics.compliancePct}%</span>
                <span className="text-xs font-medium text-slate-500">Bebas Bentrok</span>
              </div>
              <div className="text-xs font-medium text-slate-500 mt-0.5 tabular-nums">
                {masterMetrics.hardCount} Bentrok Wajib · {masterMetrics.softCount} Peringatan
              </div>
            </div>
            <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Okupansi Ruang FTI</span>
                <div className="w-7 h-7 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                  <Building className="w-3.5 h-3.5" />
                </div>
              </div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="text-xl font-bold tabular-nums text-blue-700">{masterMetrics.occupancyPct}%</span>
              </div>
              <div className="text-xs font-medium text-slate-500 mt-0.5 tabular-nums">
                {masterMetrics.totalMaster} kelas di {masterMetrics.activeRooms} ruang aktif
              </div>
            </div>
            <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Status Otorisasi</span>
                <div className="w-7 h-7 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-3.5 h-3.5" />
                </div>
              </div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className={`text-xl font-bold ${masterMetrics.authTone}`}>{masterMetrics.authTitle}</span>
              </div>
              <div className="text-xs font-medium text-slate-500 mt-0.5">
                {masterMetrics.authSub}
              </div>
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

            <button
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-xl hover:bg-slate-50 shadow-2xs transition-colors shrink-0"
            >
              <Printer className="w-3.5 h-3.5 text-slate-500" />
              <span>Cetak Jadwal</span>
            </button>

            {canAdminEditMaster && (
              <>
                <button
                  onClick={() => setManualTrayToggle(!isManualTrayOpen)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-xl border transition-all shadow-2xs shrink-0 ${
                    isManualTrayOpen
                      ? 'text-blue-900 bg-blue-100 border-blue-300'
                      : 'text-[#082c78] bg-blue-50 hover:bg-blue-100 border-blue-200'
                  }`}
                  title="Tampilkan atau sembunyikan papan seret & lepas (drag and drop) kelas ke kalender"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Susun Manual</span>
                  {unscheduledClasses.length > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-[#082c78] text-white tabular-nums">
                      {unscheduledClasses.length}
                    </span>
                  )}
                </button>
                <button
                  onClick={() => handleOpenAdjustSksModal(null)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-[#082c78] hover:bg-blue-900 rounded-xl transition-all shadow-xs shrink-0"
                  title="Ubah jadwal secara manual atau tukar jadwal antar kelas tanpa bentrok"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  <span>Ubah / Tukar Jadwal</span>
                </button>
                {showSubmitWadekAction && (
                  isAlreadySubmittedToWadek ? (
                    <button
                      onClick={() => setActivePage('approval_wadek')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-xl transition-all shadow-2xs shrink-0"
                      title="Jadwal sudah diajukan dan menunggu persetujuan Wakil Dekan I"
                    >
                      <Clock className="w-3.5 h-3.5" />
                      <span>Menunggu Review Wadek I</span>
                    </button>
                  ) : (
                    <button
                      onClick={() => void handleSubmitToWadek()}
                      disabled={isSubmittingWadek || masterMetrics.hardCount > 0}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl transition-all shadow-xs shrink-0"
                      title={
                        masterMetrics.hardCount > 0
                          ? 'Selesaikan bentrok wajib terlebih dahulu sebelum mengajukan ke Wadek I'
                          : 'Ajukan susunan jadwal ini ke Wakil Dekan I untuk disetujui'
                      }
                    >
                      {isSubmittingWadek ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5" />
                      )}
                      <span>{isSubmittingWadek ? 'Mengajukan...' : 'Ajukan ke Wadek I'}</span>
                    </button>
                  )
                )}
              </>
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
                placeholder={isPersonalView ? 'Cari mata kuliah...' : 'Cari mata kuliah, ruang, atau dosen...'}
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

      {/* ── Papan Drag & Drop Susun Manual (Inline di atas Kalender, Khusus Admin) ── */}
      {canAdminEditMaster && viewMode === 'calendar' && isManualTrayOpen && (
        <div className="bg-blue-50/70 border border-blue-200 rounded-2xl p-3.5 space-y-2.5 shadow-2xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#082c78] text-white text-[11px] font-bold">
                <GripVertical className="w-3.5 h-3.5" />
                Susun Manual
              </span>
              {selectedTrayClassId ? (
                <span className="text-xs font-semibold text-blue-900">
                  Klik kotak jadwal di bawah untuk menempatkan kelas terpilih, atau{' '}
                  <button
                    type="button"
                    onClick={() => setSelectedTrayClassId(null)}
                    className="underline font-bold"
                  >
                    batalkan pilihan
                  </button>
                  .
                </span>
              ) : (
                <span className="text-xs text-slate-600">
                  Seret kartu kelas ajuan ke kotak <strong>Hari × Sesi</strong> di kalender (atau klik kartu lalu klik kotak tujuan).
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setManualTrayToggle(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white/80"
                title="Sembunyikan papan susun manual"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {deptUnscheduledClasses.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-white/80 border border-emerald-200 rounded-xl px-3.5 py-2 text-xs text-emerald-800">
              <span className="flex items-center gap-1.5 font-semibold">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                Semua kelas ajuan departemen {selectedDept} sudah masuk jadwal. Anda masih bisa menggeser kartu langsung di kalender.
              </span>
              {unscheduledClasses.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-slate-500">Prodi lain menunggu:</span>
                  {(['SI', 'IF', 'TK'] as const)
                    .filter((d) => d !== selectedDept && unscheduledClasses.some((c) => c.department.toUpperCase() === d))
                    .map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => handleSelectDept(d)}
                        className="px-2 py-0.5 rounded-md bg-blue-100 text-blue-800 font-bold text-[11px] hover:bg-blue-200"
                      >
                        {d} ({unscheduledClasses.filter((c) => c.department.toUpperCase() === d).length})
                      </button>
                    ))}
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-stretch gap-2 overflow-x-auto pb-1">
              {deptUnscheduledClasses.map((cls) => {
                const isSelected = selectedTrayClassId === cls.id;
                return (
                  <div
                    key={cls.id}
                    draggable={!isPlacingManual}
                    onDragStart={(e) => {
                      e.dataTransfer.setData('text/plain', `new:${cls.id}`);
                      e.dataTransfer.effectAllowed = 'move';
                      setDragPayload({ kind: 'new', classId: cls.id });
                    }}
                    onDragEnd={() => {
                      setDragPayload(null);
                      setDragOverCell(null);
                    }}
                    onClick={() => setSelectedTrayClassId(isSelected ? null : cls.id)}
                    className={`min-w-[205px] max-w-[225px] shrink-0 p-2.5 rounded-xl border bg-white shadow-2xs cursor-grab active:cursor-grabbing select-none transition-all ${
                      isSelected
                        ? 'ring-2 ring-blue-600 border-blue-500 bg-blue-50/40'
                        : 'border-slate-200 hover:border-blue-400 hover:shadow-xs'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[10px]">
                      <span className="inline-flex items-center gap-1 font-mono font-black text-blue-700">
                        <GripVertical className="w-3 h-3 text-slate-400" />
                        {cls.course_code}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-bold">
                        Kls {cls.class_label} · {cls.sks} SKS
                      </span>
                    </div>
                    <div className="font-bold text-slate-900 text-xs truncate mt-1" title={cls.name}>
                      {cls.name}
                    </div>
                    <div className="text-[10px] text-slate-500 truncate mt-0.5">
                      {cls.enrolled_count} Mhs · Sem {cls.semester}
                      {cls.lecturer_names.length > 0 ? ` · ${cls.lecturer_names[0]}` : ''}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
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
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden isolate">
          {/* isolate: z-index judul tabel hanya berlaku di dalam kotak ini, sehingga tidak menutupi header halaman */}
          {/* Scroll dua arah di dalam kotak: judul kolom (sesi) menempel di atas,
              judul baris (hari) menempel di kiri. Garis sel sticky memakai inset shadow
              karena border pada border-collapse tidak ikut bergerak. */}
          <div className="overflow-auto max-h-[75vh]">
            <table className="w-full border-collapse">
              <thead>
                <tr className="text-xs font-bold text-slate-600 text-left">
                  <th className="sticky top-0 left-0 z-30 bg-slate-50 p-3 w-32 min-w-[120px] whitespace-nowrap shadow-[inset_-1px_-1px_0_#e2e8f0]">
                    <div className="flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-slate-400" />
                      <span>HARI / SESI</span>
                    </div>
                  </th>
                  {sessionColumns.map((col) => (
                    <th key={col.id} className="sticky top-0 z-20 bg-slate-50 p-3 min-w-[220px] shadow-[inset_-1px_-1px_0_#e2e8f0]">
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
                      <td className="sticky left-0 z-10 bg-slate-50 p-3 min-w-[120px] whitespace-nowrap align-top shadow-[inset_-1px_0_0_#e2e8f0]">
                        <div className="font-extrabold text-sm text-slate-800">{day}</div>
                        {isPersonalView && (
                          <div className="text-[11px] font-semibold text-slate-500 tabular-nums">{formatDdMmYyyy(weekDates[day])}</div>
                        )}
                        <div className="text-[11px] text-slate-400 mt-0.5">{dayItems.length} Sesi Terjadwal</div>
                      </td>
                      {sessionColumns.map((session) => {
                        const classesInSlot = dayItems.filter((item) => item.sessionIndex === session.id);
                        const cellKey = `${day}|${session.id}`;
                        const isDropHovered = canAdminEditMaster && dragOverCell === cellKey;
                        const isClickReady =
                          canAdminEditMaster && Boolean(selectedTrayClassId) && !isPickingFromGrid;

                        return (
                          <td
                            key={session.id}
                            onDragOver={(e) => {
                              if (!canAdminEditMaster || !dragPayload) return;
                              e.preventDefault();
                              if (dragOverCell !== cellKey) setDragOverCell(cellKey);
                            }}
                            onDragLeave={() => {
                              if (dragOverCell === cellKey) setDragOverCell(null);
                            }}
                            onDrop={(e) => {
                              if (!canAdminEditMaster) return;
                              e.preventDefault();
                              setDragOverCell(null);
                              const raw = e.dataTransfer.getData('text/plain');
                              const payload = dragPayload;
                              setDragPayload(null);

                              if (payload?.kind === 'new' || raw.startsWith('new:')) {
                                const cid = payload?.kind === 'new' ? payload.classId : raw.slice(4);
                                const targetCls = unscheduledClasses.find((c) => c.id === cid);
                                if (targetCls) {
                                  void placeUnscheduledClassAtSlot(targetCls, day, session.id, session.startTime);
                                }
                              } else if (payload?.kind === 'move' || raw.startsWith('move:')) {
                                const sid = payload?.kind === 'move' ? payload.scheduleId : raw.slice(5);
                                void moveExistingCardToSlot(sid, day, session.id, session.startTime);
                              }
                            }}
                            onClick={() => {
                              if (!isClickReady || !selectedTrayClassId) return;
                              const targetCls = unscheduledClasses.find((c) => c.id === selectedTrayClassId);
                              if (targetCls) {
                                void placeUnscheduledClassAtSlot(targetCls, day, session.id, session.startTime);
                              }
                            }}
                            className={`p-2 border-r border-slate-200 align-top min-h-[110px] transition-colors ${
                              isDropHovered
                                ? 'bg-blue-100/70 ring-2 ring-inset ring-blue-500'
                                : isClickReady
                                  ? 'cursor-pointer hover:bg-blue-50/60'
                                  : ''
                            }`}
                          >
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
                                  const canDragCard = canAdminEditMaster && !isPickingFromGrid && !isPlacingManual;
                                  return (
                                  <div
                                    key={classInSlot.id}
                                    draggable={canDragCard}
                                    onDragStart={(e) => {
                                      if (!canDragCard) return;
                                      e.dataTransfer.setData('text/plain', `move:${classInSlot.id}`);
                                      e.dataTransfer.effectAllowed = 'move';
                                      setDragPayload({ kind: 'move', scheduleId: classInSlot.id });
                                    }}
                                    onDragEnd={() => {
                                      setDragPayload(null);
                                      setDragOverCell(null);
                                    }}
                                    onClick={(e) => {
                                      if (canPickClick) {
                                        e.stopPropagation();
                                        handleOpenAdjustSksModal(classInSlot);
                                      }
                                    }}
                                    className={`p-2.5 rounded-xl border bg-white shadow-2xs space-y-2 transition-all ${
                                      isEditingTarget
                                        ? 'ring-2 ring-blue-600 border-blue-500 bg-blue-50/30'
                                        : isSwapCandidate
                                          ? 'ring-2 ring-amber-500 border-amber-400 bg-amber-50/40'
                                          : canPickClick
                                            ? 'border-amber-300 cursor-pointer hover:ring-2 hover:ring-amber-400 hover:bg-amber-50/30'
                                            : canDragCard
                                              ? 'border-slate-200 hover:border-blue-400 cursor-grab active:cursor-grabbing'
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
                                      <span className="inline-flex items-center gap-1 font-mono text-[11px] font-black text-blue-700">
                                        {canDragCard && <GripVertical className="w-3 h-3 text-slate-300" />}
                                        {classInSlot.courseCode}
                                      </span>
                                    </div>

                                    {/* Course name */}
                                    <div className="font-bold text-slate-900 text-xs leading-snug">
                                      {classInSlot.courseName}
                                    </div>

                                    {/* Jam & total SKS */}
                                    <div className="text-[10px] font-semibold text-slate-600 flex items-center gap-1 bg-slate-50 px-2 py-0.5 rounded border border-slate-100">
                                      <Clock className="w-3 h-3 text-blue-600 shrink-0" />
                                      <span className="font-mono">{classInSlot.timeLabel}</span>
                                      <span className="text-slate-500">· {classInSlot.sks} SKS</span>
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
                                        <span className="font-semibold text-blue-700 truncate max-w-[105px]">
                                          {classInSlot.roomCode || classInSlot.roomName.split('(')[0].trim()}
                                        </span>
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
                              <div
                                className={`h-full min-h-[95px] rounded-xl border border-dashed flex items-center justify-center transition-colors ${
                                  isDropHovered
                                    ? 'border-blue-500 bg-blue-50 text-blue-700'
                                    : dragPayload || isClickReady
                                      ? 'border-blue-300 bg-blue-50/30 text-blue-600'
                                      : 'border-slate-100 text-slate-300'
                                }`}
                              >
                                <span className="text-[11px] italic font-medium">
                                  {isDropHovered || dragPayload || isClickReady ? '+ Taruh di sini' : 'Bebas Kuliah'}
                                </span>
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
                          <span className="font-mono font-semibold text-blue-700">
                            {item.roomCode || item.roomName.split('(')[0].trim()}
                          </span>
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
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden isolate">
          {/* isolate: z-index judul tabel hanya berlaku di dalam kotak ini, sehingga tidak menutupi header halaman */}
          {/* Scroll dua arah di dalam kotak: judul kolom menempel di atas,
              kolom Hari & Jam menempel di kiri */}
          <div className="overflow-auto max-h-[75vh]">
            <table className="w-full text-left text-xs">
              <thead className="text-slate-500 uppercase tracking-wider text-[11px]">
                <tr>
                  <th className="sticky top-0 left-0 z-30 bg-slate-50 p-3.5 shadow-[inset_-1px_-1px_0_#e2e8f0]">Hari & Jam</th>
                  <th className="sticky top-0 z-20 bg-slate-50 p-3.5 shadow-[inset_0_-1px_0_#e2e8f0]">Kode MK</th>
                  <th className="sticky top-0 z-20 bg-slate-50 p-3.5 shadow-[inset_0_-1px_0_#e2e8f0]">Mata Kuliah</th>
                  <th className="sticky top-0 z-20 bg-slate-50 p-3.5 shadow-[inset_0_-1px_0_#e2e8f0]">Kelas & SKS</th>
                  <th className="sticky top-0 z-20 bg-slate-50 p-3.5 shadow-[inset_0_-1px_0_#e2e8f0]">Ruang Kuliah</th>
                  <th className="sticky top-0 z-20 bg-slate-50 p-3.5 shadow-[inset_0_-1px_0_#e2e8f0]">Peserta</th>
                  <th className="sticky top-0 z-20 bg-slate-50 p-3.5 shadow-[inset_0_-1px_0_#e2e8f0]">Status</th>
                  <th className="sticky top-0 z-20 bg-slate-50 p-3.5 shadow-[inset_0_-1px_0_#e2e8f0]">Aksi</th>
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
                    className={`group transition-colors ${
                      isEditingTarget
                        ? 'bg-blue-50/70'
                        : isSwapCandidate
                          ? 'bg-amber-50/70'
                          : 'hover:bg-slate-50'
                    }`}
                  >
                    {/* Kolom hari menempel di kiri; latar dibuat pekat agar isi kolom lain tidak tembus */}
                    <td
                      className={`sticky left-0 z-10 p-3.5 font-bold text-slate-800 shadow-[inset_-1px_0_0_#e2e8f0] ${
                        isEditingTarget
                          ? 'bg-blue-50'
                          : isSwapCandidate
                            ? 'bg-amber-50'
                            : 'bg-white group-hover:bg-slate-50'
                      }`}
                    >
                      <div>{item.day.charAt(0) + item.day.slice(1).toLowerCase()}</div>
                      {item.tanggal && (
                        <div className="text-[10px] text-slate-500 font-semibold tabular-nums">{formatDdMmYyyy(item.tanggal)}</div>
                      )}
                      <div className="text-[10px] text-slate-400 font-normal whitespace-nowrap">{item.timeLabel}</div>
                    </td>
                    <td className="p-3.5">
                      <div className="font-mono font-bold text-blue-700">{item.courseCode}</div>
                    </td>
                    <td className="p-3.5 font-semibold text-slate-900">
                      <div>{item.courseName}</div>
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
                      </div>
                    </td>
                    <td className="p-3.5">
                      <span className="text-blue-700 font-semibold flex items-center gap-1">
                        <Building className="w-3.5 h-3.5 shrink-0" />
                        <span className="font-mono">{item.roomCode || item.roomName.split('(')[0].trim()}</span>
                      </span>
                    </td>
                    <td className="p-3.5 text-slate-700">
                      <div className="font-semibold">{item.studentCount} Mahasiswa</div>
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
          {masterSchedule.length === 0 ? (
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
          ) : rosterView === 'master' && masterMetrics.hardCount > 0 ? (
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          )}
          <span>
            {masterSchedule.length === 0
              ? 'Belum ada jadwal perkuliahan. Susun otomatis atau seret kelas ajuan pada papan Susun Manual ke kalender.'
              : masterMetrics.hardCount === 0
                ? 'Master jadwal FTI telah tervalidasi 0 bentrok wajib dan siap diajukan ke Wakil Dekan I.'
                : `Terdapat ${masterMetrics.hardCount} bentrok wajib dan ${masterMetrics.softCount} peringatan yang perlu diselesaikan di menu Cek Bentrok Jadwal.`}
          </span>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {showSubmitWadekAction && !isAlreadySubmittedToWadek && (
            <button
              onClick={() => void handleSubmitToWadek()}
              disabled={isSubmittingWadek || masterMetrics.hardCount > 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl transition-all shadow-xs shrink-0"
            >
              {isSubmittingWadek ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>{isSubmittingWadek ? 'Mengajukan...' : 'Ajukan ke Wadek I'}</span>
            </button>
          )}
          <button onClick={handlePrint} className="font-bold text-blue-700 hover:underline flex items-center gap-1 shrink-0">
            <Printer className="w-3.5 h-3.5" />
            <span>Cetak Salinan Resmi</span>
          </button>
        </div>
      </div>
      )}
    </div>
  );
};
