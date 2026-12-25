/**
 * Industrial CAD Exporters (Zero external dependencies, air-gap safe):
 * 1. AutoCAD R12 ASCII DXF (.dxf) with structured CAD layers (EQUIPMENT, PIPING,
 *    INSTRUMENTS, VALVES, SAFETY, TEXT, TITLEBLOCK).
 * 2. True Geometric Vector SVG (.svg) with zero <foreignObject> — opens cleanly
 *    in Adobe Illustrator, Inkscape, Visio, LaTeX, and CAD viewers.
 */

import type { FlowsheetSheet, PIDNode, PIDNodeKind, TagSpec } from '../types';
import {
  buildOrthogonalPolyline,
  extractVerticalSegments,
  polylineToSvgPathWithJumps,
} from './pidRouting';

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function getNodeBox(n: PIDNode): { x: number; y: number; w: number; h: number; cx: number; cy: number } {
  const w = n.measured?.width ?? (n.data.kind === 'sensor' || n.data.kind === 'controller' ? 68 : 96);
  const h = n.measured?.height ?? (n.data.kind === 'column' ? 110 : 76);
  return { x: n.position.x, y: n.position.y, w, h, cx: n.position.x + w / 2, cy: n.position.y + h / 2 };
}

function getCadLayer(kind: PIDNodeKind): string {
  if (kind === 'sensor' || kind === 'controller' || kind === 'mfc' || kind === 'gcAnalyzer') return 'INSTRUMENTS';
  if (kind === 'valve' || kind === 'gateValve' || kind === 'checkValve') return 'VALVES';
  if (kind === 'psv' || kind === 'sis' || kind === 'flare') return 'SAFETY';
  return 'EQUIPMENT';
}

function getLayerColor(layer: string): number {
  switch (layer) {
    case 'EQUIPMENT': return 5; // Blue
    case 'PIPING': return 4; // Cyan
    case 'INSTRUMENTS': return 3; // Green
    case 'VALVES': return 2; // Yellow/Amber
    case 'SAFETY': return 1; // Red
    case 'TITLEBLOCK': return 7; // White/Black
    default: return 7;
  }
}

/**
 * Generates an AutoCAD R12 ASCII DXF document for the given flowsheet sheet.
 * Note: DXF Y-axis points UP, whereas canvas Y-axis points DOWN, so we invert Y cleanly.
 */
export function exportFlowsheetToDxf(
  sheet: FlowsheetSheet,
  _tagRegistry?: Record<string, TagSpec>
): string {
  const boxes = new Map<string, ReturnType<typeof getNodeBox>>();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const n of sheet.nodes) {
    const b = getNodeBox(n);
    boxes.set(n.id, b);
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.w);
    maxY = Math.max(maxY, b.y + b.h);
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 800;
    maxY = 500;
  }

  const pad = 60;
  const x0 = minX - pad;
  const x1 = maxX + pad;
  const y0 = minY - pad;
  const y1 = maxY + pad + 55; // room for title block
  const flipY = (y: number) => Number((y1 - y).toFixed(2));

  const lines: string[] = [];
  const push = (code: number, value: string | number) => {
    lines.push(String(code), String(value));
  };

  // HEADER
  push(0, 'SECTION');
  push(2, 'HEADER');
  push(9, '$ACADVER');
  push(1, 'AC1009'); // AutoCAD R12 (universal compatibility)
  push(9, '$EXTMIN');
  push(10, x0.toFixed(2));
  push(20, '0.00');
  push(9, '$EXTMAX');
  push(10, x1.toFixed(2));
  push(20, (y1 - y0).toFixed(2));
  push(0, 'ENDSEC');

  // TABLES (Layers)
  const layers = ['EQUIPMENT', 'PIPING', 'INSTRUMENTS', 'VALVES', 'SAFETY', 'TEXT', 'TITLEBLOCK'];
  push(0, 'SECTION');
  push(2, 'TABLES');
  push(0, 'TABLE');
  push(2, 'LAYER');
  push(70, layers.length);
  for (const lyr of layers) {
    push(0, 'LAYER');
    push(2, lyr);
    push(70, 0);
    push(62, getLayerColor(lyr));
    push(6, 'CONTINUOUS');
  }
  push(0, 'ENDTAB');
  push(0, 'ENDSEC');

  // ENTITIES
  push(0, 'SECTION');
  push(2, 'ENTITIES');

  const addLine = (layer: string, ax: number, ay: number, bx: number, by: number) => {
    push(0, 'LINE');
    push(8, layer);
    push(10, ax.toFixed(2));
    push(20, flipY(ay));
    push(11, bx.toFixed(2));
    push(21, flipY(by));
  };

  const addRect = (layer: string, rx: number, ry: number, rw: number, rh: number) => {
    addLine(layer, rx, ry, rx + rw, ry);
    addLine(layer, rx + rw, ry, rx + rw, ry + rh);
    addLine(layer, rx + rw, ry + rh, rx, ry + rh);
    addLine(layer, rx, ry + rh, rx, ry);
  };

  const addCircle = (layer: string, cx: number, cy: number, r: number) => {
    push(0, 'CIRCLE');
    push(8, layer);
    push(10, cx.toFixed(2));
    push(20, flipY(cy));
    push(40, r.toFixed(2));
  };

  const addText = (layer: string, tx: number, ty: number, height: number, text: string) => {
    const clean = text.replace(/[\r\n]+/g, ' ').trim();
    if (!clean) return;
    push(0, 'TEXT');
    push(8, layer);
    push(10, tx.toFixed(2));
    push(20, flipY(ty));
    push(40, height.toFixed(2));
    push(1, clean);
  };

  // Drawing border + Title Block
  addRect('TITLEBLOCK', x0, y0, x1 - x0, y1 - y0);
  const tbW = Math.min(340, (x1 - x0) * 0.55);
  const tbH = 44;
  addRect('TITLEBLOCK', x1 - tbW, y1 - tbH, tbW, tbH);
  addText(
    'TITLEBLOCK',
    x1 - tbW + 8,
    y1 - tbH + 16,
    9,
    `${sheet.titleBlock.drawingNumber} (${sheet.discipline.toUpperCase()}) - ${sheet.titleBlock.sheetTitle}`
  );
  addText(
    'TITLEBLOCK',
    x1 - tbW + 8,
    y1 - tbH + 32,
    7,
    `${sheet.titleBlock.plantName} | ${sheet.titleBlock.revision} | ${sheet.titleBlock.issueDate}`
  );

  // Nodes
  for (const n of sheet.nodes) {
    const b = boxes.get(n.id)!;
    const layer = getCadLayer(n.data.kind);
    if (n.data.kind === 'sensor' || n.data.kind === 'controller' || n.data.kind === 'pump' || n.data.kind === 'compressor') {
      addCircle(layer, b.cx, b.cy, Math.min(b.w, b.h) * 0.32);
    } else if (n.data.kind === 'valve' || n.data.kind === 'gateValve') {
      // Bowtie valve geometry
      addLine(layer, b.x + 12, b.cy - 12, b.x + b.w - 12, b.cy + 12);
      addLine(layer, b.x + 12, b.cy + 12, b.x + b.w - 12, b.cy - 12);
      addLine(layer, b.x + 12, b.cy - 12, b.x + 12, b.cy + 12);
      addLine(layer, b.x + b.w - 12, b.cy - 12, b.x + b.w - 12, b.cy + 12);
    } else {
      addRect(layer, b.x + 8, b.y + 8, b.w - 16, b.h - 24);
    }
    addText('TEXT', b.x + 6, b.y + b.h - 2, 8, n.data.tagId);
  }

  // Orthogonal Pipes
  for (const e of sheet.edges) {
    const sb = boxes.get(e.source);
    const tb = boxes.get(e.target);
    if (!sb || !tb) continue;
    const poly = buildOrthogonalPolyline(sb.x + sb.w, sb.cy, tb.x, tb.cy, 'right', 'left', 18);
    const layer =
      e.data?.streamType === 'signal' || e.data?.streamType === 'electrical' || e.data?.streamType === 'pneumatic'
        ? 'INSTRUMENTS'
        : 'PIPING';
    for (let i = 0; i < poly.length - 1; i++) {
      addLine(layer, poly[i].x, poly[i].y, poly[i + 1].x, poly[i + 1].y);
    }
    const label = e.data?.stream?.lineNumber || e.data?.stream?.streamNo || '';
    if (label && poly.length >= 2) {
      const mid = poly[Math.floor(poly.length / 2)];
      addText('TEXT', mid.x + 4, mid.y - 4, 6.5, label);
    }
  }

  push(0, 'ENDSEC');
  push(0, 'EOF');
  return lines.join('\r\n');
}

/**
 * Generates a pure geometric Vector SVG (no <foreignObject>) with orthogonal
 * pipe line-jumps, ISA symbols, and engineering title block.
 */
export function exportFlowsheetToVectorSvg(
  sheet: FlowsheetSheet,
  _tagRegistry?: Record<string, TagSpec>
): string {
  const boxes = new Map<string, ReturnType<typeof getNodeBox>>();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const n of sheet.nodes) {
    const b = getNodeBox(n);
    boxes.set(n.id, b);
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.w);
    maxY = Math.max(maxY, b.y + b.h);
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 800;
    maxY = 500;
  }

  const pad = 54;
  const vbX = minX - pad;
  const vbY = minY - pad;
  const vbW = Math.max(640, maxX - minX + pad * 2);
  const vbH = Math.max(420, maxY - minY + pad * 2 + 56);

  // Precompute all edge polylines so horizontal pipes jump over vertical pipes
  const edgePolys = sheet.edges.map((e) => {
    const sb = boxes.get(e.source);
    const tb = boxes.get(e.target);
    if (!sb || !tb) return { edge: e, poly: [] };
    return {
      edge: e,
      poly: buildOrthogonalPolyline(sb.x + sb.w, sb.cy, tb.x, tb.cy, 'right', 'left', 18),
    };
  });

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vbX.toFixed(1)} ${vbY.toFixed(1)} ${vbW.toFixed(1)} ${vbH.toFixed(1)}" width="${Math.round(vbW)}" height="${Math.round(vbH)}">`
  );
  parts.push(
    `<defs><marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#0369a1"/></marker></defs>`
  );
  parts.push(`<rect x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}" fill="#ffffff"/>`);
  parts.push(
    `<rect x="${vbX + 12}" y="${vbY + 12}" width="${vbW - 24}" height="${vbH - 24}" fill="none" stroke="#1e293b" stroke-width="1.5"/>`
  );

  // Pipes with line-jumps
  parts.push('<g id="piping">');
  for (let idx = 0; idx < edgePolys.length; idx++) {
    const { edge, poly } = edgePolys[idx];
    if (poly.length < 2) continue;
    const otherPolys = edgePolys.filter((_, j) => j !== idx).map((p) => p.poly);
    const vSegs = extractVerticalSegments(otherPolys);
    const { path, labelX, labelY } = polylineToSvgPathWithJumps(poly, vSegs, 6);
    const st = edge.data?.streamType ?? 'process';
    const stroke =
      st === 'utility' ? '#0d9488' : st === 'signal' ? '#b45309' : st === 'electrical' ? '#7c3aed' : '#0369a1';
    const dash = st === 'signal' ? '6 4' : st === 'utility' ? '10 3 2 3' : st === 'electrical' ? '3 3' : '';
    parts.push(
      `<path d="${path}" fill="none" stroke="${stroke}" stroke-width="${st === 'process' ? 2.1 : 1.5}"${dash ? ` stroke-dasharray="${dash}"` : ''} marker-end="url(#arrow)"/>`
    );
    const lbl = edge.data?.stream?.lineNumber || edge.data?.stream?.streamNo || '';
    if (lbl) {
      parts.push(
        `<text x="${labelX.toFixed(1)}" y="${(labelY - 5).toFixed(1)}" text-anchor="middle" font-family="monospace" font-size="9" font-weight="700" fill="#0f172a">${escapeXml(lbl)}</text>`
      );
    }
  }
  parts.push('</g>');

  // Equipment & Instruments
  parts.push('<g id="equipment">');
  for (const n of sheet.nodes) {
    const b = boxes.get(n.id)!;
    const isInst = n.data.kind === 'sensor' || n.data.kind === 'controller' || n.data.kind === 'mfc';
    const isSafety = n.data.kind === 'psv' || n.data.kind === 'sis' || n.data.kind === 'flare';
    const stroke = isSafety ? '#dc2626' : isInst ? '#059669' : '#0f172a';
    if (n.data.kind === 'sensor' || n.data.kind === 'controller' || n.data.kind === 'pump') {
      const r = Math.min(b.w, b.h) * 0.32;
      parts.push(
        `<circle cx="${b.cx.toFixed(1)}" cy="${b.cy.toFixed(1)}" r="${r.toFixed(1)}" fill="#f8fafc" stroke="${stroke}" stroke-width="1.8"/>`
      );
      if (n.data.kind === 'controller') {
        parts.push(
          `<line x1="${(b.cx - r).toFixed(1)}" y1="${b.cy.toFixed(1)}" x2="${(b.cx + r).toFixed(1)}" y2="${b.cy.toFixed(1)}" stroke="${stroke}" stroke-width="1.2"/>`
        );
      }
    } else if (n.data.kind === 'valve' || n.data.kind === 'gateValve') {
      parts.push(
        `<polygon points="${(b.x + 12).toFixed(1)},${(b.cy - 12).toFixed(1)} ${b.cx.toFixed(1)},${b.cy.toFixed(1)} ${(b.x + 12).toFixed(1)},${(b.cy + 12).toFixed(1)}" fill="#fef3c7" stroke="${stroke}" stroke-width="1.6"/>`
      );
      parts.push(
        `<polygon points="${(b.x + b.w - 12).toFixed(1)},${(b.cy - 12).toFixed(1)} ${b.cx.toFixed(1)},${b.cy.toFixed(1)} ${(b.x + b.w - 12).toFixed(1)},${(b.cy + 12).toFixed(1)}" fill="#fef3c7" stroke="${stroke}" stroke-width="1.6"/>`
      );
    } else {
      parts.push(
        `<rect x="${(b.x + 8).toFixed(1)}" y="${(b.y + 8).toFixed(1)}" width="${(b.w - 16).toFixed(1)}" height="${(b.h - 24).toFixed(1)}" rx="6" fill="#f8fafc" stroke="${stroke}" stroke-width="1.8"/>`
      );
    }
    parts.push(
      `<text x="${b.cx.toFixed(1)}" y="${(b.y + b.h - 2).toFixed(1)}" text-anchor="middle" font-family="monospace" font-size="10" font-weight="700" fill="#0f172a">${escapeXml(n.data.tagId)}</text>`
    );
  }
  parts.push('</g>');

  // Title Block
  const tbW = Math.min(360, vbW - 32);
  const tbH = 44;
  const tbX = vbX + vbW - tbW - 12;
  const tbY = vbY + vbH - tbH - 12;
  parts.push('<g id="titleblock">');
  parts.push(
    `<rect x="${tbX.toFixed(1)}" y="${tbY.toFixed(1)}" width="${tbW.toFixed(1)}" height="${tbH}" fill="#f8fafc" stroke="#1e293b" stroke-width="1.2"/>`
  );
  parts.push(
    `<text x="${(tbX + 8).toFixed(1)}" y="${(tbY + 17).toFixed(1)}" font-family="monospace" font-size="10.5" font-weight="700" fill="#0f172a">${escapeXml(`${sheet.titleBlock.drawingNumber} (${sheet.discipline.toUpperCase()}) — ${sheet.titleBlock.sheetTitle}`)}</text>`
  );
  parts.push(
    `<text x="${(tbX + 8).toFixed(1)}" y="${(tbY + 33).toFixed(1)}" font-family="sans-serif" font-size="9" fill="#475569">${escapeXml(`${sheet.titleBlock.plantName} · ${sheet.titleBlock.revision} · ${sheet.titleBlock.issueDate}`)}</text>`
  );
  parts.push('</g>');
  parts.push('</svg>');

  return parts.join('\n');
}
