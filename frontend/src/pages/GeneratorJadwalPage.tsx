import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import {
  apiService,
  GAParamsDTO,
  GARunReportDTO,
  GARunSummaryDTO,
} from '../services/api';
import { OptimizationComparisonCard } from '../components/OptimizationComparisonCard';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  Dna,
  Download,
  History,
  Layers,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  Send,
  Settings,
  Sliders,
  Sparkles,
  Square,
  X,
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

type WizardStep = 1 | 2 | 3;

export const GeneratorJadwalPage: React.FC = () => {
  const {
    currentUser,
    cpsatParams,
    setIsGAConfigModalOpen,
    setActivePage,
    showToast,
    runCPSATSolver,
    submitScheduleToWadek,
    latestCPSATResult,
    backendClasses,
    rooms,
    validationReport,
    activeSemesterInfo,
    fetchBackendClasses,
  } = useApp();

  const [wizardStep, setWizardStep] = useState<WizardStep>(1);
  const [isNewVersionMode, setIsNewVersionMode] = useState(false);
  const [cpSatJustSucceeded, setCpSatJustSucceeded] = useState(false);

  const [selectedDeptScope, setSelectedDeptScope] = useState<'ALL' | 'TK' | 'SI' | 'IF'>('ALL');
  const [isRunningSolver, setIsRunningSolver] = useState(false);
  const [solverProgress, setSolverProgress] = useState(0);

  // Filter pratinjau jadwal (Step 2)
  const [previewSearch, setPreviewSearch] = useState('');
  const [previewDayFilter, setPreviewDayFilter] = useState<string>('ALL');
  const [showAllPreviewRows, setShowAllPreviewRows] = useState(false);

  // Genetic Algorithm (Step 3)
  const [gaParams, setGaParams] = useState<GAParamsDTO>(DEFAULT_GA_PARAMS);
  const [showGaParamsEditor, setShowGaParamsEditor] = useState(false);
  const [autoRetryGa, setAutoRetryGa] = useState(true);
  const [isSavingGaParams, setIsSavingGaParams] = useState(false);
  const [isRunningGa, setIsRunningGa] = useState(false);
  const [isApplyingGa, setIsApplyingGa] = useState(false);
  const [activeGaRunId, setActiveGaRunId] = useState<number | null>(null);
  const [gaAttemptInfo, setGaAttemptInfo] = useState<{ current: number; max: number }>({
    current: 1,
    max: 1,
  });
  const [gaProgress, setGaProgress] = useState(0);
  const [gaGeneration, setGaGeneration] = useState(0);
  const [gaAppliedRunId, setGaAppliedRunId] = useState<number | null>(null);
  const [gaReport, setGaReport] = useState<GARunReportDTO | null>(null);
  const [gaRuns, setGaRuns] = useState<GARunSummaryDTO[]>([]);

  const gaPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const gaCancelledRef = useRef(false);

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
      // Abaikan bila backend belum siap
    }
  };

  useEffect(() => {
    void loadGaData();
    return () => {
      gaCancelledRef.current = true;
      if (gaPollRef.current) clearInterval(gaPollRef.current);
    };
  }, [actorEmail]);

  const stopGaPolling = () => {
    if (gaPollRef.current) {
      clearInterval(gaPollRef.current);
      gaPollRef.current = null;
    }
  };

  // Data ringkasan & status jadwal aktif
  const activeClasses = backendClasses.filter(
    (c) => c.requires_room && c.status_kelas !== 'DIBATALKAN'
  );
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
      : `${totalRoomsCount} Ruang Umum`;

  const hasExistingSchedule = Boolean(
    latestCPSATResult && latestCPSATResult.schedule && latestCPSATResult.schedule.length > 0
  );
  const activeVersionNumber = latestCPSATResult?.version_number || 0;
  const nextVersionNumber = activeVersionNumber + 1;
  const displayVersionLabel = isNewVersionMode
    ? `Draf Versi #${nextVersionNumber}`
    : hasExistingSchedule
    ? `Versi #${activeVersionNumber || 1}`
    : 'Belum Ada Versi';

  const scheduledCount = latestCPSATResult ? latestCPSATResult.scheduled_classes : activeClasses.length;
  const totalTargetCount = latestCPSATResult ? latestCPSATResult.total_classes : activeClasses.length;
  const unplacedClasses = latestCPSATResult?.unplaced_classes || [];
  const wallTime = latestCPSATResult ? `${latestCPSATResult.wall_time_seconds}s` : '—';
  const solverStatus = latestCPSATResult ? latestCPSATResult.status : 'BELUM DIJALANKAN';
  const solverSuccess = solverStatus === 'OPTIMAL' || solverStatus === 'FEASIBLE';
  const hardConflictsCount =
    validationReport?.summary?.hard_conflicts_count ?? (solverSuccess ? 0 : null);
  const softWarningsCount = validationReport?.summary?.soft_warnings_count ?? null;
  const isConstraintHealthy =
    solverSuccess && (hardConflictsCount === null || hardConflictsCount === 0);
  const penalties = latestCPSATResult?.penalty_breakdown || {
    gap_penalty: 0,
    pref_penalty: 0,
    spread_penalty: 0,
    waste_penalty: 0,
    total_weighted_penalty: 0,
  };

  const filteredPreviewSchedule = useMemo(() => {
    const items = latestCPSATResult?.schedule || [];
    const q = previewSearch.trim().toLowerCase();
    return items.filter((item) => {
      if (previewDayFilter !== 'ALL' && item.day.toLowerCase() !== previewDayFilter.toLowerCase()) {
        return false;
      }
      if (!q) return true;
      return (
        item.course_code.toLowerCase().includes(q) ||
        item.course_name.toLowerCase().includes(q) ||
        item.room_name.toLowerCase().includes(q) ||
        item.lecturer_names.join(' ').toLowerCase().includes(q)
      );
    });
  }, [latestCPSATResult, previewSearch, previewDayFilter]);

  const previewRows = showAllPreviewRows
    ? filteredPreviewSchedule
    : filteredPreviewSchedule.slice(0, 15);

  const handleStartNewVersion = () => {
    if (isRunningSolver || isRunningGa) return;
    setIsNewVersionMode(true);
    setCpSatJustSucceeded(false);
    setGaReport(null);
    setGaAppliedRunId(null);
    setWizardStep(1);
    showToast(
      `Siap menyusun Versi #${nextVersionNumber}. Versi sebelumnya tetap tersimpan di riwayat.`,
      'info'
    );
  };

  const handleRunCPSAT = async () => {
    setIsRunningSolver(true);
    setCpSatJustSucceeded(false);
    setSolverProgress(15);

    const progressInterval = setInterval(() => {
      setSolverProgress((p) => (p < 92 ? Math.min(92, p + 8) : p));
    }, 1200);

    try {
      const res = await runCPSATSolver({
        department: selectedDeptScope === 'ALL' ? undefined : selectedDeptScope,
      });
      clearInterval(progressInterval);
      setSolverProgress(100);
      setIsRunningSolver(false);

      if (res && (res.status === 'OPTIMAL' || res.status === 'FEASIBLE')) {
        setIsNewVersionMode(false);
        setCpSatJustSucceeded(true);
        setGaReport(null);
        setGaAppliedRunId(null);
        const unplacedCount = res.unplaced_classes?.length || 0;
        showToast(
          `Jadwal Versi #${res.version_number || nextVersionNumber} berhasil disusun: ${res.scheduled_classes} dari ${res.total_classes} kelas terjadwal.${
            unplacedCount > 0 ? ` ${unplacedCount} kelas perlu ditindaklanjuti.` : ''
          }`,
          unplacedCount > 0 ? 'warning' : 'success'
        );
      } else if (res) {
        const reason =
          res.unplaced_classes?.[0]?.reason ||
          res.diagnostics?.conflict_notes?.[0] ||
          'Jadwal belum berhasil disusun. Coba periksa data kelas dan ruang, lalu ulangi.';
        showToast(reason, 'warning');
      }
    } catch (e: any) {
      clearInterval(progressInterval);
      setIsRunningSolver(false);
      showToast(`Penyusunan jadwal gagal: ${e.message}`, 'error');
    }
  };

  const runSingleGaAttempt = (attemptParams: GAParamsDTO): Promise<GARunReportDTO | null> => {
    return new Promise(async (resolve, reject) => {
      try {
        const { run_id } = await apiService.startGAOptimize({
          params: attemptParams,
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
              setGaProgress(100);
              const report = await apiService.getGARunReport(run_id, actorEmail);
              resolve(report);
            } else if (status.status === 'FAILED') {
              stopGaPolling();
              reject(new Error(status.error || 'Terjadi kesalahan saat menyempurnakan jadwal.'));
            }
          } catch (pollErr) {
            stopGaPolling();
            reject(pollErr);
          }
        }, 800);
      } catch (err) {
        stopGaPolling();
        reject(err);
      }
    });
  };

  const handleRunGA = async () => {
    if (isRunningGa || isRunningSolver) return;
    stopGaPolling();
    gaCancelledRef.current = false;
    setIsRunningGa(true);
    setGaAppliedRunId(null);

    const maxAttempts = autoRetryGa ? 3 : 1;
    let bestReport: GARunReportDTO | null = null;

    try {
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (gaCancelledRef.current) break;
        setGaAttemptInfo({ current: attempt, max: maxAttempts });
        setGaProgress(5);
        setGaGeneration(0);

        const attemptParams: GAParamsDTO =
          attempt === 1 ? gaParams : { ...gaParams, seed: null };

        const report = await runSingleGaAttempt(attemptParams);
        if (!report) break;

        if (!bestReport || report.after.weighted < bestReport.after.weighted) {
          bestReport = report;
          setGaReport(report);
        }

        if (gaCancelledRef.current || report.improvement_pct > 0) {
          break;
        }

        if (attempt < maxAttempts) {
          showToast(
            `Percobaan ${attempt}/${maxAttempts} belum menemukan jadwal yang lebih baik. Mencoba lagi...`,
            'info'
          );
        }
      }

      await loadGaData();
      if (gaCancelledRef.current) {
        showToast('Penyempurnaan jadwal dihentikan.', 'warning');
      } else if (bestReport && bestReport.improvement_pct > 0) {
        showToast(
          `Jadwal berhasil disempurnakan, ${bestReport.improvement_pct}% lebih baik dari draf awal.`,
          'success'
        );
      } else if (bestReport) {
        showToast(
          'Draf jadwal saat ini sudah sangat baik. Belum ditemukan susunan yang lebih nyaman.',
          'info'
        );
      }
    } catch (e: any) {
      await loadGaData();
      showToast(`Penyempurnaan jadwal gagal: ${e.message}`, 'error');
    } finally {
      stopGaPolling();
      setIsRunningGa(false);
    }
  };

  const handleCancelGA = async () => {
    gaCancelledRef.current = true;
    if (!activeGaRunId) return;
    try {
      await apiService.cancelGARun(activeGaRunId, actorEmail);
      showToast('Menghentikan penyempurnaan jadwal...', 'warning');
    } catch (e: any) {
      showToast(`Gagal menghentikan penyempurnaan: ${e.message}`, 'error');
    }
  };

  const handleSaveGaParams = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (gaParams.elite_count >= gaParams.population_size) {
      showToast('Jumlah jadwal terbaik yang dipertahankan harus lebih kecil dari jumlah variasi jadwal.', 'warning');
      return;
    }
    if (gaParams.tournament_size > gaParams.population_size) {
      showToast('Jumlah pembanding tidak boleh melebihi jumlah variasi jadwal.', 'warning');
      return;
    }
    setIsSavingGaParams(true);
    try {
      const saved = await apiService.saveGAParams(gaParams, actorEmail);
      setGaParams(saved);
      setShowGaParamsEditor(false);
      showToast('Pengaturan penyempurnaan jadwal berhasil disimpan.', 'success');
    } catch (e: any) {
      showToast(`Gagal menyimpan pengaturan: ${e.message}`, 'error');
    } finally {
      setIsSavingGaParams(false);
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
        'Jadwal yang sudah disempurnakan disimpan sebagai versi jadwal baru.',
        'success'
      );
    } catch (e: any) {
      showToast(`Gagal menyimpan hasil penyempurnaan: ${e.message}`, 'error');
    } finally {
      setIsApplyingGa(false);
    }
  };

  const handleInspectGaRun = async (runId: number) => {
    try {
      const report = await apiService.getGARunReport(runId, actorEmail);
      setGaReport(report);
      showToast(`Menampilkan hasil percobaan #${runId}.`, 'info');
    } catch (e: any) {
      showToast(`Tidak dapat membuka hasil percobaan #${runId}: ${e.message}`, 'warning');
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
          batchId: `#SCH-FTI-V${latestCPSATResult.version_number || 1}`,
          academicYear:
            latestCPSATResult.semester_label ||
            (activeSemesterInfo
              ? `${activeSemesterInfo.tahun_ajaran} ${activeSemesterInfo.jenis_semester}`
              : '2026/2027 Ganjil'),
          status: latestCPSATResult.status,
          executionTimeSeconds: latestCPSATResult.wall_time_seconds,
          scheduledClasses: latestCPSATResult.scheduled_classes,
          totalClasses: latestCPSATResult.total_classes,
          penaltyBreakdown: latestCPSATResult.penalty_breakdown,
          diagnostics: latestCPSATResult.diagnostics,
        }
      : {
          batchId: '#SCH-FTI-NEW',
          academicYear: activeSemesterInfo
            ? `${activeSemesterInfo.tahun_ajaran} ${activeSemesterInfo.jenis_semester}`
            : '2026/2027 Ganjil',
          status: 'BELUM_DIJALANKAN',
          scheduledClasses: 0,
          totalClasses: activeClasses.length,
        };

    const blob = new Blob([JSON.stringify(logData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `log_penjadwalan_v${latestCPSATResult?.version_number || 1}.json`;
    a.click();
    showToast('Log penjadwalan (.JSON) berhasil diunduh.', 'success');
  };

  const canEnterPreview = hasExistingSchedule && !isNewVersionMode;
  const gaComparisonData = gaReport
    ? {
        run_id: gaReport.run_id,
        seed: gaReport.seed,
        generations_run: gaReport.generations_run,
        elapsed_seconds: gaReport.elapsed_seconds ?? 0,
        before: gaReport.before,
        after: gaReport.after,
        improvement_pct: gaReport.improvement_pct,
        moved_classes: gaReport.moved_classes,
        total_classes: gaReport.total_classes,
        hard_violations_before: gaReport.hard_violations_before ?? 0,
        hard_violations_after: gaReport.hard_violations_after ?? 0,
        fitness_history: gaReport.fitness_history,
        params: gaReport.params,
      }
    : null;

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-8">
      {/* Header & Kontrol Versi */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-end gap-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-xs">
            <span className="text-slate-500">Aktif:</span>
            <span className="font-mono font-semibold text-slate-900 tabular-nums">
              {displayVersionLabel}
            </span>
            {solverSuccess && !isNewVersionMode && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-semibold">
                <Check className="w-3 h-3" />
                Valid
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setActivePage('audit_log')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 transition-colors"
          >
            <History className="w-3.5 h-3.5 text-slate-500" />
            <span>Riwayat Versi</span>
          </button>

          <button
            type="button"
            disabled={isRunningSolver || isRunningGa}
            onClick={handleStartNewVersion}
            title="Buat draf jadwal versi baru"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 transition-all active:scale-[0.98] disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:outline-none"
          >
            <Plus className="w-4 h-4" />
            <span>Versi Baru</span>
          </button>
        </div>
      </div>

      {/* Stepper 3 Langkah yang Jelas & Terarah */}
      <nav aria-label="Tahapan penyusunan jadwal" className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {[
          {
            step: 1 as WizardStep,
            title: '1. Susun Jadwal Awal',
            desc: 'Susun jadwal otomatis tanpa bentrok',
            enabled: true,
            done: canEnterPreview,
          },
          {
            step: 2 as WizardStep,
            title: '2. Pratinjau Jadwal',
            desc: canEnterPreview
              ? `${scheduledCount} kelas • ${hardConflictsCount ?? 0} bentrok`
              : 'Menunggu jadwal disusun',
            enabled: canEnterPreview,
            done: wizardStep > 2 && canEnterPreview,
          },
          {
            step: 3 as WizardStep,
            title: '3. Sempurnakan & Ajukan',
            desc:
              gaReport && gaReport.improvement_pct > 0
                ? `Jadwal ${gaReport.improvement_pct}% lebih nyaman`
                : 'Sempurnakan jadwal (opsional)',
            enabled: canEnterPreview,
            done: gaAppliedRunId !== null,
          },
        ].map((item) => {
          const isActive = wizardStep === item.step;
          return (
            <button
              key={item.step}
              type="button"
              disabled={!item.enabled}
              onClick={() => item.enabled && setWizardStep(item.step)}
              className={`text-left p-3.5 rounded-xl border transition-all duration-150 focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:outline-none ${
                isActive
                  ? 'bg-white border-blue-600 ring-1 ring-blue-600/20 shadow-xs'
                  : item.enabled
                  ? 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/70'
                  : 'bg-slate-50 border-slate-200/70 opacity-60 cursor-not-allowed'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`text-xs font-bold ${
                    isActive ? 'text-blue-700' : 'text-slate-800'
                  }`}
                >
                  {item.title}
                </span>
                {item.done && (
                  <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                    <Check className="w-3 h-3" />
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5 truncate tabular-nums">
                {item.desc}
              </p>
            </button>
          );
        })}
      </nav>

      {/* =====================================================================
          LANGKAH 1: SUSUN JADWAL AWAL (CP-SAT)
         ===================================================================== */}
      {wizardStep === 1 && (
        <section className="bg-white rounded-xl border border-slate-200 p-6 space-y-6">
          {isNewVersionMode && (
            <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-lg bg-blue-50 border border-blue-200 text-xs text-blue-900">
              <div className="flex items-center gap-2.5">
                <Plus className="w-4 h-4 text-blue-700 shrink-0" />
                <span>
                  Mode penyusunan <strong>Versi #{nextVersionNumber}</strong> aktif. Menjalankan penyusunan akan membuat versi baru tanpa menghapus riwayat versi sebelumnya.
                </span>
              </div>
              {hasExistingSchedule && (
                <button
                  type="button"
                  onClick={() => setIsNewVersionMode(false)}
                  className="text-blue-700 font-semibold hover:underline shrink-0"
                >
                  Batal
                </button>
              )}
            </div>
          )}

          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Susun Jadwal Awal
              </h3>
              <p className="text-xs text-slate-500 mt-1 max-w-2xl leading-relaxed">
                Sistem menempatkan semua kelas ke ruang dan jam kuliah secara otomatis, tanpa bentrok ruang, dosen, maupun kelas mahasiswa, dan tidak memakai waktu Sholat Jumat.
              </p>
            </div>

            {/* Pemilih Cakupan Departemen */}
            <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200 self-start">
              {(['ALL', 'TK', 'SI', 'IF'] as const).map((scope) => (
                <button
                  key={scope}
                  type="button"
                  onClick={() => setSelectedDeptScope(scope)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors tabular-nums ${
                    selectedDeptScope === scope
                      ? 'bg-white text-blue-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {scope === 'ALL'
                    ? `Semua (${scopeCounts.ALL})`
                    : `${scope} (${scopeCounts[scope]})`}
                </button>
              ))}
            </div>
          </div>

          {/* Info Ringkas Target Data */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200/80">
              <div className="text-[11px] font-medium text-slate-500">Target Kelas</div>
              <div className="text-lg font-bold text-slate-900 mt-0.5 tabular-nums">
                {scopeCounts[selectedDeptScope]} Kelas
              </div>
            </div>
            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200/80">
              <div className="text-[11px] font-medium text-slate-500">Ruang Tersedia</div>
              <div className="text-lg font-bold text-slate-900 mt-0.5 tabular-nums">
                {totalRoomsCount} Ruangan
              </div>
              <div className="text-[11px] text-slate-500">{roomBreakdownLabel}</div>
            </div>
            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200/80">
              <div className="text-[11px] font-medium text-slate-500">Batas Waktu Penyusunan</div>
              <div className="text-lg font-bold text-slate-900 mt-0.5 tabular-nums">
                {cpsatParams.timeoutSeconds} Detik
              </div>
            </div>
          </div>

          {/* Progress Saat CP-SAT Berjalan */}
          {isRunningSolver && (
            <div className="p-4 rounded-xl bg-blue-50/70 border border-blue-200 space-y-2.5">
              <div className="flex items-center justify-between text-xs font-semibold text-blue-900">
                <span className="flex items-center gap-2">
                  <RotateCw className="w-4 h-4 animate-spin text-blue-700" />
                  Menyusun jadwal bebas bentrok untuk {scopeCounts[selectedDeptScope]} kelas...
                </span>
                <span className="font-mono tabular-nums">{solverProgress}%</span>
              </div>
              <div className="w-full h-2 bg-blue-200/70 rounded-full overflow-hidden">
                <div
                  className="h-full bg-blue-700 rounded-full transition-all duration-500"
                  style={{ width: `${solverProgress}%` }}
                />
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1">
                <div className="h-2.5 rounded bg-blue-200/50 animate-pulse" />
                <div className="h-2.5 rounded bg-blue-200/50 animate-pulse" />
                <div className="h-2.5 rounded bg-blue-200/50 animate-pulse" />
              </div>
            </div>
          )}

          {/* Tombol Aksi Langkah 1 */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setIsGAConfigModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-all active:scale-[0.98]"
            >
              <Settings className="w-4 h-4 text-slate-500" />
              <span>Atur Preferensi Jadwal</span>
            </button>

            <button
              type="button"
              disabled={isRunningSolver || isRunningGa}
              onClick={handleRunCPSAT}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-all active:scale-[0.98] disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:outline-none"
            >
              <RotateCw className={`w-4 h-4 ${isRunningSolver ? 'animate-spin' : ''}`} />
              <span>
                {isRunningSolver
                  ? 'Sedang Menyusun Jadwal...'
                  : hasExistingSchedule && !isNewVersionMode
                  ? 'Susun Ulang Jadwal Awal'
                  : 'Susun Jadwal Awal'}
              </span>
            </button>
          </div>

          {/* Banner Sukses + Tombol Next ke Pratinjau Jadwal */}
          {!isRunningSolver && canEnterPreview && solverSuccess && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-all">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0 mt-0.5">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-emerald-950">
                    {cpSatJustSucceeded
                      ? 'Jadwal awal berhasil disusun tanpa bentrok'
                      : `Jadwal ${displayVersionLabel} siap ditinjau`}
                  </h4>
                  <p className="text-xs text-emerald-800 mt-0.5 tabular-nums">
                    {scheduledCount} dari {totalTargetCount} kelas terjadwal •{' '}
                    {hardConflictsCount ?? 0} bentrok
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleDownloadLog}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-900 bg-white border border-emerald-300 rounded-lg hover:bg-emerald-50 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Unduh Laporan</span>
                </button>
                <button
                  type="button"
                  onClick={() => setWizardStep(2)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-all active:scale-[0.98]"
                >
                  <span>Selanjutnya: Lihat Pratinjau Jadwal</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Kelas yang belum mendapat ruang/waktu beserta alasannya */}
          {!isRunningSolver && canEnterPreview && unplacedClasses.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <h4 className="text-sm font-bold text-amber-950">
                    {unplacedClasses.length} kelas belum terjadwal
                  </h4>
                  <p className="text-xs text-amber-900 mt-0.5">
                    Kelas lain tetap tersusun. Sesuaikan data ruang atau kelas berikut, lalu susun ulang jadwal.
                  </p>
                  <ul className="mt-3 max-h-60 overflow-y-auto divide-y divide-amber-200/70">
                    {unplacedClasses.map((c) => (
                      <li key={c.class_id} className="py-2 text-xs text-amber-950">
                        <span className="font-semibold">
                          {c.course_name} ({c.class_label})
                        </span>
                        <span className="text-amber-800">
                          {' '}
                          • {c.course_code} • {c.department} • {c.size} mahasiswa
                        </span>
                        <div className="text-amber-900 mt-0.5">{c.reason}</div>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* =====================================================================
          LANGKAH 2: PRATINJAU & EVALUASI JADWAL
         ===================================================================== */}
      {wizardStep === 2 && canEnterPreview && (
        <section className="space-y-5">
          {/* 4 Kartu Metrik Ringkas */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Kelas Terjadwal</div>
              <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                {scheduledCount} / {totalTargetCount}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                Disusun dalam {wallTime}
              </div>
            </div>

            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Jadwal Bentrok</div>
              <div
                className={`text-2xl font-bold mt-1 tabular-nums ${
                  isConstraintHealthy ? 'text-emerald-700' : 'text-rose-600'
                }`}
              >
                {hardConflictsCount ?? 0} Bentrok
              </div>
              <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                {softWarningsCount !== null
                  ? `${softWarningsCount} catatan perpindahan ruang/kapasitas`
                  : 'Tidak ada bentrok ruang, dosen & kelas'}
              </div>
            </div>

            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Ruang Dipakai</div>
              <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                {totalRoomsCount} Ruang
              </div>
              <div className="text-[11px] text-slate-500 mt-1">{roomBreakdownLabel}</div>
            </div>

            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Skor Ketidaksesuaian</div>
              <div className="text-2xl font-bold text-blue-700 mt-1 tabular-nums">
                {penalties.total_weighted_penalty}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                Semakin kecil, jadwal semakin nyaman
              </div>
            </div>
          </div>

          {/* Tabel Pratinjau Jadwal + Pencarian Cepat */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Pratinjau Hasil Penyusunan Jadwal ({displayVersionLabel})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Periksa hari, jam kuliah, ruangan, dan dosen sebelum menyempurnakan atau mengajukan jadwal.
                </p>
              </div>

              <button
                type="button"
                onClick={() => setActivePage('jadwal_kuliah')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors self-start"
              >
                <Calendar className="w-3.5 h-3.5" />
                <span>Lihat Kalender Lengkap</span>
              </button>
            </div>

            {/* Filter Toolbar */}
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={previewSearch}
                  onChange={(e) => setPreviewSearch(e.target.value)}
                  placeholder="Cari kode MK, nama mata kuliah, dosen, atau ruang..."
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <select
                value={previewDayFilter}
                onChange={(e) => setPreviewDayFilter(e.target.value)}
                className="px-3 py-2 text-xs font-medium text-slate-700 rounded-lg border border-slate-200 bg-white focus:border-blue-600 focus:outline-none"
              >
                <option value="ALL">Semua Hari</option>
                <option value="Senin">Senin</option>
                <option value="Selasa">Selasa</option>
                <option value="Rabu">Rabu</option>
                <option value="Kamis">Kamis</option>
                <option value="Jumat">Jumat</option>
              </select>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-y border-slate-200 text-slate-500 uppercase tracking-wider text-[10px] font-semibold">
                  <tr>
                    <th className="py-2.5 px-3">Hari &amp; Waktu</th>
                    <th className="py-2.5 px-3">Ruangan</th>
                    <th className="py-2.5 px-3">Kode</th>
                    <th className="py-2.5 px-4">Mata Kuliah</th>
                    <th className="py-2.5 px-2 text-center">Kelas</th>
                    <th className="py-2.5 px-2 text-center">Peserta</th>
                    <th className="py-2.5 px-4">Dosen Pengampu</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {previewRows.length > 0 ? (
                    previewRows.map((item, idx) => (
                      <tr key={`${item.class_id}-${idx}`} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span className="font-semibold text-slate-900">{item.day}</span>
                          <span className="block text-[11px] text-slate-500 font-mono tabular-nums">
                            {item.start_time}–{item.end_time}
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="font-semibold text-slate-800">{item.room_name}</span>
                          <span className="block text-[10px] text-slate-500 tabular-nums">
                            Lt. {item.floor} • Kap. {item.room_capacity}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono font-semibold text-blue-700">
                          {item.course_code}
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="font-semibold text-slate-900">{item.course_name}</div>
                          <div className="text-[10px] text-slate-500 tabular-nums">
                            {item.department} • Sem. {item.semester} • {item.sks ?? item.duration} SKS
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-center">
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-semibold border border-slate-200">
                            {item.class_label}
                          </span>
                        </td>
                        <td className="py-2.5 px-2 text-center font-medium text-slate-700 tabular-nums">
                          {item.size}
                        </td>
                        <td
                          className="py-2.5 px-4 text-slate-700 max-w-[220px] truncate"
                          title={item.lecturer_names.join(', ')}
                        >
                          {item.lecturer_names.join(', ')}
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-400">
                        Tidak ada kelas yang cocok dengan filter pencarian.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {filteredPreviewSchedule.length > 15 && (
              <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
                <span className="text-slate-500 tabular-nums">
                  Menampilkan {previewRows.length} dari {filteredPreviewSchedule.length} kelas
                </span>
                <button
                  type="button"
                  onClick={() => setShowAllPreviewRows((v) => !v)}
                  className="font-semibold text-blue-700 hover:underline"
                >
                  {showAllPreviewRows ? 'Tampilkan ringkas (15)' : 'Tampilkan semua di sini'}
                </button>
              </div>
            )}
          </div>

          {/* Kartu Pilihan Langkah Selanjutnya */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                <Sparkles className="w-4 h-4" />
              </div>
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  Ingin membuat jadwal ini lebih nyaman?
                </h4>
                <p className="text-xs text-slate-500 mt-0.5 max-w-xl">
                  Sistem bisa menyempurnakan jadwal agar jam kosong mahasiswa berkurang dan ruang dipakai sesuai kapasitas. Anda juga bisa langsung mengajukan jadwal ini ke Wakil Dekan I.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setWizardStep(1)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Kembali</span>
              </button>

              <button
                type="button"
                onClick={handleSubmitToWadek}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
              >
                <Send className="w-3.5 h-3.5 text-slate-500" />
                <span>Ajukan ke Wadek I</span>
              </button>

              <button
                type="button"
                onClick={() => setWizardStep(3)}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-all active:scale-[0.98]"
              >
                <span>Lanjut: Sempurnakan Jadwal</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </section>
      )}

      {/* =====================================================================
          LANGKAH 3: OPTIMASI OTOMATIS (GENETIC ALGORITHM) & AJUKAN
         ===================================================================== */}
      {wizardStep === 3 && canEnterPreview && (
        <section className="space-y-5">
          {/* Panel Jalankan GA */}
          <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-100 pb-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                  <Dna className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Sempurnakan Jadwal
                  </h3>
                  <p className="text-xs text-slate-500 mt-1 max-w-2xl leading-relaxed">
                    Sistem mencoba menggeser jadwal agar lebih nyaman bagi dosen dan mahasiswa, tanpa menimbulkan bentrok baru. Skor ketidaksesuaian draf saat ini: {penalties.total_weighted_penalty}.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowGaParamsEditor(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
                >
                  <Sliders className="w-3.5 h-3.5 text-slate-500" />
                  <span>Pengaturan Lanjutan</span>
                </button>

                {isRunningGa ? (
                  <button
                    type="button"
                    onClick={handleCancelGA}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg transition-colors"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>Hentikan ({gaProgress}%)</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isRunningSolver}
                    onClick={handleRunGA}
                    className="inline-flex items-center gap-2 px-5 py-2 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-all active:scale-[0.98] disabled:opacity-50"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>Mulai Sempurnakan</span>
                  </button>
                )}
              </div>
            </div>

            {/* Opsi Auto-Retry sampai dapat hasil lebih baik */}
            <label className="flex items-start gap-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200/80 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoRetryGa}
                disabled={isRunningGa}
                onChange={(e) => setAutoRetryGa(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
              />
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  Ulangi otomatis sampai menemukan jadwal lebih baik (maks. 3 kali)
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Jika percobaan pertama belum menemukan jadwal yang lebih nyaman, sistem akan mencoba lagi dan berhenti begitu menemukannya.
                </p>
              </div>
            </label>

            {/* Live Progress GA */}
            {isRunningGa && (
              <div className="p-4 rounded-xl bg-blue-50/70 border border-blue-200 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-blue-950">
                  <span className="tabular-nums">
                    Percobaan {gaAttemptInfo.current} dari {gaAttemptInfo.max} • Sedang menyempurnakan jadwal...
                  </span>
                  <span className="font-mono tabular-nums">{gaProgress}%</span>
                </div>
                <div className="w-full h-2 bg-blue-200/70 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-700 rounded-full transition-all duration-300"
                    style={{ width: `${gaProgress}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Hasil Perbandingan & Penerapan Hasil GA */}
          {gaReport && (
            <div className="space-y-4">
              {gaReport.improvement_pct > 0 ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                    <div>
                      <h4 className="text-sm font-bold text-emerald-950">
                        Ditemukan jadwal yang lebih nyaman ({gaReport.improvement_pct}% lebih baik)
                      </h4>
                      <p className="text-xs text-emerald-800 mt-0.5 tabular-nums">
                        Skor ketidaksesuaian turun dari {gaReport.before.weighted} menjadi{' '}
                        <strong>{gaReport.after.weighted}</strong>, tanpa bentrok baru.
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={isApplyingGa || gaAppliedRunId === gaReport.run_id}
                    onClick={handleApplyGA}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-all active:scale-[0.98] disabled:opacity-50 shrink-0"
                  >
                    <Check className="w-4 h-4" />
                    <span>
                      {gaAppliedRunId === gaReport.run_id
                        ? 'Sudah Diterapkan ke Jadwal'
                        : isApplyingGa
                        ? 'Menyimpan Versi Baru...'
                        : 'Gunakan Jadwal Ini'}
                    </span>
                  </button>
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex items-start gap-3">
                  <AlertCircle className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">
                      Draf jadwal saat ini sudah sangat baik
                    </h4>
                    <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                      Belum ditemukan susunan yang lebih nyaman dari draf saat ini. Anda bisa mencoba lagi atau langsung mengajukan jadwal ini.
                    </p>
                  </div>
                </div>
              )}

              {gaComparisonData && (
                <OptimizationComparisonCard comparison={gaComparisonData} audience="admin" />
              )}
            </div>
          )}

          {/* Riwayat Run GA */}
          {gaRuns.length > 0 && (
            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                  <History className="w-4 h-4 text-slate-500" />
                  <span>Riwayat Percobaan ({gaRuns.length})</span>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-[10px] uppercase text-slate-400 border-b border-slate-100">
                    <tr>
                      <th className="py-2 pr-3">Percobaan</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3">Lebih Baik</th>
                      <th className="py-2 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {gaRuns.slice(0, 6).map((r) => (
                      <tr key={r.run_id} className="hover:bg-slate-50">
                        <td className="py-2 pr-3 font-mono font-semibold text-slate-800 tabular-nums">
                          #{r.run_id}
                        </td>
                        <td className="py-2 pr-3">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                              r.status === 'COMPLETED'
                                ? 'bg-emerald-50 text-emerald-700'
                                : r.status === 'RUNNING'
                                ? 'bg-blue-50 text-blue-700'
                                : 'bg-rose-50 text-rose-700'
                            }`}
                          >
                            {r.status === 'COMPLETED' ? 'Selesai' : r.status === 'RUNNING' ? 'Berjalan' : r.status === 'CANCELLED' ? 'Dihentikan' : 'Gagal'}
                          </span>
                        </td>
                        <td className="py-2 pr-3 font-semibold text-emerald-700 tabular-nums">
                          {r.improvement_pct != null ? `${r.improvement_pct}%` : '-'}
                        </td>
                        <td className="py-2 text-right">
                          {r.status === 'COMPLETED' && (
                            <button
                              type="button"
                              onClick={() => handleInspectGaRun(r.run_id)}
                              className="text-[11px] font-semibold text-blue-700 hover:underline"
                            >
                              Lihat Detail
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

          {/* Action Bar Final */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setWizardStep(2)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors self-start sm:self-auto"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Kembali ke Pratinjau</span>
            </button>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleDownloadLog}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-slate-500" />
                <span>Unduh Laporan</span>
              </button>

              <button
                type="button"
                onClick={() => setActivePage('jadwal_kuliah')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
              >
                <Calendar className="w-3.5 h-3.5 text-slate-500" />
                <span>Lihat Kalender</span>
              </button>

              <button
                type="button"
                onClick={handleSubmitToWadek}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-all active:scale-[0.98]"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Ajukan Jadwal ke Wakil Dekan I</span>
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Modal Pengaturan Parameter GA */}
      {showGaParamsEditor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-xl max-w-xl w-full border border-slate-200 overflow-hidden">
            <div className="bg-slate-900 text-white px-6 py-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-blue-600/30 rounded-lg text-blue-300">
                  <Dna className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-base">Pengaturan Lanjutan Penyempurnaan Jadwal</h3>
                  <p className="text-xs text-slate-300">
                    Biasanya tidak perlu diubah. Gunakan nilai standar bila ragu.
                  </p>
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

            <form onSubmit={handleSaveGaParams} className="p-6 space-y-4">
              <div>
                <h4 className="text-xs font-bold text-slate-900 mb-2 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-blue-600" />
                  Seberapa Banyak Sistem Mencoba
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Jumlah Variasi Jadwal
                    </label>
                    <input
                      type="number"
                      min={4}
                      max={500}
                      value={gaParams.population_size}
                      onChange={(e) =>
                        setGaParams({
                          ...gaParams,
                          population_size: parseInt(e.target.value) || 4,
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm tabular-nums focus:border-blue-600 focus:outline-none"
                    />
                    <p className="text-[10px] text-slate-500 mt-0.5">
                      Jumlah susunan jadwal yang dibandingkan sekaligus. Standar: 40
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Jumlah Putaran
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={5000}
                      value={gaParams.generations}
                      onChange={(e) =>
                        setGaParams({
                          ...gaParams,
                          generations: parseInt(e.target.value) || 1,
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm tabular-nums focus:border-blue-600 focus:outline-none"
                    />
                    <p className="text-[10px] text-slate-500 mt-0.5">
                      Makin banyak, makin lama tapi bisa lebih baik. Standar: 80
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Tingkat Penggabungan Jadwal
                    </label>
                    <input
                      type="number"
                      step="0.05"
                      min={0}
                      max={1}
                      value={gaParams.crossover_rate}
                      onChange={(e) =>
                        setGaParams({
                          ...gaParams,
                          crossover_rate: parseFloat(e.target.value) || 0,
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm tabular-nums focus:border-blue-600 focus:outline-none"
                    />
                    <p className="text-[10px] text-slate-500 mt-0.5">Peluang dua jadwal bagus digabung. Standar: 0.85 (0 – 1)</p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Tingkat Perubahan Acak
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      max={1}
                      value={gaParams.mutation_rate}
                      onChange={(e) =>
                        setGaParams({
                          ...gaParams,
                          mutation_rate: parseFloat(e.target.value) || 0,
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm tabular-nums focus:border-blue-600 focus:outline-none"
                    />
                    <p className="text-[10px] text-slate-500 mt-0.5">Peluang jadwal digeser secara acak. Standar: 0.03 (0 – 1)</p>
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100">
                <h4 className="text-xs font-bold text-slate-900 mb-2 flex items-center gap-1.5">
                  <Sliders className="w-3.5 h-3.5 text-blue-600" />
                  Pemilihan &amp; Kapan Berhenti
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Jumlah Pembanding
                    </label>
                    <input
                      type="number"
                      min={2}
                      max={20}
                      value={gaParams.tournament_size}
                      onChange={(e) =>
                        setGaParams({
                          ...gaParams,
                          tournament_size: parseInt(e.target.value) || 2,
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm tabular-nums focus:border-blue-600 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Jadwal Terbaik yang Dipertahankan
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      value={gaParams.elite_count}
                      onChange={(e) =>
                        setGaParams({
                          ...gaParams,
                          elite_count: parseInt(e.target.value) || 0,
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm tabular-nums focus:border-blue-600 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Berhenti Jika Tidak Ada Kemajuan Setelah (Putaran)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={1000}
                      value={gaParams.stagnation_limit}
                      onChange={(e) =>
                        setGaParams({
                          ...gaParams,
                          stagnation_limit: parseInt(e.target.value) || 1,
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm tabular-nums focus:border-blue-600 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Kode Percobaan (Opsional)
                    </label>
                    <input
                      type="number"
                      min={0}
                      placeholder="Kosongkan untuk acak"
                      value={gaParams.seed ?? ''}
                      onChange={(e) =>
                        setGaParams({
                          ...gaParams,
                          seed: e.target.value === '' ? null : parseInt(e.target.value),
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm tabular-nums focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {gaParams.elite_count >= gaParams.population_size && (
                <div className="flex items-center gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Jadwal terbaik yang dipertahankan harus lebih sedikit dari jumlah variasi jadwal.</span>
                </div>
              )}

              <div className="pt-4 border-t border-slate-100 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setGaParams({ ...DEFAULT_GA_PARAMS })}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Reset Standar</span>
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
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 transition-colors disabled:opacity-50"
                  >
                    <Check className="w-4 h-4" />
                    <span>{isSavingGaParams ? 'Menyimpan...' : 'Simpan Pengaturan'}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
