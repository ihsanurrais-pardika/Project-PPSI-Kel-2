"""
Routes Log Aktivitas Pengguna.

Log disimpan di berkas server (backend/logs/log_aktivitas.jsonl), tidak di database. Identitas dan
peran pelaku selalu diambil dari sesi login (token), bukan dari isi permintaan klien.
"""

from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from app.auth.service import get_session_user
from app.dependencies import get_store

router = APIRouter(tags=["Log Aktivitas"])

# Peran pengelola dapat melihat seluruh log; peran lain hanya log miliknya sendiri.
PERAN_LIHAT_SEMUA = {"admin", "wadek1"}


class ActivityLogRequest(BaseModel):
    category: str = Field(..., min_length=1, max_length=50)
    activity: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = Field(default=None, max_length=2000)
    status: str = Field(default="info", pattern="^(success|warning|info)$")


@router.post("/api/activity-logs", status_code=status.HTTP_201_CREATED)
def create_activity_log(
    req: ActivityLogRequest,
    store=Depends(get_store),
    user: Dict[str, Any] = Depends(get_session_user),
):
    if not hasattr(store, "add_activity_log"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Log aktivitas belum tersedia.")
    try:
        return store.add_activity_log(
            actor_email=user.get("email") or "",
            actor_name=user.get("name") or "",
            actor_role=(user.get("role") or "").strip().lower(),
            category=req.category.strip(),
            activity=req.activity.strip(),
            description=(req.description or "").strip() or None,
            status=req.status,
        )
    except OSError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=f"Gagal menyimpan log aktivitas: {exc}")


@router.get("/api/activity-logs")
def list_activity_logs(
    limit: int = Query(default=100, ge=1, le=500),
    store=Depends(get_store),
    user: Dict[str, Any] = Depends(get_session_user),
):
    if not hasattr(store, "get_activity_logs"):
        return {"total": 0, "items": []}
    role = (user.get("role") or "").strip().lower()
    only_email = None if role in PERAN_LIHAT_SEMUA else (user.get("email") or "")
    items = store.get_activity_logs(limit=limit, actor_email=only_email)
    return {"total": len(items), "items": items}
