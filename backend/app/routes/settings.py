"""
Routes Pengaturan Sistem SIPRAMA FTI UNAND.
Menghubungkan halaman Pengaturan Sistem ke database MySQL:
- Tabel `pengaturan_sistem` (konfigurasi umum, keamanan, notifikasi, SMTP, integrasi, backup)
- Tabel `semester_akademik` (tahun ajaran & semester aktif)
- Tabel `pengguna` (daftar pengguna, toggle status aktif, ganti password admin)
"""

import json
from typing import Any, Dict, Optional

import bcrypt
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.auth.service import verify_password
from app.db.connection import get_db_connection
from app.dependencies import get_store

router = APIRouter(prefix="/api/settings", tags=["Pengaturan Sistem"])

DEFAULT_SETTINGS: Dict[str, Any] = {
    "namaInstansi": "Fakultas Teknologi Informasi",
    "namaUniversitas": "Universitas Andalas",
    "tahunAkademik": "2024/2025",
    "semester": "Ganjil",
    "jamMulai": "07:30",
    "jamSelesai": "18:00",
    "durasiSks": "50",
    "jeda": "10",
    "bahasa": "Bahasa Indonesia",
    "zona": "WIB (UTC+7)",
    "ssoEnabled": True,
    "twoFactor": False,
    "sessionTimeout": "60",
    "maxLogin": "5",
    "auditEnabled": True,
    "emailNotif": True,
    "emailApproval": True,
    "emailKonflik": True,
    "emailPublikasi": False,
    "smtpHost": "smtp.unand.ac.id",
    "smtpPort": "587",
    "smtpUser": "siprama@it.unand.ac.id",
    "inAppNotif": True,
    "inAppSuara": False,
    "siakUrl": "https://siak.unand.ac.id/api/v2",
    "siakEnabled": True,
    "bsreEnabled": True,
    "bsreUrl": "https://bsre.bssn.go.id/api",
    "calendarSync": False,
    "autoBackup": True,
    "backupFrekuensi": "Harian",
    "retensiBackup": "30",
}


class SaveSettingsRequest(BaseModel):
    settings: Dict[str, Any]
    actor_email: Optional[str] = None


class ChangePasswordRequest(BaseModel):
    actor_email: str
    current_password: str
    new_password: str


class ToggleUserStatusRequest(BaseModel):
    status_aktif: bool
    actor_email: Optional[str] = None


class CreateUserRequest(BaseModel):
    nama_lengkap: str
    email: str
    username: Optional[str] = None
    password: str
    peran: str = "DOSEN"
    kode_prodi: str = "SI"
    actor_email: Optional[str] = None


def _ensure_settings_table(cursor) -> None:
    cursor.execute(
        """
        CREATE TABLE IF NOT EXISTS pengaturan_sistem (
            id_pengaturan INT NOT NULL DEFAULT 1 PRIMARY KEY,
            data_pengaturan JSON NOT NULL,
            diubah_oleh VARCHAR(150) NULL,
            diperbarui_pada TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
                ON UPDATE CURRENT_TIMESTAMP(6)
        ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
        """
    )


def _need_admin(store, actor_email: Optional[str]) -> None:
    if not hasattr(store, "is_admin_actor") or not store.is_admin_actor(actor_email):
        raise HTTPException(
            status_code=403,
            detail="Hanya akun Admin/Superadmin aktif yang dapat mengubah pengaturan sistem.",
        )


def _decode_json(val: Any) -> Dict[str, Any]:
    if isinstance(val, (str, bytes, bytearray)):
        try:
            parsed = json.loads(val)
            return parsed if isinstance(parsed, dict) else {}
        except Exception:
            return {}
    return val if isinstance(val, dict) else {}


@router.get("")
def get_system_settings():
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            _ensure_settings_table(cursor)

            cursor.execute(
                """
                SELECT data_pengaturan, diubah_oleh, diperbarui_pada
                FROM pengaturan_sistem
                WHERE id_pengaturan = 1
                LIMIT 1;
                """
            )
            row = cursor.fetchone()

            merged = dict(DEFAULT_SETTINGS)
            updated_by = None
            updated_at = None
            if row:
                merged.update(_decode_json(row.get("data_pengaturan")))
                updated_by = row.get("diubah_oleh")
                ts = row.get("diperbarui_pada")
                updated_at = ts.isoformat() if hasattr(ts, "isoformat") else (str(ts) if ts else None)

            # Baca semester aktif dari tabel semester_akademik
            cursor.execute(
                """
                SELECT id_semester, tahun_ajaran, jenis_semester
                FROM semester_akademik
                ORDER BY id_semester DESC
                LIMIT 1;
                """
            )
            sem_row = cursor.fetchone()
            if sem_row:
                merged["tahunAkademik"] = sem_row["tahun_ajaran"]
                merged["semester"] = sem_row["jenis_semester"]

            # Baca daftar pengguna riil dari tabel pengguna
            cursor.execute(
                """
                SELECT p.id_pengguna, p.nama_lengkap, p.email, p.peran, p.status_aktif,
                       pr.kode_prodi, pr.nama_prodi
                FROM pengguna p
                LEFT JOIN program_studi pr ON p.id_prodi = pr.id_prodi
                ORDER BY p.id_pengguna ASC
                LIMIT 100;
                """
            )
            user_rows = cursor.fetchall() or []
            users = [
                {
                    "id": int(u["id_pengguna"]),
                    "name": u["nama_lengkap"],
                    "email": u["email"],
                    "role": u["peran"],
                    "department": u.get("nama_prodi") or u.get("kode_prodi") or "FTI",
                    "status_aktif": bool(u["status_aktif"]),
                }
                for u in user_rows
            ]

            return {
                "settings": merged,
                "updated_by": updated_by,
                "updated_at": updated_at,
                "active_semester": sem_row,
                "users": users,
            }
    finally:
        conn.close()


@router.put("")
def save_system_settings(req: SaveSettingsRequest, store=Depends(get_store)):
    _need_admin(store, req.actor_email)
    merged = dict(DEFAULT_SETTINGS)
    merged.update(req.settings or {})

    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            _ensure_settings_table(cursor)
            payload_json = json.dumps(merged, ensure_ascii=False)
            cursor.execute(
                """
                INSERT INTO pengaturan_sistem (id_pengaturan, data_pengaturan, diubah_oleh)
                VALUES (1, %s, %s)
                ON DUPLICATE KEY UPDATE
                    data_pengaturan = VALUES(data_pengaturan),
                    diubah_oleh = VALUES(diubah_oleh),
                    diperbarui_pada = CURRENT_TIMESTAMP(6);
                """,
                (payload_json, req.actor_email),
            )

            # Sinkronkan tahun ajaran & jenis semester ke tabel semester_akademik
            tahun = str(merged.get("tahunAkademik") or "").strip()
            jenis = str(merged.get("semester") or "").strip()
            if tahun and jenis:
                cursor.execute(
                    "SELECT id_semester FROM semester_akademik ORDER BY id_semester DESC LIMIT 1;"
                )
                sem = cursor.fetchone()
                if sem:
                    cursor.execute(
                        """
                        UPDATE semester_akademik
                        SET tahun_ajaran = %s, jenis_semester = %s
                        WHERE id_semester = %s;
                        """,
                        (tahun[:20], jenis[:20], sem["id_semester"]),
                    )

            cursor.execute(
                "SELECT diperbarui_pada FROM pengaturan_sistem WHERE id_pengaturan = 1 LIMIT 1;"
            )
            ts_row = cursor.fetchone()
            ts = ts_row["diperbarui_pada"] if ts_row else None
            updated_at = ts.isoformat() if hasattr(ts, "isoformat") else (str(ts) if ts else None)
        conn.commit()
        return {
            "ok": True,
            "settings": merged,
            "updated_by": req.actor_email,
            "updated_at": updated_at,
        }
    finally:
        conn.close()


@router.put("/password")
def change_admin_password(req: ChangePasswordRequest, store=Depends(get_store)):
    _need_admin(store, req.actor_email)
    if len(req.new_password.strip()) < 8:
        raise HTTPException(status_code=400, detail="Password baru minimal 8 karakter.")

    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            cursor.execute(
                "SELECT id_pengguna, password_hash FROM pengguna WHERE LOWER(email) = LOWER(%s) LIMIT 1;",
                (req.actor_email,),
            )
            user = cursor.fetchone()
            if not user:
                raise HTTPException(status_code=404, detail="Akun pengguna tidak ditemukan.")
            if not verify_password(req.current_password, user["password_hash"]):
                raise HTTPException(status_code=400, detail="Password saat ini tidak sesuai.")

            new_hash = bcrypt.hashpw(req.new_password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
            cursor.execute(
                "UPDATE pengguna SET password_hash = %s WHERE id_pengguna = %s;",
                (new_hash, user["id_pengguna"]),
            )
        conn.commit()
        return {"ok": True, "message": "Password berhasil diperbarui di database."}
    finally:
        conn.close()


@router.patch("/users/{user_id}/status")
def toggle_user_status(user_id: int, req: ToggleUserStatusRequest, store=Depends(get_store)):
    _need_admin(store, req.actor_email)
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            cursor.execute(
                "UPDATE pengguna SET status_aktif = %s WHERE id_pengguna = %s;",
                (1 if req.status_aktif else 0, user_id),
            )
            if cursor.rowcount == 0:
                raise HTTPException(status_code=404, detail="Pengguna tidak ditemukan.")
        conn.commit()
        return {"ok": True, "id": user_id, "status_aktif": req.status_aktif}
    finally:
        conn.close()


@router.post("/users", status_code=201)
def create_system_user(req: CreateUserRequest, store=Depends(get_store)):
    _need_admin(store, req.actor_email)

    nama = req.nama_lengkap.strip()
    email = req.email.strip().lower()
    password = req.password.strip()
    peran = req.peran.strip().upper()
    kode_prodi = (req.kode_prodi or "SI").strip().upper()
    username = (req.username or email.split("@")[0]).strip().lower()

    if not nama or not email:
        raise HTTPException(status_code=400, detail="Nama lengkap dan email wajib diisi.")
    if len(password) < 6:
        raise HTTPException(status_code=400, detail="Password minimal 6 karakter.")

    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            cursor.execute(
                "SELECT id_pengguna FROM pengguna WHERE LOWER(email) = %s OR LOWER(username) = %s LIMIT 1;",
                (email, username),
            )
            if cursor.fetchone():
                raise HTTPException(status_code=400, detail="Email atau username sudah terdaftar.")

            cursor.execute(
                "SELECT id_prodi, nama_prodi FROM program_studi WHERE UPPER(kode_prodi) = %s LIMIT 1;",
                (kode_prodi,),
            )
            prodi = cursor.fetchone()
            if not prodi:
                cursor.execute("SELECT id_prodi, nama_prodi FROM program_studi ORDER BY id_prodi ASC LIMIT 1;")
                prodi = cursor.fetchone()
            if not prodi:
                raise HTTPException(status_code=400, detail="Data program_studi belum tersedia di database.")

            pw_hash = bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
            cursor.execute(
                """
                INSERT INTO pengguna (
                    id_prodi, username, password_hash, nama_lengkap, email, peran, status_aktif
                ) VALUES (%s, %s, %s, %s, %s, %s, TRUE);
                """,
                (prodi["id_prodi"], username[:100], pw_hash, nama[:150], email[:150], peran[:50]),
            )
            new_id = int(cursor.lastrowid)
        conn.commit()
        return {
            "id": new_id,
            "name": nama,
            "email": email,
            "role": peran,
            "department": prodi.get("nama_prodi") or kode_prodi,
            "status_aktif": True,
        }
    finally:
        conn.close()
