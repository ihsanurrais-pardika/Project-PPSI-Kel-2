import React, { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import { Room } from '../types';
import { apiService } from '../services/api';
import { matchesRoomSearch, rawRoomName } from '../utils/roomSearch';
import {
  Boxes,
  Armchair,
  Accessibility,
  Search,
  Download,
  Plus,
  Building2,
  X,
  Edit2,
  Trash2,
  AlertTriangle,
} from 'lucide-react';

// Ikon tangga (lucide versi terpasang belum punya ikon "stairs"); gaya garis sama dengan ikon lucide
const StairsIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <path d="M3 20h5v-4h4v-4h4V8h5" />
    <path d="M3 20h18" />
  </svg>
);

// Lantai & kapasitas: wajib diisi, angka bulat, tidak boleh 0, dalam batas (sama dengan backend)
const parseRoomNumber = (
  text: string,
  label: string,
  min: number,
  max: number
): { value: number } | { error: string } => {
  const t = (text ?? '').trim();
  if (!t) return { error: `${label} wajib diisi.` };
  if (!/^-?\d+$/.test(t)) return { error: `${label} harus berupa angka bulat.` };
  const n = Number(t);
  if (n === 0) return { error: `${label} tidak boleh 0.` };
  if (n < min || n > max) return { error: `${label} harus antara ${min} dan ${max}.` };
  return { value: n };
};

/**
 * Kode ruang dibentuk otomatis dari gedung + nama ruang (aturan sama dengan backend `_room_identity`):
 * Gedung H + "1.7" -> kode "H-1.7", lantai 1 (angka pertama nama ruang).
 */
const buildRoomIdentity = (
  building: string,
  rawName: string
): { code: string; name: string; floor: number } | { error: string } => {
  const g = (building || '').replace(/^Gedung\s+/i, '').trim().toUpperCase();
  let n = (rawName || '').trim().replace(/^ruang\s+/i, '');
  if (!n) return { error: 'Nama ruang wajib diisi.' };
  const prefixed = n.match(/^([A-Za-z]+)\s*[-\s]\s*(.+)$/);
  if (prefixed) {
    if (prefixed[1].toUpperCase() !== g) return { error: `Nama ruang ${rawName.trim()} tidak sesuai dengan Gedung ${g}.` };
    n = prefixed[2].trim();
  }
  const m = n.match(/^(\d+)\.(\d+)$/);
  if (!m) return { error: 'Nama ruang harus berformat lantai.nomor, mis. 1.7 atau 2.10.' };
  if (m[1].length !== 1) return { error: 'Angka lantai harus 1 digit (1 atau 2).' };
  const floor = Number(m[1]);
  if (floor < 1 || floor > 2) return { error: `Nama ruang ${n} menunjukkan lantai ${floor}; lantai harus 1 atau 2.` };
  if (m[2].length > 2) return { error: 'Nomor ruang maksimal 2 digit.' };
  if (m[2].length === 2 && !m[2].startsWith('1')) {
    return { error: 'Jika nomor ruang 2 digit, angka depannya harus 1 (contoh: 1.10 - 1.19).' };
  }
  if (Number(m[2]) === 0) return { error: `Nomor ruang pada ${n} tidak boleh 0.` };
  return { code: `${g}-${n}`, name: n, floor };
};

/** Pratinjau kode & lantai di form tambah/edit ruang */
const RoomIdentityPreview: React.FC<{ building: string; name: string }> = ({ building, name }) => {
  const id = buildRoomIdentity(building, name);
  if (!name.trim()) return null;
  if ('error' in id) {
    return (
      <div className="rounded-lg bg-rose-50 border border-rose-100 px-3 py-2 text-[11px] text-rose-700">{id.error}</div>
    );
  }
  return (
    <div className="rounded-lg bg-blue-50 border border-blue-100 px-3 py-2 text-[11px] text-slate-600 flex flex-wrap gap-x-4 gap-y-1">
      <span>Kode ruang: <b className="font-mono text-blue-800">{id.code}</b></span>
      <span>Lantai: <b className="text-blue-800">{id.floor}</b></span>
      <span>Tampil sebagai: <b className="text-blue-800">Ruang {id.code.split('-')[0]} {id.name}</b></span>
    </div>
  );
};

export const DataRuangKuliahPage: React.FC = () => {
  const {
    rooms: ctxRooms,
    refreshRooms,
    showToast,
    addBackendRoom,
    updateBackendRoom,
    deleteBackendRoom,
  } = useApp();

  const [searchTerm, setSearchTerm] = useState('');
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingRoom, setEditingRoom] = useState<Room | null>(null);
  const [roomToDelete, setRoomToDelete] = useState<Room | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  // Isian kapasitas disimpan sebagai teks agar kolom kosong tidak berubah jadi 0
  const [newCapacityText, setNewCapacityText] = useState('45');
  const [editCapacityText, setEditCapacityText] = useState('');
  // Data ruang selalu dari database; tidak memakai data contoh offline
  const [dbStatus, setDbStatus] = useState<'loading' | 'ok' | 'error'>('loading');
  useEffect(() => {
    let cancelled = false;
    refreshRooms().then((ok) => {
      if (!cancelled) setDbStatus(ok ? 'ok' : 'error');
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const rooms = dbStatus === 'ok' ? ctxRooms : [];

  // New room form state (sesuai kolom tabel ruang MySQL)
  const [newRoom, setNewRoom] = useState<Partial<Room>>({
    code: '',
    name: '',
    building: 'Gedung H',
    floor: 1,
    capacity: 45,
    facilities: [],
    isAccessible: true,
  });

  // Kode gedung (G/H) dari data ruang database, mis. "Gedung G" -> "G"
  const gedungCode = (r: Room) => (r.building || '').replace(/^Gedung\s+/i, '').trim().toUpperCase();
  const countGedungH = rooms.filter((r) => gedungCode(r) === 'H').length;
  const countGedungG = rooms.filter((r) => gedungCode(r) === 'G').length;

  // Filtered rooms
  const filteredRooms = rooms.filter((r) => {
    // Pencarian hanya di kode ruang, nama ruang (nama_ruang), dan gedung
    const matchesSearch = matchesRoomSearch(searchTerm, {
      code: r.code,
      rawName: rawRoomName(r.name, r.rawName),
      building: r.building,
    });
    return matchesSearch;
  });



  const resetAddRoomForm = () => {
    setNewRoom({
      code: '',
      name: '',
      building: 'Gedung H',
      floor: 1,
      capacity: 45,
      facilities: [],
      isAccessible: true,
    });
    setNewCapacityText('45');
  };

  const closeAddModal = () => {
    resetAddRoomForm();
    setIsAddModalOpen(false);
  };

  const openAddModal = () => {
    resetAddRoomForm();
    setIsAddModalOpen(true);
  };

  const handleAddRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    const identity = buildRoomIdentity(newRoom.building || 'Gedung H', newRoom.name || '');
    if ('error' in identity) {
      showToast(identity.error, 'error');
      return;
    }
    const capacity = parseRoomNumber(newCapacityText, 'Kapasitas', 45, 100);
    if ('error' in capacity) {
      showToast(capacity.error, 'error');
      return;
    }
    // Kode & lantai dibentuk ulang oleh backend dari gedung + nama ruang
    const ok = await addBackendRoom({
      name: identity.name,
      building: (newRoom.building || 'H').replace(/^Gedung\s+/i, ''),
      floor: identity.floor,
      capacity: capacity.value,
      is_accessible: Boolean(newRoom.isAccessible),
    });
    if (ok) {
      setNewRoom({
        code: '',
        name: '',
        building: 'Gedung H',
        floor: 1,
        capacity: 45,
        facilities: [],
        isAccessible: true,
      });
      setNewCapacityText('45');
      setIsAddModalOpen(false);
    }
  };

  const handleSaveEditRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRoom) return;
    // editingRoom.name berisi nilai asli kolom nama_ruang (lihat handleOpenEdit)
    const identity = buildRoomIdentity(editingRoom.building, editingRoom.name);
    if ('error' in identity) {
      showToast(identity.error, 'error');
      return;
    }
    const capacity = parseRoomNumber(editCapacityText, 'Kapasitas', 45, 100);
    if ('error' in capacity) {
      showToast(capacity.error, 'error');
      return;
    }
    const ok = await updateBackendRoom(editingRoom.id, {
      name: identity.name,
      building: editingRoom.building.replace(/^Gedung\s+/i, ''),
      floor: identity.floor,
      capacity: capacity.value,
      is_accessible: Boolean(editingRoom.isAccessible),
    });
    if (ok) setEditingRoom(null);
  };

  const handleConfirmDeleteRoom = async () => {
    if (!roomToDelete || isDeleting) return;
    setIsDeleting(true);
    try {
      const ok = await deleteBackendRoom(roomToDelete.id);
      if (ok) setRoomToDelete(null);
    } finally {
      setIsDeleting(false);
    }
  };

  // Form edit memakai nilai asli dari database (nama_ruang "1.2"), bukan label tampilan "Ruang G 1.2"
  const handleOpenEdit = (room: Room) => {
    setEditingRoom({ ...room, name: rawRoomName(room.name, room.rawName) });
    setEditCapacityText(String(room.capacity ?? ''));
  };

  const [isExporting, setIsExporting] = useState(false);
  const handleExport = async () => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const filename = await apiService.exportRoomsExcel();
      showToast(`Data ruang berhasil diekspor (${filename}).`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal mengekspor data ruang.', 'error');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="space-y-5 max-w-7xl mx-auto pb-8">
      {/* 3 Metric KPI Cards (gaya sama dengan Utilisasi & Ketersediaan Ruang) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Total Ruang Terdata</span>
            <div className="w-7 h-7 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
              <Boxes className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-xl font-bold text-slate-900">{rooms.length}</span>
            <span className="text-xs font-medium text-slate-500">Ruangan</span>
          </div>
        </div>
        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Ruang Gedung H</span>
            <div className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <Building2 className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-xl font-bold text-emerald-700">{countGedungH}</span>
            <span className="text-xs font-medium text-slate-500">Ruangan</span>
          </div>
        </div>
        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Ruang Gedung G</span>
            <div className="w-7 h-7 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
              <Building2 className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-xl font-bold text-blue-700">{countGedungG}</span>
            <span className="text-xs font-medium text-slate-500">Ruangan</span>
          </div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white p-3.5 rounded-xl border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Cari kode ruang, nama ruang, atau gedung..."
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
            }}
            className="w-full pl-9 pr-4 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-slate-700 placeholder-slate-400"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => void handleExport()}
            disabled={isExporting || dbStatus !== 'ok'}
            className="h-9 flex items-center gap-1.5 px-3 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
          >
            <Download className="w-3.5 h-3.5 text-slate-500" />
            <span>{isExporting ? 'Mengekspor...' : 'Export Data Ruang'}</span>
          </button>
          <button
            onClick={openAddModal}
            className="h-9 flex items-center gap-2 px-3.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-sm transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Tambah Ruang Baru</span>
          </button>
        </div>
      </div>

      {/* Room Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {filteredRooms.map((room) => {
          return (
            <div
              key={room.id}
              className="bg-white rounded-xl border border-slate-200 shadow-xs hover:shadow-md transition-shadow flex flex-col justify-between overflow-hidden"
            >
              <div className="p-4 space-y-3">
                {/* Header Room Card */}
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-slate-800 leading-snug">
                      {room.name}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {room.building} Lantai {room.floor}
                    </p>
                  </div>
                </div>

                {/* Capacity Badge */}
                <div className="bg-slate-50 border border-slate-100 rounded-lg p-2.5 flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <Armchair className="w-4 h-4 text-slate-600" />
                    <span className="font-semibold text-slate-800">Kapasitas {room.capacity} Mahasiswa</span>
                  </div>
                </div>

                {/* Accessibility */}
                <div className="pt-1 flex items-center gap-2 text-xs text-slate-500">
                  {room.isAccessible ? (
                    <Accessibility className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  ) : (
                    <StairsIcon className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  )}
                  <span className="truncate">
                    {room.isAccessible
                      ? 'Ramah Disabilitas (Akses Datar / Lantai 1)'
                      : 'Akses Tangga Gedung'}
                  </span>
                </div>
              </div>

              {/* Action Buttons Footer */}
              <div className="p-3 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-1">
                <button
                  onClick={() => handleOpenEdit(room)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-blue-700 py-1 px-2 rounded hover:bg-blue-50 transition-colors"
                >
                  <Edit2 className="w-3.5 h-3.5" />
                  <span>Edit</span>
                </button>
                <button
                  onClick={() => setRoomToDelete(room)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-rose-600 hover:text-rose-700 py-1 px-2 rounded hover:bg-rose-50 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Hapus</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Ringkasan jumlah (semua data ditampilkan, cukup di-scroll) */}
      <div className="pt-2 text-xs text-slate-500">
        {dbStatus === 'loading' && 'Memuat data ruang...'}
        {dbStatus === 'error' && (
          <span className="text-rose-600 font-semibold">
            Gagal memuat data ruang. Silakan muat ulang halaman, atau hubungi admin bila masalah berlanjut.
          </span>
        )}
        {dbStatus === 'ok' && (
          <>
            Menampilkan <span className="font-semibold text-slate-700">{filteredRooms.length}</span> dari{' '}
            <span className="font-semibold text-slate-700">{rooms.length}</span> ruang terdaftar
          </>
        )}
      </div>

      {/* Modal Tambah Ruang Baru */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl shadow-xl max-w-lg w-full overflow-hidden border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between p-5 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-600 flex items-center justify-center">
                  <Building2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-800">
                    Tambah Ruang Perkuliahan Baru
                  </h3>
                </div>
              </div>
              <button
                onClick={closeAddModal}
                className="w-7 h-7 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAddRoom} noValidate className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Gedung *
                  </label>
                  <select
                    value={newRoom.building}
                    onChange={(e) => setNewRoom({ ...newRoom, building: e.target.value })}
                    className="w-full text-xs px-2.5 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="Gedung H">Gedung H</option>
                    <option value="Gedung G">Gedung G</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nama Ruang *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Format lantai.nomor, contoh: 1.7"
                    value={newRoom.name}
                    onChange={(e) => setNewRoom({ ...newRoom, name: e.target.value })}
                    className="w-full text-xs px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <RoomIdentityPreview building={newRoom.building || 'Gedung H'} name={newRoom.name || ''} />

              <div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Kapasitas Kursi (Mahasiswa) *
                  </label>
                  <input
                    type="number"
                    required
                    min={45}
                    max={100}
                    step={1}
                    inputMode="numeric"
                    value={newCapacityText}
                    onChange={(e) => setNewCapacityText(e.target.value)}
                    className="w-full text-xs px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>


              {/* Aksesibilitas & Fasilitas Ruangan */}
              <div className="space-y-2.5 pt-1">
                <label className="flex items-center gap-2.5 p-2.5 rounded-xl border border-blue-100 bg-blue-50/50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(newRoom.isAccessible)}
                    onChange={(e) => setNewRoom({ ...newRoom, isAccessible: e.target.checked })}
                    className="w-4 h-4 rounded text-blue-700 border-slate-300"
                  />
                  <span className="text-xs font-semibold text-slate-800">
                    Ramah Disabilitas (Akses Datar / Lantai 1)
                  </span>
                </label>

              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={closeAddModal}
                  className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 shadow-sm transition-colors"
                >
                  Simpan Ruangan Baru
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Edit Ruang */}
      {editingRoom && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl shadow-xl max-w-md w-full overflow-hidden border border-slate-200">
            <div className="flex items-center justify-between p-5 border-b border-slate-100">
              <h3 className="text-base font-bold text-slate-800">Edit Ruang: {editingRoom.code}</h3>
              <button onClick={() => setEditingRoom(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEditRoom} noValidate className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Gedung</label>
                  <select
                    value={editingRoom.building}
                    onChange={(e) => setEditingRoom({ ...editingRoom, building: e.target.value })}
                    className="w-full text-xs px-2.5 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="Gedung H">Gedung H</option>
                    <option value="Gedung G">Gedung G</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Ruang</label>
                  <input
                    type="text"
                    required
                    placeholder="Format lantai.nomor, mis. 1.7"
                    value={editingRoom.name}
                    onChange={(e) => setEditingRoom({ ...editingRoom, name: e.target.value })}
                    className="w-full text-xs px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>
              <RoomIdentityPreview building={editingRoom.building} name={editingRoom.name} />
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Kapasitas Kursi (Mhs)</label>
                <input
                  type="number"
                  min={45}
                  max={100}
                  required
                  step={1}
                  inputMode="numeric"
                  value={editCapacityText}
                  onChange={(e) => setEditCapacityText(e.target.value)}
                  className="w-full text-xs px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <label className="flex items-center gap-2.5 p-2.5 rounded-xl border border-blue-100 bg-blue-50/50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(editingRoom.isAccessible)}
                  onChange={(e) => setEditingRoom({ ...editingRoom, isAccessible: e.target.checked })}
                  className="w-4 h-4 rounded text-blue-700 border-slate-300"
                />
                <span className="text-xs font-semibold text-slate-800">
                  Ramah Disabilitas (Akses Datar / Lantai 1)
                </span>
              </label>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button type="button" onClick={() => setEditingRoom(null)} className="px-3.5 py-2 text-xs text-slate-600 hover:bg-slate-100 rounded-lg">
                  Batal
                </button>
                <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg">
                  Simpan Perubahan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Konfirmasi Hapus Ruang */}
      {roomToDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="hapus-ruang-title"
        >
          <div className="bg-white rounded-2xl shadow-xl max-w-sm w-full overflow-hidden border border-slate-200">
            <div className="p-5 flex gap-3">
              <div className="w-10 h-10 rounded-full bg-rose-50 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-rose-600" />
              </div>
              <div className="space-y-1.5 min-w-0">
                <h3 id="hapus-ruang-title" className="text-base font-bold text-slate-800">
                  Hapus {roomToDelete.name}?
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Ruang dengan kode <b className="font-mono">{roomToDelete.code}</b> ({roomToDelete.building}, Lantai{' '}
                  {roomToDelete.floor}) akan dihapus permanen dari database.
                </p>
                <p className="text-xs text-rose-700 bg-rose-50 border border-rose-100 rounded-lg px-2.5 py-2 leading-relaxed">
                  Semua jadwal kuliah, pertemuan, dan riwayat perubahan yang memakai ruang ini juga ikut terhapus.
                  Tindakan ini tidak bisa dibatalkan.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 px-5 py-3 bg-slate-50 border-t border-slate-100">
              <button
                type="button"
                autoFocus
                disabled={isDeleting}
                onClick={() => setRoomToDelete(null)}
                className="px-3.5 py-2 text-xs text-slate-600 hover:bg-slate-100 rounded-lg disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => void handleConfirmDeleteRoom()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg disabled:opacity-60"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {isDeleting ? 'Menghapus...' : 'Ya, Hapus Ruang'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

