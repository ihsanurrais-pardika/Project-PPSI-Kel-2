/**
 * Cetak jadwal pribadi (dosen / mahasiswa) dengan kop surat FTI Universitas Andalas.
 * Dokumen dibuat di iframe tersembunyi lalu dicetak lewat dialog cetak browser
 * (bisa juga disimpan sebagai PDF dari dialog tersebut).
 */
import type { JadwalSayaKelas } from '../services/api';

export interface CetakJadwalParams {
  peran: 'dosen' | 'mahasiswa';
  nama: string;
  nomorInduk: string;
  departemen: string;
  /** Label semester dari database, mis. "2026/2027 Ganjil" */
  semesterLabel: string | null;
  kelas: JadwalSayaKelas[];
}

const HARI_URUT = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];

const esc = (v: unknown) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const tglPanjang = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

/** "2026/2027 Ganjil" -> "Semester Ganjil Tahun Akademik 2026/2027" */
export const formatSemester = (label: string | null) => {
  if (!label) return '';
  const tahun = label.match(/\d{4}\/\d{4}/)?.[0];
  const jenis = label.replace(tahun || '', '').trim();
  return tahun ? `Semester ${jenis || ''} Tahun Akademik ${tahun}`.replace(/\s+/g, ' ') : `Semester ${label}`;
};

function buildHtml(p: CetakJadwalParams): string {
  const isDosen = p.peran === 'dosen';
  const judul = isDosen ? 'JADWAL MENGAJAR DOSEN' : 'JADWAL KULIAH MAHASISWA';
  const semester = formatSemester(p.semesterLabel);
  const logo = `${window.location.origin}/LOGO_FTI_SOSMED-03.png`;

  const kelas = [...p.kelas].sort(
    (a, b) => HARI_URUT.indexOf(a.day) - HARI_URUT.indexOf(b.day) || a.start_time.localeCompare(b.start_time)
  );
  const totalSks = kelas.reduce((n, k) => n + (k.sks || 0), 0);

  const barisJadwal = kelas
    .map(
      (k, i) => `
      <tr>
        <td class="c">${i + 1}</td>
        <td>${esc(k.course_code)}</td>
        <td>${esc(k.course_name)}</td>
        <td class="c">${esc(k.class_label)}</td>
        <td class="c">${k.sks}</td>
        <td>${esc(k.day)}</td>
        <td class="c">${esc(k.start_time)} – ${esc(k.end_time)}</td>
        <td class="c">${esc(k.room_code)}</td>
        <td>${isDosen ? `${k.enrolled} mhs` : esc(k.lecturers.join(', ') || '-')}</td>
      </tr>`
    )
    .join('');

  const pengganti = kelas.flatMap((k) =>
    k.meetings.filter((m) => m.is_pengganti).map((m) => ({ k, m }))
  );
  pengganti.sort((a, b) => a.m.tanggal.localeCompare(b.m.tanggal) || a.m.jam_mulai.localeCompare(b.m.jam_mulai));
  const barisPengganti = pengganti
    .map(
      ({ k, m }, i) => `
      <tr>
        <td class="c">${i + 1}</td>
        <td>${esc(k.course_name)} (${esc(k.class_label)})</td>
        <td class="c">${m.pertemuan_ke}</td>
        <td>${esc(tglPanjang(m.tanggal_asli))}<br/><span class="muted">${esc(k.start_time)}–${esc(k.end_time)} • ${esc(k.room_code)}</span></td>
        <td>${esc(tglPanjang(m.tanggal))}<br/><span class="muted">${esc(m.jam_mulai)}–${esc(m.jam_selesai)} • ${esc(m.kode_ruang)}</span></td>
      </tr>`
    )
    .join('');


  return `<!doctype html>
<html lang="id"><head><meta charset="utf-8" />
<title>${esc(judul)} - ${esc(p.nama)}</title>
<style>
  @page { size: A4 landscape; margin: 14mm 14mm 16mm; }
  * { box-sizing: border-box; }
  body { font-family: "Times New Roman", Times, serif; color: #000; font-size: 11pt; margin: 0; }
  .kop { display: flex; align-items: center; gap: 16px; padding-bottom: 8px; border-bottom: 3px double #000; }
  .kop img { width: 78px; height: 78px; object-fit: contain; }
  .kop .teks { flex: 1; text-align: center; line-height: 1.25; }
  .kop .l1 { font-size: 12pt; }
  .kop .l2 { font-size: 15pt; font-weight: bold; }
  .kop .l3 { font-size: 14pt; font-weight: bold; }
  .kop .l4 { font-size: 10pt; }
  .kop .spacer { width: 78px; }
  h1 { text-align: center; font-size: 13pt; margin: 14px 0 2px; text-decoration: underline; }
  .sub { text-align: center; margin: 0 0 12px; }
  table.id { border-collapse: collapse; margin-bottom: 10px; }
  table.id td { padding: 1px 6px 1px 0; vertical-align: top; }
  table.data { width: 100%; border-collapse: collapse; font-size: 10pt; }
  table.data th, table.data td { border: 1px solid #000; padding: 4px 6px; vertical-align: top; }
  table.data th { background: #e5e7eb; text-align: center; }
  table.data tr { page-break-inside: avoid; }
  .c { text-align: center; }
  .muted { font-size: 9pt; color: #333; }
  h2 { font-size: 11pt; margin: 16px 0 6px; }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
</style></head>
<body>
  <div class="kop">
    <img src="${logo}" alt="Logo FTI" />
    <div class="teks">
      <div class="l1">KEMENTERIAN PENDIDIKAN TINGGI, SAINS, DAN TEKNOLOGI</div>
      <div class="l2">UNIVERSITAS ANDALAS</div>
      <div class="l3">FAKULTAS TEKNOLOGI INFORMASI</div>
      <div class="l4">Kampus Universitas Andalas, Limau Manis, Padang 25163</div>
    </div>
    <div class="spacer"></div>
  </div>

  <h1>${esc(judul)}</h1>
  <p class="sub">${esc(semester)}</p>

  <table class="id">
    <tr><td>Nama</td><td>:</td><td><b>${esc(p.nama)}</b></td></tr>
    <tr><td>${isDosen ? 'NIP/NIDN' : 'NIM'}</td><td>:</td><td>${esc(p.nomorInduk || '-')}</td></tr>
    <tr><td>Departemen</td><td>:</td><td>${esc(p.departemen || '-')}</td></tr>
    <tr><td>Total</td><td>:</td><td>${kelas.length} kelas • ${totalSks} SKS</td></tr>
  </table>

  <table class="data">
    <thead>
      <tr>
        <th style="width:32px">No</th><th>Kode MK</th><th>Mata Kuliah</th><th>Kelas</th><th>SKS</th>
        <th>Hari</th><th>Waktu</th><th>Ruang</th><th>${isDosen ? 'Peserta' : 'Dosen Pengampu'}</th>
      </tr>
    </thead>
    <tbody>
      ${barisJadwal || '<tr><td colspan="9" class="c">Belum ada jadwal.</td></tr>'}
      <tr><td colspan="4" class="c"><b>Total SKS</b></td><td class="c"><b>${totalSks}</b></td><td colspan="4"></td></tr>
    </tbody>
  </table>

  ${
    pengganti.length
      ? `<h2>Jadwal Pengganti</h2>
  <table class="data">
    <thead><tr><th style="width:32px">No</th><th>Mata Kuliah</th><th>Pertemuan</th><th>Jadwal Semula</th><th>Jadwal Pengganti</th></tr></thead>
    <tbody>${barisPengganti}</tbody>
  </table>`
      : ''
  }

</body></html>`;
}

/** Buka dialog cetak untuk jadwal pribadi. */
export function cetakJadwalPribadi(p: CetakJadwalParams): void {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  Object.assign(iframe.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument;
  const win = iframe.contentWindow;
  if (!doc || !win) {
    iframe.remove();
    return;
  }
  doc.open();
  doc.write(buildHtml(p));
  doc.close();

  const cetak = () => {
    win.focus();
    win.print();
    setTimeout(() => iframe.remove(), 1000);
  };
  // Tunggu logo kop termuat agar ikut tercetak
  const img = doc.querySelector('img');
  if (img && !img.complete) {
    img.addEventListener('load', cetak, { once: true });
    img.addEventListener('error', cetak, { once: true });
  } else {
    setTimeout(cetak, 50);
  }
}
