ALTER TABLE `konfigurasi_algoritma`
    ADD COLUMN `bobot_gap` DECIMAL(8, 4) NOT NULL DEFAULT 10.0000,
    ADD COLUMN `bobot_preferensi_dosen` DECIMAL(8, 4) NOT NULL DEFAULT 4.0000,
    ADD COLUMN `bobot_sebaran_dosen` DECIMAL(8, 4) NOT NULL DEFAULT 3.0000,
    ADD COLUMN `bobot_pemborosan_ruang` DECIMAL(8, 4) NOT NULL DEFAULT 1.0000;
