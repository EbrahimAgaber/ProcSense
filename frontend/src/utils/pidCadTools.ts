import type { PIDEdge, PIDNode, PIDNodeKind, TagSpec } from '../types';

export type PIDLayerId = 'equipment' | 'piping' | 'instrumentation' | 'underlay';

export interface PIDLayerConfig {
  visible: boolean;
  locked: boolean;
}

export type PIDLayerState = Record<PIDLayerId, PIDLayerConfig>;

export interface PIDLayerMeta {
  id: PIDLayerId;
  label: string;
  description: string;
  swatch: string;
}

export const PID_LAYER_LIST: PIDLayerMeta[] = [
  { id: 'equipment', label: 'Equipment & Valves', description: 'Reactors, columns, pumps, exchangers, vessels & valves', swatch: '#2563EB' },
  { id: 'piping', label: 'Process & Utility Piping', description: 'Main process lines, utilities, stream flags & OPC connectors', swatch: '#0D9488' },
  { id: 'instrumentation', label: 'Instrumentation & Control', description: 'Transmitters, controllers, SIS/PSV & control signal lines', swatch: '#D97706' },
  { id: 'underlay', label: 'Reference Underlay', description: 'Imported PDF blueprint or image tracing layer', swatch: '#64748B' },
];

export const DEFAULT_PID_LAYERS: PIDLayerState = {
  equipment: { visible: true, locked: false },
  piping: { visible: true, locked: false },
  instrumentation: { visible: true, locked: false },
  underlay: { visible: true, locked: false },
};

const INSTRUMENT_NODE_KINDS = new Set<PIDNodeKind>([
  'sensor',
  'controller',
  'sis',
  'psv',
  'mfc',
  'gcAnalyzer',
]);

const PIPING_NODE_KINDS = new Set<PIDNodeKind>(['offPageConnector', 'streamFlag']);

export function classifyNodeLayer(node: PIDNode): Exclude<PIDLayerId, 'underlay'> {
  if (INSTRUMENT_NODE_KINDS.has(node.data.kind)) return 'instrumentation';
  if (PIPING_NODE_KINDS.has(node.data.kind)) return 'piping';
  return 'equipment';
}

export function classifyEdgeLayer(edge: PIDEdge): 'piping' | 'instrumentation' {
  const st = edge.data?.streamType ?? 'process';
  if (st === 'signal' || st === 'electrical' || st === 'pneumatic') {
    return 'instrumentation';
  }
  return 'piping';
}

export type AlignMode = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom';
export type DistributeAxis = 'horizontal' | 'vertical';

function estimateNodeSize(node: PIDNode): { width: number; height: number } {
  const measuredW = (node as PIDNode & { measured?: { width?: number; height?: number } }).measured?.width;
  const measuredH = (node as PIDNode & { measured?: { width?: number; height?: number } }).measured?.height;
  if (measuredW && measuredH) {
    return { width: measuredW, height: measuredH };
  }
  switch (node.data.kind) {
    case 'column':
      return { width: 92, height: 180 };
    case 'cstr':
    case 'tank':
    case 'separator':
    case 'boiler':
    case 'autoclave':
      return { width: 112, height: 118 };
    case 'heatExchanger':
    case 'heater':
    case 'condenser':
    case 'tubeFurnace':
      return { width: 104, height: 84 };
    case 'sensor':
    case 'controller':
    case 'sis':
    case 'psv':
      return { width: 64, height: 64 };
    case 'valve':
    case 'checkValve':
    case 'gateValve':
      return { width: 72, height: 64 };
    default:
      return { width: 88, height: 84 };
  }
}

export function alignNodesByMode(
  nodes: readonly PIDNode[],
  selectedIds: readonly string[],
  mode: AlignMode
): PIDNode[] {
  const selSet = new Set(selectedIds);
  const targets = nodes.filter((n) => selSet.has(n.id));
  if (targets.length < 2) return [...nodes];

  const boxes = targets.map((n) => {
    const sz = estimateNodeSize(n);
    return {
      id: n.id,
      left: n.position.x,
      right: n.position.x + sz.width,
      centerX: n.position.x + sz.width / 2,
      top: n.position.y,
      bottom: n.position.y + sz.height,
      centerY: n.position.y + sz.height / 2,
      width: sz.width,
      height: sz.height,
    };
  });

  const minLeft = Math.min(...boxes.map((b) => b.left));
  const maxRight = Math.max(...boxes.map((b) => b.right));
  const avgCenterX = (minLeft + maxRight) / 2;
  const minTop = Math.min(...boxes.map((b) => b.top));
  const maxBottom = Math.max(...boxes.map((b) => b.bottom));
  const avgCenterY = (minTop + maxBottom) / 2;

  const boxById = new Map(boxes.map((b) => [b.id, b]));

  return nodes.map((node) => {
    const box = boxById.get(node.id);
    if (!box) return node;
    let nextX = node.position.x;
    let nextY = node.position.y;
    switch (mode) {
      case 'left':
        nextX = minLeft;
        break;
      case 'centerX':
        nextX = Math.round(avgCenterX - box.width / 2);
        break;
      case 'right':
        nextX = Math.round(maxRight - box.width);
        break;
      case 'top':
        nextY = minTop;
        break;
      case 'centerY':
        nextY = Math.round(avgCenterY - box.height / 2);
        break;
      case 'bottom':
        nextY = Math.round(maxBottom - box.height);
        break;
    }
    return {
      ...node,
      position: { x: nextX, y: nextY },
    };
  });
}

export function distributeNodesByAxis(
  nodes: readonly PIDNode[],
  selectedIds: readonly string[],
  axis: DistributeAxis
): PIDNode[] {
  const selSet = new Set(selectedIds);
  const targets = nodes.filter((n) => selSet.has(n.id));
  if (targets.length < 3) return [...nodes];

  const entries = targets.map((n) => {
    const sz = estimateNodeSize(n);
    return {
      id: n.id,
      centerX: n.position.x + sz.width / 2,
      centerY: n.position.y + sz.height / 2,
      width: sz.width,
      height: sz.height,
    };
  });

  entries.sort((a, b) => (axis === 'horizontal' ? a.centerX - b.centerX : a.centerY - b.centerY));

  const first = entries[0];
  const last = entries[entries.length - 1];
  const span =
    axis === 'horizontal' ? last.centerX - first.centerX : last.centerY - first.centerY;
  const step = span / (entries.length - 1);

  const posOverrides = new Map<string, { x?: number; y?: number }>();
  for (let i = 1; i < entries.length - 1; i++) {
    const item = entries[i];
    if (axis === 'horizontal') {
      const targetCenter = first.centerX + step * i;
      posOverrides.set(item.id, { x: Math.round(targetCenter - item.width / 2) });
    } else {
      const targetCenter = first.centerY + step * i;
      posOverrides.set(item.id, { y: Math.round(targetCenter - item.height / 2) });
    }
  }

  return nodes.map((node) => {
    const ov = posOverrides.get(node.id);
    if (!ov) return node;
    return {
      ...node,
      position: {
        x: ov.x ?? node.position.x,
        y: ov.y ?? node.position.y,
      },
    };
  });
}

export function allocateNextTagId(baseTagId: string, existingTags: ReadonlySet<string>): string {
  const match = /^(.*?)(\d+)$/.exec(baseTagId.trim());
  if (match) {
    const prefix = match[1];
    const numStr = match[2];
    const width = numStr.length;
    let n = Number(numStr) + 1;
    while (n < 100_000) {
      const candidate = `${prefix}${String(n).padStart(width, '0')}`;
      if (!existingTags.has(candidate)) return candidate;
      n += 1;
    }
  }
  let suffix = 2;
  while (suffix < 1000) {
    const candidate = `${baseTagId}-${suffix}`;
    if (!existingTags.has(candidate)) return candidate;
    suffix += 1;
  }
  return `${baseTagId}-copy`;
}

export function cloneSelectionForPaste(params: {
  sourceNodes: readonly PIDNode[];
  sourceEdges: readonly PIDEdge[];
  sourceTagSpecs: Readonly<Record<string, TagSpec>>;
  existingNodeIds: ReadonlySet<string>;
  existingTagIds: ReadonlySet<string>;
  offsetX?: number;
  offsetY?: number;
}): {
  newNodes: PIDNode[];
  newEdges: PIDEdge[];
  newTagSpecs: Record<string, TagSpec>;
} {
  const {
    sourceNodes,
    sourceEdges,
    sourceTagSpecs,
    existingNodeIds,
    existingTagIds,
    offsetX = 48,
    offsetY = 48,
  } = params;

  const usedNodeIds = new Set(existingNodeIds);
  const usedTagIds = new Set(existingTagIds);
  const oldToNewNodeId = new Map<string, string>();
  const newNodes: PIDNode[] = [];
  const newTagSpecs: Record<string, TagSpec> = {};
  const stamp = Date.now().toString(36);

  for (let i = 0; i < sourceNodes.length; i++) {
    const orig = sourceNodes[i];
    const nextTagId = allocateNextTagId(orig.data.tagId, usedTagIds);
    usedTagIds.add(nextTagId);

    let nextNodeId = nextTagId.toLowerCase().replace(/[^a-z0-9_-]/g, '-');
    if (!nextNodeId || usedNodeIds.has(nextNodeId)) {
      nextNodeId = `${orig.id}-copy-${stamp}-${i}`;
    }
    usedNodeIds.add(nextNodeId);
    oldToNewNodeId.set(orig.id, nextNodeId);

    newNodes.push({
      ...orig,
      id: nextNodeId,
      selected: true,
      position: {
        x: Math.round(orig.position.x + offsetX),
        y: Math.round(orig.position.y + offsetY),
      },
      data: {
        ...orig.data,
        tagId: nextTagId,
      },
    });

    const origSpec = sourceTagSpecs[orig.data.tagId];
    if (origSpec) {
      newTagSpecs[nextTagId] = {
        ...origSpec,
        tagId: nextTagId,
        nodeId: nextNodeId,
        mappedColumn: undefined,
      };
    }
  }

  const newEdges: PIDEdge[] = [];
  for (let i = 0; i < sourceEdges.length; i++) {
    const e = sourceEdges[i];
    const newSource = oldToNewNodeId.get(e.source);
    const newTarget = oldToNewNodeId.get(e.target);
    if (!newSource || !newTarget) continue;
    newEdges.push({
      ...e,
      id: `edge-${newSource}-${newTarget}-${stamp}-${i}`,
      source: newSource,
      target: newTarget,
      selected: false,
      data: e.data
        ? {
            ...e.data,
            stream: e.data.stream ? { ...e.data.stream } : undefined,
          }
        : undefined,
    });
  }

  return { newNodes, newEdges, newTagSpecs };
}
