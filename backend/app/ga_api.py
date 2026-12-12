from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app import ga_service
from app.auth.service import get_session_user
from app.db.mysql_store import mysql_store
from app.engine.params import GAParams

router = APIRouter(prefix="/api/ga", tags=["Genetic Algorithm"])


def get_store():
    return mysql_store


class OptimizeRequest(BaseModel):
    params: Optional[GAParams] = None
    source: Literal["db", "demo"] = "db"
    department: Optional[str] = None
    actor_email: Optional[str] = None


def _need_admin(store, actor_email: Optional[str]) -> None:
    if not hasattr(store, "is_admin_actor") or not store.is_admin_actor(actor_email):
        raise HTTPException(403, "Hanya akun Admin/Superadmin aktif yang dapat mengakses optimasi.")


def _get_run_or_log(run_id: int, store):
    run = ga_service.get_run(run_id)
    if run is not None:
        return run, True
    if hasattr(store, "get_ga_run_log"):
        run = store.get_ga_run_log(run_id)
        if run is not None:
            return run, False
    raise HTTPException(404, "Run tidak ditemukan.")


@router.get("/params", response_model=GAParams)
def read_params(store=Depends(get_store)):
    return ga_service.get_params(store)


@router.put("/params", response_model=GAParams)
def write_params(
    p: GAParams,
    user: dict = Depends(get_session_user),
    store=Depends(get_store),
):
    _need_admin(store, user.get("email"))
    try:
        return ga_service.set_params(p, store, user.get("email"))
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/optimize", status_code=202)
def optimize(req: OptimizeRequest, user: dict = Depends(get_session_user), store=Depends(get_store)):
    _need_admin(store, user.get("email"))
    params = req.params or ga_service.get_params(store)
    if params.elite_count >= params.population_size:
        raise HTTPException(400, "elite_count harus lebih kecil dari population_size.")
    try:
        return ga_service.start_run(params, req.source, req.department, store, user.get("email"))
    except NotImplementedError as exc:
        raise HTTPException(501, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.get("/runs")
def runs(user: dict = Depends(get_session_user), store=Depends(get_store)):
    _need_admin(store, user.get("email"))
    return ga_service.list_runs(store)


@router.get("/runs/{run_id}")
def run_status(run_id: int, user: dict = Depends(get_session_user), store=Depends(get_store)):
    _need_admin(store, user.get("email"))
    run, is_active = _get_run_or_log(run_id, store)
    return ga_service.public_view(run) if is_active else run


@router.get("/runs/{run_id}/report")
def run_report(run_id: int, user: dict = Depends(get_session_user), store=Depends(get_store)):
    _need_admin(store, user.get("email"))
    run, is_active = _get_run_or_log(run_id, store)
    if run["status"] not in ("COMPLETED", "CANCELLED"):
        raise HTTPException(409, f"Run belum selesai (status {run['status']}).")
    report = run["report"] if is_active else ga_service.persisted_report(run)
    return {"run_id": run_id, "seed": run["seed"], "params": run["params"], **report}


@router.post("/runs/{run_id}/cancel")
def cancel(run_id: int, user: dict = Depends(get_session_user), store=Depends(get_store)):
    _need_admin(store, user.get("email"))
    run, is_active = _get_run_or_log(run_id, store)
    if not is_active or run["status"] != "RUNNING":
        raise HTTPException(409, "Run tidak sedang berjalan pada server ini.")
    run["cancel"] = True
    return {"ok": True}


@router.post("/runs/{run_id}/apply")
def apply_run(run_id: int, user: dict = Depends(get_session_user), store=Depends(get_store)):
    _need_admin(store, user.get("email"))
    run, is_active = _get_run_or_log(run_id, store)
    if not is_active or run["status"] != "COMPLETED":
        raise HTTPException(409, "Hasil run tidak tersedia untuk diterapkan.")
    if run["source"] != "db":
        raise HTTPException(400, "Run demo tidak dapat diterapkan ke jadwal database.")
    if run["report"]["hard_violations_after"] > 0:
        raise HTTPException(400, "Hasil masih punya bentrok wajib.")
    if not hasattr(store, "save_ga_result"):
        raise HTTPException(501, "Penyimpanan hasil Genetic Algorithm belum tersedia.")
    try:
        result = store.save_ga_result(
            run["result"],
            run["report"],
            run["params"],
            run["seed"],
            run["process_id"],
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    run["applied"] = True
    return result
