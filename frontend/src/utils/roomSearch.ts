/**
 * Aturan pencarian ruang yang dipakai bersama oleh halaman Inventaris, Ketersediaan, dan Utilisasi Ruang.
 *
 * Pencarian HANYA mencocokkan tiga kolom tabel `ruang`:
 * - kode ruang  (mis. "G-1.2")
 * - nama ruang  (nilai asli kolom nama_ruang, mis. "1.2" — bukan label tampilan "Ruang G 1.2")
 * - gedung      (kode gedung, mis. "G")
 *
 * Kata "Gedung" diabaikan, jadi "g", "gedung g", dan "Gedung G" sama-sama menemukan ruang di Gedung G,
 * tanpa ikut mencocokkan semua ruang hanya karena label "Gedung H" mengandung huruf "g".
 */
export interface SearchableRoom {
  code: string;
  rawName?: string;
  building: string;
}

const gedungCodeOf = (building: string) => (building || '').replace(/^gedung\s*/i, '').trim().toLowerCase();

export function matchesRoomSearch(query: string, room: SearchableRoom): boolean {
  const q = (query || '').trim().toLowerCase();
  if (!q) return true;

  const gedung = gedungCodeOf(room.building);
  if (/^gedung\b/.test(q)) {
    const rest = q.replace(/^gedung\s*/, '');
    return rest === '' || gedung.startsWith(rest);
  }

  return (
    (room.code || '').toLowerCase().includes(q) ||
    (room.rawName || '').toLowerCase().includes(q) ||
    gedung.includes(q)
  );
}

/** Ambil nilai asli kolom nama_ruang dari label tampilan "Ruang G 1.2" bila rawName tidak tersedia. */
export function rawRoomName(name: string, rawName?: string): string {
  if (rawName) return rawName;
  return (name || '').replace(/^Ruang\s+[A-Za-z]+\s+/i, '').trim();
}
