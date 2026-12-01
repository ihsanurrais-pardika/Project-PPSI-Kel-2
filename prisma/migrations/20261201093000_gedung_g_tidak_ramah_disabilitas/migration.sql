-- Gedung G tidak ramah disabilitas (tidak ada akses datar), termasuk ruang di lantai 1.
UPDATE `ruang` SET `ramah_disabilitas` = false WHERE `gedung` = 'G';
