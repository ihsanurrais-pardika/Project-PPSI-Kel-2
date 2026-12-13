import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { apiService, RoomUtilizationResponse } from '../services/api';
import {
  BookOpen,
  Users,
  UserCheck,
  Building2,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Download,
  Sliders,
  ChevronRight,
  ArrowRight,
  ShieldCheck,
  Calendar,
  Sparkles,
  Laptop,
  Check,
  Clock,
  FileCheck,
} from 'lucide-react';

interface LiveApprovalStatus {
  has_schedule: boolean;
  version_id: number | null;
  version_number: number | null;
  semester_label?: string | null;
  tahap: string | null;
  status_versi: string | null;
  approval_status: string;
  is_approved: boolean;
  is_published: boolean;
  can_publish: boolean;
  decided_by?: string | null;
  decided_at?: string | null;
  published_by?: string | null;
  published_at?: string | null;
  revision_note: string;
}

interface LiveAuditItem {
  id: string;
  category: string;
  action: string;
  description: string;
  actor_name: string;
  actor_email?: string;
  timestamp?: string | null;
}

const formatLogTime = (ts?: string | null): string => {
  if (!ts) return 'Baru saja';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export const DashboardAdminPage: React.FC = () => {
  const {
    setActivePage,
    conflicts,
    auditLogs,
    scheduleApprovalStatus,
    wadekRevisionNote,
    setIsGAConfigModalOpen,
    showToast,
    backendClasses,
    backendCourses,
    backendStatus,
    rooms,
    schedule,
    fetchBackendClasses,
    getLastBackendSyncAt,
    backendLecturers,
    fetchValidationReport,
    validationReport,
    latestCPSATResult,
  } = useApp();

  const [lecturerCount, setLecturerCount] = useState<number | null>(null);
  const [roomUtil, setRoomUtil] = useState<RoomUtilizationResponse | null>(null);
  // 'loading' sampai permintaan pertama selesai, agar layar tidak sempat menampilkan 0% saat memuat
  const [roomUtilState, setRoomUtilState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [liveApproval, setLiveApproval] = useState<LiveApprovalStatus | null>(null);
  const [liveAuditItems, setLiveAuditItems] = useState<LiveAuditItem[]>([]);
  const [submittedDeptCount, setSubmittedDeptCount] = useState<number>(0);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string>('');

  // reuseCoreData: data kelas, dosen, dan validasi baru saja dimuat (mis. saat login), jadi tidak perlu diambil ulang.
  const loadRealtimeDashboard = useCallback(async (showFeedback = false, reuseCoreData = false) => {
    setIsRefreshing(true);
    try {
      const results = await Promise.allSettled([
        reuseCoreData ? Promise.resolve() : fetchBackendClasses(),
        reuseCoreData ? Promise.resolve(null) : fetchValidationReport(false),
        reuseCoreData ? Promise.resolve(backendLecturers) : apiService.getLecturers(),
        apiService.getRoomUtilization(),
        apiService.getApprovalStatus(),
        apiService.getAuditLogs(10),
        Promise.all(['SI', 'IF', 'TK'].map((d) => apiService.getDepartemenStatus(d))),
      ]);

      if (results[2].status === 'fulfilled') {
        setLecturerCount(results[2].value.length);
      }
      if (results[3].status === 'fulfilled') {
        setRoomUtil(results[3].value);
        setRoomUtilState('ready');
      } else {
        // Data lama tetap ditampilkan bila pembaruan berkala gagal
        setRoomUtilState((prev) => (prev === 'ready' ? prev : 'error'));
      }
      if (results[4].status === 'fulfilled') {
        setLiveApproval(results[4].value);
      }
      if (results[5].status === 'fulfilled') {
        setLiveAuditItems(results[5].value.items || []);
      }
      if (results[6].status === 'fulfilled') {
        const statuses = results[6].value;
        const doneCount = statuses.filter(
          (s) => s.status_pengajuan === 'DIAJUKAN'
        ).length;
        setSubmittedDeptCount(doneCount);
      }

      setLastUpdatedAt(
        new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      );
      if (showFeedback) {
        showToast('Data dashboard sudah diperbarui.', 'success');
      }
    } finally {
      setIsRefreshing(false);
    }
  }, [fetchBackendClasses, fetchValidationReport, showToast, backendLecturers]);

  const loadRealtimeDashboardRef = useRef(loadRealtimeDashboard);
  loadRealtimeDashboardRef.current = loadRealtimeDashboard;

  useEffect(() => {
    const justSynced = Date.now() - getLastBackendSyncAt() < 5000;
    void loadRealtimeDashboardRef.current(false, justSynced);
    const timer = window.setInterval(() => {
      void loadRealtimeDashboardRef.current(false);
    }, 30000);
    return () => window.clearInterval(timer);
  }, []);

  // Core counts from live data
  const hardConflictCount = validationReport?.summary?.hard_conflicts_count ?? conflicts.filter((c) => !c.isResolved && c.severity === 'hard').length;
  const softWarningCount = validationReport?.summary?.soft_warnings_count ?? conflicts.filter((c) => !c.isResolved && c.severity !== 'hard').length;
  const unresolvedCount = hardConflictCount + softWarningCount;

  const totalCoursesCount = backendCourses.length || new Set(backendClasses.map((c) => c.course_code)).size;
  const activeClasses = useMemo(
    () => backendClasses.filter((c) => (c.status_kelas || 'TERBUKA') !== 'DIBATALKAN'),
    [backendClasses]
  );
  const totalClassesCount = activeClasses.length || schedule.length;
  const activeRoomClassesCount = activeClasses.filter((c) => c.requires_room).length || totalClassesCount;
  const labClassesCount = activeClasses.filter((c) => c.room_type_needed.toLowerCase().includes('lab')).length;
  const theoryClassesCount = Math.max(0, totalClassesCount - labClassesCount);

  const scheduledCount =
    validationReport?.summary?.scheduled_classes ??
    latestCPSATResult?.scheduled_classes ??
    schedule.length;
  const pctScheduled =
    activeRoomClassesCount > 0
      ? Math.min(100, Math.round((scheduledCount / activeRoomClassesCount) * 1000) / 10)
      : 0;

  const uniqueLecturerFallback = useMemo(() => {
    const set = new Set<string>();
    activeClasses.forEach((c) => c.lecturer_names.forEach((n) => set.add(n)));
    return set.size;
  }, [activeClasses]);
  const displayLecturerCount = lecturerCount ?? uniqueLecturerFallback;

  // Distribusi Rombel per Departemen (Real-Time)
  const deptBreakdown = useMemo(() => {
    const depts = [
      { code: 'IF', label: 'Informatika (IF)', barColor: 'bg-[#082c78]', textColor: 'text-blue-900' },
      { code: 'SI', label: 'Sistem Informasi (SI)', barColor: 'bg-blue-600', textColor: 'text-blue-700' },
      { code: 'TK', label: 'Teknik Komputer (TK)', barColor: 'bg-indigo-500', textColor: 'text-indigo-700' },
    ];
    const total = activeClasses.length || 1;
    return depts.map((d) => {
      const list = activeClasses.filter((c) => c.department.toUpperCase() === d.code);
      const lab = list.filter((c) => c.room_type_needed.toLowerCase().includes('lab')).length;
      const theory = list.length - lab;
      const pct = Math.round((list.length / total) * 1000) / 10;
      return { ...d, count: list.length, theory, lab, pct };
    });
  }, [activeClasses]);

  const avgStudentsPerClass = useMemo(() => {
    if (activeClasses.length === 0) return '0';
    const totalStudents = activeClasses.reduce((sum, c) => sum + (c.enrolled_count || 0), 0);
    return (totalStudents / activeClasses.length).toFixed(1);
  }, [activeClasses]);

  // Real-time approval & timeline stage
  const effectiveApprovalStatus = liveApproval?.has_schedule
    ? liveApproval.approval_status
    : scheduleApprovalStatus;
  const effectiveRevisionNote = liveApproval?.revision_note || wadekRevisionNote;
  const effectiveSemesterLabel =
    liveApproval?.semester_label ||
    latestCPSATResult?.semester_label ||
    roomUtil?.semester_label ||
    '2026/2027 GANJIL';

  const isPublished = effectiveApprovalStatus === 'Resmi' || liveApproval?.is_published === true;
  const isApproved = effectiveApprovalStatus === 'Disetujui' || liveApproval?.is_approved === true;
  const isRevision = effectiveApprovalStatus === 'Revisi';
  const hasSchedule = (liveApproval?.has_schedule ?? false) || scheduledCount > 0;

  const currentStageNumber = isPublished ? 4 : isApproved ? 4 : hasSchedule ? 3 : submittedDeptCount > 0 ? 2 : 1;

  // Room utilization metrics
  const avgUtilPct = Math.round((roomUtil?.summary?.average_utilization_percentage ?? 0) * 10) / 10;
  const overloadCount = Number(roomUtil?.summary?.overload_classes_count ?? 0);
  const buildingStats = roomUtil?.buildings || [];

  // Compliance / comfort score
  const comfortPct =
    scheduledCount > 0
      ? Math.max(0, Math.round(((scheduledCount - Math.min(scheduledCount, softWarningCount)) / scheduledCount) * 1000) / 10)
      : 100;

  // Dynamic urgent action items
  const urgentActions = useMemo(() => {
    const items: Array<{
      id: string;
      tone: 'rose' | 'amber' | 'blue' | 'indigo' | 'emerald';
      title: string;
      badge: string;
      description: string;
      buttonLabel: string;
      targetPage: string;
      icon: 'alert' | 'laptop' | 'file' | 'check';
    }> = [];

    if (hardConflictCount > 0) {
      items.push({
        id: 'hard-conflict',
        tone: 'rose',
        title: `Ditemukan ${hardConflictCount} Jadwal Bentrok`,
        badge: 'Wajib Diperbaiki',
        description: 'Ada jadwal dosen, ruang, atau kelas yang bertabrakan. Perbaiki dulu sebelum diajukan ke Wadek I.',
        buttonLabel: 'Selesaikan',
        targetPage: 'validasi_konflik',
        icon: 'alert',
      });
    } else if (softWarningCount > 0) {
      items.push({
        id: 'soft-warning',
        tone: 'amber',
        title: `${softWarningCount} Peringatan Preferensi Jadwal`,
        badge: 'Saran',
        description: 'Jadwal sudah bebas bentrok, tetapi ada beberapa waktu yang kurang sesuai keinginan dosen. Bisa ditinjau bila perlu.',
        buttonLabel: 'Tinjau',
        targetPage: 'validasi_konflik',
        icon: 'alert',
      });
    }

    if (overloadCount > 0) {
      items.push({
        id: 'room-overload',
        tone: 'blue',
        title: `${overloadCount} Kelas Melebihi Kapasitas Ruang`,
        badge: 'Ruangan',
        description: 'Terdapat kelas dengan jumlah peserta melebihi kapasitas fisik ruang yang dialokasikan.',
        buttonLabel: 'Cek Ruang',
        targetPage: 'utilisasi_ruang',
        icon: 'laptop',
      });
    }

    if (!hasSchedule) {
      items.push({
        id: 'no-schedule',
        tone: 'indigo',
        title: 'Jadwal Belum Disusun',
        badge: 'Buat Jadwal',
        description: 'Susun jadwal otomatis untuk membuat draf jadwal kuliah semester ini.',
        buttonLabel: 'Buat Jadwal',
        targetPage: 'generator_jadwal',
        icon: 'file',
      });
    } else if (isRevision) {
      items.push({
        id: 'wadek-revision',
        tone: 'amber',
        title: 'Draf Dikembalikan Wadek I untuk Revisi',
        badge: 'Perlu Revisi',
        description: effectiveRevisionNote || 'Wakil Dekan I meminta penyesuaian jadwal sebelum disahkan.',
        buttonLabel: 'Perbaiki Jadwal',
        targetPage: 'jadwal_kuliah',
        icon: 'file',
      });
    } else if (isApproved && !isPublished) {
      items.push({
        id: 'ready-publish',
        tone: 'emerald',
        title: 'Jadwal Disetujui Wadek I — Siap Dipublikasikan',
        badge: 'Siap Terbit',
        description: 'Wakil Dekan I sudah menyetujui jadwal. Terbitkan sekarang agar bisa dilihat dosen dan mahasiswa.',
        buttonLabel: 'Publikasikan',
        targetPage: 'approval_wadek',
        icon: 'file',
      });
    } else if (!isPublished) {
      items.push({
        id: 'awaiting-wadek',
        tone: 'indigo',
        title: 'Draf Jadwal Menunggu Pengesahan Wadek I',
        badge: 'Menunggu Persetujuan',
        description: `${scheduledCount} dari ${activeRoomClassesCount} kelas sudah terjadwal dan menunggu persetujuan Wakil Dekan I.`,
        buttonLabel: 'Tinjau',
        targetPage: 'approval_wadek',
        icon: 'file',
      });
    } else {
      items.push({
        id: 'published-ok',
        tone: 'emerald',
        title: 'Jadwal Perkuliahan Resmi Sudah Dipublikasikan',
        badge: 'Sudah Terbit',
        description: `Jadwal ${scheduledCount} kelas sudah bisa dilihat oleh dosen dan mahasiswa.`,
        buttonLabel: 'Lihat Jadwal',
        targetPage: 'jadwal_kuliah',
        icon: 'check',
      });
    }

    return items;
  }, [
    hardConflictCount,
    softWarningCount,
    overloadCount,
    hasSchedule,
    isRevision,
    effectiveRevisionNote,
    isApproved,
    isPublished,
    scheduledCount,
    activeRoomClassesCount,
  ]);

  const urgentActionCount = urgentActions.filter((a) => a.id !== 'published-ok').length;

  // Combined real-time audit display rows
  const displayAuditRows = useMemo(() => {
    if (liveAuditItems.length > 0) {
      return liveAuditItems.slice(0, 5).map((item) => ({
        id: item.id,
        activity: item.action,
        description: item.description || '-',
        category: item.category,
        actorName: item.actor_name,
        actorRole: item.actor_email || item.category,
        timestamp: formatLogTime(item.timestamp),
      }));
    }
    return auditLogs.slice(0, 5).map((log) => ({
      id: log.id,
      activity: log.activity,
      description: log.description,
      category: log.category,
      actorName: log.actorName,
      actorRole: log.actorRole,
      timestamp: log.timestamp,
    }));
  }, [liveAuditItems, auditLogs]);

  const handleExport = async () => {
    showToast('Mengekspor data kelas & jadwal aktif...', 'info');
    try {
      await apiService.downloadExportFile('excel');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal mengekspor data kelas.', 'error');
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-8">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="text-[11px] text-slate-500 font-medium flex items-center gap-1.5 mb-1">
            <span>Beranda</span>
            <ChevronRight className="w-3 h-3 text-slate-400" />
            <span className="text-slate-800 font-semibold">Dashboard Utama</span>
          </div>
          <h2 className="text-xl md:text-2xl font-black text-slate-900 tracking-tight">
            Dashboard Jadwal Kuliah FTI
          </h2>
          <p className="text-xs text-slate-500 mt-1 max-w-3xl leading-relaxed">
            Pantau usulan mata kuliah dari departemen, susun jadwal kuliah dan ruang, lalu ajukan ke Wakil Dekan I untuk disetujui.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-white border border-slate-200/90 hover:bg-slate-50 shadow-xs transition-colors"
          >
            <Download className="w-3.5 h-3.5 text-slate-500" />
            Ekspor Ringkasan
          </button>
          <button
            onClick={() => void loadRealtimeDashboard(true)}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-white border border-slate-200/90 hover:bg-slate-50 shadow-xs transition-colors disabled:opacity-60"
          >
            <RotateCcw className={`w-3.5 h-3.5 text-slate-500 ${isRefreshing ? 'animate-spin' : ''}`} />
            {isRefreshing ? 'Memperbarui...' : 'Perbarui Data'}
          </button>
          <button
            onClick={() => setActivePage('generator_jadwal')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold text-white bg-[#082c78] hover:bg-[#0c3999] shadow-sm shadow-blue-900/20 active:scale-98 transition-all"
          >
            <Sparkles className="w-3.5 h-3.5 text-blue-200" />
            Susun Jadwal Otomatis
          </button>
        </div>
      </div>

      {/* Filter & Status Bar */}
      <div className="bg-white px-4 py-3 rounded-2xl border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-3 sm:gap-4 flex-wrap">
          <span className="flex items-center gap-1.5 text-slate-500 font-medium">
            <span className="text-[10px] uppercase font-bold text-slate-400">Tahun Ajaran:</span>
            <span className="px-2.5 py-0.5 rounded-md bg-blue-50 text-blue-800 font-bold font-mono text-[11px] border border-blue-100">
              {effectiveSemesterLabel}
            </span>
          </span>
          <span className="text-slate-300 hidden sm:inline">•</span>
          <span className="text-slate-600">
            Departemen: <strong className="text-slate-800 font-semibold">Sistem Informasi, Informatika, Teknik Komputer</strong>
          </span>
          <span className="text-slate-300 hidden sm:inline">•</span>
          <span className="text-slate-600">
            Status Jadwal: <strong className="text-blue-800 font-semibold">{effectiveApprovalStatus}</strong>
          </span>
        </div>

        <div className="flex items-center gap-2 ml-auto">
          {backendStatus !== 'connected' && (
            <span className="px-3 py-1 rounded-full text-[11px] font-bold border flex items-center gap-1.5 bg-amber-50 text-amber-800 border-amber-200">
              <span className="w-2 h-2 rounded-full animate-pulse bg-amber-500" />
              Tidak terhubung ke server, data mungkin belum terbaru
            </span>
          )}
          <button
            onClick={() => setIsGAConfigModalOpen(true)}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 transition-colors"
            title="Pengaturan Preferensi Penjadwalan"
          >
            <Sliders className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 6 Core Metric Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs hover:border-blue-300 hover:shadow-sm transition-all group">
          <div className="flex items-center justify-between text-slate-500 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Mata Kuliah</span>
            <div className="w-7 h-7 rounded-lg bg-blue-50 flex items-center justify-center text-blue-700 group-hover:scale-105 transition-transform">
              <BookOpen className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="text-2xl font-black text-slate-900 tracking-tight">{totalCoursesCount}</div>
          <div className="text-[11px] text-blue-700 font-semibold mt-1">
            Ditawarkan semester ini
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs hover:border-blue-300 hover:shadow-sm transition-all group">
          <div className="flex items-center justify-between text-slate-500 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total Kelas</span>
            <div className="w-7 h-7 rounded-lg bg-blue-50 flex items-center justify-center text-blue-700 group-hover:scale-105 transition-transform">
              <Users className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="text-2xl font-black text-slate-900 tracking-tight">{totalClassesCount}</div>
          <div className="text-[11px] text-slate-500 mt-1">{theoryClassesCount} Teori • {labClassesCount} Praktikum</div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs hover:border-blue-300 hover:shadow-sm transition-all group">
          <div className="flex items-center justify-between text-slate-500 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Dosen Pengampu</span>
            <div className="w-7 h-7 rounded-lg bg-blue-50 flex items-center justify-center text-blue-700 group-hover:scale-105 transition-transform">
              <UserCheck className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="text-2xl font-black text-slate-900 tracking-tight">{displayLecturerCount}</div>
          <div className="text-[11px] text-slate-500 mt-1">Tim Pengajar Lintas Prodi</div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs hover:border-blue-300 hover:shadow-sm transition-all group">
          <div className="flex items-center justify-between text-slate-500 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Ruang Kuliah</span>
            <div className="w-7 h-7 rounded-lg bg-blue-50 flex items-center justify-center text-blue-700 group-hover:scale-105 transition-transform">
              <Building2 className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="text-2xl font-black text-slate-900 tracking-tight">{roomUtil?.summary?.total_rooms ?? rooms.length}</div>
          <div className="text-[11px] text-slate-500 mt-1">Gedung H &amp; Gedung G</div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs hover:border-emerald-300 hover:shadow-sm transition-all group">
          <div className="flex items-center justify-between text-slate-500 mb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Kelas Terjadwal</span>
            <div className="w-7 h-7 rounded-lg bg-emerald-50 flex items-center justify-center text-emerald-700 group-hover:scale-105 transition-transform">
              <CheckCircle2 className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="text-2xl font-black text-slate-900 tracking-tight">
            {scheduledCount} <span className="text-xs text-slate-400 font-normal">/{activeRoomClassesCount}</span>
          </div>
          <div className="text-[11px] text-emerald-700 font-bold flex items-center gap-1 mt-1">
            <Check className="w-3 h-3" /> {pctScheduled}% Terjadwal Rapi
          </div>
        </div>

        <div
          onClick={() => setActivePage('validasi_konflik')}
          className={`p-4 rounded-2xl border shadow-xs transition-all cursor-pointer group ${
            hardConflictCount > 0
              ? 'bg-rose-50/70 border-rose-200 hover:bg-rose-100/70'
              : unresolvedCount > 0
                ? 'bg-amber-50/70 border-amber-200 hover:bg-amber-100/70'
                : 'bg-emerald-50/60 border-emerald-200 hover:bg-emerald-100/60'
          }`}
        >
          <div className="flex items-center justify-between mb-1.5">
            <span
              className={`text-[10px] font-bold uppercase tracking-wider ${
                hardConflictCount > 0 ? 'text-rose-800' : unresolvedCount > 0 ? 'text-amber-800' : 'text-emerald-800'
              }`}
            >
              Cek Bentrok
            </span>
            <div
              className={`w-7 h-7 rounded-lg flex items-center justify-center group-hover:scale-105 transition-transform ${
                hardConflictCount > 0
                  ? 'bg-rose-100 text-rose-700'
                  : unresolvedCount > 0
                    ? 'bg-amber-100 text-amber-700'
                    : 'bg-emerald-100 text-emerald-700'
              }`}
            >
              {unresolvedCount === 0 ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
            </div>
          </div>
          <div
            className={`text-2xl font-black tracking-tight ${
              hardConflictCount > 0 ? 'text-rose-900' : unresolvedCount > 0 ? 'text-amber-900' : 'text-emerald-900'
            }`}
          >
            {unresolvedCount} <span className="text-xs font-semibold">{hardConflictCount > 0 ? 'Bentrok' : 'Masalah'}</span>
          </div>
          <div
            className={`text-[11px] font-medium mt-1 flex items-center gap-1 ${
              hardConflictCount > 0 ? 'text-rose-800' : unresolvedCount > 0 ? 'text-amber-800' : 'text-emerald-800'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                hardConflictCount > 0 ? 'bg-rose-500 animate-pulse' : unresolvedCount > 0 ? 'bg-amber-500 animate-pulse' : 'bg-emerald-500'
              }`}
            />
            {hardConflictCount > 0
              ? `${hardConflictCount} bentrok mutlak perlu diperbaiki`
              : unresolvedCount > 0
                ? `${softWarningCount} peringatan ringan tersisa`
                : 'Semua jadwal bebas bentrok'}
          </div>
        </div>
      </div>

      {/* 3 Analytics Cards: Distribution, Utilization, Compliance */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Col 1: Distribusi Kelas per Departemen */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <div>
                <h4 className="font-bold text-slate-900 text-xs">Jumlah Kelas per Departemen</h4>
                <p className="text-[10px] text-slate-400">Proporsi kelas aktif {effectiveSemesterLabel}</p>
              </div>
              <span className="text-[11px] font-bold text-slate-700 bg-slate-100 px-2.5 py-0.5 rounded-md">
                {totalClassesCount} Kelas
              </span>
            </div>

            <div className="space-y-3.5">
              {deptBreakdown.map((d) => (
                <div key={d.code}>
                  <div className="flex justify-between text-xs font-semibold mb-1.5">
                    <span className="text-slate-800">{d.label}</span>
                    <span className={`${d.textColor} font-bold`}>{d.count} Kelas ({d.pct}%)</span>
                  </div>
                  <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div className={`h-full ${d.barColor} rounded-full transition-all`} style={{ width: `${Math.min(100, d.pct)}%` }} />
                  </div>
                  <div className="flex justify-between text-[10px] text-slate-400 mt-1">
                    <span>{d.theory} Kelas Teori</span>
                    <span>{d.lab} Praktikum Lab</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-3.5 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500 mt-4">
            <span>Rata-rata mahasiswa per kelas:</span>
            <strong className="text-slate-900 font-bold">{avgStudentsPerClass} Mahasiswa/Kelas</strong>
          </div>
        </div>

        {/* Col 2: Utilisasi Ruang Kuliah */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <div>
                <h4 className="font-bold text-slate-900 text-xs">Pemanfaatan Ruang Kuliah</h4>
                <p className="text-[10px] text-slate-400">Jam operasional perkuliahan 07:30–18:00 WIB</p>
              </div>
              <span className="text-[11px] font-bold text-blue-800 bg-blue-50 px-2.5 py-0.5 rounded-md border border-blue-100">
                {roomUtilState === 'ready' ? `${avgUtilPct}% Terpakai` : roomUtilState === 'loading' ? 'Memuat…' : '—'}
              </span>
            </div>

            <div className="space-y-3 my-2">
              {roomUtilState === 'loading' ? (
                <div className="space-y-3" aria-busy="true">
                  {[0, 1].map((i) => (
                    <div key={i} className="p-3 rounded-xl bg-slate-50/80 border border-slate-100 animate-pulse">
                      <div className="h-3 w-1/2 bg-slate-200 rounded mb-2" />
                      <div className="h-2 w-full bg-slate-200 rounded-full" />
                    </div>
                  ))}
                  <p className="text-[11px] text-slate-400">Memuat data pemakaian ruang...</p>
                </div>
              ) : roomUtilState === 'error' ? (
                <div className="p-3 rounded-xl bg-slate-50/80 border border-slate-100 text-xs text-slate-500">
                  Data pemakaian ruang belum dapat dimuat. Tekan Perbarui Data untuk mencoba lagi.
                </div>
              ) : buildingStats.length > 0 ? (
                buildingStats.slice(0, 3).map((b, idx) => {
                  const pct = Math.round(b.average_utilization_percentage * 10) / 10;
                  return (
                    <div key={b.building} className="p-3 rounded-xl bg-slate-50/80 border border-slate-100">
                      <div className="flex justify-between text-xs font-semibold mb-1.5">
                        <span className="text-slate-700">{b.building}</span>
                        <strong className={`${idx === 0 ? 'text-blue-900' : 'text-blue-700'} font-bold`}>
                          {pct}% ({b.total_rooms} Ruang)
                        </strong>
                      </div>
                      <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                        <div
                          className={`h-full ${idx === 0 ? 'bg-[#082c78]' : 'bg-blue-600'} rounded-full transition-all`}
                          style={{ width: `${Math.min(100, pct)}%` }}
                        />
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="p-3 rounded-xl bg-slate-50/80 border border-slate-100 text-xs text-slate-500">
                  Belum ada ruang yang dipakai karena jadwal belum disusun.
                </div>
              )}
            </div>
          </div>

          <button
            onClick={() => setActivePage('ketersediaan_ruang')}
            className="w-full mt-3 py-2.5 text-xs font-bold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-100 rounded-xl transition-colors flex items-center justify-center gap-2"
          >
            <Calendar className="w-3.5 h-3.5" />
            Cek Ketersediaan Ruang
          </button>
        </div>

        {/* Col 3: Evaluasi Kepatuhan & Kenyamanan Jadwal */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <div>
                <h4 className="font-bold text-slate-900 text-xs">Aturan & Kenyamanan Jadwal</h4>
                <p className="text-[10px] text-slate-400">Aturan wajib dan keinginan waktu mengajar dosen</p>
              </div>
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
            </div>

            <div className="space-y-3">
              <div className={`p-3 rounded-xl border ${hardConflictCount === 0 ? 'bg-emerald-50/70 border-emerald-200' : 'bg-rose-50/70 border-rose-200'}`}>
                <div className={`flex items-center justify-between text-xs font-bold mb-1 ${hardConflictCount === 0 ? 'text-emerald-900' : 'text-rose-900'}`}>
                  <span>Aturan Wajib (Ruang & Dosen)</span>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-black text-white ${hardConflictCount === 0 ? 'bg-emerald-600' : 'bg-rose-600'}`}>
                    {hardConflictCount === 0 ? '100% TERPENUHI' : `${hardConflictCount} BENTROK`}
                  </span>
                </div>
                <div className={`text-[11px] leading-relaxed ${hardConflictCount === 0 ? 'text-emerald-800' : 'text-rose-800'}`}>
                  {hardConflictCount === 0
                    ? 'Semua kelas memiliki ruangan sesuai kapasitas tanpa ada jadwal dosen yang bertabrakan.'
                    : `Terdapat ${hardConflictCount} pelanggaran aturan mutlak yang perlu diperbaiki.`}
                </div>
              </div>

              <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200">
                <div className="flex items-center justify-between text-xs font-bold text-blue-900 mb-1">
                  <span>Kenyamanan Jadwal & Preferensi</span>
                  <span className="px-2 py-0.5 rounded text-[10px] font-black bg-blue-600 text-white">
                    {comfortPct}% Optimal
                  </span>
                </div>
                <div className="text-[11px] text-blue-800 leading-relaxed">
                  {softWarningCount === 0
                    ? 'Tidak ada jadwal yang kurang sesuai dengan keinginan dosen atau jam belajar mahasiswa.'
                    : `Terdapat ${softWarningCount} catatan preferensi ringan yang dapat ditinjau di panel validasi.`}
                </div>
              </div>
            </div>
          </div>

          <button
            onClick={() => setActivePage('validasi_konflik')}
            className="w-full mt-3 py-2.5 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors flex items-center justify-center gap-2"
          >
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
            Buka Cek Bentrok Jadwal
          </button>
        </div>
      </div>

      {/* Action Center (8 cols) + Timeline Semester (4 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Side: Yang Perlu Dikerjakan (8 cols) */}
        <div className="lg:col-span-8 bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs space-y-3.5">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2.5">
              <span className={`w-2.5 h-2.5 rounded-full ${urgentActionCount > 0 ? 'bg-rose-500' : 'bg-emerald-500'}`} />
              <h3 className="font-bold text-xs text-slate-900">Yang Perlu Dikerjakan</h3>
            </div>
            <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
              urgentActionCount > 0
                ? 'bg-rose-50 text-rose-700 border-rose-200'
                : 'bg-emerald-50 text-emerald-700 border-emerald-200'
            }`}>
              {urgentActionCount > 0 ? `${urgentActionCount} Perlu Tindakan` : 'Semua Terkendali'}
            </span>
          </div>

          <div className="space-y-2.5 text-xs">
            {urgentActions.map((act) => {
              const toneStyles = {
                rose: { box: 'border-rose-100 bg-rose-50/30', icon: 'bg-rose-100 text-rose-600', badge: 'bg-rose-100 text-rose-700', btn: 'text-white bg-rose-600 hover:bg-rose-700' },
                amber: { box: 'border-amber-100 bg-amber-50/40', icon: 'bg-amber-100 text-amber-600', badge: 'bg-amber-100 text-amber-800', btn: 'text-white bg-amber-600 hover:bg-amber-700' },
                blue: { box: 'border-blue-100 bg-blue-50/30', icon: 'bg-blue-100 text-blue-600', badge: 'bg-blue-100 text-blue-700', btn: 'text-slate-700 bg-white border border-slate-300 hover:bg-slate-50' },
                indigo: { box: 'border-indigo-100 bg-indigo-50/30', icon: 'bg-indigo-100 text-indigo-600', badge: 'bg-indigo-100 text-indigo-700', btn: 'text-white bg-[#082c78] hover:bg-[#0c3999]' },
                emerald: { box: 'border-emerald-100 bg-emerald-50/30', icon: 'bg-emerald-100 text-emerald-600', badge: 'bg-emerald-100 text-emerald-800', btn: 'text-white bg-emerald-600 hover:bg-emerald-700' },
              }[act.tone];

              return (
                <div key={act.id} className={`p-3.5 rounded-xl border ${toneStyles.box} flex flex-col sm:flex-row sm:items-center justify-between gap-3`}>
                  <div className="flex items-start gap-3">
                    <div className={`w-8 h-8 rounded-xl ${toneStyles.icon} flex items-center justify-center shrink-0 mt-0.5`}>
                      {act.icon === 'alert' && <AlertTriangle className="w-4 h-4" />}
                      {act.icon === 'laptop' && <Laptop className="w-4 h-4" />}
                      {act.icon === 'file' && <FileCheck className="w-4 h-4" />}
                      {act.icon === 'check' && <CheckCircle2 className="w-4 h-4" />}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-slate-900 text-xs">{act.title}</span>
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${toneStyles.badge}`}>
                          {act.badge}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                        {act.description}
                      </p>
                    </div>
                  </div>

                  <button
                    onClick={() => setActivePage(act.targetPage as any)}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-bold shrink-0 transition-colors flex items-center gap-1.5 self-start sm:self-center ${toneStyles.btn}`}
                  >
                    {act.buttonLabel} <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right Side: Progres Penjadwalan Semester (4 cols) */}
        <div className="lg:col-span-4 bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
              <div>
                <h4 className="text-xs font-bold text-slate-900">Tahapan Penjadwalan Semester</h4>
                <p className="text-[10px] text-slate-500">{effectiveSemesterLabel}</p>
              </div>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                Tahap {currentStageNumber} dari 4
              </span>
            </div>

            <div className="space-y-3.5 relative pl-6 before:absolute before:left-2.5 before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-200">
              {/* Stage 1 */}
              <div className="relative">
                <div className={`absolute -left-6 top-0.5 w-5 h-5 rounded-full text-white flex items-center justify-center text-[10px] font-bold shadow-xs ${submittedDeptCount > 0 ? 'bg-emerald-500' : 'bg-blue-600'}`}>
                  {submittedDeptCount > 0 ? '✓' : '1'}
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800">1. Usulan Departemen</span>
                  <span className="text-[10px] font-semibold text-emerald-600">
                    {submittedDeptCount}/3 Prodi
                  </span>
                </div>
                <p className="text-[10px] text-slate-500 truncate">{totalClassesCount} kelas aktif terdata</p>
              </div>

              {/* Stage 2 */}
              <div className="relative">
                <div className={`absolute -left-6 top-0.5 w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold shadow-xs ${hasSchedule ? 'bg-emerald-500 text-white' : 'bg-blue-600 text-white ring-4 ring-blue-100'}`}>
                  {hasSchedule ? '✓' : '2'}
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800">2. Penyusunan Jadwal</span>
                  <span className={`text-[10px] font-semibold ${hasSchedule ? 'text-emerald-600' : 'text-blue-700'}`}>
                    {hasSchedule ? `Selesai (${pctScheduled}%)` : 'Menunggu'}
                  </span>
                </div>
                <p className="text-[10px] text-slate-500 truncate">
                  {scheduledCount} dari {activeRoomClassesCount} kelas teralokasi
                </p>
              </div>

              {/* Stage 3 */}
              <div className="relative">
                <div className={`absolute -left-6 top-0.5 w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold shadow-xs ${
                  isApproved || isPublished
                    ? 'bg-emerald-500 text-white'
                    : isRevision
                      ? 'bg-amber-500 text-white ring-4 ring-amber-100'
                      : hasSchedule
                        ? 'bg-blue-600 text-white ring-4 ring-blue-100'
                        : 'bg-slate-200 text-slate-500'
                }`}>
                  {isApproved || isPublished ? '✓' : '3'}
                </div>
                <div className="flex items-center justify-between">
                  <span className={`text-xs font-bold ${isApproved || isPublished ? 'text-slate-800' : 'text-blue-900'}`}>
                    3. Persetujuan Wadek I
                  </span>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                    isApproved || isPublished
                      ? 'text-emerald-700 bg-emerald-50'
                      : isRevision
                        ? 'text-amber-800 bg-amber-50'
                        : 'text-blue-700 bg-blue-50'
                  }`}>
                    {isApproved || isPublished ? 'Disetujui' : isRevision ? 'Revisi' : hasSchedule ? 'Sedang Berjalan' : 'Menunggu'}
                  </span>
                </div>
                <p className="text-[10px] text-slate-600 truncate">
                  {isApproved || isPublished
                    ? `Disahkan ${liveApproval?.decided_by || 'Wakil Dekan I'}`
                    : isRevision
                      ? (effectiveRevisionNote || 'Perlu revisi Admin')
                      : 'Menunggu persetujuan Wakil Dekan I'}
                </p>
              </div>

              {/* Stage 4 */}
              <div className="relative">
                <div className={`absolute -left-6 top-0.5 w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold shadow-xs ${
                  isPublished
                    ? 'bg-emerald-500 text-white'
                    : isApproved
                      ? 'bg-blue-600 text-white ring-4 ring-blue-100'
                      : 'bg-slate-200 text-slate-500'
                }`}>
                  {isPublished ? '✓' : '4'}
                </div>
                <div className="flex items-center justify-between">
                  <span className={`text-xs font-semibold ${isPublished ? 'font-bold text-slate-900' : 'text-slate-500'}`}>
                    4. Terbit ke Dosen & Mahasiswa
                  </span>
                  <span className={`text-[10px] font-bold ${isPublished ? 'text-emerald-600' : isApproved ? 'text-blue-700' : 'text-slate-400'}`}>
                    {isPublished ? 'Sudah Terbit' : isApproved ? 'Siap Terbit' : 'Tahap Akhir'}
                  </span>
                </div>
                <p className="text-[10px] text-slate-500 truncate">
                  {isPublished ? 'Sudah bisa dilihat dosen & mahasiswa' : 'Akan bisa dilihat dosen & mahasiswa'}
                </p>
              </div>
            </div>
          </div>

          <div className="pt-3.5 border-t border-slate-100 mt-4">
            <button
              onClick={() => setActivePage(isPublished ? 'jadwal_kuliah' : 'approval_wadek')}
              className="w-full py-2.5 rounded-xl text-xs font-bold text-white bg-[#082c78] hover:bg-[#0c3999] transition-colors flex items-center justify-center gap-2 shadow-xs"
            >
              <span>{isPublished ? 'Lihat Jadwal Resmi' : 'Lihat Status Persetujuan Wadek I'}</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Audit Log Table */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 mb-4 pb-3 border-b border-slate-100">
          <div>
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-blue-700" />
              <h3 className="font-bold text-xs text-slate-900">
                Aktivitas Terbaru
              </h3>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Perubahan jadwal, usulan departemen, dan keputusan pimpinan.
            </p>
          </div>
          <span className="text-[10px] text-slate-400 font-mono">
            Diperbarui: {lastUpdatedAt || '-'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-slate-400 uppercase tracking-wider text-[10px] font-bold">
                <th className="pb-2.5 font-bold">Aktivitas / Kegiatan</th>
                <th className="pb-2.5 font-bold">Kategori</th>
                <th className="pb-2.5 font-bold">Penanggung Jawab</th>
                <th className="pb-2.5 font-bold">Waktu</th>
                <th className="pb-2.5 font-bold text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {displayAuditRows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-400 text-xs">
                    Belum ada aktivitas yang tercatat.
                  </td>
                </tr>
              ) : (
                displayAuditRows.map((log) => {
                  const getCategoryInfo = (cat: string) => {
                    const c = cat.toUpperCase();
                    if (c === 'APPROVAL' || c.includes('WADEK') || c.includes('WD1')) {
                      return { label: 'Persetujuan Pimpinan', color: 'bg-emerald-100 text-emerald-800' };
                    }
                    if (c === 'SCHEDULE' || c.includes('PENJADWALAN') || c.includes('CP-SAT')) {
                      return { label: 'Perubahan Jadwal', color: 'bg-blue-100 text-blue-700' };
                    }
                    if (c === 'DEPARTEMEN' || c.includes('PRODI') || c.startsWith('DEPT')) {
                      return { label: 'Usulan Departemen', color: 'bg-sky-100 text-sky-800' };
                    }
                    if (c === 'VALIDATION' || c.includes('OPTIMASI')) {
                      return { label: 'Pengecekan Jadwal', color: 'bg-purple-100 text-purple-700' };
                    }
                    return { label: 'Administrasi', color: 'bg-slate-100 text-slate-700' };
                  };
                  const catInfo = getCategoryInfo(log.category);

                  return (
                    <tr key={log.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 pr-4">
                        <div className="font-bold text-slate-900">{log.activity}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5 max-w-xl truncate">{log.description}</div>
                      </td>
                      <td className="py-3 pr-4 whitespace-nowrap">
                        <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${catInfo.color}`}>
                          {catInfo.label}
                        </span>
                      </td>
                      <td className="py-3 pr-4 whitespace-nowrap">
                        <div className="font-semibold text-slate-800 text-[11px]">{log.actorName}</div>
                        <div className="text-[10px] text-slate-400">{log.actorRole}</div>
                      </td>
                      <td className="py-3 pr-4 text-slate-500 text-[11px] whitespace-nowrap font-mono">
                        {log.timestamp}
                      </td>
                      <td className="py-3 text-right whitespace-nowrap">
                        <button
                          onClick={() => showToast(`Detail riwayat #${log.id}: ${log.activity}`, 'info')}
                          className="text-blue-700 hover:text-blue-900 font-bold text-[11px]"
                        >
                          Detail
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-3.5 pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
          <span>Menampilkan {displayAuditRows.length} entri riwayat terbaru</span>
          <button
            onClick={() => setActivePage('riwayat_versi')}
            className="font-bold text-blue-700 hover:underline flex items-center gap-1"
          >
            Buka Riwayat Lengkap <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
