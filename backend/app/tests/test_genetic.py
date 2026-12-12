import os
import random
import sys
import time

from ortools.sat.python import cp_model

backend_dir = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from app.models.domain import (
    CourseClass,
    Lecturer,
    ObjectiveWeights,
    Room,
    StudentGroup,
    TimeSlot,
)
from app.engine.cpsat_model import CPSATSchedulerModel
from app.engine.genetic import GAProblem
from app.engine.params import GAParams
from app.schemas.schedule_dto import (
    PenaltyBreakdown,
    ScheduledClassOutput,
    SolverResultOutput,
)
from app.ga_api import get_store as get_ga_store
from app import ga_service
from app.main import app
from app.tests.klien_peran import KlienPeran


def _problem(courses, params=None, rooms=None, slots=None):
    slots = slots or [
        TimeSlot(id="mon-1", index=0, day="Senin", daily_index=0, time_label="08:00 - 09:00"),
        TimeSlot(id="tue-1", index=1, day="Selasa", daily_index=0, time_label="08:00 - 09:00"),
    ]
    rooms = rooms or [Room(id="R1", name="Ruang 1", capacity=40)]
    lecturers = [Lecturer(id=f"L{i}", name=f"Dosen {i}", department="IF") for i in range(1, 4)]
    groups = [StudentGroup(id=f"G{i}", name=f"Rombel {i}", department="IF", semester=1) for i in range(1, 4)]
    params = params or GAParams(population_size=4, generations=2, tournament_size=2, elite_count=1, seed=7)
    return GAProblem(courses, rooms, slots, lecturers, groups, params)


def _course(course_id, lecturer_id, group_id, preferred_days=None):
    return CourseClass(
        id=course_id,
        code=course_id,
        name=course_id,
        class_label="A",
        department="IF",
        semester=1,
        size=30,
        duration=1,
        lecturer_ids=[lecturer_id],
        group_ids=[group_id],
        preferred_days=preferred_days or [],
    )


def test_ga_default_weights_match_cpsat():
    ga_params = GAParams()
    cpsat_weights = ObjectiveWeights()

    assert (ga_params.w_gap, ga_params.w_pref, ga_params.w_spread, ga_params.w_waste) == (
        cpsat_weights.w_gap,
        cpsat_weights.w_pref,
        cpsat_weights.w_spread,
        cpsat_weights.w_waste,
    )


def test_ga_repair_resolves_lecturer_and_group_overlap():
    problem = _problem(
        [
            _course("C1", "L1", "G1"),
            _course("C2", "L1", "G1"),
        ],
        rooms=[
            Room(id="R1", name="Ruang 1", capacity=40),
            Room(id="R2", name="Ruang 2", capacity=40),
        ],
    )
    genes = [(0, "R1"), (0, "R2")]

    repaired = problem.repair(genes, random.Random(3))

    assert problem.hard_violations(repaired) == 0
    assert repaired[0][0] != repaired[1][0]


def test_ga_domain_keeps_accessibility_hard_constraint():
    course = _course("C1", "L1", "G1")
    course.requires_accessibility = True
    problem = _problem(
        [course],
        rooms=[
            Room(id="R1", name="Lantai 2", capacity=40, floor=2),
            Room(id="R2", name="Akses datar", capacity=40, floor=2, features=["Akses Datar"]),
        ],
    )

    assert {room_id for _, room_id in problem.domain[0]} == {"R2"}


def test_ga_penalty_matches_cpsat_penalty_breakdown():
    slots = [
        TimeSlot(id="mon-1", index=0, day="Senin", daily_index=0, time_label="08:00 - 09:00"),
        TimeSlot(id="mon-2", index=1, day="Senin", daily_index=1, time_label="09:00 - 10:00"),
        TimeSlot(id="mon-3", index=2, day="Senin", daily_index=2, time_label="10:00 - 11:00"),
        TimeSlot(id="tue-1", index=3, day="Selasa", daily_index=0, time_label="08:00 - 09:00"),
    ]
    courses = [
        _course("C1", "L1", "G1", ["Selasa"]),
        _course("C2", "L2", "G1"),
        _course("C3", "L1", "G2"),
    ]
    rooms = [Room(id="R1", name="Ruang 1", capacity=40)]
    problem = _problem(
        courses,
        rooms=rooms,
        slots=slots,
    )
    problem.lecturers["L1"].time_preferences = {"mon-1": 2, "tue-1": 3}
    problem.lecturers["L2"].time_preferences = {"mon-3": 1}
    genes = [(0, "R1"), (2, "R1"), (3, "R1")]

    cpsat = CPSATSchedulerModel(
        courses,
        rooms,
        slots,
        list(problem.lecturers.values()),
        [
            StudentGroup(id=f"G{i}", name=f"Rombel {i}", department="IF", semester=1)
            for i in range(1, 4)
        ],
        weights=ObjectiveWeights(),
    )
    cpsat.build()
    assignments = {
        (course.id, room_id, slots[start].id)
        for course, (start, room_id) in zip(courses, genes)
    }
    for key, variable in cpsat.y.items():
        cpsat.model.Add(variable == int(key in assignments))

    solver = cp_model.CpSolver()
    assert solver.Solve(cpsat.model) == cp_model.OPTIMAL
    _, cpsat_penalty = cpsat.extract_solution(solver)
    ga_penalty = problem.penalty(genes)

    assert ga_penalty == {
        "gap_penalty": cpsat_penalty.gap_penalty,
        "pref_penalty": cpsat_penalty.pref_penalty,
        "spread_penalty": cpsat_penalty.spread_penalty,
        "waste_penalty": cpsat_penalty.waste_penalty,
        "weighted": cpsat_penalty.total_weighted_penalty,
    }


def test_ga_parameter_endpoints_use_persistent_store():
    class Store:
        params = GAParams(population_size=6, seed=21)
        saved = None

        def get_ga_params(self):
            return self.params

        def save_ga_params(self, params, actor_email):
            self.saved = (params, actor_email)
            self.params = params

        def is_admin_actor(self, actor_email):
            return actor_email == "admin@example.test"

    store = Store()
    app.dependency_overrides[get_ga_store] = lambda: store
    client = KlienPeran(app, "admin", email="admin@example.test")
    try:
        assert client.get("/api/ga/params").json()["population_size"] == 6
        denied = KlienPeran(app, "mahasiswa").put(
            "/api/ga/params?actor_email=admin@example.test", json={"population_size": 8}
        )
        assert denied.status_code == 403
        # Sesi admin yang akunnya sudah tidak aktif di database juga ditolak
        nonaktif = KlienPeran(app, "admin", email="lama@example.test")
        assert nonaktif.put("/api/ga/params", json={"population_size": 8}).status_code == 403

        saved = client.put(
            "/api/ga/params",
            json={"population_size": 8, "seed": 21},
        )
        assert saved.status_code == 200
        assert store.saved[0].population_size == 8
        assert store.saved[1] == "admin@example.test"
    finally:
        app.dependency_overrides.pop(get_ga_store, None)


def test_optimize_run_report_and_apply_endpoints():
    class Store:
        def __init__(self):
            self.course = _course("M1-A", "L1", "G1", ["Selasa"])
            self.slots = [
                TimeSlot(id="mon-1", index=0, day="Senin", daily_index=0, time_label="08:00 - 09:00"),
                TimeSlot(id="tue-1", index=1, day="Selasa", daily_index=0, time_label="08:00 - 09:00"),
            ]
            self.room = Room(id="1", name="Ruang 1", capacity=40)
            self.draft = SolverResultOutput(
                status="FEASIBLE",
                wall_time_seconds=0.1,
                total_classes=1,
                scheduled_classes=1,
                penalty_breakdown=PenaltyBreakdown(),
                schedule=[
                    ScheduledClassOutput(
                        class_id="M1-A",
                        course_code="M1",
                        course_name="Mata Kuliah 1",
                        class_label="A",
                        department="IF",
                        semester=1,
                        size=30,
                        duration=1,
                        room_id="1",
                        room_name="Ruang 1",
                        room_capacity=40,
                        room_type="Teori",
                        floor=1,
                        day="Senin",
                        start_slot_index=0,
                        end_slot_index=0,
                        start_time="08:00",
                        end_time="08:50",
                        slot_ids=["mon-1"],
                        lecturer_names=["Dosen 1"],
                        group_names=["G1"],
                        db_kelas_id=10,
                        db_ruang_id=1,
                    )
                ],
                version_id=55,
            )
            self.updated = None
            self.saved = None

        def is_admin_actor(self, actor_email):
            return actor_email == "admin@example.test"

        def get_latest_schedule(self):
            return self.draft

        def get_domain_inputs(self, db_class_ids=None):
            assert db_class_ids == [10]
            return (
                [self.course],
                [self.room],
                self.slots,
                [Lecturer(id="L1", name="Dosen 1", department="IF")],
                [StudentGroup(id="G1", name="Rombel 1", department="IF", semester=1)],
            )

        def get_objective_weights_for_version(self, version_id):
            assert version_id == 55
            return ObjectiveWeights(w_gap=11, w_pref=5, w_spread=2, w_waste=7)

        def create_ga_run(self, params, actor_email, source_version_id):
            assert source_version_id == 55
            assert (params.w_gap, params.w_pref, params.w_spread, params.w_waste) == (11, 5, 2, 7)
            return 88

        def update_ga_run(self, *args, **kwargs):
            self.updated = (args, kwargs)

        def save_ga_result(self, result, report, params, seed, process_id):
            self.saved = (result, report, params, seed, process_id)
            return {"ok": True, "version_id": 56}

    store = Store()
    app.dependency_overrides[get_ga_store] = lambda: store
    client = KlienPeran(app, "admin", email="admin@example.test")
    try:
        started = client.post(
            "/api/ga/optimize",
            json={
                "source": "db",
                "params": {
                    "population_size": 4,
                    "generations": 2,
                    "tournament_size": 2,
                    "elite_count": 1,
                    "seed": 7,
                },
            },
        )
        assert started.status_code == 202
        run_id = started.json()["run_id"]

        deadline = time.time() + 5
        status = None
        while time.time() < deadline:
            status = client.get(
                f"/api/ga/runs/{run_id}"
            ).json()
            if status["status"] != "RUNNING":
                break
            time.sleep(0.01)
        assert status["status"] == "COMPLETED"
        assert store.updated[0][1] == "COMPLETED"

        report = client.get(
            f"/api/ga/runs/{run_id}/report"
        )
        assert report.status_code == 200
        assert report.json()["before"]["weighted"] >= report.json()["after"]["weighted"]

        applied = client.post(
            f"/api/ga/runs/{run_id}/apply"
        )
        assert applied.status_code == 200
        assert store.saved[4] == 88
        assert (
            store.saved[2]["w_gap"],
            store.saved[2]["w_pref"],
            store.saved[2]["w_spread"],
            store.saved[2]["w_waste"],
        ) == (
            11,
            5,
            2,
            7,
        )
    finally:
        app.dependency_overrides.pop(get_ga_store, None)
        ga_service._runs.pop(88, None)
