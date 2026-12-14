import React, { createContext, useContext, useState, useEffect, useRef, ReactNode } from 'react';
import { User, UserRole, CourseOffering, Room, ScheduleItem, ConflictItem, AuditLogItem, GAParameters, CPSATParameters, ClassRombel } from '../types';
import { mockCourses, mockRooms, initialGAParams, mockLecturers } from '../data/mockData';
import {
  apiService,
  SESSION_EXPIRED_EVENT,
  BackendClassItem,
  BackendCourseItem,
  BackendLecturer,
  BackendRoom,
  AdjustClassPayload,
  CreateOfferingPayload,
  CreateOfferingResponse,
  ActiveSemesterInfo,
  RoomPayload,
  SolverResultResponse,
  GenerateScheduleParams,
  ValidationReportResponse,
  ValidationSuggestion,
} from '../services/api';
import { resolveDepartment } from '../utils/departmentHelper';
import {
  evaluateManualMove,
  evaluateSwapPair,
  matchSessionIndex,
  normalizeDayTitle,
  resolveRoomForScheduleItem,
} from '../utils/scheduleConflictHelper';

export const initialCPSATParams: CPSATParameters = {
  wGap: 10,
  wPref: 4,
  wSpread: 3,
  wWaste: 1,
  timeoutSeconds: 60,
  numWorkers: 8,
  linearizationLevel: 0,
};

function mapBackendRoomToRoom(r: BackendRoom): Room {
  const bName = r.building || `Gedung ${r.gedung_code || 'FTI'}`;
  return {
    id: r.id,
    code: r.code || r.name,
    name: r.name,
    rawName: r.raw_name ?? r.name,
    building: bName,
    floor: r.floor,
    capacity: r.capacity,
    wing: `Lantai ${r.floor}`,
    type: r.room_type === 'Lab' ? 'Laboratorium' : 'Teori',
    isAccessible: r.is_accessible ?? r.floor === 1,
    status: 'Siap Digunakan',
    priorityDepartment: r.department === 'SI' ? 'Sistem Informasi' : r.department === 'IF' ? 'Informatika' : r.department === 'TK' ? 'Teknik Komputer' : 'Fakultas / Bersama',
    facilities: r.features?.length ? r.features : [bName, `Lantai ${r.floor}`, `${r.capacity} Kursi`],
  };
}

function mapSolverScheduleToItems(res: SolverResultResponse): ScheduleItem[] {
  return res.schedule.map((sc, idx) => ({
    id: sc.jadwal_id ? `db-sch-${sc.jadwal_id}` : `sch-${sc.class_id}-${idx}`,
    jadwalId: sc.jadwal_id,
    dbRuangId: sc.db_ruang_id,
    courseCode: sc.course_code,
    courseName: sc.course_name,
    classLabel: sc.class_label,
    className: sc.class_label,
    semester: sc.semester,
    rombelKey: sc.group_names?.[0] || '',
    sks: sc.sks ?? (sc.duration >= 2 ? 3 : 2),
    studentCount: sc.size,
    roomId: sc.room_id,
    roomName: sc.room_name,
    building: sc.building || (sc.floor === 1 ? 'Gedung FTI (Lantai 1)' : 'Gedung FTI'),
    floor: sc.floor,
    capacity: sc.room_capacity,
    day: sc.day as any,
    sessionIndex: (sc.start_slot_index % 6) + 1,
    timeLabel: `${sc.start_time} - ${sc.end_time}`,
    time: `${sc.start_time} - ${sc.end_time}`,
    primaryLecturer: sc.lecturer_names[0] || 'Dosen Pengampu',
    lecturerName: sc.lecturer_names.join(', '),
    lecturerNames: sc.lecturer_names,
    tandemLecturers: sc.lecturer_names.slice(1),
    isTandem: sc.lecturer_names.length > 1,
    // Departemen dari database (prodi pengaju kelas); awalan kode MK hanya sebagai cadangan
    department: ['SI', 'IF', 'TK'].includes(String(sc.department || '').toUpperCase())
      ? (String(sc.department).toUpperCase() as 'SI' | 'IF' | 'TK')
      : resolveDepartment(sc.department, sc.course_code),
    status: 'OK',
    wd1Status: res.approval_status === 'Disetujui' || res.approval_status === 'Resmi' ? 'Disetujui' : res.approval_status === 'Revisi' ? 'Revisi' : 'Menunggu Review',
  }));
}

function mapValidationToConflictItems(report: ValidationReportResponse): ConflictItem[] {
  return report.issues.map((iss) => ({
    id: iss.id,
    conflictId: iss.conflict_id,
    jenisBentrok: iss.jenis_bentrok,
    statusBentrok: iss.status_bentrok,
    canIgnore: iss.can_ignore,
    type: iss.type_label,
    severity: iss.severity,
    title: iss.title,
    courseCode: iss.item_1?.course_code,
    courseName: iss.item_1?.course_name,
    classLabel: iss.item_1?.class_label,
    lecturerName: iss.item_1?.lecturer_names?.join(', '),
    roomName: iss.item_1?.room_name,
    day: iss.item_1?.day,
    timeSlot: iss.item_1 ? `${iss.item_1.start_time} - ${iss.item_1.end_time}` : undefined,
    details: iss.description,
    recommendation: iss.recommendation,
    isResolved: iss.is_resolved,
    department: iss.item_1?.department,
    affectedCourses: iss.item_2
      ? [
        `${iss.item_1?.course_code || ''} ${iss.item_1?.course_name || ''}`.trim(),
        `${iss.item_2.course_code} ${iss.item_2.course_name}`.trim(),
      ]
      : undefined,
  }));
}

interface AppContextType {
  currentUser: User;
  currentRole: UserRole;
  setCurrentRole: (role: UserRole) => void;
  activePage: string;
  setActivePage: (page: string) => void;
  isLoggedIn: boolean;
  login: (role?: UserRole, customUser?: User, token?: string) => Promise<void>;
  logout: () => void;

  // Data State
  courses: CourseOffering[];
  rooms: Room[];
  schedule: ScheduleItem[];
  conflicts: ConflictItem[];
  auditLogs: AuditLogItem[];
  gaParams: GAParameters;
  cpsatParams: CPSATParameters;
  scheduleApprovalStatus: 'Draf' | 'Menunggu Persetujuan' | 'Disetujui' | 'Revisi' | 'Resmi';
  wadekRevisionNote: string;
  isPublishModalOpen: boolean;
  setIsPublishModalOpen: (open: boolean) => void;
  isGAConfigModalOpen: boolean;
  setIsGAConfigModalOpen: (open: boolean) => void;

  // Backend API Integration State
  backendStatus: 'connected' | 'offline' | 'checking';
  backendClasses: BackendClassItem[];
  backendCourses: BackendCourseItem[];
  backendLecturers: BackendLecturer[];
  activeSemesterInfo: ActiveSemesterInfo | null;
  isBackendLoading: boolean;
  latestCPSATResult: SolverResultResponse | null;
  validationReport: ValidationReportResponse | null;
  isValidationLoading: boolean;
  pendingManualEditScheduleId: string | null;
  setPendingManualEditScheduleId: (id: string | null) => void;
  fetchValidationReport: (rescan?: boolean) => Promise<ValidationReportResponse | null>;
  resolveValidationIssueById: (conflictId: number | string, decision?: string) => Promise<boolean>;
  runAutoFixValidation: () => Promise<boolean>;
  applyValidationSuggestion: (sug: ValidationSuggestion) => Promise<boolean>;
  fetchBackendClasses: () => Promise<void>;
  /** Waktu (ms) terakhir fetchBackendClasses berhasil memuat data. */
  getLastBackendSyncAt: () => number;
  addBackendClass: (classItem: BackendClassItem) => Promise<boolean>;
  adjustBackendClass: (classId: string, payload: AdjustClassPayload) => Promise<boolean>;
  cancelBackendClass: (classId: string, reason: string) => Promise<boolean>;
  restoreBackendClass: (classId: string) => Promise<boolean>;
  createDepartemenOffering: (payload: CreateOfferingPayload) => Promise<CreateOfferingResponse | null>;
  deleteBackendClass: (classId: string) => Promise<boolean>;
  resetBackendClassesToCSV: () => Promise<void>;
  refreshRooms: () => Promise<boolean>;
  addBackendRoom: (payload: RoomPayload) => Promise<boolean>;
  updateBackendRoom: (roomId: string, payload: RoomPayload) => Promise<boolean>;
  deleteBackendRoom: (roomId: string) => Promise<boolean>;
  submitScheduleToWadek: () => Promise<boolean>;
  loadScheduleVersion: (versionId: number) => Promise<boolean>;
  updateCPSATParams: (params: CPSATParameters) => void;
  runCPSATSolver: (params?: GenerateScheduleParams) => Promise<SolverResultResponse | null>;

  // Actions
  addCourse: (course: Partial<CourseOffering>) => void;
  updateCourse: (id: string, updated: Partial<CourseOffering>) => void;
  deleteCourse: (id: string) => void;
  resolveConflict: (conflictId: string) => void;
  autoFixConflicts: () => void;
  updateGAParams: (params: GAParameters) => void;
  wadekApprove: () => void;
  wadekReject: (note: string) => void;
  reviewScheduleClass: (scheduleId: string, decision: 'Disetujui' | 'Revisi', note?: string) => void;
  publishOfficialSchedule: () => void;
  reassignRoomSchedule: (scheduleId: string, newRoomId: string, isPermanent: boolean) => void;
  createManualScheduleItem: (params: {
    classId: string;
    day: string;
    startTime: string;
    endTime?: string;
    roomId: string;
    sks?: number;
    reason?: string;
  }) => Promise<boolean>;
  updateScheduleClassSksAndTime: (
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
  ) => Promise<boolean>;
  swapScheduleItems: (
    scheduleIdA: string,
    scheduleIdB: string,
    params?: { aSks?: number; reason?: string }
  ) => Promise<boolean>;
  cancelClassOffering: (courseId: string, classId: string, reason: string) => void;
  addClassToCourse: (courseId: string, className: string, capacity: number) => void;
  toast: { message: string; type: 'success' | 'info' | 'error' | 'warning' } | null;
  showToast: (message: string, type?: 'success' | 'info' | 'error' | 'warning') => void;
  clearToast: () => void;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

export const AppProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(false);
  const [currentRole, setCurrentRole] = useState<UserRole>('admin');
  const [activePage, setActivePage] = useState<string>('dashboard_admin');

  const [courses, setCourses] = useState<CourseOffering[]>(mockCourses);
  const [rooms, setRooms] = useState<Room[]>(mockRooms);
  const [schedule, setSchedule] = useState<ScheduleItem[]>([]);
  const [conflicts, setConflicts] = useState<ConflictItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);

  // Log aktivitas tampil langsung di layar dan disimpan ke database; pelakunya diisi server dari sesi login.
  const recordAuditLog = (log: AuditLogItem) => {
    setAuditLogs((prev) => [log, ...prev]);
    void apiService
      .addActivityLog({ category: log.category, activity: log.activity, description: log.description, status: log.status })
      .catch((err) => console.error('Gagal menyimpan log aktivitas:', err));
  };

  // Muat log aktivitas tersimpan agar tetap ada setelah halaman dimuat ulang atau login kembali.
  const loadActivityLogs = async () => {
    try {
      const res = await apiService.getActivityLogs(100);
      const peranLabel: Record<string, string> = { wadek1: 'Wakil Dekan I' };
      setAuditLogs(
        res.items.map((item) => ({
          id: item.id,
          timestamp: item.timestamp
            ? new Date(item.timestamp).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
            : '-',
          activity: item.activity,
          description: item.description,
          category: item.category,
          actorName: item.actor_name,
          actorRole: peranLabel[item.actor_role] || item.actor_role,
          status: item.status,
        }))
      );
    } catch (err) {
      console.error('Gagal memuat log aktivitas:', err);
    }
  };
  const [gaParams, setGaParams] = useState<GAParameters>(initialGAParams);
  const [cpsatParams, setCpsatParams] = useState<CPSATParameters>(initialCPSATParams);

  // Backend API Integration State
  const [backendStatus, setBackendStatus] = useState<'connected' | 'offline' | 'checking'>('checking');
  const [backendClasses, setBackendClasses] = useState<BackendClassItem[]>([]);
  const [backendCourses, setBackendCourses] = useState<BackendCourseItem[]>([]);
  const [backendLecturers, setBackendLecturers] = useState<BackendLecturer[]>([]);
  const lastBackendSyncAtRef = useRef(0);
  const [activeSemesterInfo, setActiveSemesterInfo] = useState<ActiveSemesterInfo | null>(null);
  const [isBackendLoading, setIsBackendLoading] = useState<boolean>(false);
  const [latestCPSATResult, setLatestCPSATResult] = useState<SolverResultResponse | null>(null);
  const [validationReport, setValidationReport] = useState<ValidationReportResponse | null>(null);
  const [isValidationLoading, setIsValidationLoading] = useState<boolean>(false);
  const [pendingManualEditScheduleId, setPendingManualEditScheduleId] = useState<string | null>(null);

  const [scheduleApprovalStatus, setScheduleApprovalStatus] = useState<'Draf' | 'Menunggu Persetujuan' | 'Disetujui' | 'Revisi' | 'Resmi'>('Menunggu Persetujuan');
  const [wadekRevisionNote, setWadekRevisionNote] = useState<string>('');

  const [isPublishModalOpen, setIsPublishModalOpen] = useState<boolean>(false);
  const [isGAConfigModalOpen, setIsGAConfigModalOpen] = useState<boolean>(false);

  const [toast, setToast] = useState<{ message: string; type: 'success' | 'info' | 'error' | 'warning' } | null>(null);

  const showToast = (message: string, type: 'success' | 'info' | 'error' | 'warning' = 'success') => {
    setToast({ message, type });
    setTimeout(() => {
      setToast(null);
    }, 4000);
  };

  const clearToast = () => setToast(null);

  const getUserForRole = (role: UserRole): User => {
    switch (role) {
      case 'admin':
        return {
          id: 'u-admin',
          name: 'Admin',
          email: 'admin@it.unand.ac.id',
          role: 'admin',
          roleLabel: 'Administrator Sistem FTI',
          nipOrNim: '12345678',
          department: 'Konsol Operasional Akademik FTI',
        };
      case 'wadek1':
        return {
          id: 'u-wadek1',
          name: 'Dr. Eng. Rahmadi, M.T.',
          email: 'Wadek1@it.unand.ac.id',
          role: 'wadek1',
          roleLabel: 'Wakil Dekan I (Bidang Akademik)',
          nipOrNim: '19750312 200212 1 002',
          department: 'Wakil Dekan I (Bidang Akademik)',
        };
      case 'departemen_si':
        return {
          id: 'u-dept-si',
          name: 'Admin Sistem Informasi',
          email: 'adminsi@it.unand.ac.id',
          role: 'departemen_si',
          roleLabel: 'Admin Departemen Sistem Informasi',
          nipOrNim: '19840915 200812 1 002',
          department: 'Departemen Sistem Informasi',
        };
      case 'departemen_if':
        return {
          id: 'u-dept-if',
          name: 'Admin Informatika',
          email: 'adminif@it.unand.ac.id',
          role: 'departemen_if',
          roleLabel: 'Admin Departemen Informatika',
          nipOrNim: '19760724 200212 1 001',
          department: 'Departemen Informatika',
        };
      case 'departemen_tk':
        return {
          id: 'u-dept-tk',
          name: 'Admin Teknik Komputer',
          email: 'admintekkom@it.unand.ac.id',
          role: 'departemen_tk',
          roleLabel: 'Admin Departemen Teknik Komputer',
          nipOrNim: '19790412 200604 2 001',
          department: 'Departemen Teknik Komputer',
        };
      case 'dosen':
        return {
          id: 'u-dosen',
          name: 'Dosen SI 01 (Placeholder)',
          email: 'dosen@it.unand.ac.id',
          role: 'dosen',
          roleLabel: 'Dosen Pengampu',
          nipOrNim: 'SI-TBD-01',
          department: 'Departemen Sistem Informasi',
        };
      case 'mahasiswa':
        return {
          id: 'u-mhs',
          name: 'Ihsan',
          email: 'ihsan@gmail.com',
          role: 'mahasiswa',
          roleLabel: 'Mahasiswa Aktif',
          nipOrNim: '2311522001',
          department: 'Sistem Informasi (BP 23)',
        };
    }
  };

  const [currentUser, setCurrentUser] = useState<User>(getUserForRole('admin'));

  const handleRoleChange = (newRole: UserRole, customUser?: User) => {
    const rawUser = customUser || getUserForRole(newRole);
    const resolvedRole = rawUser.role || newRole;
    const deptAdminNames: Partial<Record<UserRole, string>> = {
      departemen_si: 'Admin Sistem Informasi',
      departemen_if: 'Admin Informatika',
      departemen_tk: 'Admin Teknik Komputer',
    };
    const overrideName = deptAdminNames[resolvedRole];
    const userToSet = overrideName ? { ...rawUser, name: overrideName } : rawUser;
    const defaultPages: Record<UserRole, string> = {
      admin: 'dashboard_admin',
      wadek1: 'approval_wadek',
      departemen_si: 'kebutuhan_departemen',
      departemen_if: 'kebutuhan_departemen',
      departemen_tk: 'kebutuhan_departemen',
      dosen: 'jadwal_kuliah',
      mahasiswa: 'ketersediaan_ruang',
    };

    setCurrentRole(resolvedRole);
    setCurrentUser(userToSet);
    // Halaman portal akademik sudah dihapus. Mahasiswa selalu ke Ketersediaan Ruang
    // (satu-satunya menu mahasiswa) agar menu sidebar langsung terpilih, walau server
    // masih mengirim defaultDashboard lama.
    const landing =
      resolvedRole === 'mahasiswa'
        ? defaultPages.mahasiswa
        : userToSet.defaultDashboard && userToSet.defaultDashboard !== 'portal_akademik'
          ? userToSet.defaultDashboard
          : defaultPages[resolvedRole];
    setActivePage(landing);
    showToast(`Beralih ke peran: ${userToSet.name} (${resolvedRole.toUpperCase()})`, 'info');
  };

  const login = async (role?: UserRole, customUser?: User, token?: string) => {
    if (token) sessionStorage.setItem('siprama_auth_token', token);
    // Data hanya bisa dimuat setelah login; tunggu dulu agar halaman pertama langsung terisi.
    await fetchBackendClasses();
    void loadActivityLogs();
    setIsLoggedIn(true);
    if (role) {
      handleRoleChange(role, customUser);
    } else {
      setActivePage('dashboard_admin');
      showToast('Berhasil masuk. Selamat datang di SIPRAMA FTI UNAND', 'success');
    }
  };

  const logout = () => {
    const token = sessionStorage.getItem('siprama_auth_token') || undefined;
    const newLog: AuditLogItem = {
      id: `log-${Date.now()}`,
      timestamp: 'Baru saja',
      activity: `User ${currentUser.name} melakukan logout dari sistem`,
      description: 'Sesi pengguna dinonaktifkan',
      category: 'Admin',
      actorName: currentUser.name,
      actorRole: currentUser.role,
      status: 'info',
    };
    // Log logout disimpan dulu (masih memakai sesi aktif), baru sesi diakhiri di server.
    setAuditLogs((prev) => [newLog, ...prev]);
    void apiService
      .addActivityLog({ category: newLog.category, activity: newLog.activity, description: newLog.description, status: newLog.status })
      .catch((err) => console.error('Gagal menyimpan log aktivitas:', err))
      .finally(() =>
        apiService.logout(token).catch((err) => {
          console.error('Gagal mengakhiri sesi login di server:', err);
        })
      );
    sessionStorage.removeItem('siprama_auth_token');
    setIsLoggedIn(false);
    setActivePage('login');
    showToast('Anda telah berhasil keluar dari sistem.', 'info');
  };

  const addCourse = (data: Partial<CourseOffering>) => {
    const newCourse: CourseOffering = {
      id: `c-${Date.now()}`,
      code: data.code || 'SI000',
      name: data.name || 'Mata Kuliah Baru',
      sks: data.sks || 3,
      theorySks: data.theorySks || 2,
      practiceSks: data.practiceSks || 1,
      department: data.department || 'Sistem Informasi',
      semester: data.semester || 1,
      curriculum: data.curriculum || 'Kurikulum OBE 2024',
      isMandatory: data.isMandatory !== undefined ? data.isMandatory : true,
      totalEnrolledEst: data.totalEnrolledEst || 40,
      classes: data.classes || [{ id: `cl-${Date.now()}`, name: 'Kelas A', capacity: 40, enrolled: 40 }],
      primaryLecturer: data.primaryLecturer || mockLecturers[0],
      tandemLecturers: data.tandemLecturers || [],
      preferredDays: data.preferredDays || ['Senin'],
      preferredTimeSlot: data.preferredTimeSlot || 'Sesi Pagi',
      specialConstraints: data.specialConstraints || [],
      recommendedRoomType: data.recommendedRoomType || 'Ruang Teori Standar',
      status: 'Submitted',
      lastUpdated: 'Hari ini, Baru saja',
    };
    setCourses([newCourse, ...courses]);

    // add audit log
    const log: AuditLogItem = {
      id: `log-${Date.now()}`,
      timestamp: 'Baru saja',
      activity: `Pengajuan Kebutuhan MK ${newCourse.code} - ${newCourse.name}`,
      description: `Disimpan dengan ${newCourse.classes.length} kelas, SKS: ${newCourse.sks}`,
      category: 'Usulan Prodi',
      actorName: currentUser.name,
      actorRole: currentUser.role,
      status: 'success',
    };
    recordAuditLog(log);
    showToast(`Mata kuliah ${newCourse.code} - ${newCourse.name} berhasil diajukan!`, 'success');
  };

  const updateCourse = (id: string, updated: Partial<CourseOffering>) => {
    setCourses(courses.map(c => c.id === id ? { ...c, ...updated, lastUpdated: 'Hari ini, Baru saja' } : c));
    showToast('Data kebutuhan mata kuliah berhasil diperbarui.', 'success');
  };

  const deleteCourse = (id: string) => {
    const course = courses.find(c => c.id === id);
    setCourses(courses.filter(c => c.id !== id));
    showToast(`Mata kuliah ${course?.code || ''} dihapus dari usulan.`, 'warning');
  };

  const addClassToCourse = (courseId: string, className: string, capacity: number) => {
    setCourses(courses.map(c => {
      if (c.id === courseId) {
        const newClass: ClassRombel = {
          id: `cl-${Date.now()}`,
          name: className,
          capacity,
          enrolled: capacity,
        };
        return {
          ...c,
          classes: [...c.classes, newClass],
          totalEnrolledEst: c.totalEnrolledEst + capacity,
          lastUpdated: 'Hari ini, Baru saja',
        };
      }
      return c;
    }));
    showToast(`Kelas ${className} berhasil ditambahkan ke mata kuliah.`, 'success');
  };

  const cancelClassOffering = (courseId: string, classId: string, reason: string) => {
    setCourses(courses.map(c => {
      if (c.id === courseId) {
        return {
          ...c,
          classes: c.classes.filter(cl => cl.id !== classId),
          lastUpdated: 'Hari ini, Baru saja',
        };
      }
      return c;
    }));

    const log: AuditLogItem = {
      id: `log-${Date.now()}`,
      timestamp: 'Baru saja',
      activity: `Pembatalan Kelas pada Mata Kuliah ID ${courseId}`,
      description: `Alasan pembatalan: ${reason}. Slot ruangan dibebaskan.`,
      category: 'ADMIN',
      actorName: currentUser.name,
      actorRole: currentUser.role,
      status: 'warning',
    };
    recordAuditLog(log);
    showToast(`Kelas berhasil dibatalkan. Alokasi ruangan dibebaskan kembali.`, 'info');
  };

  const fetchValidationReport = async (rescan = false): Promise<ValidationReportResponse | null> => {
    setIsValidationLoading(true);
    try {
      const rep = await apiService.getValidationReport(rescan);
      setValidationReport(rep);
      setConflicts(mapValidationToConflictItems(rep));
      return rep;
    } catch {
      return null;
    } finally {
      setIsValidationLoading(false);
    }
  };

  const resolveValidationIssueById = async (
    conflictId: number | string,
    decision = 'TOLERANSI_DITERIMA'
  ): Promise<boolean> => {
    if (currentRole !== 'admin') {
      showToast('Hanya Admin yang dapat menindaklanjuti validasi konflik.', 'error');
      return false;
    }
    if (backendStatus === 'connected') {
      try {
        const rep = await apiService.resolveValidationIssue(conflictId, {
          decision,
          actor_role: currentRole,
          actor_email: currentUser.email,
        });
        setValidationReport(rep);
        setConflicts(mapValidationToConflictItems(rep));
        const log: AuditLogItem = {
          id: `log-${Date.now()}`,
          timestamp: 'Baru saja',
          activity: `Tindak Lanjut Validasi Konflik (#${conflictId})`,
          description: rep.message || 'Catatan ringan ditandai sudah ditinjau.',
          category: 'Penjadwalan',
          actorName: currentUser.name,
          actorRole: currentUser.role,
          status: 'info',
        };
        recordAuditLog(log);
        showToast(rep.message || 'Peringatan berhasil ditandai selesai.', 'success');
        return true;
      } catch (err: any) {
        showToast(err?.message || 'Gagal menyimpan tindak lanjut.', 'error');
        return false;
      }
    }
    setConflicts((prev) =>
      prev.map((c) => (String(c.conflictId ?? c.id) === String(conflictId) ? { ...c, isResolved: true } : c))
    );
    showToast('Peringatan ditandai selesai.', 'success');
    return true;
  };

  const applyValidationSuggestion = async (sug: ValidationSuggestion): Promise<boolean> => {
    if (currentRole !== 'admin') {
      showToast('Hanya Admin yang dapat memindahkan jadwal.', 'error');
      return false;
    }
    const targetItem =
      schedule.find(
        (s) =>
          (sug.target_jadwal_id && s.jadwalId === sug.target_jadwal_id) ||
          s.id === String(sug.target_item_id) ||
          s.id === `db-sch-${sug.target_jadwal_id}`
      ) || null;

    const targetScheduleId = targetItem?.id || (sug.target_jadwal_id ? `db-sch-${sug.target_jadwal_id}` : '');
    if (!targetScheduleId) {
      showToast('Jadwal target tidak ditemukan di daftar aktif.', 'error');
      return false;
    }
    return updateScheduleClassSksAndTime(targetScheduleId, {
      sks: targetItem?.sks || 2,
      day: sug.day,
      sessionIndex: matchSessionIndex(sug.start_time, targetItem?.sessionIndex || 1),
      startTime: sug.start_time,
      endTime: sug.end_time,
      roomId: sug.room_id,
      roomName: sug.room_name,
      reason: `Resolusi bentrok: ${sug.label}`,
    });
  };

  const runAutoFixValidation = async (): Promise<boolean> => {
    if (currentRole !== 'admin') {
      showToast('Hanya Admin yang dapat menjalankan perbaikan bentrok otomatis.', 'error');
      return false;
    }
    if (backendStatus !== 'connected') {
      setConflicts((prev) => prev.map((c) => ({ ...c, isResolved: true })));
      showToast('Perbaikan otomatis berhasil.', 'success');
      return true;
    }
    setIsValidationLoading(true);
    try {
      const rep = await apiService.autoFixValidationConflicts({
        version_id: latestCPSATResult?.version_id,
        actor_role: currentRole,
        actor_email: currentUser.email,
      });
      setValidationReport(rep);
      setConflicts(mapValidationToConflictItems(rep));
      const latestRes = await apiService.getLatestSchedule().catch(() => null);
      if (latestRes && latestRes.schedule && latestRes.schedule.length > 0) {
        setLatestCPSATResult(latestRes);
        setSchedule(mapSolverScheduleToItems(latestRes));
      }
      const log: AuditLogItem = {
        id: `log-${Date.now()}`,
        timestamp: 'Baru saja',
        activity: 'Perbaikan Bentrok Otomatis (Auto-Fix)',
        description: rep.message || `${rep.fixed_count || 0} jadwal disesuaikan ke slot bebas bentrok.`,
        category: 'Penjadwalan',
        actorName: currentUser.name,
        actorRole: currentUser.role,
        status: rep.summary.hard_conflicts_count === 0 ? 'success' : 'warning',
      };
      recordAuditLog(log);
      showToast(rep.message || 'Auto-Fix selesai.', rep.summary.hard_conflicts_count === 0 ? 'success' : 'warning');
      return true;
    } catch (err: any) {
      showToast(err?.message || 'Gagal menjalankan perbaikan otomatis.', 'error');
      return false;
    } finally {
      setIsValidationLoading(false);
    }
  };

  const resolveConflict = (conflictId: string) => {
    void resolveValidationIssueById(conflictId);
  };

  const autoFixConflicts = () => {
    void runAutoFixValidation();
  };

  const updateGAParams = (params: GAParameters) => {
    setGaParams(params);
    const log: AuditLogItem = {
      id: `log-${Date.now()}`,
      timestamp: 'Baru saja',
      activity: 'Pengaturan penyempurnaan jadwal diperbarui',
      description: 'Pengaturan lanjutan penyempurnaan jadwal diubah oleh admin.',
      category: 'Penyusunan Jadwal',
      actorName: currentUser.name,
      actorRole: currentUser.role,
      status: 'info',
    };
    recordAuditLog(log);
    showToast('Pengaturan berhasil disimpan dan akan dipakai saat jadwal disempurnakan berikutnya.', 'success');
  };

  const wadekApprove = () => {
    setScheduleApprovalStatus('Disetujui');
    setWadekRevisionNote('');
    const log: AuditLogItem = {
      id: `log-${Date.now()}`,
      timestamp: 'Baru saja',
      activity: 'Jadwal disetujui oleh Wakil Dekan I',
      description: 'Draf jadwal kuliah FTI sudah disetujui.',
      category: 'Pengesahan WD1',
      actorName: currentUser.name,
      actorRole: 'Wakil Dekan I',
      status: 'success',
    };
    recordAuditLog(log);
    if (backendStatus === 'connected') {
      void apiService.sendWadekDecision(true, '', latestCPSATResult?.version_id)
        .then((wf) => {
          setLatestCPSATResult((prev) => prev ? { ...prev, tahap: wf.tahap, status_versi: wf.status_versi, approval_status: wf.approval_status, revision_note: '' } : prev);
        })
        .catch((err) => showToast(`Persetujuan belum tersimpan: ${err.message}`, 'warning'));
    }
    showToast('Jadwal berhasil DISETUJUI oleh Wakil Dekan I! Status siap dipublikasikan oleh Admin.', 'success');
  };

  const wadekReject = (note: string) => {
    setScheduleApprovalStatus('Revisi');
    setWadekRevisionNote(note);
    const log: AuditLogItem = {
      id: `log-${Date.now()}`,
      timestamp: 'Baru saja',
      activity: 'Pengembalian Jadwal dengan Catatan Revisi oleh Wadek I',
      description: `Catatan revisi: "${note}"`,
      category: 'Pengesahan WD1',
      actorName: currentUser.name,
      actorRole: 'Wakil Dekan I',
      status: 'warning',
    };
    recordAuditLog(log);
    if (backendStatus === 'connected') {
      void apiService.sendWadekDecision(false, note, latestCPSATResult?.version_id)
        .then((wf) => {
          setLatestCPSATResult((prev) => prev ? { ...prev, tahap: wf.tahap, status_versi: wf.status_versi, approval_status: wf.approval_status, revision_note: note } : prev);
        })
        .catch((err) => showToast(`Catatan revisi belum tersimpan: ${err.message}`, 'warning'));
    }
    showToast(`Draf jadwal dikembalikan ke Admin Fakultas untuk revisi: "${note}"`, 'warning');
  };

  const reviewScheduleClass = (scheduleId: string, decision: 'Disetujui' | 'Revisi', note = '') => {
    const selected = schedule.find(item => item.id === scheduleId);
    if (!selected) return;
    if (decision === 'Revisi' && !note.trim()) {
      showToast('Catatan revisi wajib diisi.', 'warning');
      return;
    }
    setSchedule(schedule.map(item => item.id === scheduleId
      ? { ...item, wd1Status: decision, wd1RevisionNote: decision === 'Revisi' ? note.trim() : '' }
      : item));
    const log: AuditLogItem = {
      id: `log-${Date.now()}`,
      timestamp: new Date().toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }),
      activity: `${decision === 'Disetujui' ? 'ACC' : 'Revisi'} kelas ${selected.courseCode} ${selected.classLabel || selected.className || ''}`.trim(),
      description: `${selected.courseName} · ${selected.department} · ${selected.day} ${selected.timeLabel || selected.time || ''}${decision === 'Revisi' ? ` · Catatan: ${note.trim()}` : ''}`,
      category: 'Pengesahan WD1',
      actorName: currentUser.name,
      actorRole: 'Wakil Dekan I',
      status: decision === 'Disetujui' ? 'success' : 'warning',
    };
    recordAuditLog(log);
    showToast(decision === 'Disetujui' ? 'Persetujuan kelas berhasil dicatat.' : 'Catatan revisi kelas berhasil dikirim ke Admin.', decision === 'Disetujui' ? 'success' : 'info');
  };

  const publishOfficialSchedule = () => {
    if (scheduleApprovalStatus !== 'Disetujui') {
      showToast('Gagal Publikasi: Jadwal belum disetujui oleh Wakil Dekan I!', 'error');
      return;
    }
    setScheduleApprovalStatus('Resmi');
    const log: AuditLogItem = {
      id: `log-${Date.now()}`,
      timestamp: 'Baru saja',
      activity: 'Publikasi Jadwal Resmi Perkuliahan FTI Semester Ganjil',
      description: 'Jadwal resmi sudah terbit dan bisa dilihat dosen dan mahasiswa.',
      category: 'Admin',
      actorName: currentUser.name,
      actorRole: currentUser.role,
      status: 'success',
    };
    recordAuditLog(log);
    if (backendStatus === 'connected') {
      void apiService.publishSchedule(latestCPSATResult?.version_id)
        .then((wf) => {
          setLatestCPSATResult((prev) => prev ? { ...prev, tahap: wf.tahap, status_versi: wf.status_versi, approval_status: wf.approval_status } : prev);
        })
        .catch((err) => showToast(`Peringatan sinkronisasi publikasi DB: ${err.message}`, 'warning'));
    }
    showToast('Jadwal kuliah resmi berhasil diterbitkan.', 'success');
    setIsPublishModalOpen(false);
  };

  const reassignRoomSchedule = (scheduleId: string, newRoomId: string, isPermanent: boolean) => {
    const targetRoom = rooms.find(r => r.id === newRoomId);
    if (!targetRoom) return;

    const currentItem = schedule.find(s => s.id === scheduleId);
    setSchedule(schedule.map(s => {
      if (s.id === scheduleId) {
        return {
          ...s,
          roomId: targetRoom.id,
          roomName: targetRoom.name,
          building: targetRoom.building,
          floor: targetRoom.floor,
          note: isPermanent ? 'Perubahan Ruang Permanen' : 'Perubahan Ruang Sementara Pertemuan',
        };
      }
      return s;
    }));

    if (isPermanent && currentItem?.jadwalId && backendStatus === 'connected' && !Number.isNaN(Number(targetRoom.id))) {
      void apiService.updateScheduleItem(currentItem.jadwalId, { room_id: Number(targetRoom.id) }).catch(() => null);
    }

    const log: AuditLogItem = {
      id: `log-${Date.now()}`,
      timestamp: 'Baru saja',
      activity: `Penetapan Ruang Pengganti ke ${targetRoom.name}`,
      description: `Jadwal ${scheduleId} dipindahkan ke ${targetRoom.name} (${isPermanent ? 'Permanen' : 'Sementara'})`,
      category: 'Admin',
      actorName: currentUser.name,
      actorRole: currentUser.role,
      status: 'info',
    };
    recordAuditLog(log);
    showToast(`Ruang pengganti berhasil dialokasikan ke ${targetRoom.name}!`, 'success');
  };

  const createManualScheduleItem = async (params: {
    classId: string;
    day: string;
    startTime: string;
    endTime?: string;
    roomId: string;
    sks?: number;
    reason?: string;
  }): Promise<boolean> => {
    if (currentRole !== 'admin') {
      showToast('Hanya Admin yang dapat menambahkan jadwal secara manual.', 'error');
      return false;
    }
    try {
      const res = await apiService.createScheduleItem({
        class_id: params.classId,
        day: params.day,
        start_time: params.startTime,
        end_time: params.endTime,
        room_id: params.roomId,
        sks: params.sks,
        version_id: latestCPSATResult?.version_id,
        reason: params.reason,
        actor_role: currentRole,
        actor_email: currentUser.email,
      });
      await fetchBackendClasses();
      void fetchValidationReport(true);
      const targetClass = backendClasses.find((c) => c.id === params.classId);
      const log: AuditLogItem = {
        id: `log-${Date.now()}`,
        timestamp: 'Baru saja',
        activity: `Tambah Jadwal Manual — ${targetClass ? `${targetClass.name} (${targetClass.class_label})` : params.classId}`,
        description: `Ditempatkan ke ${res.day} ${res.start_time}-${res.end_time} di ${res.room_name}.${params.reason ? ` Alasan: ${params.reason}` : ''}`,
        category: 'Admin',
        actorName: currentUser.name,
        actorRole: currentUser.role,
        status: 'success',
      };
      recordAuditLog(log);
      showToast(res.message || 'Jadwal kelas berhasil ditambahkan secara manual.', 'success');
      return true;
    } catch (err: any) {
      showToast(err?.message || 'Gagal menambahkan jadwal secara manual.', 'error');
      return false;
    }
  };

  const updateScheduleClassSksAndTime = async (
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
    if (currentRole !== 'admin') {
      showToast('Hanya Admin yang dapat mengubah jadwal secara manual.', 'error');
      return false;
    }
    const currentItem = schedule.find((item) => item.id === scheduleId);
    if (!currentItem) {
      showToast('Data jadwal kelas tidak ditemukan.', 'error');
      return false;
    }

    const fallbackRoom = resolveRoomForScheduleItem(currentItem, rooms);
    const chosenRoom =
      rooms.find(
        (r) =>
          (params.roomId && (String(r.id) === String(params.roomId) || r.code === params.roomId)) ||
          (params.roomName && r.name === params.roomName)
      ) || fallbackRoom.room;

    const evalRes = evaluateManualMove(
      currentItem,
      {
        day: params.day,
        startTime: params.startTime,
        endTime: params.endTime,
        room: chosenRoom,
        roomId: chosenRoom ? String(chosenRoom.id) : params.roomId || fallbackRoom.id,
        roomCode: chosenRoom ? chosenRoom.code : params.roomName || fallbackRoom.code,
        roomName: chosenRoom ? chosenRoom.name : params.roomName || fallbackRoom.name,
        roomCapacity: chosenRoom ? chosenRoom.capacity : fallbackRoom.capacity,
      },
      schedule,
      rooms
    );

    if (!evalRes.isValid) {
      const msg =
        evalRes.capacityMessage ||
        evalRes.conflicts[0]?.reasons[0] ||
        'Slot atau ruangan masih mengalami bentrok.';
      showToast(`Tidak bisa disimpan: ${msg}`, 'error');
      return false;
    }

    const normDay = normalizeDayTitle(params.day);
    const numericRoom =
      chosenRoom && !Number.isNaN(Number(chosenRoom.id))
        ? Number(chosenRoom.id)
        : params.roomId && !Number.isNaN(Number(params.roomId))
          ? Number(params.roomId)
          : currentItem.dbRuangId;

    if (currentItem.jadwalId && backendStatus === 'connected') {
      try {
        await apiService.updateScheduleItem(currentItem.jadwalId, {
          day: normDay,
          start_time: params.startTime,
          end_time: params.endTime,
          ...(numericRoom ? { room_id: numericRoom } : {}),
          sks: params.sks,
          reason: params.reason,
          actor_role: currentRole,
          actor_email: currentUser.email,
        });
      } catch (err: any) {
        showToast(err?.message || 'Jadwal tidak bisa disimpan karena bentrok.', 'error');
        return false;
      }
    }

    const newRoomCode = chosenRoom?.code || params.roomName || fallbackRoom.code;
    const newRoomId = chosenRoom ? String(chosenRoom.id) : params.roomId || currentItem.roomId;
    setSchedule((prev) =>
      prev.map((item) => {
        if (item.id === scheduleId) {
          return {
            ...item,
            sks: params.sks,
            day: normDay as any,
            sessionIndex: params.sessionIndex || matchSessionIndex(params.startTime, item.sessionIndex),
            timeLabel: `${params.startTime} - ${params.endTime}`,
            time: `${params.startTime} - ${params.endTime}`,
            roomId: newRoomId,
            dbRuangId: numericRoom ?? item.dbRuangId,
            roomName: newRoomCode,
            building: chosenRoom?.building || item.building,
            floor: chosenRoom?.floor ?? item.floor,
            capacity: chosenRoom?.capacity ?? item.capacity,
            isManualEdited: true,
          };
        }
        return item;
      })
    );

    const log: AuditLogItem = {
      id: `log-${Date.now()}`,
      timestamp: 'Baru saja',
      activity: `Edit Jadwal Manual — ${currentItem.courseName} (${currentItem.classLabel || 'A'})`,
      description: `Dipindah ke ${normDay} ${params.startTime}-${params.endTime} di ${newRoomCode}.${params.reason ? ` Alasan: ${params.reason}` : ''}`,
      category: 'Admin',
      actorName: currentUser.name,
      actorRole: currentUser.role,
      status: 'info',
    };
    recordAuditLog(log);
    if (backendStatus === 'connected') {
      void fetchValidationReport(true);
    }
    showToast(
      `Jadwal ${currentItem.courseName} berhasil disimpan ke ${normDay} ${params.startTime}–${params.endTime} (${newRoomCode}).`,
      'success'
    );
    return true;
  };

  const swapScheduleItems = async (
    scheduleIdA: string,
    scheduleIdB: string,
    params?: { aSks?: number; reason?: string }
  ): Promise<boolean> => {
    if (currentRole !== 'admin') {
      showToast('Hanya Admin yang dapat menukar jadwal perkuliahan.', 'error');
      return false;
    }
    const itemA = schedule.find((s) => s.id === scheduleIdA);
    const itemB = schedule.find((s) => s.id === scheduleIdB);
    if (!itemA || !itemB || itemA.id === itemB.id) {
      showToast('Pilih dua kelas berbeda untuk ditukar.', 'error');
      return false;
    }

    const swapEval = evaluateSwapPair(itemA, itemB, schedule, rooms, params?.aSks);
    if (!swapEval.isSafe) {
      showToast(
        swapEval.blockingReasons[0] || 'Pertukaran jadwal memicu bentrok baru.',
        'error'
      );
      return false;
    }

    if (itemA.jadwalId && itemB.jadwalId && backendStatus === 'connected') {
      try {
        await apiService.swapScheduleItems({
          jadwal_id_a: itemA.jadwalId,
          jadwal_id_b: itemB.jadwalId,
          a_sks: params?.aSks,
          reason: params?.reason,
          actor_role: currentRole,
          actor_email: currentUser.email,
        });
      } catch (err: any) {
        showToast(err?.message || 'Gagal menukar jadwal.', 'error');
        return false;
      }
    }

    const { aAfter, bAfter } = swapEval;
    const roomB = resolveRoomForScheduleItem(itemB, rooms);
    const roomA = resolveRoomForScheduleItem(itemA, rooms);

    setSchedule((prev) =>
      prev.map((item) => {
        if (item.id === itemA.id) {
          return {
            ...item,
            sks: params?.aSks || item.sks,
            day: aAfter.dayLabel as any,
            sessionIndex: matchSessionIndex(aAfter.startTime, itemB.sessionIndex),
            timeLabel: `${aAfter.startTime} - ${aAfter.endTime}`,
            time: `${aAfter.startTime} - ${aAfter.endTime}`,
            roomId: roomB.id,
            dbRuangId: roomB.room && !Number.isNaN(Number(roomB.room.id)) ? Number(roomB.room.id) : itemB.dbRuangId,
            roomName: aAfter.roomCode,
            building: roomB.building,
            floor: roomB.room?.floor ?? itemB.floor,
            capacity: aAfter.capacity,
            isManualEdited: true,
          };
        }
        if (item.id === itemB.id) {
          return {
            ...item,
            day: bAfter.dayLabel as any,
            sessionIndex: matchSessionIndex(bAfter.startTime, itemA.sessionIndex),
            timeLabel: `${bAfter.startTime} - ${bAfter.endTime}`,
            time: `${bAfter.startTime} - ${bAfter.endTime}`,
            roomId: roomA.id,
            dbRuangId: roomA.room && !Number.isNaN(Number(roomA.room.id)) ? Number(roomA.room.id) : itemA.dbRuangId,
            roomName: bAfter.roomCode,
            building: roomA.building,
            floor: roomA.room?.floor ?? itemA.floor,
            capacity: bAfter.capacity,
            isManualEdited: true,
          };
        }
        return item;
      })
    );

    const log: AuditLogItem = {
      id: `log-${Date.now()}`,
      timestamp: 'Baru saja',
      activity: `Tukar Jadwal — ${itemA.courseName} ⇄ ${itemB.courseName}`,
      description: `${itemA.courseName} (${itemA.classLabel || 'A'}) -> ${aAfter.dayLabel} ${aAfter.startTime} (${aAfter.roomCode}); ${itemB.courseName} (${itemB.classLabel || 'B'}) -> ${bAfter.dayLabel} ${bAfter.startTime} (${bAfter.roomCode}).${params?.reason ? ` Alasan: ${params.reason}` : ''}`,
      category: 'Admin',
      actorName: currentUser.name,
      actorRole: currentUser.role,
      status: 'success',
    };
    recordAuditLog(log);
    if (backendStatus === 'connected') {
      void fetchValidationReport(true);
    }
    showToast(
      `Jadwal ${itemA.courseName} (${itemA.classLabel || 'A'}) berhasil ditukar dengan ${itemB.courseName} (${itemB.classLabel || 'B'}).`,
      'success'
    );
    return true;
  };

  const getLastBackendSyncAt = () => lastBackendSyncAtRef.current;

  const fetchBackendClasses = async () => {
    setIsBackendLoading(true);
    try {
      const [classesData, coursesData, lecturersData, semInfo, roomsData, latestRes, valRep] = await Promise.all([
        apiService.getClasses(),
        apiService.getCourses().catch(() => [] as BackendCourseItem[]),
        apiService.getLecturers().catch(() => [] as BackendLecturer[]),
        apiService.getActiveSemester().catch(() => null),
        apiService.getRooms().catch(() => [] as BackendRoom[]),
        apiService.getLatestSchedule().catch(() => null),
        apiService.getValidationReport(false).catch(() => null),
      ]);
      setBackendClasses(classesData);
      setBackendCourses(coursesData);
      if (lecturersData.length > 0) setBackendLecturers(lecturersData);
      if (semInfo) setActiveSemesterInfo(semInfo);
      if (roomsData.length > 0) {
        setRooms(roomsData.map(mapBackendRoomToRoom));
      }
      if (latestRes && latestRes.schedule && latestRes.schedule.length > 0) {
        setLatestCPSATResult(latestRes);
        setSchedule(mapSolverScheduleToItems(latestRes));
        if (latestRes.approval_status) {
          setScheduleApprovalStatus(latestRes.approval_status);
        }
        if (typeof latestRes.revision_note === 'string') {
          setWadekRevisionNote(latestRes.revision_note);
        }
      } else {
        setLatestCPSATResult(null);
        setSchedule([]);
        setScheduleApprovalStatus('Menunggu Persetujuan');
        setWadekRevisionNote('');
      }
      if (valRep) {
        setValidationReport(valRep);
        setConflicts(mapValidationToConflictItems(valRep));
      } else {
        setValidationReport(null);
        setConflicts([]);
      }
      setBackendStatus('connected');
      lastBackendSyncAtRef.current = Date.now();
    } catch (err) {
      console.warn('Backend API is currently offline:', err);
      setBackendStatus('offline');
    } finally {
      setIsBackendLoading(false);
    }
  };

  const addBackendClass = async (classItem: BackendClassItem): Promise<boolean> => {
    try {
      const created = await apiService.addClass(classItem);
      setBackendClasses((prev) => [...prev, created]);
      showToast(`Kelas ${created.course_code} (${created.class_label}) berhasil disimpan!`, 'success');
      return true;
    } catch (err: any) {
      showToast(`Gagal menambah kelas: ${err.message}`, 'error');
      return false;
    }
  };

  const adjustBackendClass = async (classId: string, payload: AdjustClassPayload): Promise<boolean> => {
    try {
      const updated = await apiService.adjustClass(classId, {
        ...payload,
        actor_email: payload.actor_email || currentUser.email,
      });
      setBackendClasses(prev => prev.map(c => c.id === classId ? updated : c));
      showToast(`Kelas ${updated.course_code} (${updated.class_label}) berhasil disesuaikan!`, 'success');
      return true;
    } catch (err: any) {
      showToast(`Gagal menyesuaikan kelas: ${err.message}`, 'error');
      return false;
    }
  };

  const cancelBackendClass = async (classId: string, reason: string): Promise<boolean> => {
    try {
      const cancelled = await apiService.cancelClassSoft(classId, reason, currentUser.email);
      setBackendClasses(prev => prev.filter(c => c.id !== classId));
      showToast(`Kelas ${cancelled.id} dibatalkan dan dicatat ke log perubahan.`, 'info');
      return true;
    } catch (err: any) {
      showToast(`Gagal membatalkan kelas: ${err.message}`, 'error');
      return false;
    }
  };

  const restoreBackendClass = async (classId: string): Promise<boolean> => {
    try {
      const restored = await apiService.restoreClass(classId, currentUser.email);
      setBackendClasses(prev => {
        const exists = prev.some(c => c.id === restored.id);
        return exists ? prev.map(c => (c.id === restored.id ? restored : c)) : [...prev, restored];
      });
      showToast(`Kelas ${restored.id} berhasil diaktifkan kembali.`, 'success');
      return true;
    } catch (err: any) {
      showToast(`Gagal memulihkan kelas: ${err.message}`, 'error');
      return false;
    }
  };

  const createDepartemenOffering = async (payload: CreateOfferingPayload): Promise<CreateOfferingResponse | null> => {
    try {
      const res = await apiService.createOffering({
        ...payload,
        actor_email: payload.actor_email || currentUser.email,
      });
      await fetchBackendClasses();
      showToast(res.message, 'success');
      if (res.warnings && res.warnings.length > 0) {
        setTimeout(() => showToast(res.warnings[0], 'warning'), 400);
      }
      return res;
    } catch (err: any) {
      showToast(`Gagal menyimpan usulan MK: ${err.message}`, 'error');
      return null;
    }
  };

  const deleteBackendClass = async (classId: string): Promise<boolean> => {
    try {
      await apiService.deleteClass(classId);
      setBackendClasses(prev => prev.filter(c => c.id !== classId));
      showToast(`Kelas ${classId} berhasil dibatalkan dari alokasi jadwal.`, 'info');
      return true;
    } catch (err: any) {
      showToast(`Gagal membatalkan kelas: ${err.message}`, 'error');
      return false;
    }
  };

  const resetBackendClassesToCSV = async () => {
    setIsBackendLoading(true);
    try {
      const res = await apiService.resetClassesToCSV();
      await fetchBackendClasses();
      showToast(`Data kelas berhasil disinkronkan ulang (${res.total_classes} kelas).`, 'success');
    } catch (err: any) {
      showToast(`Gagal reset ke CSV: ${err.message}`, 'error');
    } finally {
      setIsBackendLoading(false);
    }
  };

  // Muat ulang daftar ruang langsung dari database (tanpa data contoh)
  const refreshRooms = async (): Promise<boolean> => {
    try {
      const data = await apiService.getRooms();
      setRooms(data.map(mapBackendRoomToRoom));
      return true;
    } catch (err) {
      console.warn('Gagal memuat ruang dari database:', err);
      return false;
    }
  };

  const addBackendRoom = async (payload: RoomPayload): Promise<boolean> => {
    try {
      const created = await apiService.createRoom(payload);
      setRooms((prev) => [...prev, mapBackendRoomToRoom(created)]);
      showToast(`Ruang ${created.code || created.name} berhasil ditambahkan!`, 'success');
      return true;
    } catch (err: any) {
      showToast(`Gagal menambah ruang: ${err.message}`, 'error');
      return false;
    }
  };

  const updateBackendRoom = async (roomId: string, payload: RoomPayload): Promise<boolean> => {
    try {
      const updated = await apiService.updateRoom(roomId, payload);
      setRooms((prev) => prev.map((r) => (r.id === roomId ? mapBackendRoomToRoom(updated) : r)));
      showToast(`Data ruang ${updated.code || updated.name} berhasil diperbarui!`, 'success');
      return true;
    } catch (err: any) {
      showToast(`Gagal memperbarui ruang: ${err.message}`, 'error');
      return false;
    }
  };

  const deleteBackendRoom = async (roomId: string): Promise<boolean> => {
    try {
      await apiService.deleteRoom(roomId);
      setRooms((prev) => prev.filter((r) => r.id !== roomId));
      showToast('Ruang berhasil dihapus.', 'info');
      return true;
    } catch (err: any) {
      showToast(`Gagal menghapus ruang: ${err.message}`, 'error');
      return false;
    }
  };

  const submitScheduleToWadek = async (): Promise<boolean> => {
    try {
      const wf = await apiService.submitScheduleToWadek(latestCPSATResult?.version_id);
      setScheduleApprovalStatus(wf.approval_status);
      setWadekRevisionNote('');
      setLatestCPSATResult((prev) =>
        prev ? { ...prev, version_id: wf.version_id, version_number: wf.version_number, tahap: wf.tahap, status_versi: wf.status_versi, approval_status: wf.approval_status } : prev
      );
      showToast(wf.message, 'success');
      return true;
    } catch (err: any) {
      showToast(`Gagal mengajukan jadwal ke Wadek I: ${err.message}`, 'error');
      return false;
    }
  };

  const loadScheduleVersion = async (versionId: number): Promise<boolean> => {
    setIsBackendLoading(true);
    try {
      const [verRes, valRep] = await Promise.all([
        apiService.getScheduleVersionDetail(versionId),
        apiService.getValidationReport(false, versionId).catch(() => null),
      ]);
      setLatestCPSATResult(verRes);
      if (verRes.schedule) {
        setSchedule(mapSolverScheduleToItems(verRes));
      }
      setScheduleApprovalStatus(verRes.approval_status || 'Menunggu Persetujuan');
      setWadekRevisionNote(verRes.revision_note || '');
      if (valRep) {
        setValidationReport(valRep);
        setConflicts(mapValidationToConflictItems(valRep));
      }
      showToast(
        `Versi #${verRes.version_number || versionId} (${verRes.scheduled_classes} kelas) dimuat ke workspace.`,
        'success'
      );
      return true;
    } catch (err: any) {
      showToast(`Gagal memuat versi jadwal: ${err.message}`, 'error');
      return false;
    } finally {
      setIsBackendLoading(false);
    }
  };

  const updateCPSATParams = (params: CPSATParameters) => {
    setCpsatParams(params);
    showToast('Preferensi jadwal berhasil disimpan.', 'success');
  };

  const runCPSATSolver = async (params?: GenerateScheduleParams): Promise<SolverResultResponse | null> => {
    setIsBackendLoading(true);
    try {
      const payload: GenerateScheduleParams = {
        w_gap: cpsatParams.wGap,
        w_pref: cpsatParams.wPref,
        w_spread: cpsatParams.wSpread,
        w_waste: cpsatParams.wWaste,
        max_time_seconds: cpsatParams.timeoutSeconds,
        num_workers: cpsatParams.numWorkers,
        ...params,
      };
      const res = await apiService.generateScheduleCPSAT(payload);
      setLatestCPSATResult(res);

      if (res.status === 'OPTIMAL' || res.status === 'FEASIBLE') {
        setSchedule(mapSolverScheduleToItems(res));
        setScheduleApprovalStatus(res.approval_status || 'Menunggu Persetujuan');
        setWadekRevisionNote('');
        void fetchValidationReport(true);
        showToast(`Jadwal Versi #${res.version_number || 1} berhasil disusun: ${res.scheduled_classes} kelas terjadwal.`, 'success');
      } else {
        showToast(`Penyusunan jadwal memerlukan penyesuaian batasan atau kapasitas ruang (Status: ${res.status}).`, 'warning');
      }
      return res;
    } catch (err: any) {
      showToast(`Gagal memproses penjadwalan otomatis: ${err.message}`, 'error');
      return null;
    } finally {
      setIsBackendLoading(false);
    }
  };

  useEffect(() => {
    const handleSessionExpired = () => {
      setIsLoggedIn(false);
      setActivePage('login');
      showToast('Sesi Anda sudah berakhir. Silakan login kembali.', 'warning');
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
  }, []);

  return (
    <AppContext.Provider
      value={{
        currentUser,
        currentRole,
        setCurrentRole: handleRoleChange,
        activePage,
        setActivePage,
        isLoggedIn,
        login,
        logout,
        courses,
        rooms,
        schedule,
        conflicts,
        auditLogs,
        gaParams,
        cpsatParams,
        backendStatus,
        backendClasses,
        backendCourses,
        backendLecturers,
        activeSemesterInfo,
        isBackendLoading,
        latestCPSATResult,
        validationReport,
        isValidationLoading,
        pendingManualEditScheduleId,
        setPendingManualEditScheduleId,
        fetchValidationReport,
        resolveValidationIssueById,
        runAutoFixValidation,
        applyValidationSuggestion,
        fetchBackendClasses,
        getLastBackendSyncAt,
        addBackendClass,
        adjustBackendClass,
        cancelBackendClass,
        restoreBackendClass,
        createDepartemenOffering,
        deleteBackendClass,
        resetBackendClassesToCSV,
        refreshRooms,
        addBackendRoom,
        updateBackendRoom,
        deleteBackendRoom,
        submitScheduleToWadek,
        loadScheduleVersion,
        updateCPSATParams,
        runCPSATSolver,
        scheduleApprovalStatus,
        wadekRevisionNote,
        isPublishModalOpen,
        setIsPublishModalOpen,
        isGAConfigModalOpen,
        setIsGAConfigModalOpen,
        addCourse,
        updateCourse,
        deleteCourse,
        resolveConflict,
        autoFixConflicts,
        updateGAParams,
        wadekApprove,
        wadekReject,
        reviewScheduleClass,
        publishOfficialSchedule,
        reassignRoomSchedule,
        createManualScheduleItem,
        updateScheduleClassSksAndTime,
        swapScheduleItems,
        cancelClassOffering,
        addClassToCourse,
        toast,
        showToast,
        clearToast,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};

