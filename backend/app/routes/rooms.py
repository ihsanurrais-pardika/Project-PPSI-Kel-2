"""
Routes Manajemen Ruang Fisik, Slot Waktu, & Statistik Utilisasi Ruang.
"""

import hashlib
import inspect
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import Response

from app.auth.service import require_roles
from app.dependencies import get_store
from app.room_exports import build_room_matrix_excel, build_rooms_excel, build_utilization_pdf
from app.schemas.requests import RoomPayload
from app.schemas.schedule_dto import RoomUtilizationResponse

router = APIRouter(tags=["Rooms & Slots"])


@router.get("/api/rooms")
def list_rooms(store=Depends(get_store)):
    if hasattr(store, "get_rooms_raw"):
        return store.get_rooms_raw()
    return [
        {
            "id": r.id,
            "name": r.name,
            "capacity": r.capacity,
            "room_type": r.room_type,
            "floor": r.floor,
            "features": r.features,
        }
        for r in store.get_rooms()
    ]


@router.post(
    "/api/rooms",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_roles("admin"))],
)
def create_room(req: RoomPayload, store=Depends(get_store)):
    if not hasattr(store, "add_room"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="CRUD ruang hanya aktif di mode database.",
        )
    try:
        return store.add_room(req.model_dump(exclude_none=True))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.put("/api/rooms/{room_id}", dependencies=[Depends(require_roles("admin"))])
def update_room(room_id: str, req: RoomPayload, store=Depends(get_store)):
    if not hasattr(store, "update_room"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="CRUD ruang hanya aktif di mode database.",
        )
    try:
        updated = store.update_room(room_id, req.model_dump(exclude_none=True))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    if not updated:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Ruang {room_id} tidak ditemukan.",
        )
    return updated


@router.delete("/api/rooms/{room_id}", dependencies=[Depends(require_roles("admin"))])
def delete_room(room_id: str, store=Depends(get_store)):
    if not hasattr(store, "delete_room"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="CRUD ruang hanya aktif di mode database.",
        )
    ok = store.delete_room(room_id)
    if not ok:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Ruang {room_id} tidak ditemukan.",
        )
    return {"message": f"Ruang {room_id} berhasil dihapus.", "room_id": room_id}


@router.get("/api/slots")
def list_slots(store=Depends(get_store)):
    return [
        {
            "id": s.id,
            "index": s.index,
            "day": s.day,
            "daily_index": s.daily_index,
            "time_label": s.time_label,
        }
        for s in store.get_slots()
    ]


def _utilization_stats(store, tanggal: Optional[str] = None, **filters):
    """Panggil get_room_utilization_stats; `tanggal` hanya diteruskan bila diisi (jadwal nyata per tanggal)."""
    if not hasattr(store, "get_room_utilization_stats"):
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Metode get_room_utilization_stats tidak tersedia pada store saat ini.",
        )
    if tanggal:
        if "tanggal" not in inspect.signature(store.get_room_utilization_stats).parameters:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Utilisasi per tanggal hanya tersedia di mode database.",
            )
        filters["tanggal"] = tanggal
    try:
        return store.get_room_utilization_stats(**filters)
    except ValueError as exc:  # termasuk PertemuanError (format tanggal tidak valid)
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.get("/api/rooms/utilization", response_model=RoomUtilizationResponse)
def get_room_utilization(
    version_id: Optional[int] = Query(None, description="ID Versi Jadwal (default: jadwal aktif terbaru)"),
    day: Optional[str] = Query(None, description="Filter Hari (Senin - Jumat)"),
    building: Optional[str] = Query(None, description="Filter Gedung (misal: Gedung H, Gedung G)"),
    department: Optional[str] = Query(None, description="Filter Departemen/Prodi"),
    tanggal: Optional[str] = Query(None, description="YYYY-MM-DD: jadwal nyata pada tanggal ini (menggantikan filter hari)"),
    store=Depends(get_store),
):
    """
    Menghitung persentase utilisasi dan statistik pemakaian ruang fisik dari data jadwal terkini.
    Digunakan untuk evaluasi efisiensi ruangan Wakil Dekan I, audit kapasitas, dan visualisasi heatmap.
    """
    return _utilization_stats(
        store, tanggal, version_id=version_id, day=day, building=building, department=department
    )


@router.get("/api/rooms/statistics")
def get_room_statistics(
    version_id: Optional[int] = Query(None, description="ID Versi Jadwal"),
    day: Optional[str] = Query(None, description="Filter Hari"),
    building: Optional[str] = Query(None, description="Filter Gedung"),
    department: Optional[str] = Query(None, description="Filter Departemen"),
    store=Depends(get_store),
):
    """
    Endpoint ringkas untuk mendapatkan ringkasan statistik utilisasi dan analisis jam sibuk.
    """
    if not hasattr(store, "get_room_utilization_stats"):
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Metode get_room_utilization_stats tidak tersedia pada store saat ini.",
        )
    data = store.get_room_utilization_stats(
        version_id=version_id,
        day=day,
        building=building,
        department=department,
    )
    return {
        "summary": data.get("summary", {}),
        "buildings": data.get("buildings", []),
        "peak_hours": data.get("peak_hours", []),
        "semester_label": data.get("semester_label"),
    }


@router.get("/api/rooms/utilization/fingerprint")
def get_utilization_fingerprint(store=Depends(get_store)):
    """
    Penanda perubahan data utilisasi. Frontend cukup membandingkan nilai ini secara berkala
    dan hanya memuat ulang data utilisasi lengkap jika nilainya berubah.
    """
    if hasattr(store, "get_utilization_fingerprint"):
        return {"fingerprint": store.get_utilization_fingerprint()}
    latest = getattr(store, "latest_schedule_result", None)
    rooms = store.get_rooms() if hasattr(store, "get_rooms") else []
    sched = latest.schedule if latest and getattr(latest, "schedule", None) else []
    raw = "|".join(
        [f"{r.id}:{r.name}:{r.capacity}:{r.floor}" for r in rooms]
        + [f"{s.class_id}:{s.room_id}:{s.day}:{s.start_time}" for s in sched]
    )
    return {"fingerprint": hashlib.sha1(raw.encode("utf-8")).hexdigest()}


@router.get("/api/rooms/utilization/export-pdf")
def export_utilization_pdf(
    version_id: Optional[int] = Query(None, description="ID Versi Jadwal"),
    day: Optional[str] = Query(None, description="Filter Hari (Senin - Jumat)"),
    building: Optional[str] = Query(None, description="Filter Gedung"),
    tanggal: Optional[str] = Query(None, description="YYYY-MM-DD: jadwal nyata pada tanggal ini"),
    store=Depends(get_store),
):
    """Unduh laporan utilisasi ruang (PDF) sesuai filter hari/tanggal & gedung."""
    bld = None if not building or building == "Semua" else building
    data = _utilization_stats(store, tanggal, version_id=version_id, day=day, building=bld, department=None)
    pdf_bytes = build_utilization_pdf(data, day=day, building=bld, tanggal=tanggal)
    suffix = f"_{tanggal}" if tanggal else (f"_{day.lower()}" if day else "")
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="laporan_utilisasi_ruang{suffix}.pdf"'},
    )


@router.get("/api/rooms/export-excel")
def export_rooms_excel(store=Depends(get_store)):
    """Unduh inventaris ruang dari tabel `ruang` (Excel)."""
    if hasattr(store, "get_rooms_raw"):
        rooms = store.get_rooms_raw()
    else:
        rooms = [
            {
                "code": r.name,
                "name": r.name,
                "building": r.building,
                "floor": r.floor,
                "capacity": r.capacity,
                "is_accessible": int(r.floor or 1) == 1,
            }
            for r in store.get_rooms()
        ]
    return Response(
        content=build_rooms_excel(rooms),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="inventaris_ruang_fti.xlsx"'},
    )


@router.get("/api/rooms/available")
def find_available_rooms(
    jam_mulai: str = Query(..., description="HH:MM"),
    jam_selesai: str = Query(..., description="HH:MM"),
    tanggal: Optional[str] = Query(None, description="YYYY-MM-DD: jadwal nyata pada tanggal ini (prioritas)"),
    hari: Optional[str] = Query(None, description="Senin - Jumat: jadwal rutin mingguan (bila tanpa tanggal)"),
    min_kapasitas: int = Query(0, ge=0),
    gedung: Optional[str] = Query(None, description="G / H / Gedung G / Semua"),
    ramah_disabilitas: bool = Query(False),
):
    """Cari ruang kosong pada tanggal (jadwal nyata) atau hari (jadwal rutin) dan rentang jam tertentu."""
    from app import pertemuan_service

    if not tanggal and not hari:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Isi tanggal atau hari pencarian.")
    try:
        return pertemuan_service.get_ruang_kosong(
            jam_mulai,
            jam_selesai,
            hari=hari,
            tanggal=tanggal,
            min_kapasitas=min_kapasitas,
            gedung=gedung,
            ramah_disabilitas=ramah_disabilitas,
        )
    except pertemuan_service.PertemuanError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.get("/api/rooms/matrix/export-excel")
def export_room_matrix_excel(
    hari: Optional[str] = Query(None, description="Hari yang dibuka pertama (Senin - Jumat)"),
    building: Optional[str] = Query(None, description="Filter gedung: G / H / Gedung G / Semua"),
    tanggal: Optional[str] = Query(
        None, description="YYYY-MM-DD dalam minggu yang diekspor: Senin-Jumat minggu itu memakai jadwal nyata per tanggal"
    ),
    store=Depends(get_store),
):
    """Unduh matriks pemakaian ruang (Excel): satu sheet per hari, baris ruang x kolom slot 50 menit."""
    if hasattr(store, "get_rooms_raw"):
        rooms = [
            {"code": r["code"], "building": r["building"], "floor": r["floor"], "capacity": r["capacity"]}
            for r in store.get_rooms_raw()
        ]
    else:
        rooms = [
            {"code": r.name, "building": r.building or "-", "floor": r.floor, "capacity": r.capacity}
            for r in store.get_rooms()
        ]

    bld = (building or "").strip()
    if bld.lower().startswith("gedung "):
        bld = bld[7:].strip()
    if bld and bld.lower() != "semua":
        rooms = [r for r in rooms if str(r["building"]).replace("Gedung", "").strip().lower() == bld.lower()]
    else:
        bld = ""

    day_dates = None
    latest = store.get_latest_schedule() if hasattr(store, "get_latest_schedule") else getattr(store, "latest_schedule_result", None)
    schedule = [
        {
            "room_code": s.room_name,
            "day": s.day,
            "start_time": s.start_time,
            "end_time": s.end_time,
            "course_code": s.course_code,
            "course_name": s.course_name,
            "class_label": s.class_label,
            "department": s.department,
            "lecturer_names": list(s.lecturer_names or []),
        }
        for s in (latest.schedule if latest and latest.schedule else [])
    ]
    version_label = f"Versi jadwal #{latest.version_number or latest.version_id}" if latest and (latest.version_number or latest.version_id) else "Belum ada versi jadwal"

    # Jadwal nyata per tanggal untuk Senin-Jumat pada minggu `tanggal` (mode database)
    if tanggal and hasattr(store, "get_rooms_raw"):
        from datetime import date as _date, timedelta

        from app import pertemuan_service

        try:
            ref = _date.fromisoformat(tanggal)
        except ValueError:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Format tanggal tidak valid (YYYY-MM-DD).")
        monday = ref - timedelta(days=ref.weekday())
        day_names = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat"]
        day_dates = {n: (monday + timedelta(days=i)).isoformat() for i, n in enumerate(day_names)}
        schedule = []
        for name, iso in day_dates.items():
            for it in pertemuan_service.get_okupansi_tanggal(iso)["items"]:
                schedule.append({
                    "room_code": it["kode_ruang"],
                    "day": name,
                    "start_time": it["jam_mulai"],
                    "end_time": it["jam_selesai"],
                    "course_code": it["course_code"],
                    "course_name": it["course_name"] + (f" (pengganti P{it['pertemuan_ke']})" if it["is_pengganti"] else ""),
                    "class_label": it["class_label"],
                    "department": it["department"],
                    "lecturer_names": list(it["lecturers"]),
                })
        version_label = f"{version_label} - jadwal nyata (rutin + pengganti)"

    content = build_room_matrix_excel(
        rooms,
        schedule,
        active_day=hari,
        building_label=f"Gedung {bld.upper()}" if bld else "Semua",
        version_label=version_label,
        day_dates=day_dates,
    )
    suffix = f"_gedung_{bld.lower()}" if bld else ""
    if day_dates:
        suffix = f"_{day_dates['Senin']}_sd_{day_dates['Jumat']}{suffix}"
    return Response(
        content=content,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="matriks_pemakaian_ruang{suffix}.xlsx"'},
    )
