"""
Genetic Algorithm untuk optimasi soft constraint jadwal FTI.

Kromosom : list gen, satu gen per kelas -> (start_slot_index, room_id)
Populasi : draf CP-SAT + varian mutasi draf + sebagian acak
Seleksi  : turnamen + elitisme
Crossover: seragam per kelas
Mutasi   : ganti (slot mulai, ruang) kelas dari domain valid
Repair   : kelas yang bentrok dipindah ke posisi bebas bentrok (hard constraint)

Seluruh validasi rentang waktu, anti-bentrok jam aktual (overlap_mode),
aksesibilitas, dan evaluasi penalti disinkronkan melalui app.engine.evaluator
agar 100% konsisten dengan model CP-SAT.
"""

from collections import Counter, defaultdict
from dataclasses import dataclass, field
import random
import time
from typing import Callable, Dict, List, Optional, Set, Tuple

from app.engine.evaluator import (
    CoursePlacement,
    TimelineSpec,
    build_timeline_spec,
    compute_slot_preference_cost,
    is_lecturer_available_for_placement,
    is_room_eligible_for_course,
    minutes_to_hhmm,
    resolve_course_placement,
)
from app.engine.params import GAParams
from app.models.domain import TimeSlot

Gene = Tuple[int, str]  # (start_slot_index, room_id)


@dataclass
class Individual:
    genes: List[Gene]
    hard: int
    penalty: Dict[str, float]
    fitness: float


@dataclass
class GAResult:
    genes: List[Gene]
    seed: int
    hard_before: int
    hard_after: int
    penalty_before: Dict[str, float]
    penalty_after: Dict[str, float]
    history: List[float] = field(default_factory=list)
    generations_run: int = 0
    moved_classes: int = 0
    elapsed_seconds: float = 0.0


class GAProblem:
    def __init__(self, courses, rooms, slots, lecturers, groups, params: GAParams):
        self.courses = list(courses)
        self.rooms = list(rooms)
        self.rooms_by_id = {room.id: room for room in rooms}
        self.p = params
        self.slots = sorted(slots, key=lambda slot: slot.index)
        self.slots_by_index = {s.index: s for s in self.slots}
        self.lecturers = {l.id: l for l in lecturers}
        self.groups = list(groups)
        self.spec: TimelineSpec = build_timeline_spec(self.slots)
        self.slots_by_day: Dict[str, List[TimeSlot]] = self.spec.slots_by_day
        self.locked: set = set()

        # Precompute placement jam aktual per (course_idx, start_slot_index)
        self._placements: Dict[Tuple[int, int], CoursePlacement] = {}
        self.domain: List[List[Gene]] = []
        empty = []

        for i, c in enumerate(self.courses):
            valid_starts: List[int] = []
            for s in self.slots:
                pl = resolve_course_placement(c, s, self.spec)
                if pl is not None:
                    self._placements[(i, s.index)] = pl
                    if is_lecturer_available_for_placement(c, pl, self.lecturers):
                        valid_starts.append(s.index)

            eligible_rooms = [r.id for r in self.rooms if is_room_eligible_for_course(c, r)]
            dom: List[Gene] = [
                (start_idx, r_id)
                for r_id in eligible_rooms
                for start_idx in valid_starts
            ]
            if not dom:
                empty.append(f"{c.code} {c.class_label}")
            self.domain.append(dom)

        if empty:
            raise ValueError(f"Kelas tanpa slot/ruang valid: {', '.join(empty[:10])}")
        self.hard_weight = self._hard_violation_weight_bound()

    def _placement_for(self, i: int, start: int) -> Optional[CoursePlacement]:
        pl = self._placements.get((i, start))
        if pl is not None:
            return pl
        sl = self.slots_by_index.get(start)
        if sl is None:
            return None
        pl = resolve_course_placement(self.courses[i], sl, self.spec)
        if pl is not None:
            self._placements[(i, start)] = pl
        return pl

    def _hard_violation_weight_bound(self) -> int:
        group_ids = {group_id for course in self.courses for group_id in course.group_ids}
        max_gap = len(group_ids) * sum(
            max(0, len(cps) - 2) for cps in self.spec.day_checkpoints.values()
        )
        max_preference = 0
        max_waste = 0
        for i, course in enumerate(self.courses):
            pref_by_start: Dict[int, int] = {}
            waste_by_room: Dict[str, int] = {}
            for start, room_id in self.domain[i]:
                if start not in pref_by_start:
                    start_slot = self.slots_by_index[start]
                    pl = self._placement_for(i, start)
                    occ_slots = pl.occupied_slots if pl else [start_slot]
                    pref_by_start[start] = compute_slot_preference_cost(
                        course, start_slot, occ_slots, self.lecturers
                    )
                if room_id not in waste_by_room:
                    waste_by_room[room_id] = max(
                        0, self.rooms_by_id[room_id].capacity - course.size
                    )
            max_preference += max(pref_by_start.values(), default=0)
            max_waste += max(waste_by_room.values(), default=0)

        max_spread = len({lecturer_id for c in self.courses for lecturer_id in c.lecturer_ids}) * len(
            self.slots_by_day
        )
        maximum_soft_score = (
            self.p.w_gap * max_gap
            + self.p.w_pref * max_preference
            + self.p.w_spread * max_spread
            + self.p.w_waste * max_waste
        )
        return maximum_soft_score + 1

    # ------------------------------------------------------------------ hard
    def _cells(self, i: int, start: int, room: str):
        c = self.courses[i]
        pl = self._placement_for(i, start)
        if pl is not None:
            cps = pl.checkpoint_keys
        else:
            sl = self.slots_by_index.get(start)
            cps = [(sl.day, start)] if sl is not None else [("", start)]

        for day, cp in cps:
            yield ("R", room, day, cp)
            for l in c.lecturer_ids:
                yield ("L", l, day, cp)
            if c.is_mandatory:
                for g in c.group_ids:
                    yield ("G", g, day, cp)

    def _occupancy(self, genes: List[Gene]) -> Counter:
        occ: Counter = Counter()
        for i, (s, r) in enumerate(genes):
            for k in self._cells(i, s, r):
                occ[k] += 1
        return occ

    def hard_violations(self, genes: List[Gene]) -> int:
        return sum(v - 1 for v in self._occupancy(genes).values() if v > 1)

    def repair(self, genes: List[Gene], rng: random.Random, passes: int = 3) -> List[Gene]:
        for _ in range(passes):
            occ = self._occupancy(genes)
            bad = [
                i for i, (s, r) in enumerate(genes)
                if any(occ[k] > 1 for k in self._cells(i, s, r))
            ]
            if not bad:
                break
            rng.shuffle(bad)
            moved = False
            for i in bad:
                if i in self.locked:
                    continue
                s, r = genes[i]
                if not any(occ[k] > 1 for k in self._cells(i, s, r)):
                    continue  # sudah beres karena kelas lain pindah
                for k in self._cells(i, s, r):
                    occ[k] -= 1
                dom = self.domain[i]
                new: Optional[Gene] = None
                for _t in range(80):
                    cand = dom[rng.randrange(len(dom))]
                    if all(occ[k] == 0 for k in self._cells(i, *cand)):
                        new = cand
                        break
                if new is None:
                    shuffled = dom[:]
                    rng.shuffle(shuffled)
                    for cand in shuffled:
                        if all(occ[k] == 0 for k in self._cells(i, *cand)):
                            new = cand
                            break
                if new is not None:
                    genes[i] = new
                    moved = True
                for k in self._cells(i, *genes[i]):
                    occ[k] += 1
            if not moved:
                break
        return genes

    # ------------------------------------------------------------------ soft
    def penalty(self, genes: List[Gene]) -> Dict[str, float]:
        group_day_cps: Dict[Tuple[str, str], Set[int]] = defaultdict(set)
        lecturer_days: Set[Tuple[str, str]] = set()
        gap = 0
        pref = 0
        waste = 0

        for i, (start, room_id) in enumerate(genes):
            c = self.courses[i]
            room = self.rooms_by_id[room_id]
            wasted = room.capacity - c.size
            if wasted > 0:
                waste += wasted

            start_slot = self.slots_by_index[start]
            pl = self._placement_for(i, start)
            occ_slots = pl.occupied_slots if pl is not None else [start_slot]
            pref += compute_slot_preference_cost(
                c, start_slot, occ_slots, self.lecturers
            )

            for l in c.lecturer_ids:
                lecturer_days.add((l, start_slot.day))

            if c.is_mandatory:
                cps = pl.checkpoint_keys if pl is not None else [(start_slot.day, start_slot.index)]
                for g in c.group_ids:
                    for day, cp in cps:
                        group_day_cps[(g, day)].add(cp)

        for (_group_id, day), occ_set in group_day_cps.items():
            checkpoints = self.spec.day_checkpoints.get(day, [])
            if len(checkpoints) <= 2 or len(occ_set) < 2:
                continue
            occ_positions = [idx for idx, cp in enumerate(checkpoints) if cp in occ_set]
            if len(occ_positions) < 2:
                continue
            first, last = occ_positions[0], occ_positions[-1]
            for idx in range(first + 1, last):
                if checkpoints[idx] not in occ_set:
                    gap += 1

        spread = len(lecturer_days)
        weighted = (
            self.p.w_gap * gap
            + self.p.w_pref * pref
            + self.p.w_spread * spread
            + self.p.w_waste * waste
        )
        return {
            "gap_penalty": gap,
            "pref_penalty": pref,
            "spread_penalty": spread,
            "waste_penalty": waste,
            "weighted": weighted,
        }

    # ------------------------------------------------------------------- GA
    def _ind(self, genes: List[Gene]) -> Individual:
        hard = self.hard_violations(genes)
        pen = self.penalty(genes)
        return Individual(genes, hard, pen, hard * self.hard_weight + pen["weighted"])

    def mutate(self, genes: List[Gene], rng: random.Random, rate: float) -> None:
        for i in range(len(genes)):
            if i in self.locked or rng.random() >= rate:
                continue
            dom = self.domain[i]
            if rng.random() < 0.5:  # geser waktu, ruang tetap
                same_room = [g for g in dom if g[1] == genes[i][1]]
                if same_room:
                    genes[i] = same_room[rng.randrange(len(same_room))]
                    continue
            genes[i] = dom[rng.randrange(len(dom))]

    def _tournament(self, pop: List[Individual], rng: random.Random) -> Individual:
        best = pop[rng.randrange(len(pop))]
        for _ in range(self.p.tournament_size - 1):
            c = pop[rng.randrange(len(pop))]
            if c.fitness < best.fitness:
                best = c
        return best

    def run(
        self,
        draft: List[Gene],
        on_progress: Optional[Callable[[int, int, float], None]] = None,
        should_stop: Optional[Callable[[], bool]] = None,
    ) -> GAResult:
        p = self.p
        if len(draft) != len(self.courses):
            raise ValueError("Jumlah gen pada kromosom draf harus sama dengan jumlah kelas.")
        seed = p.seed if p.seed is not None else random.SystemRandom().randrange(2**31)
        rng = random.Random(seed)
        t0 = time.time()

        base = self._ind(list(draft))
        pop = [base]
        while len(pop) < p.population_size:
            g = list(draft)
            self.mutate(g, rng, 0.5 if rng.random() < 0.2 else 0.1)
            self.repair(g, rng)
            pop.append(self._ind(g))

        best = min(pop, key=lambda x: x.fitness)
        history: List[float] = []
        stagnant, gen = 0, 0

        for gen in range(1, p.generations + 1):
            pop.sort(key=lambda x: x.fitness)
            nxt = [Individual(list(e.genes), e.hard, e.penalty, e.fitness) for e in pop[: p.elite_count]]
            while len(nxt) < p.population_size:
                a, b = self._tournament(pop, rng), self._tournament(pop, rng)
                if rng.random() < p.crossover_rate:
                    child = [x if rng.random() < 0.5 else y for x, y in zip(a.genes, b.genes)]
                else:
                    child = list(a.genes)
                self.mutate(child, rng, p.mutation_rate)
                self.repair(child, rng)
                nxt.append(self._ind(child))
            pop = nxt

            gbest = min(pop, key=lambda x: x.fitness)
            if gbest.fitness < best.fitness:
                best, stagnant = gbest, 0
            else:
                stagnant += 1
            history.append(round(best.fitness, 2))

            if on_progress:
                on_progress(gen, p.generations, best.fitness)
            if stagnant >= p.stagnation_limit or (should_stop and should_stop()):
                break

        if base.fitness <= best.fitness:  # jaminan tidak lebih buruk dari draf
            best = base
        if best.hard > 0 and base.hard == 0:
            best = base

        moved = sum(1 for a, b in zip(best.genes, draft) if a != b)
        return GAResult(
            genes=best.genes, seed=seed,
            hard_before=base.hard, hard_after=best.hard,
            penalty_before=base.penalty, penalty_after=best.penalty,
            history=history, generations_run=gen, moved_classes=moved,
            elapsed_seconds=round(time.time() - t0, 3),
        )


# ---------------------------------------------------------------- konversi
def genes_from_result(problem: GAProblem, result, rng: Optional[random.Random] = None) -> List[Gene]:
    """Ubah SolverResultOutput (draf CP-SAT) menjadi kromosom."""
    rng = rng or random.Random(0)
    pos = {it.class_id: (it.start_slot_index, it.room_id) for it in result.schedule}
    genes: List[Gene] = []
    for i, c in enumerate(problem.courses):
        g = pos.get(c.id)
        genes.append(g if g is not None else problem.domain[i][rng.randrange(len(problem.domain[i]))])
    return genes


def apply_genes_to_result(problem: GAProblem, draft_result, genes: List[Gene]):
    """Salin draf lalu timpa hari/jam/ruang sesuai hasil GA."""
    out = draft_result.model_copy(deep=True)
    idx_of = {c.id: i for i, c in enumerate(problem.courses)}
    rooms = {r.id: r for r in problem.rooms}
    for it in out.schedule:
        i = idx_of.get(it.class_id)
        if i is None:
            continue
        start, room_id = genes[i]
        course = problem.courses[i]
        sl = problem.slots_by_index[start]
        pl = problem._placement_for(i, start)
        occ = pl.occupied_slots if pl is not None else [sl]
        room = rooms[room_id]

        it.day = sl.day
        it.start_slot_index = sl.index
        it.end_slot_index = max(s.index for s in occ)
        it.slot_ids = [s.id for s in occ]

        if problem.spec.overlap_mode and pl is not None:
            it.start_time = minutes_to_hhmm(pl.start_min)
            it.end_time = minutes_to_hhmm(pl.end_min)
        else:
            it.start_time = sl.time_label.split("-")[0].strip()
            try:
                h, m = (int(x) for x in it.start_time.split(":"))
                end_min = h * 60 + m + (getattr(course, "sks", it.sks) or it.sks) * 50
                it.end_time = f"{end_min // 60:02d}:{end_min % 60:02d}"
            except Exception:
                it.end_time = occ[-1].time_label.split("-")[-1].strip()

        it.room_id, it.room_name = room.id, room.name
        it.room_capacity, it.room_type, it.floor = room.capacity, room.room_type, room.floor
        it.db_ruang_id = int(room.id) if room.id.isdigit() else it.db_ruang_id
        it.building = getattr(room, "building", None) or it.building

    order = {"Senin": 1, "Selasa": 2, "Rabu": 3, "Kamis": 4, "Jumat": 5}
    out.schedule.sort(key=lambda x: (order.get(x.day, 99), x.start_slot_index, x.room_name))
    return out
