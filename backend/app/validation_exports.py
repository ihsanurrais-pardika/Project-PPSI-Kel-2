"""
Generator PDF Berita Acara Pengecekan & Validasi Jadwal Perkuliahan (fpdf2).
Menyusun ringkasan validasi, catatan temuan, dan daftar kelas terjadwal dalam bentuk tabel rapi.
"""

from __future__ import annotations

from collections import Counter
from datetime import datetime
from typing import Any, Dict, List, Optional

from fpdf import FPDF
from fpdf.fonts import FontFace


def _safe_ascii(text: Any) -> str:
    s = str(text or "").strip()
    return (
        s.replace("\u2013", "-")
        .replace("\u2014", "-")
        .replace("\u2022", "*")
        .encode("latin-1", "replace")
        .decode("latin-1")
    )


def build_validation_berita_acara_pdf(
    report: Dict[str, Any],
    schedule_items: Optional[List[Dict[str, Any]]] = None,
) -> bytes:
    pdf = FPDF(orientation="P", unit="mm", format="A4")
    pdf.set_auto_page_break(auto=True, margin=15)
    pdf.set_margins(15, 14, 15)
    pdf.add_page()

    # Kop Surat Resmi FTI UNAND
    pdf.set_font("Helvetica", "B", 10)
    pdf.cell(0, 5, "KEMENTERIAN PENDIDIKAN TINGGI, SAINS, DAN TEKNOLOGI", new_x="LMARGIN", new_y="NEXT", align="C")
    pdf.set_font("Helvetica", "B", 12)
    pdf.cell(0, 6, "UNIVERSITAS ANDALAS", new_x="LMARGIN", new_y="NEXT", align="C")
    pdf.set_font("Helvetica", "B", 11)
    pdf.cell(0, 5, "FAKULTAS TEKNOLOGI INFORMASI", new_x="LMARGIN", new_y="NEXT", align="C")
    pdf.set_font("Helvetica", "", 8.5)
    pdf.cell(
        0,
        4.5,
        "Kampus Universitas Andalas Limau Manis, Padang 25163 | https://fti.unand.ac.id",
        new_x="LMARGIN",
        new_y="NEXT",
        align="C",
    )
    pdf.set_line_width(0.6)
    pdf.line(15, pdf.get_y() + 2, 195, pdf.get_y() + 2)
    pdf.set_line_width(0.2)
    pdf.line(15, pdf.get_y() + 3.2, 195, pdf.get_y() + 3.2)
    pdf.ln(7)

    # Judul Dokumen
    pdf.set_font("Helvetica", "B", 12)
    pdf.cell(0, 6, "BERITA ACARA PENGECEKAN & VALIDASI JADWAL PERKULIAHAN", new_x="LMARGIN", new_y="NEXT", align="C")
    ver_num = report.get("version_number") or 1
    sem_label = _safe_ascii(report.get("semester_label") or "2026/2027 Ganjil")
    pdf.set_font("Helvetica", "", 9.5)
    pdf.cell(0, 5, f"Versi Jadwal #{ver_num} - Semester {sem_label}", new_x="LMARGIN", new_y="NEXT", align="C")
    pdf.ln(4)

    summary = report.get("summary") or {}
    issues = report.get("issues") or []
    scheduled_count = int(summary.get("scheduled_classes") or 0)
    total_active = int(summary.get("total_active_classes") or 0)
    hard_count = int(summary.get("hard_conflicts_count") or 0)
    soft_count = int(summary.get("soft_warnings_count") or 0)
    total_pen = int(summary.get("total_penalty") or 0)
    approval_status = _safe_ascii(report.get("approval_status") or "Menunggu Persetujuan")
    printed_at = datetime.now().strftime("%d-%m-%Y %H:%M WIB")

    header_style = FontFace(emphasis="BOLD", color=(255, 255, 255), fill_color=(8, 44, 120))
    sub_header_style = FontFace(emphasis="BOLD", color=(15, 23, 42), fill_color=(241, 245, 249))

    # 1. Tabel Ringkasan Validasi
    pdf.set_font("Helvetica", "B", 10)
    pdf.cell(0, 6, "1. Ringkasan Hasil Validasi Jadwal", new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Helvetica", "", 9)
    with pdf.table(
        col_widths=(48, 42, 48, 42),
        headings_style=header_style,
        line_height=6,
        padding=2,
        borders_layout="ALL",
    ) as table:
        r0 = table.row()
        r0.cell("Parameter Validasi", style=header_style)
        r0.cell("Hasil", style=header_style)
        r0.cell("Parameter Validasi", style=header_style)
        r0.cell("Hasil", style=header_style)

        r1 = table.row()
        r1.cell("Versi / Semester", style=sub_header_style)
        r1.cell(f"Versi #{ver_num} ({sem_label})")
        r1.cell("Status Persetujuan", style=sub_header_style)
        r1.cell(approval_status)

        r2 = table.row()
        r2.cell("Kelas Terjadwal", style=sub_header_style)
        r2.cell(f"{scheduled_count} / {total_active} Kelas")
        r2.cell("Skor Ketidaksesuaian", style=sub_header_style)
        r2.cell(str(total_pen))

        r3 = table.row()
        r3.cell("Bentrok Wajib (Hard)", style=sub_header_style)
        r3.cell(f"{hard_count} (Wajib 0)")
        r3.cell("Peringatan Ringan", style=sub_header_style)
        r3.cell(f"{soft_count} Catatan")

        r4 = table.row()
        r4.cell("Status Kelayakan", style=sub_header_style)
        r4.cell("LAYAK DIAJUKAN" if hard_count == 0 else "PERLU PERBAIKAN")
        r4.cell("Tanggal Cetak", style=sub_header_style)
        r4.cell(printed_at)

    pdf.ln(5)

    # 2. Tabel Rekap Kelas Terjadwal per Departemen
    sched_list = schedule_items or []
    dept_counts = Counter(_safe_ascii(it.get("department") or "SI").upper() for it in sched_list)
    pdf.set_font("Helvetica", "B", 10)
    pdf.cell(0, 6, "2. Rekapitulasi Kelas Terjadwal per Departemen", new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Helvetica", "", 9)
    with pdf.table(
        col_widths=(14, 76, 45, 45),
        headings_style=header_style,
        line_height=6,
        padding=2,
        borders_layout="ALL",
    ) as table:
        hdr = table.row()
        hdr.cell("No", align="C")
        hdr.cell("Departemen / Program Studi")
        hdr.cell("Jumlah Kelas", align="C")
        hdr.cell("Status Bentrok", align="C")

        dept_names = [
            ("SI", "Sistem Informasi (SI)"),
            ("IF", "Informatika (IF)"),
            ("TK", "Teknik Komputer (TK)"),
        ]
        for idx, (code, label) in enumerate(dept_names, start=1):
            dept_hard = sum(
                1 for it in issues
                if (it.get("severity") == "hard" and not it.get("is_resolved"))
                and _safe_ascii(it.get("department") or "").upper() == code
            )
            row = table.row()
            row.cell(str(idx), align="C")
            row.cell(label)
            row.cell(f"{dept_counts.get(code, 0)} Kelas", align="C")
            row.cell("Bebas Bentrok" if dept_hard == 0 else f"{dept_hard} Bentrok", align="C")

        total_row = table.row()
        total_row.cell("-", align="C", style=sub_header_style)
        total_row.cell("Total Kelas Terjadwal FTI", style=sub_header_style)
        total_row.cell(f"{scheduled_count} Kelas", align="C", style=sub_header_style)
        total_row.cell("0 Bentrok Wajib" if hard_count == 0 else f"{hard_count} Bentrok Wajib", align="C", style=sub_header_style)

    pdf.ln(5)

    # 3. Tabel Catatan Pengecekan & Konflik
    pdf.set_font("Helvetica", "B", 10)
    pdf.cell(0, 6, "3. Daftar Catatan Pengecekan Jadwal", new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Helvetica", "", 8.5)
    with pdf.table(
        col_widths=(12, 26, 42, 72, 28),
        headings_style=header_style,
        line_height=5.5,
        padding=1.8,
        borders_layout="ALL",
    ) as table:
        hdr = table.row()
        hdr.cell("No", align="C")
        hdr.cell("Tingkat")
        hdr.cell("Kategori")
        hdr.cell("Judul & Keterangan")
        hdr.cell("Status", align="C")

        if not issues:
            r = table.row()
            r.cell("-", align="C")
            r.cell("Aman")
            r.cell("Validasi Lengkap")
            r.cell("Tidak ada bentrok wajib maupun peringatan ringan ditemukan.")
            r.cell("Terverifikasi", align="C")
        else:
            for idx, it in enumerate(issues[:60], start=1):
                sev = "Bentrok Wajib" if it.get("severity") == "hard" else "Peringatan"
                st = "Selesai" if it.get("is_resolved") else "Perlu Tinjau"
                desc = f"{_safe_ascii(it.get('title'))}: {_safe_ascii(it.get('description'))}"
                r = table.row()
                r.cell(str(idx), align="C")
                r.cell(sev)
                r.cell(_safe_ascii(it.get("type_label") or it.get("category") or "-"))
                r.cell(desc)
                r.cell(st, align="C")

    # 4. Tabel Daftar Kelas Terjadwal (jika tersedia)
    if sched_list:
        pdf.ln(5)
        pdf.set_font("Helvetica", "B", 10)
        pdf.cell(0, 6, f"4. Daftar Kelas Terjadwal ({len(sched_list)} Kelas)", new_x="LMARGIN", new_y="NEXT")
        pdf.set_font("Helvetica", "", 8)
        with pdf.table(
            col_widths=(10, 22, 54, 14, 14, 38, 28),
            headings_style=header_style,
            line_height=5,
            padding=1.5,
            borders_layout="ALL",
        ) as table:
            hdr = table.row()
            hdr.cell("No", align="C")
            hdr.cell("Kode MK")
            hdr.cell("Mata Kuliah")
            hdr.cell("Kls", align="C")
            hdr.cell("Prodi", align="C")
            hdr.cell("Hari & Waktu")
            hdr.cell("Ruang")

            for idx, sc in enumerate(sched_list, start=1):
                r = table.row()
                r.cell(str(idx), align="C")
                r.cell(_safe_ascii(sc.get("course_code")))
                r.cell(_safe_ascii(sc.get("course_name")))
                r.cell(_safe_ascii(sc.get("class_label")), align="C")
                r.cell(_safe_ascii(sc.get("department")), align="C")
                r.cell(_safe_ascii(f"{sc.get('day')} {sc.get('start_time')}-{sc.get('end_time')}"))
                r.cell(_safe_ascii(sc.get("room_name")))

    # Blok Tanda Tangan
    pdf.ln(8)
    if pdf.get_y() > 245:
        pdf.add_page()
    pdf.set_font("Helvetica", "", 9)
    pdf.cell(90, 5, "Disusun oleh,", align="C")
    pdf.cell(90, 5, f"Padang, {datetime.now().strftime('%d %B %Y')}", new_x="LMARGIN", new_y="NEXT", align="C")
    pdf.cell(90, 5, "Admin / Penjadwal Fakultas", align="C")
    pdf.cell(90, 5, "Wakil Dekan I Bidang Akademik", new_x="LMARGIN", new_y="NEXT", align="C")
    pdf.ln(14)
    pdf.set_font("Helvetica", "B", 9)
    pdf.cell(90, 5, "( Administrator Sistem FTI )", align="C")
    pdf.cell(90, 5, "( Dr. Eng. Rahmadi, M.T. )", new_x="LMARGIN", new_y="NEXT", align="C")

    return bytes(pdf.output())
