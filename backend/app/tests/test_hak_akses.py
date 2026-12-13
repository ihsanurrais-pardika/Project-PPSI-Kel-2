"""
Uji hak akses seluruh endpoint (NF-05 & F-19):
- tanpa login ditolak 401,
- peran yang tidak berwenang ditolak 403,
- akun departemen tidak dapat mengubah data departemen lain,
- peran dan email yang dikirim klien tidak dipercaya.
"""

import os
import sys

import pytest
from fastapi.testclient import TestClient

backend_dir = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from app import pertemuan_service  # noqa: E402
from app.db.memory_store import data_store  # noqa: E402
from app.dependencies import get_store  # noqa: E402
from app.main import app  # noqa: E402
from app.tests.klien_peran import KlienPeran  # noqa: E402

SEMUA_PERAN = ("admin", "wadek1", "departemen_si", "departemen_if", "departemen_tk", "dosen", "mahasiswa")
DEPARTEMEN = ("departemen_si", "departemen_if", "departemen_tk")
TANPA_LOGIN = {
    ("GET", "/"),
    ("GET", "/api/health"),
    ("POST", "/api/auth/login"),
    ("POST", "/api/login"),
    ("POST", "/api/auth/logout"),
    ("POST", "/api/logout"),
}

ADMIN = ("admin",)
KELAS = ("admin", *DEPARTEMEN)
KEBUTUHAN = ("admin", "wadek1", *DEPARTEMEN)
MATRIKS = {
    ("POST", "/api/rooms"): ADMIN,
    ("PUT", "/api/rooms/{room_id}"): ADMIN,
    ("DELETE", "/api/rooms/{room_id}"): ADMIN,
    ("POST", "/api/classes"): KELAS,
    ("PUT", "/api/classes/{class_id}"): KELAS,
    ("DELETE", "/api/classes/{class_id}"): KELAS,
    ("POST", "/api/classes/{class_id}/cancel"): KELAS,
    ("POST", "/api/classes/{class_id}/restore"): KELAS,
    ("POST", "/api/classes/reset-csv"): ADMIN,
    ("POST", "/api/departemen/offerings"): KELAS,
    ("POST", "/api/departemen/offerings/{course_code}/adjust-rombels"): KELAS,
    ("POST", "/api/departemen/submit"): KELAS,
    ("GET", "/api/departemen/logs"): KEBUTUHAN,
    ("GET", "/api/departemen/status"): KEBUTUHAN,
    ("POST", "/api/schedule/generate"): ADMIN,
    ("POST", "/api/schedule/submit-wadek"): ADMIN,
    ("POST", "/api/schedule/wadek-decision"): ("wadek1",),
    ("POST", "/api/schedule/publish"): ADMIN,
    ("POST", "/api/schedule/items"): ADMIN,
    ("PUT", "/api/schedule/items/{jadwal_id}"): ADMIN,
    ("POST", "/api/schedule/swap"): ADMIN,
    ("POST", "/api/schedule/validation/scan"): ("admin", "wadek1"),
    ("POST", "/api/schedule/validation/{conflict_id}/resolve"): ADMIN,
    ("POST", "/api/schedule/validation/auto-fix"): ADMIN,
    ("GET", "/api/audit-logs"): ("admin", "wadek1"),
    ("GET", "/api/pertemuan/jadwal-saya"): ("dosen", "mahasiswa"),
    ("POST", "/api/pertemuan/pengganti"): ("dosen",),
    ("POST", "/api/pertemuan/pengganti/batal"): ("dosen",),
    ("GET", "/api/ga/params"): ADMIN,
    ("PUT", "/api/ga/params"): ADMIN,
    ("POST", "/api/ga/optimize"): ADMIN,
    ("GET", "/api/ga/runs"): ADMIN,
    ("GET", "/api/ga/runs/{run_id}"): ADMIN,
    ("GET", "/api/ga/runs/{run_id}/report"): ADMIN,
    ("POST", "/api/ga/runs/{run_id}/cancel"): ADMIN,
    ("POST", "/api/ga/runs/{run_id}/apply"): ADMIN,
    # Setiap peran mencatat aktivitasnya sendiri; pelaku diambil dari sesi
    ("POST", "/api/activity-logs"): SEMUA_PERAN,
}

ISI = {
    "/api/schedule/wadek-decision": {"approved": True},
    "/api/schedule/swap": {"jadwal_id_a": "1", "jadwal_id_b": "2"},
    "/api/classes/{class_id}/cancel": {"reason": "uji hak akses"},
    "/api/departemen/submit": {"department": "SI"},
    "/api/departemen/offerings/{course_code}/adjust-rombels": {"target_count": 1},
    "/api/departemen/offerings": {
        "course_code": "DSI99999",
        "name": "Uji",
        "primary_lecturer_name": "Uji",
        "classes": [{"class_label": "A", "enrolled_count": 10}],
    },
    "/api/pertemuan/pengganti": {
        "id_jadwal": 1,
        "pertemuan_ke": 1,
        "tanggal": "2026-09-01",
        "jam_mulai": "07:30",
        "jam_selesai": "09:10",
        "id_ruang": 1,
    },
    "/api/pertemuan/pengganti/batal": {"id_jadwal": 1, "pertemuan_ke": 1},
}


def _rute():
    for path, operasi in app.openapi()["paths"].items():
        for method in operasi:
            yield method.upper(), path


def _url(path: str) -> str:
    for nama in ("room_id", "class_id", "course_code", "jadwal_id", "conflict_id", "run_id", "version_id"):
        path = path.replace("{" + nama + "}", "1")
    return path


def _isi(method: str, path: str) -> dict:
    return {} if method in ("GET", "DELETE") else {"json": ISI.get(path, {})}


@pytest.fixture(autouse=True)
def _store_memori():
    sebelumnya = app.dependency_overrides.get(get_store)
    app.dependency_overrides[get_store] = lambda: data_store
    data_store.reset_to_csv()
    yield
    data_store.reset_to_csv()
    if sebelumnya is None:
        app.dependency_overrides.pop(get_store, None)
    else:
        app.dependency_overrides[get_store] = sebelumnya


def test_semua_endpoint_wajib_login():
    anonim = TestClient(app)
    diuji = 0
    for method, path in _rute():
        if (method, path) in TANPA_LOGIN:
            continue
        for headers in ({}, {"Authorization": "Bearer token-palsu"}):
            res = anonim.request(method, _url(path), headers=headers, **_isi(method, path))
            assert res.status_code == 401, f"{method} {path} -> {res.status_code}"
        diuji += 1
    assert diuji >= 50


def test_semua_endpoint_ubah_data_masuk_matriks():
    for method, path in _rute():
        if method != "GET" and (method, path) not in TANPA_LOGIN:
            assert (method, path) in MATRIKS, f"{method} {path} belum punya batasan peran"
    assert set(MATRIKS) <= set(_rute())


@pytest.mark.parametrize("method,path", sorted(MATRIKS))
def test_peran_tidak_berwenang_ditolak(method, path):
    for role in SEMUA_PERAN:
        if role not in MATRIKS[(method, path)]:
            res = KlienPeran(app, role).request(method, _url(path), **_isi(method, path))
            assert res.status_code == 403, f"{role}: {method} {path} -> {res.status_code}"


def test_peran_dan_email_dari_klien_diabaikan(monkeypatch):
    mahasiswa = KlienPeran(app, "mahasiswa")
    res = mahasiswa.post("/api/schedule/wadek-decision", json={"approved": True, "actor_role": "wadek1"})
    assert res.status_code == 403
    assert mahasiswa.get("/api/audit-logs?actor_role=admin").status_code == 403
    assert mahasiswa.get("/api/ga/runs?actor_email=admin@example.test").status_code == 403

    diterima = {}
    monkeypatch.setattr(pertemuan_service, "simpan_pengganti", lambda payload: diterima.update(payload) or {"ok": True})
    dosen = KlienPeran(app, "dosen", email="dosen.a@example.test")
    isi = {**ISI["/api/pertemuan/pengganti"], "email": "dosen.lain@example.test"}
    assert dosen.post("/api/pertemuan/pengganti", json=isi).status_code == 200
    assert diterima["email"] == "dosen.a@example.test"


def test_departemen_hanya_mengubah_data_sendiri():
    kelas = {d: next(c for c in data_store.get_classes(department=d)) for d in ("SI", "IF")}
    si = KlienPeran(app, "departemen_si")
    milik, asing = f"/api/classes/{kelas['SI'].id}", f"/api/classes/{kelas['IF'].id}"

    assert si.put(asing, json={"enrolled_count": 11}).status_code == 403
    assert si.post(f"{asing}/cancel", json={"reason": "uji hak akses"}).status_code == 403
    assert si.post(f"{asing}/restore", json={}).status_code == 403
    assert si.delete(asing).status_code == 403
    assert si.post("/api/classes", json=kelas["IF"].model_dump()).status_code == 403
    assert si.post("/api/departemen/submit", json={"department": "IF"}).status_code == 403
    assert (
        si.post(
            f"/api/departemen/offerings/{kelas['IF'].course_code}/adjust-rombels", json={"target_count": 1}
        ).status_code
        == 403
    )
    # Mengaku SI tetapi menimpa kelas milik IF
    res = si.post(
        "/api/departemen/offerings",
        json={
            "course_code": kelas["IF"].course_code,
            "name": "Uji",
            "department": "SI",
            "primary_lecturer_name": "Uji",
            "update_existing": True,
            "classes": [{"class_label": kelas["IF"].class_label, "enrolled_count": 10}],
        },
    )
    assert res.status_code == 403
    assert data_store.get_class(kelas["IF"].id) == kelas["IF"]

    res = si.put(milik, json={"enrolled_count": 33})
    assert res.status_code == 200 and res.json()["enrolled_count"] == 33
    assert KlienPeran(app, "admin").put(asing, json={"enrolled_count": 22}).status_code == 200


def test_semua_peran_dapat_membaca_data_umum():
    for role in SEMUA_PERAN:
        klien = KlienPeran(app, role)
        for path in (
            "/api/classes",
            "/api/courses",
            "/api/lecturers",
            "/api/rooms",
            "/api/semester/active",
            "/api/schedule/latest",
            "/api/schedule/validation",
        ):
            assert klien.get(path).status_code == 200, f"{role}: {path}"


def test_log_aktivitas_pelaku_dari_sesi():
    isi = {
        "category": "Admin",
        "activity": "Uji log",
        "description": "Catatan uji",
        "actor_email": "admin@example.test",
        "actor_role": "admin",
    }
    si = KlienPeran(app, "departemen_si", email="kadep.si@example.test")
    res = si.post("/api/activity-logs", json=isi)
    assert res.status_code == 201
    assert res.json()["actor_email"] == "kadep.si@example.test"
    assert res.json()["actor_role"] == "departemen_si"

    KlienPeran(app, "dosen", email="dosen.a@example.test").post("/api/activity-logs", json=isi)

    # Peran non-pengelola hanya melihat log miliknya sendiri
    milik_si = si.get("/api/activity-logs").json()["items"]
    assert [lg["actor_email"] for lg in milik_si] == ["kadep.si@example.test"]
    # Admin dan Wakil Dekan I melihat seluruh log, terbaru lebih dulu
    semua = KlienPeran(app, "admin").get("/api/activity-logs").json()["items"]
    assert [lg["actor_email"] for lg in semua] == ["dosen.a@example.test", "kadep.si@example.test"]
    assert KlienPeran(app, "wadek1").get("/api/activity-logs").json()["total"] == 2
