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
  Filter,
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

export const InventarisRuangPage: React.FC = () => {
  const {
    rooms: ctxRooms,
    refreshRooms,
    showToast,
    addBackendRoom,
    updateBackendRoom,
    deleteBackendRoom,
  } = useApp();

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedBuilding, setSelectedBuilding] = useState('Semua');
  const [selectedFloor, setSelectedFloor] = useState('Semua');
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
    const matchesBuilding =
      selectedBuilding === 'Semua' || gedungCode(r) === selectedBuilding.replace(/^Gedung\s+/i, '').toUpperCase();
    const matchesFloor =
      selectedFloor === 'Semua' || r.floor === Number(selectedFloor);
    return matchesSearch && matchesBuilding && matchesFloor;
  });



  const handleAddRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRoom.code || !newRoom.name) {
      showToast('Harap lengkapi kode dan nama ruangan!', 'error');
      return;
    }
    const floor = parseRoomNumber(String(newRoom.floor ?? ''), 'Lantai', 1, 2);
    const capacity = parseRoomNumber(newCapacityText, 'Kapasitas', 1, 100);
    if ('error' in floor || 'error' in capacity) {
      showToast('error' in floor ? floor.error : (capacity as { error: string }).error, 'error');
      return;
    }
    const ok = await addBackendRoom({
      code: newRoom.code.trim(),
      name: newRoom.name.trim(),
      building: (newRoom.building || 'H').replace(/^Gedung\s+/i, ''),
      floor: floor.value,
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
    if (!editingRoom.code.trim() || !editingRoom.name.trim()) {
      showToast('Kode dan nama ruang tidak boleh kosong.', 'error');
      return;
    }
    const floor = parseRoomNumber(String(editingRoom.floor ?? ''), 'Lantai', 1, 2);
    const capacity = parseRoomNumber(editCapacityText, 'Kapasitas', 1, 100);
    if ('error' in floor || 'error' in capacity) {
      showToast('error' in floor ? floor.error : (capacity as { error: string }).error, 'error');
      return;
    }
    const ok = await updateBackendRoom(editingRoom.id, {
      code: editingRoom.code.trim(),
      // editingRoom.name berisi nilai asli kolom nama_ruang (lihat handleOpenEdit)
      name: editingRoom.name.trim(),
      building: editingRoom.building.replace(/^Gedung\s+/i, ''),
      floor: floor.value,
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
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={() => void handleExport()}
            disabled={isExporting || dbStatus !== 'ok'}
            className="flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 shadow-sm transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
          >
            <Download className="w-4 h-4 text-slate-500" />
            <span>{isExporting ? 'Mengekspor...' : 'Export Data Ruang'}</span>
          </button>
          <button
            onClick={() => setIsAddModalOpen(true)}
            className="flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 shadow-md shadow-blue-700/20 transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Tambah Ruang Baru</span>
          </button>
        </div>
      </div>

      {/* 3 Metric KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">
              Total Ruang Terdata
            </span>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-2xl font-bold text-slate-800">{rooms.length}</span>
              <span className="text-xs text-slate-500">Ruangan</span>
            </div>
          </div>
          <div className="w-10 h-10 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
            <Boxes className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">
              Ruang Gedung H
            </span>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-2xl font-bold text-emerald-600">{countGedungH}</span>
              <span className="text-xs text-slate-500">Ruangan</span>
            </div>
          </div>
          <div className="w-10 h-10 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
            <Building2 className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">
              Ruang Gedung G
            </span>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-2xl font-bold text-blue-700">{countGedungG}</span>
              <span className="text-xs text-slate-500">Ruangan</span>
            </div>
          </div>
          <div className="w-10 h-10 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
            <Building2 className="w-5 h-5" />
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

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <Filter className="w-3.5 h-3.5" />
            <span>Filter:</span>
          </div>

          <select
            value={selectedBuilding}
            onChange={(e) => {
              setSelectedBuilding(e.target.value);
            }}
            className="text-xs border border-slate-200 rounded-lg px-2.5 py-2 text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="Semua">Semua Gedung</option>
            <option value="Gedung G">Gedung G</option>
            <option value="Gedung H">Gedung H</option>
          </select>

          <select
            value={selectedFloor}
            onChange={(e) => {
              setSelectedFloor(e.target.value);
            }}
            className="text-xs border border-slate-200 rounded-lg px-2.5 py-2 text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="Semua">Semua Lantai</option>
            <option value="1">Lantai 1</option>
            <option value="2">Lantai 2</option>
          </select>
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
        {dbStatus === 'loading' && 'Memuat data ruang dari database...'}
        {dbStatus === 'error' && (
          <span className="text-rose-600 font-semibold">
            Gagal memuat data ruang dari database. Pastikan server backend berjalan, lalu muat ulang halaman.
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
                onClick={() => setIsAddModalOpen(false)}
                className="w-7 h-7 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAddRoom} noValidate className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Kode Ruang *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Contoh: G-205 / LAB-TK-03"
                    value={newRoom.code}
                    onChange={(e) => setNewRoom({ ...newRoom, code: e.target.value })}
                    className="w-full text-xs px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Kapasitas Kursi (Mhs) *
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    max={100}
                    step={1}
                    inputMode="numeric"
                    value={newCapacityText}
                    onChange={(e) => setNewCapacityText(e.target.value)}
                    className="w-full text-xs px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Ruang / Laboratorium *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Contoh: Ruang Teori Multimedia / Lab Robotika Terpadu"
                  value={newRoom.name}
                  onChange={(e) => setNewRoom({ ...newRoom, name: e.target.value })}
                  className="w-full text-xs px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Gedung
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
                    Lantai
                  </label>
                  <select
                    value={newRoom.floor}
                    onChange={(e) =>
                      setNewRoom({ ...newRoom, floor: Number(e.target.value) })
                    }
                    className="w-full text-xs px-2.5 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value={1}>Lantai 1</option>
                    <option value={2}>Lantai 2</option>
                  </select>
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
                  onClick={() => setIsAddModalOpen(false)}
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
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Kode Ruang</label>
                  <input
                    type="text"
                    required
                    value={editingRoom.code}
                    onChange={(e) => setEditingRoom({ ...editingRoom, code: e.target.value })}
                    className="w-full text-xs px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Kapasitas</label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    required
                    step={1}
                    inputMode="numeric"
                    value={editCapacityText}
                    onChange={(e) => setEditCapacityText(e.target.value)}
                    className="w-full text-xs px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Ruang</label>
                <input
                  type="text"
                  required
                  value={editingRoom.name}
                  onChange={(e) => setEditingRoom({ ...editingRoom, name: e.target.value })}
                  className="w-full text-xs px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Gedung</label>
                  <select
                    value={editingRoom.building}
                    onChange={(e) => setEditingRoom({ ...editingRoom, building: e.target.value })}
                    className="w-full text-xs px-2.5 py-2 border border-slate-200 rounded-lg"
                  >
                    <option value="Gedung H">Gedung H</option>
                    <option value="Gedung G">Gedung G</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Lantai</label>
                  <select
                    value={editingRoom.floor}
                    onChange={(e) => setEditingRoom({ ...editingRoom, floor: Number(e.target.value) })}
                    className="w-full text-xs px-2.5 py-2 border border-slate-200 rounded-lg"
                  >
                    <option value={1}>Lantai 1</option>
                    <option value={2}>Lantai 2</option>
                  </select>
                </div>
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
                  Hapus ruang {roomToDelete.code}?
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {roomToDelete.name} ({roomToDelete.building}, Lantai {roomToDelete.floor}) akan dihapus permanen
                  dari database.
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

