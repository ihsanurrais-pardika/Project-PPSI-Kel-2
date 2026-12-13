"""
Penyusun jadwal awal dan penjelasan kelas yang belum terjadwal.

Jadwal awal dibuat dengan menempatkan kelas satu per satu. Kelas yang gagal
mendapat tempat dinaikkan prioritasnya lalu penyusunan diulang. Hasilnya dipakai
sebagai titik awal CP-SAT, sehingga selalu ada jadwal yang dapat ditampilkan.
"""

import random
import time
from collections import defaultdict
from typing import Dict, List, Optional, Set, Tuple

from app.engine.evaluator import (
    CoursePlacement,
    build_timeline_spec,
    is_lecturer_available_for_placement,
    is_room_eligible_for_course,
    resolve_course_placement,
)
from app.models.domain import CourseClass, Lecturer, Room, TimeSlot
from app.schemas.schedule_dto import UnplacedClassOutput

Assignment = Dict[str, Tuple[str, str]]


def list_valid_placements(
    courses: List[CourseClass],
    slots: List[TimeSlot],
    lecturers: List[Lecturer],
) -> Dict[str, List[Tuple[TimeSlot, CoursePlacement]]]:
    """Daftar slot mulai yang muat di hari kuliah dan tidak mengenai halangan dosen."""
    spec = build_timeline_spec(slots)
    lecturers_map = {d.id: d for d in lecturers}
    result: Dict[str, List[Tuple[TimeSlot, CoursePlacement]]] = {}
    for course in courses:
        options = []
        for slot in slots:
            placement = resolve_course_placement(course, slot, spec)
            if placement is not None and is_lecturer_available_for_placement(
                course, placement, lecturers_map
            ):
                options.append((slot, placement))
        result[course.id] = options
    return result


def split_placeable(
    courses: List[CourseClass],
    rooms: List[Room],
    slots: List[TimeSlot],
    lecturers: List[Lecturer],
) -> Tuple[List[CourseClass], List[CourseClass]]:
    """Memisahkan kelas yang punya minimal satu pilihan ruang dan waktu dari yang tidak."""
    placements = list_valid_placements(courses, slots, lecturers)
    placeable, impossible = [], []
    for course in courses:
        has_room = any(is_room_eligible_for_course(course, r) for r in rooms)
        (placeable if has_room and placements[course.id] else impossible).append(course)
    return placeable, impossible


def _people_keys(course: CourseClass) -> List[Tuple[str, str]]:
    keys = [("dosen", d_id) for d_id in course.lecturer_ids]
    if course.is_mandatory:
        keys += [("rombel", g_id) for g_id in course.group_ids]
    return keys


def build_initial_assignments(
    courses: List[CourseClass],
    rooms: List[Room],
    slots: List[TimeSlot],
    lecturers: List[Lecturer],
    time_limit_seconds: float = 3.0,
    random_seed: int = 42,
) -> Assignment:
    """Menempatkan kelas sebanyak mungkin tanpa melanggar batasan keras."""
    deadline = time.time() + time_limit_seconds
    rng = random.Random(random_seed)
    placements = list_valid_placements(courses, slots, lecturers)
    rooms_by_course = {
        c.id: sorted(
            (r for r in rooms if is_room_eligible_for_course(c, r)),
            key=lambda r: (r.capacity, r.id),
        )
        for c in courses
    }
    people = {c.id: _people_keys(c) for c in courses}
    load: Dict[Tuple[str, str], int] = defaultdict(int)
    for c in courses:
        for key in people[c.id]:
            load[key] += max(1, c.sks)

    # Makin sedikit pilihan ruang dan makin sibuk dosen/rombelnya, makin awal ditempatkan
    priority = {
        c.id: 100.0 / max(1, len(rooms_by_course[c.id]))
        + max((load[k] for k in people[c.id]), default=0)
        + c.sks
        for c in courses
    }

    best: Assignment = {}
    while True:
        order = sorted(courses, key=lambda c: (-priority[c.id], rng.random()))
        busy: Set[Tuple[str, str, str, int]] = set()
        current: Assignment = {}
        failed: List[CourseClass] = []

        for course in order:
            options = placements[course.id][:]
            rng.shuffle(options)
            chosen: Optional[Tuple[Room, TimeSlot, CoursePlacement]] = None
            for slot, placement in options:
                cps = placement.checkpoint_keys
                if any((k, i, d, cp) in busy for k, i in people[course.id] for d, cp in cps):
                    continue
                for room in rooms_by_course[course.id]:
                    if chosen and room.capacity >= chosen[0].capacity:
                        break
                    if not any(("ruang", room.id, d, cp) in busy for d, cp in cps):
                        chosen = (room, slot, placement)
                        break
            if chosen is None:
                failed.append(course)
                continue
            room, slot, placement = chosen
            current[course.id] = (room.id, slot.id)
            for d, cp in placement.checkpoint_keys:
                busy.add(("ruang", room.id, d, cp))
                for kind, person_id in people[course.id]:
                    busy.add((kind, person_id, d, cp))

        if len(current) > len(best):
            best = current
        if not failed or time.time() >= deadline:
            return best
        for course in failed:
            priority[course.id] += 10.0


def max_classes_per_room(sks: int, slots: List[TimeSlot]) -> int:
    """Batas atas jumlah kelas berdurasi `sks` yang muat di satu ruang dalam seminggu."""
    spec = build_timeline_spec(slots)
    sample = CourseClass(
        id="_", code="_", name="_", class_label="_", department="_", semester=1, size=1,
        duration=2 if sks >= 3 else 1, lecturer_ids=[], group_ids=[], sks=sks,
    )
    by_day: Dict[str, List[Set[Tuple[str, int]]]] = defaultdict(list)
    for slot in slots:
        placement = resolve_course_placement(sample, slot, spec)
        if placement is not None:
            by_day[slot.day].append(set(placement.checkpoint_keys))
    total = 0
    for options in by_day.values():
        used: Set[Tuple[str, int]] = set()
        for keys in sorted(options, key=lambda k: max(cp for _, cp in k)):
            if not used & keys:
                used |= keys
                total += 1
    return total


def find_large_room_shortage(
    courses: List[CourseClass], rooms: List[Room], slots: List[TimeSlot]
) -> Optional[str]:
    """Mendeteksi kelas besar yang jumlahnya melebihi daya tampung ruang yang muat."""
    # Kelas tanpa ruang sama sekali sudah dilaporkan terpisah
    courses = [c for c in courses if any(r.capacity >= c.size for r in rooms)]
    for size in sorted({c.size for c in courses}, reverse=True):
        fitting = [r for r in rooms if r.capacity >= size]
        for sks in sorted({c.sks for c in courses}):
            demand = [c for c in courses if c.size >= size and c.sks >= sks]
            limit = len(fitting) * max_classes_per_room(sks, slots)
            if len(demand) > limit:
                names = ", ".join(sorted(r.name for r in fitting))
                return (
                    f"Ada {len(demand)} kelas ({sks} SKS atau lebih) dengan {size} mahasiswa atau "
                    f"lebih, tetapi ruang yang muat hanya {len(fitting)} ({names}) dan menampung "
                    f"paling banyak {limit} kelas seminggu. Tambah ruang besar atau pecah sebagian kelas."
                )
    return None


def explain_unplaced(
    courses: List[CourseClass],
    rooms: List[Room],
    slots: List[TimeSlot],
    lecturers: List[Lecturer],
    assignments: Assignment,
) -> List[UnplacedClassOutput]:
    """Menjelaskan alasan setiap kelas yang tidak masuk jadwal."""
    missing = [c for c in courses if c.id not in assignments]
    if not missing:
        return []

    placements = list_valid_placements(courses, slots, lecturers)
    busy: Set[Tuple[str, str, str, int]] = set()
    for course in courses:
        pair = assignments.get(course.id)
        if not pair:
            continue
        placement = next((p for s, p in placements[course.id] if s.id == pair[1]), None)
        for d, cp in placement.checkpoint_keys if placement else []:
            busy.add(("ruang", pair[0], d, cp))
            for kind, person_id in _people_keys(course):
                busy.add((kind, person_id, d, cp))

    result = []
    for course in missing:
        fitting = [r for r in rooms if is_room_eligible_for_course(course, r)]
        people_free = [
            p
            for _, p in placements[course.id]
            if not any(
                (k, i, d, cp) in busy for k, i in _people_keys(course) for d, cp in p.checkpoint_keys
            )
        ]
        if not fitting:
            largest = max((r.capacity for r in rooms), default=0)
            if course.size > largest:
                reason = f"Jumlah mahasiswa {course.size}, sedangkan ruang terbesar hanya {largest} kursi."
            else:
                reason = "Tidak ada ruang yang sesuai dengan tipe atau kebutuhan aksesibilitas kelas ini."
        elif not placements[course.id]:
            reason = "Tidak ada jam kuliah yang cocok dengan durasi kelas dan ketersediaan dosen."
        elif not people_free:
            reason = "Dosen atau rombel kelas ini sudah terisi di semua jam yang tersedia."
        else:
            names = ", ".join(sorted(r.name for r in fitting)) if len(fitting) <= 4 else ""
            reason = (
                f"Ruang yang muat untuk {course.size} mahasiswa hanya {len(fitting)}"
                f"{f' ({names})' if names else ''} dan sudah penuh di jam yang tersedia."
            )
        result.append(
            UnplacedClassOutput(
                class_id=course.id,
                course_code=course.code,
                course_name=course.name,
                class_label=course.class_label,
                department=course.department,
                size=course.size,
                reason=reason,
            )
        )
    return result
