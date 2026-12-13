"""
Penyimpanan log aktivitas pengguna di berkas JSON Lines (satu baris = satu log).

Log tidak disimpan di database agar skema database tidak berubah. Berkas berada di sisi
server sehingga log tetap ada walau halaman dimuat ulang atau backend dimulai ulang.
Identitas pelaku selalu diisi dari sesi login oleh lapisan route.
"""

import json
import os
import threading
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional

from app.core.config import BACKEND_DIR

ACTIVITY_LOG_FILE = Path(os.environ.get("ACTIVITY_LOG_FILE") or (BACKEND_DIR / "logs" / "log_aktivitas.jsonl"))

_lock = threading.Lock()


def _read_all() -> List[Dict[str, Any]]:
    if not ACTIVITY_LOG_FILE.exists():
        return []
    items: List[Dict[str, Any]] = []
    with ACTIVITY_LOG_FILE.open("r", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            try:
                items.append(json.loads(line))
            except json.JSONDecodeError:
                continue  # baris rusak (mis. terpotong) dilewati
    return items


def add_activity_log(
    actor_email: str,
    actor_name: str,
    actor_role: str,
    category: str,
    activity: str,
    description: Optional[str] = None,
    status: str = "info",
) -> Dict[str, Any]:
    with _lock:
        ACTIVITY_LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
        now = datetime.now()
        item = {
            "id": f"act-{now.strftime('%Y%m%d%H%M%S%f')}",
            "timestamp": now.isoformat(timespec="seconds"),
            "category": category,
            "activity": activity,
            "description": description or "",
            "status": status,
            "actor_name": actor_name or actor_email,
            "actor_email": actor_email,
            "actor_role": actor_role,
        }
        with ACTIVITY_LOG_FILE.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(item, ensure_ascii=False) + "\n")
    return item


def get_activity_logs(limit: int = 100, actor_email: Optional[str] = None) -> List[Dict[str, Any]]:
    with _lock:
        items = _read_all()
    items.reverse()  # terbaru lebih dulu
    if actor_email:
        target = actor_email.strip().lower()
        items = [it for it in items if (it.get("actor_email") or "").lower() == target]
    return items[: max(1, min(int(limit), 500))]
