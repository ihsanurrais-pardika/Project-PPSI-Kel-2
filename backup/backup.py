"""Backup harian database SIPRAMA.

Alur:
1. mysqldump seluruh tabel lewat jaringan privat Railway, lalu dikompres.
2. Uji restore: hasil dump dipulihkan ke database sementara dan jumlah baris
   setiap tabel dibandingkan dengan database asli. Database sementara lalu dihapus.
3. Berkas diunggah ke bucket dan backup lama dihapus.

Pemakaian:
  python backup.py                 membuat backup
  python backup.py daftar          menampilkan backup di bucket
  python backup.py pulihkan NAMA   memulihkan database dari backup di bucket
"""
import gzip
import os
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from urllib.parse import unquote, urlparse

import boto3

WIB = timezone(timedelta(hours=7))
AWALAN = "siprama/"
DB_UJI = "siprama_uji_restore"
SIMPAN = int(os.environ.get("BACKUP_SIMPAN", "14"))


def log(pesan):
    print(f"[BACKUP] {pesan}", flush=True)


def buat_opsi(folder):
    """Menulis kredensial ke berkas sementara supaya tidak tampil di daftar proses."""
    u = urlparse(os.environ["DATABASE_URL"])
    berkas = os.path.join(folder, "my.cnf")
    sandi = unquote(u.password or "").replace("\\", "\\\\").replace('"', '\\"')
    with open(os.open(berkas, os.O_WRONLY | os.O_CREAT, 0o600), "w") as f:
        f.write(
            f'[client]\nhost={u.hostname}\nport={u.port or 3306}\n'
            f'user={unquote(u.username or "root")}\npassword="{sandi}"\n'
        )
    return f"--defaults-extra-file={berkas}", u.path.lstrip("/")


def jalankan(perintah, **kw):
    hasil = subprocess.run(perintah, stderr=subprocess.PIPE, **kw)
    if hasil.returncode != 0:
        raise RuntimeError(f"{perintah[0]} gagal: {hasil.stderr.decode(errors='replace').strip()}")
    return hasil.stdout


def query(opsi, sql, db=None):
    perintah = ["mysql", opsi, "-N", "-B", "-e", sql] + ([db] if db else [])
    return jalankan(perintah, stdout=subprocess.PIPE).decode().strip()


def jumlah_baris(opsi, db):
    tabel = query(opsi, f"SELECT table_name FROM information_schema.tables WHERE table_schema='{db}' AND table_type='BASE TABLE' ORDER BY table_name").split()
    return {t: int(query(opsi, f"SELECT COUNT(*) FROM `{t}`", db)) for t in tabel}


def uji_restore(opsi, db, dump):
    query(opsi, f"DROP DATABASE IF EXISTS `{DB_UJI}`; CREATE DATABASE `{DB_UJI}`")
    try:
        with open(dump, "rb") as f:
            jalankan(["mysql", opsi, DB_UJI], stdin=f)
        asal, hasil = jumlah_baris(opsi, db), jumlah_baris(opsi, DB_UJI)
        if not asal or asal != hasil:
            beda = [t for t in set(asal) | set(hasil) if asal.get(t) != hasil.get(t)]
            raise RuntimeError(f"Uji restore tidak cocok pada tabel: {sorted(beda)}")
        log(f"Uji restore berhasil: {len(hasil)} tabel, {sum(hasil.values())} baris cocok")
    finally:
        query(opsi, f"DROP DATABASE IF EXISTS `{DB_UJI}`")


def bucket():
    s3 = boto3.client(
        "s3",
        endpoint_url=os.environ["S3_ENDPOINT"],
        region_name=os.environ.get("S3_REGION", "auto"),
        aws_access_key_id=os.environ["S3_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["S3_SECRET_ACCESS_KEY"],
    )
    return s3, os.environ["S3_BUCKET"]


def daftar(s3, nama):
    isi = []
    for hal in s3.get_paginator("list_objects_v2").paginate(Bucket=nama, Prefix=AWALAN):
        isi += hal.get("Contents", [])
    return sorted(isi, key=lambda o: o["Key"])


def backup():
    with tempfile.TemporaryDirectory() as folder:
        opsi, db = buat_opsi(folder)
        sql = os.path.join(folder, "dump.sql")
        log("Membuat dump database")
        with open(sql, "wb") as f:
            jalankan(["mysqldump", opsi, "--single-transaction", "--no-tablespaces", "--routines", "--triggers", db], stdout=f)
        uji_restore(opsi, db, sql)

        s3, nama = bucket()
        kunci = f"{AWALAN}siprama_{datetime.now(WIB):%Y-%m-%d_%H%M%S}.sql.gz"
        with open(sql, "rb") as f:
            data = gzip.compress(f.read())
        s3.put_object(Bucket=nama, Key=kunci, Body=data, ContentType="application/gzip")
        ukuran = s3.head_object(Bucket=nama, Key=kunci)["ContentLength"]
        if ukuran != len(data):
            raise RuntimeError("Ukuran berkas di bucket tidak sama dengan hasil dump")
        log(f"Tersimpan: {kunci} ({ukuran / 1024:.1f} KB)")

        semua = daftar(s3, nama)
        for lama in semua[: max(0, len(semua) - SIMPAN)]:
            s3.delete_object(Bucket=nama, Key=lama["Key"])
            log(f"Backup lama dihapus: {lama['Key']}")
        log(f"Selesai. Jumlah backup tersimpan: {min(len(semua), SIMPAN)} dari maksimal {SIMPAN}")


def pulihkan(kunci):
    s3, nama = bucket()
    kunci = kunci if kunci.startswith(AWALAN) else AWALAN + kunci
    with tempfile.TemporaryDirectory() as folder:
        opsi, db = buat_opsi(folder)
        data = gzip.decompress(s3.get_object(Bucket=nama, Key=kunci)["Body"].read())
        sql = os.path.join(folder, "pulih.sql")
        with open(sql, "wb") as f:
            f.write(data)
        with open(sql, "rb") as f:
            jalankan(["mysql", opsi, db], stdin=f)
        log(f"Database dipulihkan dari {kunci}")


if __name__ == "__main__":
    aksi = sys.argv[1] if len(sys.argv) > 1 else "backup"
    try:
        if aksi == "backup":
            backup()
        elif aksi == "daftar":
            for o in daftar(*bucket()):
                log(f"{o['Key']}  {o['Size'] / 1024:.1f} KB")
        elif aksi == "pulihkan" and len(sys.argv) == 3:
            pulihkan(sys.argv[2])
        else:
            sys.exit(__doc__)
    except Exception as e:
        log(f"GAGAL: {e}")
        sys.exit(1)
