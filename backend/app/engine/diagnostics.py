"""
Modul Diagnostik & Analisis Kelayakan Pra-Jadwal (Pre-Flight Diagnostics).
Sesuai Dokumen task.md Bagian 7 (Penanganan Diagnosis Model).
"""

from collections import defaultdict
from typing import Dict, List

from app.engine.evaluator import (
    build_timeline_spec,
    is_room_eligible_for_course,
    resolve_course_placement,
    room_supports_accessibility,
)
from app.engine.initial_schedule import find_large_room_shortage
from app.models.domain import (
    CourseClass,
    Lecturer,
    Room,
    RoomType,
    StudentGroup,
    TimeSlot,
)
from app.schemas.schedule_dto import DiagnosticsOutput


class ScheduleDiagnostics:
    """
    Menyediakan analisis analitis untuk memeriksa kelayakan jadwal (feasibility check)
    dan mengisolasi potensi sumber konflik (unsatisfiable core / bottlenecks).
    """

    @staticmethod
    def run_preflight_checks(
        courses: List[CourseClass],
        rooms: List[Room],
        slots: List[TimeSlot],
        lecturers: List[Lecturer],
        groups: List[StudentGroup],
    ) -> DiagnosticsOutput:
        conflict_notes: List[str] = []
        unassigned_candidates: List[str] = []
        spec = build_timeline_spec(slots)

        total_demand_slot_hours = sum(c.duration for c in courses)
        total_room_slot_hours = len(rooms) * len(slots)

        # -------------------------------------------------------------
        # 1. Analisis Kapasitas Total vs Beban Jam Total (task.md 7.2)
        # -------------------------------------------------------------
        utilization_pct = (
            (total_demand_slot_hours / total_room_slot_hours * 100.0)
            if total_room_slot_hours > 0
            else 0.0
        )
        is_capacity_sufficient = total_demand_slot_hours <= total_room_slot_hours

        if not is_capacity_sufficient:
            conflict_notes.append(
                f"[CRITICAL] Total beban kelas ({total_demand_slot_hours} slot-jam) melebihi "
                f"total daya tampung ruangan ({total_room_slot_hours} slot-jam)."
            )

        # Jika mode kampus memakai slot beririsan, evaluasi juga beban menit SKS aktual
        if spec.overlap_mode and rooms:
            total_demand_minutes = sum(max(1, c.sks) * 50 for c in courses)
            # Senin-Kamis (07:30-19:00 = 690m) + Jumat dipotong jeda Sholat (11:55-13:20 = 85m)
            weekly_room_minutes = len(rooms) * (4 * 690 + 605)
            if total_demand_minutes > weekly_room_minutes:
                is_capacity_sufficient = False
                conflict_notes.append(
                    f"[CRITICAL] Total kebutuhan menit kuliah ({total_demand_minutes} mnt) melampaui "
                    f"kapasitas jam efektif ruangan ({weekly_room_minutes} mnt)."
                )

        # Cek per Tipe Ruang (Teori vs Lab, termasuk ruang 'Umum' yang fleksibel)
        theory_courses = [c for c in courses if c.room_type == RoomType.TEORI.value]
        lab_courses = [c for c in courses if c.room_type == RoomType.LAB.value]
        theory_rooms = [r for r in rooms if r.room_type in (RoomType.TEORI.value, "Umum")]
        lab_rooms = [r for r in rooms if r.room_type in (RoomType.LAB.value, "Umum")]

        theory_demand = sum(c.duration for c in theory_courses)
        theory_supply = len(theory_rooms) * len(slots)
        if theory_demand > theory_supply:
            conflict_notes.append(
                f"[CRITICAL] Permintaan Ruang Teori ({theory_demand} slot) melebihi kapasitas Teori ({theory_supply} slot)."
            )

        lab_demand = sum(c.duration for c in lab_courses)
        lab_supply = len(lab_rooms) * len(slots)
        if lab_demand > lab_supply:
            conflict_notes.append(
                f"[CRITICAL] Permintaan Laboratorium ({lab_demand} slot) melebihi kapasitas Lab ({lab_supply} slot)."
            )

        # -------------------------------------------------------------
        # 2. Pemeriksaan Kesesuaian Kelas Individu (Kapasitas, Tipe & Aksesibilitas)
        # -------------------------------------------------------------
        accessible_courses = [c for c in courses if c.requires_accessibility]
        accessible_rooms = [r for r in rooms if room_supports_accessibility(r)]
        acc_demand = sum(c.duration for c in accessible_courses)
        acc_supply = len(accessible_rooms) * len(slots)
        if accessible_courses and acc_demand > acc_supply:
            conflict_notes.append(
                f"[ACCESSIBILITY_SHORTAGE] Kebutuhan kelas ramah aksesibilitas ({acc_demand} slot) "
                f"melebihi kapasitas ruang Lantai 1 ({acc_supply} slot)."
            )

        for c in courses:
            eligible_rooms = [r for r in rooms if is_room_eligible_for_course(c, r)]
            if not eligible_rooms:
                cap_type_rooms = [
                    r
                    for r in rooms
                    if (r.room_type == c.room_type or r.room_type == "Umum") and r.capacity >= c.size
                ]
                if c.requires_accessibility and cap_type_rooms:
                    msg = (
                        f"Kelas {c.code} ({c.name} - {c.class_label}, ukuran {c.size}) membutuhkan "
                        f"aksesibilitas Lantai 1, tetapi tidak ada ruang Lantai 1 yang memenuhi kapasitas!"
                    )
                    conflict_notes.append(f"[ACCESSIBILITY_SHORTAGE] {msg}")
                else:
                    msg = (
                        f"Kelas {c.code} ({c.name} - {c.class_label}, ukuran {c.size}, tipe {c.room_type}) "
                        f"tidak memiliki ruangan yang memenuhi kriteria kapasitas & tipe!"
                    )
                    conflict_notes.append(f"[ROOM_OVERLOAD] {msg}")
                unassigned_candidates.append(c.id)

        large_room_shortage = find_large_room_shortage(courses, rooms, slots)
        if large_room_shortage:
            conflict_notes.append(f"[LARGE_ROOM_SHORTAGE] {large_room_shortage}")

        # -------------------------------------------------------------
        # 3. Pemeriksaan Batas Durasi Harian & Jeda Jumat (Day Boundary Feasibility)
        # -------------------------------------------------------------
        max_daily_slots = max((len(s_list) for s_list in spec.slots_by_day.values()), default=0)
        for c in courses:
            has_valid_slot = any(
                resolve_course_placement(c, s, spec) is not None for s in slots
            )
            if not has_valid_slot:
                msg = (
                    f"Kelas {c.code} memiliki durasi {c.duration} slot ({c.sks} SKS), "
                    f"tidak muat pada slot harian tertinggi ({max_daily_slots} slot)."
                )
                conflict_notes.append(f"[DURATION_OVERFLOW] {msg}")
                if c.id not in unassigned_candidates:
                    unassigned_candidates.append(c.id)

        # -------------------------------------------------------------
        # 4. Beban Mengajar Dosen vs Ketersediaan (task.md 7.3)
        # -------------------------------------------------------------
        lecturers_map = {d.id: d for d in lecturers}
        lecturer_teaching_demand: Dict[str, int] = defaultdict(int)
        for c in courses:
            for d_id in c.lecturer_ids:
                lecturer_teaching_demand[d_id] += c.duration

        total_slots_count = len(slots)
        for d_id, demand in lecturer_teaching_demand.items():
            lecturer = lecturers_map.get(d_id)
            if not lecturer:
                continue
            available_slots = total_slots_count - len(lecturer.unavailable_slot_ids)
            if demand > available_slots:
                conflict_notes.append(
                    f"[LECTURER_OVERLOAD] Dosen {lecturer.name} memiliki beban {demand} slot, "
                    f"namun hanya memiliki {available_slots} slot waktu tersedia."
                )

        # -------------------------------------------------------------
        # 5. Beban Kelompok Mahasiswa / Rombel Wajib (Group Conflict Bottleneck)
        # -------------------------------------------------------------
        group_demand: Dict[str, int] = defaultdict(int)
        for c in courses:
            if not c.is_mandatory:
                continue
            for g_id in c.group_ids:
                group_demand[g_id] += c.duration

        groups_map = {g.id: g for g in groups}
        for g_id, demand in group_demand.items():
            if demand > total_slots_count:
                grp = groups_map.get(g_id)
                grp_name = grp.name if grp else g_id
                conflict_notes.append(
                    f"[GROUP_OVERLOAD] Kelompok mahasiswa {grp_name} memiliki total beban {demand} slot, "
                    f"melebihi seluruh slot waktu dalam seminggu ({total_slots_count} slot)."
                )

        # Estimasi ketersediaan dosen per slot
        peak_lecturer_load_per_slot: Dict[str, int] = {}
        for s in slots:
            available_lect_count = sum(
                1 for d in lecturers if s.id not in d.unavailable_slot_ids
            )
            peak_lecturer_load_per_slot[s.id] = available_lect_count

        return DiagnosticsOutput(
            total_demand_slot_hours=total_demand_slot_hours,
            total_room_slot_hours=total_room_slot_hours,
            utilization_percentage=round(utilization_pct, 2),
            is_capacity_sufficient=is_capacity_sufficient,
            peak_lecturer_load_per_slot=peak_lecturer_load_per_slot,
            unassigned_classes=unassigned_candidates,
            conflict_notes=conflict_notes,
        )
