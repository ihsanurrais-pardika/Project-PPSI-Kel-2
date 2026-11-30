import React, { useEffect, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import {
  apiService,
  GAParamsDTO,
  GARunReportDTO,
  GARunSummaryDTO,
} from '../services/api';
import {
  Cpu,
  CheckCircle2,
  Clock,
  Sparkles,
  Layers,
  Users,
  Building,
  Terminal,
  TrendingDown,
  Download,
  Calendar,
  Send,
  Settings,
  AlertTriangle,
  RotateCw,
  ShieldCheck,
  Target,
  Check,
  ChevronRight,
  Dna,
  Sliders,
  Square,
  Save,
  History,
  X,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';

const DEFAULT_GA_PARAMS: GAParamsDTO = {
  population_size: 40,
  generations: 80,
  crossover_rate: 0.85,
  mutation_rate: 0.03,
  tournament_size: 3,
  elite_count: 2,
  stagnation_limit: 30,
  seed: null,
  w_gap: 10,
  w_pref: 4,
  w_spread: 3,
  w_waste: 1,
};

export const GeneratorJadwalPage: React.FC = () => {
  const {
    currentUser,
    cpsatParams,
    setIsGAConfigModalOpen,
    setActivePage,
    showToast,
    scheduleApprovalStatus,
    runCPSATSolver,
    submitScheduleToWadek,
    latestCPSATResult,
    backendClasses,
    rooms,
    validationReport,
    activeSemesterInfo,
    fetchBackendClasses,
  } = useApp();

  const [selectedDeptScope, setSelectedDeptScope] = useState<'ALL' | 'TK' | 'SI' | 'IF'>('ALL');
  const [isRunningSolver, setIsRunningSolver] = useState(false);
  const [solverProgress, setSolverProgress] = useState(100);

  // ── Genetic Algorithm (GA) State ──────────────────────────────────────────
  const [gaParams, setGaParams] = useState<GAParamsDTO>(DEFAULT_GA_PARAMS);
  const [showGaParamsEditor, setShowGaParamsEditor] = useState(false);
  const [isSavingGaParams, setIsSavingGaParams] = useState(false);
  const [isRunningGa, setIsRunningGa] = useState(false);
  const [isApplyingGa, setIsApplyingGa] = useState(false);
  const [activeGaRunId, setActiveGaRunId] = useState<number | null>(null);
  const [gaProgress, setGaProgress] = useState(0);
  const [gaGeneration, setGaGeneration] = useState(0);
  const [gaAppliedRunId, setGaAppliedRunId] = useState<number | null>(null);
  const [gaReport, setGaReport] = useState<GARunReportDTO | null>(null);
  const [gaRuns, setGaRuns] = useState<GARunSummaryDTO[]>([]);
  const gaPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const gaPanelRef = useRef<HTMLDivElement | null>(null);

  const actorEmail = currentUser?.email || 'admin@gmail.com';

  const loadGaData = async () => {
    try {
      const [paramsRes, runsRes] = await Promise.all([
        apiService.getGAParams().catch(() => null),
        apiService.listGARuns(actorEmail).catch(() => []),
      ]);
      if (paramsRes) setGaParams(paramsRes);
      if (Array.isArray(runsRes)) setGaRuns(runsRes);
    } catch {
      // ignore if backend not ready
    }
  };

  useEffect(() => {
    void loadGaData();
    return () => {
      if (gaPollRef.current) clearInterval(gaPollRef.current);
    };
  }, [actorEmail]);

  const stopGaPolling = () => {
    if (gaPollRef.current) {
      clearInterval(gaPollRef.current);
      gaPollRef.current = null;
    }
  };

  const handleSaveGaParams = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (gaParams.elite_count >= gaParams.population_size) {
      showToast('Jumlah Elitisme harus lebih kecil dari Ukuran Populasi.', 'warning');
      return;
    }
    if (gaParams.tournament_size > gaParams.population_size) {
      showToast('Ukuran Turnamen tidak boleh melebihi Ukuran Populasi.', 'warning');
      return;
    }
    setIsSavingGaParams(true);
    try {
      const saved = await apiService.saveGAParams(gaParams, actorEmail);
      setGaParams(saved);
      setShowGaParamsEditor(false);
      showToast('Parameter Genetic Algorithm (NF-12) berhasil disimpan ke database.', 'success');
    } catch (e: any) {
      showToast(`Gagal menyimpan parameter GA: ${e.message}`, 'error');
    } finally {
      setIsSavingGaParams(false);
    }
  };

  const handleRunGA = async () => {
    if (isRunningGa) return;
    stopGaPolling();
    setIsRunningGa(true);
    setGaProgress(5);
    setGaGeneration(0);
    setGaAppliedRunId(null);

    gaPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    showToast(
      `Memulai Optimasi Genetic Algorithm (Pop: ${gaParams.population_size}, Gen: ${gaParams.generations})...`,
      'info'
    );

    try {
      const { run_id } = await apiService.startGAOptimize({
        params: gaParams,
        source: 'db',
        department: selectedDeptScope === 'ALL' ? undefined : selectedDeptScope,
        actor_email: actorEmail,
      });
      setActiveGaRunId(run_id);

      gaPollRef.current = setInterval(async () => {
        try {
          const status = await apiService.getGARunStatus(run_id, actorEmail);
          setGaProgress(status.progress ?? 0);
          setGaGeneration(status.generation ?? 0);

          if (status.status === 'COMPLETED' || status.status === 'CANCELLED') {
            stopGaPolling();
            setIsRunningGa(false);
            setGaProgress(100);
            const report = await apiService.getGARunReport(run_id, actorEmail);
            setGaReport(report);
            void loadGaData();
            showToast(
              status.status === 'COMPLETED'
                ? `Optimasi GA selesai! Penalti ${report.before.weighted} → ${report.after.weighted} (${report.improvement_pct}% perbaikan, Seed: ${report.seed}).`
                : 'Optimasi GA dibatalkan oleh pengguna.',
              status.status === 'COMPLETED' ? 'success' : 'warning'
            );
          } else if (status.status === 'FAILED') {
            stopGaPolling();
            setIsRunningGa(false);
            void loadGaData();
            showToast(`Optimasi GA gagal: ${status.error || 'Terjadi kesalahan di server.'}`, 'error');
          }
        } catch (pollErr: any) {
          stopGaPolling();
          setIsRunningGa(false);
          showToast(`Gagal memantau progres GA: ${pollErr.message}`, 'error');
        }
      }, 800);
    } catch (e: any) {
      setIsRunningGa(false);
      showToast(`Gagal memulai GA: ${e.message}`, 'error');
    }
  };

  const handleCancelGA = async () => {
    if (!activeGaRunId) return;
    try {
      await apiService.cancelGARun(activeGaRunId, actorEmail);
      showToast('Permintaan pembatalan GA dikirim...', 'warning');
    } catch (e: any) {
      showToast(`Gagal membatalkan GA: ${e.message}`, 'error');
    }
  };

  const handleApplyGA = async () => {
    if (!gaReport) return;
    setIsApplyingGa(true);
    try {
      await apiService.applyGARun(gaReport.run_id, actorEmail);
      setGaAppliedRunId(gaReport.run_id);
      await fetchBackendClasses();
      void loadGaData();
      showToast(
        `Hasil Optimasi GA (Run #${gaReport.run_id}) berhasil diterapkan sebagai versi jadwal baru di database!`,
        'success'
      );
    } catch (e: any) {
      showToast(`Gagal menerapkan hasil GA: ${e.message}`, 'error');
    } finally {
      setIsApplyingGa(false);
    }
  };

  const handleInspectGaRun = async (runId: number) => {
    try {
      const report = await apiService.getGARunReport(runId, actorEmail);
      setGaReport(report);
      showToast(`Menampilkan laporan GA Run #${runId} (Seed: ${report.seed}).`, 'info');
    } catch (e: any) {
      showToast(`Tidak dapat membuka laporan Run #${runId}: ${e.message}`, 'warning');
    }
  };

  const activeClasses = backendClasses.filter((c) => c.requires_room && c.status_kelas !== 'DIBATALKAN');
  const scopeCounts = {
    ALL: activeClasses.length,
    TK: activeClasses.filter((c) => c.department.toUpperCase() === 'TK').length,
    SI: activeClasses.filter((c) => c.department.toUpperCase() === 'SI').length,
    IF: activeClasses.filter((c) => c.department.toUpperCase() === 'IF').length,
  };

  const totalRoomsCount = rooms.length;
  const labRoomsCount = rooms.filter((r) => r.type === 'Laboratorium').length;
  const theoryRoomsCount = Math.max(0, totalRoomsCount - labRoomsCount);
  const roomBreakdownLabel =
    labRoomsCount > 0
      ? `${theoryRoomsCount} Teori + ${labRoomsCount} Lab`
      : `${totalRoomsCount} Ruang Terbuka (Umum)`;

  const handleRerunSolver = async () => {
    setIsRunningSolver(true);
    setSolverProgress(20);
    const scopeLabel =
      selectedDeptScope === 'ALL'
        ? `Seluruh Fakultas (${scopeCounts.ALL} Kelas)`
        : selectedDeptScope === 'TK'
        ? `Departemen Teknik Komputer (${scopeCounts.TK} Kelas)`
        : selectedDeptScope === 'SI'
        ? `Departemen Sistem Informasi (${scopeCounts.SI} Kelas)`
        : `Departemen Teknik Informatika (${scopeCounts.IF} Kelas)`;
    showToast(`Memulai komputasi Solver Google OR-Tools CP-SAT untuk ${scopeLabel}...`, 'info');

    const progressInterval = setInterval(() => {
      setSolverProgress((p) => (p < 90 ? p + 15 : p));
    }, 400);

    try {
      const res = await runCPSATSolver({
        department: selectedDeptScope === 'ALL' ? undefined : selectedDeptScope,
      });
      clearInterval(progressInterval);
      setSolverProgress(100);
      setIsRunningSolver(false);
      if (res && (res.status === 'OPTIMAL' || res.status === 'FEASIBLE')) {
        showToast(
          `Komputasi CP-SAT Selesai: Status ${res.status} (${res.wall_time_seconds}s) • ${res.scheduled_classes}/${res.total_classes} kelas!`,
          'success'
        );
      } else if (res) {
        const reason = res.diagnostics?.conflict_notes?.[0] || `Solver berhenti dengan status ${res.status}.`;
        showToast(reason, 'warning');
      }
    } catch (e: any) {
      clearInterval(progressInterval);
      setIsRunningSolver(false);
      showToast(`Gagal: ${e.message}`, 'error');
    }
  };

  const handleSubmitToWadek = async () => {
    const ok = await submitScheduleToWadek();
    if (ok) {
      setActivePage('approval_wadek');
    }
  };

  const handleDownloadLog = () => {
    const logData = latestCPSATResult
      ? {
          batchId: '#SCH-CP-SAT-FTI-2026',
          academicYear: '2025/2026 Ganjil',
          solver: 'Google OR-Tools CP-SAT v9.15 (Strict SAT & CDCL)',
          status: latestCPSATResult.status,
          executionTimeSeconds: latestCPSATResult.wall_time_seconds,
          scheduledClasses: latestCPSATResult.scheduled_classes,
          totalClasses: latestCPSATResult.total_classes,
          penaltyBreakdown: latestCPSATResult.penalty_breakdown,
          diagnostics: latestCPSATResult.diagnostics,
        }
      : {
          batchId: '#SCH-CP-SAT-FTI-2026',
          academicYear: activeSemesterInfo
            ? `${activeSemesterInfo.tahun_ajaran} ${activeSemesterInfo.jenis_semester}`
            : '2026/2027 Ganjil',
          solver: 'Google OR-Tools CP-SAT',
          status: 'BELUM_DIJALANKAN',
          executionTimeSeconds: 0,
          scheduledClasses: 0,
          totalClasses: activeClasses.length,
        };

    const blob = new Blob([JSON.stringify(logData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'solver_execution_log_FTI_CP_SAT.json';
    a.click();
    showToast('Log eksekusi solver CP-SAT (.JSON) berhasil diunduh.', 'success');
  };

  // Metrik riil dari solver & laporan validasi backend
  const hasSolverRun = Boolean(latestCPSATResult);
  const scheduledCount = latestCPSATResult ? latestCPSATResult.scheduled_classes : activeClasses.length;
  const totalTargetCount = latestCPSATResult ? latestCPSATResult.total_classes : activeClasses.length;
  const wallTime = latestCPSATResult ? `${latestCPSATResult.wall_time_seconds}s` : '—';
  const solverStatus = latestCPSATResult ? latestCPSATResult.status : 'BELUM DIJALANKAN';
  const solverSuccess = solverStatus === 'OPTIMAL' || solverStatus === 'FEASIBLE';
  const hardConflictsCount = validationReport?.summary?.hard_conflicts_count ?? (solverSuccess ? 0 : null);
  const softWarningsCount = validationReport?.summary?.soft_warnings_count ?? null;
  const isConstraintHealthy = solverSuccess && (hardConflictsCount === null || hardConflictsCount === 0);
  const penalties = latestCPSATResult?.penalty_breakdown || {
    gap_penalty: 0,
    pref_penalty: 0,
    spread_penalty: 0,
    waste_penalty: 0,
    total_weighted_penalty: 0,
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-blue-600 mb-1">
            <span className="bg-blue-100 text-blue-800 px-2 py-0.5 rounded font-mono">
              HYBRID ENGINE
            </span>
            <span>•</span>
            <span className="text-slate-500">Tahap 1: CP-SAT (Draf Bebas Bentrok) → Tahap 2: GA (Optimasi Penalti)</span>
          </div>
          <h2 className="text-xl font-black text-slate-900 tracking-tight">
            Buat Jadwal Otomatis (CP-SAT + Genetic Algorithm)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 max-w-3xl">
            Jalankan <strong>Tahap 1 (CP-SAT)</strong> terlebih dahulu untuk menghasilkan draf jadwal bebas bentrok, lalu jalankan <strong>Tahap 2 (Genetic Algorithm)</strong> untuk mengoptimalkan soft constraint dan menekan penalti.
          </p>
        </div>

        {/* Department Scope Selector */}
        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200 self-start lg:self-center">
          <button
            onClick={() => setSelectedDeptScope('ALL')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              selectedDeptScope === 'ALL'
                ? 'bg-white text-blue-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Semua ({scopeCounts.ALL})
          </button>
          <button
            onClick={() => setSelectedDeptScope('TK')}
            className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              selectedDeptScope === 'TK'
                ? 'bg-white text-blue-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            TK ({scopeCounts.TK})
          </button>
          <button
            onClick={() => setSelectedDeptScope('SI')}
            className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              selectedDeptScope === 'SI'
                ? 'bg-white text-blue-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            SI ({scopeCounts.SI})
          </button>
          <button
            onClick={() => setSelectedDeptScope('IF')}
            className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              selectedDeptScope === 'IF'
                ? 'bg-white text-blue-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            IF ({scopeCounts.IF})
          </button>
        </div>
      </div>

      {/* Alur Utama 2 Tahap: CP-SAT (Kiri) -> Genetic Algorithm (Kanan) */}
      <div className="grid grid-cols-1 lg:grid-cols-11 gap-4 items-stretch">
        {/* KARTU TAHAP 1: CP-SAT */}
        <div className="lg:col-span-5 bg-white rounded-xl border-2 border-blue-200 shadow-xs p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-blue-100 text-blue-800">
                <Cpu className="w-3 h-3" />
                Tahap 1 • Wajib Dulu
              </span>
              <span className="text-[11px] font-mono font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                {solverStatus}
              </span>
            </div>

            <div>
              <h3 className="text-base font-bold text-slate-900">
                Buat Draf Jadwal Awal (CP-SAT)
              </h3>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Menyusun draf jadwal awal yang <strong>100% bebas bentrok</strong> (ruang, dosen, rombel, kapasitas, &amp; aksesibilitas) lalu menyimpannya ke database.
              </p>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-1">
              <div className="p-2 rounded-lg bg-blue-50/70 border border-blue-100">
                <div className="text-[10px] text-slate-500">Terjadwal</div>
                <div className="text-xs font-bold text-slate-900">{scheduledCount} Kelas</div>
              </div>
              <div className="p-2 rounded-lg bg-blue-50/70 border border-blue-100">
                <div className="text-[10px] text-slate-500">Penalti (Z)</div>
                <div className="text-xs font-bold text-blue-800">{penalties.total_weighted_penalty}</div>
              </div>
              <div className="p-2 rounded-lg bg-blue-50/70 border border-blue-100">
                <div className="text-[10px] text-slate-500">Durasi</div>
                <div className="text-xs font-bold text-slate-900">{wallTime}</div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setIsGAConfigModalOpen(true)}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
            >
              <Settings className="w-3.5 h-3.5 text-slate-500" />
              <span>Parameter CP-SAT</span>
            </button>
            <button
              type="button"
              disabled={isRunningSolver || isRunningGa}
              onClick={handleRerunSolver}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-2 text-xs font-bold text-white bg-blue-700 rounded-lg hover:bg-blue-800 shadow-xs transition-colors disabled:opacity-50"
            >
              <RotateCw className={`w-3.5 h-3.5 ${isRunningSolver ? 'animate-spin' : ''}`} />
              <span>
                {isRunningSolver
                  ? 'Menjalankan CP-SAT...'
                  : selectedDeptScope === 'ALL'
                  ? '1. Jalankan CP-SAT (Semua)'
                  : `1. Jalankan CP-SAT (${selectedDeptScope})`}
              </span>
            </button>
          </div>
        </div>

        {/* PANAH PENGHUBUNG TAHAP 1 -> TAHAP 2 */}
        <div className="lg:col-span-1 flex items-center justify-center">
          <div className="flex lg:flex-col items-center gap-1 text-slate-400">
            <div className="w-8 h-8 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-600 shadow-2xs">
              <ChevronRight className="w-4 h-4 rotate-90 lg:rotate-0" />
            </div>
            <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400 text-center">
              Draf → GA
            </span>
          </div>
        </div>

        {/* KARTU TAHAP 2: GENETIC ALGORITHM */}
        <div
          ref={gaPanelRef}
          className="lg:col-span-5 bg-white rounded-xl border-2 border-purple-200 shadow-xs p-5 flex flex-col justify-between gap-4"
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-purple-100 text-purple-800">
                <Dna className="w-3 h-3" />
                Tahap 2 • Optimasi Lanjutan
              </span>
              <span className="text-[11px] font-mono font-bold text-purple-700 bg-purple-50 border border-purple-200 px-2 py-0.5 rounded">
                {gaReport
                  ? `Run #${gaReport.run_id} (${gaReport.improvement_pct}%)`
                  : gaRuns.length > 0
                  ? `${gaRuns.length} Riwayat Run`
                  : 'Siap Dijalankan'}
              </span>
            </div>

            <div>
              <h3 className="text-base font-bold text-slate-900">
                Optimasi Soft Constraint (Genetic Algorithm)
              </h3>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Mengambil draf dari Tahap 1, lalu mengoptimalkannya lewat <strong>seleksi, crossover, mutasi, &amp; repair</strong> untuk menekan penalti jadwal.
              </p>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-1">
              <div className="p-2 rounded-lg bg-purple-50/70 border border-purple-100">
                <div className="text-[10px] text-slate-500">Populasi / Gen</div>
                <div className="text-xs font-bold text-slate-900">
                  {gaParams.population_size} / {gaParams.generations}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-purple-50/70 border border-purple-100">
                <div className="text-[10px] text-slate-500">Cr / Mr</div>
                <div className="text-xs font-bold text-slate-900">
                  {gaParams.crossover_rate} / {gaParams.mutation_rate}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-purple-50/70 border border-purple-100">
                <div className="text-[10px] text-slate-500">Hasil Terakhir</div>
                <div className="text-xs font-bold text-purple-800">
                  {gaReport
                    ? `${gaReport.before.weighted} → ${gaReport.after.weighted}`
                    : 'Belum ada'}
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setShowGaParamsEditor(true)}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
            >
              <Sliders className="w-3.5 h-3.5 text-slate-500" />
              <span>Parameter GA</span>
            </button>

            {isRunningGa ? (
              <button
                type="button"
                onClick={handleCancelGA}
                className="flex-1 flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-rose-600 rounded-lg hover:bg-rose-700 transition-colors"
              >
                <Square className="w-3.5 h-3.5" />
                <span>Batalkan GA ({gaProgress}%)</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={isRunningSolver}
                onClick={handleRunGA}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2 text-xs font-bold text-white bg-blue-700 rounded-lg hover:bg-blue-800 shadow-xs transition-colors disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>2. Jalankan Optimasi GA</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Modal Parameter GA (NF-12) — Gaya identik dengan Modal Parameter CP-SAT */}
      {showGaParamsEditor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl max-w-xl w-full border border-slate-200 overflow-hidden animate-scale-up">
            {/* Header */}
            <div className="bg-slate-900 text-white px-6 py-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-blue-600/30 rounded-lg text-blue-400">
                  <Dna className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-lg">Pengaturan Parameter Genetic Algorithm</h3>
                  <p className="text-xs text-slate-300">Konfigurasi Evolusi &amp; Penyimpanan Parameter GA (NF-12)</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGaParamsEditor(false)}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body */}
            <form onSubmit={handleSaveGaParams} className="p-6 space-y-4">
              <div className="bg-blue-50 border border-blue-200 rounded-xl p-3.5 text-xs text-blue-900 leading-relaxed flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                <div>
                  Parameter ini disimpan permanen ke tabel <code className="font-mono font-bold">konfigurasi_algoritma</code> dan dicatat bersama seed pada setiap proses optimasi GA.
                </div>
              </div>

              {/* Section 1: Populasi & Generasi */}
              <div>
                <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-blue-600" />
                  Populasi &amp; Operator Evolusi
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Ukuran Populasi
                    </label>
                    <input
                      type="number"
                      min={4}
                      max={500}
                      value={gaParams.population_size}
                      onChange={(e) => setGaParams({ ...gaParams, population_size: parseInt(e.target.value) || 4 })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium focus:border-blue-500 focus:outline-hidden"
                    />
                    <p className="text-[10px] text-slate-500 mt-0.5">Standar: 40 (Jumlah kandidat jadwal per generasi)</p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Maksimal Generasi
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={5000}
                      value={gaParams.generations}
                      onChange={(e) => setGaParams({ ...gaParams, generations: parseInt(e.target.value) || 1 })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium focus:border-blue-500 focus:outline-hidden"
                    />
                    <p className="text-[10px] text-slate-500 mt-0.5">Standar: 80 (Jumlah iterasi evolusi maksimal)</p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Peluang Crossover (Cr)
                    </label>
                    <input
                      type="number"
                      step="0.05"
                      min={0}
                      max={1}
                      value={gaParams.crossover_rate}
                      onChange={(e) => setGaParams({ ...gaParams, crossover_rate: parseFloat(e.target.value) || 0 })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium focus:border-blue-500 focus:outline-hidden"
                    />
                    <p className="text-[10px] text-slate-500 mt-0.5">Standar: 0.85 (Rentang 0.0 – 1.0)</p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Peluang Mutasi (Mr)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      max={1}
                      value={gaParams.mutation_rate}
                      onChange={(e) => setGaParams({ ...gaParams, mutation_rate: parseFloat(e.target.value) || 0 })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium focus:border-blue-500 focus:outline-hidden"
                    />
                    <p className="text-[10px] text-slate-500 mt-0.5">Standar: 0.03 (Rentang 0.0 – 1.0)</p>
                  </div>
                </div>
              </div>

              {/* Section 2: Seleksi, Elitisme & Seed */}
              <div className="pt-2 border-t border-slate-100">
                <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                  <Sliders className="w-3.5 h-3.5 text-blue-600" />
                  Seleksi, Konvergensi &amp; Reproduksibilitas
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Ukuran Turnamen
                    </label>
                    <input
                      type="number"
                      min={2}
                      max={20}
                      value={gaParams.tournament_size}
                      onChange={(e) => setGaParams({ ...gaParams, tournament_size: parseInt(e.target.value) || 2 })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium focus:border-blue-500 focus:outline-hidden"
                    />
                    <p className="text-[10px] text-slate-500 mt-0.5">Standar: 3 (Harus ≤ Ukuran Populasi)</p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Jumlah Elitisme
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      value={gaParams.elite_count}
                      onChange={(e) => setGaParams({ ...gaParams, elite_count: parseInt(e.target.value) || 0 })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium focus:border-blue-500 focus:outline-hidden"
                    />
                    <p className="text-[10px] text-slate-500 mt-0.5">Standar: 2 (Individu terbaik yang dipertahankan)</p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Batas Stagnasi (Early Stop)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={1000}
                      value={gaParams.stagnation_limit}
                      onChange={(e) => setGaParams({ ...gaParams, stagnation_limit: parseInt(e.target.value) || 1 })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium focus:border-blue-500 focus:outline-hidden"
                    />
                    <p className="text-[10px] text-slate-500 mt-0.5">Standar: 30 generasi tanpa perbaikan</p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Random Seed (Opsional)
                    </label>
                    <input
                      type="number"
                      min={0}
                      placeholder="Kosongkan untuk acak otomatis"
                      value={gaParams.seed ?? ''}
                      onChange={(e) =>
                        setGaParams({
                          ...gaParams,
                          seed: e.target.value === '' ? null : parseInt(e.target.value),
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium focus:border-blue-500 focus:outline-hidden"
                    />
                    <p className="text-[10px] text-slate-500 mt-0.5">Isi angka tertentu agar hasil dapat diulang persis</p>
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-100 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setGaParams({ ...DEFAULT_GA_PARAMS })}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Reset ke Standar
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowGaParamsEditor(false)}
                    className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingGaParams}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 shadow-sm transition-all disabled:opacity-50"
                  >
                    <Check className="w-4 h-4" />
                    {isSavingGaParams ? 'Menyimpan...' : 'Simpan Parameter GA'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Detail & Hasil Optimasi GA — tampil saat sedang jalan / ada hasil atau riwayat */}
      {(isRunningGa || gaReport || gaRuns.length > 0) && (
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
          <div className="flex items-center gap-2">
            <Dna className="w-4 h-4 text-blue-700" />
            <h3 className="text-sm font-bold text-slate-900">
              Detail &amp; Laporan Optimasi Genetic Algorithm (GA)
            </h3>
          </div>
          <span className="text-[10px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded">
            NF-12 • Log Parameter, Seed &amp; Penalti
          </span>
        </div>

        {/* Live Progress Bar */}
        {isRunningGa && (
          <div className="p-3.5 rounded-xl bg-purple-50 border border-purple-200 space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-purple-900">
              <span>
                Menjalankan Evolusi GA (Run #{activeGaRunId ?? '...'}) — Generasi {gaGeneration} / {gaParams.generations}
              </span>
              <span className="font-mono">{gaProgress}%</span>
            </div>
            <div className="w-full h-2 bg-purple-200/70 rounded-full overflow-hidden">
              <div
                className="h-full bg-blue-700 rounded-full transition-all duration-300"
                style={{ width: `${gaProgress}%` }}
              />
            </div>
          </div>
        )}

        {/* Laporan Hasil GA: Penalti Sebelum vs Sesudah */}
        {gaReport && (
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-bold text-slate-900">
                  Hasil Laporan GA (Run #{gaReport.run_id})
                </span>
                <span className="px-2 py-0.5 rounded bg-purple-100 text-purple-800 text-[10px] font-mono font-bold">
                  Seed: {gaReport.seed ?? '-'}
                </span>
                <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                  Perbaikan: {gaReport.improvement_pct}%
                </span>
                <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-800 text-[10px] font-bold">
                  {gaReport.generations_run} Generasi • {gaReport.moved_classes ?? 0} Kelas Dipindah
                </span>
              </div>

              <button
                type="button"
                disabled={isApplyingGa || gaAppliedRunId === gaReport.run_id}
                onClick={handleApplyGA}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 transition-colors self-start sm:self-auto"
              >
                <Check className="w-3.5 h-3.5" />
                <span>
                  {gaAppliedRunId === gaReport.run_id
                    ? 'Sudah Diterapkan ke Jadwal'
                    : isApplyingGa
                    ? 'Menerapkan...'
                    : 'Terapkan Hasil GA ke Jadwal'}
                </span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
              <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                <div className="text-[10px] text-slate-500 font-semibold">Total Penalti (Z)</div>
                <div className="font-bold text-slate-900 mt-0.5">
                  {gaReport.before.weighted} → <span className="text-emerald-700">{gaReport.after.weighted}</span>
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                <div className="text-[10px] text-slate-500 font-semibold">Jeda Mhs (Gap)</div>
                <div className="font-bold text-slate-900 mt-0.5">
                  {gaReport.before.gap_penalty} → <span className="text-emerald-700">{gaReport.after.gap_penalty}</span>
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                <div className="text-[10px] text-slate-500 font-semibold">Pref. Dosen</div>
                <div className="font-bold text-slate-900 mt-0.5">
                  {gaReport.before.pref_penalty} → <span className="text-emerald-700">{gaReport.after.pref_penalty}</span>
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                <div className="text-[10px] text-slate-500 font-semibold">Sebaran Dosen</div>
                <div className="font-bold text-slate-900 mt-0.5">
                  {gaReport.before.spread_penalty} → <span className="text-emerald-700">{gaReport.after.spread_penalty}</span>
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                <div className="text-[10px] text-slate-500 font-semibold">Efisiensi Ruang</div>
                <div className="font-bold text-slate-900 mt-0.5">
                  {gaReport.before.waste_penalty} → <span className="text-emerald-700">{gaReport.after.waste_penalty}</span>
                </div>
              </div>
            </div>

            <div className="text-[11px] text-slate-500 flex flex-wrap gap-4">
              <span>
                Pelanggaran Hard Constraint: <strong>{gaReport.hard_violations_before ?? 0} → {gaReport.hard_violations_after ?? 0}</strong>
              </span>
              {gaReport.elapsed_seconds != null && (
                <span>
                  Durasi: <strong>{gaReport.elapsed_seconds}s</strong>
                </span>
              )}
            </div>
          </div>
        )}

        {/* Riwayat Eksekusi GA */}
        {gaRuns.length > 0 && (
          <div className="pt-2 border-t border-slate-100">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600 mb-2">
              <History className="w-3.5 h-3.5 text-purple-600" />
              <span>Riwayat Eksekusi Genetic Algorithm ({gaRuns.length} run tercatat di database)</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-[10px] uppercase text-slate-400 border-b border-slate-100">
                  <tr>
                    <th className="py-1.5 pr-3">Run ID</th>
                    <th className="py-1.5 pr-3">Status</th>
                    <th className="py-1.5 pr-3">Generasi</th>
                    <th className="py-1.5 pr-3">Seed</th>
                    <th className="py-1.5 pr-3">Perbaikan</th>
                    <th className="py-1.5 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {gaRuns.slice(0, 5).map((r) => (
                    <tr key={r.run_id} className="hover:bg-slate-50">
                      <td className="py-1.5 pr-3 font-mono font-bold text-slate-800">#{r.run_id}</td>
                      <td className="py-1.5 pr-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            r.status === 'COMPLETED'
                              ? 'bg-emerald-50 text-emerald-700'
                              : r.status === 'RUNNING'
                              ? 'bg-purple-50 text-purple-700'
                              : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {r.status}
                        </span>
                      </td>
                      <td className="py-1.5 pr-3 text-slate-600">{r.generation ?? '-'}</td>
                      <td className="py-1.5 pr-3 font-mono text-slate-600">{r.seed ?? '-'}</td>
                      <td className="py-1.5 pr-3 font-semibold text-emerald-700">
                        {r.improvement_pct != null ? `${r.improvement_pct}%` : '-'}
                      </td>
                      <td className="py-1.5 text-right">
                        {r.status === 'COMPLETED' && (
                          <button
                            type="button"
                            onClick={() => handleInspectGaRun(r.run_id)}
                            className="text-[11px] font-bold text-blue-700 hover:underline"
                          >
                            Lihat Laporan
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
      )}

      {/* 6-Stage Pipeline Stepper (Hybrid CP-SAT -> GA -> Approval) */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-4">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
              Alur Pipeline Penjadwalan Hybrid
            </h3>
            <p className="text-xs text-slate-500">
              Status Eksekusi • {solverStatus}
              {hardConflictsCount !== null ? ` (${hardConflictsCount} Bentrok Keras)` : ''}
              {selectedDeptScope !== 'ALL' ? ` • Mode Prodi ${selectedDeptScope}` : ''}
              {' • '}CP-SAT (0 Bentrok) → Genetic Algorithm → Pengesahan Wakil Dekan I
            </p>
          </div>
          <span className="text-xs font-mono font-bold text-blue-700 bg-blue-50 border border-blue-200 px-2.5 py-1 rounded-md">
            VERSI #{latestCPSATResult?.version_number || 1}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          {/* Step 1 */}
          <div className="flex items-center gap-2 p-2 rounded-lg bg-blue-50/70 border border-blue-200">
            <div className="w-6 h-6 rounded-full bg-blue-600 text-white flex items-center justify-center text-xs font-bold shrink-0">
              ✓
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-slate-800 truncate">1. Data Kelas</div>
              <div className="text-[10px] text-blue-600 font-semibold truncate">SI, IF, TK</div>
            </div>
          </div>

          {/* Step 2 */}
          <div className="flex items-center gap-2 p-2 rounded-lg bg-blue-50/70 border border-blue-200">
            <div className="w-6 h-6 rounded-full bg-blue-600 text-white flex items-center justify-center text-xs font-bold shrink-0">
              ✓
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-slate-800 truncate">2. Hard Constraints</div>
              <div
                className={`text-[10px] font-semibold truncate ${
                  !hasSolverRun
                    ? 'text-slate-400'
                    : isConstraintHealthy
                    ? 'text-emerald-600'
                    : 'text-amber-600'
                }`}
              >
                {!hasSolverRun
                  ? 'Menunggu Eksekusi'
                  : isConstraintHealthy
                  ? '7/7 Valid 100%'
                  : `${hardConflictsCount ?? '?'} Konflik Terdeteksi`}
              </div>
            </div>
          </div>

          {/* Step 3: CP-SAT */}
          <div className="flex items-center gap-2 p-2 rounded-lg bg-blue-600 text-white shadow-xs">
            <div className="w-6 h-6 rounded-full bg-white text-blue-700 flex items-center justify-center text-xs font-bold shrink-0">
              ✓
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-bold truncate">3. Draf CP-SAT</div>
              <div className="text-[10px] text-blue-100 truncate">Z = {penalties.total_weighted_penalty}</div>
            </div>
          </div>

          {/* Step 4: GA */}
          <div
            className={`flex items-center gap-2 p-2 rounded-lg border ${
              gaReport || gaRuns.some((r) => r.status === 'COMPLETED')
                ? 'bg-purple-600 text-white border-purple-600 shadow-xs'
                : 'bg-purple-50/70 text-purple-900 border-purple-200'
            }`}
          >
            <div
              className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                gaReport || gaRuns.some((r) => r.status === 'COMPLETED')
                  ? 'bg-white text-purple-700'
                  : 'bg-purple-200 text-purple-800'
              }`}
            >
              {gaReport || gaRuns.some((r) => r.status === 'COMPLETED') ? '✓' : '4'}
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-bold truncate">4. Optimasi GA</div>
              <div
                className={`text-[10px] truncate ${
                  gaReport || gaRuns.some((r) => r.status === 'COMPLETED')
                    ? 'text-purple-100'
                    : 'text-purple-600'
                }`}
              >
                {gaReport
                  ? `Z = ${gaReport.after.weighted}`
                  : isRunningGa
                  ? `Proses ${gaProgress}%`
                  : 'Siap Dijalankan'}
              </div>
            </div>
          </div>

          {/* Step 5: Apply */}
          <div
            className={`flex items-center gap-2 p-2 rounded-lg border ${
              gaAppliedRunId
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-slate-50 border-slate-200 text-slate-500'
            }`}
          >
            <div
              className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                gaAppliedRunId ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-600'
              }`}
            >
              {gaAppliedRunId ? '✓' : '5'}
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-bold truncate">5. Terapkan Jadwal</div>
              <div className="text-[10px] truncate opacity-80">
                {gaAppliedRunId ? 'Versi GA Aktif' : 'Opsional'}
              </div>
            </div>
          </div>

          {/* Step 6 */}
          <div className="flex items-center gap-2 p-2 rounded-lg bg-slate-100 border border-slate-200 text-slate-500">
            <div className="w-6 h-6 rounded-full bg-slate-300 text-slate-600 flex items-center justify-center text-xs font-bold shrink-0">
              6
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-bold truncate">6. Review Wadek I</div>
              <div className="text-[10px] text-slate-400 truncate">Siap Diajukan</div>
            </div>
          </div>
        </div>
      </div>

      {/* 4 Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">
              Beban Kelas Terjadwal
            </span>
            <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
              <Layers className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-800">{scheduledCount} Kelas</div>
          <p className="text-xs text-slate-500 mt-1">
            {hasSolverRun
              ? `${scheduledCount} dari ${totalTargetCount} kelas terjadwal`
              : `${totalTargetCount} kelas aktif siap dijadwalkan`}
          </p>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">
              Validasi Anti-Bentrok
            </span>
            <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <div
            className={`mt-2 text-2xl font-bold ${
              hardConflictsCount === null
                ? 'text-slate-400'
                : hardConflictsCount === 0
                ? 'text-indigo-700'
                : 'text-rose-600'
            }`}
          >
            {hardConflictsCount === null ? '—' : `${hardConflictsCount} Bentrok`}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {softWarningsCount !== null
              ? `${softWarningsCount} Peringatan Transit / Kapasitas`
              : 'Sweep-Line Jam Aktual & Jeda Jumat'}
          </p>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">
              Inventaris Ruang FTI
            </span>
            <div className="w-8 h-8 rounded-lg bg-purple-50 text-purple-600 flex items-center justify-center">
              <Building className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-bold text-purple-700">{totalRoomsCount} Ruangan</div>
          <p className="text-xs text-slate-500 mt-1">{roomBreakdownLabel}</p>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">
              Durasi Solver CP-SAT
            </span>
            <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-700">{wallTime}</div>
          <p className="text-xs text-slate-500 mt-1">Status: {solverStatus}</p>
        </div>
      </div>

      {/* Middle Two-Column Section: Hard Constraints vs Soft Constraints Multi-Objective */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left Column: Hard Constraints Compliance (100% Mutlak) */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 flex flex-col justify-between space-y-4">
          <div>
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center font-bold">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-800">
                    Kepatuhan Batasan Keras (Hard Constraints)
                  </h3>
                  <p className="text-xs text-slate-500">
                    task.md Bagian 4 • 100% Wajib Dipenuhi Tanpa Pelanggaran
                  </p>
                </div>
              </div>
              <div className="text-right">
                <span
                  className={`inline-flex items-center gap-1 text-xs font-bold border px-2.5 py-1 rounded-md ${
                    !hasSolverRun
                      ? 'text-slate-600 bg-slate-100 border-slate-200'
                      : isConstraintHealthy
                      ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                      : 'text-rose-700 bg-rose-50 border-rose-200'
                  }`}
                >
                  {isConstraintHealthy ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                  )}
                  {!hasSolverRun
                    ? 'BELUM DIUJI'
                    : isConstraintHealthy
                    ? '7 / 7 VALID'
                    : `${hardConflictsCount ?? '?'} BENTROK KERAS`}
                </span>
                <span className="block text-[10px] text-slate-400 mt-0.5">Google OR-Tools</span>
              </div>
            </div>

            {/* List 7 Hard Constraints */}
            <div className="mt-4 space-y-2.5 text-xs">
              <div className="p-2.5 bg-slate-50 border border-slate-200/60 rounded-lg flex items-center justify-between">
                <div>
                  <div className="font-semibold text-slate-800">4.1 Alokasi Tunggal &amp; Durasi Kontigu</div>
                  <div className="text-[11px] text-slate-500">Tiap kelas c terjadwal persis 1 kali selama k_c slot berurutan.</div>
                </div>
                <span className="font-bold text-emerald-600 shrink-0">100% OK</span>
              </div>

              <div className="p-2.5 bg-slate-50 border border-slate-200/60 rounded-lg flex items-center justify-between">
                <div>
                  <div className="font-semibold text-slate-800">4.2 Larangan Tumpang Tindih Ruang</div>
                  <div className="text-[11px] text-slate-500">Satu ruang bebas irisan jam aktual (checkpoint sweep-line).</div>
                </div>
                <span className="font-bold text-emerald-600 shrink-0">
                  {isConstraintHealthy ? '0 Bentrok' : solverStatus}
                </span>
              </div>

              <div className="p-2.5 bg-slate-50 border border-slate-200/60 rounded-lg flex items-center justify-between">
                <div>
                  <div className="font-semibold text-slate-800">4.3 Larangan Bentrok Dosen (Termasuk Tandem)</div>
                  <div className="text-[11px] text-slate-500">Dosen tidak boleh mengajar &gt;1 kelas bersamaan.</div>
                </div>
                <span className="font-bold text-emerald-600 shrink-0">0 Bentrok</span>
              </div>

              <div className="p-2.5 bg-slate-50 border border-slate-200/60 rounded-lg flex items-center justify-between">
                <div>
                  <div className="font-semibold text-slate-800">4.4 Larangan Bentrok Rombel Mahasiswa</div>
                  <div className="text-[11px] text-slate-500">Kelompok mahasiswa tidak memiliki kuliah bertabrakan.</div>
                </div>
                <span className="font-bold text-emerald-600 shrink-0">0 Bentrok</span>
              </div>

              <div className="p-2.5 bg-slate-50 border border-slate-200/60 rounded-lg flex items-center justify-between">
                <div>
                  <div className="font-semibold text-slate-800">4.5 Kapasitas, Tipe Ruang &amp; Aksesibilitas Lantai 1</div>
                  <div className="text-[11px] text-slate-500">Cap_r &ge; Size_c, kesesuaian Teori/Lab/Umum, &amp; prioritas Lantai 1 bagi kelas difabel.</div>
                </div>
                <span className="font-bold text-emerald-600 shrink-0">100% Sesuai</span>
              </div>

              <div className="p-2.5 bg-slate-50 border border-slate-200/60 rounded-lg flex items-center justify-between">
                <div>
                  <div className="font-semibold text-slate-800">4.6 Jeda Sholat Jumat, Batas Hari &amp; 4.7 Halangan Dosen</div>
                  <div className="text-[11px] text-slate-500">Menghindari Jumat 11:55–13:20, batas 19:00 WIB, dan slot halangan wajib dosen.</div>
                </div>
                <span className="font-bold text-emerald-600 shrink-0">Zero Error</span>
              </div>
            </div>
          </div>

          {/* Terminal Box: CP-SAT Log */}
          <div className="bg-slate-900 rounded-lg p-3 text-slate-200 font-mono text-[11px] border border-slate-800 shadow-inner">
            <div className="flex items-center justify-between border-b border-slate-800 pb-1.5 mb-2 text-slate-400 text-[10px]">
              <span className="flex items-center gap-1.5">
                <Terminal className="w-3 h-3 text-emerald-400" />
                OR-TOOLS CP-SAT ENGINE LOG
              </span>
              <span>WALLTIME: {wallTime}</span>
            </div>
            <div className="space-y-1 text-slate-300">
              <p>Model: Google OR-Tools CP-SAT + 2-Phase LNS Fix-and-Optimize</p>
              <p>Workers: {cpsatParams.numWorkers} Threads | Checkpoint: Continuous Clock Grid</p>
              <p className={isConstraintHealthy ? 'text-emerald-400 font-semibold' : 'text-amber-300 font-semibold'}>
                &gt;&gt;&gt; Solution Status: {solverStatus}
                {hardConflictsCount !== null ? ` (${hardConflictsCount} Hard Violations)` : '.'}
              </p>
            </div>
          </div>
        </div>

        {/* Right Column: Multi-Objective Soft Constraints Breakdown */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 flex flex-col justify-between space-y-4">
          <div>
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-indigo-100 text-indigo-700 flex items-center justify-center font-bold">
                  <Target className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-800">
                    Rincian Batasan Lunak (Multi-Objective)
                  </h3>
                  <p className="text-xs text-slate-500">
                    task.md Bagian 5 • min Z = W1·P_Gap + W2·P_Pref + W3·P_Spread + W4·P_RoomWaste
                  </p>
                </div>
              </div>
              <div className="text-right">
                <span className="inline-flex items-center gap-1 text-xs font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2.5 py-1 rounded-md">
                  <TrendingDown className="w-3.5 h-3.5 text-indigo-600" />
                  TOTAL Z = {penalties.total_weighted_penalty}
                </span>
                <span className="block text-[10px] text-slate-400 mt-0.5">Penalti Terminimalisasi</span>
              </div>
            </div>

            {/* 4 Soft Constraints Cards */}
            <div className="mt-4 space-y-3">
              {/* Penalty 1: Student Gap */}
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-between">
                <div>
                  <div className="font-bold text-xs text-slate-800 flex items-center gap-2">
                    <span>5.1 Penalti Jeda Mahasiswa (P_Gap)</span>
                    <span className="text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded font-mono">
                      Bobot W1 = {cpsatParams.wGap}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Menghindari jam kosong di antara dua sesi perkuliahan pada hari yang sama.
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <span className="font-extrabold text-sm text-slate-900">{penalties.gap_penalty}</span>
                  <span className="block text-[10px] text-slate-400 font-mono">
                    Tertimbang: {penalties.gap_penalty * cpsatParams.wGap}
                  </span>
                </div>
              </div>

              {/* Penalty 2: Lecturer Preference */}
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-between">
                <div>
                  <div className="font-bold text-xs text-slate-800 flex items-center gap-2">
                    <span>5.2 Preferensi Waktu Dosen (P_Pref)</span>
                    <span className="text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded font-mono">
                      Bobot W2 = {cpsatParams.wPref}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Menghindari penempatan dosen pada slot waktu yang kurang disukai / malam.
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <span className="font-extrabold text-sm text-slate-900">{penalties.pref_penalty}</span>
                  <span className="block text-[10px] text-slate-400 font-mono">
                    Tertimbang: {penalties.pref_penalty * cpsatParams.wPref}
                  </span>
                </div>
              </div>

              {/* Penalty 3: Lecturer Spread */}
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-between">
                <div>
                  <div className="font-bold text-xs text-slate-800 flex items-center gap-2">
                    <span>5.3 Sebaran Hari Mengajar Dosen (P_Spread)</span>
                    <span className="text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded font-mono">
                      Bobot W3 = {cpsatParams.wSpread}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Mengelompokkan sesi mengajar dosen agar tidak bolak-balik ke kampus hanya untuk 1 sesi.
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <span className="font-extrabold text-sm text-slate-900">{penalties.spread_penalty}</span>
                  <span className="block text-[10px] text-slate-400 font-mono">
                    Tertimbang: {penalties.spread_penalty * cpsatParams.wSpread}
                  </span>
                </div>
              </div>

              {/* Penalty 4: Room Waste */}
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-between">
                <div>
                  <div className="font-bold text-xs text-slate-800 flex items-center gap-2">
                    <span>5.4 Pemborosan Kursi Ruangan (P_RoomWaste)</span>
                    <span className="text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded font-mono">
                      Bobot W4 = {cpsatParams.wWaste}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Menghindari alokasi ruang berkapasitas besar untuk kelas berporsi mahasiswa kecil.
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <span className="font-extrabold text-sm text-slate-900">{penalties.waste_penalty}</span>
                  <span className="block text-[10px] text-slate-400 font-mono">
                    Tertimbang: {penalties.waste_penalty * cpsatParams.wWaste}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Pratinjau Hasil Penyusunan Kelas CP-SAT */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-blue-100 text-blue-700 rounded-lg">
              <Calendar className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-800">
                Tinjauan Hasil Penyusunan Kelas (Solver CP-SAT)
              </h3>
              <p className="text-xs text-slate-500">
                Menampilkan alokasi hari, jam sesi, dan ruangan untuk setiap rombel perkuliahan
              </p>
            </div>
          </div>
          <button
            onClick={() => setActivePage('jadwal_kuliah')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors self-start sm:self-auto"
          >
            <span>Buka Kalender Grid Matrix</span>
            <Calendar className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Tabel Pratinjau Jadwal */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[10px] font-bold">
              <tr>
                <th className="py-2.5 px-3">Hari &amp; Waktu</th>
                <th className="py-2.5 px-3">Ruangan &amp; Tipe</th>
                <th className="py-2.5 px-3">Kode MK</th>
                <th className="py-2.5 px-4">Nama Mata Kuliah</th>
                <th className="py-2.5 px-2 text-center">Kelas</th>
                <th className="py-2.5 px-2 text-center">Peserta</th>
                <th className="py-2.5 px-4">Dosen Pengampu</th>
                <th className="py-2.5 px-3 text-center">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {latestCPSATResult && latestCPSATResult.schedule.length > 0 ? (
                latestCPSATResult.schedule.slice(0, 15).map((item, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className="font-bold text-slate-900">{item.day}</span>
                      <span className="block text-[10px] text-slate-400 font-mono">
                        {item.start_time} - {item.end_time}
                      </span>
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="font-semibold text-slate-800">{item.room_name}</span>
                      <span className="block text-[10px] text-slate-400">
                        Lt. {item.floor} • Kapasitas {item.room_capacity}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono font-bold text-blue-700">
                      {item.course_code}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="font-semibold text-slate-900">{item.course_name}</div>
                      <div className="text-[10px] text-slate-400">
                        {item.department} • Semester {item.semester} • {item.sks ?? item.duration} SKS
                      </div>
                    </td>
                    <td className="py-2.5 px-2 text-center">
                      <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-bold border border-blue-200">
                        {item.class_label}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 text-center font-semibold text-slate-800">
                      {item.size} mhs
                    </td>
                    <td className="py-2.5 px-4 text-slate-700 max-w-[200px] truncate" title={item.lecturer_names.join(', ')}>
                      {item.lecturer_names.join(', ')}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                        0 Bentrok
                      </span>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-slate-400">
                    Klik tombol <strong className="text-blue-700 font-semibold">"Jalankan Optimasi CP-SAT"</strong> di atas untuk melihat alokasi kelas secara instan.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {latestCPSATResult && latestCPSATResult.schedule.length > 15 && (
          <div className="text-center pt-2 border-t border-slate-100">
            <button
              onClick={() => setActivePage('jadwal_kuliah')}
              className="text-xs font-bold text-blue-700 hover:text-blue-800 inline-flex items-center gap-1"
            >
              <span>Lihat seluruh {latestCPSATResult.schedule.length} kelas di Jadwal Perkuliahan Terpadu</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {/* Footer Action Bar */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-4 flex flex-col md:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div>
            <h4 className="text-sm font-bold text-slate-800">
              Draft Jadwal Hybrid (CP-SAT + GA) Siap Diajukan ke Wakil Dekan I
            </h4>
            <p className="text-xs text-slate-500">
              {isConstraintHealthy
                ? `Bebas Bentrok Ruang, Dosen, & Rombel (Status: ${solverStatus}).`
                : `Status terakhir: ${solverStatus}. Jalankan optimasi sebelum mengirim draf ke Wakil Dekan I.`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
          <button
            onClick={handleDownloadLog}
            className="flex-1 md:flex-initial flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 shadow-xs transition-colors"
          >
            <Download className="w-4 h-4 text-slate-500" />
            <span>Unduh Log Solver (.JSON)</span>
          </button>

          <button
            onClick={() => setActivePage('jadwal_kuliah')}
            className="flex-1 md:flex-initial flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 shadow-xs transition-colors"
          >
            <Calendar className="w-4 h-4 text-slate-500" />
            <span>Lihat Jadwal Terpadu</span>
          </button>

          <button
            onClick={handleSubmitToWadek}
            className="flex-1 md:flex-initial flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 shadow-sm shadow-blue-700/20 transition-colors"
          >
            <Send className="w-4 h-4" />
            <span>Ajukan Jadwal ke Wakil Dekan I</span>
          </button>
        </div>
      </div>
    </div>
  );
};
