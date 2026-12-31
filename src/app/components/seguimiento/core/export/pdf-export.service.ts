import { jsPDF } from 'jspdf';
import {
  AmCell,
  AmDocument,
  AmParagraph,
  AmTableBlock,
} from '../../components/reportes/domain/ayuda-memoria.builder';
import { saveBlobFile } from './zip-builder';

type Rgb = [number, number, number];

const COLOR_AZUL_DARK: Rgb = [8, 79, 145]; // #084f91 (--color-azul-institucional-dark)
const COLOR_AZUL_SOFT: Rgb = [232, 242, 252]; // #e8f2fc (--color-azul-soft)
const COLOR_SURFACE_BG: Rgb = [243, 246, 250]; // #f3f6fa (--color-surface-bg)
const COLOR_ROJO: Rgb = [223, 16, 33]; // #df1021 (--color-rojo-nacional)
const COLOR_GRIS: Rgb = [43, 51, 65]; // #2b3341 (--color-gris-estructura)
const COLOR_MUTED: Rgb = [91, 101, 117]; // #5b6575 (--color-ink-muted)
const COLOR_BORDER: Rgb = [220, 227, 236]; // #dce3ec (--color-border-base)
const COLOR_WHITE: Rgb = [255, 255, 255];
const COLOR_AMARILLO: Rgb = [252, 186, 64]; // #fcba40 (Moderado S-14)
const COLOR_NARANJA: Rgb = [242, 140, 40]; // #f28c28 (Alto S-14)
const COLOR_RISK_CRIT: Rgb = [223, 16, 33]; // #df1021 (Crítico S-14)
const COLOR_RISK_HIGH_TEXT: Rgb = [165, 12, 24]; // #a50c18
const COLOR_RISK_MID_TEXT: Rgb = [122, 78, 0]; // #7a4e00
const COLOR_VERDE_S14: Rgb = [30, 142, 62]; // #1e8e3e (Bajo S-14)
const COLOR_RISK_LOW_TEXT: Rgb = [20, 92, 56]; // #145c38

function resolveFillRgb(fill?: string): Rgb | null {
  switch (fill) {
    case '16365C':
    case '084F91':
      return COLOR_AZUL_DARK;
    case 'DAE6F2':
    case 'E8F2FC':
      return COLOR_AZUL_SOFT;
    case 'F2F2F2':
    case 'F3F6FA':
      return COLOR_SURFACE_BG;
    case 'DF1021':
    case 'C00000':
    case '7A0712':
      return COLOR_RISK_CRIT;
    case 'F28C28':
    case 'ED7D31':
      return COLOR_NARANJA;
    case 'FCBA40':
    case 'FFC000':
      return COLOR_AMARILLO;
    case '1E8E3E':
    case '70AD47':
    case '1D7A4A':
      return COLOR_VERDE_S14;
    default:
      return null;
  }
}

function resolveTextRgb(color?: string, cellFill?: string): Rgb {
  if (cellFill === 'DF1021' || cellFill === 'C00000' || cellFill === '7A0712' || cellFill === '1E8E3E' || cellFill === '70AD47' || cellFill === '1D7A4A') {
    return COLOR_WHITE;
  }
  if (cellFill === 'FCBA40' || cellFill === 'FFC000' || cellFill === 'F28C28' || cellFill === 'ED7D31') {
    return COLOR_GRIS;
  }
  switch (color) {
    case 'FFFFFF':
      return COLOR_WHITE;
    case '2B3341':
      return COLOR_GRIS;
    case '16365C':
    case '084F91':
      return COLOR_AZUL_DARK;
    case 'C00000':
    case 'DF1021':
      return COLOR_ROJO;
    case 'B45309':
    case 'C55A11':
    case 'A50C18':
      return COLOR_RISK_HIGH_TEXT;
    case '7A4E00':
    case '9C6500':
      return COLOR_RISK_MID_TEXT;
    case '145C38':
    case '3B6E22':
      return COLOR_RISK_LOW_TEXT;
    case '5B6575':
      return COLOR_MUTED;
    default:
      return COLOR_GRIS;
  }
}

interface LogoAsset {
  dataUrl: string;
  aspectRatio: number;
}

let cachedLogo: LogoAsset | null = null;

async function fetchLogoAsset(): Promise<LogoAsset | null> {
  if (cachedLogo) return cachedLogo;
  if (typeof fetch === 'undefined') return null;
  try {
    const res = await fetch('assets/images/logo_mvcs.png');
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    // Leer dimensiones reales desde el encabezado PNG IHDR (offsets 16..23)
    let aspectRatio = 6.36;
    if (bytes.length > 24 && bytes[0] === 0x89 && bytes[1] === 0x50) {
      const view = new DataView(buf);
      const w = view.getUint32(16, false);
      const h = view.getUint32(20, false);
      if (w > 0 && h > 0) aspectRatio = w / h;
    }
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    cachedLogo = {
      dataUrl: `data:image/png;base64,${btoa(binary)}`,
      aspectRatio,
    };
    return cachedLogo;
  } catch {
    return null;
  }
}

function fontStyleOf(bold?: number | boolean, italic?: number | boolean): 'normal' | 'bold' | 'italic' | 'bolditalic' {
  const b = !!bold;
  const i = !!italic;
  if (b && i) return 'bolditalic';
  if (b) return 'bold';
  if (i) return 'italic';
  return 'normal';
}

function paragraphPlainText(para: AmParagraph): string {
  return para.map(([t]) => t || '').join('');
}

function paragraphDominantStyle(para: AmParagraph, cell: AmCell): {
  bold: boolean;
  italic: boolean;
  color?: string;
} {
  const firstNonEmpty = para.find(([t]) => (t || '').trim().length > 0);
  const opt = firstNonEmpty?.[1];
  const bold = opt?.b != null ? !!opt.b : !!cell.b;
  const italic = opt?.i != null ? !!opt.i : !!cell.i;
  const color = opt?.c || cell.c;
  return { bold, italic, color };
}

interface LayoutLine {
  text: string;
  bold: boolean;
  italic: boolean;
  color: Rgb;
  /** Cuando un párrafo corto tiene varios runs (ej. "Etiqueta: valor"), se renderiza inline */
  inlineRuns?: Array<{ text: string; bold: boolean; italic: boolean; color: Rgb }>;
}

function layoutCellLines(
  pdf: jsPDF,
  cell: AmCell,
  innerWidthMm: number,
  fontSizePt: number
): LayoutLine[] {
  const lines: LayoutLine[] = [];
  for (const para of cell.ps) {
    const raw = paragraphPlainText(para);
    if (!raw.trim()) {
      lines.push({ text: '', bold: !!cell.b, italic: !!cell.i, color: resolveTextRgb(cell.c, cell.fill) });
      continue;
    }

    const dom = paragraphDominantStyle(para, cell);
    const hasMixedRuns =
      para.length > 1 &&
      para.some(
        ([, o]) =>
          (o?.b != null && !!o.b !== dom.bold) ||
          (o?.i != null && !!o.i !== dom.italic) ||
          (o?.c != null && o.c !== dom.color)
      );

    if (hasMixedRuns) {
      // Medir ancho total inline; si cabe en 1 línea, mantener estilos por run
      let totalW = 0;
      const styledRuns = para.map(([t, o]) => {
        const b = o?.b != null ? !!o.b : !!cell.b;
        const i = o?.i != null ? !!o.i : !!cell.i;
        const c = resolveTextRgb(o?.c || cell.c, cell.fill);
        pdf.setFont('helvetica', fontStyleOf(b, i));
        pdf.setFontSize(fontSizePt);
        totalW += pdf.getTextWidth(t || '');
        return { text: t || '', bold: b, italic: i, color: c };
      });
      if (totalW <= innerWidthMm) {
        lines.push({
          text: raw,
          bold: dom.bold,
          italic: dom.italic,
          color: resolveTextRgb(dom.color, cell.fill),
          inlineRuns: styledRuns,
        });
        continue;
      }
    }

    pdf.setFont('helvetica', fontStyleOf(dom.bold, dom.italic));
    pdf.setFontSize(fontSizePt);
    const wrapped = pdf.splitTextToSize(raw, Math.max(innerWidthMm, 10)) as string[];
    const rgb = resolveTextRgb(dom.color, cell.fill);
    for (const wLine of wrapped) {
      lines.push({ text: wLine, bold: dom.bold, italic: dom.italic, color: rgb });
    }
  }
  return lines.length > 0 ? lines : [{ text: '', bold: false, italic: false, color: COLOR_GRIS }];
}

export async function buildPdfBlob(
  doc: AmDocument,
  verificationCode?: string
): Promise<Blob> {
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  const pageW = pdf.internal.pageSize.getWidth(); // 210
  const pageH = pdf.internal.pageSize.getHeight(); // 297
  const marginX = 13;
  const topY = 12;
  const bottomLimit = pageH - 16;
  const contentW = pageW - marginX * 2; // 184

  const logo = await fetchLogoAsset();
  let y = topY;

  const drawLogoAtTop = () => {
    if (logo) {
      const logoH = 9.2;
      const logoW = Math.min(logoH * logo.aspectRatio, 68);
      pdf.addImage(logo.dataUrl, 'PNG', marginX, y, logoW, logoH, undefined, 'FAST');
      y += logoH + 3.5;
    }
  };

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > bottomLimit) {
      pdf.addPage();
      y = topY;
    }
  };

  drawLogoAtTop();

  for (const bk of doc.blocks) {
    if (bk.k === 'title') {
      ensureSpace(22);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(14);
      pdf.setTextColor(...COLOR_AZUL_DARK);
      pdf.text(bk.t, marginX, y + 4.5);
      y += 7;

      // CUI a la izquierda, fecha de actualización en rojo itálica a la derecha
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(10);
      pdf.setTextColor(...COLOR_AZUL_DARK);
      pdf.text(`CUI ${bk.cui}`, marginX, y + 3.5);

      pdf.setFont('helvetica', 'bolditalic');
      pdf.setFontSize(9.5);
      pdf.setTextColor(...COLOR_ROJO);
      const fechaW = pdf.getTextWidth(bk.fecha);
      pdf.setFont('helvetica', 'italic');
      const labText = `${bk.lab} `;
      const labW = pdf.getTextWidth(labText);
      const rightStart = pageW - marginX - labW - fechaW;
      pdf.text(labText, rightStart, y + 3.5);
      pdf.setFont('helvetica', 'bolditalic');
      pdf.text(bk.fecha, rightStart + labW, y + 3.5);
      y += 6.2;

      // Nombre oficial del proyecto
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8.8);
      pdf.setTextColor(...COLOR_GRIS);
      const nameLines = pdf.splitTextToSize(bk.nombre, contentW) as string[];
      const lineH = 4.0;
      for (const nl of nameLines) {
        ensureSpace(lineH);
        pdf.text(nl, marginX, y + 3);
        y += lineH;
      }
      y += 2.2;
      continue;
    }

    if (bk.k === 'note' || bk.k === 'foot') {
      pdf.setFont('helvetica', 'italic');
      pdf.setFontSize(7.5);
      pdf.setTextColor(...COLOR_MUTED);
      const noteLines = pdf.splitTextToSize(bk.t, contentW) as string[];
      const lh = 3.5;
      ensureSpace(noteLines.length * lh + 2);
      for (const nl of noteLines) {
        pdf.text(nl, marginX, y + 2.8);
        y += lh;
      }
      y += bk.k === 'note' ? 2.5 : 1.5;
      continue;
    }

    if (bk.k === 'tbl') {
      y = renderTable(pdf, bk, marginX, contentW, y, topY, bottomLimit);
      y += 3;
    }
  }

  // Pie institucional en todas las páginas con fecha y hora de descarga (S-15)
  const downloadStamp = new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date());
  const totalPages = pdf.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    pdf.setPage(p);
    pdf.setDrawColor(...COLOR_BORDER);
    pdf.setLineWidth(0.25);
    pdf.line(marginX, pageH - 12, pageW - marginX, pageH - 12);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.2);
    pdf.setTextColor(...COLOR_MUTED);
    const leftFooter = verificationCode
      ? `SIGEPIR — PNSR · MVCS · Descargado: ${downloadStamp} · Verificación: ${verificationCode}`
      : `SIGEPIR — Programa Nacional de Saneamiento Rural (PNSR) · MVCS · Descargado: ${downloadStamp}`;
    pdf.text(leftFooter, marginX, pageH - 8.2);

    const pageLabel = `Página ${p} de ${totalPages}`;
    const pageLabelW = pdf.getTextWidth(pageLabel);
    pdf.text(pageLabel, pageW - marginX - pageLabelW, pageH - 8.2);
  }

  return pdf.output('blob');
}

function renderTable(
  pdf: jsPDF,
  bk: AmTableBlock,
  marginX: number,
  contentW: number,
  startY: number,
  topY: number,
  bottomLimit: number
): number {
  const totalWeight = bk.w.reduce((a, b) => a + b, 0) || 1;
  const colWidths = bk.w.map((w) => (w / totalWeight) * contentW);
  const padX = 2.0;
  const padY = 1.5;
  let y = startY;

  for (let rIdx = 0; rIdx < bk.rows.length; rIdx++) {
    const row = bk.rows[rIdx];
    let colIdx = 0;

    // 1. Medir todas las celdas de la fila
    const measured = row.map((cell) => {
      const span = cell.span || 1;
      let cellW = 0;
      for (let s = 0; s < span && colIdx + s < colWidths.length; s++) {
        cellW += colWidths[colIdx + s];
      }
      const x = marginX + colWidths.slice(0, colIdx).reduce((a, b) => a + b, 0);
      const isLastCol = colIdx + span >= colWidths.length;
      colIdx += span;

      const fontSizePt = cell.sz ? Math.max(6.8, cell.sz / 2) : 8.2;
      const lineH = fontSizePt * 0.44 + 0.55;
      const lines = layoutCellLines(pdf, cell, cellW - padX * 2, fontSizePt);
      const contentH = lines.length * lineH;
      return { cell, x, cellW, isLastCol, fontSizePt, lineH, lines, contentH };
    });

    const rowH = Math.max(5.6, ...measured.map((m) => m.contentH + padY * 2));

    // 2. Salto de página limpio sin partir la fila (ni dejar sola una cabecera de sección)
    const isSectionHeader = row.length === 1 && row[0].fill === '16365C';
    const lookahead = isSectionHeader ? 18 : 0;
    if (y + rowH + lookahead > bottomLimit) {
      pdf.addPage();
      y = topY;
    }

    // 3. Dibujar fondos, bordes y texto
    for (const m of measured) {
      const fillRgb = resolveFillRgb(m.cell.fill);
      if (fillRgb) {
        pdf.setFillColor(...fillRgb);
        pdf.rect(m.x, y, m.cellW, rowH, 'F');
      }

      // Borde inferior y borde derecho interno (igual que ayuda-memoria-preview.component.html)
      pdf.setDrawColor(...COLOR_GRIS);
      pdf.setLineWidth(0.2);
      pdf.line(m.x, y + rowH, m.x + m.cellW, y + rowH);
      if (!m.isLastCol) {
        pdf.line(m.x + m.cellW, y, m.x + m.cellW, y + rowH);
      }

      // Centrado vertical del bloque de líneas dentro de la celda
      const textBlockTop = y + (rowH - m.contentH) / 2;
      const align = m.cell.jc || 'left';

      m.lines.forEach((line, lIdx) => {
        const baselineY = textBlockTop + lIdx * m.lineH + m.fontSizePt * 0.34;
        if (line.inlineRuns && line.inlineRuns.length > 0) {
          let cursorX = m.x + padX;
          if (align === 'center' || align === 'right') {
            let totalRunW = 0;
            for (const run of line.inlineRuns) {
              pdf.setFont('helvetica', fontStyleOf(run.bold, run.italic));
              pdf.setFontSize(m.fontSizePt);
              totalRunW += pdf.getTextWidth(run.text);
            }
            cursorX =
              align === 'center'
                ? m.x + (m.cellW - totalRunW) / 2
                : m.x + m.cellW - padX - totalRunW;
          }
          for (const run of line.inlineRuns) {
            pdf.setFont('helvetica', fontStyleOf(run.bold, run.italic));
            pdf.setFontSize(m.fontSizePt);
            pdf.setTextColor(...run.color);
            pdf.text(run.text, cursorX, baselineY);
            cursorX += pdf.getTextWidth(run.text);
          }
        } else {
          pdf.setFont('helvetica', fontStyleOf(line.bold, line.italic));
          pdf.setFontSize(m.fontSizePt);
          pdf.setTextColor(...line.color);
          if (align === 'center') {
            pdf.text(line.text, m.x + m.cellW / 2, baselineY, { align: 'center' });
          } else if (align === 'right') {
            pdf.text(line.text, m.x + m.cellW - padX, baselineY, { align: 'right' });
          } else {
            pdf.text(line.text, m.x + padX, baselineY);
          }
        }
      });
    }

    y += rowH;
  }

  return y;
}

export async function downloadPdfOfficial(
  doc: AmDocument,
  fileName?: string,
  verificationCode?: string
): Promise<void> {
  const blob = await buildPdfBlob(doc, verificationCode);
  const targetName =
    fileName || doc.file.replace(/\.docx$/i, '.pdf');
  saveBlobFile(blob, targetName);
}
