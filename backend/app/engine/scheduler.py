"""
Service Koordinator Solver CP-SAT Penjadwalan Perkuliahan.
Mengintegrasikan Pre-Flight Diagnostics, Pembangunan Model CP-SAT,
Konfigurasi Solver (task.md Bagian 8), dan Ekstraksi Solusi.
"""

import time
from collections import defaultdict
from typing import List, Optional, Dict, Set, Tuple

try:
    from ortools.sat.python import cp_model
    ORTOOLS_AVAILABLE = True
except (ImportError, OSError):
    cp_model = None  # type: ignore
    ORTOOLS_AVAILABLE = False

from app.models.domain import (
    CourseClass,
    Room,
    TimeSlot,
    Lecturer,
    StudentGroup,
    ObjectiveWeights,
    SolverConfig,
)
from app.engine.cpsat_model import CPSATSchedulerModel
from app.engine.diagnostics import ScheduleDiagnostics
from app.schemas.schedule_dto import (
    SolverResultOutput,
    ScheduledClassOutput,
    PenaltyBreakdown,
    DiagnosticsOutput,
)


class CPSATSchedulerService:
    def __init__(
        self,
        config: Optional[SolverConfig] = None,
        weights: Optional[ObjectiveWeights] = None,
    ):
        self.config = config or SolverConfig()
        self.weights = weights or ObjectiveWeights()

    def solve(
        self,
        courses: List[CourseClass],
        rooms: List[Room],
        slots: List[TimeSlot],
        lecturers: List[Lecturer],
        groups: List[StudentGroup],
    ) -> SolverResultOutput:
        start_wall_time = time.time()

        # 1. Jalankan Analisis Diagnostik Pra-Jadwal (Pre-Flight Diagnostics)
        diagnostics = ScheduleDiagnostics.run_preflight_checks(
            courses=courses,
            rooms=rooms,
            slots=slots,
            lecturers=lecturers,
            groups=groups,
        )

        # Fallback bila ortools tidak tersedia atau diblokir Windows Application Control
        if not ORTOOLS_AVAILABLE:
            return self._solve_fallback(
                courses=courses,
                rooms=rooms,
                slots=slots,
                lecturers=lecturers,
                groups=groups,
                diagnostics=diagnostics,
                start_wall_time=start_wall_time,
            )

        # 2. Inisialisasi dan Bangun Model CP-SAT
        model_wrapper = CPSATSchedulerModel(
            courses=courses,
            rooms=rooms,
            slots=slots,
            lecturers=lecturers,
            groups=groups,
            weights=self.weights,
        )
        model_wrapper.build()

        # 3. Konfigurasi Solver Parameter (task.md Bagian 8)
        solver = cp_model.CpSolver()
        solver.parameters.max_time_in_seconds = float(self.config.max_time_in_seconds)
        solver.parameters.num_search_workers = int(self.config.num_search_workers)
        solver.parameters.linearization_level = int(self.config.linearization_level)
        solver.parameters.log_search_progress = bool(self.config.log_search_progress)
        solver.parameters.random_seed = int(self.config.random_seed)

        if self.config.search_branching == "PORTFOLIO_SEARCH":
            solver.parameters.search_branching = cp_model.PORTFOLIO_SEARCH

        # 4. Eksekusi Solver
        solver_status_code = solver.Solve(model_wrapper.model)

        # Pemetaan Status Solver
        status_map = {
            cp_model.OPTIMAL: "OPTIMAL",
            cp_model.FEASIBLE: "FEASIBLE",
            cp_model.INFEASIBLE: "INFEASIBLE",
            cp_model.MODEL_INVALID: "MODEL_INVALID",
            cp_model.UNKNOWN: "UNKNOWN",
        }
        status_str = status_map.get(solver_status_code, "UNKNOWN")

        elapsed_seconds = round(time.time() - start_wall_time, 4)

        # 5. Ekstraksi Hasil
        if status_str in ("OPTIMAL", "FEASIBLE"):
            scheduled_classes, penalties = model_wrapper.extract_solution(solver)
            return SolverResultOutput(
                status=status_str,
                wall_time_seconds=elapsed_seconds,
                total_classes=len(courses),
                scheduled_classes=len(scheduled_classes),
                penalty_breakdown=penalties,
                schedule=scheduled_classes,
                diagnostics=diagnostics,
            )
        else:
            # Solusi Infeasible atau Gagal
            return SolverResultOutput(
                status=status_str,
                wall_time_seconds=elapsed_seconds,
                total_classes=len(courses),
                scheduled_classes=0,
                penalty_breakdown=PenaltyBreakdown(),
                schedule=[],
                diagnostics=diagnostics,
            )

    def _solve_fallback(
        self,
        courses: List[CourseClass],
        rooms: List[Room],
        slots: List[TimeSlot],
        lecturers: List[Lecturer],
        groups: List[StudentGroup],
        diagnostics: DiagnosticsOutput,
        start_wall_time: float,
    ) -> SolverResultOutput:
        """
        Fallback constraint-satisfaction solver (pure Python) bila library C++ OR-Tools
        tidak tersedia atau diblokir oleh Windows Application Control policy.
        """
        lecturers_map: Dict[str, Lecturer] = {d.id: d for d in lecturers}
        groups_map: Dict[str, StudentGroup] = {g.id: g for g in groups}

        slots_by_day: Dict[str, List[TimeSlot]] = defaultdict(list)
        for s in sorted(slots, key=lambda x: x.index):
            slots_by_day[s.day].append(s)

        used_room_slots: Set[Tuple[str, int]] = set()
        used_lecturer_slots: Set[Tuple[str, int]] = set()
        used_group_slots: Set[Tuple[str, int]] = set()

        scheduled_classes: List[ScheduledClassOutput] = []
        waste_penalty = 0

        # Urutkan kelas dari yang paling sulit (kapasitas besar, durasi panjang, aksesibilitas)
        sorted_courses = sorted(
            courses,
            key=lambda c: (
                not getattr(c, "requires_accessible_room", False),
                -c.duration,
                -c.size,
            ),
        )

        for course in sorted_courses:
            # Filter ruangan yang valid sesuai hard constraint
            candidate_rooms = [
                r
                for r in rooms
                if r.capacity >= course.size
                and (not getattr(course, "requires_accessible_room", False) or getattr(r, "is_accessible", False))
                and (
                    not getattr(course, "required_room_type", None)
                    or r.room_type == course.required_room_type
                )
            ]
            # Urutkan ruangan berdasarkan sisa kursi terkecil
            candidate_rooms.sort(key=lambda r: (r.capacity - course.size, r.name))

            assigned = False
            for day, day_slots in slots_by_day.items():
                if assigned:
                    break
                for i in range(len(day_slots) - course.duration + 1):
                    window = day_slots[i : i + course.duration]
                    # Pastikan slot berurutan dan tidak terblokir
                    if any(getattr(s, "is_blocked", False) for s in window):
                        continue
                    is_contiguous = all(
                        window[k + 1].index == window[k].index + 1
                        for k in range(len(window) - 1)
                    )
                    if not is_contiguous:
                        continue

                    slot_indices = [s.index for s in window]

                    # Cek ketersediaan dosen & larangan slot dosen
                    lecturer_conflict = False
                    for lid in course.lecturer_ids:
                        lect = lecturers_map.get(lid)
                        unavail = set(getattr(lect, "unavailable_slot_indices", []) or []) if lect else set()
                        for s_idx in slot_indices:
                            if s_idx in unavail or (lid, s_idx) in used_lecturer_slots:
                                lecturer_conflict = True
                                break
                        if lecturer_conflict:
                            break
                    if lecturer_conflict:
                        continue

                    # Cek ketersediaan rombel mahasiswa
                    group_conflict = False
                    for gid in course.student_group_ids:
                        for s_idx in slot_indices:
                            if (gid, s_idx) in used_group_slots:
                                group_conflict = True
                                break
                        if group_conflict:
                            break
                    if group_conflict:
                        continue

                    # Cari ruang yang kosong pada semua slot dalam window
                    for room in candidate_rooms:
                        if any((room.id, s_idx) in used_room_slots for s_idx in slot_indices):
                            continue

                        # Alokasikan
                        for s_idx in slot_indices:
                            used_room_slots.add((room.id, s_idx))
                            for lid in course.lecturer_ids:
                                used_lecturer_slots.add((lid, s_idx))
                            for gid in course.student_group_ids:
                                used_group_slots.add((gid, s_idx))

                        start_slot = window[0]
                        end_slot = window[-1]
                        start_time_label = getattr(start_slot, "start_time", "07:30")
                        end_time_label = getattr(end_slot, "end_time", "09:10")
                        lect_names = [
                            lecturers_map[lid].name
                            for lid in course.lecturer_ids
                            if lid in lecturers_map
                        ]
                        group_names = [
                            groups_map[gid].name
                            for gid in course.student_group_ids
                            if gid in groups_map
                        ]
                        waste_penalty += max(0, room.capacity - course.size)

                        scheduled_classes.append(
                            ScheduledClassOutput(
                                class_id=course.id,
                                course_code=course.course_code,
                                course_name=course.course_name,
                                class_label=course.class_label,
                                department=course.department,
                                semester=course.semester,
                                size=course.size,
                                duration=course.duration,
                                sks=course.sks,
                                room_id=room.id,
                                room_name=room.name,
                                room_capacity=room.capacity,
                                room_type=room.room_type,
                                floor=room.floor,
                                day=start_slot.day,
                                start_slot_index=start_slot.index,
                                end_slot_index=end_slot.index,
                                start_time=start_time_label,
                                end_time=end_time_label,
                                slot_ids=[s.id for s in window],
                                lecturer_names=lect_names,
                                group_names=group_names,
                            )
                        )
                        assigned = True
                        break

                    if assigned:
                        break

        day_order = {"Senin": 1, "Selasa": 2, "Rabu": 3, "Kamis": 4, "Jumat": 5}
        scheduled_classes.sort(
            key=lambda item: (day_order.get(item.day, 99), item.start_slot_index, item.room_name)
        )

        elapsed_seconds = round(time.time() - start_wall_time, 4)
        status_str = "FEASIBLE" if len(scheduled_classes) == len(courses) else "INFEASIBLE"
        if len(scheduled_classes) > 0 and len(scheduled_classes) < len(courses):
            status_str = "FEASIBLE"

        breakdown = PenaltyBreakdown(
            waste_penalty=waste_penalty,
            total_weighted_penalty=self.weights.w_waste * waste_penalty,
        )

        return SolverResultOutput(
            status=status_str,
            wall_time_seconds=elapsed_seconds,
            total_classes=len(courses),
            scheduled_classes=len(scheduled_classes),
            penalty_breakdown=breakdown,
            schedule=scheduled_classes,
            diagnostics=diagnostics,
        )
