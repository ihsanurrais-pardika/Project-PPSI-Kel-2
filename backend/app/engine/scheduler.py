"""
Service Koordinator Solver CP-SAT Penjadwalan Perkuliahan.
Mengintegrasikan Pre-Flight Diagnostics, Pembangunan Model CP-SAT,
Two-Phase Warm-Start + Fix-and-Optimize (LNS), dan Ekstraksi Solusi Konsisten.
"""

from collections import defaultdict
import time
from typing import Dict, List, Optional, Set, Tuple

try:
    from ortools.sat.python import cp_model
    ORTOOLS_AVAILABLE = True
except (ImportError, OSError):
    cp_model = None  # type: ignore
    ORTOOLS_AVAILABLE = False

from app.engine.cpsat_model import CPSATSchedulerModel
from app.engine.diagnostics import ScheduleDiagnostics
from app.engine.evaluator import (
    check_hard_constraint_violations,
    evaluate_assignments,
)
from app.engine.initial_schedule import (
    build_initial_assignments,
    explain_unplaced,
    split_placeable,
)
from app.models.domain import (
    CourseClass,
    Lecturer,
    ObjectiveWeights,
    Room,
    SolverConfig,
    StudentGroup,
    TimeSlot,
)
from app.schemas.schedule_dto import (
    DiagnosticsOutput,
    PenaltyBreakdown,
    ScheduledClassOutput,
    SolverResultOutput,
)

_STATUS_MAP = {
    cp_model.OPTIMAL: "OPTIMAL",
    cp_model.FEASIBLE: "FEASIBLE",
    cp_model.INFEASIBLE: "INFEASIBLE",
    cp_model.MODEL_INVALID: "MODEL_INVALID",
    cp_model.UNKNOWN: "UNKNOWN",
}


class CPSATSchedulerService:
    def __init__(
        self,
        config: Optional[SolverConfig] = None,
        weights: Optional[ObjectiveWeights] = None,
    ):
        self.config = config or SolverConfig()
        self.weights = weights or ObjectiveWeights()

    def _build_solver(
        self, max_time_seconds: float, linearization_level: Optional[int] = None
    ) -> cp_model.CpSolver:
        solver = cp_model.CpSolver()
        solver.parameters.max_time_in_seconds = float(max(0.5, max_time_seconds))
        solver.parameters.num_search_workers = int(max(1, self.config.num_search_workers))
        solver.parameters.linearization_level = int(
            self.config.linearization_level
            if linearization_level is None
            else linearization_level
        )
        solver.parameters.log_search_progress = bool(self.config.log_search_progress)
        solver.parameters.random_seed = int(self.config.random_seed)
        if self.config.search_branching == "PORTFOLIO_SEARCH":
            solver.parameters.search_branching = cp_model.PORTFOLIO_SEARCH
        return solver

    @staticmethod
    def _build_lns_batches(
        courses: List[CourseClass], max_batch_size: int = 55
    ) -> List[Set[str]]:
        """Memecah kelas per departemen (dan semester jika besar) agar subproblem LNS cepat & fokus."""
        by_dept: Dict[str, List[CourseClass]] = defaultdict(list)
        for c in courses:
            by_dept[(c.department or "OTHER").upper()].append(c)

        batches: List[Set[str]] = []
        for dept in sorted(by_dept.keys()):
            dept_courses = sorted(
                by_dept[dept], key=lambda c: (c.semester, c.code, c.class_label, c.id)
            )
            for idx in range(0, len(dept_courses), max_batch_size):
                chunk = dept_courses[idx : idx + max_batch_size]
                if chunk:
                    batches.append({c.id for c in chunk})
        return batches

    def _run_lns_step(
        self,
        courses: List[CourseClass],
        rooms: List[Room],
        slots: List[TimeSlot],
        lecturers: List[Lecturer],
        groups: List[StudentGroup],
        current_assignments: Dict[str, Tuple[str, str]],
        unlock_ids: Set[str],
        time_limit_seconds: float,
    ) -> Tuple[Optional[Dict[str, Tuple[str, str]]], str]:
        """Menjalankan satu langkah Fix-and-Optimize pada himpunan kelas unlock_ids."""
        locked = {
            cid: pair
            for cid, pair in current_assignments.items()
            if cid not in unlock_ids
        }
        sub_model = CPSATSchedulerModel(
            courses=courses,
            rooms=rooms,
            slots=slots,
            lecturers=lecturers,
            groups=groups,
            weights=self.weights,
        )
        sub_model.build(
            include_soft=True,
            locked_assignments=locked,
            hints=current_assignments,
        )
        solver = self._build_solver(time_limit_seconds, linearization_level=0)
        status_code = solver.Solve(sub_model.model)
        status_str = _STATUS_MAP.get(status_code, "UNKNOWN")
        if status_str not in ("OPTIMAL", "FEASIBLE"):
            return None, status_str
        return sub_model.extract_assignment_map(solver), status_str

    def _select_high_penalty_batch(
        self,
        assignments: Dict[str, Tuple[str, str]],
        courses: List[CourseClass],
        rooms: List[Room],
        max_batch_size: int = 50,
    ) -> Set[str]:
        """Memilih himpunan kelas dengan waste kapasitas tertinggi untuk polish lintas-departemen."""
        rooms_map = {r.id: r for r in rooms}
        scored: List[Tuple[int, str]] = []
        for c in courses:
            pair = assignments.get(c.id)
            if not pair:
                scored.append((10_000, c.id))
                continue
            r = rooms_map.get(pair[0])
            waste = max(0, r.capacity - c.size) if r else 0
            scored.append((waste, c.id))
        scored.sort(reverse=True)
        return {cid for _, cid in scored[:max_batch_size]}

    def fix_and_optimize(
        self,
        courses: List[CourseClass],
        rooms: List[Room],
        slots: List[TimeSlot],
        lecturers: List[Lecturer],
        groups: List[StudentGroup],
        initial_assignments: Dict[str, Tuple[str, str]],
        focus_class_ids: Optional[Set[str]] = None,
        max_time_in_seconds: Optional[float] = None,
    ) -> SolverResultOutput:
        """
        Memperbaiki dan/atau menekan penalti jadwal awal (mis. dari Fase 1 atau GA)
        menggunakan CP-SAT Large Neighborhood Search tanpa melanggar batasan keras.
        """
        start_wall = time.time()
        diagnostics = ScheduleDiagnostics.run_preflight_checks(
            courses=courses,
            rooms=rooms,
            slots=slots,
            lecturers=lecturers,
            groups=groups,
        )

        budget = float(
            max_time_in_seconds
            if max_time_in_seconds is not None
            else self.config.max_time_in_seconds
        )
        deadline = start_wall + max(1.0, budget)

        best_assignments = dict(initial_assignments)
        best_violations = check_hard_constraint_violations(
            best_assignments, courses, rooms, slots, lecturers, groups
        )
        best_breakdown = evaluate_assignments(
            best_assignments, courses, rooms, slots, lecturers, groups, self.weights
        )

        if focus_class_ids:
            batches = [set(focus_class_ids)]
        else:
            batches = self._build_lns_batches(courses)
            batches.append(self._select_high_penalty_batch(best_assignments, courses, rooms))

        any_optimal = False
        for idx, unlock_ids in enumerate(batches):
            remaining = deadline - time.time()
            if remaining < 1.5 or not unlock_ids:
                break
            left_batches = max(1, len(batches) - idx)
            step_budget = min(6.0, max(1.5, remaining / left_batches))

            cand_assignments, step_status = self._run_lns_step(
                courses=courses,
                rooms=rooms,
                slots=slots,
                lecturers=lecturers,
                groups=groups,
                current_assignments=best_assignments,
                unlock_ids=unlock_ids,
                time_limit_seconds=step_budget,
            )
            if cand_assignments is None:
                continue

            cand_violations = check_hard_constraint_violations(
                cand_assignments, courses, rooms, slots, lecturers, groups
            )
            if cand_violations:
                continue

            cand_breakdown = evaluate_assignments(
                cand_assignments, courses, rooms, slots, lecturers, groups, self.weights
            )
            # Terima solusi jika sebelumnya masih ada pelanggaran keras atau penaltinya membaik/setara
            if best_violations or (
                cand_breakdown.total_weighted_penalty <= best_breakdown.total_weighted_penalty
            ):
                best_assignments = cand_assignments
                best_violations = cand_violations
                best_breakdown = cand_breakdown
                if step_status == "OPTIMAL" and len(batches) == 1:
                    any_optimal = True

        wrapper = CPSATSchedulerModel(
            courses=courses,
            rooms=rooms,
            slots=slots,
            lecturers=lecturers,
            groups=groups,
            weights=self.weights,
        )
        scheduled_classes, final_breakdown = wrapper.build_outputs_from_assignments(
            best_assignments
        )

        final_status = "FEASIBLE"
        if not scheduled_classes:
            final_status = "UNKNOWN"
        elif (any_optimal or final_breakdown.total_weighted_penalty == 0) and not best_violations:
            final_status = "OPTIMAL"

        return SolverResultOutput(
            status=final_status,
            wall_time_seconds=round(time.time() - start_wall, 4),
            total_classes=len(courses),
            scheduled_classes=len(scheduled_classes),
            penalty_breakdown=final_breakdown,
            schedule=scheduled_classes,
            diagnostics=diagnostics,
        )

    def solve(
        self,
        courses: List[CourseClass],
        rooms: List[Room],
        slots: List[TimeSlot],
        lecturers: List[Lecturer],
        groups: List[StudentGroup],
    ) -> SolverResultOutput:
        """
        Menyusun jadwal. Kelas yang tidak mungkin ditempatkan tidak menggagalkan kelas lain,
        melainkan dilaporkan di `unplaced_classes` beserta alasannya.
        """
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

        placeable, _impossible = split_placeable(courses, rooms, slots, lecturers)
        if placeable:
            result = self._solve_placeable(
                placeable, rooms, slots, lecturers, groups, diagnostics, start_wall_time
            )
        else:
            result = SolverResultOutput(
                status="INFEASIBLE",
                wall_time_seconds=round(time.time() - start_wall_time, 4),
                total_classes=len(courses),
                scheduled_classes=0,
                penalty_breakdown=PenaltyBreakdown(),
                schedule=[],
                diagnostics=diagnostics,
            )

        result.total_classes = len(courses)
        result.unplaced_classes = explain_unplaced(
            courses,
            rooms,
            slots,
            lecturers,
            {sc.class_id: (sc.room_id, sc.slot_ids[0]) for sc in result.schedule},
        )
        diagnostics.unassigned_classes = [u.class_id for u in result.unplaced_classes]
        if result.unplaced_classes and result.status == "OPTIMAL":
            result.status = "FEASIBLE"
        return result

    def _place_as_many_as_possible(
        self,
        courses: List[CourseClass],
        rooms: List[Room],
        slots: List[TimeSlot],
        lecturers: List[Lecturer],
        groups: List[StudentGroup],
        initial: Dict[str, Tuple[str, str]],
        time_limit_seconds: float,
    ) -> Dict[str, Tuple[str, str]]:
        """Menempatkan kelas sebanyak mungkin saat tidak semuanya muat."""
        model = CPSATSchedulerModel(
            courses=courses,
            rooms=rooms,
            slots=slots,
            lecturers=lecturers,
            groups=groups,
            weights=self.weights,
        )
        model.build(include_soft=False, hints=initial, allow_unplaced=True)
        solver = self._build_solver(time_limit_seconds, linearization_level=1)
        # Model ini paling besar; jumlah worker dibatasi agar memori server tidak habis
        solver.parameters.num_search_workers = min(4, int(self.config.num_search_workers))
        if _STATUS_MAP.get(solver.Solve(model.model)) in ("OPTIMAL", "FEASIBLE"):
            found = model.extract_assignment_map(solver)
            if len(found) >= len(initial):
                return found
        return initial

    def _solve_placeable(
        self,
        courses: List[CourseClass],
        rooms: List[Room],
        slots: List[TimeSlot],
        lecturers: List[Lecturer],
        groups: List[StudentGroup],
        diagnostics: DiagnosticsOutput,
        start_wall_time: float,
    ) -> SolverResultOutput:
        total_budget = float(self.config.max_time_in_seconds)

        # 2. Kasus kecil/menengah (<= 35 kelas): langsung 1-shot optimal global
        if len(courses) <= 35:
            model_wrapper = CPSATSchedulerModel(
                courses=courses,
                rooms=rooms,
                slots=slots,
                lecturers=lecturers,
                groups=groups,
                weights=self.weights,
            )
            model_wrapper.build(include_soft=True)

            solver = self._build_solver(total_budget)
            solver_status_code = solver.Solve(model_wrapper.model)
            status_str = _STATUS_MAP.get(solver_status_code, "UNKNOWN")
            elapsed_seconds = round(time.time() - start_wall_time, 4)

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

        # 3. Skala penuh, atau kasus kecil yang tidak muat seluruhnya.
        # Fase 1: susun jadwal bebas bentrok secepat mungkin
        deadline = max(
            start_wall_time + max(5.0, total_budget), time.time() + 5.0
        )
        remaining = deadline - time.time()
        best_assignments = build_initial_assignments(
            courses,
            rooms,
            slots,
            lecturers,
            time_limit_seconds=min(4.0, remaining * 0.15),
            random_seed=int(self.config.random_seed),
        )
        if len(best_assignments) < len(courses):
            best_assignments = self._place_as_many_as_possible(
                courses,
                rooms,
                slots,
                lecturers,
                groups,
                initial=best_assignments,
                time_limit_seconds=max(3.0, (deadline - time.time()) * 0.55),
            )

        # Kelas yang belum mendapat tempat dilewati pada penyempurnaan berikutnya
        courses = [c for c in courses if c.id in best_assignments]
        phase1_model = CPSATSchedulerModel(
            courses=courses,
            rooms=rooms,
            slots=slots,
            lecturers=lecturers,
            groups=groups,
            weights=self.weights,
        )
        best_breakdown = evaluate_assignments(
            best_assignments, courses, rooms, slots, lecturers, groups, self.weights
        )

        # Fase 2: Fix-and-Optimize LNS per departemen & high-waste polish
        if best_breakdown.total_weighted_penalty > 0 and (deadline - time.time()) >= 2.0:
            batches = self._build_lns_batches(courses)
            # Tambahkan putaran kedua ringan bila waktu cukup longgar
            if (deadline - time.time()) >= 16.0:
                batches.append(
                    self._select_high_penalty_batch(best_assignments, courses, rooms)
                )

            for idx, unlock_ids in enumerate(batches):
                remaining = deadline - time.time()
                if remaining < 1.5:
                    break
                left_batches = max(1, len(batches) - idx)
                step_budget = min(5.5, max(1.8, remaining / left_batches))

                cand_assignments, _step_status = self._run_lns_step(
                    courses=courses,
                    rooms=rooms,
                    slots=slots,
                    lecturers=lecturers,
                    groups=groups,
                    current_assignments=best_assignments,
                    unlock_ids=unlock_ids,
                    time_limit_seconds=step_budget,
                )
                if cand_assignments is None:
                    continue
                if check_hard_constraint_violations(
                    cand_assignments, courses, rooms, slots, lecturers, groups
                ):
                    continue
                cand_breakdown = evaluate_assignments(
                    cand_assignments, courses, rooms, slots, lecturers, groups, self.weights
                )
                if cand_breakdown.total_weighted_penalty < best_breakdown.total_weighted_penalty:
                    best_assignments = cand_assignments
                    best_breakdown = cand_breakdown

        scheduled_classes, penalties = phase1_model.build_outputs_from_assignments(
            best_assignments
        )
        final_status = "OPTIMAL" if penalties.total_weighted_penalty == 0 else "FEASIBLE"

        return SolverResultOutput(
            status=final_status,
            wall_time_seconds=round(time.time() - start_wall_time, 4),
            total_classes=len(courses),
            scheduled_classes=len(scheduled_classes),
            penalty_breakdown=penalties,
            schedule=scheduled_classes,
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
