"""
System-Tester Verification Suite untuk Kualitas Engine CP-SAT, Evaluator Terpadu,
Anti-Bentrok Jam Aktual, Jeda Sholat Jumat, Aksesibilitas Lantai 1, dan LNS Fix-and-Optimize.
"""

from app.db.memory_store import InMemoryDataStore
from app.engine.diagnostics import ScheduleDiagnostics
from app.engine.evaluator import (
    check_hard_constraint_violations,
    evaluate_schedule_outputs,
)
from app.engine.manual_schedule import scan_schedule_issues
from app.engine.scheduler import CPSATSchedulerService
from app.models.domain import (
    CourseClass,
    Lecturer,
    ObjectiveWeights,
    Room,
    RoomType,
    SolverConfig,
    StudentGroup,
    TimeSlot,
)


def make_fti_day_slots(days=None) -> list[TimeSlot]:
    """Membuat slot FTI asli yang jamnya saling beririsan (09:10 vs 10:00 vs 11:10)."""
    days = days or ["Senin", "Selasa", "Rabu", "Kamis", "Jumat"]
    time_labels = [
        "07:30-09:10",
        "09:10-10:50",
        "10:00-11:40",
        "11:10-12:50",
        "13:30-15:10",
        "16:00-17:40",
    ]
    slots: list[TimeSlot] = []
    idx = 0
    for day in days:
        for d_idx, lbl in enumerate(time_labels):
            slots.append(
                TimeSlot(
                    id=f"slot_{day[:3].lower()}_{d_idx+1}",
                    index=idx,
                    day=day,
                    daily_index=d_idx,
                    time_label=lbl,
                )
            )
            idx += 1
    return slots


def test_clock_overlap_prevention_on_fti_grid():
    """Kelas 3 SKS & 2 SKS di slot FTI yang jamnya beririsan tidak boleh saling menabrak."""
    slots = make_fti_day_slots(["Senin"])
    rooms = [Room(id="r1", name="H-1.7", capacity=50, room_type="Umum", floor=1)]
    lecturers = [
        Lecturer(id="d1", name="Dosen 1", department="IF"),
        Lecturer(id="d2", name="Dosen 2", department="IF"),
        Lecturer(id="d3", name="Dosen 3", department="IF"),
        Lecturer(id="d4", name="Dosen 4", department="IF"),
    ]
    groups = [
        StudentGroup(id="g1", name="IF-1", department="IF", semester=1),
        StudentGroup(id="g2", name="IF-2", department="IF", semester=1),
        StudentGroup(id="g3", name="IF-3", department="IF", semester=1),
        StudentGroup(id="g4", name="IF-4", department="IF", semester=1),
    ]
    # 4 kelas @ 3 SKS (150 menit/kelas = 600 menit total): satu-satunya cara muat di Senin (1 ruang)
    # tanpa tabrakan adalah memakai slot 07:30-10:00, 10:00-12:30, 13:30-16:00, 16:00-18:30!
    courses = [
        CourseClass(
            id=f"c{i}",
            code=f"IF10{i}",
            name=f"Matkul {i}",
            class_label="A",
            department="IF",
            semester=1,
            size=40,
            duration=2,
            sks=3,
            lecturer_ids=[f"d{i}"],
            group_ids=[f"g{i}"],
        )
        for i in range(1, 5)
    ]

    service = CPSATSchedulerService(config=SolverConfig(max_time_in_seconds=10.0))
    result = service.solve(courses, rooms, slots, lecturers, groups)

    assert result.status in ("OPTIMAL", "FEASIBLE")
    assert result.scheduled_classes == 4

    assign_map = {sc.class_id: (sc.room_id, sc.slot_ids[0]) for sc in result.schedule}
    violations = check_hard_constraint_violations(
        assign_map, courses, rooms, slots, lecturers, groups
    )
    assert violations == []

    starts = sorted(sc.start_time for sc in result.schedule)
    assert starts == ["07:30", "10:00", "13:30", "16:00"]


def test_friday_prayer_break_and_campus_closing_cutoff():
    """Pada Jumat FTI, kelas 4 SKS (200 mnt) hanya valid di 07:30 atau 13:30 (hindari 11:55-13:20 & >19:00)."""
    slots = make_fti_day_slots(["Jumat"])
    rooms = [Room(id="r1", name="G-1.1", capacity=60, room_type="Umum", floor=1)]
    lecturers = [
        Lecturer(id="d1", name="Dosen A", department="SI"),
        Lecturer(id="d2", name="Dosen B", department="SI"),
    ]
    groups = [
        StudentGroup(id="g1", name="SI-1", department="SI", semester=1),
        StudentGroup(id="g2", name="SI-2", department="SI", semester=1),
    ]
    courses = [
        CourseClass(
            id="c1",
            code="SI401",
            name="Studio 4 SKS A",
            class_label="A",
            department="SI",
            semester=1,
            size=40,
            duration=2,
            sks=4,
            lecturer_ids=["d1"],
            group_ids=["g1"],
        ),
        CourseClass(
            id="c2",
            code="SI402",
            name="Studio 4 SKS B",
            class_label="B",
            department="SI",
            semester=1,
            size=40,
            duration=2,
            sks=4,
            lecturer_ids=["d2"],
            group_ids=["g2"],
        ),
    ]

    result = CPSATSchedulerService(config=SolverConfig(max_time_in_seconds=10.0)).solve(
        courses, rooms, slots, lecturers, groups
    )
    assert result.status in ("OPTIMAL", "FEASIBLE")
    assert sorted(sc.start_time for sc in result.schedule) == ["07:30", "13:30"]


def test_accessibility_floor1_enforcement_and_diagnostics():
    """Kelas requires_accessibility wajib mendapat ruang lantai 1; kekurangan memicu diagnostik khusus."""
    slots = make_fti_day_slots(["Senin"])
    rooms_mixed = [
        Room(id="r_top", name="H-3.1", capacity=70, room_type="Teori", floor=3),
        Room(id="r_ground", name="G-1.1", capacity=50, room_type="Teori", floor=1),
    ]
    lecturers = [Lecturer(id="d1", name="Dr. A", department="TK")]
    groups = [StudentGroup(id="g1", name="TK-1", department="TK", semester=1)]
    courses = [
        CourseClass(
            id="c_acc",
            code="TK201",
            name="Sistem Digital",
            class_label="A",
            department="TK",
            semester=1,
            size=40,
            duration=1,
            sks=2,
            lecturer_ids=["d1"],
            group_ids=["g1"],
            requires_accessibility=True,
        )
    ]

    result = CPSATSchedulerService(
        config=SolverConfig(max_time_in_seconds=10.0),
        weights=ObjectiveWeights(w_gap=0, w_pref=0, w_spread=0, w_waste=0),
    ).solve(courses, rooms_mixed, slots, lecturers, groups)

    assert result.status in ("OPTIMAL", "FEASIBLE")
    assert result.schedule[0].room_id == "r_ground"
    assert result.schedule[0].floor == 1

    # Diagnostik ketika hanya tersedia ruang lantai 3
    diag = ScheduleDiagnostics.run_preflight_checks(
        courses, [rooms_mixed[0]], slots, lecturers, groups
    )
    assert "c_acc" in diag.unassigned_classes
    assert any("[ACCESSIBILITY_SHORTAGE]" in note for note in diag.conflict_notes)


def test_preferences_and_evaluator_exact_parity():
    """Preferensi hari/waktu kelas & time_preferences dosen dioptimasi dan identik 0-delta dengan evaluator."""
    slots = make_fti_day_slots(["Senin", "Rabu", "Jumat"])
    rooms = [
        Room(id="r_big", name="G-2.1", capacity=70, room_type="Teori", floor=2),
        Room(id="r_fit", name="H-1.7", capacity=45, room_type="Teori", floor=1),
    ]
    lecturers = [
        Lecturer(
            id="d1",
            name="Dr. Pref",
            department="IF",
            time_preferences={"slot_sen_1": 20},
        )
    ]
    groups = [StudentGroup(id="g1", name="IF-1", department="IF", semester=3)]
    courses = [
        CourseClass(
            id="c1",
            code="IF301",
            name="Kecerdasan Buatan",
            class_label="A",
            department="IF",
            semester=3,
            size=40,
            duration=2,
            sks=3,
            lecturer_ids=["d1"],
            group_ids=["g1"],
            preferred_days=["Rabu"],
            preferred_time_slot="Sesi Pagi",
        ),
        CourseClass(
            id="c2",
            code="IF302",
            name="Grafika Komputer",
            class_label="A",
            department="IF",
            semester=3,
            size=40,
            duration=1,
            sks=2,
            lecturer_ids=["d1"],
            group_ids=["g1"],
            preferred_days=["Hindari Jumat"],
        ),
    ]

    weights = ObjectiveWeights(w_gap=10, w_pref=4, w_spread=3, w_waste=1)
    result = CPSATSchedulerService(
        config=SolverConfig(max_time_in_seconds=10.0), weights=weights
    ).solve(courses, rooms, slots, lecturers, groups)

    assert result.status in ("OPTIMAL", "FEASIBLE")
    by_id = {s.class_id: s for s in result.schedule}
    assert by_id["c1"].day == "Rabu"
    assert by_id["c2"].day != "Jumat"

    eval_pb = evaluate_schedule_outputs(
        result.schedule, courses, rooms, slots, lecturers, groups, weights
    )
    assert result.penalty_breakdown == eval_pb


def test_fix_and_optimize_repairs_and_improves_penalty():
    """fix_and_optimize memperbaiki jadwal awal yang bentrok & menurunkan penalti secara monotonik."""
    slots = make_fti_day_slots(["Senin", "Selasa"])
    rooms = [
        Room(id="r_huge", name="Seminar", capacity=100, room_type="Teori", floor=2),
        Room(id="r_small", name="H-1.7", capacity=45, room_type="Teori", floor=1),
    ]
    lecturers = [
        Lecturer(id="d1", name="Dr. A", department="SI"),
        Lecturer(id="d2", name="Dr. B", department="SI"),
    ]
    groups = [StudentGroup(id="g1", name="SI-1", department="SI", semester=1)]
    courses = [
        CourseClass(
            id="c1",
            code="SI101",
            name="K1",
            class_label="A",
            department="SI",
            semester=1,
            size=40,
            duration=1,
            sks=2,
            lecturer_ids=["d1"],
            group_ids=["g1"],
        ),
        CourseClass(
            id="c2",
            code="SI102",
            name="K2",
            class_label="A",
            department="SI",
            semester=1,
            size=40,
            duration=1,
            sks=2,
            lecturer_ids=["d2"],
            group_ids=["g1"],
        ),
    ]
    # Jadwal awal buruk: keduanya di ruang 100 kursi & jam tabrakan (09:10 vs 10:00)
    bad_init = {
        "c1": ("r_huge", "slot_sen_2"),
        "c2": ("r_huge", "slot_sen_3"),
    }
    bad_violations = check_hard_constraint_violations(
        bad_init, courses, rooms, slots, lecturers, groups
    )
    assert len(bad_violations) > 0

    weights = ObjectiveWeights(w_gap=10, w_pref=4, w_spread=3, w_waste=1)
    service = CPSATSchedulerService(weights=weights)
    fixed = service.fix_and_optimize(
        courses=courses,
        rooms=rooms,
        slots=slots,
        lecturers=lecturers,
        groups=groups,
        initial_assignments=bad_init,
        focus_class_ids={"c1", "c2"},
        max_time_in_seconds=5.0,
    )

    assert fixed.status in ("OPTIMAL", "FEASIBLE")
    assert fixed.scheduled_classes == 2
    fixed_map = {sc.class_id: (sc.room_id, sc.slot_ids[0]) for sc in fixed.schedule}
    assert check_hard_constraint_violations(fixed_map, courses, rooms, slots, lecturers, groups) == []
    assert all(sc.room_id == "r_small" for sc in fixed.schedule)


def test_full_dataset_zero_hard_conflicts_in_scan_issues():
    """Dataset penuh FTI (~191 kelas) harus terjawab 100% tanpa satupun Hard Conflict waktu."""
    store = InMemoryDataStore()
    active_count = sum(
        1 for c in store.classes.values() if c.requires_room and c.status_kelas != "DIBATALKAN"
    )
    res = store.solve_cpsat(
        config=SolverConfig(
            max_time_in_seconds=35.0,
            num_search_workers=8,
            linearization_level=0,
        )
    )

    assert res.status in ("OPTIMAL", "FEASIBLE")
    assert res.scheduled_classes == active_count

    snapshot = store._build_schedule_snapshot()
    issues = scan_schedule_issues(snapshot, store.rooms, include_suggestions=False)
    hard_issues = [iss for iss in issues if iss["severity"] == "hard"]
    assert hard_issues == []


def test_ga_overlapping_fti_grid_no_keyerror_and_zero_hard_conflicts():
    """Regresi GA: slot terakhir Jumat 16:00 (3 SKS) tidak memicu KeyError dan tetap bebas bentrok jam aktual."""
    from app.engine.genetic import GAProblem, apply_genes_to_result, genes_from_result
    from app.engine.params import GAParams

    slots = make_fti_day_slots(["Senin", "Jumat"])  # 12 slot, slot index 11 = Jumat 16:00
    rooms = [
        Room(id="r1", name="H-1.7", capacity=50, room_type="Umum", floor=1),
        Room(id="r2", name="G-1.1", capacity=70, room_type="Umum", floor=1),
    ]
    lecturers = [
        Lecturer(id="d1", name="Dosen 1", department="IF"),
        Lecturer(id="d2", name="Dosen 2", department="IF"),
    ]
    groups = [
        StudentGroup(id="g1", name="IF-1", department="IF", semester=1),
        StudentGroup(id="g2", name="IF-2", department="IF", semester=1),
    ]
    courses = [
        CourseClass(
            id="c1",
            code="IF301",
            name="Matkul 3 SKS A",
            class_label="A",
            department="IF",
            semester=1,
            size=40,
            duration=2,
            sks=3,
            lecturer_ids=["d1"],
            group_ids=["g1"],
        ),
        CourseClass(
            id="c2",
            code="IF302",
            name="Matkul 3 SKS B",
            class_label="B",
            department="IF",
            semester=1,
            size=40,
            duration=2,
            sks=3,
            lecturer_ids=["d2"],
            group_ids=["g2"],
        ),
    ]

    draft = CPSATSchedulerService(config=SolverConfig(max_time_in_seconds=10.0)).solve(
        courses, rooms, slots, lecturers, groups
    )
    assert draft.status in ("OPTIMAL", "FEASIBLE")

    problem = GAProblem(
        courses,
        rooms,
        slots,
        lecturers,
        groups,
        GAParams(population_size=8, generations=5, elite_count=1, tournament_size=2, seed=11),
    )
    # Pastikan slot terakhir Jumat 16:00 (index 11) valid di domain tanpa memicu KeyError
    assert any(start_idx == 11 for start_idx, _ in problem.domain[0])

    # Uji juga repair saat dua kelas bentrok di jam beririsan (09:10 vs 10:00) pada ruang sama
    clashing_genes = [(1, "r1"), (2, "r1")]
    assert problem.hard_violations(clashing_genes) > 0
    repaired = problem.repair(clashing_genes, __import__("random").Random(5))
    assert problem.hard_violations(repaired) == 0

    ga_res = problem.run(genes_from_result(problem, draft))
    assert ga_res.hard_after == 0
    ga_out = apply_genes_to_result(problem, draft, ga_res.genes)
    ev = evaluate_schedule_outputs(ga_out.schedule, courses, rooms, slots, lecturers, groups)
    assert ga_res.penalty_after == {
        "gap_penalty": ev.gap_penalty,
        "pref_penalty": ev.pref_penalty,
        "spread_penalty": ev.spread_penalty,
        "waste_penalty": ev.waste_penalty,
        "weighted": ev.total_weighted_penalty,
    }
