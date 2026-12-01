/**
 * Utilitas tanggal untuk halaman ruang (Ketersediaan & Utilisasi Ruang).
 * Semua tanggal memakai waktu lokal (bukan UTC) dalam format ISO "YYYY-MM-DD".
 */
export type HariKerja = 'Senin' | 'Selasa' | 'Rabu' | 'Kamis' | 'Jumat';
export const HARI_KERJA: HariKerja[] = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat'];

const toIso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const fromIso = (iso: string): Date | null => {
  const [y, m, d] = (iso || '').split('-').map(Number);
  return y && m && d ? new Date(y, m - 1, d) : null;
};

/** Tanggal hari ini (lokal) dalam format YYYY-MM-DD. */
export const todayIso = (): string => toIso(new Date());

/** "2026-12-01" -> "01-12-2026" */
export const formatDdMmYyyy = (iso: string): string => {
  const [y, m, d] = (iso || '').split('-');
  return y && m && d ? `${d}-${m}-${y}` : '';
};

/** Tanggal ISO sebelum hari ini? (perbandingan string aman untuk format YYYY-MM-DD) */
export const isBeforeToday = (iso: string): boolean => Boolean(iso) && iso < todayIso();

/** Hari kerja terdekat mulai hari ini (Sabtu/Minggu -> Senin berikutnya). */
export const nextWeekdayFromToday = (): string => {
  const d = new Date();
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return toIso(d);
};

/**
 * Pencarian ruang/kelas pengganti hanya boleh mulai hari ini:
 * tanggal yang sudah lewat diganti hari kerja terdekat mulai hari ini.
 */
export const clampSearchDate = (iso?: string): string =>
  iso && !isBeforeToday(iso) ? iso : nextWeekdayFromToday();

/** Tanggal Senin–Jumat pada minggu berjalan (Sabtu/Minggu -> minggu berikutnya). */
export function buildWeekDateMapping(): Record<HariKerja, { dateStr: string; displayDate: string }> {
  const now = new Date();
  const wd = now.getDay(); // 0 Minggu .. 6 Sabtu
  const monday = new Date(now);
  monday.setDate(now.getDate() + (wd === 0 ? 1 : wd === 6 ? 2 : 1 - wd));
  const out = {} as Record<HariKerja, { dateStr: string; displayDate: string }>;
  HARI_KERJA.forEach((n, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    const iso = toIso(d);
    out[n] = { dateStr: iso, displayDate: formatDdMmYyyy(iso) };
  });
  return out;
}

/** Tambah n hari ke tanggal ISO. */
export const addDaysIso = (iso: string, n: number): string => {
  const d = fromIso(iso);
  if (!d) return iso;
  d.setDate(d.getDate() + n);
  return toIso(d);
};

/** Tanggal hari tertentu pada minggu ini; bila sudah lewat, ambil minggu berikutnya. */
export const upcomingDateOf = (day: HariKerja): string => {
  const iso = buildWeekDateMapping()[day].dateStr;
  return isBeforeToday(iso) ? addDaysIso(iso, 7) : iso;
};

/** Nama hari dari tanggal ISO (mis. "Selasa"). */
export const dayNameOf = (iso: string): string => {
  const d = fromIso(iso);
  return d ? ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'][d.getDay()] : '';
};
