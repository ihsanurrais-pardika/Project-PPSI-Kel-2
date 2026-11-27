import threading
import time
from typing import Any, Dict, Optional

from app.engine.ga.genetic import GAProblem, apply_genes_to_result, genes_from_result
from app.engine.ga.params import GAParams

_lock = threading.Lock()
_runs: Dict[int, Dict[str, Any]] = {}
_counter = 0
_current_params = GAParams()


def get_params() -> GAParams:
    return _current_params


def set_params(p: GAParams) -> GAParams:
    global _current_params
    _current_params = p  # TODO(NF-12): simpan juga ke tabel konfigurasi_algoritma
    return p


def load_inputs(source: str, department: Optional[str], store):
    """Kembalikan (courses, rooms, slots, lecturers, groups, draft_result)."""
    if source == "demo":
        from run_solver import generate_fti_dataset
        from app.engine.scheduler import CPSATSchedulerService
        from app.engine.domain_models import SolverConfig
        courses, rooms, slots, lecturers, groups = generate_fti_dataset()
        draft = CPSATSchedulerService(config=SolverConfig(max_time_in_seconds=20.0)).solve(
            courses, rooms, slots, lecturers, groups
        )
        return courses, rooms, slots, lecturers, groups, draft

    if not hasattr(store, "get_domain_inputs"):
        raise NotImplementedError(
            "MySQLDataStore belum punya get_domain_inputs(). Kirim db_store.py agar saya sambungkan."
        )
    draft = store.get_latest_schedule()
    if not draft or not draft.schedule:
        raise ValueError("Belum ada draf jadwal CP-SAT. Jalankan penjadwalan otomatis dulu.")
    courses, rooms, slots, lecturers, groups = store.get_domain_inputs(department)
    ids = {it.class_id for it in draft.schedule}
    courses = [c for c in courses if c.id in ids]
    return courses, rooms, slots, lecturers, groups, draft


def start_run(params: GAParams, source: str, department: Optional[str], store, actor: str) -> Dict[str, Any]:
    global _counter
    inputs = load_inputs(source, department, store)
    with _lock:
        _counter += 1
        run_id = _counter
        _runs[run_id] = {
            "run_id": run_id, "status": "RUNNING", "progress": 0, "generation": 0,
            "params": params.model_dump(), "seed": None, "source": source,
            "department": department, "actor": actor, "started_at": time.time(),
            "result": None, "report": None, "error": None, "applied": False, "cancel": False,
        }
    threading.Thread(target=_execute, args=(run_id, params, inputs), daemon=True).start()
    return {"run_id": run_id}


def _execute(run_id: int, params: GAParams, inputs) -> None:
    run = _runs[run_id]
    try:
        courses, rooms, slots, lecturers, groups, draft = inputs
        problem = GAProblem(courses, rooms, slots, lecturers, groups, params)
        draft_genes = genes_from_result(problem, draft)

        def progress(gen: int, total: int, _fit: float) -> None:
            run["generation"] = gen
            run["progress"] = min(99, round(gen / total * 100))

        res = problem.run(draft_genes, on_progress=progress, should_stop=lambda: run["cancel"])

        b, a = res.penalty_before, res.penalty_after
        run["seed"] = res.seed
        run["result"] = apply_genes_to_result(problem, draft, res.genes)
        run["report"] = {
            "before": b, "after": a,
            "improvement_pct": round((b["weighted"] - a["weighted"]) / b["weighted"] * 100, 1) if b["weighted"] else 0.0,
            "hard_violations_before": res.hard_before,
            "hard_violations_after": res.hard_after,
            "moved_classes": res.moved_classes,
            "total_classes": len(problem.courses),
            "generations_run": res.generations_run,
            "elapsed_seconds": res.elapsed_seconds,
            "fitness_history": res.history,
        }
        run["progress"] = 100
        run["status"] = "COMPLETED"
    except Exception as exc:  # noqa: BLE001
        run["status"] = "FAILED"
        run["error"] = str(exc)
    finally:
        run["finished_at"] = time.time()
        # TODO(NF-12): tulis ke proses_optimasi (seed, params, penalti sebelum/sesudah)


def get_run(run_id: int) -> Optional[Dict[str, Any]]:
    return _runs.get(run_id)


def public_view(run: Dict[str, Any]) -> Dict[str, Any]:
    return {k: v for k, v in run.items() if k not in ("result", "cancel")}


def list_runs():
    return [
        {k: r[k] for k in ("run_id", "status", "progress", "seed", "params", "source", "started_at")}
        | {"improvement_pct": (r["report"] or {}).get("improvement_pct")}
        for r in sorted(_runs.values(), key=lambda x: -x["run_id"])[:50]
    ]