"""
Routes Diagnostik Pra-Jadwal, Generator CP-SAT, Approval Wadek I, & Penyesuaian Jadwal Manual.
"""

from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, status

from app.auth.service import get_optional_session_user, student_department_code
from app.db.mysql_store import mysql_store
from app.dependencies import get_store
from app.engine.diagnostics import ScheduleDiagnostics
from app.engine.manual_schedule import ScheduleConflictException
from app.models.domain import CourseClass, ObjectiveWeights, RoomType, SolverConfig
from app.schemas.requests import (
    CreateScheduleItemRequest,
    GenerateScheduleRequest,
    SwapScheduleItemsRequest,
    UpdateScheduleItemRequest,
    VersionActionRequest,
    WadekDecisionRequest,
)
from app.schemas.schedule_dto import DiagnosticsOutput, SolverResultOutput

router = APIRouter(tags=["Schedule & Diagnostics"])


@router.get("/api/diagnostics/preflight", response_model=DiagnosticsOutput)
def run_preflight_diagnostics(
    department: Optional[str] = None,
    store=Depends(get_store),
    user: Optional[Any] = Depends(get_optional_session_user),
):
    submitted_only = bool(user and (user.get("role") or "").strip().lower() in {"admin", "wadek1"})
    if hasattr(store, "run_preflight"):
        return store.run_preflight(department=department, submitted_only=submitted_only)

    classes = store.get_classes(department=department, submitted_only=submitted_only)
    req_classes = [c for c in classes if c.requires_room]

    course_models = [
        CourseClass(
            id=c.id,
            code=c.course_code,
            name=c.name,
            class_label=c.class_label,
            department=c.department,
            semester=c.semester,
            size=c.enrolled_count,
            duration=2 if c.sks >= 3 else 1,
            lecturer_ids=c.lecturer_ids,
            group_ids=[c.rombel_key] if c.rombel_key else [f"g_{c.department}_{c.semester}"],
            room_type=RoomType.LAB.value if "lab" in c.room_type_needed.lower() else RoomType.TEORI.value,
        )
        for c in req_classes
    ]

    return ScheduleDiagnostics.run_preflight_checks(
        courses=course_models,
        rooms=store.get_rooms(),
        slots=store.get_slots(),
        lecturers=store.get_lecturers(),
        groups=store.get_groups(),
    )


@router.post("/api/schedule/generate", response_model=SolverResultOutput)
def generate_schedule_cpsat(
    req: GenerateScheduleRequest,
    store=Depends(get_store),
    user: Optional[Any] = Depends(get_optional_session_user),
):
    submitted_only = bool(user and (user.get("role") or "").strip().lower() in {"admin", "wadek1"})
    weights = ObjectiveWeights(
        w_gap=req.w_gap,
        w_pref=req.w_pref,
        w_spread=req.w_spread,
        w_waste=req.w_waste,
    )
    config = SolverConfig(
        max_time_in_seconds=req.max_time_seconds,
        num_search_workers=req.num_workers,
        linearization_level=0,
        search_branching="PORTFOLIO_SEARCH",
    )

    return store.solve_cpsat(
        department=req.department,
        max_classes=req.max_classes,
        weights=weights,
        config=config,
        submitted_only=submitted_only,
    )


@router.get("/api/schedule/latest", response_model=Optional[SolverResultOutput])
def get_latest_schedule(store=Depends(get_store)):
    if hasattr(store, "get_latest_schedule"):
        return store.get_latest_schedule()
    return store.latest_schedule_result


@router.get("/api/schedule/published", response_model=Optional[SolverResultOutput])
def get_published_schedule(store=Depends(get_store)):
    if hasattr(store, "get_published_schedule"):
        return store.get_published_schedule()
    latest = store.latest_schedule_result
    if latest and getattr(latest, "status_versi", None) == "RESMI":
        return latest
    return None


@router.get("/api/schedule/approval-status")
def get_schedule_approval_status(version_id: Optional[int] = None, store=Depends(get_store)):
    if not hasattr(store, "get_approval_status"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Fitur status persetujuan tidak tersedia.")
    try:
        return store.get_approval_status(version_id=version_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc))


@router.get("/api/schedule/versions")
def list_schedule_versions(limit: int = 50, store=Depends(get_store)):
    if hasattr(store, "list_schedule_versions"):
        return store.list_schedule_versions(limit=limit)
    latest = getattr(store, "latest_schedule_result", None)
    if not latest:
        return []
    return [
        {
            "version_id": latest.version_id or 1,
            "version_number": latest.version_number or 1,
            "tahap": latest.tahap or "DRAFT_ADMIN",
            "status_versi": latest.status_versi or "DRAFT",
            "approval_status": latest.approval_status or "Menunggu Persetujuan",
            "semester_label": latest.semester_label or "2026/2027 Ganjil",
            "scheduled_classes": latest.scheduled_classes,
            "algorithm": "CP-SAT",
            "solver_status": latest.status,
            "total_penalty": latest.penalty_breakdown.total_weighted_penalty,
            "duration_seconds": latest.wall_time_seconds,
        }
    ]


@router.get("/api/schedule/versions/{version_id}", response_model=SolverResultOutput)
def get_schedule_version_detail(version_id: int, store=Depends(get_store)):
    if hasattr(store, "get_schedule_by_version"):
        res = store.get_schedule_by_version(version_id)
        if res is not None:
            return res
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=f"Versi jadwal #{version_id} tidak ditemukan.",
    )


@router.post("/api/schedule/submit-wadek")
def submit_schedule_to_wadek(req: VersionActionRequest = VersionActionRequest(), store=Depends(get_store)):
    if not hasattr(store, "submit_to_wadek"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Fitur ini tidak tersedia.")
    try:
        return store.submit_to_wadek(
            version_id=req.version_id,
            actor_email=req.actor_email,
            actor_role=req.actor_role,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.post("/api/schedule/wadek-decision")
def wadek_decision(req: WadekDecisionRequest, store=Depends(get_store)):
    if not hasattr(store, "wadek_decision"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Fitur ini tidak tersedia.")
    try:
        return store.wadek_decision(
            approved=req.approved,
            note=req.note,
            version_id=req.version_id,
            actor_email=req.actor_email,
            actor_role=req.actor_role,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.post("/api/schedule/publish")
def publish_schedule(req: VersionActionRequest = VersionActionRequest(), store=Depends(get_store)):
    if not hasattr(store, "publish_schedule"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Fitur ini tidak tersedia.")
    try:
        return store.publish_schedule(
            version_id=req.version_id,
            actor_email=req.actor_email,
            actor_role=req.actor_role,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.post("/api/schedule/items", status_code=status.HTTP_201_CREATED)
def create_schedule_item(req: CreateScheduleItemRequest, store=Depends(get_store)):
    if not hasattr(store, "create_schedule_item"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Fitur ini hanya tersedia di mode database.")
    parsed_room: Any = (
        int(req.room_id)
        if (store is mysql_store and str(req.room_id).isdigit())
        else req.room_id
    )
    try:
        return store.create_schedule_item(
            class_id=req.class_id,
            day=req.day,
            start_time=req.start_time,
            end_time=req.end_time,
            room_id=parsed_room,
            sks=req.sks,
            version_id=req.version_id,
            reason=req.reason,
            actor_role=req.actor_role,
            actor_email=req.actor_email,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc))
    except ScheduleConflictException as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"message": exc.message, "conflicts": exc.conflicts},
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.put("/api/schedule/items/{jadwal_id}")
def update_schedule_item(jadwal_id: str, req: UpdateScheduleItemRequest, store=Depends(get_store)):
    if not hasattr(store, "update_schedule_item"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Fitur ini hanya tersedia di mode database.")
    parsed_id: Any = int(jadwal_id) if (store is mysql_store and jadwal_id.isdigit()) else jadwal_id
    parsed_room: Any = (
        int(req.room_id)
        if (store is mysql_store and req.room_id is not None and str(req.room_id).isdigit())
        else req.room_id
    )
    try:
        res = store.update_schedule_item(
            jadwal_id=parsed_id,
            day=req.day,
            start_time=req.start_time,
            end_time=req.end_time,
            room_id=parsed_room,
            sks=req.sks,
            reason=req.reason,
            actor_role=req.actor_role,
            actor_email=req.actor_email,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc))
    except ScheduleConflictException as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"message": exc.message, "conflicts": exc.conflicts},
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.get("/api/portal/schedule")
def get_portal_official_schedule(
    department: Optional[str] = None,
    semester: Optional[int] = None,
    day: Optional[str] = None,
    lecturer: Optional[str] = None,
    search: Optional[str] = None,
    store=Depends(get_store),
    user: Optional[dict] = Depends(get_optional_session_user),
):
    """
    Endpoint Portal Akademik (F-12 & F-20):
    Hanya menampilkan jadwal yang sudah disetujui WD1 dan dipublikasikan (status_versi = RESMI).
    """
    if hasattr(store, "get_published_schedule"):
        published = store.get_published_schedule()
    else:
        latest = getattr(store, "latest_schedule_result", None)
        published = latest if (latest and getattr(latest, "status_versi", None) == "RESMI") else None

    if not published:
        return {
            "published": False,
            "version_id": None,
            "version_number": None,
            "semester_label": None,
            "approval_status": "Belum Dipublikasikan",
            "total": 0,
            "items": [],
        }

    department = student_department_code(user) or department
    items = list(published.schedule or [])
    if department:
        d_clean = department.strip().upper()
        items = [it for it in items if it.department.upper() == d_clean]
    if semester is not None:
        items = [it for it in items if it.semester == semester]
    if day:
        day_clean = day.strip().lower()
        items = [it for it in items if it.day.lower() == day_clean]
    if lecturer:
        lec_q = lecturer.strip().lower()
        items = [it for it in items if any(lec_q in l.lower() for l in it.lecturer_names)]
    if search:
        sq = search.strip().lower()
        items = [
            it for it in items
            if sq in it.course_code.lower()
            or sq in it.course_name.lower()
            or sq in it.room_name.lower()
            or any(sq in l.lower() for l in it.lecturer_names)
        ]

    enriched = [it.model_dump() for it in items]

    return {
        "published": True,
        "version_id": published.version_id,
        "version_number": published.version_number,
        "semester_label": published.semester_label,
        "approval_status": published.approval_status or "Resmi",
        "total": len(enriched),
        "items": enriched,
    }


@router.get("/api/schedule/approval-history")
def get_schedule_approval_history(version_id: Optional[int] = None, store=Depends(get_store)):
    """Mengembalikan riwayat keputusan persetujuan Wakil Dekan I."""
    if not hasattr(store, "get_approval_status"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Fitur riwayat keputusan tidak tersedia.")
    try:
        data = store.get_approval_status(version_id=version_id)
        return {
            "version_id": data.get("version_id"),
            "version_number": data.get("version_number"),
            "approval_status": data.get("approval_status"),
            "decided_by": data.get("decided_by"),
            "decided_at": data.get("decided_at"),
            "published_by": data.get("published_by"),
            "published_at": data.get("published_at"),
            "revision_note": data.get("revision_note", ""),
            "history": data.get("history", []),
        }
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc))


@router.get("/api/audit-logs")
def get_audit_logs(
    category: Optional[str] = None,
    limit: int = 50,
    actor_role: Optional[str] = None,
    store=Depends(get_store),
):
    """Endpoint Audit Log Terpusat (NF-09) dengan kontrol RBAC untuk peran pengelola."""
    if actor_role and actor_role.strip().lower() not in ("admin", "superadmin", "wadek1", "wadek_1"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Akses ditolak: hanya Admin atau Wakil Dekan I yang dapat melihat audit log sistem.",
        )
    if not hasattr(store, "get_audit_logs"):
        return {"total": 0, "items": []}
    items = store.get_audit_logs(category=category, limit=limit)
    return {"total": len(items), "items": items}

    if not res:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Item jadwal {jadwal_id} tidak ditemukan.")
    if isinstance(res, dict):
        return res
    return {"message": "Jadwal kelas berhasil diperbarui di database.", "jadwal_id": jadwal_id}


@router.post("/api/schedule/swap")
def swap_schedule_items(req: SwapScheduleItemsRequest, store=Depends(get_store)):
    if not hasattr(store, "swap_schedule_items"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Fitur tukar jadwal belum tersedia.")
    id_a: Any = int(req.jadwal_id_a) if (store is mysql_store and str(req.jadwal_id_a).isdigit()) else str(req.jadwal_id_a)
    id_b: Any = int(req.jadwal_id_b) if (store is mysql_store and str(req.jadwal_id_b).isdigit()) else str(req.jadwal_id_b)
    try:
        return store.swap_schedule_items(
            jadwal_id_a=id_a,
            jadwal_id_b=id_b,
            a_sks=req.a_sks,
            reason=req.reason,
            actor_role=req.actor_role,
            actor_email=req.actor_email,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc))
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc))
    except ScheduleConflictException as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"message": exc.message, "conflicts": exc.conflicts},
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.get("/api/portal/schedule")
def get_portal_official_schedule(
    department: Optional[str] = None,
    semester: Optional[int] = None,
    day: Optional[str] = None,
    lecturer: Optional[str] = None,
    search: Optional[str] = None,
    store=Depends(get_store),
    user: Optional[dict] = Depends(get_optional_session_user),
):
    """
    Endpoint Portal Akademik (F-12 & F-20):
    Hanya menampilkan jadwal yang sudah disetujui WD1 dan dipublikasikan (status_versi = RESMI).
    """
    if hasattr(store, "get_published_schedule"):
        published = store.get_published_schedule()
    else:
        latest = getattr(store, "latest_schedule_result", None)
        published = latest if (latest and getattr(latest, "status_versi", None) == "RESMI") else None

    if not published:
        return {
            "published": False,
            "version_id": None,
            "version_number": None,
            "semester_label": None,
            "approval_status": "Belum Dipublikasikan",
            "total": 0,
            "items": [],
        }

    department = student_department_code(user) or department
    items = list(published.schedule or [])
    if department:
        d_clean = department.strip().upper()
        items = [it for it in items if it.department.upper() == d_clean]
    if semester is not None:
        items = [it for it in items if it.semester == semester]
    if day:
        day_clean = day.strip().lower()
        items = [it for it in items if it.day.lower() == day_clean]
    if lecturer:
        lec_q = lecturer.strip().lower()
        items = [it for it in items if any(lec_q in l.lower() for l in it.lecturer_names)]
    if search:
        sq = search.strip().lower()
        items = [
            it for it in items
            if sq in it.course_code.lower()
            or sq in it.course_name.lower()
            or sq in it.room_name.lower()
            or any(sq in l.lower() for l in it.lecturer_names)
        ]

    enriched = [it.model_dump() for it in items]

    return {
        "published": True,
        "version_id": published.version_id,
        "version_number": published.version_number,
        "semester_label": published.semester_label,
        "approval_status": published.approval_status or "Resmi",
        "total": len(enriched),
        "items": enriched,
    }


@router.get("/api/schedule/approval-history")
def get_schedule_approval_history(version_id: Optional[int] = None, store=Depends(get_store)):
    """Mengembalikan riwayat keputusan persetujuan Wakil Dekan I."""
    if not hasattr(store, "get_approval_status"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Fitur riwayat keputusan tidak tersedia.")
    try:
        data = store.get_approval_status(version_id=version_id)
        return {
            "version_id": data.get("version_id"),
            "version_number": data.get("version_number"),
            "approval_status": data.get("approval_status"),
            "decided_by": data.get("decided_by"),
            "decided_at": data.get("decided_at"),
            "published_by": data.get("published_by"),
            "published_at": data.get("published_at"),
            "revision_note": data.get("revision_note", ""),
            "history": data.get("history", []),
        }
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc))


@router.get("/api/audit-logs")
def get_audit_logs(
    category: Optional[str] = None,
    limit: int = 50,
    actor_role: Optional[str] = None,
    store=Depends(get_store),
):
    """Endpoint Audit Log Terpusat (NF-09) dengan kontrol RBAC untuk peran pengelola."""
    if actor_role and actor_role.strip().lower() not in ("admin", "superadmin", "wadek1", "wadek_1"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Akses ditolak: hanya Admin atau Wakil Dekan I yang dapat melihat audit log sistem.",
        )
    if not hasattr(store, "get_audit_logs"):
        return {"total": 0, "items": []}
    items = store.get_audit_logs(category=category, limit=limit)
    return {"total": len(items), "items": items}
