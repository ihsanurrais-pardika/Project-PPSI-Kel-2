import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';

// Jam kuliah FTI: 07:30–17:40, ishoma 12:30–13:30, 1 SKS = 50 menit
export const JAM_AWAL_KULIAH = '07:30';
export const JAM_AKHIR_KULIAH = '17:40';
export const ISHOMA_MULAI_JAM = '12:30';
export const ISHOMA_SELESAI_JAM = '13:30';

export const keMenit = (t: string) => {
  const [h, m] = (t || '').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};
export const keJam = (menit: number) =>
  `${String(Math.floor(menit / 60)).padStart(2, '0')}:${String(menit % 60).padStart(2, '0')}`;

/** Format JJ:MM yang sah (00:00–23:59). */
export const formatJamSah = (t: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t || '');

/** Peringatan format; undefined bila format JJ:MM sudah sah. */
const cekFormat = (jam: string, nama: string): string | undefined => {
  if (!jam || jam === ':') return `${nama} wajib diisi.`;
  if (!/^\d{2}:\d{2}$/.test(jam)) return `Lengkapi ${nama.toLowerCase()} dengan jam dan menit, misalnya 08:30.`;
  if (!formatJamSah(jam)) return 'Jam harus 00–23 dan menit harus 00–59.';
  return undefined;
};

/** Peringatan untuk jam mulai; undefined bila sudah benar. */
export const cekJamMulai = (jam: string): string | undefined => {
  const format = cekFormat(jam, 'Jam mulai');
  if (format) return format;
  if (keMenit(jam) < keMenit(JAM_AWAL_KULIAH)) return `Jam mulai paling awal ${JAM_AWAL_KULIAH}.`;
  if (keMenit(jam) >= keMenit(JAM_AKHIR_KULIAH))
    return `Jam mulai harus sebelum ${JAM_AKHIR_KULIAH}, karena jam kuliah berakhir pukul ${JAM_AKHIR_KULIAH}.`;
  return undefined;
};

/** Peringatan untuk jam selesai (dibandingkan dengan jam mulai); undefined bila sudah benar. */
export const cekJamSelesai = (jam: string, jamMulai: string): string | undefined => {
  const format = cekFormat(jam, 'Jam selesai');
  if (format) return format;
  if (keMenit(jam) > keMenit(JAM_AKHIR_KULIAH)) return `Jam selesai paling lambat ${JAM_AKHIR_KULIAH}.`;
  if (keMenit(jam) <= keMenit(JAM_AWAL_KULIAH))
    return `Jam selesai harus setelah ${JAM_AWAL_KULIAH}, karena jam kuliah baru dimulai pukul ${JAM_AWAL_KULIAH}.`;
  if (formatJamSah(jamMulai)) {
    if (jam === jamMulai) return `Jam selesai tidak boleh sama dengan jam mulai (${jamMulai}).`;
    if (keMenit(jam) < keMenit(jamMulai))
      return `Jam selesai (${jam}) lebih awal dari jam mulai (${jamMulai}). Isi jam setelah ${jamMulai}.`;
  }
  return undefined;
};

/**
 * Peringatan untuk jam mulai kelas pengganti yang durasinya tetap (SKS × 50 menit):
 * di luar jam kuliah, melewati 17:40, atau memotong ishoma.
 */
export const cekJamMulaiDurasi = (jamMulai: string, durasiMenit: number): string | undefined => {
  const dasar = cekJamMulai(jamMulai);
  if (dasar) return dasar;
  const s = keMenit(jamMulai);
  const e = s + durasiMenit;
  const selesai = keJam(e);
  const batasMulai = keMenit(JAM_AKHIR_KULIAH) - durasiMenit;
  if (e > keMenit(JAM_AKHIR_KULIAH)) {
    return `Kelas ${durasiMenit} menit yang dimulai ${jamMulai} baru selesai ${selesai}, melewati batas ${JAM_AKHIR_KULIAH}. Jam mulai paling lambat ${keJam(batasMulai)}.`;
  }
  const ishomaMulai = keMenit(ISHOMA_MULAI_JAM);
  const ishomaSelesai = keMenit(ISHOMA_SELESAI_JAM);
  if (s < ishomaSelesai && e > ishomaMulai) {
    const sebelumIshoma = ishomaMulai - durasiMenit;
    const saran =
      sebelumIshoma >= keMenit(JAM_AWAL_KULIAH)
        ? `Isi jam mulai paling lambat ${keJam(sebelumIshoma)} atau mulai ${ISHOMA_SELESAI_JAM}.`
        : `Isi jam mulai ${ISHOMA_SELESAI_JAM} atau sesudahnya.`;
    return `Waktu ${jamMulai} – ${selesai} memotong waktu ishoma (${ISHOMA_MULAI_JAM} – ${ISHOMA_SELESAI_JAM}). ${saran}`;
  }
  return undefined;
};

export interface InputJamHandle {
  /** Fokus ke kotak jam dan blok isinya, agar pengguna langsung mengetik jam baru */
  focus: () => void;
}

/**
 * Input jam ala Google Form: kotak Jam dan Menit yang diketik sendiri (format 24 jam).
 * Setelah 2 digit jam, kursor pindah otomatis ke kotak menit.
 */
export const InputJam = forwardRef<
  InputJamHandle,
  {
    id?: string;
    value: string;
    hasError?: boolean;
    /** Hanya tampil (nilai tidak bisa diubah), mis. jam selesai yang dihitung otomatis */
    readOnly?: boolean;
    /** Dipanggil setiap isi berubah (teks "JJ:MM", bisa belum lengkap) */
    onChange?: (teks: string) => void;
    /** Dipanggil saat menit lengkap diketik atau input ditinggalkan */
    onCommit?: (teks: string) => void;
  }
>(({ id, value, hasError, readOnly, onChange = () => {}, onCommit = () => {} }, ref) => {
  const [jam, setJam] = useState('');
  const [menit, setMenit] = useState('');
  const jamRef = useRef<HTMLInputElement>(null);
  const menitRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  // Isi terbaru kotak jam/menit. State React baru diperbarui setelah render, sedangkan blur bisa terjadi
  // di tengah ketikan (mis. fokus dipindah ke kolom lain saat onCommit), jadi blur membaca dari sini.
  const terbaru = useRef({ jam: '', menit: '' });
  // Nilai terakhir yang sudah diperiksa (onCommit), agar blur tidak memeriksa ulang nilai yang sama
  const terakhirDicommit = useRef<string | null>(null);

  // Sinkron dari luar (mis. nilai awal), tanpa mengganggu yang sedang diketik
  useEffect(() => {
    if (value === `${jam}:${menit}` || (!value && !jam && !menit)) return;
    const [h = '', m = ''] = (value || '').split(':');
    setJam(h);
    setMenit(m);
    terbaru.current = { jam: h, menit: m };
    terakhirDicommit.current = value || '';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  useImperativeHandle(ref, () => ({
    focus: () => {
      jamRef.current?.focus();
      jamRef.current?.select();
    },
  }));

  const gabung = (h: string, m: string) => (h || m ? `${h}:${m}` : '');
  const final = (h: string, m: string) => (h && m.length === 2 ? `${h.padStart(2, '0')}:${m}` : gabung(h, m));

  const ubahJam = (raw: string) => {
    let h = raw.replace(/\D/g, '').slice(0, 2);
    // Digit pertama 3–9 pasti jam satu digit: langsung lengkapi jadi 0X
    if (h.length === 1 && Number(h) > 2) h = `0${h}`;
    // Jam di atas 23 tidak ada: abaikan digit kedua yang membuatnya lebih dari 23
    if (h.length === 2 && Number(h) > 23) return;
    setJam(h);
    terbaru.current = { ...terbaru.current, jam: h };
    onChange(gabung(h, menit));
    if (h.length === 2) {
      menitRef.current?.focus();
      menitRef.current?.select();
    }
  };

  const ubahMenit = (raw: string) => {
    const m = raw.replace(/\D/g, '').slice(0, 2);
    // Menit hanya 00–59: digit pertama di atas 5 tidak diterima
    if (m && Number(m[0]) > 5) return;
    setMenit(m);
    terbaru.current = { ...terbaru.current, menit: m };
    onChange(gabung(jam, m));
    if (m.length === 2 && jam) {
      const t = final(jam, m);
      if (jam.length === 1) {
        setJam(jam.padStart(2, '0'));
        terbaru.current = { jam: jam.padStart(2, '0'), menit: m };
      }
      terakhirDicommit.current = t;
      onCommit(t);
    }
  };

  // Input ditinggalkan (fokus keluar dari kedua kotak): periksa isinya
  const handleBlur = (e: React.FocusEvent) => {
    if (readOnly) return;
    if (wrapRef.current?.contains(e.relatedTarget as Node)) return;
    const { jam: h, menit: m } = terbaru.current;
    if (!h && !m) {
      terakhirDicommit.current = '';
      return onCommit('');
    }
    const t = final(h, m);
    if (m.length === 2 && h && t === terakhirDicommit.current) return; // sudah diperiksa saat menit lengkap
    if (m.length === 2 && h.length === 1) {
      setJam(h.padStart(2, '0'));
      terbaru.current = { jam: h.padStart(2, '0'), menit: m };
    }
    terakhirDicommit.current = t;
    onCommit(t);
  };

  const kotak = `w-12 h-9 text-center text-sm font-semibold tabular-nums rounded-lg border placeholder-slate-300 focus:outline-none transition-colors ${
    readOnly
      ? 'bg-slate-50 text-slate-500 border-slate-200 cursor-not-allowed'
      : hasError
      ? 'bg-white text-slate-800 border-rose-400 focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500'
      : 'bg-white text-slate-800 border-slate-200 hover:border-slate-300 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500'
  }`;
  const kunci = readOnly ? { readOnly: true, tabIndex: -1, 'aria-readonly': true } : {};

  return (
    <div ref={wrapRef} className="flex items-start gap-1.5" onBlur={handleBlur}>
      <div className="flex flex-col items-center gap-0.5">
        <input
          id={id}
          ref={jamRef}
          type="text"
          inputMode="numeric"
          placeholder={readOnly ? '--' : '00'}
          aria-label="Jam"
          value={jam}
          onChange={(e) => ubahJam(e.target.value)}
          className={kotak}
          autoComplete="off"
          {...kunci}
        />
        <span className="text-[10px] text-slate-400">Jam</span>
      </div>
      <span className="h-9 flex items-center text-sm font-bold text-slate-400">:</span>
      <div className="flex flex-col items-center gap-0.5">
        <input
          ref={menitRef}
          type="text"
          inputMode="numeric"
          placeholder={readOnly ? '--' : '00'}
          aria-label="Menit"
          value={menit}
          onChange={(e) => ubahMenit(e.target.value)}
          onKeyDown={(e) => {
            // Backspace di kotak menit yang kosong kembali ke kotak jam
            if (e.key === 'Backspace' && !menit) jamRef.current?.focus();
          }}
          className={kotak}
          autoComplete="off"
          {...kunci}
        />
        <span className="text-[10px] text-slate-400">Menit</span>
      </div>
    </div>
  );
});
InputJam.displayName = 'InputJam';

/** Pesan peringatan di bawah kolom. */
export const PesanKolom: React.FC<{ pesan?: string }> = ({ pesan }) =>
  pesan ? <p className="mt-1 text-[11px] font-medium leading-snug text-rose-600">{pesan}</p> : null;
