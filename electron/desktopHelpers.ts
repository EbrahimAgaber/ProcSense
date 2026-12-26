import path from 'node:path';

export const SUPPORTED_PROJECT_EXTENSIONS = [
  '.procsense.json.gz',
  '.procsense.json',
  '.procsense',
] as const;

export function isSupportedProjectFile(candidate: string): boolean {
  const trimmed = String(candidate ?? '').trim();
  if (!trimmed || trimmed.startsWith('-')) return false;
  // Reject URL schemes like http://, https://, file://, javascript:
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) return false;
  const lower = trimmed.toLowerCase();
  return SUPPORTED_PROJECT_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/**
 * Extracts a double-clicked / CLI-supplied .procsense project file path from Electron argv.
 * Skips executable path, app entry script ('.' or .js/.ts), and command-line flags.
 */
export function extractProjectFilePathFromArgv(
  argv: readonly string[],
  fileExists?: (resolvedPath: string) => boolean
): string | null {
  if (!Array.isArray(argv) || argv.length <= 1) return null;
  for (let i = 1; i < argv.length; i++) {
    const raw = String(argv[i] ?? '').trim();
    if (!raw || raw.startsWith('-') || raw === '.') continue;
    if (!isSupportedProjectFile(raw)) continue;
    const resolved = path.resolve(raw);
    if (!fileExists || fileExists(resolved)) {
      return resolved;
    }
  }
  return null;
}

/**
 * Formats an Aspen-style desktop window title bar string showing the active document
 * name or filename plus an unsaved asterisk (*) when dirty.
 */
export function formatDesktopWindowTitle(
  projectName: string,
  filePath: string | null,
  isDirty: boolean
): string {
  const dirtyMark = isDirty ? '*' : '';
  const trimmedPath = (filePath ?? '').trim();
  if (trimmedPath) {
    const base = trimmedPath.split(/[\\/]/).filter(Boolean).pop();
    if (base) {
      return `${base}${dirtyMark} — ProcSense`;
    }
  }
  const cleanName = (projectName ?? '').trim();
  if (cleanName) {
    return `${cleanName}${dirtyMark} — ProcSense`;
  }
  return `ProcSense${dirtyMark} — Process Intelligence Workbench`;
}

/**
 * Normalizes a filesystem path for trusted-path allowlist lookups.
 */
export function normalizeTrustedFilePath(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/**
 * Verifies that a direct save-in-place IPC write targets a path explicitly opened
 * or chosen via a native OS file dialog/association during this session.
 */
export function isTrustedProjectWritePath(
  filePath: string,
  trustedPaths: ReadonlySet<string>
): boolean {
  const trimmed = String(filePath ?? '').trim();
  if (!trimmed) return false;
  return trustedPaths.has(normalizeTrustedFilePath(trimmed));
}
