"""
Test Modul Ruang (Admin): validasi data ruang, ramah disabilitas, pencarian ruang kosong,
ekspor inventaris/matriks/laporan utilisasi, dan penanda perubahan data (auto-sync).

Semua test berjalan tanpa koneksi MySQL:
- InMemoryDataStore untuk endpoint yang memakai store,
- store tiruan untuk memeriksa pemetaan galat di route,
- validasi pencarian ruang kosong yang terjadi sebelum query database.
"""

import io
import os
import sys
from datetime import date, timedelta

import pytest
from openpyxl import load_workbook

backend_dir = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from app import pertemuan_service  # noqa: E402
from app.db.memory_store import data_store  # noqa: E402
from app.db.mysql_store import MySQLDataStore  # noqa: E402
from app.dependencies import get_store  # noqa: E402
from app.main import app  # noqa: E402
from app.tests.klien_peran import KlienPeran  # noqa: E402
from app.room_exports import MATRIX_SESSIONS, build_room_matrix_excel  # noqa: E402

client = KlienPeran(app, "admin")


def _use_store(store):
    """Pasang store untuk route; kembalikan fungsi untuk memulihkan override sebelumnya."""
    had_prev = get_store in app.dependency_overrides
    prev = app.dependency_overrides.get(get_store)
    app.dependency_overrides[get_store] = lambda: store

    def restore():
        if had_prev:
            app.dependency_overrides[get_store] = prev
        else:
            app.dependency_overrides.pop(get_store, None)

    return restore


@pytest.fixture
def memory_store():
    data_store.reset_to_csv()
    data_store.latest_schedule_result = None
    restore = _use_store(data_store)
    yield data_store
    restore()
    data_store.reset_to_csv()
    data_store.latest_schedule_result = None


def _next_weekday(start: date) -> date:
    d = start
    while d.weekday() > 4:
        d += timedelta(days=1)
    return d


# ── Validasi data ruang (tambah & edit) ───────────────────────────────────────
class TestRoomPayloadValidation:
    normalize = staticmethod(MySQLDataStore._normalize_room_payload)

    def test_create_valid_with_defaults(self):
        out = self.normalize({"name": " 2.1 ", "building": "Gedung H", "floor": 2, "capacity": 40}, partial=False)
        assert out == {"nama_ruang": "2.1", "gedung": "H", "lantai": 2, "kapasitas": 40}

    def test_create_requires_name(self):
        with pytest.raises(ValueError, match="Nama ruang wajib diisi"):
            self.normalize({"code": "H-1.1", "floor": 1, "capacity": 40}, partial=False)

    def test_create_floor_optional(self):
        out = self.normalize({"name": "1.1", "capacity": 40}, partial=False)
        assert "lantai" not in out and out["kapasitas"] == 40

    def test_input_code_is_ignored(self):
        out = self.normalize({"code": "G-9.9", "name": "1.1", "capacity": 40}, partial=False)
        assert "kode_ruang" not in out

    @pytest.mark.parametrize("cap", [-5, 101])
    def test_capacity_out_of_range(self, cap):
        with pytest.raises(ValueError, match="Kapasitas harus antara 1 dan 100"):
            self.normalize({"name": "1.1", "floor": 1, "capacity": cap}, partial=False)

    @pytest.mark.parametrize("field, label", [("capacity", "Kapasitas"), ("floor", "Lantai")])
    @pytest.mark.parametrize("partial", [False, True])
    def test_zero_rejected(self, field, label, partial):
        payload = {"name": "1.1", "floor": 1, "capacity": 40, field: 0}
        with pytest.raises(ValueError, match=f"{label} tidak boleh 0"):
            self.normalize(payload, partial=partial)

    @pytest.mark.parametrize("floor", [-1, 3])
    def test_floor_out_of_range(self, floor):
        with pytest.raises(ValueError, match="Lantai harus antara 1 dan 2"):
            self.normalize({"name": "1.1", "floor": floor, "capacity": 40}, partial=False)

    @pytest.mark.parametrize("value", ["banyak", "4o", "40.5", 40.5, True])
    def test_non_numeric_rejected(self, value):
        with pytest.raises(ValueError, match="Kapasitas harus berupa angka bulat"):
            self.normalize({"name": "1.1", "floor": 1, "capacity": value}, partial=False)

    def test_create_requires_capacity(self):
        with pytest.raises(ValueError, match="Kapasitas wajib diisi"):
            self.normalize({"name": "1.1", "floor": 1}, partial=False)

    def test_blank_string_is_required_error(self):
        with pytest.raises(ValueError, match="Kapasitas wajib diisi"):
            self.normalize({"capacity": "  "}, partial=True)

    def test_numeric_string_accepted(self):
        out = self.normalize({"name": "1.1", "floor": "2", "capacity": "40"}, partial=False)
        assert out["lantai"] == 2 and out["kapasitas"] == 40


    def test_boundaries_accepted(self):
        out = self.normalize({"name": "2.3", "floor": 2, "capacity": 100}, partial=False)
        assert out["lantai"] == 2 and out["kapasitas"] == 100
        assert self.normalize({"name": "1.1", "floor": 1, "capacity": 1}, partial=False)["kapasitas"] == 1

    def test_partial_only_sends_given_fields(self):
        assert self.normalize({"capacity": 55}, partial=True) == {"kapasitas": 55}

    def test_partial_rejects_blank_name(self):
        with pytest.raises(ValueError, match="Nama ruang tidak boleh kosong"):
            self.normalize({"name": "   "}, partial=True)


class TestRoomIdentity:
    """Kode ruang dibentuk otomatis dari gedung + nama ruang (lantai.nomor)."""
    ident = staticmethod(MySQLDataStore._room_identity)

    @pytest.mark.parametrize("gedung, nama, kode, lantai", [
        ("H", "1.7", "H-1.7", 1),
        ("Gedung G", "G-1.7", "G-1.7", 1),
        ("h", "Ruang H 2.10", "H-2.10", 2),
    ])
    def test_builds_code(self, gedung, nama, kode, lantai):
        out = self.ident(gedung, nama, None)
        assert out["kode_ruang"] == kode and out["lantai"] == lantai

    @pytest.mark.parametrize("gedung, nama, lantai, pesan", [
        ("H", "G-1.7", None, "tidak sesuai dengan Gedung H"),
        ("H", "abc", None, "berformat lantai.nomor"),
        ("H", "3.1", None, "lantai harus 1 atau 2"),
        ("H", "2.7", 1, "bukan lantai 1"),
        ("H", "1.0", None, "Nomor ruang pada 1.0 tidak boleh 0"),
        ("G", "2.00", None, "Nomor ruang pada 2.00 tidak boleh 0"),
    ])
    def test_rejects_inconsistent(self, gedung, nama, lantai, pesan):
        with pytest.raises(ValueError, match=pesan):
            self.ident(gedung, nama, lantai)


class TestAccessibleFlag:
    read = staticmethod(MySQLDataStore._read_accessible_flag)

    def test_reads_both_keys(self):
        assert self.read({"is_accessible": True}) is True
        assert self.read({"ramah_disabilitas": False}) is False

    def test_db_column_name_wins(self):
        assert self.read({"ramah_disabilitas": False, "is_accessible": True}) is False

    def test_absent_is_none(self):
        assert self.read({"code": "H-1.1"}) is None


# ── Pemetaan galat route tambah/edit ruang ────────────────────────────────────
class _FakeRoomStore:
    def add_room(self, payload):
        raise ValueError("Kode ruang H-1.8 sudah terdaftar.")

    def update_room(self, room_id, payload):
        if room_id == "404":
            return None
        raise ValueError("Kode ruang H-1.8 sudah terdaftar.")


class TestRoomPayloadApi:
    """Isian bukan angka sampai ke validator store (400 berpesan jelas), bukan 422 Pydantic."""

    def setup_method(self):
        self.restore = _use_store(MySQLDataStore())

    def teardown_method(self):
        self.restore()

    @pytest.mark.parametrize(
        "body, pesan",
        [
            ({"name": "1.9", "building": "H", "floor": 1, "capacity": "abc"}, "Kapasitas harus berupa angka bulat."),
            ({"name": "1.9", "building": "H", "floor": 0, "capacity": 40}, "Lantai tidak boleh 0."),
            ({"name": "1.9", "building": "H", "floor": 1}, "Kapasitas wajib diisi."),
        ],
    )
    def test_add_room_invalid_numbers(self, body, pesan):
        # Validasi terjadi sebelum koneksi database dibuka
        r = client.post("/api/rooms", json=body)
        assert r.status_code == 400
        assert r.json()["detail"] == pesan


class TestRoomRoutesErrors:
    def setup_method(self):
        self.restore = _use_store(_FakeRoomStore())

    def teardown_method(self):
        self.restore()

    def test_update_duplicate_code_returns_400_with_message(self):
        r = client.put("/api/rooms/2", json={"code": "H-1.8"})
        assert r.status_code == 400
        assert r.json()["detail"] == "Kode ruang H-1.8 sudah terdaftar."

    def test_update_missing_room_returns_404(self):
        r = client.put("/api/rooms/404", json={"capacity": 40})
        assert r.status_code == 404

    def test_add_duplicate_code_returns_400(self):
        r = client.post("/api/rooms", json={"code": "H-1.8", "capacity": 40})
        assert r.status_code == 400


# ── Cari ruang kosong: validasi masukan (sebelum query database) ─────────────
class TestFindAvailableRoomsValidation:
    def test_requires_date_or_day(self):
        r = client.get("/api/rooms/available", params={"jam_mulai": "07:30", "jam_selesai": "09:10"})
        assert r.status_code == 400
        assert "tanggal atau hari" in r.json()["detail"]

    def test_rejects_past_date(self):
        past = _next_weekday(date.today() - timedelta(days=14)).isoformat()
        r = client.get("/api/rooms/available", params={"tanggal": past, "jam_mulai": "07:30", "jam_selesai": "09:10"})
        assert r.status_code == 400
        assert "mulai hari ini" in r.json()["detail"]

    def test_rejects_weekend(self):
        d = date.today() + timedelta(days=7)
        saturday = d + timedelta(days=(5 - d.weekday()) % 7)
        r = client.get(
            "/api/rooms/available", params={"tanggal": saturday.isoformat(), "jam_mulai": "07:30", "jam_selesai": "09:10"}
        )
        assert r.status_code == 400
        assert "Senin sampai Jumat" in r.json()["detail"]

    @pytest.mark.parametrize(
        "params, pesan",
        [
            ({"hari": "Senin", "jam_mulai": "10:00", "jam_selesai": "09:00"}, "Jam selesai harus lebih akhir"),
            ({"hari": "Senin", "jam_mulai": "ab", "jam_selesai": "09:00"}, "Format jam tidak valid"),
            ({"hari": "Sabtu", "jam_mulai": "07:30", "jam_selesai": "09:10"}, "Hari harus Senin sampai Jumat"),
            ({"tanggal": "2026-13-40", "jam_mulai": "07:30", "jam_selesai": "09:10"}, "Format tanggal tidak valid"),
        ],
    )
    def test_invalid_inputs(self, params, pesan):
        r = client.get("/api/rooms/available", params=params)
        assert r.status_code == 400
        assert pesan in r.json()["detail"]

    def test_replacement_window_rejects_past_date(self):
        past = _next_weekday(date.today() - timedelta(days=14)).isoformat()
        with pytest.raises(pertemuan_service.PertemuanError, match="sebelum hari ini"):
            pertemuan_service._validate_window(past, "07:30", "09:10")


# ── Slot matriks 50 menit (sama dengan heatmap) ───────────────────────────────
class TestMatrixSlots:
    def test_eleven_fifty_minute_slots_with_ishoma(self):
        assert len(MATRIX_SESSIONS) == 11
        starts = [s for _, s, _ in MATRIX_SESSIONS]
        assert starts[0] == "07:30" and MATRIX_SESSIONS[-1][2] == "17:40"
        assert "12:30" not in starts  # ishoma 12:30-13:30 bukan slot kuliah
        assert "13:30" in starts

    def test_builder_marks_free_and_lists_overlapping_classes(self):
        rooms = [{"code": "H-1.7", "building": "Gedung H", "floor": 1, "capacity": 45}]
        schedule = [
            {"room_code": "H-1.7", "day": "Selasa", "start_time": "07:30", "end_time": "10:00",
             "course_code": "DSI1", "course_name": "Machine Learning", "class_label": "B",
             "department": "SI", "lecturer_names": ["Dosen A"]},
            {"room_code": "H-1.7", "day": "Selasa", "start_time": "09:50", "end_time": "10:50",
             "course_code": "DIF2", "course_name": "Aljabar Linier", "class_label": "A",
             "department": "IF", "lecturer_names": []},
        ]
        content = build_room_matrix_excel(
            rooms, schedule, active_day="Selasa", day_dates={"Selasa": "2026-12-01", "Senin": "2026-11-30"}
        )
        wb = load_workbook(io.BytesIO(content))
        assert wb.sheetnames[0] == "Selasa 01-12-2026"
        ws = wb["Selasa 01-12-2026"]
        slot_0910 = ws.cell(row=5, column=4 + 2).value  # slot 3: 09:10-10:00
        assert "Machine Learning" in slot_0910 and "Aljabar Linier" in slot_0910
        assert ws.cell(row=5, column=4 + 6).value == "Kosong"  # slot 7: 13:30-14:20
        assert ws.cell(row=5, column=4 + len(MATRIX_SESSIONS)).value == "4/11"


# ── Ekspor & penanda perubahan (InMemoryDataStore) ────────────────────────────
class TestExportsAndFingerprint:
    def test_export_rooms_excel(self, memory_store):
        r = client.get("/api/rooms/export-excel")
        assert r.status_code == 200
        ws = load_workbook(io.BytesIO(r.content)).active
        assert [c.value for c in ws[4]][:3] == ["No", "Kode Ruang", "Nama Ruang"]
        assert ws.max_row - 4 == len(memory_store.get_rooms())

    def test_export_matrix_excel_weekly(self, memory_store):
        r = client.get("/api/rooms/matrix/export-excel", params={"hari": "Rabu"})
        assert r.status_code == 200
        wb = load_workbook(io.BytesIO(r.content))
        assert wb.sheetnames == ["Rabu", "Senin", "Selasa", "Kamis", "Jumat"]
        header = [c.value for c in wb["Rabu"][4]]
        assert len(header) == 3 + len(MATRIX_SESSIONS) + 1

    def test_export_utilization_pdf(self, memory_store):
        r = client.get("/api/rooms/utilization/export-pdf", params={"day": "Senin"})
        assert r.status_code == 200
        assert r.content[:5] == b"%PDF-"

    def test_utilization_by_date_needs_database_mode(self, memory_store):
        r = client.get("/api/rooms/utilization", params={"tanggal": date.today().isoformat()})
        assert r.status_code == 400
        assert "mode database" in r.json()["detail"]

    def test_fingerprint_stable_and_changes_on_data_change(self, memory_store):
        fp1 = client.get("/api/rooms/utilization/fingerprint").json()["fingerprint"]
        fp2 = client.get("/api/rooms/utilization/fingerprint").json()["fingerprint"]
        assert fp1 == fp2
        memory_store.rooms[0].capacity += 1
        fp3 = client.get("/api/rooms/utilization/fingerprint").json()["fingerprint"]
        assert fp3 != fp1
