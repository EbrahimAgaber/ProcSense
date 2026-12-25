import type { PIDEdge, PIDNode, TagSpec } from '../types';

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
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
      };
    }
  | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Flowsheet file must be a JSON object.' };
  }
  if (!Array.isArray(raw.nodes)) {
    return { ok: false, error: 'Invalid flowsheet JSON: "nodes" must be an array.' };
  }
  for (let i = 0; i < raw.nodes.length; i += 1) {
    const n = raw.nodes[i];
    if (
      !isPlainObject(n) ||
      typeof n.id !== 'string' ||
      !n.id.trim() ||
      !isPlainObject(n.position) ||
      typeof n.position.x !== 'number' ||
      typeof n.position.y !== 'number' ||
      !isPlainObject(n.data)
    ) {
      return {
        ok: false,
        error: `Invalid flowsheet JSON: node at index ${i} is missing valid id, position, or data.`,
      };
    }
  }
  if (!Array.isArray(raw.edges)) {
    return { ok: false, error: 'Invalid flowsheet JSON: "edges" must be an array.' };
  }
  for (let i = 0; i < raw.edges.length; i += 1) {
    const e = raw.edges[i];
    if (
      !isPlainObject(e) ||
      typeof e.id !== 'string' ||
      typeof e.source !== 'string' ||
      typeof e.target !== 'string'
    ) {
      return {
        ok: false,
        error: `Invalid flowsheet JSON: edge at index ${i} is missing valid id, source, or target.`,
      };
    }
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
      nodes: raw.nodes as PIDNode[],
      edges: raw.edges as PIDEdge[],
      tagRegistry: raw.tagRegistry as Record<string, TagSpec>,
      faultNodeMap: raw.faultNodeMap as Record<string, string[]> | undefined,
    },
  };
}
