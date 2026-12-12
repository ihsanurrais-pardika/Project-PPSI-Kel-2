# Dockerfile backend SIPRAMA untuk Railway.
# Build context = ROOT repo (bukan folder backend), karena backend butuh
# CSV di root dan Prisma (prisma/, package.json) untuk migrate & seed.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

# Node.js + npm untuk Prisma (migrate deploy / seed), openssl untuk Prisma engine
RUN apt-get update \
    && apt-get install -y --no-install-recommends nodejs npm openssl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Dependency Python
COPY backend/requirements.txt backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt

# Dependency Node (Prisma) di root
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
# prisma.config.ts mewajibkan DATABASE_URL; saat build cukup nilai dummy
# (generate tidak konek ke DB). Saat runtime dipakai DATABASE_URL dari Railway.
RUN npm ci && DATABASE_URL="mysql://build:build@localhost:3306/build" npx prisma generate

# Sisa kode backend + CSV data
COPY backend ./backend
COPY classes_fti_ganjil_2026-v2.csv ./

# Saat start: terapkan migrasi Prisma ke MySQL, lalu jalankan FastAPI
CMD ["sh", "-c", "npx prisma migrate deploy && cd backend && uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
