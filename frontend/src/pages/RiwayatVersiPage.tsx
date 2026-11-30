import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import {
  apiService,
  ScheduleVersionSummary,
  SolverResultResponse,
} from '../services/api';
import {
  Calendar,
  Check,
  Clock,
  Cpu,
  Dna,
  Eye,
  History,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react';

export const RiwayatVersiPage: React.FC = () => {
  const {
    latestCPSATResult,
    loadScheduleVersion,
    setActivePage,
    auditLogs,
    showToast,
  } = useApp();

  const [activeTab, setActiveTab] = useState<'versions' | 'audit'>('versions');
  const [versions, setVersions] = useState<ScheduleVersionSummary[]>([]);
  const [isLoadingVersions, setIsLoadingVersions] = useState(true);

  // Detail preview untuk versi yang diklik dari daftar
  const [selectedVersionId, setSelectedVersionId] = useState<number | null>(null);
  const [inspectedDetail, setInspectedDetail] = useState<SolverResultResponse | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [isActivatingId, setIsActivatingId] = useState<number | null>(null);
  const [detailSearch, setDetailSearch] = useState('');

  const fetchVersions = async () => {
    setIsLoadingVersions(true);
    try {
      const list = await apiService.getScheduleVersions(50);
      setVersions(list);
      if (list.length > 0 && selectedVersionId === null) {
        const defaultId = latestCPSATResult?.version_id || list[0].version_id;
        setSelectedVersionId(defaultId);
        void inspectVersion(defaultId);
      }
    } catch (err: any) {
      showToast(`Gagal memuat daftar versi: ${err.message}`, 'error');
    } finally {
      setIsLoadingVersions(false);
    }
  };

  const inspectVersion = async (versionId: number) => {
    setSelectedVersionId(versionId);
    setIsLoadingDetail(true);
    try {
      const detail = await apiService.getScheduleVersionDetail(versionId);
      setInspectedDetail(detail);
    } catch (err: any) {
      setInspectedDetail(null);
      showToast(`Gagal memuat detail Versi #${versionId}: ${err.message}`, 'error');
    } finally {
      setIsLoadingDetail(false);
    }
  };

  useEffect(() => {
    void fetchVersions();
  }, []);

  const handleOpenInWorkspace = async (versionId: number, targetPage: 'jadwal_kuliah' | 'generator_jadwal') => {
    setIsActivatingId(versionId);
    const ok = await loadScheduleVersion(versionId);
    setIsActivatingId(null);
    if (ok) {
      setActivePage(targetPage);
    }
  };

  const filteredDetailRows = useMemo(() => {
    const items = inspectedDetail?.schedule || [];
    const q = detailSearch.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.course_code.toLowerCase().includes(q) ||
        item.course_name.toLowerCase().includes(q) ||
        item.room_name.toLowerCase().includes(q) ||
        item.lecturer_names.join(' ').toLowerCase().includes(q) ||
        item.day.toLowerCase().includes(q)
    );
  }, [inspectedDetail, detailSearch]);

  const lowestPenalty = useMemo(() => {
    const nums = versions
      .map((v) => v.total_penalty)
      .filter((n): n is number => typeof n === 'number' && n >= 0);
    return nums.length > 0 ? Math.min(...nums) : null;
  }, [versions]);

  const approvalBadgeClass = (status: string) => {
    if (status === 'Disetujui' || status === 'Resmi') {
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    }
    if (status === 'Revisi') {
      return 'bg-rose-50 text-rose-800 border-rose-200';
    }
    return 'bg-slate-100 text-slate-700 border-slate-200';
  };

  const formatTimestamp = (iso?: string | null) => {
    if (!iso) return '—';
    try {
      const dt = new Date(iso);
      return dt.toLocaleString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return iso;
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">
            Riwayat Versi Jadwal &amp; Log Sistem
          </h2>
          <p className="text-sm text-slate-500 mt-1 max-w-2xl">
            Buka kembali versi jadwal yang pernah disusun, bandingkan skor penaltinya, atau muat versi lama ke kalender dan generator.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => void fetchVersions()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingVersions ? 'animate-spin' : ''}`} />
            <span>Muat Ulang</span>
          </button>

          <button
            type="button"
            onClick={() => setActivePage('generator_jadwal')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 transition-all active:scale-[0.98]"
          >
            <Plus className="w-4 h-4" />
            <span>Susun Versi Baru</span>
          </button>
        </div>
      </div>

      {/* Tab Navigasi */}
      <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200">
        <button
          type="button"
          onClick={() => setActiveTab('versions')}
          className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors tabular-nums ${
            activeTab === 'versions'
              ? 'bg-white text-blue-700 shadow-2xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Daftar Versi Jadwal ({versions.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('audit')}
          className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors tabular-nums ${
            activeTab === 'audit'
              ? 'bg-white text-blue-700 shadow-2xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Log Aktivitas ({auditLogs.length})
        </button>
      </div>

      {/* TAB 1: DAFTAR VERSI JADWAL & PRATINJAU */}
      {activeTab === 'versions' && (
        <div className="space-y-6">
          {/* Tabel Versi */}
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            {isLoadingVersions ? (
              <div className="p-6 space-y-3">
                <div className="h-4 w-48 bg-slate-100 rounded animate-pulse" />
                <div className="h-10 bg-slate-100 rounded animate-pulse" />
                <div className="h-10 bg-slate-100 rounded animate-pulse" />
              </div>
            ) : versions.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <History className="w-8 h-8 text-slate-300 mx-auto" />
                <div className="text-sm font-semibold text-slate-800">
                  Belum ada versi jadwal tersimpan
                </div>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Silakan susun jadwal awal terlebih dahulu di menu Buat Jadwal Otomatis.
                </p>
                <button
                  type="button"
                  onClick={() => setActivePage('generator_jadwal')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold text-white bg-blue-700 hover:bg-blue-800"
                >
                  <Plus className="w-4 h-4" />
                  <span>Buat Jadwal Pertama</span>
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[10px] font-semibold">
                    <tr>
                      <th className="py-3 px-4">Versi</th>
                      <th className="py-3 px-3">Metode</th>
                      <th className="py-3 px-3">Kelas</th>
                      <th className="py-3 px-3">Penalti (Z)</th>
                      <th className="py-3 px-3">Status Persetujuan</th>
                      <th className="py-3 px-3">Waktu Dibuat</th>
                      <th className="py-3 px-4 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {versions.map((v, idx) => {
                      const isCurrentLoaded = latestCPSATResult?.version_id === v.version_id;
                      const isSelected = selectedVersionId === v.version_id;
                      const isBestPenalty =
                        lowestPenalty !== null && v.total_penalty === lowestPenalty;
                      const isGA = v.algorithm?.toUpperCase().includes('GENETIC');

                      return (
                        <tr
                          key={v.version_id}
                          onClick={() => void inspectVersion(v.version_id)}
                          className={`cursor-pointer transition-colors ${
                            isSelected ? 'bg-blue-50/50' : 'hover:bg-slate-50/80'
                          }`}
                        >
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold text-slate-900 tabular-nums">
                                Versi #{v.version_number}
                              </span>
                              {idx === 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 text-[10px] font-semibold">
                                  Terbaru
                                </span>
                              )}
                              {isCurrentLoaded && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-semibold">
                                  <Check className="w-2.5 h-2.5" />
                                  Aktif
                                </span>
                              )}
                            </div>
                            <span className="text-[10px] text-slate-500">
                              {v.semester_label}
                            </span>
                          </td>

                          <td className="py-3 px-3">
                            <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                              {isGA ? (
                                <Dna className="w-3.5 h-3.5 text-blue-700" />
                              ) : (
                                <Cpu className="w-3.5 h-3.5 text-slate-500" />
                              )}
                              <span>{isGA ? 'Genetic Algorithm' : 'CP-SAT'}</span>
                            </span>
                            <span className="block text-[10px] text-slate-500 tabular-nums">
                              {v.solver_status}
                              {v.duration_seconds != null ? ` • ${v.duration_seconds}s` : ''}
                            </span>
                          </td>

                          <td className="py-3 px-3 font-semibold text-slate-800 tabular-nums">
                            {v.scheduled_classes} kelas
                          </td>

                          <td className="py-3 px-3 font-mono font-bold tabular-nums">
                            {v.total_penalty != null ? (
                              <span className={isBestPenalty ? 'text-emerald-700' : 'text-slate-900'}>
                                {v.total_penalty}
                                {isBestPenalty && versions.length > 1 && (
                                  <span className="ml-1.5 font-sans text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                                    Terbaik
                                  </span>
                                )}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>

                          <td className="py-3 px-3">
                            <span
                              className={`inline-flex px-2 py-0.5 rounded border text-[10px] font-semibold ${approvalBadgeClass(
                                v.approval_status
                              )}`}
                            >
                              {v.approval_status}
                            </span>
                          </td>

                          <td className="py-3 px-3 text-slate-600">
                            <div className="tabular-nums">{formatTimestamp(v.created_at)}</div>
                            <div className="text-[10px] text-slate-400">
                              oleh {v.creator_name || 'Admin'}
                            </div>
                          </td>

                          <td
                            className="py-3 px-4 text-right whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void inspectVersion(v.version_id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50"
                              >
                                <Eye className="w-3 h-3" />
                                <span>Tinjau</span>
                              </button>

                              <button
                                type="button"
                                disabled={isActivatingId === v.version_id}
                                onClick={() => void handleOpenInWorkspace(v.version_id, 'jadwal_kuliah')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50"
                              >
                                <Calendar className="w-3 h-3" />
                                <span>
                                  {isActivatingId === v.version_id ? 'Memuat...' : 'Buka Kalender'}
                                </span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Panel Detail Pratinjau Versi Terpilih */}
          {selectedVersionId !== null && (
            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
              {isLoadingDetail ? (
                <div className="space-y-3 py-4">
                  <div className="h-5 w-60 bg-slate-100 rounded animate-pulse" />
                  <div className="h-32 bg-slate-100 rounded animate-pulse" />
                </div>
              ) : inspectedDetail ? (
                <>
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                    <div>
                      <h3 className="text-base font-bold text-slate-900 tabular-nums">
                        Pratinjau Jadwal Versi #{inspectedDetail.version_number}
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                        {inspectedDetail.scheduled_classes} kelas terjadwal • Skor Penalti Z ={' '}
                        {inspectedDetail.penalty_breakdown.total_weighted_penalty} • Status:{' '}
                        {inspectedDetail.approval_status || inspectedDetail.status}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={isActivatingId === selectedVersionId}
                        onClick={() =>
                          void handleOpenInWorkspace(selectedVersionId, 'generator_jadwal')
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50"
                      >
                        <Cpu className="w-3.5 h-3.5 text-slate-500" />
                        <span>Muat ke Generator / Optimasi</span>
                      </button>

                      <button
                        type="button"
                        disabled={isActivatingId === selectedVersionId}
                        onClick={() =>
                          void handleOpenInWorkspace(selectedVersionId, 'jadwal_kuliah')
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50"
                      >
                        <Calendar className="w-3.5 h-3.5" />
                        <span>Aktifkan &amp; Buka Kalender</span>
                      </button>
                    </div>
                  </div>

                  {/* Pencarian Kelas dalam Versi */}
                  <div className="relative max-w-md">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={detailSearch}
                      onChange={(e) => setDetailSearch(e.target.value)}
                      placeholder="Cari mata kuliah, hari, ruang, atau dosen di versi ini..."
                      className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 focus:border-blue-600 focus:outline-none"
                    />
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-y border-slate-200 text-slate-500 uppercase tracking-wider text-[10px] font-semibold">
                        <tr>
                          <th className="py-2 px-3">Hari &amp; Jam</th>
                          <th className="py-2 px-3">Ruang</th>
                          <th className="py-2 px-3">Kode</th>
                          <th className="py-2 px-3">Mata Kuliah</th>
                          <th className="py-2 px-2 text-center">Kelas</th>
                          <th className="py-2 px-3">Dosen</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredDetailRows.slice(0, 20).map((item, idx) => (
                          <tr key={`${item.class_id}-${idx}`} className="hover:bg-slate-50">
                            <td className="py-2 px-3 whitespace-nowrap">
                              <span className="font-semibold text-slate-900">{item.day}</span>{' '}
                              <span className="font-mono text-slate-500 tabular-nums">
                                {item.start_time}–{item.end_time}
                              </span>
                            </td>
                            <td className="py-2 px-3 font-medium text-slate-800">
                              {item.room_name}
                            </td>
                            <td className="py-2 px-3 font-mono font-semibold text-blue-700">
                              {item.course_code}
                            </td>
                            <td className="py-2 px-3 text-slate-800">{item.course_name}</td>
                            <td className="py-2 px-2 text-center font-semibold text-slate-700">
                              {item.class_label}
                            </td>
                            <td className="py-2 px-3 text-slate-600 truncate max-w-[200px]">
                              {item.lecturer_names.join(', ')}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {filteredDetailRows.length > 20 && (
                    <div className="text-[11px] text-slate-500 pt-1 tabular-nums">
                      Menampilkan 20 dari {filteredDetailRows.length} kelas. Klik &ldquo;Aktifkan &amp; Buka Kalender&rdquo; untuk melihat seluruh grid jadwal.
                    </div>
                  )}
                </>
              ) : (
                <div className="text-xs text-slate-500 py-4">
                  Pilih salah satu versi di atas untuk melihat isinya.
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: LOG AKTIVITAS SISTEM */}
      {activeTab === 'audit' && (
        <div className="bg-white rounded-xl border border-slate-200 divide-y divide-slate-100">
          {auditLogs.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Belum ada catatan aktivitas pada sesi ini.
            </div>
          ) : (
            auditLogs.map((log) => (
              <div key={log.id} className="p-4 flex items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center shrink-0 mt-0.5">
                    <Clock className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-900">{log.activity}</div>
                    <p className="text-xs text-slate-600 mt-0.5">{log.description}</p>
                    <div className="text-[11px] text-slate-400 mt-1">
                      {log.actorName} ({log.actorRole}) • {log.category}
                    </div>
                  </div>
                </div>
                <span className="text-[11px] font-mono text-slate-400 shrink-0 tabular-nums">
                  {log.timestamp}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
