import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  Download,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FlaskConical,
  FolderOpen,
  HardDrive,
  LayoutGrid,
  List,
  Loader2,
  Microscope,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Table2,
  Trash2,
  Upload,
  Workflow,
  X,
} from 'lucide-react';
import { api } from '../../api/client';
import { EXAMPLE_TEMPLATES, type ExampleTemplateMeta } from '../../data/exampleTemplates';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { ActiveModule, ProjectListItem, SheetDiscipline } from '../../types';
import { parseAspenInpToFlowsheet } from '../../utils/aspenInpParser';
import { loadImageAsUnderlay, loadPdfAsUnderlayAndStreams } from '../../utils/pdfUnderlayLoader';
import { BrandMark } from '../common/BrandLogo';
import { ConfirmDialog } from '../common/ConfirmDialog';

interface StartHomeViewProps {
  canResume: boolean;
  onEnterWorkbench: () => void;
  onStartTour: () => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

type TemplateCategory = 'all' | 'flowsheet' | 'aspen' | 'lab' | 'analytics';

interface UnifiedTemplateItem {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  badgeClass: string;
  category: Exclude<TemplateCategory, 'all'>;
  previewType: 'petrochem' | 'lab' | 'aspen' | 'cstr' | 'fdd' | 'historian' | 'doe';
  tags: string[];
  sourceTemplate?: ExampleTemplateMeta;
  benchmarkAction?: 'cstr_audit' | 'historian_qa' | 'multi_doe';
}

const UNIFIED_TEMPLATES: UnifiedTemplateItem[] = [
  {
    id: 'petrochemical_2sheet',
    title: 'Petrochemical Complex (2-Sheet)',
    subtitle: 'Linked Exothermic CSTR Unit-100 & Distillation Column T-201 with Off-Page Connectors and H&MB table.',
    badge: 'P&ID + PFD',
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
    category: 'flowsheet',
    previewType: 'petrochem',
    tags: ['2 Linked Sheets', 'Off-Page Connectors', 'CSTR + Column'],
    sourceTemplate: EXAMPLE_TEMPLATES.find((t) => t.id === 'petrochemical_2sheet'),
  },
  {
    id: 'aspen_inp_demo',
    title: 'Aspen Plus HDA Unit (.inp Demo)',
    subtitle: 'Auto-parsed Toluene Hydrodealkylation flowsheet (Mixer, RPlug, Flash2, RadFrac) with stream table.',
    badge: 'Aspen Bridge',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    category: 'aspen',
    previewType: 'aspen',
    tags: ['Live .inp Parser', 'Auto Layout', 'H&MB Table'],
    sourceTemplate: EXAMPLE_TEMPLATES.find((t) => t.id === 'aspen_inp_demo'),
  },
  {
    id: 'catalytic_lab_rig',
    title: 'Catalytic Fixed-Bed Pilot Lab Rig',
    subtitle: 'High-pressure bench-scale reactor with H₂/N₂ MFCs, syringe pump, 3-zone furnace, PSV, and online GC.',
    badge: 'Lab Setup',
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    category: 'lab',
    previewType: 'lab',
    tags: ['Pilot Symbols', 'ISA-5.1 Checked', 'Kinetics Ready'],
    sourceTemplate: EXAMPLE_TEMPLATES.find((t) => t.id === 'catalytic_lab_rig'),
  },
  {
    id: 'university_teaching',
    title: 'Exothermic CSTR Process Control',
    subtitle: 'Single-sheet CSTR with temperature, level, and flow control loops paired with 1,500-row sample historian.',
    badge: 'Teaching Rig',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    category: 'flowsheet',
    previewType: 'cstr',
    tags: ['Single Sheet', '1,500-Row Historian', 'PID & SPC'],
    sourceTemplate: EXAMPLE_TEMPLATES.find((t) => t.id === 'university_teaching'),
  },
  {
    id: 'benchmark_cstr_audit',
    title: 'CSTR Fault Diagnosis Benchmark',
    subtitle: '14-node ISA-5.1 flowsheet + 5 labeled fault regimes ready for Dynamic PCA, PLS soft-sensor, and TT-101 SPC.',
    badge: 'FDD Audit',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
    category: 'analytics',
    previewType: 'fdd',
    tags: ['5 Fault Regimes', 'DPCA & PLS', 'Live Replay'],
    benchmarkAction: 'cstr_audit',
  },
  {
    id: 'benchmark_historian_qa',
    title: 'Messy Plant Historian SCADA QA',
    subtitle: 'Unlabeled plant extract with BAD/CommFail/I/O Timeout tokens, frozen PT-101 transmitter, and fouling drift.',
    badge: 'Data QA',
    badgeClass: 'bg-orange-50 text-orange-800 border-orange-200',
    category: 'analytics',
    previewType: 'historian',
    tags: ['SCADA Sanitizer', 'Frozen Sensor', 'Unlabeled'],
    benchmarkAction: 'historian_qa',
  },
  {
    id: 'benchmark_multi_doe',
    title: 'Multi-Response RSM Sweet-Spot',
    subtitle: 'Rotatable CCD jointly optimizing Yield, Impurity, and Cooling Duty with Derringer–Suich overlaid contours.',
    badge: 'DOE & RSM',
    badgeClass: 'bg-teal-50 text-teal-800 border-teal-200',
    category: 'analytics',
    previewType: 'doe',
    tags: ['3 Responses', 'CCD Quadratic', 'Desirability'],
    benchmarkAction: 'multi_doe',
  },
];

function base64ToBytes(b64: string): Uint8Array {
  const binary = window.atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function readGzipStreamBounded(
  stream: ReadableStream<Uint8Array<ArrayBuffer>>
): Promise<string> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Gzip decompression is not supported in this runtime. Please unzip the file first.');
  }
  const MAX_DECOMPRESSED_BYTES = 100 * 1024 * 1024;
  const reader = (
    stream.pipeThrough(new DecompressionStream('gzip')) as ReadableStream<Uint8Array>
  ).getReader();
  const decoder = new TextDecoder('utf-8');
  const chunks: string[] = [];
  let totalBytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > MAX_DECOMPRESSED_BYTES) {
          await reader.cancel();
          throw new Error('Decompressed project file exceeds the 100 MB safety limit.');
        }
        chunks.push(decoder.decode(value, { stream: true }));
      }
    }
    chunks.push(decoder.decode());
    return chunks.join('');
  } finally {
    reader.releaseLock();
  }
}

/** Crisp, lightweight SVG visual preview thumbnails for template cards */
const TemplatePreviewThumbnail: React.FC<{ type: UnifiedTemplateItem['previewType'] }> = ({ type }) => {
  switch (type) {
    case 'petrochem':
      return (
        <svg viewBox="0 0 240 112" className="h-full w-full" aria-hidden="true">
          <rect width="240" height="112" fill="#f8fafc" />
          <path d="M22 56 H64 M98 56 H146 M174 32 H214 M174 80 H214" stroke="#0284c7" strokeWidth="2.2" fill="none" />
          <path d="M81 36 V20 H118 V36" stroke="#d97706" strokeWidth="1.5" strokeDasharray="4 3" fill="none" />
          <circle cx="34" cy="56" r="10" fill="#ffffff" stroke="#0f172a" strokeWidth="1.6" />
          <rect x="64" y="34" width="34" height="44" rx="5" fill="#e0f2fe" stroke="#0369a1" strokeWidth="1.8" />
          <line x1="81" y1="34" x2="81" y2="66" stroke="#0369a1" strokeWidth="1.4" />
          <line x1="72" y1="62" x2="90" y2="62" stroke="#0369a1" strokeWidth="1.6" />
          <rect x="146" y="20" width="28" height="72" rx="12" fill="#eff6ff" stroke="#1d4ed8" strokeWidth="1.8" />
          <line x1="146" y1="42" x2="174" y2="42" stroke="#93c5fd" strokeWidth="1.2" />
          <line x1="146" y1="56" x2="174" y2="56" stroke="#93c5fd" strokeWidth="1.2" />
          <line x1="146" y1="70" x2="174" y2="70" stroke="#93c5fd" strokeWidth="1.2" />
          <circle cx="118" cy="36" r="8" fill="#ffffff" stroke="#d97706" strokeWidth="1.5" />
          <text x="81" y="92" textAnchor="middle" fontSize="8" fontFamily="monospace" fill="#475569">CSTR-101</text>
          <text x="160" y="104" textAnchor="middle" fontSize="8" fontFamily="monospace" fill="#475569">T-201</text>
        </svg>
      );
    case 'aspen':
      return (
        <svg viewBox="0 0 240 112" className="h-full w-full" aria-hidden="true">
          <rect width="240" height="112" fill="#f0fdf4" />
          <path d="M18 54 H54 M82 54 H116 M148 54 H178 M204 54 H224" stroke="#047857" strokeWidth="2" fill="none" />
          <path d="M191 34 V18 H38 V44" stroke="#059669" strokeWidth="1.5" strokeDasharray="4 2" fill="none" />
          <polygon points="28,44 46,54 28,64" fill="#ffffff" stroke="#047857" strokeWidth="1.6" />
          <rect x="54" y="40" width="28" height="28" rx="4" fill="#ffffff" stroke="#047857" strokeWidth="1.6" />
          <rect x="116" y="34" width="32" height="40" rx="6" fill="#d1fae5" stroke="#065f46" strokeWidth="1.8" />
          <rect x="178" y="34" width="26" height="40" rx="10" fill="#ffffff" stroke="#047857" strokeWidth="1.6" />
          <text x="120" y="96" textAnchor="middle" fontSize="8.5" fontFamily="monospace" fill="#065f46">ASPEN .INP → PFD + H&amp;MB</text>
        </svg>
      );
    case 'lab':
      return (
        <svg viewBox="0 0 240 112" className="h-full w-full" aria-hidden="true">
          <rect width="240" height="112" fill="#eef2ff" />
          <path d="M40 38 H98 M40 72 H98 M98 38 V72 M98 55 H132 M164 55 H192" stroke="#4338ca" strokeWidth="2" fill="none" />
          <rect x="20" y="24" width="20" height="28" rx="6" fill="#ffffff" stroke="#4338ca" strokeWidth="1.6" />
          <rect x="20" y="58" width="20" height="28" rx="6" fill="#ffffff" stroke="#4338ca" strokeWidth="1.6" />
          <rect x="64" y="31" width="22" height="14" rx="2" fill="#e0e7ff" stroke="#4338ca" strokeWidth="1.4" />
          <rect x="64" y="65" width="22" height="14" rx="2" fill="#e0e7ff" stroke="#4338ca" strokeWidth="1.4" />
          <rect x="132" y="28" width="32" height="54" rx="4" fill="#ffffff" stroke="#312e81" strokeWidth="1.8" />
          <line x1="138" y1="40" x2="158" y2="40" stroke="#818cf8" strokeWidth="1.5" strokeDasharray="3 2" />
          <line x1="138" y1="55" x2="158" y2="55" stroke="#818cf8" strokeWidth="1.5" strokeDasharray="3 2" />
          <line x1="138" y1="70" x2="158" y2="70" stroke="#818cf8" strokeWidth="1.5" strokeDasharray="3 2" />
          <rect x="192" y="38" width="30" height="34" rx="4" fill="#ffffff" stroke="#4338ca" strokeWidth="1.6" />
          <text x="207" y="58" textAnchor="middle" fontSize="8" fontFamily="monospace" fill="#312e81">GC</text>
        </svg>
      );
    case 'cstr':
      return (
        <svg viewBox="0 0 240 112" className="h-full w-full" aria-hidden="true">
          <rect width="240" height="112" fill="#fffbeb" />
          <path d="M26 56 H92 M148 56 H214" stroke="#0284c7" strokeWidth="2.2" fill="none" />
          <path d="M120 30 V16 H172 V42" stroke="#d97706" strokeWidth="1.5" strokeDasharray="4 3" fill="none" />
          <rect x="92" y="30" width="56" height="52" rx="8" fill="#ffffff" stroke="#b45309" strokeWidth="1.8" />
          <line x1="120" y1="30" x2="120" y2="68" stroke="#b45309" strokeWidth="1.5" />
          <line x1="106" y1="64" x2="134" y2="64" stroke="#b45309" strokeWidth="2" />
          <circle cx="172" cy="42" r="10" fill="#ffffff" stroke="#d97706" strokeWidth="1.6" />
          <text x="172" y="45" textAnchor="middle" fontSize="7.5" fontFamily="monospace" fill="#b45309">TC</text>
          <text x="120" y="98" textAnchor="middle" fontSize="8.5" fontFamily="monospace" fill="#92400e">CSTR-101 CONTROL LAB</text>
        </svg>
      );
    case 'fdd':
      return (
        <svg viewBox="0 0 240 112" className="h-full w-full" aria-hidden="true">
          <rect width="240" height="112" fill="#f0f9ff" />
          <line x1="20" y1="42" x2="220" y2="42" stroke="#ef4444" strokeWidth="1.4" strokeDasharray="5 3" />
          <polyline
            points="20,82 48,79 76,81 104,76 132,78 152,58 172,30 192,24 216,28"
            fill="none"
            stroke="#0284c7"
            strokeWidth="2.4"
          />
          <circle cx="172" cy="30" r="4" fill="#ef4444" />
          <text x="24" y="36" fontSize="8" fontFamily="monospace" fill="#dc2626">T² UCL (99%)</text>
          <text x="120" y="100" textAnchor="middle" fontSize="8.5" fontFamily="monospace" fill="#0369a1">DPCA + PLS SOFT SENSOR</text>
        </svg>
      );
    case 'historian':
      return (
        <svg viewBox="0 0 240 112" className="h-full w-full" aria-hidden="true">
          <rect width="240" height="112" fill="#fff7ed" />
          <rect x="20" y="20" width="200" height="64" rx="6" fill="#ffffff" stroke="#fed7aa" strokeWidth="1.4" />
          <line x1="20" y1="36" x2="220" y2="36" stroke="#fed7aa" strokeWidth="1.2" />
          <line x1="20" y1="52" x2="220" y2="52" stroke="#ffedd5" strokeWidth="1" />
          <line x1="20" y1="68" x2="220" y2="68" stroke="#ffedd5" strokeWidth="1" />
          <rect x="130" y="40" width="42" height="9" rx="2" fill="#fee2e2" />
          <rect x="130" y="56" width="42" height="9" rx="2" fill="#fef3c7" />
          <text x="30" y="31" fontSize="7.5" fontFamily="monospace" fill="#9a3412">TIME    TT-101   PT-101</text>
          <text x="151" y="47" textAnchor="middle" fontSize="6.5" fontFamily="monospace" fill="#b91c1c">BAD</text>
          <text x="151" y="63" textAnchor="middle" fontSize="6.5" fontFamily="monospace" fill="#b45309">FROZEN</text>
          <text x="120" y="100" textAnchor="middle" fontSize="8.5" fontFamily="monospace" fill="#9a3412">SCADA DATA QA &amp; CLEANING</text>
        </svg>
      );
    case 'doe':
      return (
        <svg viewBox="0 0 240 112" className="h-full w-full" aria-hidden="true">
          <rect width="240" height="112" fill="#f0fdfa" />
          <ellipse cx="128" cy="54" rx="74" ry="34" fill="#ccfbf1" stroke="#14b8a6" strokeWidth="1.2" />
          <ellipse cx="134" cy="52" rx="48" ry="22" fill="#99f6e4" stroke="#0d9488" strokeWidth="1.3" />
          <ellipse cx="140" cy="50" rx="22" ry="11" fill="#5eead4" stroke="#0f766e" strokeWidth="1.5" />
          <circle cx="140" cy="50" r="3.5" fill="#0f172a" />
          <text x="120" y="102" textAnchor="middle" fontSize="8.5" fontFamily="monospace" fill="#0f766e">RSM SWEET-SPOT CONTOUR</text>
        </svg>
      );
  }
};

export const StartHomeView: React.FC<StartHomeViewProps> = ({
  canResume,
  onEnterWorkbench,
  onStartTour,
  onNotify,
}) => {
  const isDesktop = typeof window !== 'undefined' && Boolean(window.procsenseDesktop?.isDesktop);
  const projectName = useWorkbenchStore((s) => s.projectName);
  const activeDataset = useWorkbenchStore((s) => s.dataset);
  const activeNodesCount = useWorkbenchStore((s) => s.nodes.length);
  const createBlankProject = useWorkbenchStore((s) => s.createBlankProject);
  const importFlowsheetJson = useWorkbenchStore((s) => s.importFlowsheetJson);
  const setProjectName = useWorkbenchStore((s) => s.setProjectName);
  const setDataset = useWorkbenchStore((s) => s.setDataset);
  const autoMapColumns = useWorkbenchStore((s) => s.autoMapColumns);
  const setActiveModule = useWorkbenchStore((s) => s.setActiveModule);
  const setSelectedNodeId = useWorkbenchStore((s) => s.setSelectedNodeId);
  const setSheetUnderlay = useWorkbenchStore((s) => s.setSheetUnderlay);
  const applyStreamTableEntries = useWorkbenchStore((s) => s.applyStreamTableEntries);
  const setDoeRuns = useWorkbenchStore((s) => s.setDoeRuns);
  const setDoeMultiResponses = useWorkbenchStore((s) => s.setDoeMultiResponses);
  const setMultiRsmResult = useWorkbenchStore((s) => s.setMultiRsmResult);
  const setDoeActiveTab = useWorkbenchStore((s) => s.setDoeActiveTab);
  const hydrateFromProjectImport = useWorkbenchStore((s) => s.hydrateFromProjectImport);
  const resetToDefaultCstr = useWorkbenchStore((s) => s.resetToDefaultCstr);

  const [projects, setProjects] = useState<ProjectListItem[]>([]);
  const [storageBackend, setStorageBackend] = useState<'filesystem' | 'memory'>('filesystem');
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<TemplateCategory>('all');
  const [galleryExpanded, setGalleryExpanded] = useState(false);
  const [recentViewMode, setRecentViewMode] = useState<'list' | 'grid'>('list');
  const [recentSort, setRecentSort] = useState<'recent' | 'name'>('recent');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ProjectListItem | null>(null);

  const projectFileInputRef = useRef<HTMLInputElement | null>(null);
  const aspenFileInputRef = useRef<HTMLInputElement | null>(null);
  const pdfFileInputRef = useRef<HTMLInputElement | null>(null);
  const dataFileInputRef = useRef<HTMLInputElement | null>(null);

  const fetchProjects = useCallback(async () => {
    setLoadingProjects(true);
    try {
      const res = await api.listProjects();
      setProjects(res.projects);
      setStorageBackend(res.storage_backend);
    } catch {
      // Backend may still be warming up or unavailable; fail gracefully on Home
    } finally {
      setLoadingProjects(false);
    }
  }, []);

  useEffect(() => {
    void fetchProjects();
  }, [fetchProjects]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredTemplates = useMemo(() => {
    return UNIFIED_TEMPLATES.filter((t) => {
      if (selectedCategory !== 'all' && t.category !== selectedCategory) return false;
      if (!normalizedQuery) return true;
      return (
        t.title.toLowerCase().includes(normalizedQuery) ||
        t.subtitle.toLowerCase().includes(normalizedQuery) ||
        t.badge.toLowerCase().includes(normalizedQuery) ||
        t.tags.some((tag) => tag.toLowerCase().includes(normalizedQuery))
      );
    });
  }, [selectedCategory, normalizedQuery]);

  const visibleTemplates = useMemo(() => {
    if (galleryExpanded || selectedCategory !== 'all' || normalizedQuery.length > 0) {
      return filteredTemplates;
    }
    return filteredTemplates.slice(0, 4);
  }, [filteredTemplates, galleryExpanded, selectedCategory, normalizedQuery]);

  const filteredProjects = useMemo(() => {
    const list = projects.filter((p) => {
      if (!normalizedQuery) return true;
      return (
        p.name.toLowerCase().includes(normalizedQuery) ||
        (p.datasetFilename ?? '').toLowerCase().includes(normalizedQuery)
      );
    });
    return [...list].sort((a, b) => {
      if (recentSort === 'name') return a.name.localeCompare(b.name);
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  }, [projects, normalizedQuery, recentSort]);

  const handleStartBlank = (
    name: string,
    discipline: SheetDiscipline,
    initialModule: ActiveModule
  ) => {
    setErrorMsg(null);
    createBlankProject({ name, discipline, initialModule });
    onEnterWorkbench();
  };

  const handleLaunchTemplate = async (item: UnifiedTemplateItem) => {
    setErrorMsg(null);
    setBusyId(`tpl:${item.id}`);
    try {
      if (item.sourceTemplate) {
        const built = item.sourceTemplate.build();
        createBlankProject({ name: built.projectName, initialModule: 'pid' });
        importFlowsheetJson({
          sheets: built.sheets,
          activeSheetId: built.activeSheetId,
          nodes: built.nodes,
          edges: built.edges,
          tagRegistry: built.tagRegistry,
        });
        setProjectName(built.projectName);

        // Pair the CSTR teaching & petrochemical templates with the sample CSTR historian
        if (item.id === 'university_teaching' || item.id === 'petrochemical_2sheet') {
          try {
            const info = await api.loadSampleCstr();
            const rowsRes = await api.getDatasetRows(info.dataset_id, 0, Math.min(info.rows, 5000));
            setDataset(info, rowsRes.rows);
            autoMapColumns();
          } catch {
            // Optional dataset load — flowsheet is still ready
          }
        }
        onNotify('ok', `Opened template "${item.title}".`);
        onEnterWorkbench();
        return;
      }

      if (item.benchmarkAction === 'cstr_audit') {
        createBlankProject({ name: 'CSTR Unit-100 Plant Audit', initialModule: 'pid' });
        resetToDefaultCstr();
        const info = await api.loadSampleCstr();
        const rowsRes = await api.getDatasetRows(info.dataset_id, 0, Math.min(info.rows, 5000));
        setDataset(info, rowsRes.rows);
        autoMapColumns();
        setProjectName('CSTR Unit-100 Plant Audit');
        setActiveModule('pid');
        setSelectedNodeId('tt-101');
        onNotify(
          'ok',
          'Loaded Exothermic CSTR Benchmark (1,500 rows, 5 fault regimes) with TT-101 inspector.'
        );
        onEnterWorkbench();
        return;
      }

      if (item.benchmarkAction === 'historian_qa') {
        createBlankProject({ name: 'Unlabeled Historian Audit (SCADA QA)', initialModule: 'worksheet' });
        const info = await api.loadSampleHistorian();
        const rowsRes = await api.getDatasetRows(info.dataset_id, 0, Math.min(info.rows, 5000));
        setDataset(info, rowsRes.rows);
        autoMapColumns();
        setActiveModule('worksheet');
        onNotify(
          'ok',
          `Loaded unlabeled historian (${info.rows} rows): ${info.bad_quality_total ?? 0} SCADA bad-quality tokens sanitized.`
        );
        onEnterWorkbench();
        return;
      }

      if (item.benchmarkAction === 'multi_doe') {
        createBlankProject({ name: 'CSTR Multi-Response RSM Optimization', initialModule: 'doe' });
        const st = useWorkbenchStore.getState();
        const gen = await api.generateDoe({
          design_type: 'ccd_rotatable',
          factors: st.doeFactors,
          center_points: 4,
          randomize: false,
        });
        const sim = await api.simulateMultiDoe({
          factors: st.doeFactors,
          runs: gen.runs,
          noise_std: 0.4,
          seed: 42,
        });
        const res = await api.analyzeMultiRsm({
          factors: st.doeFactors,
          runs: sim.runs,
          responses: sim.response_specs,
          model_order: 'quadratic',
        });
        setDoeRuns(sim.runs);
        setDoeMultiResponses(sim.response_specs);
        setMultiRsmResult(res);
        setDoeActiveTab('surface');
        setActiveModule('doe');
        onNotify(
          'ok',
          `Solved 3-Response CSTR Optimization (Composite Desirability D = ${res.composite_desirability.toFixed(3)}).`
        );
        onEnterWorkbench();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to open template.');
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenSavedProject = async (proj: ProjectListItem) => {
    setErrorMsg(null);
    setBusyId(`open:${proj.id}`);
    try {
      const blob = await api.exportProjectBlob(proj.id, false);
      const text = await blob.text();
      const parsed: unknown = JSON.parse(text);
      const res = await api.importProject(parsed);
      hydrateFromProjectImport({
        projectName: res.project.name,
        snapshot: res.snapshot,
        datasetInfo: res.dataset_info,
        rows: res.rows,
      });
      setActiveModule('pid');
      onNotify(
        'ok',
        `Opened "${res.project.name}"${res.dataset_info ? ` (${res.dataset_info.rows.toLocaleString()} rows)` : ''}.`
      );
      onEnterWorkbench();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to open saved project.');
    } finally {
      setBusyId(null);
    }
  };

  const handleExportSaved = async (proj: ProjectListItem) => {
    setErrorMsg(null);
    setBusyId(`dl:${proj.id}`);
    try {
      const blob = await api.exportProjectBlob(proj.id, false);
      const safeName = proj.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64) || proj.id;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${safeName}.procsense.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to export project.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteSaved = async (proj: ProjectListItem) => {
    setErrorMsg(null);
    setBusyId(`del:${proj.id}`);
    try {
      await api.deleteProject(proj.id);
      await fetchProjects();
      onNotify('ok', `Deleted "${proj.name}" from local library.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete project.');
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenProjectFromDisk = async () => {
    if (isDesktop && window.procsenseDesktop) {
      setErrorMsg(null);
      setBusyId('disk-project');
      try {
        const dialogRes = await window.procsenseDesktop.openProjectDialog();
        if (!dialogRes) return;
        const bytes = base64ToBytes(dialogRes.contentBase64);
        const text = dialogRes.isGzip
          ? await readGzipStreamBounded(new Blob([bytes.buffer as ArrayBuffer]).stream())
          : new TextDecoder('utf-8').decode(bytes);
        const parsed: unknown = JSON.parse(text);
        const res = await api.importProject(parsed);
        hydrateFromProjectImport({
          projectName: res.project.name,
          snapshot: res.snapshot,
          datasetInfo: res.dataset_info,
          rows: res.rows,
          filePath: dialogRes.filePath,
        });
        setActiveModule('pid');
        onNotify('ok', `Opened "${res.project.name}" from ${dialogRes.filePath}.`);
        onEnterWorkbench();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to open project file.');
      } finally {
        setBusyId(null);
      }
      return;
    }
    projectFileInputRef.current?.click();
  };

  const handleProjectFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    setBusyId('disk-project');
    try {
      const text = file.name.toLowerCase().endsWith('.gz')
        ? await readGzipStreamBounded(file.stream())
        : await file.text();
      const parsed: unknown = JSON.parse(text);
      const res = await api.importProject(parsed);
      hydrateFromProjectImport({
        projectName: res.project.name,
        snapshot: res.snapshot,
        datasetInfo: res.dataset_info,
        rows: res.rows,
      });
      setActiveModule('pid');
      onNotify('ok', `Imported "${res.project.name}" from disk.`);
      onEnterWorkbench();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid .procsense.json file.');
    } finally {
      setBusyId(null);
    }
  };

  const handleAspenFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    setBusyId('import-aspen');
    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.hsc') || lower.endsWith('.apw') || lower.endsWith('.apwz')) {
        throw new Error(
          'Binary .hsc / .apw files are proprietary formats. Export as Aspen Plus .inp/.bkp or export HYSYS stream tables as .xlsx/.csv.'
        );
      }
      const text = await file.text();
      const parsed = parseAspenInpToFlowsheet(text, file.name);
      createBlankProject({ name: parsed.summary.title, discipline: 'pfd', initialModule: 'pid' });
      importFlowsheetJson({
        sheets: [parsed.sheet],
        activeSheetId: parsed.sheet.id,
        nodes: parsed.sheet.nodes,
        edges: parsed.sheet.edges,
        tagRegistry: parsed.tagRegistry,
      });
      setProjectName(parsed.summary.title);
      onNotify(
        'ok',
        `Imported Aspen flowsheet "${parsed.summary.title}" (${parsed.summary.blocksParsed} blocks, ${parsed.summary.streamsParsed} streams).`
      );
      onEnterWorkbench();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to parse Aspen .inp/.bkp file.');
    } finally {
      setBusyId(null);
    }
  };

  const handlePdfUnderlayChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    setBusyId('import-pdf');
    try {
      const baseName = file.name.replace(/\.[^.]+$/, '') || 'PDF Blueprint Project';
      createBlankProject({ name: baseName, discipline: 'pid', initialModule: 'pid' });
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
        const res = await loadPdfAsUnderlayAndStreams(file, 1);
        setSheetUnderlay(res.underlay);
        if (res.extractedStreams.streams.length > 0) {
          applyStreamTableEntries(res.extractedStreams.streams);
        }
        onNotify('ok', `Created clean P&ID sheet with "${file.name}" PDF tracing underlay.`);
      } else {
        const underlay = await loadImageAsUnderlay(file);
        setSheetUnderlay(underlay);
        onNotify('ok', `Created clean P&ID sheet with "${file.name}" image underlay.`);
      }
      onEnterWorkbench();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load PDF/image underlay.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDataFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    setBusyId('import-data');
    try {
      const baseName = file.name.replace(/\.[^.]+$/, '') || 'Historian Study';
      createBlankProject({ name: baseName, discipline: 'pid', initialModule: 'worksheet' });
      const info = await api.uploadDataset(file);
      const rowsRes = await api.getDatasetRows(info.dataset_id, 0, Math.min(info.rows, 5000));
      setDataset(info, rowsRes.rows);
      autoMapColumns();
      onNotify('ok', `Imported "${file.name}" (${info.rows.toLocaleString()} rows) into clean Data Worksheet.`);
      onEnterWorkbench();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to upload CSV/Excel file.');
    } finally {
      setBusyId(null);
    }
  };

  const formatTimestamp = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    if (sameDay) {
      return `Today, ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
    }
    return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-white text-slate-900">
      {/* Hidden File Inputs for Direct Home Imports */}
      <input
        ref={projectFileInputRef}
        type="file"
        accept=".procsense.json,.procsense.json.gz,.procsense,.json,.gz"
        className="hidden"
        onChange={handleProjectFileInputChange}
      />
      <input
        ref={aspenFileInputRef}
        type="file"
        accept=".inp,.bkp,.txt"
        className="hidden"
        onChange={handleAspenFileChange}
      />
      <input
        ref={pdfFileInputRef}
        type="file"
        accept=".pdf,image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={handlePdfUnderlayChange}
      />
      <input
        ref={dataFileInputRef}
        type="file"
        accept=".csv,.xlsx,.xls"
        className="hidden"
        onChange={handleDataFileChange}
      />

      {/* TOP HEADER BAR (Google Sheets / Aspen Start Page Style) */}
      <header className="flex h-[60px] shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white px-6">
        <div className="flex items-center gap-2.5 shrink-0">
          <BrandMark size="md" />
          <div className="flex items-center gap-2">
            <span className="font-display text-[17px] font-bold tracking-tight text-slate-900">
              ProcSense
            </span>
            <span className="hidden sm:inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-800">
              <ShieldCheck className="h-3 w-3" />
              {isDesktop ? 'Desktop · Offline' : 'Local · Offline'}
            </span>
          </div>
        </div>

        {/* Center Pill Search */}
        <div className="relative flex-1 max-w-xl">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search templates, recent projects, or datasets…"
            aria-label="Search templates and recent projects"
            className="h-10 w-full rounded-full border border-slate-200 bg-slate-100/80 pl-10 pr-9 text-[13px] text-slate-800 placeholder:text-slate-400 transition-all focus:border-piw-accent focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-100"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Right Actions */}
        <div className="flex items-center gap-2 shrink-0">
          {canResume && (
            <button
              type="button"
              onClick={onEnterWorkbench}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3.5 text-[12px] font-semibold text-piw-accent transition-colors hover:bg-blue-100"
            >
              <span className="max-w-[160px] truncate">Resume: {projectName || 'Workspace'}</span>
              <ArrowRight className="h-3.5 w-3.5 shrink-0" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              onEnterWorkbench();
              onStartTour();
            }}
            className="hidden md:inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-[12px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            <Compass className="h-3.5 w-3.5 text-piw-accent" />
            <span>60s Tour</span>
          </button>
          <button
            type="button"
            onClick={handleOpenProjectFromDisk}
            disabled={busyId !== null}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-[12px] font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
          >
            {busyId === 'disk-project' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FolderOpen className="h-3.5 w-3.5" />
            )}
            <span>Open File</span>
          </button>
        </div>
      </header>

      {/* SCROLLABLE MAIN BODY */}
      <div className="flex-1 overflow-y-auto">
        {errorMsg && (
          <div className="mx-auto mt-4 max-w-6xl px-6">
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700"
            >
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                aria-label="Dismiss error"
                className="rounded p-0.5 hover:bg-red-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* ================================================================ */}
        {/* BAND 1: START A NEW WORKSPACE & BUILT-IN TEMPLATES (Soft Surface) */}
        {/* ================================================================ */}
        <section
          aria-label="Start a new workspace and templates"
          className="border-b border-slate-200/90 bg-[#F6F8FB] py-7"
        >
          <div className="mx-auto max-w-6xl px-6">
            {/* Section 1A: Start Clean / Blank Workspaces */}
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h1 className="text-[15px] font-semibold text-slate-900">
                  Start a new workspace
                </h1>
                <p className="text-[12px] text-slate-500">
                  Begin with a clean canvas or import an existing Aspen flowsheet, PDF blueprint, or plant historian file.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {/* Blank P&ID */}
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => handleStartBlank('Untitled P&ID Flowsheet', 'pid', 'pid')}
                className="group flex flex-col items-start justify-between rounded-2xl border border-slate-200/90 bg-white p-4 text-left shadow-2xs transition-all hover:-translate-y-0.5 hover:border-piw-accent hover:shadow-md disabled:opacity-50"
              >
                <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-piw-accent transition-colors group-hover:bg-piw-accent group-hover:text-white">
                  <Plus className="h-6 w-6" strokeWidth={2.2} />
                </div>
                <div>
                  <div className="text-[13px] font-semibold text-slate-900">Blank P&amp;ID</div>
                  <div className="mt-0.5 text-[11px] leading-snug text-slate-500">
                    Clean ISA-5.1 canvas &amp; symbols
                  </div>
                </div>
              </button>

              {/* Blank PFD */}
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => handleStartBlank('Untitled Process Flowsheet', 'pfd', 'pid')}
                className="group flex flex-col items-start justify-between rounded-2xl border border-slate-200/90 bg-white p-4 text-left shadow-2xs transition-all hover:-translate-y-0.5 hover:border-sky-500 hover:shadow-md disabled:opacity-50"
              >
                <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-sky-50 text-sky-600 transition-colors group-hover:bg-sky-600 group-hover:text-white">
                  <Workflow className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-[13px] font-semibold text-slate-900">Blank PFD</div>
                  <div className="mt-0.5 text-[11px] leading-snug text-slate-500">
                    Clean ISO 10628 flow diagram
                  </div>
                </div>
              </button>

              {/* Blank Data / SPC Worksheet */}
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => handleStartBlank('Untitled Data & SPC Study', 'pid', 'worksheet')}
                className="group flex flex-col items-start justify-between rounded-2xl border border-slate-200/90 bg-white p-4 text-left shadow-2xs transition-all hover:-translate-y-0.5 hover:border-emerald-600 hover:shadow-md disabled:opacity-50"
              >
                <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 transition-colors group-hover:bg-emerald-600 group-hover:text-white">
                  <Table2 className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-[13px] font-semibold text-slate-900">Blank Worksheet</div>
                  <div className="mt-0.5 text-[11px] leading-snug text-slate-500">
                    Clean Data, SPC &amp; Stats study
                  </div>
                </div>
              </button>

              {/* Blank DOE / RSM */}
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => handleStartBlank('Untitled DOE & RSM Study', 'pid', 'doe')}
                className="group flex flex-col items-start justify-between rounded-2xl border border-slate-200/90 bg-white p-4 text-left shadow-2xs transition-all hover:-translate-y-0.5 hover:border-teal-600 hover:shadow-md disabled:opacity-50"
              >
                <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-teal-50 text-teal-600 transition-colors group-hover:bg-teal-600 group-hover:text-white">
                  <FlaskConical className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-[13px] font-semibold text-slate-900">Blank DOE / RSM</div>
                  <div className="mt-0.5 text-[11px] leading-snug text-slate-500">
                    Clean experiment design matrix
                  </div>
                </div>
              </button>

              {/* Blank Lab Setup */}
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => handleStartBlank('Untitled Lab / Pilot Setup', 'experimental', 'pid')}
                className="group flex flex-col items-start justify-between rounded-2xl border border-slate-200/90 bg-white p-4 text-left shadow-2xs transition-all hover:-translate-y-0.5 hover:border-indigo-500 hover:shadow-md disabled:opacity-50"
              >
                <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 transition-colors group-hover:bg-indigo-600 group-hover:text-white">
                  <Microscope className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-[13px] font-semibold text-slate-900">Blank Lab Setup</div>
                  <div className="mt-0.5 text-[11px] leading-snug text-slate-500">
                    Clean bench &amp; pilot rig canvas
                  </div>
                </div>
              </button>
            </div>

            {/* Quick Import Strip (Aspen / PDF / CSV / .procsense) */}
            <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200/80 bg-white/80 px-3.5 py-2.5">
              <span className="mr-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Or import directly:
              </span>
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => aspenFileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-[11.5px] font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 disabled:opacity-50"
              >
                {busyId === 'import-aspen' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileCode2 className="h-3.5 w-3.5" />
                )}
                Aspen Plus (.inp / .bkp)
              </button>
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => pdfFileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-1.5 text-[11.5px] font-semibold text-blue-800 transition-colors hover:bg-blue-100 disabled:opacity-50"
              >
                {busyId === 'import-pdf' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileImage className="h-3.5 w-3.5" />
                )}
                Aspen PFD PDF / Image
              </button>
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => dataFileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11.5px] font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50"
              >
                {busyId === 'import-data' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                )}
                CSV / Excel Historian
              </button>
              <button
                type="button"
                disabled={busyId !== null}
                onClick={handleOpenProjectFromDisk}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11.5px] font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50"
              >
                {busyId === 'disk-project' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5 text-piw-accent" />
                )}
                .procsense Snapshot
              </button>
            </div>

            {/* Subtle Internal Divider */}
            <div className="my-6 border-t border-slate-200/80" />

            {/* Section 1B: Built-In Templates Gallery */}
            <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-[14px] font-semibold text-slate-900">
                  Built-in templates
                </h2>
                <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/60 p-0.5">
                  {(
                    [
                      ['all', 'All'],
                      ['flowsheet', 'Flowsheets'],
                      ['aspen', 'Aspen Bridge'],
                      ['lab', 'Lab & Pilot'],
                      ['analytics', 'Analytics & DOE'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSelectedCategory(id)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        selectedCategory === id
                          ? 'bg-white font-semibold text-slate-900 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {selectedCategory === 'all' && !normalizedQuery && (
                <button
                  type="button"
                  onClick={() => setGalleryExpanded((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-slate-600 transition-colors hover:bg-slate-200/70 hover:text-slate-900"
                >
                  <span>
                    {galleryExpanded
                      ? 'Show fewer templates'
                      : `Explore gallery (${UNIFIED_TEMPLATES.length})`}
                  </span>
                  {galleryExpanded ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              )}
            </div>

            {visibleTemplates.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white/70 px-6 py-8 text-center text-xs text-slate-500">
                No templates match &ldquo;{searchQuery}&rdquo;.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {visibleTemplates.map((tpl) => {
                  const isBusy = busyId === `tpl:${tpl.id}`;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => void handleLaunchTemplate(tpl)}
                      className="group flex flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white text-left shadow-2xs transition-all hover:-translate-y-0.5 hover:border-piw-accent hover:shadow-md disabled:opacity-60"
                    >
                      {/* Visual Thumbnail */}
                      <div className="relative h-28 w-full overflow-hidden border-b border-slate-100 bg-slate-50">
                        <TemplatePreviewThumbnail type={tpl.previewType} />
                        <span
                          className={`absolute right-2.5 top-2.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold shadow-2xs ${tpl.badgeClass}`}
                        >
                          {tpl.badge}
                        </span>
                        {isBusy && (
                          <div className="absolute inset-0 flex items-center justify-center bg-white/75 backdrop-blur-[1px]">
                            <Loader2 className="h-5 w-5 animate-spin text-piw-accent" />
                          </div>
                        )}
                      </div>

                      {/* Card Body */}
                      <div className="flex flex-1 flex-col justify-between p-3.5">
                        <div>
                          <div className="text-[13px] font-semibold text-slate-900 group-hover:text-piw-accent">
                            {tpl.title}
                          </div>
                          <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-slate-500">
                            {tpl.subtitle}
                          </p>
                        </div>
                        <div className="mt-2.5 flex flex-wrap gap-1">
                          {tpl.tags.map((tag) => (
                            <span
                              key={tag}
                              className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* ================================================================ */}
        {/* BAND 2: RECENT & SAVED PROJECTS (Clean White Canvas)             */}
        {/* ================================================================ */}
        <section aria-label="Recent and saved projects" className="bg-white py-7">
          <div className="mx-auto max-w-6xl px-6">
            {/* Section Header + Controls (Google Sheets style) */}
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <h2 className="text-[15px] font-semibold text-slate-900">
                  Recent &amp; saved projects
                </h2>
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 font-mono text-[10.5px] font-medium text-slate-600">
                  <HardDrive className="h-3 w-3 text-slate-400" />
                  {storageBackend === 'filesystem' ? 'Local Disk' : 'Session Library'}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setRecentSort((s) => (s === 'recent' ? 'name' : 'recent'))}
                  title="Toggle sort order"
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-[11.5px] font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                >
                  <ArrowUpDown className="h-3.5 w-3.5 text-slate-400" />
                  <span>{recentSort === 'recent' ? 'Last modified' : 'Name (A–Z)'}</span>
                </button>

                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                  <button
                    type="button"
                    onClick={() => setRecentViewMode('list')}
                    aria-label="List view"
                    aria-pressed={recentViewMode === 'list'}
                    className={`rounded-md p-1.5 ${
                      recentViewMode === 'list'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <List className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setRecentViewMode('grid')}
                    aria-label="Grid view"
                    aria-pressed={recentViewMode === 'grid'}
                    className={`rounded-md p-1.5 ${
                      recentViewMode === 'grid'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => void fetchProjects()}
                  disabled={loadingProjects}
                  title="Refresh local project library"
                  aria-label="Refresh projects"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingProjects ? 'animate-spin' : ''}`} />
                </button>

                <button
                  type="button"
                  onClick={handleOpenProjectFromDisk}
                  disabled={busyId !== null}
                  title="Open a .procsense.json project file from disk"
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-[11.5px] font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900"
                >
                  <FolderOpen className="h-3.5 w-3.5 text-piw-accent" />
                  <span className="hidden sm:inline">Browse Disk</span>
                </button>
              </div>
            </div>

            {/* Active Session Resume Strip (when returning to Home from a workspace) */}
            {canResume && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50/50 px-4 py-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-piw-accent text-white">
                    <Activity className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[13px] font-semibold text-slate-900">
                        {projectName || 'Active Workspace'}
                      </span>
                      <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-800">
                        Active Session
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-600">
                      {activeNodesCount} flowsheet node{activeNodesCount === 1 ? '' : 's'}
                      {activeDataset
                        ? ` · Dataset: ${activeDataset.filename} (${activeDataset.rows.toLocaleString()} rows)`
                        : ' · No dataset loaded'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onEnterWorkbench}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-piw-accent px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  Continue Working
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Projects List / Grid */}
            {loadingProjects && projects.length === 0 ? (
              <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 py-12 text-xs text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin text-piw-accent" />
                Loading local project library…
              </div>
            ) : filteredProjects.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-slate-50/50 px-6 py-12 text-center">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-slate-400 shadow-2xs ring-1 ring-slate-200">
                  <FolderOpen className="h-5 w-5" />
                </div>
                <div className="text-[13.5px] font-semibold text-slate-800">
                  {normalizedQuery ? 'No matching saved projects' : 'No saved projects yet'}
                </div>
                <p className="mt-1 max-w-md text-[12px] text-slate-500">
                  {normalizedQuery
                    ? `No saved projects match "${searchQuery}". Try another keyword or open a file from disk.`
                    : 'Start a clean workspace or load a template above. Whenever you save a project (Ctrl+S), it will appear right here for 1-click access.'}
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={handleOpenProjectFromDisk}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <FolderOpen className="h-3.5 w-3.5 text-piw-accent" />
                    Open .procsense File from Disk
                  </button>
                </div>
              </div>
            ) : recentViewMode === 'list' ? (
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <div className="grid grid-cols-[minmax(0,1fr)_180px_150px_112px] items-center gap-3 border-b border-slate-100 bg-slate-50/70 px-4 py-2 text-[11px] font-semibold text-slate-500">
                  <span>Project Name</span>
                  <span className="hidden sm:block">Dataset</span>
                  <span className="hidden md:block">Last Modified</span>
                  <span className="text-right">Actions</span>
                </div>
                <div className="divide-y divide-slate-100">
                  {filteredProjects.map((proj) => {
                    const opening = busyId === `open:${proj.id}`;
                    return (
                      <div
                        key={proj.id}
                        className="group grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_180px_150px_112px] items-center gap-3 px-4 py-3 transition-colors hover:bg-blue-50/40"
                      >
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => void handleOpenSavedProject(proj)}
                          className="flex min-w-0 items-center gap-3 text-left"
                        >
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-piw-accent group-hover:bg-piw-accent group-hover:text-white transition-colors">
                            {opening ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Workflow className="h-4 w-4" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="truncate text-[13px] font-semibold text-slate-900 group-hover:text-piw-accent">
                              {proj.name}
                            </div>
                          </div>
                        </button>

                        <div className="hidden sm:block truncate font-mono text-[11px] text-slate-500">
                          {proj.datasetFilename || 'Flowsheet only'}
                        </div>

                        <div className="hidden md:flex items-center gap-1.5 text-[11.5px] text-slate-500">
                          <Clock className="h-3 w-3 text-slate-400" />
                          <span>{formatTimestamp(proj.updatedAt)}</span>
                        </div>

                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            disabled={busyId !== null}
                            onClick={() => void handleOpenSavedProject(proj)}
                            className="rounded-md bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-piw-accent hover:bg-piw-accent hover:text-white transition-colors"
                          >
                            Open
                          </button>
                          <button
                            type="button"
                            disabled={busyId !== null}
                            onClick={() => void handleExportSaved(proj)}
                            title="Export .procsense.json"
                            aria-label={`Export ${proj.name}`}
                            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busyId !== null}
                            onClick={() => setPendingDelete(proj)}
                            title="Delete project"
                            aria-label={`Delete ${proj.name}`}
                            className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {filteredProjects.map((proj) => {
                  const opening = busyId === `open:${proj.id}`;
                  return (
                    <div
                      key={proj.id}
                      className="group flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 transition-all hover:border-piw-accent hover:shadow-sm"
                    >
                      <button
                        type="button"
                        disabled={busyId !== null}
                        onClick={() => void handleOpenSavedProject(proj)}
                        className="text-left"
                      >
                        <div className="mb-2.5 flex items-center justify-between">
                          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-50 text-piw-accent group-hover:bg-piw-accent group-hover:text-white transition-colors">
                            {opening ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Workflow className="h-4 w-4" />
                            )}
                          </div>
                          <span className="font-mono text-[10px] text-slate-400">
                            v{proj.schemaVersion}
                          </span>
                        </div>
                        <div className="truncate text-[13px] font-semibold text-slate-900 group-hover:text-piw-accent">
                          {proj.name}
                        </div>
                        <div className="mt-1 truncate font-mono text-[10.5px] text-slate-500">
                          {proj.datasetFilename || 'Flowsheet only'}
                        </div>
                      </button>

                      <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-[11px] text-slate-400">
                        <span>{formatTimestamp(proj.updatedAt)}</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={busyId !== null}
                            onClick={() => void handleExportSaved(proj)}
                            title="Export .procsense.json"
                            aria-label={`Export ${proj.name}`}
                            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busyId !== null}
                            onClick={() => setPendingDelete(proj)}
                            title="Delete project"
                            aria-label={`Delete ${proj.name}`}
                            className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete Saved Project?"
        message={
          pendingDelete
            ? `Permanently delete "${pendingDelete.name}" from your local project library? This cannot be undone.`
            : ''
        }
        confirmLabel="Delete Project"
        onConfirm={() => {
          if (pendingDelete) {
            const target = pendingDelete;
            setPendingDelete(null);
            void handleDeleteSaved(target);
          }
        }}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
};
