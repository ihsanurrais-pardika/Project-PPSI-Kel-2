"""
Routes Jadwal per Pertemuan & Jadwal Pengganti (tabel pertemuan_kuliah).
"""

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app import pertemuan_service
from app.auth.service import get_session_user, require_roles
from app.schemas.requests import BatalPenggantiPayload, PenggantiPayload

router = APIRouter(tags=["Pertemuan"])


@router.get("/api/pertemuan/jadwal-saya")
def get_jadwal_saya(user: dict = Depends(get_session_user)):
    if (user.get("role") or "").strip().lower() not in {"mahasiswa", "dosen"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Jadwal pribadi hanya tersedia untuk akun mahasiswa atau dosen.",
        )
    try:
        return pertemuan_service.get_jadwal_saya(user["email"])
    except pertemuan_service.PertemuanError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.get("/api/pertemuan/semester-aktif")
def get_semester_aktif():
    return pertemuan_service.get_semester_aktif()


@router.get("/api/pertemuan/ruang-tersedia")
def get_ruang_tersedia(
    tanggal: str,
    jam_mulai: str,
    jam_selesai: str,
    min_kapasitas: int = 0,
    id_jadwal: Optional[int] = None,
    pertemuan_ke: Optional[int] = None,
):
    try:
        return pertemuan_service.get_ruang_tersedia(
            tanggal, jam_mulai, jam_selesai, min_kapasitas, id_jadwal, pertemuan_ke
        )
    except pertemuan_service.PertemuanError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.post("/api/pertemuan/pengganti")
def simpan_jadwal_pengganti(req: PenggantiPayload, user: dict = Depends(require_roles("dosen"))):
    try:
        return pertemuan_service.simpan_pengganti({**req.model_dump(), "email": user["email"]})
    except pertemuan_service.PertemuanError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.post("/api/pertemuan/pengganti/batal")
def batalkan_jadwal_pengganti(req: BatalPenggantiPayload, user: dict = Depends(require_roles("dosen"))):
    try:
        return pertemuan_service.batalkan_pengganti({**req.model_dump(), "email": user["email"]})
    except pertemuan_service.PertemuanError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.get("/api/pertemuan/okupansi")
def get_okupansi_tanggal(tanggal: str):
    try:
        return pertemuan_service.get_okupansi_tanggal(tanggal)
    except pertemuan_service.PertemuanError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
