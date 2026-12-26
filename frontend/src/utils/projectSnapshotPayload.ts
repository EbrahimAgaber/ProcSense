import type {
  BatchMpcaResult,
  CapabilityResult,
  ClpmResult,
  DatasetInfo,
  DOEDesignType,
  DOEFactorSpec,
  DOERunRow,
  FlowsheetSheet,
  FopdtIdResult,
  GageRRResult,
  HypothesisResult,
  LogisticRegressionResult,
  MonteCarloRsmResult,
  MultiResponseRSMResult,
  MultiResponseSpec,
  NoiseStressTestResult,
  PCAResult,
  PIDEdge,
  PIDNode,
  PidSimulateResult,
  PLSResult,
  RegressionResult,
  ReliabilityResult,
  RSMResult,
  SPCResult,
  SupervisedFDDResult,
  TagSpec,
} from '../types';

export interface ProjectSaveStateSlice {
  projectName: string;
  dataset: DatasetInfo | null;
  nodes: PIDNode[];
  edges: PIDEdge[];
  tagRegistry: Record<string, TagSpec>;
  faultNodeMap: Record<string, string[]>;
  sheets: FlowsheetSheet[];
  activeSheetId: string;
  canvasTheme: 'dark' | 'blueprint';
  pcaResult: PCAResult | null;
  plsResult: PLSResult | null;
  supervisedResult: SupervisedFDDResult | null;
  noiseResult: NoiseStressTestResult | null;
  spcResult: SPCResult | null;
  capabilityResult: CapabilityResult | null;
  regressionResult: RegressionResult | null;
  hypothesisResult: HypothesisResult | null;
  gageRRResult: GageRRResult | null;
  reliabilityResult: ReliabilityResult | null;
  logisticResult: LogisticRegressionResult | null;
  batchMpcaResult: BatchMpcaResult | null;
  fopdtResult: FopdtIdResult | null;
  pidResult: PidSimulateResult | null;
  clpmResult: ClpmResult | null;
  monteCarloResult: MonteCarloRsmResult | null;
  doeDesignType: DOEDesignType;
  doeFactors: DOEFactorSpec[];
  doeRuns: DOERunRow[];
  doeResponseName: string;
  doeMultiResponses: MultiResponseSpec[];
  rsmResult: RSMResult | null;
  multiRsmResult: MultiResponseRSMResult | null;
}

/**
 * Pure serializer producing the complete `/api/projects/save` payload across all modules,
 * including multi-sheet P&ID with embedded PDF/image tracing underlays and all 16 analytics results.
 */
export function buildProjectSavePayload(
  st: ProjectSaveStateSlice,
  options?: { name?: string; description?: string }
): Record<string, unknown> {
  const cleanName = (options?.name ?? st.projectName ?? '').trim() || 'ProcSense Project';
  const cleanDesc = (options?.description ?? '').trim();

  // Ensure active sheet reflects the latest nodes/edges cleanly
  const syncedSheets = st.sheets.map((sh) =>
    sh.id === st.activeSheetId ? { ...sh, nodes: st.nodes, edges: st.edges } : sh
  );

  return {
    name: cleanName,
    description: cleanDesc || undefined,
    dataset_id: st.dataset?.dataset_id ?? null,
    pca_model_id: st.pcaResult?.model_id ?? null,
    pls_model_id: st.plsResult?.model_id ?? null,
    pid: {
      nodes: st.nodes,
      edges: st.edges,
      tagRegistry: st.tagRegistry,
      faultNodeMap: st.faultNodeMap,
      sheets: syncedSheets,
      activeSheetId: st.activeSheetId,
      theme: st.canvasTheme === 'dark' ? 'dark' : 'light',
    },
    analytics: {
      pcaResult: st.pcaResult,
      plsResult: st.plsResult,
      supervisedResult: st.supervisedResult,
      noiseStressResult: st.noiseResult,
      spcResult: st.spcResult,
      capabilityResult: st.capabilityResult,
      regressionResult: st.regressionResult,
      hypothesisResult: st.hypothesisResult,
      gageRRResult: st.gageRRResult,
      reliabilityResult: st.reliabilityResult,
      logisticResult: st.logisticResult,
      batchMpcaResult: st.batchMpcaResult,
      fopdtResult: st.fopdtResult,
      pidResult: st.pidResult,
      clpmResult: st.clpmResult,
      monteCarloResult: st.monteCarloResult,
    },
    doe:
      st.doeRuns.length > 0 || st.rsmResult || st.multiRsmResult
        ? {
            designType: st.doeDesignType,
            factors: st.doeFactors,
            runs: st.doeRuns,
            responseName: st.doeResponseName,
            multiResponses: st.doeMultiResponses,
            rsmResult: st.rsmResult,
            multiRsmResult: st.multiRsmResult,
          }
        : null,
  };
}
