-- Hapus kolom ruang.id_prodi_pengelola (tidak pernah diisi; semua ruang adalah ruang bersama FTI).
-- DropForeignKey
ALTER TABLE `ruang` DROP FOREIGN KEY `ruang_id_prodi_pengelola_fkey`;

-- DropIndex
DROP INDEX `ruang_id_prodi_pengelola_idx` ON `ruang`;

-- AlterTable
ALTER TABLE `ruang` DROP COLUMN `id_prodi_pengelola`;
