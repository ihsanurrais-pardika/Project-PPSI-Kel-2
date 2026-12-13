"""
Routes Validasi & Penyelesaian Konflik Jadwal (UC-08 / Auto-Fix).
"""

from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import Response

from app.auth.service import require_roles
from app.db.mysql_store import mysql_store
from app.dependencies import get_store
from app.schemas.requests import AutoFixValidationRequest, ResolveValidationIssueRequest
from app.validation_exports import build_validation_berita_acara_pdf

router = APIRouter(tags=["Validation & Conflicts"])


@router.get("/api/schedule/validation")
@router.post("/api/schedule/validation/scan", dependencies=[Depends(require_roles("admin", "wadek1"))])
def get_or_scan_validation(version_id: Optional[int] = None, store=Depends(get_store)):
    if not hasattr(store, "get_validation_report"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Fitur validasi konflik belum tersedia.")
    try:
        return store.get_validation_report(version_id=version_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc))


@router.post("/api/schedule/validation/{conflict_id}/resolve")
def resolve_validation_issue(
    conflict_id: str,
    req: ResolveValidationIssueRequest,
    store=Depends(get_store),
    user: Dict[str, Any] = Depends(require_roles("admin")),
):
    if not hasattr(store, "resolve_validation_issue"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Fitur validasi konflik belum tersedia.")
    parsed_id: Any = int(conflict_id) if (store is mysql_store and conflict_id.isdigit()) else conflict_id
    try:
        return store.resolve_validation_issue(
            conflict_id=parsed_id,
            decision=req.decision,
            actor_role=user.get("role"),
            actor_email=user.get("email"),
        )
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc))
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.get("/api/schedule/validation/berita-acara/pdf")
def download_validation_berita_acara_pdf(
    version_id: Optional[int] = None,
    store=Depends(get_store),
):
    if not hasattr(store, "get_validation_report"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Fitur validasi konflik belum tersedia.")
    try:
        report = store.get_validation_report(version_id=version_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc))

    sched_res = None
    if version_id is not None and hasattr(store, "get_schedule_by_version"):
        sched_res = store.get_schedule_by_version(version_id)
    elif hasattr(store, "get_latest_schedule"):
        sched_res = store.get_latest_schedule()
    else:
        sched_res = getattr(store, "latest_schedule_result", None)

    schedule_items = [sc.model_dump() for sc in sched_res.schedule] if sched_res and sched_res.schedule else []
    pdf_bytes = build_validation_berita_acara_pdf(report, schedule_items=schedule_items)
    ver_num = report.get("version_number") or 1
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="berita-acara-validasi-v{ver_num}.pdf"'},
    )


@router.post("/api/schedule/validation/auto-fix")
def auto_fix_validation_conflicts(
    req: AutoFixValidationRequest = AutoFixValidationRequest(),
    store=Depends(get_store),
    user: Dict[str, Any] = Depends(require_roles("admin")),
):
    if not hasattr(store, "auto_fix_conflicts"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Fitur auto-fix belum tersedia.")
    try:
        return store.auto_fix_conflicts(
            version_id=req.version_id,
            actor_role=user.get("role"),
            actor_email=user.get("email"),
        )
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.get("/api/schedule/validation/berita-acara/pdf")
def download_validation_berita_acara_pdf(
    version_id: Optional[int] = None,
    store=Depends(get_store),
):
    if not hasattr(store, "get_validation_report"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Fitur validasi konflik belum tersedia.")
    try:
        report = store.get_validation_report(version_id=version_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc))

    sched_res = None
    if version_id is not None and hasattr(store, "get_schedule_by_version"):
        sched_res = store.get_schedule_by_version(version_id)
    elif hasattr(store, "get_latest_schedule"):
        sched_res = store.get_latest_schedule()
    else:
        sched_res = getattr(store, "latest_schedule_result", None)

    schedule_items = [sc.model_dump() for sc in sched_res.schedule] if sched_res and sched_res.schedule else []
    pdf_bytes = build_validation_berita_acara_pdf(report, schedule_items=schedule_items)
    ver_num = report.get("version_number") or 1
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="berita-acara-validasi-v{ver_num}.pdf"'},
    )
