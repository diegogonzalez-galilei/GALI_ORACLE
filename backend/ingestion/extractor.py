"""
Text extraction for uploaded sources.

Produces normalized text with page anchors so chunks (and later, chat
citations) can point back to the exact page: pages are joined with
"\n[PAGE n]\n" markers.
"""
import io
import logging

logger = logging.getLogger(__name__)

PAGE_MARKER = "[PAGE {n}]"


def extract_pdf(data: bytes) -> str:
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(data))
    parts = []
    for i, page in enumerate(reader.pages, 1):
        try:
            text = page.extract_text() or ""
        except Exception as exc:
            logger.warning(f"Page {i} extraction failed: {exc}")
            text = ""
        parts.append(f"{PAGE_MARKER.format(n=i)}\n{text.strip()}")
    return "\n\n".join(parts).strip()


def extract_docx(data: bytes) -> str:
    from docx import Document

    doc = Document(io.BytesIO(data))
    parts = [p.text for p in doc.paragraphs if p.text.strip()]
    for table in doc.tables:
        headers = [c.text.strip() for c in table.rows[0].cells] if table.rows else []
        for row in table.rows[1:]:
            cells = [c.text.strip() for c in row.cells]
            if (line := _row_line(cells, headers)):
                parts.append(line)
    return "\n".join(parts).strip()


def extract_txt(data: bytes) -> str:
    for enc in ("utf-8", "utf-8-sig", "latin-1"):
        try:
            return data.decode(enc).strip()
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace").strip()


def _row_line(cells: list, headers: list[str] | None = None) -> str | None:
    """Render a row as 'Header: value | Header: value'.

    Column labels matter: a chunk of a 2000-row sheet almost never carries the
    header row alongside it once split for retrieval, so an unlabeled
    "value | value | value" row is ambiguous to the model (and to a human) —
    it can't tell which pipe-separated value is which column once the header
    is out of view. Every cell gets its own header prefix so meaning survives
    chunking, filtering out any header the row actually has no value for.
    """
    parts = []
    for i, c in enumerate(cells):
        if c is None or not str(c).strip():
            continue
        value = str(c).strip()
        label = headers[i] if headers and i < len(headers) and headers[i] else None
        parts.append(f"{label}: {value}" if label else value)
    return " | ".join(parts) if parts else None


def _clean_headers(row: tuple) -> list[str]:
    return [str(c).strip() if c is not None else "" for c in row]


def extract_xlsx(data: bytes) -> str:
    """Modern Excel (.xlsx) and Google Sheets exports — one block per sheet tab.

    Row 1 of each sheet is treated as the column header (standard convention);
    every subsequent row is rendered with each value labeled by its header.
    """
    from openpyxl import load_workbook

    wb = load_workbook(io.BytesIO(data), data_only=True, read_only=True)
    parts = []
    for ws in wb.worksheets:
        headers: list[str] = []
        rows = []
        for i, row in enumerate(ws.iter_rows(values_only=True)):
            if i == 0:
                headers = _clean_headers(row)
                continue
            if (line := _row_line(row, headers)):
                rows.append(line)
        if rows:
            parts.append(f"[Hoja: {ws.title}]\n" + "\n".join(rows))
    return "\n\n".join(parts).strip()


def extract_xls(data: bytes) -> str:
    """Legacy binary Excel (.xls) — same header-labeling convention as extract_xlsx."""
    import xlrd

    wb = xlrd.open_workbook(file_contents=data)
    parts = []
    for sheet in wb.sheets():
        headers = _clean_headers(tuple(sheet.row_values(0))) if sheet.nrows else []
        rows = [
            line
            for r in range(1, sheet.nrows)
            if (line := _row_line(sheet.row_values(r), headers))
        ]
        if rows:
            parts.append(f"[Hoja: {sheet.name}]\n" + "\n".join(rows))
    return "\n\n".join(parts).strip()


def extract_csv(data: bytes) -> str:
    import csv
    import io as _io

    text = extract_txt(data)
    reader = csv.reader(_io.StringIO(text))
    headers: list[str] = []
    rows = []
    for i, row in enumerate(reader):
        if i == 0:
            headers = [c.strip() for c in row]
            continue
        if (line := _row_line(row, headers)):
            rows.append(line)
    return "\n".join(rows).strip()


EXTRACTORS = {
    "application/pdf": extract_pdf,
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": extract_docx,
    "text/plain": extract_txt,
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": extract_xlsx,
    "application/vnd.ms-excel": extract_xls,
    "text/csv": extract_csv,
}

EXTENSION_MIME = {
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".txt": "text/plain",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".xls": "application/vnd.ms-excel",
    ".csv": "text/csv",
}


def extract_text(data: bytes, mime_type: str) -> str:
    extractor = EXTRACTORS.get(mime_type)
    if not extractor:
        raise ValueError(f"Tipo de archivo no soportado: {mime_type}")
    return extractor(data)
