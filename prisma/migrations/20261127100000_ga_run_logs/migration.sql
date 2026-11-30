ALTER TABLE `konfigurasi_algoritma`
    ADD COLUMN `parameter_lengkap` JSON NULL;

ALTER TABLE `proses_optimasi`
    ADD COLUMN `seed_random` INTEGER NULL,
    ADD COLUMN `penalti_sebelum_detail` JSON NULL,
    ADD COLUMN `penalti_sesudah_detail` JSON NULL,
    ADD COLUMN `laporan_lengkap` JSON NULL,
    ADD COLUMN `durasi_detik` DOUBLE NULL,
    ADD COLUMN `pesan_error` TEXT NULL;
