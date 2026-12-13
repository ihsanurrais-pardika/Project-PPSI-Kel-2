"""
Entry Point Tunggal FastAPI Backend SIPRAMA FTI UNAND.
Menggabungkan seluruh router modular (Auth, Courses/Classes, Departemen,
Rooms/Slots, CP-SAT Schedule + Approval Wadek I, Validasi Konflik, & Pertemuan).
"""

import os
import sys

from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

# Pastikan direktori backend ada dalam path bila file dieksekusi langsung
backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)


from app.auth.service import get_session_user, require_roles  # noqa: E402
from app.ga_api import router as ga_router
from app.dependencies import get_store  # noqa: E402,F401
from app.routes import (  # noqa: E402
    aktivitas,
    auth,
    courses,
    departemen,
    health,
    pertemuan,
    rooms,
    schedule,
    validation,
)

app = FastAPI(
    title="SIPRAMA FTI UNAND - Unified API & CP-SAT Engine",
    description="Backend API Terpadu SIPRAMA FTI UNAND (MySQL + Google OR-Tools CP-SAT)",
    version="2.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
    max_age=7200,
)


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    """Mengembalikan JSON 500 dengan header CORS agar UI menampilkan pesan error asli."""
    msg = str(exc)
    if "Unknown column" in msg:
        detail = (
            f"Skema database MySQL belum mutakhir ({msg}). "
            "Jalankan 'npx prisma migrate deploy' pada folder root proyek lalu restart backend."
        )
    else:
        detail = f"Kesalahan server internal: {msg}"

    origin = request.headers.get("origin") or "*"
    return JSONResponse(
        status_code=500,
        content={"detail": detail},
        headers={
            "Access-Control-Allow-Origin": origin,
            "Access-Control-Allow-Credentials": "true",
        },
    )

# Tanpa login: hanya info status API dan login/logout.
app.include_router(health.router)
app.include_router(auth.router)

# Selain itu wajib login (401). Pembatasan peran (403) diatur di tiap endpoint.
wajib_login = [Depends(get_session_user)]
app.include_router(courses.router, dependencies=wajib_login)
app.include_router(departemen.router, dependencies=wajib_login)
app.include_router(rooms.router, dependencies=wajib_login)
app.include_router(schedule.router, dependencies=wajib_login)
app.include_router(validation.router, dependencies=wajib_login)
app.include_router(pertemuan.router, dependencies=wajib_login)
app.include_router(aktivitas.router, dependencies=wajib_login)
app.include_router(ga_router, dependencies=[Depends(require_roles("admin"))])


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("app.main:app", host="127.0.0.1", port=8000, reload=True, app_dir=backend_dir)
