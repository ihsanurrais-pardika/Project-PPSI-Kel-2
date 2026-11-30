"""
Single-Source-of-Truth Schedule Evaluator & Timeline Engine.
Digunakan bersama oleh CPSATSchedulerModel, CPSATSchedulerService (Fix-and-Optimize),
diagnostik, dan Genetic Algorithm (GA) agar perhitungan bentrok & penalti 100% konsisten.
"""

from collections import defaultdict
from dataclasses import dataclass
import re
from typing import Dict, List, Optional, Set, Tuple

from app.models.domain import (
    CourseClass,
    Lecturer,
    ObjectiveWeights,
    Room,
    StudentGroup,
    TimeSlot,
)
from app.schemas.schedule_dto import PenaltyBreakdown, ScheduledClassOutput

DAY_ORDER: Dict[str, int] = {
    "Senin": 1,
    "Selasa": 2,
    "Rabu": 3,
    "Kamis": 4,
    "Jumat": 5,
}

# Jam jeda Sholat Jumat FTI: 11:55 - 13:20 WIB
FRIDAY_PRAYER_BREAK: Tuple[int, int] = (11 * 60 + 55, 13 * 60 + 20)
# Batas akhir perkuliahan kampus reguler: 19:00 WIB
CAMPUS_MAX_END_MIN: int = 19 * 60

PREF_DAY_PENALTY_UNIT: int = 5
PREF_TIME_PENALTY_UNIT: int = 4

_CLOCK_RE = re.compile(r"(\d{1,2})[:.](\d{2})")
_ACCESSIBLE_TOKENS = (
    "akses",
    "difabel",
    "disabilitas",
    "wheelchair",
    "ramp",
    "lift",
    "elevator",
    "lantai 1",
    "accessible",
)
_IGNORED_PREF_TOKENS = {"", "-", "fleksibel", "flexible", "bebas", "semua", "any", "none"}


@dataclass(frozen=True)
class TimelineSpec:
    slots_by_id: Dict[str, TimeSlot]
    slots_by_index: Dict[int, TimeSlot]
    slots_by_day: Dict[str, List[TimeSlot]]
    slot_ranges: Dict[str, Optional[Tuple[int, int]]]
    overlap_mode: bool
    day_checkpoints: Dict[str, List[int]]


@dataclass(frozen=True)
class CoursePlacement:
    start_min: int
    end_min: int
    occupied_slots: List[TimeSlot]
    checkpoint_keys: List[Tuple[str, int]]


def parse_clock_range(time_label: str) -> Optional[Tuple[int, int]]:
    """Mem-parsing label jam seperti '07:30-09:10' menjadi tuple menit (450, 550)."""
    if not time_label:
        return None
    matches = _CLOCK_RE.findall(time_label)
    if len(matches) < 2:
        return None
    sh, sm = int(matches[0][0]), int(matches[0][1])
    eh, em = int(matches[1][0]), int(matches[1][1])
    if not (0 <= sh <= 23 and 0 <= sm <= 59 and 0 <= eh <= 23 and 0 <= em <= 59):
        return None
    start_min = sh * 60 + sm
    end_min = eh * 60 + em
    if end_min <= start_min:
        return None
    return start_min, end_min


def minutes_to_hhmm(minutes: int) -> str:
    hour = (minutes // 60) % 24
    minute = minutes % 60
    return f"{hour:02d}:{minute:02d}"


def intervals_overlap(start_a: int, end_a: int, start_b: int, end_b: int) -> bool:
    return max(start_a, start_b) < min(end_a, end_b)


def has_overlapping_day_clocks(slots: List[TimeSlot]) -> bool:
    """Mengembalikan True bila pada satu hari ada dua slot dengan jam saling beririsan."""
    ranges_by_day: Dict[str, List[Tuple[int, int]]] = defaultdict(list)
    for s in slots:
        rng = parse_clock_range(s.time_label)
        if rng is not None:
            ranges_by_day[s.day].append(rng)
    for day_ranges in ranges_by_day.values():
        sorted_r = sorted(day_ranges)
        for idx in range(len(sorted_r) - 1):
            if intervals_overlap(
                sorted_r[idx][0],
                sorted_r[idx][1],
                sorted_r[idx + 1][0],
                sorted_r[idx + 1][1],
            ):
                return True
    return False


def room_supports_accessibility(room: Room) -> bool:
    """Ruang ramah aksesibilitas jika di lantai 1 atau memiliki fitur aksesibilitas."""
    if int(room.floor or 1) == 1:
        return True
    features_blob = " ".join(room.features or []).lower()
    return any(tok in features_blob for tok in _ACCESSIBLE_TOKENS)


def is_room_eligible_for_course(course: CourseClass, room: Room) -> bool:
    """Validasi keras kapasitas, tipe ruang, dan kebutuhan aksesibilitas lantai 1."""
    if room.capacity < course.size:
        return False
    if room.room_type != "Umum" and course.room_type != room.room_type:
        return False
    if course.requires_accessibility and not room_supports_accessibility(room):
        return False
    return True


def build_timeline_spec(slots: List[TimeSlot]) -> TimelineSpec:
    slots_by_id = {s.id: s for s in slots}
    slots_by_index = {s.index: s for s in slots}
    slots_by_day: Dict[str, List[TimeSlot]] = defaultdict(list)
    slot_ranges: Dict[str, Optional[Tuple[int, int]]] = {}

    for s in sorted(slots, key=lambda x: x.index):
        slots_by_day[s.day].append(s)
        slot_ranges[s.id] = parse_clock_range(s.time_label)

    overlap_mode = has_overlapping_day_clocks(slots)
    day_checkpoints: Dict[str, List[int]] = {}
    for day, d_slots in slots_by_day.items():
        if overlap_mode:
            cps = sorted({
                slot_ranges[s.id][0]
                for s in d_slots
                if slot_ranges[s.id] is not None
            })
            day_checkpoints[day] = cps
        else:
            day_checkpoints[day] = [s.index for s in d_slots]

    return TimelineSpec(
        slots_by_id=slots_by_id,
        slots_by_index=slots_by_index,
        slots_by_day=dict(slots_by_day),
        slot_ranges=slot_ranges,
        overlap_mode=overlap_mode,
        day_checkpoints=day_checkpoints,
    )


def resolve_course_placement(
    course: CourseClass,
    start_slot: TimeSlot,
    spec: TimelineSpec,
) -> Optional[CoursePlacement]:
    """
    Menghitung rentang waktu nyata [start_min, end_min), daftar slot terpakai,
    serta checkpoint timeline yang diduduki kelas c jika dimulai pada start_slot.
    Mengembalikan None jika melanggar batas hari, jeda Sholat Jumat, atau batas jam kampus.
    """
    if not spec.overlap_mode:
        occupied_slots: List[TimeSlot] = []
        for offset in range(max(1, course.duration)):
            target_idx = start_slot.index + offset
            occ = spec.slots_by_index.get(target_idx)
            if occ is None or occ.day != start_slot.day:
                return None
            occupied_slots.append(occ)

        first_rng = spec.slot_ranges.get(occupied_slots[0].id)
        last_rng = spec.slot_ranges.get(occupied_slots[-1].id)
        if first_rng is not None and last_rng is not None:
            start_min = first_rng[0]
            end_min = last_rng[1]
        else:
            start_min = start_slot.daily_index * 100
            end_min = (start_slot.daily_index + len(occupied_slots)) * 100

        checkpoints = [(start_slot.day, occ.index) for occ in occupied_slots]
        return CoursePlacement(
            start_min=start_min,
            end_min=end_min,
            occupied_slots=occupied_slots,
            checkpoint_keys=checkpoints,
        )

    # Mode kampus dengan slot awal beririsan (FTI)
    start_rng = spec.slot_ranges.get(start_slot.id)
    if start_rng is None:
        return None

    st_min = start_rng[0]
    duration_minutes = max(1, int(course.sks or 2)) * 50
    en_min = st_min + duration_minutes

    if en_min > CAMPUS_MAX_END_MIN:
        return None
    if start_slot.day.lower() == "jumat" and intervals_overlap(
        st_min, en_min, FRIDAY_PRAYER_BREAK[0], FRIDAY_PRAYER_BREAK[1]
    ):
        return None

    occupied_slots = [start_slot]
    for cand in spec.slots_by_day.get(start_slot.day, []):
        if cand.id == start_slot.id:
            continue
        c_rng = spec.slot_ranges.get(cand.id)
        if c_rng is not None and intervals_overlap(st_min, en_min, c_rng[0], c_rng[1]):
            occupied_slots.append(cand)

    cps = spec.day_checkpoints.get(start_slot.day, [])
    checkpoints = [(start_slot.day, cp) for cp in cps if st_min <= cp < en_min]
    if not checkpoints:
        checkpoints = [(start_slot.day, st_min)]

    return CoursePlacement(
        start_min=st_min,
        end_min=en_min,
        occupied_slots=occupied_slots,
        checkpoint_keys=checkpoints,
    )


def is_lecturer_available_for_placement(
    course: CourseClass,
    placement: CoursePlacement,
    lecturers_map: Dict[str, Lecturer],
) -> bool:
    """Batasan 4.7: Tidak boleh bentrok dengan slot halangan wajib dosen."""
    occ_ids = {s.id for s in placement.occupied_slots}
    for lect_id in course.lecturer_ids:
        lect = lecturers_map.get(lect_id)
        if not lect or not lect.unavailable_slot_ids:
            continue
        if occ_ids.intersection(lect.unavailable_slot_ids):
            return False
    return True


def _normalize_pref_day_rules(raw_days: List[str]) -> Tuple[Set[str], Set[str]]:
    positive_days: Set[str] = set()
    avoid_days: Set[str] = set()
    valid_days = {d.lower(): d for d in DAY_ORDER}

    for entry in raw_days or []:
        tokens = re.split(r"[,;/]+", str(entry))
        for tok in tokens:
            clean = tok.strip().lower()
            if clean in _IGNORED_PREF_TOKENS:
                continue
            if clean.startswith("hindari ") or clean.startswith("avoid "):
                for day_low, canonical in valid_days.items():
                    if day_low in clean:
                        avoid_days.add(canonical)
            else:
                for day_low, canonical in valid_days.items():
                    if day_low == clean or day_low in clean:
                        positive_days.add(canonical)
    return positive_days, avoid_days


def compute_slot_preference_cost(
    course: CourseClass,
    start_slot: TimeSlot,
    occupied_slots: List[TimeSlot],
    lecturers_map: Dict[str, Lecturer],
) -> int:
    """
    Menghitung total bobot penalti preferensi untuk penempatan kelas pada start_slot:
    1) Preferensi slot dosen (Lecturer.time_preferences) pada seluruh slot terpakai.
    2) Preferensi hari kelas (CourseClass.preferred_days).
    3) Preferensi sesi waktu kelas (CourseClass.preferred_time_slot).
    """
    total_pref_cost = 0

    for d_id in course.lecturer_ids:
        lect = lecturers_map.get(d_id)
        if not lect or not lect.time_preferences:
            continue
        for occ_slot in occupied_slots:
            total_pref_cost += int(lect.time_preferences.get(occ_slot.id, 0) or 0)

    if course.preferred_days:
        pos_days, avoid_days = _normalize_pref_day_rules(course.preferred_days)
        if start_slot.day in avoid_days:
            total_pref_cost += PREF_DAY_PENALTY_UNIT
        if pos_days and start_slot.day not in pos_days:
            total_pref_cost += PREF_DAY_PENALTY_UNIT

    if course.preferred_time_slot:
        pref_time = course.preferred_time_slot.strip().lower()
        if pref_time not in _IGNORED_PREF_TOKENS:
            rng = parse_clock_range(start_slot.time_label)
            if rng is not None:
                st_min = rng[0]
                if "pagi" in pref_time and st_min >= 11 * 60:
                    total_pref_cost += PREF_TIME_PENALTY_UNIT
                elif "siang" in pref_time and not (11 * 60 <= st_min < 15 * 60):
                    total_pref_cost += PREF_TIME_PENALTY_UNIT
                elif "sore" in pref_time and st_min < 15 * 60:
                    total_pref_cost += PREF_TIME_PENALTY_UNIT

    return total_pref_cost


def check_hard_constraint_violations(
    assignments: Dict[str, Tuple[str, str]],
    courses: List[CourseClass],
    rooms: List[Room],
    slots: List[TimeSlot],
    lecturers: List[Lecturer],
    groups: List[StudentGroup],
) -> List[str]:
    """Memeriksa seluruh batasan keras 4.1-4.7 termasuk anti-bentrok jam aktual."""
    violations: List[str] = []
    spec = build_timeline_spec(slots)
    rooms_map = {r.id: r for r in rooms}
    lecturers_map = {d.id: d for d in lecturers}

    room_cp: Dict[Tuple[str, str, int], List[str]] = defaultdict(list)
    lect_cp: Dict[Tuple[str, str, int], List[str]] = defaultdict(list)
    group_cp: Dict[Tuple[str, str, int], List[str]] = defaultdict(list)

    for c in courses:
        pair = assignments.get(c.id)
        if pair is None:
            violations.append(f"UNASSIGNED: Kelas {c.id} belum memiliki jadwal.")
            continue
        r_id, s_id = pair
        room = rooms_map.get(r_id)
        start_slot = spec.slots_by_id.get(s_id)
        if room is None:
            violations.append(f"INVALID_ROOM: Kelas {c.id} memakai ruang tidak dikenal '{r_id}'.")
            continue
        if start_slot is None:
            violations.append(f"INVALID_SLOT: Kelas {c.id} memakai slot tidak dikenal '{s_id}'.")
            continue
        if not is_room_eligible_for_course(c, room):
            violations.append(
                f"ROOM_INELIGIBLE: Kelas {c.id} ({c.size} mhs, {c.room_type}, akses={c.requires_accessibility}) "
                f"tidak cocok dengan ruang {room.name} (cap={room.capacity}, type={room.room_type}, floor={room.floor})."
            )
        placement = resolve_course_placement(c, start_slot, spec)
        if placement is None:
            violations.append(
                f"TIME_INVALID: Kelas {c.id} di {start_slot.day} {start_slot.time_label} melanggar batas jam / jeda Jumat."
            )
            continue
        if not is_lecturer_available_for_placement(c, placement, lecturers_map):
            violations.append(f"LECTURER_UNAVAILABLE: Kelas {c.id} bentrok dengan jadwal halangan dosen.")

        for day, cp in placement.checkpoint_keys:
            room_cp[(r_id, day, cp)].append(c.id)
            for d_id in c.lecturer_ids:
                lect_cp[(d_id, day, cp)].append(c.id)
            if c.is_mandatory:
                for g_id in c.group_ids:
                    group_cp[(g_id, day, cp)].append(c.id)

    for (r_id, day, cp), cids in room_cp.items():
        if len(cids) > 1:
            violations.append(f"ROOM_CLASH: Ruang {r_id} pada {day}@{cp} dipakai oleh {cids}.")
    for (d_id, day, cp), cids in lect_cp.items():
        if len(cids) > 1:
            violations.append(f"LECTURER_CLASH: Dosen {d_id} pada {day}@{cp} mengajar {cids}.")
    for (g_id, day, cp), cids in group_cp.items():
        if len(cids) > 1:
            violations.append(f"GROUP_CLASH: Rombel {g_id} pada {day}@{cp} bentrok {cids}.")

    return violations


def evaluate_assignments(
    assignments: Dict[str, Tuple[str, str]],
    courses: List[CourseClass],
    rooms: List[Room],
    slots: List[TimeSlot],
    lecturers: List[Lecturer],
    groups: List[StudentGroup],
    weights: Optional[ObjectiveWeights] = None,
) -> PenaltyBreakdown:
    """
    Menghitung PenaltyBreakdown eksak yang 100% identik dengan fungsi objektif CP-SAT:
    min Z = W1*P_Gap + W2*P_Pref + W3*P_Spread + W4*P_RoomWaste
    """
    wt = weights or ObjectiveWeights()
    spec = build_timeline_spec(slots)
    rooms_map = {r.id: r for r in rooms}
    lecturers_map = {d.id: d for d in lecturers}

    group_occupied: Dict[Tuple[str, str], Set[int]] = defaultdict(set)
    lect_days: Dict[str, Set[str]] = defaultdict(set)

    pref_val = 0
    waste_val = 0

    for c in courses:
        pair = assignments.get(c.id)
        if pair is None:
            continue
        r_id, s_id = pair
        room = rooms_map.get(r_id)
        start_slot = spec.slots_by_id.get(s_id)
        if room is None or start_slot is None:
            continue
        placement = resolve_course_placement(c, start_slot, spec)
        if placement is None:
            continue

        # 5.2 P_Pref
        pref_val += compute_slot_preference_cost(
            c, start_slot, placement.occupied_slots, lecturers_map
        )

        # 5.4 P_RoomWaste
        wasted = room.capacity - c.size
        if wasted > 0:
            waste_val += wasted

        # 5.3 P_Spread tracking
        for d_id in c.lecturer_ids:
            lect_days[d_id].add(start_slot.day)

        # 5.1 P_Gap tracking (untuk rombel wajib, sesuai CP-SAT)
        if c.is_mandatory:
            for g_id in c.group_ids:
                for day, cp in placement.checkpoint_keys:
                    group_occupied[(g_id, day)].add(cp)

    # Hitung P_Gap identik dengan has_prev & has_next pada day_checkpoints
    gap_val = 0
    for g in groups:
        for day, cps in spec.day_checkpoints.items():
            if len(cps) <= 2:
                continue
            occ_set = group_occupied.get((g.id, day))
            if not occ_set:
                continue
            occ_indices = [idx for idx, cp in enumerate(cps) if cp in occ_set]
            if len(occ_indices) <= 1:
                continue
            first_i, last_i = occ_indices[0], occ_indices[-1]
            for idx in range(first_i + 1, last_i):
                if cps[idx] not in occ_set:
                    gap_val += 1

    # Hitung P_Spread
    spread_val = sum(len(days) for days in lect_days.values())

    total_weighted = (
        wt.w_gap * gap_val
        + wt.w_pref * pref_val
        + wt.w_spread * spread_val
        + wt.w_waste * waste_val
    )

    return PenaltyBreakdown(
        gap_penalty=gap_val,
        pref_penalty=pref_val,
        spread_penalty=spread_val,
        waste_penalty=waste_val,
        total_weighted_penalty=total_weighted,
    )


def evaluate_schedule_outputs(
    schedule: List[ScheduledClassOutput],
    courses: List[CourseClass],
    rooms: List[Room],
    slots: List[TimeSlot],
    lecturers: List[Lecturer],
    groups: List[StudentGroup],
    weights: Optional[ObjectiveWeights] = None,
) -> PenaltyBreakdown:
    """Wrapper evaluator untuk daftar ScheduledClassOutput (misal dari hasil CP-SAT atau GA)."""
    slots_by_index = {s.index: s for s in slots}
    assignments: Dict[str, Tuple[str, str]] = {}
    for item in schedule:
        start_slot = slots_by_index.get(item.start_slot_index)
        if start_slot is not None:
            assignments[item.class_id] = (item.room_id, start_slot.id)
        elif item.slot_ids:
            assignments[item.class_id] = (item.room_id, item.slot_ids[0])
    return evaluate_assignments(
        assignments=assignments,
        courses=courses,
        rooms=rooms,
        slots=slots,
        lecturers=lecturers,
        groups=groups,
        weights=weights,
    )
