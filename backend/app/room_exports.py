"""
Ekspor Dokumen Modul Ruang - SIPRAMA FTI UNAND.
- Inventaris ruang (Excel .xlsx, openpyxl)
- Laporan utilisasi ruang per hari (PDF, fpdf2)
"""

from __future__ import annotations

import io
import re
from datetime import datetime
from typing import Any, Dict, List, Optional

from fpdf import FPDF
from fpdf.enums import XPos, YPos
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

_NAVY = "082C78"
_HEADER = "1E3A8A"
_SUB = "EFF6FF"


def build_rooms_excel(rooms: List[Dict[str, Any]]) -> bytes:
    """Workbook inventaris ruang dari tabel `ruang` (hasil `get_rooms_raw`)."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Inventaris Ruang"

    thin = Side(border_style="thin", color="CBD5E1")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)
    headers = ["No", "Kode Ruang", "Nama Ruang", "Gedung", "Lantai", "Kapasitas (Mhs)", "Ramah Disabilitas"]
    last_col = get_column_letter(len(headers))

    ws.merge_cells(f"A1:{last_col}1")
    ws["A1"] = "INVENTARIS RUANG PERKULIAHAN - FTI UNIVERSITAS ANDALAS"
    ws["A1"].font = Font(name="Calibri", size=13, bold=True, color="FFFFFF")
    ws["A1"].fill = PatternFill(start_color=_NAVY, end_color=_NAVY, fill_type="solid")
    ws["A1"].alignment = Alignment(horizontal="center", vertical="center")
    ws.row_dimensions[1].height = 28

    total_cap = sum(int(r.get("capacity") or 0) for r in rooms)
    n_access = sum(1 for r in rooms if r.get("is_accessible"))
    ws.merge_cells(f"A2:{last_col}2")
    ws["A2"] = (
        f"Total: {len(rooms)} ruang  |  Kapasitas: {total_cap} kursi  |  "
        f"Ramah disabilitas: {n_access} ruang  |  Diekspor: {datetime.now().strftime('%d-%m-%Y %H:%M')}"
    )
    ws["A2"].font = Font(name="Calibri", size=10, italic=True, color=_HEADER)
    ws["A2"].fill = PatternFill(start_color=_SUB, end_color=_SUB, fill_type="solid")
    ws["A2"].alignment = Alignment(horizontal="center", vertical="center")

    header_row = 4
    for col, h in enumerate(headers, start=1):
        c = ws.cell(row=header_row, column=col, value=h)
        c.font = Font(name="Calibri", size=10, bold=True, color="FFFFFF")
        c.fill = PatternFill(start_color=_HEADER, end_color=_HEADER, fill_type="solid")
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        c.border = border
    ws.row_dimensions[header_row].height = 22

    for i, r in enumerate(rooms, start=1):
        row = header_row + i
        values = [
            i,
            r.get("code") or "",
            r.get("raw_name") or r.get("name") or "",
            r.get("building") or "",
            int(r.get("floor") or 1),
            int(r.get("capacity") or 0),
            "Ya" if r.get("is_accessible") else "Tidak",
        ]
        for col, v in enumerate(values, start=1):
            c = ws.cell(row=row, column=col, value=v)
            c.border = border
            c.font = Font(name="Calibri", size=10)
            c.alignment = Alignment(horizontal="left" if col in (2, 3, 4) else "center", vertical="center")

    for col, width in enumerate([6, 16, 26, 14, 9, 16, 18], start=1):
        ws.column_dimensions[get_column_letter(col)].width = width
    ws.freeze_panes = ws.cell(row=header_row + 1, column=1)

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _matrix_slots() -> List[tuple]:
    """Slot 50 menit sama dengan heatmap: 07:30–12:30, ishoma 12:30–13:30, 13:30–17:40."""
    out = []
    for start, end in ((7 * 60 + 30, 12 * 60 + 30), (13 * 60 + 30, 17 * 60 + 40)):
        t = start
        while t + 50 <= end:
            out.append((f"Slot {len(out) + 1}", f"{t // 60:02d}:{t % 60:02d}", f"{(t + 50) // 60:02d}:{(t + 50) % 60:02d}"))
            t += 50
    return out


MATRIX_SESSIONS = _matrix_slots()
MATRIX_DAYS = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat"]
_DEPT_FILL = {"SI": "FFEDD5", "IF": "DBEAFE", "TK": "DCFCE7"}


def _to_min(t: Any) -> int:
    h, m = str(t or "0:0")[:5].split(":")
    return int(h) * 60 + int(m)


def build_room_matrix_excel(
    rooms: List[Dict[str, Any]],
    schedule: List[Dict[str, Any]],
    active_day: Optional[str] = None,
    building_label: Optional[str] = None,
    version_label: Optional[str] = None,
    day_dates: Optional[Dict[str, str]] = None,
) -> bytes:
    """
    Matriks pemakaian ruang: satu sheet per hari, baris = ruang, kolom = sesi.
    `rooms`: [{code, building, floor, capacity}], `schedule`: [{room_code, day, start_time, end_time,
    course_code, course_name, class_label, department, lecturer_names}].
    `day_dates` (opsional): {"Senin": "2026-11-30", ...} untuk memberi tanggal pada tiap sheet.
    """
    wb = Workbook()
    wb.remove(wb.active)
    thin = Side(border_style="thin", color="CBD5E1")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)
    free_fill = PatternFill(start_color="F8FAFC", end_color="F8FAFC", fill_type="solid")
    headers = ["Ruang", "Gedung / Lantai", "Kapasitas"] + [f"{n}\n{s}-{e}" for n, s, e in MATRIX_SESSIONS] + ["Terpakai"]
    last_col = get_column_letter(len(headers))

    days = MATRIX_DAYS[:]
    if active_day in days:
        days.remove(active_day)
        days.insert(0, active_day)

    def ddmmyyyy(iso: str) -> str:
        y, m, d = iso.split("-")
        return f"{d}-{m}-{y}"

    for day in days:
        iso = (day_dates or {}).get(day)
        label = f"{day} {ddmmyyyy(iso)}" if iso else day
        ws = wb.create_sheet(title=label)
        ws.merge_cells(f"A1:{last_col}1")
        ws["A1"] = f"MATRIKS PEMAKAIAN RUANG - {label.upper()} - FTI UNIVERSITAS ANDALAS"
        ws["A1"].font = Font(name="Calibri", size=13, bold=True, color="FFFFFF")
        ws["A1"].fill = PatternFill(start_color=_NAVY, end_color=_NAVY, fill_type="solid")
        ws["A1"].alignment = Alignment(horizontal="center", vertical="center")
        ws.row_dimensions[1].height = 26
        ws.merge_cells(f"A2:{last_col}2")
        ws["A2"] = (
            f"Slot 50 menit, ishoma 12:30-13:30  |  Gedung: {building_label or 'Semua'}  |  {version_label or 'Versi jadwal terbaru'}  |  "
            f"Diekspor: {datetime.now().strftime('%d-%m-%Y %H:%M')}  |  Warna: SI oranye, IF biru, TK hijau, abu = kosong"
        )
        ws["A2"].font = Font(name="Calibri", size=9, italic=True, color=_HEADER)
        ws["A2"].fill = PatternFill(start_color=_SUB, end_color=_SUB, fill_type="solid")
        ws["A2"].alignment = Alignment(horizontal="center", vertical="center")

        header_row = 4
        for col, h in enumerate(headers, start=1):
            c = ws.cell(row=header_row, column=col, value=h)
            c.font = Font(name="Calibri", size=10, bold=True, color="FFFFFF")
            c.fill = PatternFill(start_color=_HEADER, end_color=_HEADER, fill_type="solid")
            c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
            c.border = border
        ws.row_dimensions[header_row].height = 30

        day_items = [s for s in schedule if str(s.get("day")) == day]
        for i, room in enumerate(rooms, start=1):
            row = header_row + i
            ws.row_dimensions[row].height = 48
            base = [room.get("code"), f"{room.get('building')} / Lt. {room.get('floor')}", int(room.get("capacity") or 0)]
            for col, v in enumerate(base, start=1):
                c = ws.cell(row=row, column=col, value=v)
                c.border = border
                c.font = Font(name="Calibri", size=10, bold=(col == 1))
                c.alignment = Alignment(horizontal="left" if col < 3 else "center", vertical="center")
            used = 0
            for s_idx, (_, s_start, s_end) in enumerate(MATRIX_SESSIONS):
                col = 4 + s_idx
                # Semua kelas yang beririsan dengan sesi ini (kuliah 3 SKS bisa melintasi dua sesi)
                hits = sorted(
                    (
                        it for it in day_items
                        if it.get("room_code") == room.get("code")
                        and _to_min(it.get("start_time")) < _to_min(s_end)
                        and _to_min(it.get("end_time")) > _to_min(s_start)
                    ),
                    key=lambda it: _to_min(it.get("start_time")),
                )
                c = ws.cell(row=row, column=col)
                c.border = border
                c.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
                if hits:
                    used += 1
                    c.value = "\n\n".join(
                        f"{h.get('course_code')} {h.get('course_name')}\n"
                        f"Kelas {h.get('class_label')} ({str(h.get('department') or '').upper()}) "
                        f"{h.get('start_time')}-{h.get('end_time')}\n"
                        f"{', '.join(h.get('lecturer_names') or []) or '-'}"
                        for h in hits
                    )
                    c.font = Font(name="Calibri", size=8.5)
                    fill = _DEPT_FILL.get(str(hits[0].get("department") or "").upper())
                    if fill:
                        c.fill = PatternFill(start_color=fill, end_color=fill, fill_type="solid")
                    if len(hits) > 1:
                        ws.row_dimensions[row].height = max(ws.row_dimensions[row].height or 0, 48 * len(hits))
                else:
                    c.value = "Kosong"
                    c.font = Font(name="Calibri", size=9, italic=True, color="94A3B8")
                    c.fill = free_fill
                    c.alignment = Alignment(horizontal="center", vertical="center")
            c = ws.cell(row=row, column=len(headers), value=f"{used}/{len(MATRIX_SESSIONS)}")
            c.border = border
            c.alignment = Alignment(horizontal="center", vertical="center")
            c.font = Font(name="Calibri", size=10, bold=True)

        for col, width in enumerate([12, 18, 10] + [24] * len(MATRIX_SESSIONS) + [10], start=1):
            ws.column_dimensions[get_column_letter(col)].width = width
        ws.freeze_panes = ws.cell(row=header_row + 1, column=4)

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _latin1(text: Any) -> str:
    """fpdf core font hanya mendukung latin-1; ganti karakter lain agar tidak error."""
    s = str(text if text is not None else "")
    s = s.replace("–", "-").replace("—", "-").replace("•", "-")
    return s.encode("latin-1", "replace").decode("latin-1")


def _room_display_name(r: Dict[str, Any]) -> str:
    """Nama ruang seperti di halaman Inventaris: "Ruang {gedung} {nama_ruang}" (mis. "Ruang G 1.1")."""
    name = (r.get("room_name") or "").strip()
    if not name:
        return r.get("room_code") or "-"
    gedung = re.sub(r"^Gedung\s+", "", (r.get("building") or "").strip(), flags=re.IGNORECASE)
    return f"Ruang {gedung} {name}" if gedung else f"Ruang {name}"


def _room_sort_key(r: Dict[str, Any]):
    """Urutan alami: gedung, lalu angka pada nama ruang (H 1.6 < H 1.7 < H 1.10 < H 2.7)."""
    gedung = re.sub(r"^Gedung\s+", "", (r.get("building") or "").strip(), flags=re.IGNORECASE).upper()
    name = (r.get("room_name") or r.get("room_code") or "").strip()
    nums = [int(n) for n in re.findall(r"\d+", name)]
    return (gedung, nums, name)


_BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli",
          "Agustus", "September", "Oktober", "November", "Desember"]


class _KopPDF(FPDF):
    """PDF ber-kop surat FTI UNAND (sama dengan surat usulan kebutuhan, modul4_exports._SuratPDF)."""

    printed_at: str = ""

    def header(self) -> None:
        if self.page_no() == 1:
            x1, x2 = self.l_margin, self.w - self.r_margin
            self.set_text_color(0, 0, 0)
            self.set_font("Helvetica", "B", 11)
            self.cell(0, 5, "KEMENTERIAN PENDIDIKAN TINGGI, SAINS, DAN TEKNOLOGI", new_x=XPos.LMARGIN, new_y=YPos.NEXT, align="C")
            self.set_font("Helvetica", "B", 13)
            self.cell(0, 6, "UNIVERSITAS ANDALAS", new_x=XPos.LMARGIN, new_y=YPos.NEXT, align="C")
            self.set_font("Helvetica", "B", 11)
            self.cell(0, 5, "FAKULTAS TEKNOLOGI INFORMASI", new_x=XPos.LMARGIN, new_y=YPos.NEXT, align="C")
            self.set_font("Helvetica", "", 8.5)
            self.cell(0, 4, "Kampus Universitas Andalas Limau Manis, Padang 25163 | https://fti.unand.ac.id", new_x=XPos.LMARGIN, new_y=YPos.NEXT, align="C")
            self.set_draw_color(0, 0, 0)
            self.set_line_width(0.6)
            self.line(x1, self.get_y() + 2, x2, self.get_y() + 2)
            self.set_line_width(0.2)
            self.line(x1, self.get_y() + 3.2, x2, self.get_y() + 3.2)
            self.ln(8)

    def footer(self) -> None:
        self.set_y(-13)
        self.set_font("Helvetica", "I", 7.5)
        self.set_text_color(100, 116, 139)
        self.cell(0, 5, _latin1(f"Dicetak melalui SIPRAMA FTI UNAND pada {self.printed_at}"), align="L")
        self.set_x(self.l_margin)
        self.cell(0, 5, f"Halaman {self.page_no()}/{{nb}}", align="R")


def _fit(pdf: FPDF, text: Any, width: float) -> str:
    """Potong teks agar muat di sel (pakai '...' bila terlalu panjang)."""
    s = _latin1(text)
    max_w = width - 2.2
    if pdf.get_string_width(s) <= max_w:
        return s
    while s and pdf.get_string_width(s + "...") > max_w:
        s = s[:-1]
    return s.rstrip(" ,") + "..."


def _section_title(pdf: FPDF, text: str) -> None:
    pdf.set_text_color(15, 23, 42)
    pdf.set_font("Helvetica", "B", 10)
    pdf.cell(0, 6, _latin1(text), new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.ln(0.5)


def _draw_table(pdf: FPDF, cols, rows, *, font_size: float = 8.5, row_h: float = 6, fills=None) -> None:
    """Tabel dengan judul kolom yang diulang otomatis di setiap halaman baru."""

    def head() -> None:
        pdf.set_fill_color(8, 44, 120)
        pdf.set_draw_color(148, 163, 184)
        pdf.set_text_color(255, 255, 255)
        pdf.set_font("Helvetica", "B", font_size)
        for title, w, _ in cols:
            pdf.cell(w, row_h + 0.5, title, border=1, align="C", fill=True)
        pdf.ln()
        pdf.set_text_color(15, 23, 42)
        pdf.set_font("Helvetica", "", font_size)

    head()
    bottom = pdf.h - pdf.b_margin
    for idx, row in enumerate(rows):
        if pdf.get_y() + row_h > bottom:
            pdf.add_page()
            head()
        fill = (fills[idx] if fills else None) or ((248, 250, 252) if idx % 2 else (255, 255, 255))
        pdf.set_fill_color(*fill)
        for (_, w, align), v in zip(cols, row):
            pdf.cell(w, row_h, _fit(pdf, v, w), border=1, align=align, fill=True)
        pdf.ln()


def build_utilization_pdf(
    data: Dict[str, Any],
    day: Optional[str] = None,
    building: Optional[str] = None,
    tanggal: Optional[str] = None,
) -> bytes:
    """Laporan PDF utilisasi ruang berformat surat resmi (A4 tegak, ber-kop FTI UNAND)."""
    summary = data.get("summary") or {}
    rooms = sorted(data.get("rooms") or [], key=_room_sort_key)
    now = datetime.now()

    pdf = _KopPDF(orientation="P", unit="mm", format="A4")
    pdf.printed_at = now.strftime("%d-%m-%Y %H:%M")
    pdf.alias_nb_pages()
    pdf.set_margins(15, 12, 15)
    pdf.set_auto_page_break(auto=True, margin=18)
    pdf.add_page()
    full_w = pdf.w - pdf.l_margin - pdf.r_margin  # 180 mm

    # Judul dokumen
    pdf.set_text_color(0, 0, 0)
    pdf.set_font("Helvetica", "BU", 12)
    pdf.cell(0, 6, "LAPORAN UTILISASI RUANG PERKULIAHAN", new_x=XPos.LMARGIN, new_y=YPos.NEXT, align="C")
    pdf.ln(3)

    # Identitas laporan
    if tanggal:
        y, m, d = tanggal.split("-")
        waktu = f"{day + ', ' if day else ''}{int(d)} {_BULAN[int(m) - 1]} {y}"
    else:
        waktu = f"{day or 'Senin - Jumat'} (jadwal rutin)"
    pdf.set_font("Helvetica", "", 9.5)
    for label, value in (
        ("Hari / Tanggal", waktu),
        ("Gedung", building if building and building != "Semua" else "Semua Gedung"),
        ("Jumlah Ruang", f"{summary.get('total_rooms', len(rooms))} ruang"),
    ):
        pdf.cell(32, 5.5, label)
        pdf.cell(4, 5.5, ":")
        pdf.cell(0, 5.5, _latin1(value), new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.ln(3)

    # A. Ringkasan (kotak 2 kolom)
    _section_title(pdf, "A. Ringkasan Utilisasi")
    items = [
        ("Rata-rata utilisasi", f"{float(summary.get('average_utilization_percentage') or 0):.1f}%"),
        ("Slot terpakai / tersedia", f"{summary.get('total_occupied_slots', 0)} / {summary.get('total_slots_available', 0)}"),
        ("Slot kosong", f"{summary.get('total_free_slots', 0)} slot"),
        ("Kelas melebihi kapasitas", f"{summary.get('overload_classes_count', 0)} kelas"),
        ("Tingkat keterisian kursi", f"{float(summary.get('seat_fill_rate_percentage') or 0):.1f}%"),
        ("Jam tersibuk", summary.get("busiest_time") or "-"),
    ]
    half = full_w / 2
    pdf.set_fill_color(239, 246, 255)
    pdf.set_draw_color(191, 219, 254)
    pdf.set_font("Helvetica", "", 9)
    pdf.set_text_color(15, 23, 42)
    for i in range(0, len(items), 2):
        for label, value in items[i:i + 2]:
            pdf.cell(46, 6.5, _latin1(f"  {label}"), border="LTB", fill=True)
            pdf.cell(half - 46, 6.5, _latin1(f": {value}"), border="RTB", fill=True)
        pdf.ln()
    pdf.ln(5)

    # B. Utilisasi per ruang
    _section_title(pdf, "B. Utilisasi per Ruang")
    room_cols = [("No", 9, "C"), ("Nama Ruang", 28, "L"), ("Gedung", 20, "L"), ("Lantai", 13, "C"),
                 ("Kapasitas", 18, "C"), ("Terpakai", 17, "C"), ("Kosong", 16, "C"),
                 ("Utilisasi", 18, "C"), ("Status", 41, "L")]
    room_rows, room_fills = [], []
    for i, r in enumerate(rooms, start=1):
        util = float(r.get("utilization_percentage") or 0)
        over = bool(r.get("is_overload"))
        status = "Melebihi kapasitas" if over else ("Tinggi" if util >= 75 else "Normal" if util >= 30 else "Rendah")
        room_rows.append([i, _room_display_name(r), r.get("building"), r.get("floor"), r.get("capacity"),
                          f"{r.get('occupied_slots_count', 0)} slot", f"{r.get('free_slots_count', 0)} slot",
                          f"{util:.1f}%", status])
        room_fills.append((255, 228, 230) if over else None)
    _draw_table(pdf, room_cols, room_rows, fills=room_fills)
    pdf.set_font("Helvetica", "I", 7.5)
    pdf.set_text_color(100, 116, 139)
    pdf.cell(0, 5, "Baris berwarna merah muda: ada kelas dengan peserta melebihi kapasitas ruang.", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.ln(4)

    # C. Rincian kelas terjadwal (satu baris per kelas, jam kuliah sebenarnya)
    detail_rows, detail_fills, seen = [], [], set()
    for r in rooms:
        for s in (r.get("slots") or []):
            if s.get("status") not in ("occupied", "overload") or not s.get("course_code"):
                continue
            start = s.get("class_start_time") or s.get("start_time") or ""
            end = s.get("class_end_time") or s.get("end_time") or ""
            key = (r.get("room_code"), s.get("day") or day, s.get("course_code"), s.get("class_label"), start)
            if key in seen:
                continue
            seen.add(key)
            lecturers = ", ".join(s.get("lecturer_names") or []) or s.get("lecturer_name") or "-"
            detail_rows.append([_room_display_name(r), f"{start} - {end}" if start and end else (s.get("time_label") or "-"),
                                s.get("course_code"), s.get("course_name") or "-", s.get("class_label") or "-",
                                f"{s.get('enrolled_count') or 0}/{s.get('capacity') or '-'}", lecturers])
            detail_fills.append((255, 228, 230) if s.get("status") == "overload" else None)
    if detail_rows:
        if pdf.get_y() + 20 > pdf.h - pdf.b_margin:
            pdf.add_page()
        _section_title(pdf, f"C. Rincian Kelas Terjadwal ({len(detail_rows)} kelas)")
        detail_cols = [("Ruang", 23, "L"), ("Jam", 22, "C"), ("Kode MK", 19, "L"), ("Mata Kuliah", 50, "L"),
                       ("Kelas", 13, "C"), ("Peserta", 14, "C"), ("Dosen Pengampu", 39, "L")]
        _draw_table(pdf, detail_cols, detail_rows, font_size=7.5, row_h=5.5, fills=detail_fills)

    return bytes(pdf.output())
