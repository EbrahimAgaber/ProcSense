/**
 * ISA-5.1 / ISO 10628 P&ID Engineering Design Rule Checker (DRC)
 * and Auto-Generated Engineering Schedules (Equipment List, Instrument Index, Line List)
 * with formula-injection-safe CSV export.
 */

import type { FlowsheetSheet, PIDNodeKind, TagSpec } from '../types';

export type RuleSeverity = 'error' | 'warning' | 'info';

export interface PidRuleFinding {
  id: string;
  code: string;
  severity: RuleSeverity;
  sheetId: string;
  sheetName: string;
  nodeId?: string;
  edgeId?: string;
  tag?: string;
  message: string;
  recommendation: string;
}

export interface EquipmentListRow {
  sheet: string;
  tag: string;
  kind: PIDNodeKind;
  label: string;
  description: string;
  failSafe: string;
  mappedColumn: string;
}

export interface InstrumentIndexRow {
  sheet: string;
  tag: string;
  instrumentClass: string;
  description: string;
  units: string;
  lo: string;
  hi: string;
  lolo: string;
  hihi: string;
  mappedColumn: string;
}

export interface LineListRow {
  sheet: string;
  streamNo: string;
  lineNumber: string;
  fromTag: string;
  toTag: string;
  service: string;
  nominalSize: string;
  pipeSpec: string;
  insulation: string;
  phase: string;
  massFlowKgH: string;
  temperatureC: string;
  pressureBar: string;
}

const PRESSURIZED_VESSEL_KINDS = new Set<PIDNodeKind>([
  'cstr',
  'column',
  'separator',
  'boiler',
  'autoclave',
  'fixedBedReactor',
]);

const INSTRUMENT_KINDS = new Set<PIDNodeKind>([
  'sensor',
  'controller',
  'sis',
  'mfc',
  'gcAnalyzer',
]);

const NON_EQUIPMENT_KINDS = new Set<PIDNodeKind>([
  'sensor',
  'controller',
  'sis',
  'offPageConnector',
  'streamFlag',
]);

export function runPidDesignRuleCheck(
  sheets: FlowsheetSheet[],
  tagRegistry: Record<string, TagSpec>
): PidRuleFinding[] {
  const findings: PidRuleFinding[] = [];
  const globalTagUsage = new Map<string, Array<{ sheetId: string; sheetName: string; nodeId: string }>>();
  const sheetIds = new Set(sheets.map((s) => s.id));

  for (const sheet of sheets) {
    const incidentCount = new Map<string, number>();
    const adjacentKinds = new Map<string, Set<PIDNodeKind>>();
    const nodeById = new Map(sheet.nodes.map((n) => [n.id, n]));

    for (const n of sheet.nodes) {
      incidentCount.set(n.id, 0);
      adjacentKinds.set(n.id, new Set());
      const tag = (n.data.tagId || '').trim();
      if (tag && n.data.kind !== 'streamFlag' && n.data.kind !== 'offPageConnector') {
        const list = globalTagUsage.get(tag) ?? [];
        list.push({ sheetId: sheet.id, sheetName: sheet.name, nodeId: n.id });
        globalTagUsage.set(tag, list);
      }
    }

    for (const e of sheet.edges) {
      incidentCount.set(e.source, (incidentCount.get(e.source) ?? 0) + 1);
      incidentCount.set(e.target, (incidentCount.get(e.target) ?? 0) + 1);
      const srcNode = nodeById.get(e.source);
      const tgtNode = nodeById.get(e.target);
      if (srcNode && tgtNode) {
        adjacentKinds.get(e.source)?.add(tgtNode.data.kind);
        adjacentKinds.get(e.target)?.add(srcNode.data.kind);
      }

      // Rule PID-LINE-01: P&ID process lines should carry a Line Number or Nominal Size
      const st = e.data?.streamType ?? 'process';
      if (sheet.discipline === 'pid' && (st === 'process' || st === 'utility')) {
        const lineNo = e.data?.stream?.lineNumber?.trim();
        const size = e.data?.stream?.nominalSize?.trim();
        if (!lineNo && !size) {
          findings.push({
            id: `line-${sheet.id}-${e.id}`,
            code: 'PID-LINE-01',
            severity: 'info',
            sheetId: sheet.id,
            sheetName: sheet.name,
            edgeId: e.id,
            tag: e.data?.stream?.streamNo || e.id,
            message: `Process/utility pipe (${srcNode?.data.tagId ?? e.source} → ${tgtNode?.data.tagId ?? e.target}) has no Line Number or Nominal Size.`,
            recommendation: 'Assign an ISO line number (e.g. 4"-P-101-CS150) in the Stream Table Drawer.',
          });
        }
      }
    }

    const sheetHasAnyPsv = sheet.nodes.some((n) => n.data.kind === 'psv');

    for (const n of sheet.nodes) {
      const tag = n.data.tagId || n.id;
      const deg = incidentCount.get(n.id) ?? 0;

      // Rule PID-CONN-01: Unconnected / dangling node
      if (deg === 0 && n.data.kind !== 'streamFlag') {
        findings.push({
          id: `unconn-${sheet.id}-${n.id}`,
          code: 'PID-CONN-01',
          severity: 'warning',
          sheetId: sheet.id,
          sheetName: sheet.name,
          nodeId: n.id,
          tag,
          message: `Node '${tag}' (${n.data.label}) is not connected to any pipe or signal line.`,
          recommendation: 'Connect nozzles to upstream/downstream equipment or remove unused symbol.',
        });
      }

      // Rule PID-SAFE-01: Pressurized vessel missing attached PSV / relief protection
      if (PRESSURIZED_VESSEL_KINDS.has(n.data.kind)) {
        const neighbors = adjacentKinds.get(n.id);
        const hasLocalPsv = neighbors?.has('psv') || neighbors?.has('flare');
        if (!hasLocalPsv && !sheetHasAnyPsv) {
          findings.push({
            id: `psv-${sheet.id}-${n.id}`,
            code: 'PID-SAFE-01',
            severity: 'error',
            sheetId: sheet.id,
            sheetName: sheet.name,
            nodeId: n.id,
            tag,
            message: `Pressurized vessel '${tag}' (${n.data.label}) has no Pressure Safety Valve (PSV) or relief header on this sheet.`,
            recommendation: 'Add a PSV (ASME Sec. VIII / API 520) connected to the vessel overhead nozzle.',
          });
        }
      }

      // Rule PID-VALVE-01: Control valve missing fail-safe position (FC / FO / FL)
      if (n.data.kind === 'valve' && !n.data.failSafe) {
        findings.push({
          id: `fs-${sheet.id}-${n.id}`,
          code: 'PID-VALVE-01',
          severity: 'warning',
          sheetId: sheet.id,
          sheetName: sheet.name,
          nodeId: n.id,
          tag,
          message: `Control valve '${tag}' has no fail-safe action (FC / FO / FL) specified.`,
          recommendation: 'Select Fail-Closed (FC), Fail-Open (FO), or Fail-Last (FL) in Tag Inspector.',
        });
      }

      // Rule PID-OPC-01: Off-Page Connector missing valid linked sheet
      if (n.data.kind === 'offPageConnector') {
        if (!n.data.linkedSheetId || !sheetIds.has(n.data.linkedSheetId)) {
          findings.push({
            id: `opc-${sheet.id}-${n.id}`,
            code: 'PID-OPC-01',
            severity: 'error',
            sheetId: sheet.id,
            sheetName: sheet.name,
            nodeId: n.id,
            tag,
            message: `Off-Page Connector '${tag}' does not point to a valid target sheet.`,
            recommendation: 'Link this connector to an existing drawing sheet in Tag Inspector.',
          });
        }
      }

      // Rule ISA-TAG-02: Instrument missing engineering units in Tag Registry
      if (INSTRUMENT_KINDS.has(n.data.kind)) {
        const spec = tagRegistry[tag];
        if (!spec || !spec.units?.trim()) {
          findings.push({
            id: `units-${sheet.id}-${n.id}`,
            code: 'ISA-TAG-02',
            severity: 'info',
            sheetId: sheet.id,
            sheetName: sheet.name,
            nodeId: n.id,
            tag,
            message: `Instrument '${tag}' has no engineering units defined in the Tag Registry.`,
            recommendation: 'Define engineering units (e.g. K, bar, L/min, sccm) for live monitoring & audit reports.',
          });
        }
      }
    }
  }

  // Rule ISA-TAG-01: Duplicate Tag IDs
  for (const [tag, usages] of globalTagUsage.entries()) {
    if (usages.length > 1) {
      for (const u of usages) {
        findings.push({
          id: `dup-${u.sheetId}-${u.nodeId}`,
          code: 'ISA-TAG-01',
          severity: 'error',
          sheetId: u.sheetId,
          sheetName: u.sheetName,
          nodeId: u.nodeId,
          tag,
          message: `Duplicate ISA tag '${tag}' appears ${usages.length} times across the flowsheet.`,
          recommendation: 'Rename duplicate tags so every equipment/instrument loop has a unique identifier.',
        });
      }
    }
  }

  // Rule PID-MB-01 / PID-MB-02: Automated per-block Mass-Balance Closure Check
  for (const mb of runMassBalanceCheck(sheets)) {
    if (mb.status === 'closed') continue;
    findings.push({
      id: `mb-${mb.sheetId}-${mb.nodeId}`,
      code: mb.status === 'error' ? 'PID-MB-02' : 'PID-MB-01',
      severity: mb.status === 'error' ? 'error' : 'warning',
      sheetId: mb.sheetId,
      sheetName: mb.sheetName,
      nodeId: mb.nodeId,
      tag: mb.tag,
      message: `Mass balance mismatch around '${mb.tag}': In = ${mb.inKgH.toFixed(1)} kg/h, Out = ${mb.outKgH.toFixed(1)} kg/h (Δ = ${mb.deltaKgH >= 0 ? '+' : ''}${mb.deltaKgH.toFixed(1)} kg/h, ${mb.relErrorPct.toFixed(2)}%).`,
      recommendation: 'Verify Aspen/H&MB stream mass flows or missing purge/vent/recycle streams in the Stream Table Drawer.',
    });
  }

  const order: Record<RuleSeverity, number> = { error: 0, warning: 1, info: 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity]);
  return findings;
}

export interface MassBalanceBlockResult {
  sheetId: string;
  sheetName: string;
  nodeId: string;
  tag: string;
  label: string;
  inStreams: number;
  outStreams: number;
  inKgH: number;
  outKgH: number;
  deltaKgH: number;
  relErrorPct: number;
  status: 'closed' | 'warning' | 'error';
}

export function runMassBalanceCheck(sheets: FlowsheetSheet[]): MassBalanceBlockResult[] {
  const results: MassBalanceBlockResult[] = [];
  for (const sheet of sheets) {
    const inFlow = new Map<string, { sum: number; count: number; totalEdges: number }>();
    const outFlow = new Map<string, { sum: number; count: number; totalEdges: number }>();

    for (const e of sheet.edges) {
      const st = e.data?.streamType ?? 'process';
      if (st !== 'process') continue;
      const m = e.data?.stream?.massFlowKgH;
      const hasNum = typeof m === 'number' && Number.isFinite(m);

      const inAcc = inFlow.get(e.target) ?? { sum: 0, count: 0, totalEdges: 0 };
      inAcc.totalEdges += 1;
      if (hasNum) {
        inAcc.sum += m;
        inAcc.count += 1;
      }
      inFlow.set(e.target, inAcc);

      const outAcc = outFlow.get(e.source) ?? { sum: 0, count: 0, totalEdges: 0 };
      outAcc.totalEdges += 1;
      if (hasNum) {
        outAcc.sum += m;
        outAcc.count += 1;
      }
      outFlow.set(e.source, outAcc);
    }

    for (const n of sheet.nodes) {
      if (NON_EQUIPMENT_KINDS.has(n.data.kind)) continue;
      const inAcc = inFlow.get(n.id);
      const outAcc = outFlow.get(n.id);
      if (!inAcc || !outAcc || inAcc.count === 0 || outAcc.count === 0) continue;
      // Only flag when every connected inlet and outlet process stream has a known mass flow
      if (inAcc.count < inAcc.totalEdges || outAcc.count < outAcc.totalEdges) continue;

      const denom = Math.max(Math.abs(inAcc.sum), Math.abs(outAcc.sum), 1e-9);
      const deltaKgH = outAcc.sum - inAcc.sum;
      const relErrorPct = (Math.abs(deltaKgH) / denom) * 100;
      const status: MassBalanceBlockResult['status'] =
        relErrorPct > 5 ? 'error' : relErrorPct > 1 ? 'warning' : 'closed';

      results.push({
        sheetId: sheet.id,
        sheetName: sheet.name,
        nodeId: n.id,
        tag: n.data.tagId || n.id,
        label: n.data.label,
        inStreams: inAcc.count,
        outStreams: outAcc.count,
        inKgH: Number(inAcc.sum.toFixed(2)),
        outKgH: Number(outAcc.sum.toFixed(2)),
        deltaKgH: Number(deltaKgH.toFixed(2)),
        relErrorPct: Number(relErrorPct.toFixed(2)),
        status,
      });
    }
  }
  return results;
}

export function buildEquipmentList(
  sheets: FlowsheetSheet[],
  tagRegistry: Record<string, TagSpec>
): EquipmentListRow[] {
  const rows: EquipmentListRow[] = [];
  for (const sheet of sheets) {
    for (const n of sheet.nodes) {
      if (NON_EQUIPMENT_KINDS.has(n.data.kind)) continue;
      const spec = tagRegistry[n.data.tagId];
      rows.push({
        sheet: sheet.titleBlock.drawingNumber || sheet.name,
        tag: n.data.tagId,
        kind: n.data.kind,
        label: n.data.label,
        description: spec?.description || n.data.label,
        failSafe: n.data.failSafe || '—',
        mappedColumn: spec?.mappedColumn || '—',
      });
    }
  }
  return rows;
}

export function buildInstrumentIndex(
  sheets: FlowsheetSheet[],
  tagRegistry: Record<string, TagSpec>
): InstrumentIndexRow[] {
  const rows: InstrumentIndexRow[] = [];
  for (const sheet of sheets) {
    for (const n of sheet.nodes) {
      if (!INSTRUMENT_KINDS.has(n.data.kind)) continue;
      const spec = tagRegistry[n.data.tagId];
      rows.push({
        sheet: sheet.titleBlock.drawingNumber || sheet.name,
        tag: n.data.tagId,
        instrumentClass: spec?.instrumentClass || 'CUSTOM',
        description: spec?.description || n.data.label,
        units: spec?.units || '—',
        lo: spec?.lo !== undefined ? String(spec.lo) : '—',
        hi: spec?.hi !== undefined ? String(spec.hi) : '—',
        lolo: spec?.lolo !== undefined ? String(spec.lolo) : '—',
        hihi: spec?.hihi !== undefined ? String(spec.hihi) : '—',
        mappedColumn: spec?.mappedColumn || '—',
      });
    }
  }
  return rows;
}

export function buildLineList(sheets: FlowsheetSheet[]): LineListRow[] {
  const rows: LineListRow[] = [];
  for (const sheet of sheets) {
    const nodeMap = new Map(sheet.nodes.map((n) => [n.id, n]));
    for (const e of sheet.edges) {
      const st = e.data?.streamType ?? 'process';
      if (st === 'signal' || st === 'electrical' || st === 'pneumatic') continue;
      const s = e.data?.stream;
      rows.push({
        sheet: sheet.titleBlock.drawingNumber || sheet.name,
        streamNo: s?.streamNo || '—',
        lineNumber: s?.lineNumber || '—',
        fromTag: nodeMap.get(e.source)?.data.tagId ?? e.source,
        toTag: nodeMap.get(e.target)?.data.tagId ?? e.target,
        service: s?.name || st.toUpperCase(),
        nominalSize: s?.nominalSize || '—',
        pipeSpec: s?.pipeSpec || '—',
        insulation: s?.insulation || 'None',
        phase: s?.phase || '—',
        massFlowKgH: s?.massFlowKgH !== null && s?.massFlowKgH !== undefined ? String(s.massFlowKgH) : '—',
        temperatureC: s?.temperatureC !== null && s?.temperatureC !== undefined ? String(s.temperatureC) : '—',
        pressureBar: s?.pressureBar !== null && s?.pressureBar !== undefined ? String(s.pressureBar) : '—',
      });
    }
  }
  return rows;
}

const FORMULA_PREFIXES = new Set(['=', '+', '-', '@', '\t', '\r']);

function csvCell(val: unknown): string {
  const raw = val === null || val === undefined ? '' : String(val);
  const safe = raw.length > 0 && FORMULA_PREFIXES.has(raw[0]) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function rowsToSafeCsv<T extends object>(headers: Array<{ key: keyof T; label: string }>, rows: T[]): string {
  const lines = [
    headers.map((h) => csvCell(h.label)).join(','),
    ...rows.map((r) => headers.map((h) => csvCell(r[h.key])).join(',')),
  ];
  return lines.join('\r\n');
}
