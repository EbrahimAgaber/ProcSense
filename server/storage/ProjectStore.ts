/**
 * P0-4: Pluggable Project Storage Interface & Local Filesystem / In-Memory Adapters.
 *
 * Decouples transient session compute state from durable project snapshots (.procsense.json)
 * so single-node air-gapped Docker deployments persist cleanly to DATA_DIR, while keeping
 * a clean async interface ready for future PostgreSQL / Firestore adapters (P2-1).
 */

import fs from 'node:fs';
import path from 'node:path';
import { NotFoundError, ValidationError } from '../errors.ts';
import type { ProjectListItem, ProjectSnapshot } from '../types.ts';

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

export function assertValidProjectId(id: string): string {
  const trimmed = String(id ?? '').trim();
  if (!SAFE_ID_RE.test(trimmed)) {
    throw new ValidationError(
      'Invalid project ID. Use 1–64 alphanumeric characters, hyphens, or underscores.'
    );
  }
  return trimmed;
}

export interface IProjectStore {
  readonly backendName: 'filesystem' | 'memory';
  saveProject(sessionId: string, snapshot: ProjectSnapshot): Promise<ProjectListItem>;
  getProject(sessionId: string, projectId: string): Promise<ProjectSnapshot>;
  listProjects(sessionId: string): Promise<ProjectListItem[]>;
  deleteProject(sessionId: string, projectId: string): Promise<void>;
}

interface StoredRecord {
  sessionId: string;
  snapshot: ProjectSnapshot;
}

function toListItem(snapshot: ProjectSnapshot): ProjectListItem {
  return {
    id: snapshot.metadata.id,
    name: snapshot.metadata.name,
    createdAt: snapshot.metadata.createdAt,
    updatedAt: snapshot.metadata.updatedAt,
    schemaVersion: snapshot.schemaVersion,
    hasDataset: Boolean(snapshot.dataset),
    datasetFilename: snapshot.dataset?.filename ?? null,
  };
}

/**
 * Session-isolated in-memory project store (default when DATA_DIR is unset).
 */
export class InMemoryProjectStore implements IProjectStore {
  readonly backendName = 'memory' as const;
  private records = new Map<string, Map<string, ProjectSnapshot>>();

  async saveProject(sessionId: string, snapshot: ProjectSnapshot): Promise<ProjectListItem> {
    const id = assertValidProjectId(snapshot.metadata.id);
    let bucket = this.records.get(sessionId);
    if (!bucket) {
      bucket = new Map();
      this.records.set(sessionId, bucket);
    }
    const copy = structuredClone(snapshot);
    copy.metadata.id = id;
    bucket.set(id, copy);
    return toListItem(copy);
  }

  async getProject(sessionId: string, projectId: string): Promise<ProjectSnapshot> {
    const id = assertValidProjectId(projectId);
    const snap = this.records.get(sessionId)?.get(id);
    if (!snap) {
      throw new NotFoundError(`Project '${id}' not found in your session.`);
    }
    return structuredClone(snap);
  }

  async listProjects(sessionId: string): Promise<ProjectListItem[]> {
    const bucket = this.records.get(sessionId);
    if (!bucket) return [];
    return Array.from(bucket.values())
      .map(toListItem)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async deleteProject(sessionId: string, projectId: string): Promise<void> {
    const id = assertValidProjectId(projectId);
    const bucket = this.records.get(sessionId);
    if (!bucket || !bucket.delete(id)) {
      throw new NotFoundError(`Project '${id}' not found in your session.`);
    }
  }
}

/**
 * Durable local-filesystem JSON adapter for single-node & air-gapped Docker deployments.
 * Stores versioned `.procsense.json` files inside `baseDir` with strict path-traversal
 * confinement and atomic temp-file writes.
 */
export class LocalFileProjectStore implements IProjectStore {
  readonly backendName = 'filesystem' as const;
  private readonly baseDir: string;

  constructor(dataDir: string) {
    this.baseDir = path.resolve(dataDir, 'projects');
    fs.mkdirSync(this.baseDir, { recursive: true });
  }

  private resolveSafePath(sessionId: string, projectId: string): string {
    const safeSession = assertValidProjectId(sessionId);
    const safeId = assertValidProjectId(projectId);
    const sessionDir = path.resolve(this.baseDir, safeSession);
    if (!sessionDir.startsWith(this.baseDir + path.sep)) {
      throw new ValidationError('Invalid session storage path.');
    }
    const filePath = path.resolve(sessionDir, `${safeId}.procsense.json`);
    if (!filePath.startsWith(sessionDir + path.sep)) {
      throw new ValidationError('Invalid project file path.');
    }
    return filePath;
  }

  async saveProject(sessionId: string, snapshot: ProjectSnapshot): Promise<ProjectListItem> {
    const filePath = this.resolveSafePath(sessionId, snapshot.metadata.id);
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });

    const record: StoredRecord = {
      sessionId,
      snapshot,
    };
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(record), 'utf8');
    fs.renameSync(tmpPath, filePath);
    return toListItem(snapshot);
  }

  async getProject(sessionId: string, projectId: string): Promise<ProjectSnapshot> {
    const filePath = this.resolveSafePath(sessionId, projectId);
    if (!fs.existsSync(filePath)) {
      throw new NotFoundError(`Project '${projectId}' not found in your session.`);
    }
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as StoredRecord;
      if (!raw || raw.sessionId !== sessionId || !raw.snapshot) {
        throw new NotFoundError(`Project '${projectId}' not found in your session.`);
      }
      return raw.snapshot;
    } catch (err) {
      if (err instanceof NotFoundError) throw err;
      throw new ValidationError(`Stored project '${projectId}' is corrupted.`);
    }
  }

  async listProjects(sessionId: string): Promise<ProjectListItem[]> {
    const safeSession = assertValidProjectId(sessionId);
    const sessionDir = path.resolve(this.baseDir, safeSession);
    if (!sessionDir.startsWith(this.baseDir + path.sep) || !fs.existsSync(sessionDir)) {
      return [];
    }
    const items: ProjectListItem[] = [];
    for (const name of fs.readdirSync(sessionDir)) {
      if (!name.endsWith('.procsense.json')) continue;
      const fullPath = path.resolve(sessionDir, name);
      if (!fullPath.startsWith(sessionDir + path.sep)) continue;
      try {
        const raw = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as StoredRecord;
        if (raw?.snapshot?.metadata?.id) {
          items.push(toListItem(raw.snapshot));
        }
      } catch {
        // Skip unreadable/corrupt file entries without crashing listing
      }
    }
    return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async deleteProject(sessionId: string, projectId: string): Promise<void> {
    const filePath = this.resolveSafePath(sessionId, projectId);
    if (!fs.existsSync(filePath)) {
      throw new NotFoundError(`Project '${projectId}' not found in your session.`);
    }
    fs.unlinkSync(filePath);
  }
}

export function createProjectStore(dataDir = process.env.DATA_DIR): IProjectStore {
  const trimmed = (dataDir ?? '').trim();
  if (trimmed === ':memory:') {
    return new InMemoryProjectStore();
  }
  const targetDir = trimmed.length > 0 ? trimmed : path.resolve(process.cwd(), '.procsense_data');
  return new LocalFileProjectStore(targetDir);
}
