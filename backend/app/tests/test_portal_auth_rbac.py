"""
Unit & Integration Tests untuk:
1. Autentikasi Login/Logout & RBAC (401 Unauthorized / 403 Forbidden)
2. Endpoint Portal Jadwal Resmi (hanya tampil setelah disetujui WD1 & dipublikasikan)
3. Riwayat Keputusan WD1 & Audit Log Terpusat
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
from app.tests.klien_peran import KlienPeran

app.dependency_overrides[get_store] = lambda: data_store
client = TestClient(app)
klien_admin = KlienPeran(app, "admin")
klien_wadek = KlienPeran(app, "wadek1")
klien_mahasiswa = KlienPeran(app, "mahasiswa")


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

    def test_student_sees_all_departments_and_can_filter(self):
        data_store.reset_to_csv()
        token = issue_session_token({
            "id": "usr-if",
            "email": "mahasiswa.if@gmail.com",
            "role": "mahasiswa",
            "departmentCode": "IF",
        })
        headers = {"Authorization": f"Bearer {token}"}

        # Tanpa filter: mahasiswa melihat kelas semua departemen
        all_classes = client.get("/api/classes", headers=headers)
        assert all_classes.status_code == 200
        assert {"SI", "IF", "TK"} <= {item["department"] for item in all_classes.json()}

        # Dengan filter: mahasiswa IF boleh melihat departemen lain (TK)
        tk_classes = client.get("/api/classes?department=TK", headers=headers)
        assert tk_classes.status_code == 200
        assert tk_classes.json()
        assert {item["department"] for item in tk_classes.json()} == {"TK"}


class TestPortalAndAuditLog:
    def setup_method(self):
        data_store.reset_to_csv()

    def test_portal_schedule_only_visible_after_wd1_approval_and_publish(self):
        # 1. Generate draf jadwal
        res_gen = klien_admin.post("/api/schedule/generate", json={"max_classes": 10, "max_time_seconds": 10.0})
        assert res_gen.status_code == 200

        # 2. Sebelum disetujui & dipublikasikan, portal harus mengembalikan published=False
        res_portal_before = klien_mahasiswa.get("/api/portal/schedule")
        assert res_portal_before.status_code == 200
        assert res_portal_before.json()["published"] is False
        assert res_portal_before.json()["items"] == []

        # 3. Ajukan ke WD1 -> Tolak dengan catatan -> Ajukan ulang -> Setujui -> Publikasikan
        res_sub1 = klien_admin.post("/api/schedule/submit-wadek")
        assert res_sub1.status_code == 200
        assert res_sub1.json()["status_versi"] == "MENUNGGU_PERSETUJUAN"

        res_rej = klien_wadek.post(
            "/api/schedule/wadek-decision",
            json={"approved": False, "note": "Mohon geser jadwal pagi"},
        )
        assert res_rej.status_code == 200
        assert res_rej.json()["status_versi"] == "REVISI"

        res_sub2 = klien_admin.post("/api/schedule/submit-wadek")
        assert res_sub2.status_code == 200

        res_app = klien_wadek.post(
            "/api/schedule/wadek-decision",
            json={"approved": True, "note": "Sudah sesuai"},
        )
        assert res_app.status_code == 200
        assert res_app.json()["status_versi"] == "DISETUJUI"

        res_pub = klien_admin.post("/api/schedule/publish")
        assert res_pub.status_code == 200
        assert res_pub.json()["status_versi"] == "RESMI"

        # 4. Setelah dipublikasikan, portal mengembalikan jadwal resmi
        res_portal_after = klien_mahasiswa.get("/api/portal/schedule")
        assert res_portal_after.status_code == 200
        pdata = res_portal_after.json()
        assert pdata["published"] is True
        assert pdata["total"] == 10

        # 5. Riwayat keputusan & audit log tercatat
        res_hist = klien_admin.get("/api/schedule/approval-history")
        assert res_hist.status_code == 200
        assert len(res_hist.json()["history"]) == 2

        res_audit_forb = klien_mahasiswa.get("/api/audit-logs")
        assert res_audit_forb.status_code == 403

        res_audit_ok = klien_admin.get("/api/audit-logs?category=APPROVAL")
        assert res_audit_ok.status_code == 200
        assert res_audit_ok.json()["total"] >= 3


class TestVerifyPassword:
    def test_hanya_hash_bcrypt_yang_diterima(self):
        import bcrypt

        from app.auth.service import verify_password

        hashed = bcrypt.hashpw(b"rahasia123", bcrypt.gensalt(rounds=4)).decode("utf-8")
        assert verify_password("rahasia123", hashed) is True
        assert verify_password("salah", hashed) is False
        # Nilai tersimpan berupa teks biasa tidak boleh diterima walau sama persis
        assert verify_password("rahasia123", "rahasia123") is False
        # Hash rusak atau kosong ditolak tanpa error
        assert verify_password("rahasia123", "$2b$rusak") is False
        assert verify_password("rahasia123", "") is False
