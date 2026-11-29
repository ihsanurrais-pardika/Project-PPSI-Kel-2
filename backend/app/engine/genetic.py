"""
Genetic Algorithm untuk optimasi soft constraint jadwal FTI.

Kromosom : list gen, satu gen per kelas -> (start_slot_index, room_id)
Populasi : draf CP-SAT + varian mutasi draf + sebagian acak
Seleksi  : turnamen + elitisme
Crossover: seragam per kelas
Mutasi   : ganti (slot mulai, ruang) kelas dari domain valid
Repair   : kelas yang bentrok dipindah ke posisi bebas bentrok (hard constraint)

Domain tiap kelas sudah memenuhi hard constraint statis (kapasitas, tipe ruang,
batas hari, halangan dosen), jadi yang perlu dijaga hanya tumpang tindih
ruang/dosen/rombel.
"""

import random
import time
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from typing import Callable, Dict, List, Optional, Tuple

from app.engine.cpsat_model import CPSATSchedulerModel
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
        self.slots_by_index = {s.index: s for s in slots}
        self.lecturers = {l.id: l for l in lecturers}
        self.slots_by_day: Dict[str, List[TimeSlot]] = defaultdict(list)
        for slot in self.slots:
            self.slots_by_day[slot.day].append(slot)
        self.locked: set = set()

        
        helper = CPSATSchedulerModel(self.courses, self.rooms, list(slots), list(lecturers), list(groups))
        self.domain: List[List[Gene]] = []
        empty = []
        for i, c in enumerate(self.courses):
            dom: List[Gene] = []
            for r in self.rooms:
                if not helper.is_room_eligible(c, r):
                    continue
                for s in slots:
                    if helper.is_valid_start_slot(c, s) and helper.is_lecturer_available(c, s):
                        dom.append((s.index, r.id))
            if not dom:
                empty.append(f"{c.code} {c.class_label}")
            self.domain.append(dom)
        if empty:
            raise ValueError(f"Kelas tanpa slot/ruang valid: {', '.join(empty[:10])}")
        self.hard_weight = self._hard_violation_weight_bound()

    def _hard_violation_weight_bound(self) -> int:
        group_ids = {group_id for course in self.courses for group_id in course.group_ids}
        max_gap = len(group_ids) * sum(
            max(0, len(day_slots) - 2) for day_slots in self.slots_by_day.values()
        )
        max_preference = 0
        max_waste = 0
        for i, course in enumerate(self.courses):
            preference_costs = []
            waste_costs = []
            for start, room_id in self.domain[i]:
                preference_costs.append(
                    sum(
                        self.lecturers.get(lecturer_id).time_preferences.get(slot.id, 0)
                        for lecturer_id in course.lecturer_ids
                        if self.lecturers.get(lecturer_id)
                        for slot in (
                            self.slots_by_index[start + offset]
                            for offset in range(course.duration)
                        )
                    )
                )
                waste_costs.append(
                    max(0, self.rooms_by_id[room_id].capacity - course.size)
                )
            max_preference += max(preference_costs, default=0)
            max_waste += max(waste_costs, default=0)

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
        for t in range(c.duration):
            idx = start + t
            yield ("R", room, idx)
            for l in c.lecturer_ids:
                yield ("L", l, idx)
            for g in c.group_ids:
                yield ("G", g, idx)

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
        group_day_slots: Dict[Tuple[str, str], set] = defaultdict(set)
        lecturer_days = set()
        gap = 0
        pref = 0
        waste = 0
        for i, (s, _r) in enumerate(genes):
            c = self.courses[i]
            room = self.rooms_by_id[_r]
            waste += max(0, room.capacity - c.size)
            for t in range(c.duration):
                sl = self.slots_by_index[s + t]
                for l in c.lecturer_ids:
                    lec = self.lecturers.get(l)
                    prefs = getattr(lec, "time_preferences", None) or {}
                    pref += prefs.get(sl.id, 0)
                    lecturer_days.add((l, sl.day))
                for g in c.group_ids:
                    group_day_slots[(g, sl.day)].add(sl.index)

        for (_group_id, day), occupied_indices in group_day_slots.items():
            day_slots = self.slots_by_day[day]
            if len(day_slots) <= 2:
                continue
            positions = {
                slot.index: position for position, slot in enumerate(day_slots)
            }
            occupied_positions = {positions[index] for index in occupied_indices}
            if len(occupied_positions) < 2:
                continue
            first, last = min(occupied_positions), max(occupied_positions)
            gap += sum(
                position not in occupied_positions
                for position in range(first + 1, last)
            )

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
        occ = [problem.slots_by_index[start + t] for t in range(course.duration)]
        room = rooms[room_id]

        it.day = sl.day
        it.start_slot_index, it.end_slot_index = occ[0].index, occ[-1].index
        it.slot_ids = [s.id for s in occ]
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