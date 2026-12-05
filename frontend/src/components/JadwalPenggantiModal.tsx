import React, { useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowLeft, CheckCircle2, Search, Undo2, X } from 'lucide-react';
import { apiService, type RuangTersediaResponse } from '../services/api';
import { clampSearchDate, dayNameOf, formatDdMmYyyy, isBeforeToday, todayIso } from '../utils/weekDates';
import { InputJam, PesanKolom, cekJamMulaiDurasi, formatJamSah, type InputJamHandle } from './PilihJam';

/** Pertemuan yang akan dipindahkan ke jadwal pengganti. */
export interface PertemuanTarget {
  idJadwal: number;
  pertemuanKe: number;
  code: string;
  name: string;
  classLabel: string;
  sks: number;
  /** Jumlah mahasiswa peserta kelas (dipakai sebagai kapasitas minimum ruang) */
  enrolled: number;
  roomCode: string;
  /** Tanggal pertemuan semula (YYYY-MM-DD) */
  tanggalAsli?: string;
  jamMulai: string;
  jamSelesai: string;
  /** Pertemuan ini sudah punya jadwal pengganti (data di atas = jadwal pengganti saat ini) */
  isPengganti?: boolean;
}

// Jam kuliah 07:30–17:40, 1 SKS = 50 menit, ishoma 12:30–13:30
export const MENIT_PER_SKS = 50;
export const JAM_KULIAH_MULAI = 7 * 60 + 30;
export const JAM_KULIAH_SELESAI = 17 * 60 + 40;
export const ISHOMA_MULAI = 12 * 60 + 30;
export const ISHOMA_SELESAI = 13 * 60 + 30;

export const toMenit = (t: string) => {
  const [h, m] = (t || '').trim().split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};
export const toJam = (min: number) =>
  `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** Jam selesai = jam mulai + SKS × 50 menit. */
export const jamSelesaiDariSks = (jamMulai: string, sks: number) =>
  toJam(toMenit(jamMulai) + Math.max(1, sks || 1) * MENIT_PER_SKS);

/** Pesan galat bila rentang waktu pengganti tidak valid; null bila valid. */
export const validasiRentangPengganti = (jamMulai: string, jamSelesai: string): string | null =>
  cekJamMulaiDurasi(jamMulai, toMenit(jamSelesai) - toMenit(jamMulai)) ?? null;

export const formatTanggalPanjang = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

type Ruang = RuangTersediaResponse['rooms'][number];

const roomLabel = (r: { gedung: string; nama_ruang: string; kode_ruang: string }) => {
  const g = (r.gedung || '').replace(/^Gedung\s+/i, '').trim();
  return r.nama_ruang ? `Ruang ${g ? `${g} ` : ''}${r.nama_ruang}` : r.kode_ruang;
};

interface Props {
  course: PertemuanTarget;
  userEmail: string;
  onSaved?: () => void;
  onClose: () => void;
  showToast: (msg: string, type?: 'success' | 'error' | 'warning' | 'info') => void;
}

export const JadwalPenggantiModal: React.FC<Props> = ({ course, userEmail, onSaved, onClose, showToast }) => {
  const [step, setStep] = useState<'form' | 'results' | 'confirm'>('form');
  const [date, setDate] = useState<string>(clampSearchDate(course.tanggalAsli));
  const [timeStart, setTimeStart] = useState<string>(course.jamMulai || '07:30');
  const [building, setBuilding] = useState<'Semua' | 'G' | 'H'>('Semua');
  const [accessibleOnly, setAccessibleOnly] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [rooms, setRooms] = useState<Ruang[]>([]);
  const [selected, setSelected] = useState<Ruang | null>(null);

  // Kapasitas minimum: awalnya = jumlah mahasiswa kelas, boleh dinaikkan tapi tidak boleh kurang
  const pesertaKelas = Math.max(0, course.enrolled || 0);
  const [capacityText, setCapacityText] = useState(String(pesertaKelas));
  const minCapacity = Number(capacityText) || 0;
  const cekKapasitas = (v: string): string | undefined => {
    if (!v) return 'Kapasitas minimum wajib diisi.';
    if (Number(v) < pesertaKelas)
      return `Kapasitas minimum paling sedikit ${pesertaKelas}, karena kelas ini diikuti ${pesertaKelas} mahasiswa.`;
    return undefined;
  };
  const durasi = Math.max(1, course.sks || 1) * MENIT_PER_SKS;
  const timeEnd = useMemo(
    // Jam selesai hanya diisi bila jam mulai sudah benar (dalam jam kuliah, tidak lewat 17:40 / ishoma),
    // agar tidak muncul jam yang tidak masuk akal seperti 25:10
    () => (cekJamMulaiDurasi(timeStart, durasi) ? '' : jamSelesaiDariSks(timeStart, course.sks)),
    [timeStart, course.sks, durasi]
  );
  // Peringatan per kolom, langsung saat nilai dipilih
  const [fieldErrors, setFieldErrors] = useState<{ date?: string; start?: string; capacity?: string }>({});
  const startRef = useRef<InputJamHandle>(null);
  const cekTanggal = (v: string): string | undefined => {
    if (!v) return 'Tanggal wajib diisi.';
    if (isBeforeToday(v)) return `Tanggal paling cepat hari ini (${formatDdMmYyyy(todayIso())}). Pilih tanggal lain.`;
    const hari = dayNameOf(v);
    if (hari === 'Sabtu' || hari === 'Minggu') return `Hari ${hari}. Pilih tanggal Senin sampai Jumat.`;
    return undefined;
  };
  const commitStart = (v: string) => {
    setTimeStart(v);
    setError(null);
    const err = cekJamMulaiDurasi(v, durasi);
    setFieldErrors((f) => ({ ...f, start: err }));
    // Jam tidak valid: langsung arahkan kursor ke kotak jam agar pengguna mengisi jam baru
    if (err && v) startRef.current?.focus();
  };
  const dayName = dayNameOf(date);
  const isWeekend = dayName === 'Sabtu' || dayName === 'Minggu';

  const visibleRooms = useMemo(
    () =>
      rooms
        .filter((r) => building === 'Semua' || r.gedung.replace(/^Gedung\s+/i, '').trim().toUpperCase() === building)
        .filter((r) => !accessibleOnly || r.ramah_disabilitas),
    [rooms, building, accessibleOnly]
  );

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs = {
      date: cekTanggal(date),
      start: cekJamMulaiDurasi(timeStart, durasi),
      capacity: cekKapasitas(capacityText),
    };
    setFieldErrors(errs);
    if (errs.date || errs.start || errs.capacity) {
      if (errs.start) startRef.current?.focus();
      return;
    }
    setError(null);
    setIsBusy(true);
    try {
      const res = await apiService.getRuangTersedia({
        tanggal: date,
        jam_mulai: timeStart,
        jam_selesai: timeEnd,
        min_kapasitas: minCapacity,
        id_jadwal: course.idJadwal,
        pertemuan_ke: course.pertemuanKe,
      });
      setRooms(res.rooms);
      setStep('results');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mencari ruang kosong.');
    } finally {
      setIsBusy(false);
    }
  };

  // Batalkan jadwal pengganti: pertemuan kembali ke jadwal semula
  const handleCancelReplacement = async () => {
    setIsBusy(true);
    try {
      const res = await apiService.batalkanJadwalPengganti({
        email: userEmail,
        id_jadwal: course.idJadwal,
        pertemuan_ke: course.pertemuanKe,
      });
      showToast(res.message, 'success');
      onSaved?.();
      onClose();
    } catch (err) {
      setConfirmCancel(false);
      setError(err instanceof Error ? err.message : 'Gagal membatalkan jadwal pengganti.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleConfirm = async () => {
    if (!selected) return;
    setIsBusy(true);
    try {
      const res = await apiService.simpanJadwalPengganti({
        email: userEmail,
        id_jadwal: course.idJadwal,
        pertemuan_ke: course.pertemuanKe,
        tanggal: date,
        jam_mulai: timeStart,
        jam_selesai: timeEnd,
        id_ruang: selected.id_ruang,
      });
      showToast(res.message, 'success');
      onSaved?.();
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal menetapkan kelas pengganti.', 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const fieldClass =
    'w-full h-9 text-xs px-2.5 border border-slate-200 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500';
  const labelClass = 'block text-[11px] font-semibold text-slate-600 mb-1';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="jadwal-pengganti-title"
    >
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="bg-[#082c78] text-white px-5 py-4 flex items-start justify-between gap-4 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-white/10 flex items-center justify-center shrink-0">
              <Search className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 id="jadwal-pengganti-title" className="text-base font-black leading-snug">
                {course.isPengganti ? 'Ubah Jadwal Pengganti' : 'Cari Jadwal Pengganti'}
              </h2>
              <p className="text-[11px] text-blue-100 mt-0.5 leading-snug">
                {course.name} • {course.classLabel} • Pertemuan ke-{course.pertemuanKe}
              </p>
              <p className="text-[11px] text-blue-200 mt-0.5 leading-snug">
                {course.isPengganti ? 'Jadwal pengganti saat ini' : 'Semula'}
                {course.tanggalAsli ? ` ${formatTanggalPanjang(course.tanggalAsli)},` : ''} {course.jamMulai} –{' '}
                {course.jamSelesai} di {course.roomCode}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 shrink-0" aria-label="Tutup">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto">
          {step === 'form' && (
            <form onSubmit={handleSearch} noValidate className="p-5 space-y-3.5">
              <div>
                <label htmlFor="jp-tanggal" className={labelClass}>
                  Tanggal{dayName && <span className={isWeekend ? 'text-rose-600' : 'text-slate-400'}> ({dayName})</span>}
                </label>
                <input
                  id="jp-tanggal"
                  type="date"
                  min={todayIso()}
                  value={date}
                  onChange={(e) => {
                    setDate(e.target.value);
                    setError(null);
                    setFieldErrors((f) => ({ ...f, date: cekTanggal(e.target.value) }));
                  }}
                  className={`${fieldClass} ${fieldErrors.date ? 'border-rose-400' : ''}`}
                />
                <PesanKolom pesan={fieldErrors.date} />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="jp-mulai" className={labelClass}>Jam Mulai</label>
                  <InputJam
                    ref={startRef}
                    id="jp-mulai"
                    value={timeStart}
                    hasError={!!fieldErrors.start}
                    onChange={(t) => {
                      setTimeStart(t);
                      setFieldErrors((f) => ({ ...f, start: undefined }));
                    }}
                    onCommit={commitStart}
                  />
                </div>
                <div>
                  <label htmlFor="jp-selesai" className={labelClass}>Jam Selesai ({course.sks} SKS)</label>
                  <InputJam id="jp-selesai" value={timeEnd} readOnly />
                </div>
                {fieldErrors.start && (
                  <div className="col-span-2 -mt-2">
                    <PesanKolom pesan={fieldErrors.start} />
                  </div>
                )}
                <div>
                  <label htmlFor="jp-kapasitas" className={labelClass}>Kapasitas Minimum</label>
                  <input
                    id="jp-kapasitas"
                    type="text"
                    inputMode="numeric"
                    placeholder={String(pesertaKelas)}
                    value={capacityText}
                    onChange={(e) => {
                      const v = e.target.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
                      setCapacityText(v);
                      setError(null);
                      setFieldErrors((f) => ({ ...f, capacity: undefined }));
                    }}
                    onBlur={(e) => setFieldErrors((f) => ({ ...f, capacity: cekKapasitas(e.target.value) }))}
                    className={`${fieldClass} ${fieldErrors.capacity ? 'border-rose-400 focus:ring-rose-500 focus:border-rose-500' : ''}`}
                  />
                  <PesanKolom pesan={fieldErrors.capacity} />
                  {!fieldErrors.capacity && (
                    <p className="mt-1 text-[11px] leading-snug text-slate-400">Peserta kelas: {pesertaKelas} mahasiswa</p>
                  )}
                </div>
                <div>
                  <label htmlFor="jp-gedung" className={labelClass}>Gedung</label>
                  <select
                    id="jp-gedung"
                    value={building}
                    onChange={(e) => setBuilding(e.target.value as 'Semua' | 'G' | 'H')}
                    className={fieldClass}
                  >
                    <option value="Semua">Semua Gedung</option>
                    <option value="G">Gedung G</option>
                    <option value="H">Gedung H</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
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
                disabled={isBusy}
                className="w-full flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-sm transition-colors disabled:opacity-60"
              >
                <Search className="w-3.5 h-3.5" />
                {isBusy ? 'Mencari...' : 'Cari Ruang Kosong'}
              </button>

              {course.isPengganti && (
                <div className="pt-3 border-t border-slate-100">
                  {confirmCancel ? (
                    <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 space-y-2.5">
                      <p className="text-xs text-rose-800">
                        Pertemuan ke-{course.pertemuanKe} akan kembali ke jadwal semula. Lanjutkan?
                      </p>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmCancel(false)}
                          disabled={isBusy}
                          className="px-3 py-1.5 text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                        >
                          Tidak
                        </button>
                        <button
                          type="button"
                          onClick={handleCancelReplacement}
                          disabled={isBusy}
                          className="px-3 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg disabled:opacity-60"
                        >
                          {isBusy ? 'Membatalkan...' : 'Ya, Batalkan'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setConfirmCancel(true);
                      }}
                      className="w-full flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-bold text-rose-700 bg-white border border-rose-200 hover:bg-rose-50 rounded-lg transition-colors"
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                      Batalkan Jadwal Pengganti
                    </button>
                  )}
                </div>
              )}
            </form>
          )}

          {step === 'results' && (
            <div className="p-5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setStep('form')}
                  className="text-xs font-semibold text-slate-500 hover:text-blue-700 flex items-center gap-1"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Ubah kriteria
                </button>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-100">
                  {visibleRooms.length} ruang kosong
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                {date && formatTanggalPanjang(date)} • {timeStart} – {timeEnd} WIB
              </p>
              {visibleRooms.length === 0 ? (
                <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-3">
                  Tidak ada ruang kosong pada waktu tersebut. Coba tanggal atau jam lain.
                </div>
              ) : (
                <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                  {[...visibleRooms]
                    .sort((a, b) => roomLabel(a).localeCompare(roomLabel(b), 'id', { numeric: true }))
                    .map((r) => (
                      <li key={r.id_ruang}>
                        <button
                          type="button"
                          onClick={() => {
                            setSelected(r);
                            setStep('confirm');
                          }}
                          className="w-full text-left flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-blue-50/60"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900">{roomLabel(r)}</div>
                            <div className="text-[11px] text-slate-500">
                              {r.gedung} • Lantai {r.lantai} • {r.kapasitas} kursi
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {r.ramah_disabilitas && (
                              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700">
                                Ramah disabilitas
                              </span>
                            )}
                            <span className="text-[11px] font-bold text-blue-700">Pilih</span>
                          </div>
                        </button>
                      </li>
                    ))}
                </ul>
              )}
            </div>
          )}

          {step === 'confirm' && selected && (
            <div className="p-5 space-y-3.5">
              <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 text-xs">
                <div className="px-4 py-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    {course.isPengganti ? 'Jadwal Pengganti Saat Ini' : 'Semula'}
                  </div>
                  <div className="font-semibold text-slate-500 line-through mt-0.5">
                    {course.tanggalAsli ? `${formatTanggalPanjang(course.tanggalAsli)}, ` : ''}
                    {course.jamMulai} – {course.jamSelesai} • {course.roomCode}
                  </div>
                </div>
                <div className="px-4 py-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    {course.isPengganti ? 'Jadwal Pengganti Baru' : 'Jadwal Pengganti'}
                  </div>
                  <div className="font-bold text-blue-800 mt-0.5">
                    {formatTanggalPanjang(date)}, {timeStart} – {timeEnd}
                  </div>
                  <div className="text-slate-600 mt-0.5">
                    {roomLabel(selected)} • {selected.gedung} • Lantai {selected.lantai}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setStep('results')}
                className="text-xs font-semibold text-slate-500 hover:text-blue-700 flex items-center gap-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Pilih ruang lain
              </button>
            </div>
          )}
        </div>

        {step === 'confirm' && (
          <div className="border-t border-slate-200 px-5 py-3.5 flex items-center justify-end gap-2 shrink-0 bg-slate-50">
            <button
              onClick={onClose}
              className="text-xs font-semibold text-slate-600 hover:text-slate-900 px-4 py-2 rounded-lg hover:bg-slate-100"
            >
              Batal
            </button>
            <button
              onClick={handleConfirm}
              disabled={isBusy}
              className="flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg shadow-xs disabled:opacity-60"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {isBusy ? 'Menyimpan...' : 'Tetapkan Kelas Pengganti'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
