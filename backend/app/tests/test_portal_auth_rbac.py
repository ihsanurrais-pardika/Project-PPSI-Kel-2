"""
Unit & Integration Tests untuk:
1. Autentikasi Login/Logout & RBAC (401 Unauthorized / 403 Forbidden)
2. Endpoint Portal Jadwal Resmi (hanya tampil setelah disetujui WD1 & dipublikasikan)
3. Endpoint Navigasi Ruang untuk Portal
4. Riwayat Keputusan WD1 & Audit Log Terpusat
"""

import os
import sys
from fastapi.testclient import TestClient

backend_dir = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from app.auth.service import ACTIVE_SESSIONS, issue_session_token
from app.db.memory_store import data_store
from app.main import app, get_store
from app.pertemuan_service import _kelas_ids_for_user

app.dependency_overrides[get_store] = lambda: data_store
client = TestClient(app)


def test_student_schedule_uses_all_scheduled_classes_in_its_department():
    class Cursor:
        def __init__(self):
            self.queries = []

        def execute(self, query, params):
            self.queries.append((query, params))

        def fetchone(self):
            return {"id_mahasiswa": 1, "id_prodi": 3, "tahun_masuk": 2024}

        def fetchall(self):
            return [{"id_kelas": 21}, {"id_kelas": 22}]

    cursor = Cursor()
    role, class_ids = _kelas_ids_for_user(
        cursor,
        {"id_pengguna": 7},
        id_versi=12,
    )

    assert role == "mahasiswa"
    assert class_ids == [21, 22]
    query, params = cursor.queries[-1]
    assert params == (12, 3)
    assert "jk.id_versi = %s AND mk.id_prodi = %s" in query
    assert "target_angkatan" not in query


class TestAuthLogoutAndRBAC:
    def setup_method(self):
        ACTIVE_SESSIONS.clear()

    def test_unauthenticated_returns_401(self):
        res_me = client.get("/api/auth/me")
        assert res_me.status_code == 401

        res_rbac = client.get("/api/auth/rbac-check?required_role=admin")
        assert res_rbac.status_code == 401

        res_personal_schedule = client.get("/api/pertemuan/jadwal-saya?email=mahasiswa.if@gmail.com")
        assert res_personal_schedule.status_code == 401

    def test_session_issue_rbac_and_logout_401_403(self):
        # 1. Terbitkan sesi untuk mahasiswa
        mhs_token = issue_session_token({
            "id": "usr-7",
            "name": "Ihsan",
            "email": "ihsan@gmail.com",
            "role": "mahasiswa",
        })
        res_me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {mhs_token}"})
        assert res_me.status_code == 200
        assert res_me.json()["user"]["role"] == "mahasiswa"

        # 2. Mahasiswa mengakses endpoint admin -> 403 Forbidden
        res_forbidden = client.get(
            "/api/auth/rbac-check?required_role=admin,wadek1",
            headers={"Authorization": f"Bearer {mhs_token}"},
        )
        assert res_forbidden.status_code == 403

        # 3. Mahasiswa mengakses endpoint mahasiswa -> 200 OK
        res_allowed = client.get(
            "/api/auth/rbac-check?required_role=mahasiswa",
            headers={"Authorization": f"Bearer {mhs_token}"},
        )
        assert res_allowed.status_code == 200
        assert res_allowed.json()["authorized"] is True

        # 4. Logout mencabut token -> akses berikutnya harus 401
        res_logout = client.post("/api/auth/logout", headers={"Authorization": f"Bearer {mhs_token}"})
        assert res_logout.status_code == 200
        assert res_logout.json()["revoked"] is True

        res_after_logout = client.get("/api/auth/me", headers={"Authorization": f"Bearer {mhs_token}"})
        assert res_after_logout.status_code == 401

    def test_student_cannot_override_department_when_listing_classes(self):
        data_store.reset_to_csv()
        token = issue_session_token({
            "id": "usr-if",
            "email": "mahasiswa.if@gmail.com",
            "role": "mahasiswa",
            "departmentCode": "IF",
        })

        response = client.get(
            "/api/classes?department=TK",
            headers={"Authorization": f"Bearer {token}"},
        )

        assert response.status_code == 200
        classes = response.json()
        assert classes
        assert {item["department"] for item in classes} == {"IF"}


class TestPortalNavigationAndAuditLog:
    def setup_method(self):
        data_store.reset_to_csv()

    def test_portal_schedule_only_visible_after_wd1_approval_and_publish(self):
        # 1. Generate draf jadwal
        res_gen = client.post("/api/schedule/generate", json={"max_classes": 10, "max_time_seconds": 10.0})
        assert res_gen.status_code == 200

        # 2. Sebelum disetujui & dipublikasikan, portal harus mengembalikan published=False
        res_portal_before = client.get("/api/portal/schedule")
        assert res_portal_before.status_code == 200
        assert res_portal_before.json()["published"] is False
        assert res_portal_before.json()["items"] == []

        # 3. Ajukan ke WD1 -> Tolak dengan catatan -> Ajukan ulang -> Setujui -> Publikasikan
        res_sub1 = client.post("/api/schedule/submit-wadek", json={"actor_role": "admin"})
        assert res_sub1.status_code == 200
        assert res_sub1.json()["status_versi"] == "MENUNGGU_PERSETUJUAN"

        res_rej = client.post(
            "/api/schedule/wadek-decision",
            json={"approved": False, "note": "Mohon geser jadwal pagi", "actor_role": "wadek1"},
        )
        assert res_rej.status_code == 200
        assert res_rej.json()["status_versi"] == "REVISI"

        res_sub2 = client.post("/api/schedule/submit-wadek", json={"actor_role": "admin"})
        assert res_sub2.status_code == 200

        res_app = client.post(
            "/api/schedule/wadek-decision",
            json={"approved": True, "note": "Sudah sesuai", "actor_role": "wadek1"},
        )
        assert res_app.status_code == 200
        assert res_app.json()["status_versi"] == "DISETUJUI"

        res_pub = client.post("/api/schedule/publish", json={"actor_role": "admin"})
        assert res_pub.status_code == 200
        assert res_pub.json()["status_versi"] == "RESMI"

        # 4. Setelah dipublikasikan, portal mengembalikan jadwal resmi + info navigasi
        res_portal_after = client.get("/api/portal/schedule")
        assert res_portal_after.status_code == 200
        pdata = res_portal_after.json()
        assert pdata["published"] is True
        assert pdata["total"] == 10
        assert "navigation" in pdata["items"][0]
        assert "navigation_summary" in pdata["items"][0]["navigation"]

        # 5. Riwayat keputusan & audit log tercatat
        res_hist = client.get("/api/schedule/approval-history")
        assert res_hist.status_code == 200
        assert len(res_hist.json()["history"]) == 2

        res_audit_forb = client.get("/api/audit-logs?actor_role=mahasiswa")
        assert res_audit_forb.status_code == 403

        res_audit_ok = client.get("/api/audit-logs?actor_role=admin&category=APPROVAL")
        assert res_audit_ok.status_code == 200
        assert res_audit_ok.json()["total"] >= 3

    def test_room_navigation_endpoints(self):
        res_all = client.get("/api/rooms/navigation")
        assert res_all.status_code == 200
        data = res_all.json()
        assert data["total"] == 16
        first_room = data["items"][0]
        assert "building" in first_room
        assert "floor" in first_room
        assert len(first_room["directions"]) >= 2

        res_one = client.get(f"/api/rooms/{first_room['room_id']}/navigation")
        assert res_one.status_code == 200
        assert res_one.json()["room_id"] == first_room["room_id"]

        res_missing = client.get("/api/rooms/RUANG-TIDAK-ADA/navigation")
        assert res_missing.status_code == 404
