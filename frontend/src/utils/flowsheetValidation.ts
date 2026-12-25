import type { DrawingTitleBlock, FlowsheetSheet, PIDEdge, PIDNode, TagSpec } from '../types';

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function validateNodeArray(arr: unknown, label: string): string | null {
  if (!Array.isArray(arr)) {
    return `Invalid flowsheet JSON: "${label}" must be an array.`;
  }
  for (let i = 0; i < arr.length; i += 1) {
    const n = arr[i];
    if (
      !isPlainObject(n) ||
      typeof n.id !== 'string' ||
      !n.id.trim() ||
      !isPlainObject(n.position) ||
      typeof n.position.x !== 'number' ||
      typeof n.position.y !== 'number' ||
      !isPlainObject(n.data)
    ) {
      return `Invalid flowsheet JSON: node at index ${i} in "${label}" is missing valid id, position, or data.`;
    }
  }
  return null;
}

function validateEdgeArray(arr: unknown, label: string): string | null {
  if (!Array.isArray(arr)) {
    return `Invalid flowsheet JSON: "${label}" must be an array.`;
  }
  for (let i = 0; i < arr.length; i += 1) {
    const e = arr[i];
    if (
      !isPlainObject(e) ||
      typeof e.id !== 'string' ||
      typeof e.source !== 'string' ||
      typeof e.target !== 'string'
    ) {
      return `Invalid flowsheet JSON: edge at index ${i} in "${label}" is missing valid id, source, or target.`;
    }
  }
  return null;
}

export function createDefaultTitleBlock(
  overrides: Partial<DrawingTitleBlock> = {}
): DrawingTitleBlock {
  return {
    drawingNumber: 'PID-100-001',
    sheetTitle: 'Process & Instrumentation Diagram',
    plantName: 'ProcSense Specialty Chemicals Complex',
    revision: 'Rev 0',
    drawnBy: 'Process Eng.',
    checkedBy: 'Lead Eng.',
    approvedBy: 'Plant Mgr.',
    issueDate: new Date().toISOString().slice(0, 10),
    scale: 'NTS',
    notes: 'Dimensions & elevations NTS unless noted. Tags per ISA-5.1.',
    ...overrides,
  };
}

export function validateFlowsheetPayload(
  raw: unknown
):
  | {
      ok: true;
      data: {
        nodes: PIDNode[];
        edges: PIDEdge[];
        tagRegistry: Record<string, TagSpec>;
        faultNodeMap?: Record<string, string[]>;
        sheets?: FlowsheetSheet[];
        activeSheetId?: string;
      };
    }
  | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Flowsheet file must be a JSON object.' };
  }

  let validatedSheets: FlowsheetSheet[] | undefined;
  if (raw.sheets !== undefined) {
    if (!Array.isArray(raw.sheets) || raw.sheets.length === 0) {
      return { ok: false, error: 'Invalid flowsheet JSON: "sheets" must be a non-empty array.' };
    }
    validatedSheets = [];
    for (let sIdx = 0; sIdx < raw.sheets.length; sIdx += 1) {
      const sh = raw.sheets[sIdx];
      if (!isPlainObject(sh) || typeof sh.id !== 'string' || !sh.id.trim() || typeof sh.name !== 'string') {
        return { ok: false, error: `Invalid flowsheet JSON: sheet at index ${sIdx} is missing valid id or name.` };
      }
      const nErr = validateNodeArray(sh.nodes, `sheets[${sIdx}].nodes`);
      if (nErr) return { ok: false, error: nErr };
      const eErr = validateEdgeArray(sh.edges, `sheets[${sIdx}].edges`);
      if (eErr) return { ok: false, error: eErr };
      const discipline =
        sh.discipline === 'pfd'
          ? 'pfd'
          : sh.discipline === 'experimental'
            ? 'experimental'
            : 'pid';
      const tb = isPlainObject(sh.titleBlock)
        ? createDefaultTitleBlock(sh.titleBlock as Partial<DrawingTitleBlock>)
        : createDefaultTitleBlock({
            drawingNumber: `${discipline.toUpperCase()}-${100 + sIdx * 100}-001`,
            sheetTitle: sh.name,
          });
      validatedSheets.push({
        id: sh.id,
        name: sh.name,
        discipline,
        nodes: sh.nodes as PIDNode[],
        edges: sh.edges as PIDEdge[],
        titleBlock: tb,
      });
    }
  }

  let nodes: PIDNode[];
  let edges: PIDEdge[];
  if (validatedSheets) {
    const activeId = typeof raw.activeSheetId === 'string' ? raw.activeSheetId : validatedSheets[0].id;
    const activeSheet = validatedSheets.find((s) => s.id === activeId) ?? validatedSheets[0];
    nodes = activeSheet.nodes;
    edges = activeSheet.edges;
  } else {
    const nErr = validateNodeArray(raw.nodes, 'nodes');
    if (nErr) return { ok: false, error: nErr };
    const eErr = validateEdgeArray(raw.edges, 'edges');
    if (eErr) return { ok: false, error: eErr };
    nodes = raw.nodes as PIDNode[];
    edges = raw.edges as PIDEdge[];
  }

  if (!isPlainObject(raw.tagRegistry)) {
    return { ok: false, error: 'Invalid flowsheet JSON: "tagRegistry" must be an object.' };
  }
  if (raw.faultNodeMap !== undefined) {
    if (!isPlainObject(raw.faultNodeMap)) {
      return { ok: false, error: 'Invalid flowsheet JSON: "faultNodeMap" must be an object.' };
    }
    for (const [k, v] of Object.entries(raw.faultNodeMap)) {
      if (!Array.isArray(v) || !v.every((item) => typeof item === 'string')) {
        return {
          ok: false,
          error: `Invalid flowsheet JSON: faultNodeMap["${k}"] must be an array of node IDs.`,
        };
      }
    }
  }

  return {
    ok: true,
    data: {
      nodes,
      edges,
      tagRegistry: raw.tagRegistry as Record<string, TagSpec>,
      faultNodeMap: raw.faultNodeMap as Record<string, string[]> | undefined,
      sheets: validatedSheets,
      activeSheetId: typeof raw.activeSheetId === 'string' ? raw.activeSheetId : validatedSheets?.[0]?.id,
    },
  };
}
