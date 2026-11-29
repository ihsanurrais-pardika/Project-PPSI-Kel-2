# Backend API & Solver CP-SAT — SIPRAMA FTI UNAND

**Engine:** FastAPI + PyMySQL (`siprama_db`) + Google OR-Tools CP-SAT  
**Port Default:** `8000` (`http://127.0.0.1:8000`)

---

## 1. Struktur Folder

```text
backend/
├── requirements.txt        # Daftar dependensi Python
├── README.md               # Panduan teknis backend
├── scripts/
│   ├── seed_db.py          # Seeding prodi & akun pengguna MySQL
│   └── run_solver.py       # Simulasi & benchmark CP-SAT via terminal
└── app/
    ├── main.py             # Entry point FastAPI tunggal
    ├── dependencies.py     # Dependency injection (`get_store`)
    ├── core/config.py      # Pembacaan `.env` root & konfigurasi MySQL
    ├── db/                 # Koneksi MySQL (`connection.py`), `mysql_store.py`, & `memory_store.py`
    ├── auth/               # Autentikasi MySQL (`service.py`)
    ├── models/             # Model domain CP-SAT (`domain.py`)
    ├── schemas/            # Pydantic request & DTO schemas
    ├── engine/             # Solver CP-SAT, diagnostik pra-jadwal, & validasi konflik
    ├── routes/             # Endpoint terpisah per domain (`health`, `auth`, `courses`, `rooms`, `schedule`, `validation`)
    └── tests/              # Suite unit & integration test (`pytest`)
```

---

## 2. Instalasi Dependensi

```powershell
pip install -r backend/requirements.txt
```

---

## 3. Menjalankan Server Backend

Masuk ke folder `backend/`, lalu jalankan `uvicorn`:

```powershell
cd backend
uvicorn app.main:app --reload --port 8000
```

Swagger Docs tersedia di `http://127.0.0.1:8000/docs`.

---

## 4. Menjalankan Script CLI & Pengujian

Dari root proyek atau dari dalam `backend/`:

```powershell
# Jalankan unit & API tests
python -m pytest backend/app/tests/ -q

# Seeding akun & prodi awal ke MySQL
python backend/scripts/seed_db.py

# Benchmark / simulasi solver CP-SAT via terminal
python backend/scripts/run_solver.py
```

## 5. Genetic Algorithm (GA)

GA mengoptimasi draf CP-SAT yang tersimpan di database, dengan hard constraint tetap dijaga saat repair. Fitness GA memakai komponen dan rumus objective yang sama dengan CP-SAT: penalti gap rombel, preferensi waktu dosen, sebaran hari mengajar dosen, dan pemborosan kapasitas ruang. Untuk sumber `db`, GA mewarisi bobot aktual dari run pembentuk versi jadwal; bobot default keduanya adalah `10/4/3/1`. Skor hard-constraint GA diprioritaskan terpisah dari objective soft constraint. Parameter dan riwayat run (seed aktual, parameter, penalti sebelum/sesudah, serta status) dicatat ke `konfigurasi_algoritma` dan `proses_optimasi`.

Sebelum pertama kali memakai endpoint GA, terapkan migrasi database dari root proyek:

```powershell
npx prisma migrate deploy
```

Endpoint yang tersedia:

- `GET /api/ga/params` dan `PUT /api/ga/params?actor_email=...`
- `POST /api/ga/optimize` — memulai optimasi secara asynchronous; `params` boleh dihilangkan untuk memakai konfigurasi tersimpan.
- `GET /api/ga/runs?actor_email=...` dan `GET /api/ga/runs/{run_id}?actor_email=...`
- `GET /api/ga/runs/{run_id}/report?actor_email=...` — melihat penalti sebelum/sesudah dan fitness per generasi.
- `POST /api/ga/runs/{run_id}/apply?actor_email=...` — menyimpan hasil sebagai versi jadwal draf baru; tidak menerbitkan jadwal otomatis.

Contoh body untuk memulai optimasi:

```json
{
  "source": "db",
  "actor_email": "admin@kampus.ac.id",
  "params": {
    "population_size": 40,
    "generations": 80,
    "seed": 2024
  }
}
```

Email pemicu harus terdaftar sebagai akun Admin/Superadmin aktif di database.
