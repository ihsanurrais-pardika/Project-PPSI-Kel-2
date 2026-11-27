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

Gene = Tuple[int, str]  # (start_slot_index, room_id)
HARD_WEIGHT = 10_000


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
        self.p = params
        self.slots_by_index = {s.index: s for s in slots}
        self.lecturers = {l.id: l for l in lecturers}
        self.days = sorted({s.day for s in slots}, key=lambda d: min(x.index for x in slots if x.day == d))
        self.locked: set = set()

        # Domain valid tiap kelas (hard constraint statis) memakai logika CP-SAT yang sama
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
    @staticmethod
    def _gaps_and_runs(daily_idx: set, max_run: int) -> Tuple[int, int]:
        xs = sorted(daily_idx)
        span = xs[-1] - xs[0] + 1
        gaps = span - len(xs)
        excess, run = 0, 1
        for k in range(1, len(xs) + 1):
            if k < len(xs) and xs[k] == xs[k - 1] + 1:
                run += 1
            else:
                excess += max(0, run - max_run)
                run = 1
        return gaps, excess

    def _variance(self, per_day: Dict[str, int]) -> float:
        loads = [per_day.get(d, 0) for d in self.days]
        mean = sum(loads) / len(loads)
        return sum((x - mean) ** 2 for x in loads) / len(loads)

    def penalty(self, genes: List[Gene]) -> Dict[str, float]:
        p = self.p
        pref = 0.0
        lec_day: Dict[Tuple[str, str], set] = defaultdict(set)
        grp_day: Dict[Tuple[str, str], set] = defaultdict(set)

        for i, (s, _r) in enumerate(genes):
            c = self.courses[i]
            preferred_days = {day.strip().casefold() for day in c.preferred_days}
            if preferred_days and self.slots_by_index[s].day.casefold() not in preferred_days:
                pref += 1
            for t in range(c.duration):
                sl = self.slots_by_index[s + t]
                for l in c.lecturer_ids:
                    lec = self.lecturers.get(l)
                    prefs = getattr(lec, "time_preferences", None) or {}
                    pref += prefs.get(sl.id, 0)
                    lec_day[(l, sl.day)].add(sl.daily_index)
                for g in c.group_ids:
                    grp_day[(g, sl.day)].add(sl.daily_index)

        condition = 0.0   # jam kosong dosen/mahasiswa + mengajar beruntun berlebih
        daily_load = 0.0  # beban harian melebihi batas
        lec_load: Dict[str, Dict[str, int]] = defaultdict(dict)
        grp_load: Dict[str, Dict[str, int]] = defaultdict(dict)

        for (l, day), idx in lec_day.items():
            gaps, excess = self._gaps_and_runs(idx, p.max_consecutive_slots)
            condition += gaps + excess
            daily_load += max(0, len(idx) - p.max_daily_slots_lecturer)
            lec_load[l][day] = len(idx)
        for (g, day), idx in grp_day.items():
            gaps, _ = self._gaps_and_runs(idx, 99)
            condition += gaps
            daily_load += max(0, len(idx) - p.max_daily_slots_group)
            grp_load[g][day] = len(idx)

        balance = sum(self._variance(d) for d in lec_load.values())
        balance += sum(self._variance(d) for d in grp_load.values())

        pref, condition, daily_load, balance = (round(x, 2) for x in (pref, condition, daily_load, balance))
        weighted = (
            pref * p.w_pref + condition * p.w_condition
            + daily_load * p.w_daily_load + balance * p.w_balance
        )
        return {
            "pref": pref, "condition": condition,
            "daily_load": daily_load, "balance": balance,
            "weighted": round(weighted, 2),
        }

    # ------------------------------------------------------------------- GA
    def _ind(self, genes: List[Gene]) -> Individual:
        hard = self.hard_violations(genes)
        pen = self.penalty(genes)
        return Individual(genes, hard, pen, hard * HARD_WEIGHT + pen["weighted"])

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