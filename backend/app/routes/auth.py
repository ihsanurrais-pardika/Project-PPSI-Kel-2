"""
Routes Autentikasi Multi-Role Berbasis Database MySQL, Logout, & RBAC.
"""

from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from pydantic import BaseModel

from app.auth.service import (
    authenticate_from_database,
    extract_bearer_token,
    get_session_user,
    revoke_session_token,
)
from app.schemas.requests import LoginRequest

router = APIRouter(tags=["Auth"])


class LogoutRequest(BaseModel):
    token: Optional[str] = None


@router.post("/api/auth/login")
@router.post("/api/login")
def login(req: LoginRequest):
    auth_res = authenticate_from_database(req.identifier, req.password)
    if not auth_res["success"]:
        raise HTTPException(
            status_code=auth_res.get("status_code", status.HTTP_401_UNAUTHORIZED),
            detail=auth_res.get("detail", "Sandi atau NIP/NIM/Email Anda salah."),
        )
    return auth_res


@router.post("/api/auth/logout")
@router.post("/api/logout")
def logout(
    req: Optional[LogoutRequest] = None,
    authorization: Optional[str] = Header(default=None),
):
    token = extract_bearer_token(authorization) or (req.token if req else None)
    revoked = revoke_session_token(token)
    return {
        "success": True,
        "revoked": revoked,
        "message": "Logout berhasil. Sesi pengguna telah diakhiri.",
    }


@router.get("/api/auth/me")
def get_current_user(user: dict = Depends(get_session_user)):
    return {"authenticated": True, "user": user}


@router.get("/api/auth/rbac-check")
def check_rbac_access(
    required_role: Optional[str] = Query(default=None, description="Peran yang dibutuhkan (dipisah koma)"),
    user: dict = Depends(get_session_user),
):
    if required_role:
        allowed = {r.strip().lower() for r in required_role.split(",") if r.strip()}
        user_role = (user.get("role") or "").strip().lower()
        if user_role not in allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Akses ditolak: peran '{user_role}' tidak diizinkan.",
            )
    return {"authorized": True, "role": user.get("role"), "user": user}
