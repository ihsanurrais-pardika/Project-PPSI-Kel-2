"""TestClient yang selalu membawa token sesi aktif untuk satu peran."""

from fastapi.testclient import TestClient

from app.auth.service import issue_session_token


class KlienPeran(TestClient):
    def __init__(self, app, role: str, email: str = ""):
        super().__init__(app)
        self._role = role
        self._email = email or f"{role}@example.test"

    def request(self, method, url, **kwargs):
        # Token baru tiap permintaan karena sebagian tes mengosongkan ACTIVE_SESSIONS
        token = issue_session_token({"id": f"usr-{self._role}", "email": self._email, "role": self._role})
        headers = dict(kwargs.pop("headers", None) or {})
        headers.setdefault("Authorization", f"Bearer {token}")
        return super().request(method, url, headers=headers, **kwargs)
