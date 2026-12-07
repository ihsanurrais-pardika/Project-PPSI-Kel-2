/** Ubah kode tahap jadwal dari server (mis. DRAFT_ADMIN) menjadi label yang mudah dibaca. */
const TAHAP_LABELS: Record<string, string> = {
  DRAFT_ADMIN: 'Draf Admin',
  REVIEW_WADEK: 'Ditinjau Wadek I',
  REVISI_ADMIN: 'Perlu Revisi',
  REVISI: 'Perlu Revisi',
  DISETUJUI: 'Disetujui',
  PUBLIKASI: 'Sudah Terbit',
};

export function tahapLabel(tahap?: string | null, fallback = 'Draf'): string {
  if (!tahap) return fallback;
  const key = tahap.toUpperCase();
  if (TAHAP_LABELS[key]) return TAHAP_LABELS[key];
  return key
    .split('_')
    .map((w) => w.charAt(0) + w.slice(1).toLowerCase())
    .join(' ');
}
