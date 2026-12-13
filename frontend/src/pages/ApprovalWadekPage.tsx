import React, { useState } from 'react';
import { useApp } from '../context/AppContext';
import { OptimizationComparisonCard } from '../components/OptimizationComparisonCard';
import { tahapLabel } from '../utils/statusLabels';
import {
  CheckCircle2,
  FileText,
  RotateCcw,
  BookOpen,
  Users,
  CalendarCheck,
  Building2,
} from 'lucide-react';

export const ApprovalWadekPage: React.FC = () => {
  const {
    currentRole,
    scheduleApprovalStatus,
    wadekApprove,
    wadekReject,
    wadekRevisionNote,
    setIsPublishModalOpen,
    submitScheduleToWadek,
    showToast,
    setActivePage,
    backendClasses,
    backendCourses,
    rooms,
    schedule,
    latestCPSATResult,
    validationReport,
  } = useApp();

  const [revisionNote, setRevisionNote] = useState(
    wadekRevisionNote || 'Harap pastikan kapasitas ruang dan jadwal tidak bentrok.'
  );
  const [showRevisionModal, setShowRevisionModal] = useState(false);
  const [isResubmitting, setIsResubmitting] = useState(false);

  const isWadekRole = currentRole === 'wadek1';
  const isDraft = latestCPSATResult?.tahap === 'DRAFT_ADMIN';
  const effectiveRevisionNote = latestCPSATResult?.revision_note || wadekRevisionNote;
  const hasWadekRevisionNote = Boolean(effectiveRevisionNote.trim());
  // Draf yang dikembalikan Wadek I bisa dikirim ulang dari halaman ini, asal tidak ada bentrok mutlak
  const isRevision = scheduleApprovalStatus === 'Revisi';
  const hardConflicts = validationReport?.summary?.hard_conflicts_count ?? 0;

  const handleResubmit = async () => {
    if (hardConflicts > 0 || isResubmitting) return;
    setIsResubmitting(true);
    try {
      await submitScheduleToWadek();
    } finally {
      setIsResubmitting(false);
    }
  };
  const totalMk = backendCourses.length || new Set(schedule.map((s) => s.courseCode)).size;
  const totalKelas = backendClasses.length || schedule.length;
  const versionLabel = latestCPSATResult?.version_number ? `Versi #${latestCPSATResult.version_number}` : 'Draf Terbaru';

  const handleApprove = () => {
    if (!isWadekRole) {
      showToast('Persetujuan hanya dapat dilakukan oleh Wakil Dekan I.', 'warning');
      return;
    }
    wadekApprove();
    setIsPublishModalOpen(true);
  };

  const handleReject = () => {
    if (!revisionNote.trim()) {
      showToast('Harap masukkan catatan revisi!', 'warning');
      return;
    }
    wadekReject(revisionNote);
    setShowRevisionModal(false);
    showToast('Catatan revisi sudah dikirim ke admin.', 'info');
  };

  const statusMessage =
    scheduleApprovalStatus === 'Revisi' && wadekRevisionNote
      ? `Catatan revisi dari Wadek I: "${wadekRevisionNote}"`
      : isDraft
      ? 'Draf jadwal belum dikirim ke Wakil Dekan I. Kirim sekarang agar bisa ditinjau.'
      : scheduleApprovalStatus === 'Disetujui'
      ? 'Wakil Dekan I sudah menyetujui jadwal ini. Anda sekarang dapat menerbitkan jadwal.'
      : scheduleApprovalStatus === 'Resmi'
      ? 'Jadwal sudah terbit dan dapat dilihat oleh dosen dan mahasiswa.'
      : 'Draf sedang ditinjau oleh Wakil Dekan I. Status akan berubah setelah Wadek I menyetujui atau meminta revisi.';

  const summaryCards = [
    { label: 'Mata Kuliah', value: totalMk, icon: BookOpen },
    { label: 'Kelas', value: totalKelas, icon: Users },
    { label: 'Kelas Terjadwal', value: schedule.length, icon: CalendarCheck },
    { label: 'Ruang Tersedia', value: rooms.length, icon: Building2 },
  ];

  return (
    <div className="space-y-5">
      {!isWadekRole && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-blue-900 space-y-1">
            <div className="font-bold">
              {versionLabel} • {latestCPSATResult?.tahap ? `${tahapLabel(latestCPSATResult.tahap)} • ` : ''}{scheduleApprovalStatus}
            </div>
            <p className="text-blue-800">{statusMessage}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {isDraft && (
              <button
                onClick={() => void submitScheduleToWadek()}
                className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold rounded-lg"
              >
                Kirim ke Wadek I Sekarang
              </button>
            )}
            {isRevision && !isDraft && (
              <button
                onClick={() => void handleResubmit()}
                disabled={hardConflicts > 0 || isResubmitting}
                title={
                  hardConflicts > 0
                    ? 'Perbaiki semua jadwal yang bentrok di halaman Cek Bentrok terlebih dahulu'
                    : 'Kirim ulang draf yang sudah diperbaiki ke Wakil Dekan I'
                }
                className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold rounded-lg disabled:bg-slate-200 disabled:text-slate-600 disabled:cursor-not-allowed"
              >
                {hardConflicts > 0 ? 'Perbaiki Bentrok Dulu' : isResubmitting ? 'Mengirim...' : 'Kirim Ulang ke Wadek I'}
              </button>
            )}
            {scheduleApprovalStatus === 'Disetujui' && (
              <button
                onClick={() => setIsPublishModalOpen(true)}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg"
              >
                Terbitkan Jadwal
              </button>
            )}
            <button
              onClick={() => setActivePage('jadwal_kuliah')}
              className="px-3 py-2 bg-white hover:bg-slate-50 text-blue-800 border border-blue-200 text-xs font-semibold rounded-lg"
            >
              Lihat Kalender Jadwal
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Kolom kiri: ringkasan jadwal yang diajukan */}
        <div className="lg:col-span-8 space-y-5">
          <div className="bg-white rounded-xl border border-slate-200/90 shadow-xs p-4 space-y-3">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
              <FileText className="w-4 h-4 text-blue-700" />
              <h2 className="text-xs font-bold text-slate-800 tracking-wide uppercase">
                Ringkasan Jadwal yang Diajukan
              </h2>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {summaryCards.map((card) => (
                <div key={card.label} className="bg-slate-50/70 border border-slate-200/70 rounded-xl p-3">
                  <div className="flex items-center justify-between text-slate-500">
                    <span className="text-[10px] font-bold uppercase tracking-wider">{card.label}</span>
                    <card.icon className="w-3.5 h-3.5 text-blue-700" />
                  </div>
                  <div className="text-2xl font-black text-slate-900 mt-1 tabular-nums">{card.value}</div>
                </div>
              ))}
            </div>
            <button
              onClick={() => setActivePage('validasi_konflik')}
              className="text-xs font-semibold text-blue-700 hover:underline"
            >
              Lihat hasil pengecekan bentrok →
            </button>
          </div>

          <OptimizationComparisonCard
            comparison={validationReport?.optimization_comparison}
            audience={isWadekRole ? 'wadek1' : 'admin'}
          />
        </div>

        {/* Kolom kanan: keputusan */}
        <div className="lg:col-span-4">
          <div className="bg-white rounded-xl border border-slate-200/90 shadow-xs p-4 space-y-4">
            <div>
              <h3 className="text-base font-bold text-slate-800">Persetujuan Jadwal</h3>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Setelah Wakil Dekan I menyetujui, admin dapat menerbitkan jadwal agar bisa dilihat dosen dan mahasiswa.
              </p>
            </div>

            <div className="space-y-2">
              {isWadekRole ? (
                <>
                  <button
                    disabled={scheduleApprovalStatus === 'Disetujui' || scheduleApprovalStatus === 'Resmi'}
                    onClick={handleApprove}
                    className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white font-bold text-xs rounded-lg shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Setujui Jadwal</span>
                  </button>

                  <button
                    onClick={() => setShowRevisionModal(true)}
                    className="w-full py-2 px-4 bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold text-xs rounded-lg border border-blue-200 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Kembalikan dengan Catatan Revisi</span>
                  </button>
                </>
              ) : (
                <button
                  disabled={scheduleApprovalStatus !== 'Disetujui'}
                  onClick={() => setIsPublishModalOpen(true)}
                  className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-lg shadow-sm transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {scheduleApprovalStatus === 'Resmi'
                      ? 'Jadwal Sudah Terbit'
                      : scheduleApprovalStatus === 'Disetujui'
                      ? 'Terbitkan Jadwal'
                      : isDraft || latestCPSATResult?.status_versi === 'DRAFT'
                      ? 'Jadwal Belum Diajukan'
                      : scheduleApprovalStatus === 'Revisi'
                      ? 'Jadwal Perlu Revisi'
                      : 'Menunggu Persetujuan Wakil Dekan I'}
                  </span>
                </button>
              )}

            </div>
          </div>
          {!isWadekRole && (
            <section className={`mt-4 rounded-xl border p-4 shadow-xs ${hasWadekRevisionNote ? 'border-amber-200 bg-amber-50' : 'border-slate-200 bg-white'}`}>
              <div className="flex items-center gap-2">
                <FileText className={`h-4 w-4 shrink-0 ${hasWadekRevisionNote ? 'text-amber-700' : 'text-slate-500'}`} />
                <h3 className={`text-sm font-bold ${hasWadekRevisionNote ? 'text-amber-900' : 'text-slate-800'}`}>
                  Catatan Revisi dari Wadek I
                </h3>
              </div>
              <p className={`mt-2 whitespace-pre-wrap break-words text-xs leading-relaxed ${hasWadekRevisionNote ? 'text-amber-900' : 'text-slate-500'}`}>
                {hasWadekRevisionNote ? effectiveRevisionNote : 'Belum ada catatan revisi dari Wadek I untuk jadwal ini.'}
              </p>
            </section>
          )}
        </div>
      </div>

      {/* Modal Catatan Revisi */}
      {showRevisionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl shadow-xl max-w-md w-full p-5 space-y-4 border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 className="text-sm font-bold text-slate-800">
                Kirim Catatan Revisi ke Admin
              </h3>
              <button
                onClick={() => setShowRevisionModal(false)}
                className="text-slate-400 hover:text-slate-600 text-sm"
              >
                ✕
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Tuliskan apa yang perlu diperbaiki sebelum jadwal disetujui.
            </p>
            <textarea
              rows={4}
              value={revisionNote}
              onChange={(e) => setRevisionNote(e.target.value)}
              placeholder="Contoh: Harap pastikan Lab Basis Data tidak bentrok dengan praktikum TK..."
              className="w-full text-xs p-3 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                onClick={() => setShowRevisionModal(false)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                Batal
              </button>
              <button
                onClick={handleReject}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg shadow-xs"
              >
                Kirim Revisi
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
