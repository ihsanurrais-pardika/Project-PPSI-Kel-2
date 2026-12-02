-- AlterTable
ALTER TABLE `ruang` ADD COLUMN `ramah_disabilitas` BOOLEAN NOT NULL DEFAULT false;

-- Backfill: sebelumnya status ramah disabilitas diturunkan dari lantai 1,
-- jadi ruang lantai 1 yang sudah ada dianggap ramah disabilitas.
UPDATE `ruang` SET `ramah_disabilitas` = true WHERE `lantai` = 1;
