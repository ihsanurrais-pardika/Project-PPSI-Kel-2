"""
Layanan Autentikasi Pengguna Berbasis Database MySQL (siprama_db).
Memverifikasi kredensial email/username/NIDN/NIM beserta bcrypt hash password dan role.
"""

import secrets
from typing import Any, Callable, Dict, Optional

import bcrypt
import pymysql
from fastapi import Header, HTTPException, status

from app.db.connection import get_db_connection

# Active server-side session store: token -> user_data dict
ACTIVE_SESSIONS: Dict[str, Dict[str, Any]] = {}


def issue_session_token(user_data: Dict[str, Any]) -> str:
    """Menerbitkan token sesi aktif untuk user yang berhasil login."""
    role = user_data.get("role", "user")
    uid = user_data.get("id", "0")
    token = f"siprama-token-{role}-{uid}-{secrets.token_hex(12)}"
    ACTIVE_SESSIONS[token] = dict(user_data)
    return token


def revoke_session_token(token: Optional[str]) -> bool:
    """Mencabut token sesi saat logout."""
    if not token:
        return False
    clean = token.strip()
    if clean.lower().startswith("bearer "):
        clean = clean[7:].strip()
    return ACTIVE_SESSIONS.pop(clean, None) is not None


def extract_bearer_token(authorization: Optional[str]) -> Optional[str]:
    if not authorization:
        return None
    parts = authorization.strip().split(" ", 1)
    if len(parts) == 2 and parts[0].lower() == "bearer":
        return parts[1].strip()
    return authorization.strip()


def get_session_user(authorization: Optional[str] = Header(default=None)) -> Dict[str, Any]:
    """Dependency FastAPI: memastikan request membawa token sesi aktif (401 jika tidak)."""
    token = extract_bearer_token(authorization)
    if not token or token not in ACTIVE_SESSIONS:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Autentikasi diperlukan atau sesi telah berakhir.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return ACTIVE_SESSIONS[token]


def get_optional_session_user(
    authorization: Optional[str] = Header(default=None),
) -> Optional[Dict[str, Any]]:
    """Resolve a session when supplied, while preserving public read endpoints."""
    if not authorization:
        return None
    token = extract_bearer_token(authorization)
    if not token or token not in ACTIVE_SESSIONS:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Autentikasi diperlukan atau sesi telah berakhir.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return ACTIVE_SESSIONS[token]


def student_department_code(user: Optional[Dict[str, Any]]) -> Optional[str]:
    """Return the department code captured from the user's database record."""
    if not user or (user.get("role") or "").strip().lower() != "mahasiswa":
        return None
    department = (user.get("departmentCode") or "").strip().upper()
    if department not in {"SI", "IF", "TK"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Jurusan akun mahasiswa tidak valid atau belum terdaftar.",
        )
    return department


def require_roles(*allowed_roles: str) -> Callable[..., Dict[str, Any]]:
    """Dependency RBAC FastAPI: 401 jika belum login, 403 jika peran tidak diizinkan."""
    allowed = {r.strip().lower() for r in allowed_roles}

    def _checker(user: Dict[str, Any] = Header(default=None)) -> Dict[str, Any]:  # pragma: no cover
        return user

    def _dependency(authorization: Optional[str] = Header(default=None)) -> Dict[str, Any]:
        user = get_session_user(authorization)
        user_role = (user.get("role") or "").strip().lower()
        if allowed and user_role not in allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Akses ditolak: peran '{user_role}' tidak memiliki izin untuk aksi ini.",
            )
        return user

    return _dependency


def count_users_in_db() -> int:
    """Menghitung total baris pada tabel pengguna di database."""
    conn = None
    try:
        conn = get_db_connection()
        with conn.cursor() as cursor:
            cursor.execute("SELECT COUNT(*) AS total FROM pengguna;")
            result = cursor.fetchone()
            return int(result["total"]) if result else 0
    except Exception as exc:
        print(f"[DB-ERROR] Gagal menghitung tabel pengguna: {exc}")
        raise exc
    finally:
        if conn:
            conn.close()


def verify_password(plain_password: str, stored_hash: str) -> bool:
    """
    Memverifikasi kecocokan password:
    1. Menguji via bcrypt hash ($2b$ / $2a$ / $2y$)
    2. Mendukung perbandingan plain text jika stored_hash belum dibcrypt
    """
    if not plain_password or not stored_hash:
        return False

    if stored_hash.startswith(("$2b$", "$2a$", "$2y$")):
        try:
            return bcrypt.checkpw(
                plain_password.encode("utf-8"),
                stored_hash.encode("utf-8"),
            )
        except Exception:
            pass

    return plain_password == stored_hash


def normalize_role(peran_db: str) -> str:
    """Mengonversi nama peran dari database ke format role frontend SIPRAMA."""
    p = (peran_db or "").strip().lower()
    if "wadek" in p:
        return "wadek1"
    if "mhs" in p or "mahasiswa" in p:
        return "mahasiswa"
    if "dosen" in p:
        return "dosen"
    if "kadep_si" in p or p == "si" or "departemen_si" in p or "sistem_informasi" in p or "prodi_si" in p:
        return "departemen_si"
    if "kadep_if" in p or p == "if" or "departemen_if" in p or "informatika" in p:
        return "departemen_if"
    if "kadep_tk" in p or p == "tk" or "departemen_tk" in p or "tekkom" in p or "komputer" in p:
        return "departemen_tk"
    if "admin" in p or "superadmin" in p:
        return "admin"
    return "admin"


def authenticate_from_database(identifier: str, password: str):
    """
    Mengeksekusi autentikasi dengan membaca langsung data di MySQL database.
    Aturan:
    - Jika database kosong (0 data pengguna), login GAGAL.
    - Jika email/NIP/NIM tidak terdaftar di database, login GAGAL.
    - Jika kata sandi salah, login GAGAL.
    - Hanya jika data pengguna valid di database dan sandi cocok, login BERHASIL.
    """
    clean_id = (identifier or "").strip().lower()
    clean_id_nospace = clean_id.replace(" ", "")
    clean_pw = (password or "").strip()

    if not clean_id or not clean_pw:
        return {
            "success": False,
            "status_code": 400,
            "detail": "Sandi atau NIP/NIM/Email Anda salah.",
        }

    conn = None
    try:
        total_users = count_users_in_db()
        if total_users == 0:
            print("[AUTH-DB] Tabel pengguna di database KOSONG (0 data). Login ditolak.")
            return {
                "success": False,
                "status_code": 401,
                "detail": "Sandi atau NIP/NIM/Email Anda salah.",
                "reason": "DATABASE_EMPTY",
            }

        conn = get_db_connection()
        query = """
            SELECT 
                p.id_pengguna,
                p.id_prodi,
                p.username,
                p.password_hash,
                p.nama_lengkap,
                p.email,
                p.peran,
                p.status_aktif,
                COALESCE(mps.kode_prodi, pr.kode_prodi) AS kode_prodi,
                COALESCE(mps.nama_prodi, pr.nama_prodi) AS nama_prodi,
                COALESCE(mps.nama_departemen, pr.nama_departemen) AS nama_departemen,
                d.nidn AS dosen_nidn,
                d.jabatan_struktural,
                m.nim AS mahasiswa_nim
            FROM pengguna p
            LEFT JOIN program_studi pr ON p.id_prodi = pr.id_prodi
            LEFT JOIN dosen d ON p.id_pengguna = d.id_pengguna
            LEFT JOIN mahasiswa m ON p.id_pengguna = m.id_pengguna
            LEFT JOIN program_studi mps ON m.id_prodi = mps.id_prodi
            WHERE LOWER(p.email) = %s 
               OR LOWER(p.username) = %s
               OR REPLACE(LOWER(IFNULL(d.nidn, '')), ' ', '') = %s
               OR REPLACE(LOWER(IFNULL(m.nim, '')), ' ', '') = %s;
        """

        with conn.cursor() as cursor:
            cursor.execute(query, (clean_id, clean_id, clean_id_nospace, clean_id_nospace))
            user_row = cursor.fetchone()

        if not user_row:
            print(f"[AUTH-DB] Pengguna '{clean_id}' tidak ditemukan di tabel database.")
            return {
                "success": False,
                "status_code": 401,
                "detail": "Sandi atau NIP/NIM/Email Anda salah.",
                "reason": "USER_NOT_FOUND",
            }

        if not user_row.get("status_aktif", True):
            print(f"[AUTH-DB] Akun '{clean_id}' berstatus non-aktif.")
            return {
                "success": False,
                "status_code": 401,
                "detail": "Sandi atau NIP/NIM/Email Anda salah.",
                "reason": "INACTIVE_USER",
            }

        if not verify_password(clean_pw, user_row["password_hash"]):
            print(f"[AUTH-DB] Password untuk '{clean_id}' tidak cocok dengan hash database.")
            return {
                "success": False,
                "status_code": 401,
                "detail": "Sandi atau NIP/NIM/Email Anda salah.",
                "reason": "INVALID_PASSWORD",
            }

        role = normalize_role(user_row["peran"])
        nip_or_nim = user_row.get("dosen_nidn") or user_row.get("mahasiswa_nim") or user_row["username"]
        dept_name = user_row.get("nama_departemen") or user_row.get("nama_prodi") or "Fakultas Teknologi Informasi"

        role_labels = {
            "wadek1": "Wakil Dekan I (Bidang Akademik)",
            "departemen_si": "Admin Departemen Sistem Informasi",
            "departemen_if": "Admin Departemen Informatika",
            "departemen_tk": "Admin Departemen Teknik Komputer",
            "dosen": "Dosen Pengampu",
            "mahasiswa": "Mahasiswa Aktif",
            "admin": "Administrator Sistem FTI",
        }

        default_dashboards = {
            "wadek1": "approval_wadek",
            "departemen_si": "kebutuhan_departemen",
            "departemen_if": "kebutuhan_departemen",
            "departemen_tk": "kebutuhan_departemen",
            "dosen": "jadwal_kuliah",
            # Jadwal pribadi mahasiswa di luar scope (tanpa KRS): satu-satunya menu mahasiswa
            "mahasiswa": "ketersediaan_ruang",
            "admin": "dashboard_admin",
        }

        user_data = {
            "id": f"usr-{user_row['id_pengguna']}",
            "name": user_row["nama_lengkap"],
            "email": user_row["email"],
            "nipOrNim": nip_or_nim,
            "role": role,
            "roleLabel": role_labels.get(role, user_row["peran"]),
            "department": dept_name,
            "departmentCode": user_row.get("kode_prodi"),
            "defaultDashboard": default_dashboards.get(role, "dashboard_admin"),
        }

        token = issue_session_token(user_data)
        print(f"[AUTH-DB] Autentikasi BERHASIL dari database MySQL: {user_data['name']} ({role})")
        return {
            "success": True,
            "status_code": 200,
            "message": f"Login berhasil sebagai {user_data['roleLabel']}",
            "role": role,
            "defaultDashboard": user_data["defaultDashboard"],
            "user": user_data,
            "token": token,
            "token_type": "bearer",
        }

    except pymysql.MySQLError as err:
        print(f"[AUTH-DB-ERROR] Kesalahan koneksi MySQL Laragon: {err}")
        return {
            "success": False,
            "status_code": 503,
            "detail": "Koneksi database MySQL gagal. Pastikan Laragon MySQL aktif di port 3306.",
            "reason": "DB_CONNECTION_ERROR",
        }
    finally:
        if conn:
            conn.close()
