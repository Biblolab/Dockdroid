/**
 * Klient for Dockhands offentlige REST-API.
 *
 * Dokumentasjon: https://dockhand.pro/manual (seksjon "API reference").
 * Autentisering: Authorization: Bearer dh_...
 *
 * Appen er defensiv: svarkaner varierer mellom versjoner, så alle lesninger
 * normaliseres (se normalize* under).
 */

import type { ActivityEvent, BackupConfig, BackupConfigInput, BackupDestination, Container, ComposeStack, ContainerExecResult, ContainerFileEntry, ContainerFileListing, ContainerInspect, ContainerStats, DockerImage, DockerNetwork, DockerVolume, DockhandEnvironment, DockhandTemplate, DockhandTemplateEnv, GitStack, HostInfo, LogLine, PruneResult, Schedule, StackContainer, StackDeployRun, StackStats, SystemInfo, TemplateSource } from '../types';
import { getCurrentLang, translate } from '../i18n/translations';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'ApiError';
  }
}

export interface DockhandClientOptions {
  baseUrl: string;
  token: string;
  /** Valgfri id for environment; sendes som ?env= på alle kall. */
  envId?: string | null;
  /** Timeout i ms per kall (default 20s). */
  timeoutMs?: number;
}

export class DockhandClient {
  private baseUrl: string;
  private token: string;
  private envId: string | null;
  private timeoutMs: number;

  constructor(opts: DockhandClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.token = opts.token.trim();
    this.envId = opts.envId ?? null;
    this.timeoutMs = opts.timeoutMs ?? 20000;
  }

  withEnv(envId: string | null): DockhandClient {
    const c = new DockhandClient({
      baseUrl: this.baseUrl,
      token: this.token,
      envId,
      timeoutMs: this.timeoutMs,
    });
    return c;
  }

  /** Auth-headere for REST og WebSocket. */
  getAuthHeaders(): Record<string, string> {
    return { Authorization: `Bearer ${this.token}` };
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  getEnvId(): string | null {
    return this.envId;
  }

  buildUrl(path: string, query?: Record<string, string | number | null | undefined>): string {
    const url = new URL(this.baseUrl + path);
    if (this.envId) url.searchParams.set('env', this.envId);
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== null && v !== undefined && v !== '') url.searchParams.set(k, String(v));
    }
    return url.toString();
  }

  /** Rå fetch mot API-et med bearer-token, JSON-håndtering og timeout. */
  async request<T>(
    path: string,
    init: RequestInit & {
      query?: Record<string, string | number | null | undefined>;
      timeoutMs?: number;
    } = {},
  ): Promise<T> {
    const { query, timeoutMs, ...rest } = init;
    const url = this.buildUrl(path, query);
    const urlString = url;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs ?? this.timeoutMs);
    try {
      const res = await fetch(urlString, {
        ...rest,
        signal: controller.signal,
        headers: {
          ...this.getAuthHeaders(),
          Accept: 'application/json',
          ...(typeof rest.body === 'string' ? { 'Content-Type': 'application/json' } : {}),
          ...(rest.headers ?? {}),
        },
      });

      const text = await res.text();
      const data = text ? safeJson(text) : null;

      if (!res.ok) {
        const lang = getCurrentLang();
        const msg =
          pickMessage(data) ??
          (res.status === 401
            ? translate(lang, 'err_unauthorized')
            : res.status === 403
              ? translate(lang, 'err_forbidden')
              : translate(lang, 'err_request_failed', { status: res.status }));
        throw new ApiError(res.status, msg);
      }
      return data as T;
    } catch (e) {
      if (e instanceof ApiError) throw e;
      // `DOMException` finnes ikke globalt i React Native/Hermes, og whatwg-fetch
      // avviser med sin egen lokale polyfill. Sjekk signalet i stedet for typen.
      if (controller.signal.aborted || (e instanceof Error && e.name === 'AbortError')) {
        throw new ApiError(0, translate(getCurrentLang(), 'err_timeout'));
      }
      const raw = e instanceof Error ? e.message : String(e);
      if (/network|fetch|failed/i.test(raw)) {
        throw new ApiError(0, translate(getCurrentLang(), 'err_network'));
      }
      throw new ApiError(0, raw);
    } finally {
      clearTimeout(timer);
    }
  }

  // ---------------------------------------------------------------- miljøer

  async getEnvironments(): Promise<DockhandEnvironment[]> {
    const data = await this.request<unknown>('/api/environments');
    const list = toArray<any>(data, ['environments', 'data', 'items']);
    return list
      .map((e) => ({
        id: String(e?.id ?? e?.Id ?? e?.ID ?? ''),
        name: String(e?.name ?? e?.Name ?? `Miljø ${e?.id ?? ''}`),
      }))
      .filter((e) => e.id.length > 0);
  }

  // ------------------------------------------------------------- vert/server

  /** Vertsinfo for gjeldende miljø (hostname, IP, plattform, Docker-versjon osv.). */
  async getHostInfo(): Promise<HostInfo> {
    const data = await this.request<unknown>('/api/host');
    return normalizeHostInfo(data);
  }

  /** Systeminfo for Dockhand-serveren (runtime, database, statistikk). */
  async getSystemInfo(): Promise<SystemInfo> {
    const data = await this.request<unknown>('/api/system');
    return normalizeSystemInfo(data);
  }

  // ------------------------------------------------------------- containere

  async getContainers(): Promise<Container[]> {
    const data = await this.request<unknown>('/api/containers');
    return normalizeContainers(data);
  }

  /** Cachet resultat av siste oppdateringssjekk (trigger ingen sjekk). */
  async getPendingUpdates(): Promise<Container[]> {
    try {
      const data = await this.request<unknown>('/api/containers/pending-updates');
      return normalizePendingUpdates(data);
    } catch (e) {
      // Eldre versjoner kan mangle pending-updates – fall tilbake til check-updates
      if (e instanceof ApiError && e.status !== 0 && e.status !== 404 && e.status !== 405) throw e;
      const data = await this.request<unknown>('/api/containers/check-updates');
      return normalizePendingUpdates(data);
    }
  }

  /** Compose-stacks for gjeldende miljø. */
  async getStacks(): Promise<ComposeStack[]> {
    const data = await this.request<unknown>('/api/stacks');
    return normalizeStacks(data);
  }

  // ------------------------------------------------------------- maler
  async getTemplates(): Promise<DockhandTemplate[]> {
    const data = await this.request<unknown>('/api/templates');
    return normalizeTemplates(data);
  }

  async getTemplateCompose(template: DockhandTemplate): Promise<string> {
    const data = await this.request<{ compose?: unknown; error?: unknown }>('/api/templates/compose', {
      method: 'POST',
      body: JSON.stringify({ template }),
      timeoutMs: 120000,
    });
    if (typeof data?.compose !== 'string' || !data.compose.trim()) {
      const msg = typeof data?.error === 'string' && data.error ? data.error : translate(getCurrentLang(), 'templates_composeFailed');
      throw new ApiError(0, msg);
    }
    return data.compose;
  }

  async getTemplateSources(): Promise<TemplateSource[]> {
    const data = await this.request<unknown>('/api/templates/sources');
    return normalizeTemplateSources(data);
  }

  async updateTemplateSource(id: number, updates: { enabled?: boolean; name?: string; url?: string }): Promise<void> {
    await this.request<unknown>('/api/templates/sources', {
      method: 'PUT',
      body: JSON.stringify({ id, ...updates }),
    });
  }

  async addTemplateSource(name: string, url: string): Promise<TemplateSource> {
    const data = await this.request<unknown>('/api/templates/sources', {
      method: 'POST',
      body: JSON.stringify({ name: name.trim(), url: url.trim() }),
    });
    const added = normalizeTemplateSources([data])[0];
    if (!added) throw new ApiError(0, translate(getCurrentLang(), 'templates_sourceAddFailed'));
    return added;
  }

  async deleteTemplateSource(id: number): Promise<void> {
    await this.request<unknown>('/api/templates/sources', {
      method: 'DELETE',
      query: { id },
    });
  }

  /** Henter parsede miljøvariabler for en stack. */
  async getStackEnv(name: string): Promise<{ key: string; value: string; isSecret?: boolean }[]> {
    const data = await this.request<unknown>(`/api/stacks/${encodeURIComponent(name)}/env`);
    return normalizeStackEnv(data);
  }

  /** Henter rå .env-filinnhold for en stack. */
  async getStackEnvRaw(name: string): Promise<string> {
    const info = await this.getStackEnvRawFile(name);
    return info.content;
  }

  /** Rå .env-fil med hash for konfliktdeteksjon ved lagring. */
  async getStackEnvRawFile(name: string): Promise<{ content: string; hash: string | null; noEnvFile: boolean }> {
    const data = await this.request<unknown>(`/api/stacks/${encodeURIComponent(name)}/env/raw`);
    if (typeof data === 'string') return { content: data, hash: null, noEnvFile: false };
    if (data && typeof data === 'object') {
      const o = data as Record<string, unknown>;
      return {
        content: typeof o.content === 'string' ? o.content : '',
        hash: typeof o.hash === 'string' ? o.hash : null,
        noEnvFile: o.noEnvFile === true,
      };
    }
    return { content: '', hash: null, noEnvFile: false };
  }

  /** Henter compose-innhold og hash for en stack (til redigering). */
  async getStackCompose(name: string): Promise<{ content: string; hash: string | null }> {
    const data = await this.request<unknown>(`/api/stacks/${encodeURIComponent(name)}/compose`);
    if (data && typeof data === 'object') {
      const o = data as Record<string, unknown>;
      return {
        content: typeof o.content === 'string' ? o.content : '',
        hash: typeof o.hash === 'string' ? o.hash : null,
      };
    }
    return { content: '', hash: null };
  }

  /** Lagrer compose-innhold; expectedHash gir 409 hvis filen er endret siden den ble lest. */
  async saveStackCompose(name: string, content: string, opts?: { expectedHash?: string | null }): Promise<string | null> {
    const res = await this.request<{ success?: boolean; hash?: string; error?: string }>(
      `/api/stacks/${encodeURIComponent(name)}/compose`,
      {
        method: 'PUT',
        body: JSON.stringify({
          content,
          ...(opts?.expectedHash ? { expectedHash: opts.expectedHash } : {}),
          restart: false,
        }),
        timeoutMs: 120000,
      },
    );
    if (res && res.success === false) {
      throw new ApiError(0, res.error || translate(getCurrentLang(), 'stack_editFailed'));
    }
    return typeof res?.hash === 'string' ? res.hash : null;
  }

  /** Lagrer rå .env-fil; tomt innhold sletter filen. */
  async saveStackEnvRaw(name: string, content: string, opts?: { expectedHash?: string | null }): Promise<string | null> {
    const res = await this.request<{ success?: boolean; hash?: string; error?: string; conflict?: string }>(
      `/api/stacks/${encodeURIComponent(name)}/env/raw`,
      {
        method: 'PUT',
        body: JSON.stringify({
          content,
          ...(opts?.expectedHash ? { expectedHash: opts.expectedHash } : {}),
        }),
        timeoutMs: 120000,
      },
    );
    if (res && res.success === false) {
      throw new ApiError(0, res.error || translate(getCurrentLang(), 'stack_editFailed'));
    }
    return typeof res?.hash === 'string' ? res.hash : null;
  }

  async getStackDeploys(name: string): Promise<StackDeployRun[]> {
    const data = await this.request<unknown>(`/api/stacks/${encodeURIComponent(name)}/deploys`);
    return normalizeStackDeploys(data);
  }

  async getStackDeployLog(name: string, runId: number): Promise<string> {
    const data = await this.request<unknown>(
      `/api/stacks/${encodeURIComponent(name)}/deploys/${runId}/log`,
      { timeoutMs: 60000 },
    );
    if (typeof data === 'string') return data;
    if (data && typeof data === 'object') {
      const o = data as Record<string, unknown>;
      if (typeof o['log'] === 'string') return o['log'] as string;
      if (typeof o['output'] === 'string') return o['output'] as string;
    }
    return '';
  }

  /** Redeployer en stack (pull + recreate). */
  async deployStack(name: string, opts?: { pull?: boolean; build?: boolean; forceRecreate?: boolean }): Promise<void> {
    const res = await this.request<{ success?: boolean; error?: string }>(
      `/api/stacks/${encodeURIComponent(name)}/deploy`,
      {
        method: 'POST',
        body: JSON.stringify({
          pull: opts?.pull ?? true,
          build: opts?.build ?? false,
          forceRecreate: opts?.forceRecreate ?? false,
        }),
        timeoutMs: 300000,
      },
    );
    if (res && res.success === false) {
      throw new ApiError(0, res.error || translate(getCurrentLang(), 'err_deploy_failed'));
    }
  }

  /** Fjerner en stack (compose-fil + containere). */
  async deleteStack(name: string): Promise<void> {
    await this.request<unknown>(`/api/stacks/${encodeURIComponent(name)}`, {
      method: 'DELETE',
      timeoutMs: 300000,
    });
  }

  /** Stopper en stack (fjerner containere og nettverk). */
  async downStack(name: string, removeVolumes = false): Promise<void> {
    await this.request<unknown>(`/api/stacks/${encodeURIComponent(name)}/down`, {
      method: 'POST',
      body: JSON.stringify({ removeVolumes }),
      timeoutMs: 300000,
    });
  }

  /** Omstarter en stack. */
  async restartStack(name: string, mode: 'restart' | 'ordered' | 'recreate' = 'restart'): Promise<void> {
    const res = await this.request<{ success?: boolean; error?: string }>(
      `/api/stacks/${encodeURIComponent(name)}/restart`,
      {
        method: 'POST',
        query: { mode },
        timeoutMs: 300000,
      },
    );
    if (res && res.success === false) {
      throw new ApiError(0, res.error || translate(getCurrentLang(), 'err_restart_failed'));
    }
  }

  /** Oppretter (og valgfritt deployer) en ny Compose-stack. */
  async createStack(
    name: string,
    compose: string,
    start: boolean,
    envVars?: { key: string; value: string; isSecret?: boolean }[],
  ): Promise<void> {
    const res = await this.request<{ success?: boolean; error?: string }>(
      '/api/stacks',
      {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          compose,
          start,
          envVars: envVars ?? [],
        }),
        timeoutMs: 300000,
      },
    );
    if (res && res.success === false) {
      throw new ApiError(0, res.error || translate(getCurrentLang(), 'err_request_failed', { status: 0 }));
    }
  }

  // ------------------------------------------------------ container-filer

  /** List innholdet i en mappe inne i en container. */
  async listContainerFiles(id: string, path = '/'): Promise<ContainerFileListing> {
    const data = await this.request<unknown>(`/api/containers/${encodeURIComponent(id)}/files`, {
      query: { path },
    });
    const listing = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
    const rawEntries = Array.isArray(listing.entries)
      ? listing.entries
      : Array.isArray(data)
        ? data
        : toArray<unknown>(data, ['entries', 'files', 'items']);
    const entries: ContainerFileEntry[] = [];
    for (const raw of rawEntries) {
      if (!raw || typeof raw !== 'object') continue;
      const e = raw as Record<string, unknown>;
      const name = typeof e.name === 'string' ? e.name : typeof e.Name === 'string' ? e.Name : '';
      if (!name) continue;
      const typeRaw = typeof e.type === 'string' ? e.type.toLowerCase() : '';
      const type: ContainerFileEntry['type'] =
        typeRaw === 'directory' || typeRaw === 'dir' || typeRaw === 'folder'
          ? 'directory'
          : typeRaw === 'symlink' || typeRaw === 'link'
            ? 'symlink'
            : typeRaw === 'file'
              ? 'file'
              : 'other';
      entries.push({
        name,
        type,
        size: typeof e.size === 'number' ? e.size : Number(e.size) || 0,
        permissions: typeof e.permissions === 'string' ? e.permissions : undefined,
        owner: typeof e.owner === 'string' ? e.owner : undefined,
        group: typeof e.group === 'string' ? e.group : undefined,
        modified: typeof e.modified === 'string' ? e.modified : typeof e.mtime === 'string' ? e.mtime : undefined,
        linkTarget: typeof e.linkTarget === 'string' ? e.linkTarget : undefined,
        readonly: typeof e.readonly === 'boolean' ? e.readonly : undefined,
      });
    }
    return {
      path: typeof listing.path === 'string' ? listing.path : path,
      entries,
    };
  }

  async readContainerFile(id: string, path: string): Promise<string> {
    const data = await this.request<unknown>(`/api/containers/${encodeURIComponent(id)}/files/content`, {
      query: { path },
      timeoutMs: 60000,
    });
    if (data && typeof data === 'object' && typeof (data as Record<string, unknown>).content === 'string') {
      return (data as Record<string, unknown>).content as string;
    }
    return typeof data === 'string' ? data : '';
  }

  async writeContainerFile(id: string, path: string, content: string): Promise<void> {
    await this.request<unknown>(`/api/containers/${encodeURIComponent(id)}/files/content`, {
      method: 'PUT',
      query: { path },
      body: JSON.stringify({ content }),
      timeoutMs: 60000,
    });
  }

  async deleteContainerFile(id: string, path: string): Promise<void> {
    await this.request<unknown>(`/api/containers/${encodeURIComponent(id)}/files/delete`, {
      method: 'DELETE',
      query: { path },
      timeoutMs: 60000,
    });
  }

  async createContainerPath(id: string, path: string, type: 'file' | 'directory'): Promise<void> {
    await this.request<unknown>(`/api/containers/${encodeURIComponent(id)}/files/create`, {
      method: 'POST',
      body: JSON.stringify({ path, type }),
      timeoutMs: 60000,
    });
  }

  async renameContainerPath(id: string, oldPath: string, newPath: string): Promise<void> {
    await this.request<unknown>(`/api/containers/${encodeURIComponent(id)}/files/rename`, {
      method: 'POST',
      body: JSON.stringify({ oldPath, newPath }),
      timeoutMs: 60000,
    });
  }

  async uploadContainerFiles(
    id: string,
    dir: string,
    files: { uri: string; name: string; mimeType?: string | null }[],
  ): Promise<void> {
    const form = new FormData();
    for (const f of files) {
      form.append('files', {
        uri: f.uri,
        name: f.name,
        type: f.mimeType || 'application/octet-stream',
      } as unknown as Blob);
    }
    await this.request<unknown>(`/api/containers/${encodeURIComponent(id)}/files/upload`, {
      method: 'POST',
      query: { path: dir },
      body: form as unknown as BodyInit,
      timeoutMs: 300000,
    });
  }

  /** Tilgjengelige skall i containeren (for interaktiv terminal). */
  async getContainerShells(id: string): Promise<{ defaultShell: string; shells: string[] }> {
    try {
      const data = await this.request<unknown>(`/api/containers/${encodeURIComponent(id)}/shells`);
      const o = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
      const shells = Array.isArray(o.shells)
        ? o.shells.filter((x): x is string => typeof x === 'string' && x.length > 0)
        : [];
      const def = typeof o.defaultShell === 'string' && o.defaultShell ? o.defaultShell : shells[0] || '/bin/sh';
      return { defaultShell: def, shells: shells.length ? shells : [def] };
    } catch {
      return { defaultShell: '/bin/sh', shells: ['/bin/sh'] };
    }
  }

  /** Kjør en kort kommando i containeren og få stdout/stderr/exitkode tilbake. */
  async runContainerCommand(
    id: string,
    cmd: string[],
    opts?: { user?: string; workingDir?: string },
  ): Promise<ContainerExecResult> {
    const data = await this.request<unknown>(`/api/containers/${encodeURIComponent(id)}/exec/run`, {
      method: 'POST',
      body: JSON.stringify({
        cmd,
        ...(opts?.user ? { user: opts.user } : {}),
        ...(opts?.workingDir ? { workingDir: opts.workingDir } : {}),
      }),
      timeoutMs: 60000,
    });
    const o = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
    return {
      stdout: typeof o.stdout === 'string' ? o.stdout : '',
      stderr: typeof o.stderr === 'string' ? o.stderr : '',
      exitCode: typeof o.exitCode === 'number' ? o.exitCode : Number(o.exitCode) || 0,
    };
  }

  // ------------------------------------------------------------- git stacks

  async getGitStacks(): Promise<GitStack[]> {
    const data = await this.request<unknown>('/api/git/stacks');
    return toArray<any>(data, ['stacks', 'data', 'items']).map((raw) => {
      const o = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};
      const repo = o.repository && typeof o.repository === 'object' ? o.repository : null;
      return {
        id: Number(o.id ?? 0),
        stackName: String(o.stackName ?? o.name ?? ''),
        branch: typeof o.branch === 'string' ? o.branch : null,
        composePath: String(o.composePath ?? ''),
        envFilePath: typeof o.envFilePath === 'string' ? o.envFilePath : null,
        lastSync: typeof o.lastSync === 'string' ? o.lastSync : null,
        lastCommit: typeof o.lastCommit === 'string' ? o.lastCommit : null,
        syncStatus: typeof o.syncStatus === 'string' ? o.syncStatus : null,
        syncError: typeof o.syncError === 'string' ? o.syncError : null,
        autoUpdate: o.autoUpdate === true,
        repository: repo
          ? {
              id: Number(repo.id ?? 0),
              name: String(repo.name ?? ''),
              url: String(repo.url ?? ''),
              branch: String(repo.branch ?? ''),
            }
          : null,
      };
    });
  }

  async syncGitStack(id: number): Promise<{ success: boolean; error?: string }> {
    const res = await this.request<{ success?: boolean; error?: string }>(
      `/api/git/stacks/${id}/sync`,
      { method: 'POST', timeoutMs: 120000 },
    );
    return { success: res?.success !== false, error: res?.error };
  }

  async deployGitStack(id: number): Promise<{ success: boolean; error?: string; output?: string }> {
    const res = await this.request<{ success?: boolean; error?: string; output?: string }>(
      `/api/git/stacks/${id}/deploy`,
      { method: 'POST', timeoutMs: 600000 },
    );
    return { success: res?.success !== false, error: res?.error, output: res?.output };
  }

  // ------------------------------------------------------------ schedules

  async getSchedules(): Promise<Schedule[]> {
    const data = await this.request<unknown>('/api/schedules');
    return toArray<any>(data, ['schedules', 'data', 'items']).map((raw) => {
      const o = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};
      return {
        id: Number(o.id ?? 0),
        type: String(o.type ?? ''),
        name: String(o.name ?? ''),
        entityName: String(o.entityName ?? ''),
        description: String(o.description ?? ''),
        environmentId: typeof o.environmentId === 'number' ? o.environmentId : null,
        enabled: o.enabled !== false,
        cronExpression: typeof o.cronExpression === 'string' ? o.cronExpression : null,
        nextRun: typeof o.nextRun === 'string' ? o.nextRun : null,
        isSystem: o.isSystem === true,
      };
    });
  }

  async toggleSchedule(type: string, id: number): Promise<{ enabled: boolean | null }> {
    const res = await this.request<{ success?: boolean; enabled?: boolean; error?: string }>(
      `/api/schedules/${encodeURIComponent(type)}/${id}/toggle`,
      { method: 'POST', timeoutMs: 60000 },
    );
    if (res && res.success === false) {
      throw new ApiError(0, res.error || translate(getCurrentLang(), 'actionFailed'));
    }
    return { enabled: typeof res?.enabled === 'boolean' ? res.enabled : null };
  }

  async runSchedule(type: string, id: number): Promise<string> {
    const res = await this.request<{ success?: boolean; message?: string; error?: string }>(
      `/api/schedules/${encodeURIComponent(type)}/${id}/run`,
      { method: 'POST', timeoutMs: 300000 },
    );
    if (res && res.success === false) {
      throw new ApiError(0, res.error || translate(getCurrentLang(), 'automate_runFailed'));
    }
    return res?.message || '';
  }

  // -------------------------------------------------------------- backups

  async getBackupConfigs(): Promise<BackupConfig[]> {
    const data = await this.request<unknown>('/api/backup/configs');
    return toArray<any>(data, ['configs', 'data', 'items'])
      .map(normalizeBackupConfig)
      .filter((c): c is BackupConfig => c !== null);
  }

  async getBackupConfig(id: number): Promise<BackupConfig> {
    const data = await this.request<unknown>(`/api/backup/configs/${id}`);
    const config = normalizeBackupConfig(data);
    if (!config) throw new ApiError(0, translate(getCurrentLang(), 'automate_backupFailed'));
    return config;
  }

  async createBackupConfig(input: BackupConfigInput): Promise<BackupConfig> {
    const data = await this.request<unknown>('/api/backup/configs', {
      method: 'POST',
      body: JSON.stringify(input),
      timeoutMs: 60000,
    });
    const config = normalizeBackupConfig(data);
    if (!config) throw new ApiError(0, translate(getCurrentLang(), 'automate_backupFailed'));
    return config;
  }

  async updateBackupConfig(id: number, input: Partial<BackupConfigInput>): Promise<BackupConfig> {
    const data = await this.request<unknown>(`/api/backup/configs/${id}`, {
      method: 'PUT',
      body: JSON.stringify(input),
      timeoutMs: 60000,
    });
    const config = normalizeBackupConfig(data);
    if (!config) throw new ApiError(0, translate(getCurrentLang(), 'automate_backupFailed'));
    return config;
  }

  async deleteBackupConfig(id: number, deleteSnapshots = false): Promise<void> {
    const res = await this.request<{ success?: boolean; error?: string }>(`/api/backup/configs/${id}`, {
      method: 'DELETE',
      query: deleteSnapshots ? { deleteSnapshots: 'true' } : undefined,
      timeoutMs: 60000,
    });
    if (res && res.success === false) {
      throw new ApiError(0, res.error || translate(getCurrentLang(), 'automate_backupFailed'));
    }
  }

  async getBackupDestinations(): Promise<BackupDestination[]> {
    const data = await this.request<unknown>('/api/backup/destinations');
    return toArray<any>(data, ['destinations', 'data', 'items']).map((raw) => {
      const o = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};
      return {
        id: Number(o.id ?? 0),
        name: String(o.name ?? ''),
        repository: String(o.repository ?? ''),
        lastTestStatus: typeof o.lastTestStatus === 'string' ? o.lastTestStatus : null,
      };
    });
  }

  async runBackupConfig(id: number): Promise<{ status?: string; error?: string }> {
    const res = await this.request<{ status?: string; error?: string; success?: boolean }>(
      `/api/backup/configs/${id}/run`,
      { method: 'POST', timeoutMs: 900000 },
    );
    if (res && (res.status === 'error' || res.success === false)) {
      throw new ApiError(0, res.error || translate(getCurrentLang(), 'automate_backupFailed'));
    }
    return res ?? {};
  }

  async stopBackupConfig(id: number): Promise<boolean> {
    const res = await this.request<{ success?: boolean; stopped?: boolean; error?: string }>(
      `/api/backup/configs/${id}/stop`,
      { method: 'POST', timeoutMs: 60000 },
    );
    if (res && res.success === false) {
      throw new ApiError(0, res.error || translate(getCurrentLang(), 'actionFailed'));
    }
    return res?.stopped === true;
  }

  /** Trigger en sjekk for tilgjengelige oppdateringer (kjører som jobb). */
  async triggerUpdateCheck(): Promise<void> {
    await this.request<unknown>('/api/containers/check-updates', {
      method: 'POST',
      timeoutMs: 300000,
    });
  }

  async startContainer(id: string): Promise<void> {
    await this.action(id, 'start');
  }

  async stopContainer(id: string): Promise<void> {
    await this.action(id, 'stop');
  }

  /** Fjerner en container. */
  async deleteContainer(id: string): Promise<void> {
    await this.request<unknown>(`/api/containers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      timeoutMs: 120000,
    });
  }

  async restartContainer(id: string): Promise<void> {
    await this.action(id, 'restart');
  }

  private async action(id: string, action: string): Promise<void> {
    await this.request<unknown>(`/api/containers/${encodeURIComponent(id)}/${action}`, {
      method: 'POST',
      body: '{}',
      timeoutMs: 120000, // stop kan ta tid (grace period)
    });
  }

  /**
   * Oppdaterer én eller flere containere (pull ny image + recreate).
   * Bruker batch-endepunktet, som er dokumentert med body {"containerIds": [...]}.
   */
  async updateContainers(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.request<unknown>('/api/containers/batch-update', {
      method: 'POST',
      body: JSON.stringify({ containerIds: ids }),
      timeoutMs: 600000, // pull kan ta lang tid
    });
  }

  /** Full inspect-data for en container. */
  async getContainerInspect(id: string): Promise<ContainerInspect> {
    try {
      const data = await this.request<unknown>(`/api/containers/${encodeURIComponent(id)}/inspect`);
      return (data && typeof data === 'object' ? (data as ContainerInspect) : {}) as ContainerInspect;
    } catch (e) {
      if (e instanceof ApiError && (e.status === 403 || e.status === 404)) return {};
      throw e;
    }
  }

  /** Logger (siste N linjer). */
  async getLogs(id: string, tail = 300): Promise<LogLine[]> {
    const data = await this.request<unknown>(
      `/api/containers/${encodeURIComponent(id)}/logs`,
      { query: { tail } },
    );
    return normalizeLogs(data);
  }

  // ------------------------------------------------------- ressursbruk (live)

  /**
   * CPU, minne, nettverk og disk-I/O for alle kjørende containere i miljøet.
   * Serveren deler én snapshot som oppdateres maks hvert fjerde sekund.
   */
  async getContainerStats(): Promise<ContainerStats[]> {
    const data = await this.request<unknown>('/api/containers/stats');
    return normalizeContainerStats(data);
  }

  /** Summerte ressurser per stack i miljøet (samme snapshot som containertallene). */
  async getStackStats(): Promise<StackStats[]> {
    const data = await this.request<unknown>('/api/stack-stats');
    return normalizeStackStats(data);
  }

  // ------------------------------------------------- images / volumer / nettverk

  async getImages(): Promise<DockerImage[]> {
    const data = await this.request<unknown>('/api/images');
    return normalizeImages(data);
  }

  async getVolumes(): Promise<DockerVolume[]> {
    const data = await this.request<unknown>('/api/volumes');
    return normalizeVolumes(data);
  }

  async getNetworks(): Promise<DockerNetwork[]> {
    const data = await this.request<unknown>('/api/networks');
    return normalizeNetworks(data);
  }

  async deleteImage(id: string): Promise<void> {
    await this.request<unknown>(`/api/images/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      timeoutMs: 120000,
    });
  }

  async deleteVolume(name: string): Promise<void> {
    await this.request<unknown>(`/api/volumes/${encodeURIComponent(name)}`, {
      method: 'DELETE',
      timeoutMs: 120000,
    });
  }

  async deleteNetwork(id: string): Promise<void> {
    await this.request<unknown>(`/api/networks/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      timeoutMs: 120000,
    });
  }

  /** Sletter ubrukte images (alle uten container, eller bare tagløse med danglingOnly). */
  async pruneImages(danglingOnly = false): Promise<PruneResult> {
    const res = await this.request<unknown>('/api/prune/images', {
      method: 'POST',
      query: { dangling: danglingOnly ? 'true' : 'false' },
      timeoutMs: 600000,
    });
    return normalizePrune(res, 'ImagesDeleted');
  }

  /** Sletter alle ubrukte volumer i miljøet. */
  async pruneVolumes(): Promise<PruneResult> {
    const res = await this.request<unknown>('/api/prune/volumes', {
      method: 'POST',
      timeoutMs: 600000,
    });
    return normalizePrune(res, 'VolumesDeleted');
  }

  /** Sletter alle ubrukte nettverk i miljøet. */
  async pruneNetworks(): Promise<PruneResult> {
    const res = await this.request<unknown>('/api/prune/networks', {
      method: 'POST',
      timeoutMs: 600000,
    });
    return normalizePrune(res, 'NetworksDeleted');
  }

  // ------------------------------------------------------------- aktivitet

  /**
   * Aktivitetslogg (Docker-hendelser) for et miljø. Merk at endepunktet bruker
   * query-parameteren `environmentId` (ikke `env`).
   */
  async getActivity(
    opts: { envId?: string | null; containerName?: string; limit?: number; offset?: number } = {},
  ): Promise<ActivityResult> {
    const data = await this.request<unknown>('/api/activity', {
      query: {
        environmentId: opts.envId || undefined,
        containerName: opts.containerName || undefined,
        limit: opts.limit ?? 50,
        offset: opts.offset ?? 0,
      },
    });
    return normalizeActivity(data);
  }
}

// ------------------------------------------------------------- normalisering

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function pickMessage(data: unknown): string | null {
  if (typeof data === 'string' && data.trim()) return data.slice(0, 300);
  if (data && typeof data === 'object') {
    const o = data as Record<string, unknown>;
    for (const k of ['message', 'error', 'detail', 'title']) {
      if (typeof o[k] === 'string' && (o[k] as string).trim()) return (o[k] as string).slice(0, 300);
    }
  }
  return null;
}

/** Henter liste fra enten array-respons eller {key: [...]}-respons. */
export function toArray<T>(data: unknown, keys: string[] = []): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === 'object') {
    for (const k of keys) {
      const v = (data as Record<string, unknown>)[k];
      if (Array.isArray(v)) return v as T[];
    }
    // Fallback: første array-verdi i objektet
    for (const v of Object.values(data as Record<string, unknown>)) {
      if (Array.isArray(v)) return v as T[];
    }
  }
  return [];
}

const CONTAINER_LIST_KEYS = ['containers', 'data', 'items', 'results'];

export function normalizeContainers(data: unknown): Container[] {
  return toArray<any>(data, CONTAINER_LIST_KEYS)
    .map(normalizeContainer)
    .filter((c): c is Container => c !== null);
}

const PENDING_UPDATE_LIST_KEYS = ['pendingUpdates', 'updates', 'pending', 'containers', 'items', 'data'];

/**
 * Normaliserer svaret fra pending-updates/check-updates, men tar bare med
 * containere som faktisk har en reell image-oppdatering (hasImageUpdate).
 * Eldre servere som ikke sender hasImageUpdate beholder alle radene (bakoverkompatibelt).
 */
export function normalizePendingUpdates(data: unknown): Container[] {
  const rows = toArray<any>(data, PENDING_UPDATE_LIST_KEYS);
  const hasExplicit = rows.some(
    (r) => r && typeof r === 'object' && typeof (r as Record<string, unknown>).hasImageUpdate === 'boolean',
  );
  const filtered = hasExplicit
    ? rows.filter((r) => !r || typeof r !== 'object' || (r as Record<string, unknown>).hasImageUpdate !== false)
    : rows;
  return normalizeContainers(filtered);
}

const STACK_LIST_KEYS = ['stacks', 'data', 'items', 'results'];

export function normalizeStacks(data: unknown): ComposeStack[] {
  return toArray<any>(data, STACK_LIST_KEYS)
    .map(normalizeStack)
    .filter((s): s is ComposeStack => s !== null);
}

function normalizeStack(raw: unknown): ComposeStack | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;

  const name = firstString(o, 'name', 'Name', 'stackName', 'project');
  if (!name) return null;

  const rawDetails = Array.isArray(o['containerDetails'])
    ? o['containerDetails']
    : Array.isArray(o['containers']) && (o['containers'] as unknown[]).some((x) => x && typeof x === 'object')
      ? o['containers']
      : [];
  const containers = (rawDetails as unknown[])
    .map(normalizeStackContainer)
    .filter((c): c is StackContainer => c !== null);

  const num = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? v : null;

  const containerCount =
    num(o['containerCount']) ??
    (Array.isArray(o['containers']) ? o['containers'].length : null) ??
    containers.length;

  const runningCount =
    num(o['runningCount']) ??
    containers.filter((c) => c.state === 'running').length;

  const updateCount =
    num(o['updateCount']) ??
    (o['updatesAvailable'] === true ? Math.max(1, containers.filter((c) => c.updateAvailable).length) : 0) ??
    containers.filter((c) => c.updateAvailable).length;

  const statusRaw = firstString(o, 'status', 'Status') || '';
  const healthRaw = firstString(o, 'health', 'Health') || '';
  const status = statusRaw
    ? statusRaw.toLowerCase()
    : containerCount <= 0
      ? 'stopped'
      : runningCount >= containerCount
        ? 'running'
        : runningCount > 0
          ? 'partial'
          : 'stopped';

  const health = healthRaw ? healthRaw.toLowerCase() : 'none';
  const sourceType = firstString(o, 'sourceType', 'SourceType') || null;

  return {
    name,
    status,
    health,
    sourceType,
    containerCount,
    runningCount,
    updateCount,
    containers,
  };
}

function normalizeStackContainer(raw: unknown): StackContainer | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;

  const id = str(o['id'] ?? o['Id'] ?? o['ID'] ?? o['containerId']);
  const name = firstString(o, 'name', 'Name') || (id || '');
  if (!id && !name) return null;

  const stateObj = o['State'] as Record<string, unknown> | undefined;
  const state = str(o['state'] ?? stateObj?.['Status'] ?? 'unknown').toLowerCase();

  return {
    id: id || name,
    name: name || id,
    service: firstString(o, 'service', 'Service') || (name || id),
    state,
    image: firstString(o, 'image', 'Image') || translate(getCurrentLang(), 'image_unknown'),
    updateAvailable:
      o['updateAvailable'] === true ||
      o['hasUpdate'] === true ||
      o['hasImageUpdate'] === true,
  };
}

export function normalizeStackEnv(data: unknown): { key: string; value: string; isSecret?: boolean }[] {
  const list = toArray<any>(data, ['env', 'variables', 'items', 'data']);
  if (list.length === 0 && data && typeof data === 'object') {
    // Fallback: objekt med key-value par
    return Object.entries(data as Record<string, unknown>).map(([k, v]) => ({
      key: k,
      value: String(v ?? ''),
      isSecret: false,
    }));
  }
  const result: { key: string; value: string; isSecret?: boolean }[] = [];
  for (const v of list) {
    if (!v || typeof v !== 'object') continue;
    const o = v as Record<string, unknown>;
    const key = str(o['key'] ?? o['Key'] ?? o['name'] ?? o['Name']);
    if (!key) continue;
    result.push({
      key,
      value: str(o['value'] ?? o['Value'] ?? ''),
      isSecret: o['isSecret'] === true || o['secret'] === true,
    });
  }
  return result;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : v == null ? '' : String(v);
}

function firstString(obj: Record<string, unknown>, ...keys: string[]): string {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  // Nøstede varianter: Config.Image (Docker-inspect-stil)
  const cfg = obj['Config'] as Record<string, unknown> | undefined;
  if (cfg) {
    for (const k of keys) {
      const v = cfg[k];
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
  }
  return '';
}

const UPDATE_FLAG_KEYS = [
  'updateAvailable',
  'hasUpdate',
  'hasImageUpdate',
  'imageUpdate',
  'needsUpdate',
  'updatePending',
];

/** Har objektet et eksplisitt "oppdatering tilgjengelig"-flagg? */
function hasUpdateFlag(o: Record<string, unknown>): boolean {
  for (const k of UPDATE_FLAG_KEYS) {
    if (o[k] === true) return true;
  }
  if (typeof o['newDigest'] === 'string' && o['newDigest'].length > 0) return true;
  if (typeof o['newImageId'] === 'string' && o['newImageId'].length > 0) return true;
  if (typeof o['newerVersion'] === 'string' && o['newerVersion'].length > 0) return true;
  if (typeof o['latestVersion'] === 'string' && o['latestVersion'].length > 0) return true;
  return false;
}

function idOf(o: Record<string, unknown>): string {
  return str(o['containerId'] ?? o['id'] ?? o['Id']);
}

/**
 * Samler id-er for containere med ventende oppdatering.
 * Støtter tre svarformer:
 *  - liste med containere (alle elementer har pending update → alle teller)
 *  - liste med containere der noen bærer et flagg (bare flaggede teller)
 *  - objekt/Map-der nøkkelen er container-id
 */
export function extractUpdateIds(data: unknown): Set<string> {
  // 1. Liste (eventuelt pakket i {updates|pendingUpdates|containers|...})
  const list = toArray<any>(data, ['updates', 'pendingUpdates', 'pending', 'containers', 'items', 'data']);
  if (list.length > 0) {
    const anyFlag = list.some((it) => it && typeof it === 'object' && hasUpdateFlag(it as Record<string, unknown>));
    const ids = new Set<string>();
    for (const it of list) {
      if (!it || typeof it !== 'object') continue;
      const o = it as Record<string, unknown>;
      const id = idOf(o) || str(o['name']);
      if (id && (anyFlag ? hasUpdateFlag(o) : true)) ids.add(id);
    }
    return ids;
  }

  // 2. Map-form: nøkkel = container-id
  const ids = new Set<string>();
  const visit = (node: unknown, depth: number, fallbackId: string) => {
    if (depth > 6 || node == null) return;
    if (Array.isArray(node)) {
      node.forEach((n) => visit(n, depth + 1, fallbackId));
      return;
    }
    if (typeof node !== 'object') return;
    const o = node as Record<string, unknown>;
    const id = idOf(o) || fallbackId;
    if (id && hasUpdateFlag(o)) {
      ids.add(id);
      return;
    }
    for (const [k, v] of Object.entries(o)) {
      if (v && typeof v === 'object') visit(v, depth + 1, id || k);
    }
  };
  visit(data, 0, '');
  return ids;
}

function normalizeContainer(raw: unknown): Container | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;

  const id = str(o['id'] ?? o['Id'] ?? o['ID'] ?? o['containerId']);
  let name = firstString(o, 'name', 'Name');
  if (name.startsWith('/')) name = name.slice(1);
  if (!name && Array.isArray(o['Names'])) name = str(o['Names'][0]).replace(/^\//, '');

  const image = firstString(o, 'image', 'Image');
  const stateObj = o['State'] as Record<string, unknown> | undefined;
  const state = str(o['state'] ?? stateObj?.['Status'] ?? 'unknown') || 'unknown';
  const statusText = str(o['status'] ?? o['Status'] ?? o['statusText'] ?? '');

  const updateAvailable =
    o['updateAvailable'] === true ||
    o['hasUpdate'] === true ||
    o['hasImageUpdate'] === true ||
    o['imageUpdate'] === true ||
    o['needsUpdate'] === true ||
    o['updatePending'] === true ||
    (typeof o['newDigest'] === 'string' && o['newDigest'].length > 0) ||
    (typeof o['newImageId'] === 'string' && o['newImageId'].length > 0);

  if (!id && !name) return null;
  return {
    id: id || name,
    name: name || id,
    image: image || translate(getCurrentLang(), 'image_unknown'),
    state: state.toLowerCase(),
    statusText,
    updateAvailable,
  };
}

const ANSI_RE =
  /[\u001b\u009b][[\]()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-PRZcf-nqry=><~]/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, '');
}

export function normalizeHostInfo(data: unknown): HostInfo {
  const o = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const env = o['environment'];
  return {
    hostname: str(o['hostname']),
    ipAddress: str(o['ipAddress']),
    platform: str(o['platform']),
    arch: str(o['arch']),
    cpus: num(o['cpus']),
    totalMemory: num(o['totalMemory']),
    freeMemory: num(o['freeMemory']),
    uptime: num(o['uptime']),
    dockerVersion: str(o['dockerVersion']),
    dockerContainers: num(o['dockerContainers']),
    dockerContainersRunning: num(o['dockerContainersRunning']),
    dockerImages: num(o['dockerImages']),
    environment:
      env && typeof env === 'object'
        ? (env as { id?: number | string; name?: string; connectionType?: string })
        : null,
  };
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

export function normalizeSystemInfo(data: unknown): SystemInfo {
  const o = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const docker = o['docker'] as Record<string, unknown> | undefined;
  const host = o['host'] as Record<string, unknown> | undefined;
  const runtime = o['runtime'] as Record<string, unknown> | undefined;
  const database = o['database'] as Record<string, unknown> | undefined;
  const stats = o['stats'] as Record<string, unknown> | undefined;
  const containers = stats?.['containers'] as Record<string, unknown> | undefined;
  return {
    docker: docker ? { version: str(docker['version']), apiVersion: str(docker['apiVersion']) } : undefined,
    host: host ? { name: str(host['name']), cpus: num(host['cpus']), memory: num(host['memory']) } : undefined,
    runtime: runtime ? { runtimeName: str(runtime['runtimeName']), platform: str(runtime['platform']) } : undefined,
    database: database ? { type: str(database['type']), schemaVersion: num(database['schemaVersion']) } : undefined,
    stats: stats
      ? {
          containers: containers
            ? { total: num(containers['total']), running: num(containers['running']), stopped: num(containers['stopped']) }
            : undefined,
          images: num(stats['images']),
          volumes: num(stats['volumes']),
          networks: num(stats['networks']),
          stacks: num(stats['stacks']),
        }
      : undefined,
  };
}

export function normalizeLogs(data: unknown): LogLine[] {
  let text: string;
  if (typeof data === 'string') {
    text = data;
  } else if (data && typeof data === 'object') {
    const o = data as Record<string, unknown>;
    const candidate = o['logs'] ?? o['data'] ?? o['output'] ?? o['text'] ?? o['content'];
    text = typeof candidate === 'string' ? candidate : JSON.stringify(candidate ?? o, null, 2);
  } else {
    text = '';
  }
  const lines = stripAnsi(text).split(/\r?\n/).filter((l) => l.length > 0);
  return lines.map((l, i) => ({ id: String(i), text: l }));
}

// ---------------------------------------------- ressursbruk (containere/stacks)

function firstNumber(o: Record<string, unknown>, ...keys: string[]): number {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  }
  return 0;
}

/**
 * Normaliserer GET /api/containers/stats. Serveren returnerer en liste med
 * { id, name, stack, cpuPercent, memoryUsage, memoryLimit, memoryPercent,
 *   networkRx, networkTx, blockRead, blockWrite }.
 */
export function normalizeContainerStats(data: unknown): ContainerStats[] {
  const rows = toArray<any>(data, ['stats', 'containers', 'data', 'items']);
  const out: ContainerStats[] = [];
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const o = raw as Record<string, unknown>;
    const id = str(o['id'] ?? o['Id'] ?? o['containerId']);
    const name = firstString(o, 'name', 'Name');
    if (!id && !name) continue;
    const memoryUsage = firstNumber(o, 'memoryUsage', 'memory_usage');
    const memoryLimit = firstNumber(o, 'memoryLimit', 'memory_limit');
    const memoryPercent =
      typeof o['memoryPercent'] === 'number' || typeof o['memory_percent'] === 'number'
        ? firstNumber(o, 'memoryPercent', 'memory_percent')
        : memoryLimit > 0
          ? (memoryUsage / memoryLimit) * 100
          : 0;
    out.push({
      id: id || name,
      name: name || id,
      stack: typeof o['stack'] === 'string' && (o['stack'] as string).trim() ? (o['stack'] as string).trim() : null,
      cpuPercent: firstNumber(o, 'cpuPercent', 'cpu_percent'),
      memoryUsage,
      memoryLimit,
      memoryPercent,
      networkRx: firstNumber(o, 'networkRx', 'network_rx'),
      networkTx: firstNumber(o, 'networkTx', 'network_tx'),
      blockRead: firstNumber(o, 'blockRead', 'block_read'),
      blockWrite: firstNumber(o, 'blockWrite', 'block_write'),
    });
  }
  return out;
}

/**
 * Normaliserer GET /api/stack-stats: [{ name, cpuPercent, memoryUsage,
 * memoryLimit, networkRx, networkTx, blockRead, blockWrite, runningCount }].
 */
export function normalizeStackStats(data: unknown): StackStats[] {
  const rows = toArray<any>(data, ['stats', 'stacks', 'data', 'items']);
  const out: StackStats[] = [];
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const o = raw as Record<string, unknown>;
    const name = firstString(o, 'name', 'Name');
    if (!name) continue;
    out.push({
      name,
      cpuPercent: firstNumber(o, 'cpuPercent', 'cpu_percent'),
      memoryUsage: firstNumber(o, 'memoryUsage', 'memory_usage'),
      memoryLimit: firstNumber(o, 'memoryLimit', 'memory_limit'),
      networkRx: firstNumber(o, 'networkRx', 'network_rx'),
      networkTx: firstNumber(o, 'networkTx', 'network_tx'),
      blockRead: firstNumber(o, 'blockRead', 'block_read'),
      blockWrite: firstNumber(o, 'blockWrite', 'block_write'),
      runningCount: firstNumber(o, 'runningCount', 'running_count'),
    });
  }
  return out;
}

// ---------------------------------------------- images / volumer / nettverk

/** Normaliserer GET /api/images: [{ Id, RepoTags, Size, Created }]. */
export function normalizeImages(data: unknown): DockerImage[] {
  const rows = toArray<any>(data, ['images', 'data', 'items']);
  const out: DockerImage[] = [];
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const o = raw as Record<string, unknown>;
    const id = str(o['Id'] ?? o['id']);
    if (!id) continue;
    const tagsRaw = o['RepoTags'] ?? o['repoTags'] ?? o['repo_tags'] ?? o['tags'];
    const repoTags = Array.isArray(tagsRaw)
      ? tagsRaw.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
      : [];
    const createdRaw = o['Created'] ?? o['created'];
    const created =
      typeof createdRaw === 'number' && Number.isFinite(createdRaw)
        ? createdRaw
        : typeof createdRaw === 'string'
          ? Math.floor(Date.parse(createdRaw) / 1000) || 0
          : 0;
    out.push({ id, repoTags, size: firstNumber(o, 'Size', 'size'), created });
  }
  return out;
}

/** Normaliserer GET /api/volumes: [{ Name, Driver, Mountpoint, Scope, CreatedAt }]. */
export function normalizeVolumes(data: unknown): DockerVolume[] {
  const rows = toArray<any>(data, ['volumes', 'data', 'items']);
  const out: DockerVolume[] = [];
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const o = raw as Record<string, unknown>;
    const name = firstString(o, 'Name', 'name');
    if (!name) continue;
    out.push({
      name,
      driver: firstString(o, 'Driver', 'driver') || 'local',
      mountpoint: firstString(o, 'Mountpoint', 'mountpoint', 'MountPoint'),
      scope: firstString(o, 'Scope', 'scope'),
      createdAt: firstString(o, 'CreatedAt', 'createdAt', 'Created', 'created'),
    });
  }
  return out;
}

/** Normaliserer GET /api/networks: [{ Id, Name, Driver, Scope, Internal, Attachable }]. */
export function normalizeNetworks(data: unknown): DockerNetwork[] {
  const rows = toArray<any>(data, ['networks', 'data', 'items']);
  const out: DockerNetwork[] = [];
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const o = raw as Record<string, unknown>;
    const id = str(o['Id'] ?? o['id'] ?? o['ID']);
    const name = firstString(o, 'Name', 'name') || id;
    if (!name) continue;
    out.push({
      id: id || name,
      name,
      driver: firstString(o, 'Driver', 'driver') || 'bridge',
      scope: firstString(o, 'Scope', 'scope'),
      internal: o['Internal'] === true || o['internal'] === true,
      attachable: o['Attachable'] === true || o['attachable'] === true,
    });
  }
  return out;
}

/**
 * Normaliserer svaret fra prune-endepunktene: { success, result: { <Key>: [...],
 * SpaceReclaimed } } (eller SSE-tekst hvis serveren ignorerte Accept: application/json).
 */
export function normalizePrune(data: unknown, key: string): PruneResult {
  let body = data;
  if (typeof body === 'string') body = safeJson(body);
  const o = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  if (o['success'] === false) {
    const msg =
      typeof o['error'] === 'string' && o['error'].trim()
        ? (o['error'] as string)
        : translate(getCurrentLang(), 'err_request_failed', { status: 0 });
    throw new ApiError(0, msg);
  }
  const result = (o['result'] && typeof o['result'] === 'object' ? o['result'] : o) as Record<string, unknown>;
  const lower = key.charAt(0).toLowerCase() + key.slice(1);
  const deleted = result[key] ?? result[lower];
  const removed = Array.isArray(deleted)
    ? deleted.filter(Boolean).length
    : typeof deleted === 'number' && Number.isFinite(deleted)
      ? deleted
      : 0;
  const reclaimed = firstNumber(result, 'SpaceReclaimed', 'spaceReclaimed');
  return { removed, reclaimed };
}

// ----------------------------------------------------------------- aktivitet

export interface ActivityResult {
  events: ActivityEvent[];
  total: number;
}

/**
 * Normaliserer GET /api/activity:
 * { events: [{ id, environmentId, environmentName, containerId, containerName,
 *              image, action, timestamp, actorAttributes }], total, limit, offset }
 */
export function normalizeActivity(data: unknown): ActivityResult {
  const o = (data && typeof data === 'object' && !Array.isArray(data) ? data : {}) as Record<string, unknown>;
  const rows = toArray<any>(o['events'] ?? data, ['events', 'data', 'items']);
  const events: ActivityEvent[] = [];
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const e = raw as Record<string, unknown>;
    const idNum = typeof e['id'] === 'number' ? e['id'] : Number(e['id']);
    if (!Number.isFinite(idNum)) continue;
    const containerId = str(e['containerId'] ?? e['container_id']);
    const attrs = e['actorAttributes'] ?? e['actor_attributes'];
    events.push({
      id: idNum,
      environmentId:
        typeof e['environmentId'] === 'number'
          ? (e['environmentId'] as number)
          : e['environmentId'] != null && Number.isFinite(Number(e['environmentId']))
            ? Number(e['environmentId'])
            : null,
      environmentName: firstString(e, 'environmentName', 'environment_name'),
      containerId,
      containerName: firstString(e, 'containerName', 'container_name') || containerId,
      image: str(e['image']),
      action: (str(e['action']) || 'event').toLowerCase(),
      timestamp: str(e['timestamp'] ?? e['createdAt'] ?? e['created_at']),
      actorAttributes:
        attrs && typeof attrs === 'object' && !Array.isArray(attrs)
          ? (attrs as Record<string, string>)
          : null,
    });
  }
  const total = typeof o['total'] === 'number' && Number.isFinite(o['total']) ? (o['total'] as number) : events.length;
  return { events, total };
}


// ---------------------------------------------------------------- backup

function stringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed.filter((v): v is string => typeof v === 'string');
    } catch {
      return [];
    }
  }
  return [];
}

export function normalizeBackupConfig(data: unknown): BackupConfig | null {
  if (!data || typeof data !== 'object') return null;
  const o = data as Record<string, unknown>;
  const id = Number(o['id'] ?? 0);
  if (!Number.isFinite(id) || id <= 0) return null;
  const envId = Number(o['environmentId']);
  return {
    id,
    type: String(o['type'] ?? ''),
    targetName: String(o['targetName'] ?? ''),
    environmentId: Number.isFinite(envId) && o['environmentId'] !== null && o['environmentId'] !== undefined ? envId : null,
    destinationId: Number(o['destinationId'] ?? 0),
    enabled: o['enabled'] !== false,
    schedule: typeof o['schedule'] === 'string' ? o['schedule'] : null,
    lastBackupAt: typeof o['lastBackupAt'] === 'string' ? o['lastBackupAt'] : null,
    lastBackupStatus: typeof o['lastBackupStatus'] === 'string' ? o['lastBackupStatus'] : null,
    allVolumes: o['allVolumes'] !== false,
    selectedVolumes: stringArray(o['selectedVolumes']),
    stopBeforeBackup: o['stopBeforeBackup'] === true,
    retention: typeof o['retention'] === 'string' ? o['retention'] : (o['retention'] ?? null),
  };
}

// ------------------------------------------------------------ stack deploys

export function normalizeStackDeploys(data: unknown): StackDeployRun[] {
  const rows = Array.isArray(data) ? data : toArray<any>(data, ['runs', 'data', 'items']);
  const out: StackDeployRun[] = [];
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const o = raw as Record<string, unknown>;
    const id = Number(o['id'] ?? 0);
    if (!Number.isFinite(id) || id <= 0 || typeof o['status'] !== 'string') continue;
    const envId = Number(o['environmentId']);
    const duration = Number(o['duration']);
    out.push({
      id,
      environmentId: Number.isFinite(envId) && o['environmentId'] !== null && o['environmentId'] !== undefined ? envId : null,
      triggeredBy: firstString(o, 'triggeredBy', 'triggered_by') || 'unknown',
      triggeredAt: typeof o['triggeredAt'] === 'string' ? o['triggeredAt'] : (typeof o['triggered_at'] === 'string' ? o['triggered_at'] : null),
      startedAt: typeof o['startedAt'] === 'string' ? o['startedAt'] : null,
      completedAt: typeof o['completedAt'] === 'string' ? o['completedAt'] : null,
      duration: Number.isFinite(duration) ? duration : null,
      status: String(o['status']),
      errorMessage: typeof o['errorMessage'] === 'string' ? o['errorMessage'] : null,
    });
  }
  return out;
}

// ------------------------------------------------------------------- maler

export function normalizeTemplates(data: unknown): DockhandTemplate[] {
  const rows = Array.isArray(data) ? data : toArray<any>(data, ['templates', 'data', 'items']);
  const out: DockhandTemplate[] = [];
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const o = raw as Record<string, unknown>;
    const title = firstString(o, 'title', 'name');
    if (!title) continue;
    const type = o['type'] === 'stack' || o['type'] === 3 ? 'stack' : 'container';
    const source = str(o['source']) || 'Dockhand';
    const id = str(o['id']) || `${source}:${title}`;
    const template: DockhandTemplate = {
      id,
      type,
      title,
      description: str(o['description']),
      logo: str(o['logo']),
      categories: Array.isArray(o['categories'])
        ? o['categories'].filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        : [],
      source,
    };
    const image = str(o['image']);
    if (image) template.image = image;
    if (Array.isArray(o['ports'])) {
      template.ports = o['ports'].map((p) => String(p)).filter((p) => p.length > 0);
    }
    if (Array.isArray(o['volumes'])) {
      template.volumes = o['volumes']
        .filter((v): v is Record<string, unknown> => !!v && typeof v === 'object')
        .map((v) => ({ bind: str(v['bind']), container: str(v['container']) }))
        .filter((v) => v.bind.length > 0 && v.container.length > 0);
    }
    if (Array.isArray(o['env'])) {
      const env: DockhandTemplateEnv[] = [];
      for (const rawEnv of o['env']) {
        if (!rawEnv || typeof rawEnv !== 'object') continue;
        const e = rawEnv as Record<string, unknown>;
        const name = str(e['name']);
        if (!name) continue;
        const item: DockhandTemplateEnv = {
          name,
          label: firstString(e, 'label') || name,
        };
        if (e['default'] !== undefined && e['default'] !== null) item.default = String(e['default']);
        env.push(item);
      }
      template.env = env;
    }
    const restartPolicy = firstString(o, 'restartPolicy', 'restart_policy');
    if (restartPolicy) template.restartPolicy = restartPolicy;
    if (o['repository'] && typeof o['repository'] === 'object') {
      const repo = o['repository'] as Record<string, unknown>;
      const url = str(repo['url']);
      const stackfile = str(repo['stackfile']);
      if (url && stackfile) template.repository = { url, stackfile };
    }
    const network = str(o['network']);
    if (network) template.network = network;
    if (typeof o['stars'] === 'number') template.stars = o['stars'];
    if (typeof o['pulls'] === 'number') template.pulls = o['pulls'];
    const note = str(o['note']);
    if (note) template.note = note;
    const projectUrl = str(o['projectUrl']);
    if (projectUrl) template.projectUrl = projectUrl;
    const detailsUrl = str(o['detailsUrl']);
    if (detailsUrl) template.detailsUrl = detailsUrl;
    out.push(template);
  }
  return out;
}

export function normalizeTemplateSources(data: unknown): TemplateSource[] {
  const rows = Array.isArray(data) ? data : toArray<any>(data, ['sources', 'data', 'items']);
  const out: TemplateSource[] = [];
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const o = raw as Record<string, unknown>;
    const id = typeof o['id'] === 'number' ? o['id'] : Number(o['id']);
    const name = str(o['name']);
    const url = str(o['url']);
    if (!Number.isFinite(id) || !name || !url) continue;
    out.push({
      id,
      name,
      url,
      enabled: o['enabled'] !== false,
      builtin: o['builtin'] === true || o['builtIn'] === true || o['isBuiltin'] === true,
    });
  }
  return out;
}
