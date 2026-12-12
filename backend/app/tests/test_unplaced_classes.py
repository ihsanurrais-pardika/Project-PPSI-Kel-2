"""Memastikan kelas yang tidak muat tidak menggagalkan penyusunan jadwal kelas lain."""

from app.engine.diagnostics import ScheduleDiagnostics
from app.engine.evaluator import check_hard_constraint_violations
from app.engine.initial_schedule import max_classes_per_room
from app.engine.scheduler import CPSATSchedulerService
from app.models.domain import CourseClass, Lecturer, Room, SolverConfig, StudentGroup
from app.tests.test_engine_quality import make_fti_day_slots

HARI = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat"]


def _data(jumlah_besar, ukuran_lain=()):
    ukuran = [50] * jumlah_besar + list(ukuran_lain)
    kelas = [
        CourseClass(
            id=f"k{i}", code=f"MK{i}", name=f"Kuliah {i}", class_label="A", department="TK",
            semester=1, size=n, duration=1, sks=2, lecturer_ids=[f"d{i % 15}"],
            group_ids=[f"g{i % 12}"],
        )
        for i, n in enumerate(ukuran)
    ]
    ruang = [
        Room(id="kecil1", name="1.6", capacity=45, room_type="Umum"),
        Room(id="kecil2", name="1.7", capacity=45, room_type="Umum"),
        Room(id="besar", name="1.1", capacity=60, room_type="Umum"),
    ]
    dosen = [Lecturer(id=f"d{i}", name=f"Dosen {i}", department="TK") for i in range(15)]
    rombel = [StudentGroup(id=f"g{i}", name=f"R{i}", department="TK", semester=1) for i in range(12)]
    return kelas, ruang, make_fti_day_slots(HARI), dosen, rombel


def _susun(data):
    return CPSATSchedulerService(config=SolverConfig(max_time_in_seconds=12.0)).solve(*data)


def test_satu_kelas_terlalu_besar_tidak_menggagalkan_kelas_lain():
    data = _data(3, [89, 40, 40])
    hasil = _susun(data)

    assert hasil.status == "FEASIBLE"
    assert (hasil.scheduled_classes, hasil.total_classes) == (5, 6)
    (tidak_muat,) = hasil.unplaced_classes
    assert tidak_muat.class_id == "k3"
    assert "89" in tidak_muat.reason and "60" in tidak_muat.reason
    assert hasil.diagnostics.unassigned_classes == ["k3"]


def test_kelas_besar_melebihi_ruang_besar_tetap_menghasilkan_jadwal():
    data = _data(30, [40] * 10)
    kelas, ruang, slot, dosen, rombel = data
    batas = max_classes_per_room(2, slot)
    assert batas < 30

    hasil = _susun(data)

    assert hasil.status == "FEASIBLE"
    assert hasil.total_classes == 40
    assert hasil.scheduled_classes == batas + 10
    assert len(hasil.unplaced_classes) == 30 - batas
    assert all(k.size == 50 and "1.1" in k.reason for k in hasil.unplaced_classes)

    penempatan = {s.class_id: (s.room_id, s.slot_ids[0]) for s in hasil.schedule}
    terjadwal = [k for k in kelas if k.id in penempatan]
    assert not check_hard_constraint_violations(penempatan, terjadwal, ruang, slot, dosen, rombel)


def test_kekurangan_ruang_besar_dilaporkan_sebelum_penyusunan():
    catatan = ScheduleDiagnostics.run_preflight_checks(*_data(30, [40] * 10)).conflict_notes
    assert any("[LARGE_ROOM_SHORTAGE]" in c and "30 kelas" in c for c in catatan)

    catatan = ScheduleDiagnostics.run_preflight_checks(*_data(5, [40] * 10)).conflict_notes
    assert not any("[LARGE_ROOM_SHORTAGE]" in c for c in catatan)


def test_semua_kelas_muat_tidak_menyisakan_daftar():
    hasil = _susun(_data(5, [40] * 35))
    assert hasil.scheduled_classes == hasil.total_classes == 40
    assert hasil.unplaced_classes == []


def test_tidak_ada_kelas_yang_muat():
    hasil = _susun(_data(0, [89, 90]))
    assert hasil.status == "INFEASIBLE"
    assert hasil.schedule == []
    assert len(hasil.unplaced_classes) == 2
