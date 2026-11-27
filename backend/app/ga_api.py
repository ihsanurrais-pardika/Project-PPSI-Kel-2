from typing import Optional
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app import ga_service
from app.db_store import mysql_store
from app.engine.ga.params import GAParams

router = APIRouter(prefix="/api/ga", tags=["Genetic Algorithm"])


def get_store():
    return mysql_store


class OptimizeRequest(BaseModel):
    params: Optional[GAParams] = None   # kosong = pakai parameter tersimpan
    source: str = "db"                  # "db" atau "demo" (tanpa database)
    department: Optional[str] = None
    actor_role: str = "admin"
    actor_email: Optional[str] = None


def _need_admin(role: str):
    if role != "admin":
        raise HTTPException(403, "Hanya Admin yang dapat menjalankan atau mengubah optimasi.")


@router.get("/params", response_model=GAParams)
def read_params():
    return ga_service.get_params()


@router.put("/params", response_model=GAParams)
def write_params(p: GAParams, actor_role: str = "admin"):
    _need_admin(actor_role)
    return ga_service.set_params(p)


@router.post("/optimize", status_code=202)
def optimize(req: OptimizeRequest, store=Depends(get_store)):
    _need_admin(req.actor_role)
    params = req.params or ga_service.get_params()
    if params.elite_count >= params.population_size:
        raise HTTPException(400, "elite_count harus lebih kecil dari population_size.")
    try:
        return ga_service.start_run(params, req.source, req.department, store, req.actor_email or "admin")
    except NotImplementedError as e:
        raise HTTPException(501, str(e))
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.get("/runs")
def runs():
    return ga_service.list_runs()


@router.get("/runs/{run_id}")
def run_status(run_id: int):
    r = ga_service.get_run(run_id)
    if not r:
        raise HTTPException(404, "Run tidak ditemukan.")
    return ga_service.public_view(r)


@router.get("/runs/{run_id}/report")
def run_report(run_id: int):
    r = ga_service.get_run(run_id)
    if not r:
        raise HTTPException(404, "Run tidak ditemukan.")
    if r["status"] != "COMPLETED":
        raise HTTPException(409, f"Run belum selesai (status {r['status']}).")
    return {"run_id": run_id, "seed": r["seed"], "params": r["params"], **r["report"]}


@router.post("/runs/{run_id}/cancel")
def cancel(run_id: int):
    r = ga_service.get_run(run_id)
    if not r:
        raise HTTPException(404, "Run tidak ditemukan.")
    r["cancel"] = True
    return {"ok": True}


@router.post("/runs/{run_id}/apply")
def apply_run(run_id: int, actor_role: str = "admin", store=Depends(get_store)):
    _need_admin(actor_role)
    r = ga_service.get_run(run_id)
    if not r or r["status"] != "COMPLETED":
        raise HTTPException(409, "Run belum selesai.")
    if r["report"]["hard_violations_after"] > 0:
        raise HTTPException(400, "Hasil masih punya bentrok wajib.")
    if not hasattr(store, "save_ga_result"):
        raise HTTPException(501, "MySQLDataStore belum punya save_ga_result(). Kirim db_store.py.")
    return store.save_ga_result(r["result"], r["report"], r["params"], r["seed"])