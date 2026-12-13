# Service backup database SIPRAMA (dijalankan terjadwal oleh Railway cron).
# Build context = root repo. Image mysql:9 dipakai agar versi mysqldump sama
# dengan versi server.
FROM mysql:9

RUN microdnf install -y python3.11 python3.11-pip \
    && pip3.11 install --no-cache-dir boto3 \
    && microdnf clean all

WORKDIR /app
COPY backup/backup.py ./

ENTRYPOINT []
CMD ["python3.11", "backup.py"]
