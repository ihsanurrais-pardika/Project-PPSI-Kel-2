/**
 * Cetak jadwal dengan kop surat FTI Universitas Andalas:
 * - jadwal mengajar pribadi dosen (`cetakJadwalPribadi`)
 * - jadwal perkuliahan master hasil filter admin (`cetakJadwalMaster`)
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


/** CSS dokumen cetak (A4 lanskap, gaya surat resmi) */
const BASE_CSS = `  @page { size: A4 landscape; margin: 14mm 14mm 16mm; }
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
`;

/** Kop surat FTI Universitas Andalas */
const kopHtml = () => {
  const logo = `${window.location.origin}/LOGO_FTI_SOSMED-03.png`;
  return `  <div class="kop">
    <img src="${logo}" alt="Logo FTI" />
    <div class="teks">
      <div class="l1">KEMENTERIAN PENDIDIKAN TINGGI, SAINS, DAN TEKNOLOGI</div>
      <div class="l2">UNIVERSITAS ANDALAS</div>
      <div class="l3">FAKULTAS TEKNOLOGI INFORMASI</div>
      <div class="l4">Kampus Universitas Andalas, Limau Manis, Padang 25163</div>
    </div>
    <div class="spacer"></div>
  </div>`;
};

function buildHtml(p: CetakJadwalParams): string {
  const isDosen = p.peran === 'dosen';
  const judul = isDosen ? 'JADWAL MENGAJAR DOSEN' : 'JADWAL KULIAH MAHASISWA';
  const semester = formatSemester(p.semesterLabel);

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
${BASE_CSS}</style></head>
<body>
${kopHtml()}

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

/** Cetak dokumen HTML lewat iframe tersembunyi (setelah logo kop termuat). */
function cetakHtml(html: string): void {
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
  doc.write(html);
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

/** Buka dialog cetak untuk jadwal pribadi. */
export function cetakJadwalPribadi(p: CetakJadwalParams): void {
  cetakHtml(buildHtml(p));
}

// ─── Jadwal perkuliahan master (admin) ───────────────────────────────────────

export interface CetakMasterItem {
  courseCode: string;
  courseName: string;
  classLabel: string;
  semester?: number;
  sks: number;
  /** Nama hari, boleh huruf besar (mis. "SENIN") */
  day: string;
  timeStart: string;
  timeEnd: string;
  roomCode: string;
  lecturers: string;
  studentCount?: number;
}

export interface CetakJadwalMasterParams {
  /** Nama departemen, mis. "Sistem Informasi" */
  departemen: string;
  /** Label semester akademik dari database, mis. "2026/2027 Ganjil" */
  semesterLabel: string | null;
  /** Semester paket yang difilter (null = semua semester) */
  semesterPaket: number | null;
  versiLabel: string | null;
  statusLabel: string | null;
  /** Keterangan filter tambahan yang sedang aktif (SKS, hari, pencarian) */
  filterLain: string[];
  items: CetakMasterItem[];
}

const kapital = (h: string) => (h ? h.charAt(0).toUpperCase() + h.slice(1).toLowerCase() : h);

function buildMasterHtml(p: CetakJadwalMasterParams): string {
  const judul = 'JADWAL PERKULIAHAN';
  const semester = formatSemester(p.semesterLabel);
  const items = p.items
    .map((it) => ({ ...it, day: kapital(it.day) }))
    .sort(
      (a, b) =>
        HARI_URUT.indexOf(a.day) - HARI_URUT.indexOf(b.day) ||
        a.timeStart.localeCompare(b.timeStart) ||
        a.roomCode.localeCompare(b.roomCode)
    );
  const totalSks = items.reduce((n, k) => n + (k.sks || 0), 0);
  const dicetak = new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });

  // Baris dikelompokkan per hari
  let no = 0;
  const baris = HARI_URUT.filter((h) => items.some((it) => it.day === h))
    .map((hari) => {
      const isi = items
        .filter((it) => it.day === hari)
        .map(
          (k) => `
      <tr>
        <td class="c">${++no}</td>
        <td class="c">${esc(k.timeStart)} – ${esc(k.timeEnd)}</td>
        <td>${esc(k.courseCode)}</td>
        <td>${esc(k.courseName)}</td>
        <td class="c">${esc(k.classLabel)}</td>
        <td class="c">${k.semester ?? '-'}</td>
        <td class="c">${k.sks}</td>
        <td class="c">${esc(k.roomCode)}</td>
        <td>${esc(k.lecturers || '-')}</td>
        <td class="c">${k.studentCount ? k.studentCount : '-'}</td>
      </tr>`
        )
        .join('');
      return `
      <tr class="hari"><td colspan="10">${esc(hari)}</td></tr>${isi}`;
    })
    .join('');

  const identitas: [string, string][] = [
    ['Departemen', p.departemen || '-'],
    ['Semester', p.semesterPaket ? `Semester ${p.semesterPaket}` : 'Semua semester'],
  ];
  if (p.filterLain.length) identitas.push(['Filter', p.filterLain.join(' • ')]);
  if (p.versiLabel || p.statusLabel) {
    identitas.push(['Versi Jadwal', [p.versiLabel, p.statusLabel].filter(Boolean).join(' • ')]);
  }
  identitas.push(['Total', `${items.length} kelas • ${totalSks} SKS`]);
  identitas.push(['Tanggal Cetak', dicetak]);

  return `<!doctype html>
<html lang="id"><head><meta charset="utf-8" />
<title>${esc(judul)} - ${esc(p.departemen)}</title>
<style>${BASE_CSS}
  table.data tr.hari td { background: #f3f4f6; font-weight: bold; }
</style></head>
<body>
${kopHtml()}

  <h1>${esc(judul)}</h1>
  <p class="sub">${esc(semester)}</p>

  <table class="id">
    ${identitas.map(([k, v]) => `<tr><td>${esc(k)}</td><td>:</td><td>${esc(v)}</td></tr>`).join('\n    ')}
  </table>

  <table class="data">
    <thead>
      <tr>
        <th style="width:32px">No</th><th>Waktu</th><th>Kode MK</th><th>Mata Kuliah</th><th>Kelas</th>
        <th>Smt</th><th>SKS</th><th>Ruang</th><th>Dosen Pengampu</th><th>Peserta</th>
      </tr>
    </thead>
    <tbody>
      ${baris || '<tr><td colspan="10" class="c">Tidak ada jadwal sesuai filter.</td></tr>'}
      <tr><td colspan="6" class="c"><b>Total SKS</b></td><td class="c"><b>${totalSks}</b></td><td colspan="3"></td></tr>
    </tbody>
  </table>
</body></html>`;
}

/** Buka dialog cetak untuk jadwal perkuliahan master (sesuai filter yang tampil). */
export function cetakJadwalMaster(p: CetakJadwalMasterParams): void {
  cetakHtml(buildMasterHtml(p));
}
