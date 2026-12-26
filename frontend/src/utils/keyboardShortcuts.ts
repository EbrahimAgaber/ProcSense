export type ShortcutCategoryId =
  | 'all'
  | 'project'
  | 'workspaces'
  | 'flowsheet'
  | 'replay'
  | 'interface';

export type ShortcutActionId =
  | 'file:new-blank'
  | 'file:open-project'
  | 'file:save-project'
  | 'file:save-project-as'
  | 'file:project-library'
  | 'file:export-report'
  | 'file:home'
  | 'nav:pid'
  | 'nav:worksheet'
  | 'nav:fdd'
  | 'nav:stats'
  | 'nav:doe'
  | 'edit:undo'
  | 'edit:redo'
  | 'replay:toggle'
  | 'view:toggle-ribbon';

export interface ShortcutEntry {
  id: string;
  category: Exclude<ShortcutCategoryId, 'all'>;
  title: string;
  description: string;
  winKeys: string[];
  macKeys: string[];
  keywords: string[];
  actionId?: ShortcutActionId;
}

export interface ShortcutCategoryMeta {
  id: ShortcutCategoryId;
  label: string;
}

export const SHORTCUT_CATEGORIES: ShortcutCategoryMeta[] = [
  { id: 'all', label: 'All Shortcuts' },
  { id: 'project', label: 'Project & File' },
  { id: 'workspaces', label: 'Workspaces' },
  { id: 'flowsheet', label: 'P&ID Canvas' },
  { id: 'replay', label: 'Live Replay' },
  { id: 'interface', label: 'Interface & Help' },
];

export const PROCSENSE_SHORTCUTS: ShortcutEntry[] = [
  // Project & File
  {
    id: 'file-new',
    category: 'project',
    title: 'New Blank Project',
    description: 'Start a clean ISA-5.1 P&ID flowsheet workspace',
    winKeys: ['Ctrl', 'N'],
    macKeys: ['⌘', 'N'],
    keywords: ['create', 'blank', 'flowsheet', 'start'],
    actionId: 'file:new-blank',
  },
  {
    id: 'file-open',
    category: 'project',
    title: 'Open Project',
    description: 'Open a .procsense project file from local disk',
    winKeys: ['Ctrl', 'O'],
    macKeys: ['⌘', 'O'],
    keywords: ['load', 'import', 'disk', 'procsense', 'file'],
    actionId: 'file:open-project',
  },
  {
    id: 'file-save',
    category: 'project',
    title: 'Save Project',
    description: 'Save changes directly to the active .procsense file (or open Save As on first save)',
    winKeys: ['Ctrl', 'S'],
    macKeys: ['⌘', 'S'],
    keywords: ['persist', 'write', 'snapshot', 'disk'],
    actionId: 'file:save-project',
  },
  {
    id: 'file-save-as',
    category: 'project',
    title: 'Save Project As…',
    description: 'Write a new copy of the workspace snapshot to a chosen location',
    winKeys: ['Ctrl', 'Shift', 'S'],
    macKeys: ['⌘', '⇧', 'S'],
    keywords: ['copy', 'export', 'rename', 'procsense'],
    actionId: 'file:save-project-as',
  },
  {
    id: 'file-library',
    category: 'project',
    title: 'Project Library',
    description: 'Manage local disk snapshots, backups, and compressed exports',
    winKeys: ['Ctrl', 'Shift', 'L'],
    macKeys: ['⌘', '⇧', 'L'],
    keywords: ['snapshots', 'archive', 'history', 'restore'],
    actionId: 'file:project-library',
  },
  {
    id: 'file-report',
    category: 'project',
    title: 'Export Audit Report',
    description: 'Generate a branded PDF or offline HTML engineering audit report',
    winKeys: ['Ctrl', 'Shift', 'E'],
    macKeys: ['⌘', '⇧', 'E'],
    keywords: ['pdf', 'html', 'print', 'client', 'deliverable'],
    actionId: 'file:export-report',
  },
  {
    id: 'file-home',
    category: 'project',
    title: 'Return to Start Page',
    description: 'Switch back to templates, Aspen import shortcuts, and recent projects',
    winKeys: ['Ctrl', 'Shift', 'H'],
    macKeys: ['⌘', '⇧', 'H'],
    keywords: ['home', 'templates', 'start'],
    actionId: 'file:home',
  },

  // Workspaces
  {
    id: 'nav-pid',
    category: 'workspaces',
    title: 'Flowsheet (P&ID Studio)',
    description: 'Interactive ISA-5.1 P&ID / PFD diagramming and sensor overlays',
    winKeys: ['Ctrl', '1'],
    macKeys: ['⌘', '1'],
    keywords: ['pid', 'pfd', 'diagram', 'canvas', 'equipment'],
    actionId: 'nav:pid',
  },
  {
    id: 'nav-worksheet',
    category: 'workspaces',
    title: 'Data Worksheet',
    description: 'Inspect historian tables, calculated columns, and P&ID tag mapping',
    winKeys: ['Ctrl', '2'],
    macKeys: ['⌘', '2'],
    keywords: ['table', 'csv', 'excel', 'historian', 'tags'],
    actionId: 'nav:worksheet',
  },
  {
    id: 'nav-fdd',
    category: 'workspaces',
    title: 'Fault Diagnosis (FDD Lab)',
    description: 'PCA / DPCA, PLS soft sensors, Batch MPCA, Control Lab & classifiers',
    winKeys: ['Ctrl', '3'],
    macKeys: ['⌘', '3'],
    keywords: ['pca', 'pls', 'mpca', 'pid', 'clpm', 'fault', 'diagnosis'],
    actionId: 'nav:fdd',
  },
  {
    id: 'nav-stats',
    category: 'workspaces',
    title: 'Quality & SPC Statistics',
    description: 'Control charts, Cp/Cpk capability, ANOVA, Gage R&R, Weibull & regression',
    winKeys: ['Ctrl', '4'],
    macKeys: ['⌘', '4'],
    keywords: ['spc', 'cpk', 'anova', 'msa', 'gage', 'reliability', 'regression'],
    actionId: 'nav:stats',
  },
  {
    id: 'nav-doe',
    category: 'workspaces',
    title: 'Optimize (DOE & RSM)',
    description: 'Experimental designs, ANOVA surface fits, desirability & Monte Carlo simulation',
    winKeys: ['Ctrl', '5'],
    macKeys: ['⌘', '5'],
    keywords: ['doe', 'rsm', 'ccd', 'box-behnken', 'monte carlo', 'optimization'],
    actionId: 'nav:doe',
  },

  // P&ID Canvas & Editing
  {
    id: 'edit-undo',
    category: 'flowsheet',
    title: 'Undo Flowsheet Edit',
    description: 'Revert the previous symbol, pipe, or property change in P&ID Studio',
    winKeys: ['Ctrl', 'Z'],
    macKeys: ['⌘', 'Z'],
    keywords: ['revert', 'back', 'history'],
    actionId: 'edit:undo',
  },
  {
    id: 'edit-redo',
    category: 'flowsheet',
    title: 'Redo Flowsheet Edit',
    description: 'Re-apply the most recently undone flowsheet change',
    winKeys: ['Ctrl', 'Y'],
    macKeys: ['⌘', '⇧', 'Z'],
    keywords: ['forward', 'history'],
    actionId: 'edit:redo',
  },
  {
    id: 'canvas-copy',
    category: 'flowsheet',
    title: 'Copy Selected Symbols',
    description: 'Copy selected equipment, instruments, and internal piping to the P&ID clipboard',
    winKeys: ['Ctrl', 'C'],
    macKeys: ['⌘', 'C'],
    keywords: ['copy', 'clipboard', 'clone', 'symbol', 'equipment'],
  },
  {
    id: 'canvas-paste',
    category: 'flowsheet',
    title: 'Paste Copied Symbols',
    description: 'Paste copied units with auto-incremented ISA-5.1 tags and clean offset',
    winKeys: ['Ctrl', 'V'],
    macKeys: ['⌘', 'V'],
    keywords: ['paste', 'clipboard', 'insert', 'symbol', 'tag'],
  },
  {
    id: 'canvas-duplicate',
    category: 'flowsheet',
    title: 'Duplicate Selected Symbols',
    description: 'Clone selected equipment or instruments in one step with fresh tag IDs',
    winKeys: ['Ctrl', 'D'],
    macKeys: ['⌘', 'D'],
    keywords: ['duplicate', 'clone', 'repeat', 'cad', 'symbol'],
  },
  {
    id: 'canvas-delete',
    category: 'flowsheet',
    title: 'Delete Selected Items',
    description: 'Remove selected equipment nodes, instruments, or pipes on the canvas',
    winKeys: ['Delete'],
    macKeys: ['⌫'],
    keywords: ['remove', 'backspace', 'node', 'edge', 'pipe'],
  },
  {
    id: 'canvas-box-select',
    category: 'flowsheet',
    title: 'Box-Select Symbols',
    description: 'Hold Shift and drag across the canvas to select multiple units at once',
    winKeys: ['Shift', 'Drag'],
    macKeys: ['⇧', 'Drag'],
    keywords: ['marquee', 'multi', 'group', 'select'],
  },
  {
    id: 'canvas-zoom',
    category: 'flowsheet',
    title: 'Zoom Canvas',
    description: 'Scroll the mouse wheel or pinch trackpad to zoom in and out smoothly',
    winKeys: ['Scroll'],
    macKeys: ['Scroll'],
    keywords: ['magnify', 'scale', 'viewport'],
  },

  // Live Replay
  {
    id: 'replay-toggle',
    category: 'replay',
    title: 'Play / Pause Historian Replay',
    description: 'Toggle live time-series playback across P&ID sensor overlays and trend charts',
    winKeys: ['Space'],
    macKeys: ['Space'],
    keywords: ['playback', 'timeline', 'pause', 'start', 'stop', 'monitor'],
    actionId: 'replay:toggle',
  },

  // Interface & Help
  {
    id: 'help-shortcuts',
    category: 'interface',
    title: 'Keyboard Shortcuts Reference',
    description: 'Open or close this interactive keyboard reference from any screen',
    winKeys: ['F1'],
    macKeys: ['F1'],
    keywords: ['help', 'keys', 'cheatsheet', 'hotkeys', 'guide'],
  },
  {
    id: 'view-ribbon',
    category: 'interface',
    title: 'Collapse / Expand Ribbon',
    description: 'Toggle the contextual formatting ribbon to maximize workspace height',
    winKeys: ['Ctrl', 'F1'],
    macKeys: ['⌃', 'F1'],
    keywords: ['toolbar', 'fullscreen', 'canvas', 'height'],
    actionId: 'view:toggle-ribbon',
  },
  {
    id: 'ui-escape',
    category: 'interface',
    title: 'Close Modal or Popover',
    description: 'Dismiss the active dialog, dropdown menu, or clear search input',
    winKeys: ['Esc'],
    macKeys: ['Esc'],
    keywords: ['cancel', 'dismiss', 'exit'],
  },
];

export function detectMacPlatform(platformHint?: string): boolean {
  const g = globalThis as {
    procsenseDesktop?: { platform?: string };
    navigator?: { platform?: string };
  };
  const hint = (
    platformHint ??
    g.procsenseDesktop?.platform ??
    g.navigator?.platform ??
    ''
  ).toLowerCase();
  return hint.includes('darwin') || hint.includes('mac');
}

export function formatShortcutChord(entry: ShortcutEntry, isMac: boolean): string[] {
  return isMac ? entry.macKeys : entry.winKeys;
}

export function filterShortcuts(
  shortcuts: readonly ShortcutEntry[],
  query: string,
  category: ShortcutCategoryId,
  isMac = false
): ShortcutEntry[] {
  const normalizedQuery = query.trim().toLowerCase();
  return shortcuts.filter((entry) => {
    if (category !== 'all' && entry.category !== category) {
      return false;
    }
    if (!normalizedQuery) {
      return true;
    }
    const keysText = [
      ...entry.winKeys,
      ...entry.macKeys,
      entry.winKeys.join('+'),
      entry.macKeys.join('+'),
      formatShortcutChord(entry, isMac).join(' '),
    ]
      .join(' ')
      .toLowerCase();

    const haystack = [
      entry.title,
      entry.description,
      entry.category,
      ...entry.keywords,
      keysText,
    ]
      .join(' ')
      .toLowerCase();

    return normalizedQuery
      .split(/\s+/)
      .every((token) => haystack.includes(token));
  });
}

export function groupShortcutsByCategory(
  shortcuts: readonly ShortcutEntry[]
): Array<{ category: Exclude<ShortcutCategoryId, 'all'>; label: string; items: ShortcutEntry[] }> {
  const groups: Array<{
    category: Exclude<ShortcutCategoryId, 'all'>;
    label: string;
    items: ShortcutEntry[];
  }> = [];

  for (const meta of SHORTCUT_CATEGORIES) {
    if (meta.id === 'all') continue;
    const items = shortcuts.filter((s) => s.category === meta.id);
    if (items.length > 0) {
      groups.push({ category: meta.id, label: meta.label, items });
    }
  }
  return groups;
}
