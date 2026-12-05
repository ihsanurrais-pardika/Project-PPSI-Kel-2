"""
Layanan jadwal per pertemuan (tabel `pertemuan_kuliah`).

- Jadwal pribadi dosen: kelas dari `pengampu_kelas` (dosen.id_pengguna = akun login).
- Jadwal pribadi mahasiswa di luar scope sistem (tidak ada data KRS).
- Nomor & tanggal pertemuan dihitung dari `semester_akademik.tgl_mulai` dan hari jadwal.
- Jadwal pengganti disimpan per pertemuan di `pertemuan_kuliah`
  (unik per `id_jadwal` + `pertemuan_ke`).
"""
from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple

from app.db.connection import get_db_connection
from app.db.mysql_store import mysql_store
from app.engine.manual_schedule import normalize_day_name, parse_time_to_minutes

MAX_PERTEMUAN = 16
JAM_KULIAH_MULAI = 7 * 60 + 30   # 07:30
JAM_KULIAH_SELESAI = 17 * 60 + 40  # 17:40
ISHOMA_MULAI = 12 * 60 + 30  # 12:30
ISHOMA_SELESAI = 13 * 60 + 30  # 13:30
HARI = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"]
STATUS_PENGGANTI = "Pengganti"


class PertemuanError(ValueError):
    """Kesalahan validasi yang ditampilkan ke pengguna."""


# ── Helper ───────────────────────────────────────────────────────────────────
def _to_date(v: Any) -> date:
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    return datetime.strptime(str(v)[:10], "%Y-%m-%d").date()


def _hhmm(v: Any) -> str:
    """TIME dari MySQL bisa berupa timedelta; ubah ke 'HH:MM'."""
    if isinstance(v, timedelta):
        total = int(v.total_seconds()) // 60
        return f"{total // 60:02d}:{total % 60:02d}"
    s = str(v or "")
    return s[:5]


def _overlap(s1: str, e1: str, s2: str, e2: str) -> bool:
    return parse_time_to_minutes(s1) < parse_time_to_minutes(e2) and parse_time_to_minutes(e1) > parse_time_to_minutes(s2)


def _meeting_dates(hari: str, tgl_mulai: date, tgl_selesai: date) -> List[date]:
    """Tanggal pertemuan mingguan untuk hari tertentu sepanjang semester (maks. 16)."""
    hari_norm = normalize_day_name(hari)
    if hari_norm not in HARI:
        return []
    wd = HARI.index(hari_norm)
    first = tgl_mulai + timedelta(days=(wd - tgl_mulai.weekday()) % 7)
    out: List[date] = []
    d = first
    while d <= tgl_selesai and len(out) < MAX_PERTEMUAN:
        out.append(d)
        d += timedelta(days=7)
    return out


def _active_version(cursor) -> Optional[Dict[str, Any]]:
    cursor.execute(
        """
        SELECT jv.id_versi, jv.id_semester, sa.tahun_ajaran, sa.jenis_semester, sa.tgl_mulai, sa.tgl_selesai
        FROM jadwal_versi jv
        JOIN semester_akademik sa ON sa.id_semester = jv.id_semester
        ORDER BY (jv.status_versi = 'RESMI') DESC, jv.id_versi DESC LIMIT 1;
        """
    )
    return cursor.fetchone()


def _published_version(cursor) -> Optional[Dict[str, Any]]:
    """Hanya mengembalikan versi jadwal yang sudah disetujui WD1 dan dipublikasikan Admin."""
    cursor.execute(
        """
        SELECT jv.id_versi, jv.id_semester, sa.tahun_ajaran, sa.jenis_semester, sa.tgl_mulai, sa.tgl_selesai
        FROM jadwal_versi jv
        JOIN semester_akademik sa ON sa.id_semester = jv.id_semester
        WHERE jv.status_versi = 'RESMI' AND jv.tahap = 'PUBLIKASI'
        ORDER BY jv.id_versi DESC LIMIT 1;
        """
    )
    return cursor.fetchone()


def _get_user(cursor, email: str) -> Dict[str, Any]:
    cursor.execute(
        "SELECT id_pengguna, email, nama_lengkap, peran FROM pengguna WHERE LOWER(email) = LOWER(%s) LIMIT 1;",
        (email.strip(),),
    )
    user = cursor.fetchone()
    if not user:
        raise PertemuanError("Akun tidak ditemukan di database.")
    return user


def _kelas_ids_for_user(cursor, user: Dict[str, Any]) -> Tuple[str, List[int]]:
    """Kembalikan (peran, daftar id_kelas) milik pengguna.

    Hanya dosen yang memiliki jadwal pribadi (dari `pengampu_kelas`). Jadwal pribadi
    mahasiswa di luar scope karena sistem tidak mengelola KRS.
    """
    uid = int(user["id_pengguna"])
    cursor.execute("SELECT id_dosen FROM dosen WHERE id_pengguna = %s LIMIT 1;", (uid,))
    dsn = cursor.fetchone()
    if dsn:
        cursor.execute("SELECT id_kelas FROM pengampu_kelas WHERE id_dosen = %s;", (int(dsn["id_dosen"]),))
        return "dosen", [int(r["id_kelas"]) for r in cursor.fetchall()]

    return "lainnya", []


def _lecturers_for(cursor, kelas_ids: List[int]) -> Dict[int, List[str]]:
    out: Dict[int, List[str]] = {}
    if not kelas_ids:
        return out
    ph = ",".join(["%s"] * len(kelas_ids))
    cursor.execute(
        f"""
        SELECT pk.id_kelas, u.nama_lengkap, pk.peran_pengampu
        FROM pengampu_kelas pk
        JOIN dosen d ON d.id_dosen = pk.id_dosen
        JOIN pengguna u ON u.id_pengguna = d.id_pengguna
        WHERE pk.id_kelas IN ({ph})
        ORDER BY pk.id_kelas, (pk.peran_pengampu = 'PJMK') DESC;
        """,
        tuple(kelas_ids),
    )
    for r in cursor.fetchall():
        out.setdefault(int(r["id_kelas"]), []).append(r["nama_lengkap"])
    return out


# ── Semester aktif (rentang tanggal perkuliahan) ─────────────────────────────
def get_semester_aktif() -> Dict[str, Any]:
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            ver = _active_version(cursor)
            hari_list: List[str] = []
            max_pengganti = None
            if ver:
                cursor.execute(
                    "SELECT DISTINCT hari FROM jadwal_kuliah WHERE id_versi = %s;",
                    (int(ver["id_versi"]),),
                )
                hari_list = [r["hari"] for r in cursor.fetchall()]
                cursor.execute(
                    """
                    SELECT MAX(pk.tanggal_pertemuan) AS terakhir
                    FROM pertemuan_kuliah pk
                    JOIN jadwal_kuliah jk ON jk.id_jadwal = pk.id_jadwal
                    WHERE jk.id_versi = %s;
                    """,
                    (int(ver["id_versi"]),),
                )
                row = cursor.fetchone()
                max_pengganti = row["terakhir"] if row else None
    finally:
        conn.close()
    if not ver:
        return {"semester": None}

    tgl_mulai, tgl_selesai = _to_date(ver["tgl_mulai"]), _to_date(ver["tgl_selesai"])
    # Pertemuan terakhir seluruh jadwal (maks. 16 pertemuan per kelas + jadwal pengganti),
    # dipakai frontend agar pemilih minggu tidak menampilkan minggu yang pasti kosong.
    terakhir: Optional[date] = None
    for hari in hari_list:
        dates = _meeting_dates(hari, tgl_mulai, tgl_selesai)
        if dates and (terakhir is None or dates[-1] > terakhir):
            terakhir = dates[-1]
    if max_pengganti:
        mp = _to_date(max_pengganti)
        if terakhir is None or mp > terakhir:
            terakhir = mp
    return {
        "semester": {
            "label": f"{ver['tahun_ajaran']} {ver['jenis_semester']}",
            "tgl_mulai": tgl_mulai.isoformat(),
            "tgl_selesai": tgl_selesai.isoformat(),
            "tgl_pertemuan_terakhir": terakhir.isoformat() if terakhir else None,
        }
    }


# ── Jadwal pribadi + daftar pertemuan ────────────────────────────────────────
def get_jadwal_saya(email: str, today: Optional[date] = None) -> Dict[str, Any]:
    """Jadwal mengajar pribadi dosen per pertemuan (akun selain dosen mendapat daftar kosong)."""
    today = today or date.today()
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            user = _get_user(cursor, email)
            ver = _published_version(cursor)
            if not ver:
                peran = "mahasiswa" if (user.get("peran") or "").upper() == "MAHASISWA" else ("dosen" if (user.get("peran") or "").upper() == "DOSEN" else "lainnya")
                # Jadwal belum dipublikasikan: kelas tetap kosong, tetapi rentang semester
                # aktif tetap dikirim agar pemilih minggu di frontend tetap berupa dropdown.
                aktif = _active_version(cursor)
                if not aktif:
                    cursor.execute(
                        "SELECT tahun_ajaran, jenis_semester, tgl_mulai, tgl_selesai "
                        "FROM semester_akademik ORDER BY tgl_mulai DESC LIMIT 1;"
                    )
                    aktif = cursor.fetchone()
                semester_aktif = None
                if aktif:
                    semester_aktif = {
                        "label": f"{aktif['tahun_ajaran']} {aktif['jenis_semester']}",
                        "tgl_mulai": _to_date(aktif["tgl_mulai"]).isoformat(),
                        "tgl_selesai": _to_date(aktif["tgl_selesai"]).isoformat(),
                    }
                return {
                    "published": False,
                    "role": peran,
                    "user_name": user["nama_lengkap"],
                    "semester": semester_aktif,
                    "today": today.isoformat(),
                    "classes": [],
                }

            peran, kelas_ids = _kelas_ids_for_user(cursor, user)
            tgl_mulai, tgl_selesai = _to_date(ver["tgl_mulai"]), _to_date(ver["tgl_selesai"])
            semester = {
                "label": f"{ver['tahun_ajaran']} {ver['jenis_semester']}",
                "tgl_mulai": tgl_mulai.isoformat(),
                "tgl_selesai": tgl_selesai.isoformat(),
            }
            if not kelas_ids:
                return {
                    "published": True,
                    "role": peran,
                    "user_name": user["nama_lengkap"],
                    "semester": semester,
                    "today": today.isoformat(),
                    "classes": [],
                }

            ph = ",".join(["%s"] * len(kelas_ids))
            cursor.execute(
                f"""
                SELECT jk.id_jadwal, jk.id_kelas, jk.hari,
                       TIME_FORMAT(jk.jam_mulai, '%%H:%%i') AS jam_mulai,
                       TIME_FORMAT(jk.jam_selesai, '%%H:%%i') AS jam_selesai,
                       k.kode_kelas, COALESCE(NULLIF(k.jumlah_peserta, 0), k.estimasi_mahasiswa) AS peserta,
                       mk.kode_mk, mk.nama_mk, mk.sks, mk.semester_paket,
                       ps.kode_prodi,
                       r.id_ruang, r.kode_ruang, r.gedung, r.lantai, r.kapasitas
                FROM jadwal_kuliah jk
                JOIN kelas k ON k.id_kelas = jk.id_kelas
                JOIN mata_kuliah mk ON mk.id_mk = k.id_mk
                LEFT JOIN program_studi ps ON ps.id_prodi = mk.id_prodi
                JOIN ruang r ON r.id_ruang = jk.id_ruang
                WHERE jk.id_versi = %s AND jk.id_kelas IN ({ph})
                ORDER BY FIELD(jk.hari, 'Senin','Selasa','Rabu','Kamis','Jumat'), jk.jam_mulai;
                """,
                (int(ver["id_versi"]), *kelas_ids),
            )
            rows = cursor.fetchall()
            lect_map = _lecturers_for(cursor, kelas_ids)

            jadwal_ids = [int(r["id_jadwal"]) for r in rows]
            replacements: Dict[Tuple[int, int], Dict[str, Any]] = {}
            if jadwal_ids:
                ph2 = ",".join(["%s"] * len(jadwal_ids))
                cursor.execute(
                    f"""
                    SELECT pk.*, r.kode_ruang, r.gedung, r.lantai
                    FROM pertemuan_kuliah pk
                    JOIN ruang r ON r.id_ruang = pk.id_ruang_aktual
                    WHERE pk.id_jadwal IN ({ph2});
                    """,
                    tuple(jadwal_ids),
                )
                for p in cursor.fetchall():
                    replacements[(int(p["id_jadwal"]), int(p["pertemuan_ke"]))] = p
    finally:
        conn.close()

    classes: List[Dict[str, Any]] = []
    for r in rows:
        id_jadwal = int(r["id_jadwal"])
        dates = _meeting_dates(r["hari"], tgl_mulai, tgl_selesai)
        lecturers = lect_map.get(int(r["id_kelas"])) or []
        if not lecturers:
            meta = mysql_store._csv_meta_by_key.get((
                (r["kode_mk"] or "").strip(),
                (r["kode_prodi"] or "").strip().upper(),
                int(r["semester_paket"] or 1),
                (r["kode_kelas"] or "").strip(),
            ))
            if meta and meta.get("lecturer_names"):
                lecturers = list(meta["lecturer_names"])

        meetings: List[Dict[str, Any]] = []
        for idx, d in enumerate(dates, start=1):
            rep = replacements.get((id_jadwal, idx))
            if rep:
                eff_date = _to_date(rep["tanggal_pertemuan"])
                meetings.append({
                    "pertemuan_ke": idx,
                    "tanggal_asli": d.isoformat(),
                    "tanggal": eff_date.isoformat(),
                    "hari": HARI[eff_date.weekday()],
                    "jam_mulai": _hhmm(rep["jam_mulai_aktual"]),
                    "jam_selesai": _hhmm(rep["jam_selesai_aktual"]),
                    "id_ruang": int(rep["id_ruang_aktual"]),
                    "kode_ruang": rep["kode_ruang"],
                    "status": rep["status_pertemuan"],
                    "is_pengganti": True,
                    "keterangan": rep.get("keterangan"),
                })
            else:
                meetings.append({
                    "pertemuan_ke": idx,
                    "tanggal_asli": d.isoformat(),
                    "tanggal": d.isoformat(),
                    "hari": HARI[d.weekday()],
                    "jam_mulai": r["jam_mulai"],
                    "jam_selesai": r["jam_selesai"],
                    "id_ruang": int(r["id_ruang"]),
                    "kode_ruang": r["kode_ruang"],
                    "status": "Selesai" if d < today else ("Hari Ini" if d == today else "Terjadwal"),
                    "is_pengganti": False,
                    "keterangan": None,
                })

        # Pertemuan berjalan = pertemuan pertama yang tanggalnya >= hari ini
        upcoming = [m for m in meetings if _to_date(m["tanggal"]) >= today]
        current = upcoming[0]["pertemuan_ke"] if upcoming else (len(meetings) or 1)

        gedung = (r["gedung"] or "").strip()
        classes.append({
            "id_jadwal": id_jadwal,
            "id_kelas": int(r["id_kelas"]),
            "course_code": r["kode_mk"],
            "course_name": r["nama_mk"],
            "class_label": r["kode_kelas"],
            "sks": int(r["sks"] or 2),
            "semester": int(r["semester_paket"] or 1),
            "department": (r["kode_prodi"] or "SI").upper(),
            "day": normalize_day_name(r["hari"]),
            "start_time": r["jam_mulai"],
            "end_time": r["jam_selesai"],
            "room_id": int(r["id_ruang"]),
            "room_code": r["kode_ruang"],
            "building": f"Gedung {gedung}" if len(gedung) <= 2 else gedung,
            "floor": int(r["lantai"] or 1),
            "capacity": int(r["kapasitas"] or 0),
            "enrolled": int(r["peserta"] or 0),
            "lecturers": lecturers,
            "current_meeting": current,
            "total_meetings": len(meetings),
            "meetings": meetings,
        })

    return {
        "published": True,
        "role": peran,
        "user_name": user["nama_lengkap"],
        "semester": semester,
        "today": today.isoformat(),
        "classes": classes,
    }


# ── Ketersediaan ruang pada tanggal tertentu ─────────────────────────────────
def _busy_room_ids(
    cursor,
    tanggal: date,
    jam_mulai: str,
    jam_selesai: str,
    ver: Dict[str, Any],
    exclude: Optional[Tuple[int, int]] = None,
) -> set:
    """Ruang yang terpakai pada tanggal & jam tersebut (jadwal rutin + pertemuan pengganti)."""
    busy: set = set()
    tgl_mulai, tgl_selesai = _to_date(ver["tgl_mulai"]), _to_date(ver["tgl_selesai"])
    hari = HARI[tanggal.weekday()]

    # Pertemuan yang dipindahkan / diganti
    cursor.execute(
        """
        SELECT id_jadwal, pertemuan_ke, id_ruang_aktual, tanggal_pertemuan,
               TIME_FORMAT(jam_mulai_aktual, '%H:%i') AS jm, TIME_FORMAT(jam_selesai_aktual, '%H:%i') AS js
        FROM pertemuan_kuliah;
        """
    )
    moved: set = set()
    for p in cursor.fetchall():
        key = (int(p["id_jadwal"]), int(p["pertemuan_ke"]))
        if exclude and key == exclude:
            continue
        moved.add(key)
        if _to_date(p["tanggal_pertemuan"]) == tanggal and _overlap(p["jm"], p["js"], jam_mulai, jam_selesai):
            busy.add(int(p["id_ruang_aktual"]))

    # Jadwal rutin mingguan pada hari tersebut (kecuali pertemuannya sudah dipindahkan)
    if tgl_mulai <= tanggal <= tgl_selesai and hari in HARI[:5]:
        cursor.execute(
            """
            SELECT id_jadwal, id_ruang, hari,
                   TIME_FORMAT(jam_mulai, '%%H:%%i') AS jm, TIME_FORMAT(jam_selesai, '%%H:%%i') AS js
            FROM jadwal_kuliah WHERE id_versi = %s;
            """,
            (int(ver["id_versi"]),),
        )
        for j in cursor.fetchall():
            if normalize_day_name(j["hari"]) != hari or not _overlap(j["jm"], j["js"], jam_mulai, jam_selesai):
                continue
            dates = _meeting_dates(j["hari"], tgl_mulai, tgl_selesai)
            if tanggal not in dates:
                continue
            k = dates.index(tanggal) + 1
            if (int(j["id_jadwal"]), k) in moved:
                continue  # pertemuan rutin ini sudah dipindahkan, ruang kosong
            busy.add(int(j["id_ruang"]))
    return busy


def _sessions_on_date(
    cursor,
    tanggal: date,
    ver: Dict[str, Any],
    exclude: Optional[Tuple[int, int]] = None,
) -> List[Dict[str, Any]]:
    """Semua pertemuan kelas yang berlangsung pada tanggal tertentu.

    Jadwal rutin pada hari itu (kecuali pertemuannya sudah dipindahkan) ditambah
    pertemuan pengganti yang jatuh pada tanggal itu. `exclude` = (id_jadwal, pertemuan_ke)
    yang sedang dipindahkan sehingga tidak dihitung bentrok dengan dirinya sendiri.
    """
    tgl_mulai, tgl_selesai = _to_date(ver["tgl_mulai"]), _to_date(ver["tgl_selesai"])
    cursor.execute(
        """
        SELECT jk.id_jadwal, jk.id_kelas, jk.hari, jk.id_ruang,
               TIME_FORMAT(jk.jam_mulai, '%%H:%%i') AS jm, TIME_FORMAT(jk.jam_selesai, '%%H:%%i') AS js,
               k.kode_kelas, mk.nama_mk
        FROM jadwal_kuliah jk
        JOIN kelas k ON k.id_kelas = jk.id_kelas
        JOIN mata_kuliah mk ON mk.id_mk = k.id_mk
        WHERE jk.id_versi = %s;
        """,
        (int(ver["id_versi"]),),
    )
    jadwal = {int(j["id_jadwal"]): j for j in cursor.fetchall()}
    cursor.execute(
        """
        SELECT id_jadwal, pertemuan_ke, tanggal_pertemuan, id_ruang_aktual,
               TIME_FORMAT(jam_mulai_aktual, '%H:%i') AS jm, TIME_FORMAT(jam_selesai_aktual, '%H:%i') AS js
        FROM pertemuan_kuliah;
        """
    )
    pengganti = [p for p in cursor.fetchall() if (int(p["id_jadwal"]), int(p["pertemuan_ke"])) != exclude]
    moved = {(int(p["id_jadwal"]), int(p["pertemuan_ke"])) for p in pengganti}
    if exclude:
        moved.add(exclude)

    out: List[Dict[str, Any]] = []
    hari = HARI[tanggal.weekday()]
    if tgl_mulai <= tanggal <= tgl_selesai and hari in HARI[:5]:
        for j in jadwal.values():
            if normalize_day_name(j["hari"]) != hari:
                continue
            dates = _meeting_dates(j["hari"], tgl_mulai, tgl_selesai)
            if tanggal not in dates:
                continue
            k = dates.index(tanggal) + 1
            if (int(j["id_jadwal"]), k) in moved:
                continue
            out.append({**j, "pertemuan_ke": k})
    for p in pengganti:
        if _to_date(p["tanggal_pertemuan"]) != tanggal:
            continue
        j = jadwal.get(int(p["id_jadwal"]))
        if j:
            out.append({
                **j,
                "pertemuan_ke": int(p["pertemuan_ke"]),
                "id_ruang": int(p["id_ruang_aktual"]),
                "jm": p["jm"],
                "js": p["js"],
            })
    return out


def _cek_bentrok_dosen(
    cursor,
    tanggal: date,
    jam_mulai: str,
    jam_selesai: str,
    ver: Dict[str, Any],
    kelas_dosen: set,
    exclude: Tuple[int, int],
) -> None:
    """Tolak bila dosen mengajar kelas lain yang beririsan waktu pada tanggal tersebut."""
    for s in _sessions_on_date(cursor, tanggal, ver, exclude=exclude):
        if int(s["id_kelas"]) in kelas_dosen and _overlap(s["jm"], s["js"], jam_mulai, jam_selesai):
            raise PertemuanError(
                f"Bentrok dengan jadwal mengajar Anda: {s['nama_mk']} ({s['kode_kelas']}) "
                f"{s['jm']}–{s['js']}. Pilih waktu lain."
            )


def _validate_window(tanggal: str, jam_mulai: str, jam_selesai: str) -> date:
    try:
        tgl = _to_date(tanggal)
    except Exception:
        raise PertemuanError("Format tanggal tidak valid (YYYY-MM-DD).")
    if tgl.weekday() > 4:
        raise PertemuanError("Jadwal pengganti hanya bisa pada hari Senin–Jumat.")
    if tgl < date.today():
        raise PertemuanError("Tanggal tidak boleh sebelum hari ini.")
    try:
        mulai, selesai = parse_time_to_minutes(jam_mulai), parse_time_to_minutes(jam_selesai)
    except (TypeError, ValueError, AttributeError):
        raise PertemuanError("Format jam tidak valid (HH:MM).")
    if selesai <= mulai:
        raise PertemuanError("Jam selesai harus lebih akhir dari jam mulai.")
    return tgl


def get_ruang_tersedia(
    tanggal: str,
    jam_mulai: str,
    jam_selesai: str,
    min_kapasitas: int = 0,
    id_jadwal: Optional[int] = None,
    pertemuan_ke: Optional[int] = None,
) -> Dict[str, Any]:
    tgl = _validate_window(tanggal, jam_mulai, jam_selesai)
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            ver = _active_version(cursor)
            if not ver:
                raise PertemuanError("Belum ada versi jadwal aktif.")
            exclude = (int(id_jadwal), int(pertemuan_ke)) if id_jadwal and pertemuan_ke else None
            busy = _busy_room_ids(cursor, tgl, jam_mulai, jam_selesai, ver, exclude)
            cursor.execute(
                "SELECT id_ruang, kode_ruang, nama_ruang, gedung, lantai, kapasitas, ramah_disabilitas "
                "FROM ruang ORDER BY kode_ruang;"
            )
            rooms = cursor.fetchall()
    finally:
        conn.close()

    out = []
    for r in rooms:
        if int(r["id_ruang"]) in busy or int(r["kapasitas"] or 0) < int(min_kapasitas or 0):
            continue
        gedung = (r["gedung"] or "").strip()
        out.append({
            "id_ruang": int(r["id_ruang"]),
            "kode_ruang": r["kode_ruang"],
            "nama_ruang": r.get("nama_ruang") or "",
            "gedung": f"Gedung {gedung}" if len(gedung) <= 2 else gedung,
            "lantai": int(r["lantai"] or 1),
            "kapasitas": int(r["kapasitas"] or 0),
            "ramah_disabilitas": bool(r.get("ramah_disabilitas")),
        })
    out.sort(key=lambda x: (x["kapasitas"], x["kode_ruang"]))
    return {"tanggal": tgl.isoformat(), "hari": HARI[tgl.weekday()], "jam_mulai": jam_mulai, "jam_selesai": jam_selesai, "rooms": out}


# ── Cari ruang kosong per HARI (jadwal rutin mingguan, tanpa tanggal) ────────
def get_ruang_kosong(
    jam_mulai: str,
    jam_selesai: str,
    hari: Optional[str] = None,
    tanggal: Optional[str] = None,
    min_kapasitas: int = 0,
    gedung: Optional[str] = None,
    ramah_disabilitas: bool = False,
) -> Dict[str, Any]:
    """
    Ruang kosong pada rentang jam tertentu.
    - `tanggal` (YYYY-MM-DD): berdasarkan jadwal nyata tanggal itu
      (jadwal rutin dalam rentang semester + pertemuan pengganti, tanpa pertemuan yang dipindahkan).
    - `hari` (Senin-Jumat): berdasarkan jadwal rutin mingguan versi aktif.
    """
    try:
        menit_mulai, menit_selesai = parse_time_to_minutes(jam_mulai), parse_time_to_minutes(jam_selesai)
    except (TypeError, ValueError, AttributeError):
        raise PertemuanError("Format jam tidak valid (HH:MM).")
    if menit_selesai <= menit_mulai:
        raise PertemuanError("Jam selesai harus lebih akhir dari jam mulai.")

    tgl: Optional[date] = None
    if tanggal:
        try:
            tgl = _to_date(tanggal)
        except Exception:
            raise PertemuanError("Format tanggal tidak valid (YYYY-MM-DD).")
        if tgl.weekday() > 4:
            raise PertemuanError("Tanggal harus jatuh pada hari Senin sampai Jumat.")
        if tgl < date.today():
            raise PertemuanError("Pencarian ruang kosong hanya bisa mulai hari ini.")
        hari_norm = HARI[tgl.weekday()]
    else:
        try:
            hari_norm = normalize_day_name(hari or "")
        except ValueError:
            hari_norm = ""
        if hari_norm not in HARI[:5]:
            raise PertemuanError("Hari harus Senin sampai Jumat.")
    gedung_code = (gedung or "").strip()
    if gedung_code.lower().startswith("gedung "):
        gedung_code = gedung_code[7:].strip()
    if gedung_code.lower() == "semua":
        gedung_code = ""

    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            ver = _active_version(cursor)
            busy: set = set()
            if ver and tgl is not None:
                busy = _busy_room_ids(cursor, tgl, jam_mulai, jam_selesai, ver)
            elif ver:
                cursor.execute(
                    """
                    SELECT jk.id_ruang, jk.hari,
                           TIME_FORMAT(jk.jam_mulai, '%%H:%%i') AS jm, TIME_FORMAT(jk.jam_selesai, '%%H:%%i') AS js
                    FROM jadwal_kuliah jk
                    WHERE jk.id_versi = %s;
                    """,
                    (int(ver["id_versi"]),),
                )
                for j in cursor.fetchall():
                    if normalize_day_name(j["hari"]) == hari_norm and _overlap(j["jm"], j["js"], jam_mulai, jam_selesai):
                        busy.add(int(j["id_ruang"]))
            cursor.execute(
                """
                SELECT id_ruang, kode_ruang, nama_ruang, gedung, lantai, kapasitas, ramah_disabilitas
                FROM ruang ORDER BY gedung, lantai, kode_ruang;
                """
            )
            rooms = cursor.fetchall()
    finally:
        conn.close()

    free: List[Dict[str, Any]] = []
    total_cocok = 0
    for r in rooms:
        g = (r["gedung"] or "").strip()
        if gedung_code and g.lower() != gedung_code.lower():
            continue
        if int(r["kapasitas"] or 0) < int(min_kapasitas or 0):
            continue
        if ramah_disabilitas and not r["ramah_disabilitas"]:
            continue
        total_cocok += 1
        if int(r["id_ruang"]) in busy:
            continue
        free.append({
            "id_ruang": int(r["id_ruang"]),
            "kode_ruang": r["kode_ruang"],
            "nama_ruang": r["nama_ruang"],
            "gedung": f"Gedung {g}" if len(g) <= 2 else g,
            "lantai": int(r["lantai"] or 1),
            "kapasitas": int(r["kapasitas"] or 0),
            "ramah_disabilitas": bool(r["ramah_disabilitas"]),
        })
    free.sort(key=lambda x: (x["kapasitas"], x["kode_ruang"]))
    return {
        "tanggal": tgl.isoformat() if tgl else None,
        "hari": hari_norm,
        "jam_mulai": jam_mulai,
        "jam_selesai": jam_selesai,
        "id_versi": int(ver["id_versi"]) if ver else None,
        "total_ruang_sesuai_kriteria": total_cocok,
        "rooms": free,
    }


# ── Simpan jadwal pengganti ke pertemuan_kuliah ──────────────────────────────
def simpan_pengganti(payload: Dict[str, Any]) -> Dict[str, Any]:
    email = (payload.get("email") or "").strip()
    id_jadwal = int(payload["id_jadwal"])
    pertemuan_ke = int(payload["pertemuan_ke"])
    jam_mulai = str(payload["jam_mulai"])[:5]
    jam_selesai = str(payload["jam_selesai"])[:5]
    id_ruang = int(payload["id_ruang"])
    tgl = _validate_window(str(payload["tanggal"]), jam_mulai, jam_selesai)
    if parse_time_to_minutes(jam_mulai) < JAM_KULIAH_MULAI or parse_time_to_minutes(jam_selesai) > JAM_KULIAH_SELESAI:
        raise PertemuanError("Jadwal pengganti harus berada dalam jam kuliah 07:30–17:40.")
    if parse_time_to_minutes(jam_mulai) < ISHOMA_SELESAI and parse_time_to_minutes(jam_selesai) > ISHOMA_MULAI:
        raise PertemuanError("Jadwal pengganti tidak boleh melewati waktu ishoma (12:30–13:30).")
    catatan = (payload.get("keterangan") or "").strip()

    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            user = _get_user(cursor, email)
            peran, kelas_ids = _kelas_ids_for_user(cursor, user)
            # Jadwal pengganti hanya dapat diubah oleh dosen pengampu (tanpa persetujuan)
            if peran != "dosen":
                raise PertemuanError("Hanya dosen pengampu yang dapat mengubah jadwal pengganti.")
            ver = _active_version(cursor)
            if not ver:
                raise PertemuanError("Belum ada versi jadwal aktif.")

            cursor.execute(
                """
                SELECT jk.id_jadwal, jk.id_kelas, jk.hari, r.kode_ruang,
                       TIME_FORMAT(jk.jam_mulai, '%%H:%%i') AS jm, TIME_FORMAT(jk.jam_selesai, '%%H:%%i') AS js,
                       k.kode_kelas
                FROM jadwal_kuliah jk
                JOIN ruang r ON r.id_ruang = jk.id_ruang
                JOIN kelas k ON k.id_kelas = jk.id_kelas
                JOIN mata_kuliah mk ON mk.id_mk = k.id_mk
                WHERE jk.id_jadwal = %s AND jk.id_versi = %s LIMIT 1;
                """,
                (id_jadwal, int(ver["id_versi"])),
            )
            jad = cursor.fetchone()
            if not jad:
                raise PertemuanError("Jadwal kelas tidak ditemukan pada versi jadwal aktif.")
            if int(jad["id_kelas"]) not in kelas_ids:
                raise PertemuanError("Anda bukan dosen pengampu kelas ini.")

            tgl_mulai, tgl_selesai = _to_date(ver["tgl_mulai"]), _to_date(ver["tgl_selesai"])
            dates = _meeting_dates(jad["hari"], tgl_mulai, tgl_selesai)
            if not (1 <= pertemuan_ke <= len(dates)):
                raise PertemuanError(f"Pertemuan ke-{pertemuan_ke} tidak ada (total {len(dates)} pertemuan).")
            if not (tgl_mulai <= tgl <= tgl_selesai):
                raise PertemuanError("Tanggal pengganti harus berada dalam masa semester aktif.")

            busy = _busy_room_ids(cursor, tgl, jam_mulai, jam_selesai, ver, exclude=(id_jadwal, pertemuan_ke))
            if id_ruang in busy:
                raise PertemuanError("Ruang sudah terpakai pada tanggal dan jam tersebut. Pilih ruang atau waktu lain.")

            # Dosen tidak boleh mengajar kelas lain pada tanggal/jam pengganti
            _cek_bentrok_dosen(cursor, tgl, jam_mulai, jam_selesai, ver, set(kelas_ids), (id_jadwal, pertemuan_ke))

            cursor.execute("SELECT kode_ruang FROM ruang WHERE id_ruang = %s;", (id_ruang,))
            ruang_baru = cursor.fetchone()
            if not ruang_baru:
                raise PertemuanError("Ruang tidak ditemukan.")

            asli = dates[pertemuan_ke - 1]
            keterangan = (
                f"Pengganti pertemuan ke-{pertemuan_ke} (semula {normalize_day_name(jad['hari'])}, "
                f"{asli.strftime('%d-%m-%Y')} {jad['jm']}-{jad['js']} di {jad['kode_ruang']})"
            )
            if catatan:
                keterangan += f". Catatan: {catatan}"

            cursor.execute(
                """
                INSERT INTO pertemuan_kuliah
                    (id_jadwal, id_ruang_aktual, id_pemohon_pengganti, pertemuan_ke, tanggal_pertemuan,
                     jam_mulai_aktual, jam_selesai_aktual, status_pertemuan, keterangan)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON DUPLICATE KEY UPDATE
                    id_ruang_aktual = VALUES(id_ruang_aktual),
                    id_pemohon_pengganti = VALUES(id_pemohon_pengganti),
                    tanggal_pertemuan = VALUES(tanggal_pertemuan),
                    jam_mulai_aktual = VALUES(jam_mulai_aktual),
                    jam_selesai_aktual = VALUES(jam_selesai_aktual),
                    status_pertemuan = VALUES(status_pertemuan),
                    keterangan = VALUES(keterangan);
                """,
                (id_jadwal, id_ruang, int(user["id_pengguna"]), pertemuan_ke, tgl.isoformat(),
                 jam_mulai, jam_selesai, STATUS_PENGGANTI, keterangan),
            )
        conn.commit()
    finally:
        conn.close()

    return {
        "message": f"Jadwal pengganti pertemuan ke-{pertemuan_ke} disimpan di ruang {ruang_baru['kode_ruang']} "
                   f"pada {HARI[tgl.weekday()]}, {tgl.strftime('%d-%m-%Y')} {jam_mulai}-{jam_selesai}.",
        "id_jadwal": id_jadwal,
        "pertemuan_ke": pertemuan_ke,
        "tanggal": tgl.isoformat(),
        "kode_ruang": ruang_baru["kode_ruang"],
    }


# ── Batalkan jadwal pengganti (kembali ke jadwal semula) ─────────────────────
def batalkan_pengganti(payload: Dict[str, Any]) -> Dict[str, Any]:
    email = (payload.get("email") or "").strip()
    id_jadwal = int(payload["id_jadwal"])
    pertemuan_ke = int(payload["pertemuan_ke"])

    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            user = _get_user(cursor, email)
            peran, kelas_ids = _kelas_ids_for_user(cursor, user)
            if peran != "dosen":
                raise PertemuanError("Hanya dosen pengampu yang dapat membatalkan jadwal pengganti.")
            ver = _active_version(cursor)
            if not ver:
                raise PertemuanError("Belum ada versi jadwal aktif.")

            cursor.execute(
                """
                SELECT jk.id_jadwal, jk.id_kelas, jk.hari, jk.id_ruang, r.kode_ruang,
                       TIME_FORMAT(jk.jam_mulai, '%%H:%%i') AS jm, TIME_FORMAT(jk.jam_selesai, '%%H:%%i') AS js
                FROM jadwal_kuliah jk JOIN ruang r ON r.id_ruang = jk.id_ruang
                WHERE jk.id_jadwal = %s AND jk.id_versi = %s LIMIT 1;
                """,
                (id_jadwal, int(ver["id_versi"])),
            )
            jad = cursor.fetchone()
            if not jad:
                raise PertemuanError("Jadwal kelas tidak ditemukan pada versi jadwal aktif.")
            if int(jad["id_kelas"]) not in kelas_ids:
                raise PertemuanError("Anda bukan dosen pengampu kelas ini.")

            cursor.execute(
                "SELECT id_pertemuan FROM pertemuan_kuliah WHERE id_jadwal = %s AND pertemuan_ke = %s;",
                (id_jadwal, pertemuan_ke),
            )
            if not cursor.fetchone():
                raise PertemuanError(f"Pertemuan ke-{pertemuan_ke} tidak memiliki jadwal pengganti.")

            tgl_mulai, tgl_selesai = _to_date(ver["tgl_mulai"]), _to_date(ver["tgl_selesai"])
            dates = _meeting_dates(jad["hari"], tgl_mulai, tgl_selesai)
            if not (1 <= pertemuan_ke <= len(dates)):
                raise PertemuanError(f"Pertemuan ke-{pertemuan_ke} tidak ada (total {len(dates)} pertemuan).")
            asli = dates[pertemuan_ke - 1]

            # Jadwal semula yang belum lewat harus masih kosong (ruang & dosen)
            if asli >= date.today():
                key = (id_jadwal, pertemuan_ke)
                for sesi in _sessions_on_date(cursor, asli, ver, exclude=key):
                    if not _overlap(sesi["jm"], sesi["js"], jad["jm"], jad["js"]):
                        continue
                    if int(sesi["id_ruang"]) == int(jad["id_ruang"]):
                        raise PertemuanError(
                            f"Jadwal semula tidak bisa dipulihkan: ruang {jad['kode_ruang']} pada "
                            f"{asli.strftime('%d-%m-%Y')} {jad['jm']}–{jad['js']} sudah dipakai "
                            f"{sesi['nama_mk']} ({sesi['kode_kelas']})."
                        )
                _cek_bentrok_dosen(cursor, asli, jad["jm"], jad["js"], ver, set(kelas_ids), key)

            cursor.execute(
                "DELETE FROM pertemuan_kuliah WHERE id_jadwal = %s AND pertemuan_ke = %s;",
                (id_jadwal, pertemuan_ke),
            )
        conn.commit()
    finally:
        conn.close()

    return {
        "message": f"Jadwal pengganti pertemuan ke-{pertemuan_ke} dibatalkan. Pertemuan kembali ke jadwal semula: "
                   f"{HARI[asli.weekday()]}, {asli.strftime('%d-%m-%Y')} {jad['jm']}-{jad['js']} di {jad['kode_ruang']}.",
        "id_jadwal": id_jadwal,
        "pertemuan_ke": pertemuan_ke,
        "tanggal": asli.isoformat(),
    }


# ── Okupansi ruang per tanggal (jadwal rutin + pertemuan pengganti) ─────────
def get_okupansi_tanggal(tanggal: str) -> Dict[str, Any]:
    """Daftar kelas yang menempati ruang pada tanggal tertentu.

    Jadwal rutin pada hari tersebut ditampilkan dengan nomor pertemuannya, kecuali
    pertemuan itu sudah dipindahkan; pertemuan pengganti pada tanggal tersebut ikut ditampilkan.
    """
    try:
        tgl = _to_date(tanggal)
    except Exception:
        raise PertemuanError("Format tanggal tidak valid (YYYY-MM-DD).")

    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            ver = _active_version(cursor)
            if not ver:
                return {"tanggal": tgl.isoformat(), "hari": HARI[tgl.weekday()], "items": []}
            tgl_mulai, tgl_selesai = _to_date(ver["tgl_mulai"]), _to_date(ver["tgl_selesai"])

            cursor.execute(
                """
                SELECT jk.id_jadwal, jk.id_kelas, jk.hari, jk.id_ruang,
                       TIME_FORMAT(jk.jam_mulai, '%%H:%%i') AS jm, TIME_FORMAT(jk.jam_selesai, '%%H:%%i') AS js,
                       k.kode_kelas, COALESCE(NULLIF(k.jumlah_peserta, 0), k.estimasi_mahasiswa) AS peserta,
                       mk.kode_mk, mk.nama_mk, mk.sks, mk.semester_paket, ps.kode_prodi, r.kode_ruang, r.kapasitas
                FROM jadwal_kuliah jk
                JOIN kelas k ON k.id_kelas = jk.id_kelas
                JOIN mata_kuliah mk ON mk.id_mk = k.id_mk
                LEFT JOIN program_studi ps ON ps.id_prodi = mk.id_prodi
                JOIN ruang r ON r.id_ruang = jk.id_ruang
                WHERE jk.id_versi = %s;
                """,
                (int(ver["id_versi"]),),
            )
            jadwal = {int(j["id_jadwal"]): j for j in cursor.fetchall()}

            cursor.execute(
                """
                SELECT pk.id_jadwal, pk.pertemuan_ke, pk.id_ruang_aktual, pk.tanggal_pertemuan,
                       TIME_FORMAT(pk.jam_mulai_aktual, '%H:%i') AS jm, TIME_FORMAT(pk.jam_selesai_aktual, '%H:%i') AS js,
                       r.kode_ruang
                FROM pertemuan_kuliah pk JOIN ruang r ON r.id_ruang = pk.id_ruang_aktual;
                """
            )
            pengganti = cursor.fetchall()
            lect_map = _lecturers_for(cursor, list({int(j["id_kelas"]) for j in jadwal.values()}))
    finally:
        conn.close()

    moved = {(int(p["id_jadwal"]), int(p["pertemuan_ke"])) for p in pengganti}

    def lecturers_of(j: Dict[str, Any]) -> List[str]:
        names = lect_map.get(int(j["id_kelas"])) or []
        if names:
            return names
        meta = mysql_store._csv_meta_by_key.get((
            (j["kode_mk"] or "").strip(),
            (j["kode_prodi"] or "").strip().upper(),
            int(j["semester_paket"] or 1),
            (j["kode_kelas"] or "").strip(),
        ))
        return list(meta.get("lecturer_names") or []) if meta else []

    def item(j: Dict[str, Any], k: int, id_ruang: int, kode_ruang: str, jm: str, js: str, is_pengganti: bool, asli: date) -> Dict[str, Any]:
        return {
            "id_jadwal": int(j["id_jadwal"]),
            "pertemuan_ke": k,
            "tanggal_asli": asli.isoformat(),
            "is_pengganti": is_pengganti,
            "id_ruang": id_ruang,
            "kode_ruang": kode_ruang,
            "jam_mulai": jm,
            "jam_selesai": js,
            "course_code": j["kode_mk"],
            "course_name": j["nama_mk"],
            "class_label": j["kode_kelas"],
            "department": (j["kode_prodi"] or "SI").upper(),
            "enrolled": int(j["peserta"] or 0),
            "sks": int(j["sks"] or 2),
            "lecturers": lecturers_of(j),
        }

    items: List[Dict[str, Any]] = []
    hari = HARI[tgl.weekday()]
    if tgl_mulai <= tgl <= tgl_selesai and hari in HARI[:5]:
        for j in jadwal.values():
            if normalize_day_name(j["hari"]) != hari:
                continue
            dates = _meeting_dates(j["hari"], tgl_mulai, tgl_selesai)
            if tgl not in dates:
                continue
            k = dates.index(tgl) + 1
            if (int(j["id_jadwal"]), k) in moved:
                continue
            items.append(item(j, k, int(j["id_ruang"]), j["kode_ruang"], j["jm"], j["js"], False, tgl))

    for p in pengganti:
        if _to_date(p["tanggal_pertemuan"]) != tgl:
            continue
        j = jadwal.get(int(p["id_jadwal"]))
        if not j:
            continue
        dates = _meeting_dates(j["hari"], tgl_mulai, tgl_selesai)
        k = int(p["pertemuan_ke"])
        asli = dates[k - 1] if 1 <= k <= len(dates) else tgl
        items.append(item(j, k, int(p["id_ruang_aktual"]), p["kode_ruang"], p["jm"], p["js"], True, asli))

    return {"tanggal": tgl.isoformat(), "hari": hari, "items": items}
