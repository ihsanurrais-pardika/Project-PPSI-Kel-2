"""
Engine Model CP-SAT Penjadwalan Perkuliahan FTI.
Mengimplementasikan spesifikasi formal task.md:
- Section 3: Variabel Keputusan (y_c,r,s dan Checkpoint Timeline Berbasis Jam Aktual)
- Section 4: Batasan Keras (Hard Constraints 4.1 - 4.7 + Aksesibilitas + Jeda Jumat)
- Section 5: Batasan Lunak (Soft Constraints 5.1 - 5.5 & Weighted Sum Objective)
"""

from collections import defaultdict
from typing import Dict, List, Optional, Set, Tuple

try:
    from ortools.sat.python import cp_model
    ORTOOLS_AVAILABLE = True
except (ImportError, OSError):
    cp_model = None  # type: ignore
    ORTOOLS_AVAILABLE = False

from app.engine.evaluator import (
    CoursePlacement,
    DAY_ORDER,
    TimelineSpec,
    build_timeline_spec,
    compute_slot_preference_cost,
    evaluate_assignments,
    is_lecturer_available_for_placement,
    is_room_eligible_for_course,
    minutes_to_hhmm,
    resolve_course_placement,
)
from app.models.domain import (
    CourseClass,
    Lecturer,
    ObjectiveWeights,
    Room,
    StudentGroup,
    TimeSlot,
)
from app.schemas.schedule_dto import (
    PenaltyBreakdown,
    ScheduledClassOutput,
)


class CPSATSchedulerModel:
    def __init__(
        self,
        courses: List[CourseClass],
        rooms: List[Room],
        slots: List[TimeSlot],
        lecturers: List[Lecturer],
        groups: List[StudentGroup],
        weights: Optional[ObjectiveWeights] = None,
    ):
        self.courses = courses
        self.rooms = rooms
        self.slots = slots
        self.lecturers = lecturers
        self.groups = groups
        self.weights = weights or ObjectiveWeights()

        # Inisialisasi timeline & lookup maps melalui evaluator terpadu
        self.spec: TimelineSpec = build_timeline_spec(slots)
        self.courses_map: Dict[str, CourseClass] = {c.id: c for c in courses}
        self.rooms_map: Dict[str, Room] = {r.id: r for r in rooms}
        self.slots_map: Dict[str, TimeSlot] = self.spec.slots_by_id
        self.slots_by_index: Dict[int, TimeSlot] = self.spec.slots_by_index
        self.slots_by_day: Dict[str, List[TimeSlot]] = self.spec.slots_by_day
        self.lecturers_map: Dict[str, Lecturer] = {d.id: d for d in lecturers}
        self.groups_map: Dict[str, StudentGroup] = {g.id: g for g in groups}

        # CP-SAT Model instance
        self.model = cp_model.CpModel() if ORTOOLS_AVAILABLE else None

        # Variabel keputusan y[c_id, r_id, s_id] = 1 jika kelas c mulai di ruang r pada slot s
        self.y: Dict[Tuple[str, str, str], cp_model.IntVar] = {}
        self.class_assignments: Dict[str, List[cp_model.IntVar]] = defaultdict(list)

        # Pemetaan checkpoint (resource_id, day, checkpoint) -> [IntVar]
        self.room_cp_vars: Dict[Tuple[str, str, int], List[cp_model.IntVar]] = defaultdict(list)
        self.lect_cp_vars: Dict[Tuple[str, str, int], List[cp_model.IntVar]] = defaultdict(list)
        self.group_cp_vars: Dict[Tuple[str, str, int], List[cp_model.IntVar]] = defaultdict(list)
        self.lect_day_vars: Dict[Tuple[str, str], List[cp_model.IntVar]] = defaultdict(list)

        # State untuk Fix-and-Optimize (kelas yang dikunci sementara)
        self.fixed_assignments: Dict[str, Tuple[str, str]] = {}
        self.fixed_group_checkpoints: Set[Tuple[str, str, int]] = set()
        self.fixed_lect_days: Set[Tuple[str, str]] = set()
        self._placement_cache: Dict[Tuple[str, str], CoursePlacement] = {}

        # Koleksi term penalti untuk batasan lunak
        self.gap_vars: List[cp_model.IntVar] = []
        self.pref_terms: List[Tuple[int, cp_model.IntVar]] = []
        self.u_spread_vars: List[cp_model.IntVar] = []
        self.waste_terms: List[Tuple[int, cp_model.IntVar]] = []

        self.is_built: bool = False
        self.include_soft: bool = True

    def is_valid_start_slot(self, course: CourseClass, slot: TimeSlot) -> bool:
        """
        Batasan 4.6 (Day Boundary, Campus Closing & Jeda Sholat Jumat):
        Memeriksa kelayakan start_slot untuk kelas course.
        """
        return resolve_course_placement(course, slot, self.spec) is not None

    def is_room_eligible(self, course: CourseClass, room: Room) -> bool:
        """
        Batasan 4.5:
        1. Kapasitas: Cap_r >= Size_c
        2. Kesesuaian tipe: Lab wajib di Lab, Teori di Teori (ruang 'Umum' fleksibel)
        3. Aksesibilitas: kelas requires_accessibility wajib di lantai 1 / ramah disabilitas
        """
        return is_room_eligible_for_course(course, room)

    def is_lecturer_available(self, course: CourseClass, start_slot: TimeSlot) -> bool:
        """
        Batasan 4.7:
        Dosen tidak boleh memiliki halangan pada rentang waktu kelas yang ditempati.
        """
        placement = resolve_course_placement(course, start_slot, self.spec)
        if placement is None:
            return False
        return is_lecturer_available_for_placement(course, placement, self.lecturers_map)

    def _get_placement(self, course: CourseClass, slot: TimeSlot) -> Optional[CoursePlacement]:
        key = (course.id, slot.id)
        if key not in self._placement_cache:
            pl = resolve_course_placement(course, slot, self.spec)
            if pl is not None:
                self._placement_cache[key] = pl
            return pl
        return self._placement_cache[key]

    def _register_fixed_locks(
        self, locked_assignments: Optional[Dict[str, Tuple[str, str]]]
    ) -> Tuple[
        Set[Tuple[str, str, int]],
        Set[Tuple[str, str, int]],
        Set[Tuple[str, str, int]],
    ]:
        fixed_room_cps: Set[Tuple[str, str, int]] = set()
        fixed_lect_cps: Set[Tuple[str, str, int]] = set()
        fixed_group_cps: Set[Tuple[str, str, int]] = set()

        if not locked_assignments:
            return fixed_room_cps, fixed_lect_cps, fixed_group_cps

        for c in self.courses:
            pair = locked_assignments.get(c.id)
            if not pair:
                continue
            r_id, s_id = pair
            room = self.rooms_map.get(r_id)
            slot = self.slots_map.get(s_id)
            if room is None or slot is None:
                continue
            if not self.is_room_eligible(c, room):
                continue
            placement = self._get_placement(c, slot)
            if placement is None or not is_lecturer_available_for_placement(
                c, placement, self.lecturers_map
            ):
                continue

            # Jika penugasan terkunci bentrok sesama kelas terkunci, biarkan tetap unlocked agar diperbaiki solver
            clashes_existing = any(
                (r_id, day, cp) in fixed_room_cps
                or any((d_id, day, cp) in fixed_lect_cps for d_id in c.lecturer_ids)
                or (
                    c.is_mandatory
                    and any((g_id, day, cp) in fixed_group_cps for g_id in c.group_ids)
                )
                for day, cp in placement.checkpoint_keys
            )
            if clashes_existing:
                continue

            self.fixed_assignments[c.id] = (r_id, s_id)
            for day, cp in placement.checkpoint_keys:
                fixed_room_cps.add((r_id, day, cp))
                for d_id in c.lecturer_ids:
                    fixed_lect_cps.add((d_id, day, cp))
                if c.is_mandatory:
                    for g_id in c.group_ids:
                        fixed_group_cps.add((g_id, day, cp))
                        self.fixed_group_checkpoints.add((g_id, day, cp))
            for d_id in c.lecturer_ids:
                self.fixed_lect_days.add((d_id, slot.day))

        return fixed_room_cps, fixed_lect_cps, fixed_group_cps

    def build(
        self,
        include_soft: bool = True,
        locked_assignments: Optional[Dict[str, Tuple[str, str]]] = None,
        hints: Optional[Dict[str, Tuple[str, str]]] = None,
        allow_unplaced: bool = False,
    ) -> None:
        """
        Membangun variabel keputusan, batasan keras (berbasis jam aktual & checkpoint),
        serta opsional batasan lunak, kunci LNS (Fix-and-Optimize), dan warm-start hints.

        allow_unplaced=True dipakai saat tidak semua kelas bisa ditempatkan: tujuannya
        menjadi menempatkan kelas sebanyak mungkin, dengan kelas wajib lebih diutamakan.
        """
        if self.is_built:
            return

        self.include_soft = include_soft
        fixed_room_cps, fixed_lect_cps, fixed_group_cps = self._register_fixed_locks(
            locked_assignments
        )

        # Precompute placement valid per kelas agar tidak dihitung berulang per ruang
        valid_slots_by_course: Dict[str, List[Tuple[TimeSlot, CoursePlacement]]] = {}
        for c in self.courses:
            if c.id in self.fixed_assignments:
                continue
            valid_list: List[Tuple[TimeSlot, CoursePlacement]] = []
            for s in self.slots:
                pl = self._get_placement(c, s)
                if pl is not None and is_lecturer_available_for_placement(
                    c, pl, self.lecturers_map
                ):
                    valid_list.append((s, pl))
            valid_slots_by_course[c.id] = valid_list

        # -------------------------------------------------------------
        # 1. Inisialisasi Variabel Keputusan y[c, r, s] & Pemetaan Checkpoint
        # -------------------------------------------------------------
        hint_active_pairs: Set[Tuple[str, str, str]] = set()
        hint_group_cps: Set[Tuple[str, str, int]] = set(self.fixed_group_checkpoints)
        hint_lect_days: Set[Tuple[str, str]] = set(self.fixed_lect_days)

        effective_hints = hints or {}

        for c in self.courses:
            if c.id in self.fixed_assignments:
                continue

            eligible_rooms = [r for r in self.rooms if self.is_room_eligible(c, r)]
            valid_slot_pls = valid_slots_by_course.get(c.id, [])
            c_hint = effective_hints.get(c.id)

            for r in eligible_rooms:
                for s, pl in valid_slot_pls:
                    # Prune jika menabrak jadwal kelas yang sudah dikunci (LNS Fix-and-Optimize)
                    if fixed_room_cps or fixed_lect_cps or fixed_group_cps:
                        hits_locked = any(
                            (r.id, day, cp) in fixed_room_cps
                            or any((d_id, day, cp) in fixed_lect_cps for d_id in c.lecturer_ids)
                            or (
                                c.is_mandatory
                                and any((g_id, day, cp) in fixed_group_cps for g_id in c.group_ids)
                            )
                            for day, cp in pl.checkpoint_keys
                        )
                        if hits_locked:
                            continue

                    y_var = self.model.NewBoolVar(f"y_{c.id}_{r.id}_{s.id}")
                    self.y[c.id, r.id, s.id] = y_var
                    self.class_assignments[c.id].append(y_var)

                    if c_hint == (r.id, s.id):
                        hint_active_pairs.add((c.id, r.id, s.id))
                        for d_id in c.lecturer_ids:
                            hint_lect_days.add((d_id, s.day))
                        if c.is_mandatory:
                            for g_id in c.group_ids:
                                for day, cp in pl.checkpoint_keys:
                                    hint_group_cps.add((g_id, day, cp))

                    for day, cp in pl.checkpoint_keys:
                        self.room_cp_vars[(r.id, day, cp)].append(y_var)
                        for d_id in c.lecturer_ids:
                            self.lect_cp_vars[(d_id, day, cp)].append(y_var)
                        if c.is_mandatory:
                            for g_id in c.group_ids:
                                self.group_cp_vars[(g_id, day, cp)].append(y_var)

                    for d_id in c.lecturer_ids:
                        self.lect_day_vars[(d_id, s.day)].append(y_var)

        # Terapkan hint untuk y jika tersedia
        if effective_hints and hint_active_pairs:
            for key, y_var in self.y.items():
                self.model.AddHint(y_var, 1 if key in hint_active_pairs else 0)

        # -------------------------------------------------------------
        # 2. Batasan Keras (Hard Constraints)
        # -------------------------------------------------------------
        self._add_hard_constraints(allow_unplaced=allow_unplaced)

        # -------------------------------------------------------------
        # 3. Batasan Lunak & Fungsi Tujuan (Soft Constraints & Objective)
        # -------------------------------------------------------------
        if allow_unplaced:
            bonus = len(self.courses) + 1
            self.model.Maximize(
                sum(
                    (bonus + (1 if self.courses_map[c_id].is_mandatory else 0)) * y_var
                    for (c_id, _r_id, _s_id), y_var in self.y.items()
                )
            )
        elif include_soft:
            self._add_soft_constraints_and_objective(
                hint_group_cps=hint_group_cps if effective_hints else None,
                hint_lect_days=hint_lect_days if effective_hints else None,
            )

        self.is_built = True

    def _add_hard_constraints(self, allow_unplaced: bool = False) -> None:
        """
        Penerapan Batasan Keras 4.1 - 4.4 berbasis checkpoint waktu aktual.
        (4.5, 4.6, 4.7 sudah dipenuhi pada tahap pemangkasan domain variabel).
        """
        # 4.1 Alokasi Tunggal: Setiap kelas c (yang tidak terkunci) terjadwal persis 1 kali
        for c in self.courses:
            if c.id in self.fixed_assignments:
                continue
            possible = self.class_assignments.get(c.id, [])
            if allow_unplaced:
                if possible:
                    self.model.Add(sum(possible) <= 1)
            elif not possible:
                dummy_false = self.model.NewBoolVar(f"impossible_class_{c.id}")
                self.model.Add(dummy_false == 1)
                self.model.Add(dummy_false == 0)
            else:
                self.model.Add(sum(possible) == 1)

        # 4.2 Larangan Tumpang Tindih Ruang pada checkpoint jam aktual
        for r_vars in self.room_cp_vars.values():
            if len(r_vars) > 1:
                self.model.Add(sum(r_vars) <= 1)

        # 4.3 Larangan Bentrok Jadwal Dosen pada checkpoint jam aktual
        for l_vars in self.lect_cp_vars.values():
            if len(l_vars) > 1:
                self.model.Add(sum(l_vars) <= 1)

        # 4.4 Larangan Bentrok Jadwal Mahasiswa pada checkpoint jam aktual
        for g_vars in self.group_cp_vars.values():
            if len(g_vars) > 1:
                self.model.Add(sum(g_vars) <= 1)

    def _add_soft_constraints_and_objective(
        self,
        hint_group_cps: Optional[Set[Tuple[str, str, int]]] = None,
        hint_lect_days: Optional[Set[Tuple[str, str]]] = None,
    ) -> None:
        """
        Penerapan Batasan Lunak 5.1 - 5.5:
        min Z = W1*P_Gap + W2*P_Pref + W3*P_Spread + W4*P_RoomWaste
        """
        # -------------------------------------------------------------
        # 5.1 Student Gap / Idle Time Penalty (P_Gap)
        # -------------------------------------------------------------
        for g in self.groups:
            for day, checkpoints in self.spec.day_checkpoints.items():
                m = len(checkpoints)
                if m <= 2:
                    continue

                z_vars: List[cp_model.IntVar] = []
                z_hint_vals: List[int] = []
                any_unlocked = False

                for cp in checkpoints:
                    is_fixed_occ = (g.id, day, cp) in self.fixed_group_checkpoints
                    if is_fixed_occ:
                        z_vars.append(self.model.NewConstant(1))
                        z_hint_vals.append(1)
                        continue

                    occupying_y = self.group_cp_vars.get((g.id, day, cp), [])
                    if occupying_y:
                        any_unlocked = True
                    if len(occupying_y) == 1:
                        z_vars.append(occupying_y[0])
                    elif len(occupying_y) > 1:
                        z_var = self.model.NewBoolVar(f"z_{g.id}_{day}_{cp}")
                        self.model.Add(z_var == sum(occupying_y))
                        if hint_group_cps is not None:
                            h_val = 1 if (g.id, day, cp) in hint_group_cps else 0
                            self.model.AddHint(z_var, h_val)
                        z_vars.append(z_var)
                    else:
                        z_vars.append(self.model.NewConstant(0))

                    if hint_group_cps is not None:
                        z_hint_vals.append(1 if (g.id, day, cp) in hint_group_cps else 0)

                if not any_unlocked:
                    continue

                # Prefix & Suffix indicators
                has_prev: List[cp_model.IntVar] = [self.model.NewConstant(0)]
                prev_hints: List[int] = [0]
                for i in range(1, m):
                    prev_ind = self.model.NewBoolVar(f"has_prev_{g.id}_{day}_{checkpoints[i]}")
                    self.model.AddMaxEquality(prev_ind, [has_prev[i - 1], z_vars[i - 1]])
                    has_prev.append(prev_ind)
                    if hint_group_cps is not None:
                        ph = 1 if (prev_hints[i - 1] or z_hint_vals[i - 1]) else 0
                        prev_hints.append(ph)
                        self.model.AddHint(prev_ind, ph)

                has_next: List[cp_model.IntVar] = [self.model.NewConstant(0)] * m
                next_hints: List[int] = [0] * m
                for i in range(m - 2, -1, -1):
                    next_ind = self.model.NewBoolVar(f"has_next_{g.id}_{day}_{checkpoints[i]}")
                    self.model.AddMaxEquality(next_ind, [has_next[i + 1], z_vars[i + 1]])
                    has_next[i] = next_ind
                    if hint_group_cps is not None:
                        nh = 1 if (next_hints[i + 1] or z_hint_vals[i + 1]) else 0
                        next_hints[i] = nh
                        self.model.AddHint(next_ind, nh)

                for i in range(1, m - 1):
                    gap_var = self.model.NewBoolVar(f"gap_{g.id}_{day}_{checkpoints[i]}")
                    self.model.Add(gap_var >= has_prev[i] + has_next[i] - 1 - z_vars[i])
                    self.model.Add(gap_var <= has_prev[i])
                    self.model.Add(gap_var <= has_next[i])
                    self.model.Add(gap_var <= 1 - z_vars[i])
                    if hint_group_cps is not None:
                        gh = 1 if (prev_hints[i] and next_hints[i] and not z_hint_vals[i]) else 0
                        self.model.AddHint(gap_var, gh)
                    self.gap_vars.append(gap_var)

        # -------------------------------------------------------------
        # 5.2 Lecturer & Course Time/Day Preference Penalty (P_Pref)
        # -------------------------------------------------------------
        for (c_id, _r_id, s_id), y_var in self.y.items():
            course = self.courses_map[c_id]
            start_slot = self.slots_map[s_id]
            placement = self._get_placement(course, start_slot)
            occ_slots = placement.occupied_slots if placement else [start_slot]

            total_pref_cost = compute_slot_preference_cost(
                course, start_slot, occ_slots, self.lecturers_map
            )
            if total_pref_cost > 0:
                self.pref_terms.append((total_pref_cost, y_var))

        # -------------------------------------------------------------
        # 5.3 Lecturer Teaching Days Spread Penalty (P_Spread)
        # -------------------------------------------------------------
        for (d_id, day), day_y_vars in self.lect_day_vars.items():
            if not day_y_vars:
                continue
            if (d_id, day) in self.fixed_lect_days:
                # Hari ini sudah ditempati kelas terkunci; tambahan kelas di hari sama gratis spread
                continue
            u_dh = self.model.NewBoolVar(f"u_{d_id}_{day}")
            self.model.AddMaxEquality(u_dh, day_y_vars)
            if hint_lect_days is not None:
                self.model.AddHint(u_dh, 1 if (d_id, day) in hint_lect_days else 0)
            self.u_spread_vars.append(u_dh)

        # -------------------------------------------------------------
        # 5.4 Room Utilization / Waste Penalty (P_RoomWaste)
        # -------------------------------------------------------------
        for (c_id, r_id, _s_id), y_var in self.y.items():
            course = self.courses_map[c_id]
            room = self.rooms_map[r_id]
            wasted_seats = room.capacity - course.size
            if wasted_seats > 0:
                self.waste_terms.append((wasted_seats, y_var))

        # -------------------------------------------------------------
        # 5.5 Formulasi Fungsi Tujuan Utama (Objective Minimization)
        # min Z = W1*P_Gap + W2*P_Pref + W3*P_Spread + W4*P_RoomWaste
        # -------------------------------------------------------------
        objective_expr = []

        if self.gap_vars and self.weights.w_gap > 0:
            objective_expr.append(self.weights.w_gap * sum(self.gap_vars))

        if self.pref_terms and self.weights.w_pref > 0:
            pref_sum = sum(cost * var for cost, var in self.pref_terms)
            objective_expr.append(self.weights.w_pref * pref_sum)

        if self.u_spread_vars and self.weights.w_spread > 0:
            objective_expr.append(self.weights.w_spread * sum(self.u_spread_vars))

        if self.waste_terms and self.weights.w_waste > 0:
            waste_sum = sum(w * var for w, var in self.waste_terms)
            objective_expr.append(self.weights.w_waste * waste_sum)

        if objective_expr:
            self.model.Minimize(sum(objective_expr))

    def extract_assignment_map(
        self, solver: "cp_model.CpSolver"
    ) -> Dict[str, Tuple[str, str]]:
        """Mengekstrak peta {class_id: (room_id, start_slot_id)} dari solver + kelas terkunci."""
        assignments: Dict[str, Tuple[str, str]] = dict(self.fixed_assignments)
        for (c_id, r_id, s_id), y_var in self.y.items():
            if solver.Value(y_var) == 1:
                assignments[c_id] = (r_id, s_id)
        return assignments

    def build_outputs_from_assignments(
        self, assignments: Dict[str, Tuple[str, str]]
    ) -> Tuple[List[ScheduledClassOutput], PenaltyBreakdown]:
        """Mengubah peta assignment menjadi daftar ScheduledClassOutput dan PenaltyBreakdown."""
        scheduled_classes: List[ScheduledClassOutput] = []

        for c in self.courses:
            pair = assignments.get(c.id)
            if not pair:
                continue
            r_id, s_id = pair
            room = self.rooms_map[r_id]
            start_slot = self.slots_map[s_id]
            placement = self._get_placement(c, start_slot)
            if placement is None:
                continue

            occupied_slots = placement.occupied_slots
            end_slot_idx = max(s.index for s in occupied_slots)

            lect_names = [
                self.lecturers_map[d_id].name
                for d_id in c.lecturer_ids
                if d_id in self.lecturers_map
            ]
            group_names = [
                self.groups_map[g_id].name
                for g_id in c.group_ids
                if g_id in self.groups_map
            ]

            if self.spec.overlap_mode:
                start_time_label = minutes_to_hhmm(placement.start_min)
                end_time_label = minutes_to_hhmm(placement.end_min)
            else:
                start_time_label = start_slot.time_label.split("-")[0].strip()
                end_time_label = occupied_slots[-1].time_label.split("-")[-1].strip()
                try:
                    s_parts = start_time_label.split(":")
                    if len(s_parts) == 2:
                        sh, sm = int(s_parts[0]), int(s_parts[1])
                        total_end_min = sh * 60 + sm + (c.sks * 50)
                        end_time_label = f"{total_end_min // 60:02d}:{total_end_min % 60:02d}"
                except Exception:
                    pass

            scheduled_classes.append(
                ScheduledClassOutput(
                    class_id=c.id,
                    course_code=c.code,
                    course_name=c.name,
                    class_label=c.class_label,
                    department=c.department,
                    semester=c.semester,
                    size=c.size,
                    duration=c.duration,
                    sks=c.sks,
                    room_id=room.id,
                    room_name=room.name,
                    room_capacity=room.capacity,
                    room_type=room.room_type,
                    floor=room.floor,
                    building=room.building,
                    day=start_slot.day,
                    start_slot_index=start_slot.index,
                    end_slot_index=end_slot_idx,
                    start_time=start_time_label,
                    end_time=end_time_label,
                    slot_ids=[s.id for s in occupied_slots],
                    lecturer_names=lect_names,
                    group_names=group_names,
                )
            )

        scheduled_classes.sort(
            key=lambda item: (
                DAY_ORDER.get(item.day, 99),
                item.start_slot_index,
                item.room_name,
            )
        )

        breakdown = evaluate_assignments(
            assignments=assignments,
            courses=self.courses,
            rooms=self.rooms,
            slots=self.slots,
            lecturers=self.lecturers,
            groups=self.groups,
            weights=self.weights,
        )
        return scheduled_classes, breakdown

    def extract_solution(
        self, solver: cp_model.CpSolver
    ) -> Tuple[List[ScheduledClassOutput], PenaltyBreakdown]:
        """
        Mengekstrak hasil pemecahan solver menjadi struktur DTO dan PenaltyBreakdown eksak.
        """
        assignments = self.extract_assignment_map(solver)
        return self.build_outputs_from_assignments(assignments)
