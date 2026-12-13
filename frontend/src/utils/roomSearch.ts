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

export function rawRoomName(name: string, rawName?: string): string {
  if (rawName) return rawName;
  return (name || '').replace(/^Ruang\s+[A-Za-z]+\s+/i, '').trim();
}
