export type HariKerja = 'Senin' | 'Selasa' | 'Rabu' | 'Kamis' | 'Jumat';
export const HARI_KERJA: HariKerja[] = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat'];

const toIso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const fromIso = (iso: string): Date | null => {
  const [y, m, d] = (iso || '').split('-').map(Number);
  return y && m && d ? new Date(y, m - 1, d) : null;
};

export const todayIso = (): string => toIso(new Date());

export const formatDdMmYyyy = (iso: string): string => {
  const [y, m, d] = (iso || '').split('-');
  return y && m && d ? `${d}-${m}-${y}` : '';
};

export const isBeforeToday = (iso: string): boolean => Boolean(iso) && iso < todayIso();

export const nextWeekdayFromToday = (): string => {
  const d = new Date();
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return toIso(d);
};

export const clampSearchDate = (iso?: string): string =>
  iso && !isBeforeToday(iso) ? iso : nextWeekdayFromToday();

export function buildWeekDateMapping(): Record<HariKerja, { dateStr: string; displayDate: string }> {
  const now = new Date();
  const wd = now.getDay();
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

export const addDaysIso = (iso: string, n: number): string => {
  const d = fromIso(iso);
  if (!d) return iso;
  d.setDate(d.getDate() + n);
  return toIso(d);
};

export const upcomingDateOf = (day: HariKerja): string => {
  const iso = buildWeekDateMapping()[day].dateStr;
  return isBeforeToday(iso) ? addDaysIso(iso, 7) : iso;
};

export const dayNameOf = (iso: string): string => {
  const d = fromIso(iso);
  return d ? ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'][d.getDay()] : '';
};

export const mondayOf = (iso: string): string => {
  const shift: Record<string, number> = { Senin: 0, Selasa: -1, Rabu: -2, Kamis: -3, Jumat: -4, Sabtu: 2, Minggu: 1 };
  return addDaysIso(iso, shift[dayNameOf(iso)] ?? 0);
};

export interface MingguKuliah {
  start: string;
  label: string;
}

export function buildSemesterWeeks(tglMulai: string, tglSelesai: string): MingguKuliah[] {
  const fmt = (iso: string, withYear: boolean) =>
    new Date(`${iso}T00:00:00`).toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      ...(withYear ? { year: 'numeric' } : {}),
    });
  const out: MingguKuliah[] = [];
  let w = mondayOf(tglMulai);
  for (let i = 1; w <= tglSelesai && i <= 30; i += 1, w = addDaysIso(w, 7)) {
    out.push({ start: w, label: `Minggu ke-${i} · ${fmt(w, false)} – ${fmt(addDaysIso(w, 4), false)}` });
  }
  return out;
}

export function weekDateMappingFrom(monday: string): Record<HariKerja, { dateStr: string; displayDate: string }> {
  const out = {} as Record<HariKerja, { dateStr: string; displayDate: string }>;
  HARI_KERJA.forEach((n, i) => {
    const iso = addDaysIso(monday, i);
    out[n] = { dateStr: iso, displayDate: formatDdMmYyyy(iso) };
  });
  return out;
}
