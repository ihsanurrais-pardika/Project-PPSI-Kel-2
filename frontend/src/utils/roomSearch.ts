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
  const cleaned = /^gedung\b/.test(q) ? q.replace(/^gedung\s*/, '').trim() : q;
  if (!cleaned) return true;

  const code = (room.code || '').toLowerCase();
  const raw = (room.rawName || '').toLowerCase();
  const spaced = `${gedung} ${raw}`.trim();
  const spacedNoDots = spaced.replace(/[-.]+/g, ' ');
  const rawNoDots = raw.replace(/\.+/g, ' ');
  const compact = `${gedung}${raw}`.replace(/[\s.-]+/g, '');
  const compactQuery = cleaned.replace(/[\s.-]+/g, '');

  return (
    code.includes(cleaned) ||
    raw.includes(cleaned) ||
    rawNoDots.includes(cleaned) ||
    gedung.includes(cleaned) ||
    spaced.includes(cleaned) ||
    spacedNoDots.includes(cleaned) ||
    (compactQuery.length > 1 && compact.startsWith(compactQuery))
  );
}

export function rawRoomName(name: string, rawName?: string): string {
  if (rawName) return rawName;
  return (name || '').replace(/^Ruang\s+[A-Za-z]+\s+/i, '').trim();
}
