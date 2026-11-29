import threading
import time
from typing import Any, Dict, List, Optional

from app.engine.genetic import GAProblem, apply_genes_to_result, genes_from_result
from app.engine.params import GAParams
from app.models.domain import ObjectiveWeights

_lock = threading.Lock()
_runs: Dict[int, Dict[str, Any]] = {}
_counter = 0
_current_params = GAParams()

_DEPARTMENT_ALIASES = {
    "SISTEM INFORMASI": "SI",
    "TEKNIK INFORMATIKA": "IF",
    "INFORMATIKA": "IF",
    "TEKNIK KOMPUTER": "TK",
}


def _department_code(value: str) -> str:
    normalized = value.strip().upper()
    code = _DEPARTMENT_ALIASES.get(normalized, normalized)
    if code not in ("SI", "IF", "TK"):
        raise ValueError(f"Program studi tidak dikenali: {value}.")
    return code


def get_params(store=None) -> GAParams:
    if store is not None and hasattr(store, "get_ga_params"):
        return store.get_ga_params()
    return _current_params


def set_params(p: GAParams, store=None, actor: Optional[str] = None) -> GAParams:
    global _current_params
    if store is not None and hasattr(store, "save_ga_params"):
        store.save_ga_params(p, actor)
    _current_params = p
    return p


def load_inputs(source: str, department: Optional[str], store):
    """Return all domain inputs and the feasible schedule used as the GA draft."""
    if source == "demo":
        from scripts.run_solver import generate_fti_dataset
        from app.engine.scheduler import CPSATSchedulerService
        from app.models.domain import SolverConfig

        courses, rooms, slots, lecturers, groups = generate_fti_dataset()
        draft = CPSATSchedulerService(config=SolverConfig(max_time_in_seconds=20.0)).solve(
            courses, rooms, slots, lecturers, groups
        )
        if draft.status not in ("OPTIMAL", "FEASIBLE"):
            raise ValueError(f"Draf demo tidak dapat dijadwalkan (status {draft.status}).")
        return courses, rooms, slots, lecturers, groups, draft, ObjectiveWeights()

    if source != "db":
        raise ValueError("source harus bernilai 'db' atau 'demo'.")
    if not hasattr(store, "get_domain_inputs"):
        raise NotImplementedError("MySQLDataStore belum mendukung input domain untuk GA.")

    draft = store.get_latest_schedule()
    if not draft or not draft.schedule:
        raise ValueError("Belum ada draf jadwal CP-SAT. Jalankan penjadwalan otomatis dulu.")

    scheduled_ids = [item.class_id for item in draft.schedule]
    db_class_ids = [item.db_kelas_id for item in draft.schedule]
    if len(set(scheduled_ids)) != len(scheduled_ids):
        raise ValueError("Jadwal draf memiliki kode kelas duplikat dan tidak dapat dipetakan dengan aman.")
    if any(class_id is None for class_id in db_class_ids):
        raise ValueError("Jadwal draf tidak memiliki ID kelas database yang diperlukan untuk optimasi GA.")

    courses, rooms, slots, lecturers, groups = store.get_domain_inputs(
        db_class_ids=[int(class_id) for class_id in db_class_ids]
    )
    scheduled_id_set = set(scheduled_ids)
    courses = [course for course in courses if course.id in scheduled_id_set]
    missing_ids = scheduled_id_set - {course.id for course in courses}
    if missing_ids:
        raise ValueError(f"Data kelas tidak lengkap untuk jadwal: {', '.join(sorted(missing_ids)[:10])}.")
    weights = (
        store.get_objective_weights_for_version(draft.version_id)
        if draft.version_id is not None and hasattr(store, "get_objective_weights_for_version")
        else ObjectiveWeights()
    )
    return courses, rooms, slots, lecturers, groups, draft, weights


def start_run(
    params: GAParams,
    source: str,
    department: Optional[str],
    store,
    actor: Optional[str],
) -> Dict[str, Any]:
    global _counter
    if department:
        _department_code(department)
    inputs = load_inputs(source, department, store)
    courses, _, _, _, _, draft, weights = inputs
    params = params.model_copy(
        update={
            "w_gap": weights.w_gap,
            "w_pref": weights.w_pref,
            "w_spread": weights.w_spread,
            "w_waste": weights.w_waste,
        }
    )
    process_id = None

    if source == "db":
        if draft.version_id is None:
            raise ValueError("Versi draf jadwal tidak tercatat; simpan jadwal CP-SAT terlebih dahulu.")
        if not hasattr(store, "create_ga_run"):
            raise NotImplementedError("Penyimpanan log Genetic Algorithm belum tersedia.")
        process_id = store.create_ga_run(params, actor, draft.version_id)
        run_id = process_id
    else:
        with _lock:
            _counter += 1
            run_id = -_counter

    run = {
        "run_id": run_id,
        "process_id": process_id,
        "status": "RUNNING",
        "progress": 0,
        "generation": 0,
        "params": params.model_dump(),
        "seed": None,
        "source": source,
        "department": department,
        "actor": actor,
        "started_at": time.time(),
        "result": None,
        "report": None,
        "error": None,
        "applied": False,
        "cancel": False,
    }
    with _lock:
        _runs[run_id] = run
    threading.Thread(
        target=_execute,
        args=(run_id, params, inputs, department, store),
        daemon=True,
    ).start()
    return {"run_id": run_id}


def _execute(run_id: int, params: GAParams, inputs, department: Optional[str], store) -> None:
    run = _runs[run_id]
    process_id = run["process_id"]
    try:
        courses, rooms, slots, lecturers, groups, draft, _weights = inputs
        problem = GAProblem(courses, rooms, slots, lecturers, groups, params)
        if department:
            target_department = _department_code(department)
            problem.locked = {
                i for i, course in enumerate(problem.courses)
                if _department_code(course.department) != target_department
            }
        draft_genes = genes_from_result(problem, draft)

        def progress(gen: int, total: int, _fit: float) -> None:
            run["generation"] = gen
            run["progress"] = min(99, round(gen / total * 100))

        res = problem.run(draft_genes, on_progress=progress, should_stop=lambda: run["cancel"])
        before, after = res.penalty_before, res.penalty_after
        report = {
            "before": before,
            "after": after,
            "improvement_pct": round(
                (before["weighted"] - after["weighted"]) / before["weighted"] * 100, 1
            ) if before["weighted"] else 0.0,
            "hard_violations_before": res.hard_before,
            "hard_violations_after": res.hard_after,
            "moved_classes": res.moved_classes,
            "total_classes": len(problem.courses),
            "generations_run": res.generations_run,
            "elapsed_seconds": res.elapsed_seconds,
            "fitness_history": res.history,
        }
        run["seed"] = res.seed
        run["result"] = apply_genes_to_result(problem, draft, res.genes)
        run["report"] = report
        final_status = "CANCELLED" if run["cancel"] else "COMPLETED"
        if process_id is not None:
            store.update_ga_run(
                process_id,
                final_status,
                res.generations_run,
                res.seed,
                before,
                after,
                res.elapsed_seconds,
                report=report,
            )
        if final_status == "COMPLETED":
            run["progress"] = 100
        run["status"] = final_status
    except Exception as exc:
        run["status"] = "FAILED"
        run["error"] = str(exc)
        if process_id is not None:
            try:
                store.update_ga_run(
                    process_id,
                    "FAILED",
                    run["generation"],
                    run["seed"],
                    None,
                    None,
                    time.time() - run["started_at"],
                    str(exc),
                    report=None,
                )
            except Exception as log_error:
                run["error"] = f"{exc}; gagal menyimpan log kegagalan: {log_error}"
    finally:
        run["finished_at"] = time.time()


def get_run(run_id: int) -> Optional[Dict[str, Any]]:
    with _lock:
        return _runs.get(run_id)


def public_view(run: Dict[str, Any]) -> Dict[str, Any]:
    return {key: value for key, value in run.items() if key not in ("result", "cancel", "actor")}


def list_runs(store=None) -> List[Dict[str, Any]]:
    with _lock:
        active = [
            {key: run[key] for key in ("run_id", "status", "progress", "generation", "seed", "params", "source", "started_at")}
            | {"improvement_pct": (run["report"] or {}).get("improvement_pct")}
            for run in sorted(_runs.values(), key=lambda item: -item["run_id"])
        ]
    if store is None or not hasattr(store, "get_ga_run_logs"):
        return active[:50]
    persisted = store.get_ga_run_logs(limit=50)
    by_id = {row["run_id"]: row for row in persisted}
    by_id.update({row["run_id"]: row for row in active})
    return sorted(by_id.values(), key=lambda item: -item["run_id"])[:50]


def persisted_report(run: Dict[str, Any]) -> Dict[str, Any]:
    if run.get("report"):
        return run["report"]
    before = run.get("penalty_before") or {}
    after = run.get("penalty_after") or {}
    before_weighted = before.get("weighted", 0)
    after_weighted = after.get("weighted", 0)
    return {
        "before": before,
        "after": after,
        "improvement_pct": round(
            (before_weighted - after_weighted) / before_weighted * 100, 1
        ) if before_weighted else 0.0,
        "generations_run": run.get("generation", 0),
        "elapsed_seconds": run.get("elapsed_seconds"),
        "hard_violations_before": None,
        "hard_violations_after": None,
    }
