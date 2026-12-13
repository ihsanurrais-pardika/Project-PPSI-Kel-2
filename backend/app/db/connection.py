"""
Manajemen Koneksi Database MySQL Laragon/XAMPP (siprama_db) untuk SIPRAMA FTI UNAND.

Koneksi dipakai ulang melalui pool sederhana agar setiap request tidak perlu membuka
koneksi TCP + handshake MySQL baru. Pemanggil tetap memakai pola yang sama:

    conn = get_db_connection()
    try:
        ...
    finally:
        conn.close()   # mengembalikan koneksi ke pool (transaksi yang belum di-commit dibatalkan)
"""

import os
import queue
import threading

import pymysql
import pymysql.cursors

from app.core.config import DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME

# Jumlah maksimum koneksi menganggur yang disimpan untuk dipakai ulang.
DB_POOL_SIZE = int(os.environ.get("DB_POOL_SIZE", 20))

_idle: "queue.LifoQueue[pymysql.connections.Connection]" = queue.LifoQueue(maxsize=DB_POOL_SIZE)

# TLS ke MySQL di mesin yang sama hanya menambah biaya handshake dan enkripsi tanpa manfaat keamanan.
# Untuk server database lain TLS tetap dipakai. Dapat dipaksa lewat DB_SSL=1 (aktif) atau DB_SSL=0 (mati).
_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}
_db_ssl_env = os.environ.get("DB_SSL", "").strip().lower()
if _db_ssl_env in ("1", "true", "yes", "on"):
    DB_SSL_DISABLED = False
elif _db_ssl_env in ("0", "false", "no", "off"):
    DB_SSL_DISABLED = True
else:
    DB_SSL_DISABLED = (DB_HOST or "").strip().lower() in _LOCAL_HOSTS


def _open_raw_connection() -> pymysql.connections.Connection:
    return pymysql.connect(
        host=DB_HOST,
        port=DB_PORT,
        user=DB_USER,
        password=DB_PASSWORD,
        database=DB_NAME,
        charset="utf8mb4",
        cursorclass=pymysql.cursors.DictCursor,
        connect_timeout=5,
        ssl_disabled=DB_SSL_DISABLED,
    )


class PooledConnection:
    """Pembungkus koneksi PyMySQL: close() mengembalikan koneksi ke pool, bukan menutupnya."""

    __slots__ = ("_conn", "_lock")

    def __init__(self, conn: pymysql.connections.Connection):
        self._conn = conn
        self._lock = threading.Lock()

    def __getattr__(self, name):
        conn = object.__getattribute__(self, "_conn")
        if conn is None:
            raise pymysql.err.InterfaceError(0, "Koneksi sudah dikembalikan ke pool.")
        return getattr(conn, name)

    def close(self) -> None:
        with self._lock:
            conn, self._conn = self._conn, None
        if conn is None:
            return
        try:
            # Sama seperti menutup koneksi: perubahan yang belum di-commit dibatalkan dan lock dilepas.
            conn.rollback()
            _idle.put_nowait(conn)
        except Exception:
            try:
                conn.close()
            except Exception:
                pass

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        self.close()

    def __del__(self):
        try:
            self.close()
        except Exception:
            pass


def get_db_connection() -> PooledConnection:
    """Mengambil koneksi PyMySQL ke database siprama_db (dipakai ulang dari pool bila tersedia)."""
    while True:
        try:
            conn = _idle.get_nowait()
        except queue.Empty:
            return PooledConnection(_open_raw_connection())
        try:
            conn.ping(reconnect=False)
            return PooledConnection(conn)
        except Exception:
            # Koneksi menganggur sudah putus (mis. MySQL dimulai ulang / wait_timeout): buang dan coba lagi.
            try:
                conn.close()
            except Exception:
                pass
