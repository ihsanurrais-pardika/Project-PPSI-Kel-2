-- CreateTable
CREATE TABLE IF NOT EXISTS `pengaturan_sistem` (
    `id_pengaturan` INTEGER NOT NULL DEFAULT 1,
    `data_pengaturan` JSON NOT NULL,
    `diubah_oleh` VARCHAR(150) NULL,
    `diperbarui_pada` TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),

    PRIMARY KEY (`id_pengaturan`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
