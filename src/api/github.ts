export interface GithubRepoRef {
  owner: string;
  repo: string;
  ref: string | null;
  subpath: string | null;
}

export interface GithubRepoLookup {
  owner: string;
  repo: string;
  branch: string;
  name: string;
  composePaths: string[];
  preferred: string | null;
  envPaths: string[];
}

export interface EnvRow {
  key: string;
  value: string;
  isSecret: boolean;
}

const COMPOSE_NAMES = ['compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml'];
const ENV_NAMES = ['.env.example', '.env.sample', 'env.example', 'env.sample'];
const NAME_PART = /^[A-Za-z0-9_.-]+$/;

export function parseGithubRepoUrl(input: string): GithubRepoRef | null {
  let raw = input.trim();
  if (!raw) return null;
  if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') return null;
  let parts: string[];
  try {
    parts = url.pathname.split('/').filter(Boolean).map((p) => decodeURIComponent(p));
  } catch {
    return null;
  }
  if (parts.length < 2) return null;
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, '');
  if (!NAME_PART.test(owner) || !NAME_PART.test(repo) || owner === '.' || owner === '..' || repo === '.' || repo === '..') {
    return null;
  }
  if (parts.length === 2) return { owner, repo, ref: null, subpath: null };
  if (parts[2] !== 'tree' || parts.length < 4) return null;
  const ref = parts[3];
  const subpath = parts.slice(4).join('/') || null;
  return { owner, repo, ref, subpath };
}

function depth(path: string): number {
  return path.split('/').length - 1;
}

export function discoverComposeFiles(paths: string[]): string[] {
  const out: string[] = [];
  for (const path of paths) {
    const base = path.split('/').pop()?.toLowerCase() ?? '';
    if (COMPOSE_NAMES.includes(base)) out.push(path);
  }
  return out.sort((a, b) => {
    const rootA = depth(a);
    const rootB = depth(b);
    if (rootA !== rootB) return rootA - rootB;
    const baseA = a.split('/').pop()?.toLowerCase() ?? '';
    const baseB = b.split('/').pop()?.toLowerCase() ?? '';
    const pri = COMPOSE_NAMES.indexOf(baseA) - COMPOSE_NAMES.indexOf(baseB);
    if (rootA === 0 && pri !== 0) return pri;
    return a.localeCompare(b);
  });
}

export function discoverEnvFiles(paths: string[]): string[] {
  const out: string[] = [];
  for (const path of paths) {
    const base = path.split('/').pop()?.toLowerCase() ?? '';
    if (ENV_NAMES.includes(base)) out.push(path);
  }
  return out.sort((a, b) => {
    const da = depth(a);
    const db = depth(b);
    if (da !== db) return da - db;
    return a.localeCompare(b);
  });
}

export function parseComposeVars(compose: string): { key: string; hasDefault: boolean }[] {
  const seen = new Set<string>();
  const out: { key: string; hasDefault: boolean }[] = [];
  const re = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?:(:-|-|:\?|\?)([^}]*))?\}/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(compose)) !== null) {
    const key = match[1];
    if (seen.has(key)) continue;
    seen.add(key);
    const op = match[2];
    out.push({ key, hasDefault: op === ':-' || op === '-' });
  }
  return out;
}

const SECRET_KEY_RE =
  /(^|_)(PASS|PASSWORD|SECRET|TOKEN|KEY|APIKEY|PRIVATE|LICENSE|ENCRYPT|SALT|JWT|COOKIE|CREDENTIAL|AUTH|USER|LOGIN|EMAIL)(_|$)/i;
const PLACEHOLDER_RE =
  /^(changeme|change[-_ ]?me|your[-_ ].*|example|todo|replace[-_ ]?me|placeholder|xxx+|\.\.\.|<.*>|\(.*\))$/i;

export function isSecretKey(key: string): boolean {
  return SECRET_KEY_RE.test(key);
}

function looksLikePlaceholder(value: string): boolean {
  const v = value.trim();
  return v === '' || PLACEHOLDER_RE.test(v);
}

function placeholderFor(key: string, isSecret: boolean): string {
  const upper = key.toUpperCase();
  if (/(USER|LOGIN|EMAIL|ACCOUNT|PASSWORD|PASS)$/.test(upper) || /_(USER|LOGIN|EMAIL|ACCOUNT|PASSWORD|PASS)$/.test(upper)) {
    return '(user:pass)';
  }
  if (isSecret) return '(secret)';
  return '(required)';
}

export function parseEnvExample(content: string): EnvRow[] {
  const out: EnvRow[] = [];
  for (const rawLine of content.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (/^export\s+/i.test(line)) line = line.replace(/^export\s+/i, '');
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, '').trim();
    }
    out.push({ key, value, isSecret: isSecretKey(key) });
  }
  return out;
}

export function buildGithubEnvRows(envExample: string | null, compose: string): EnvRow[] {
  const merged = new Map<string, EnvRow>();
  for (const row of envExample ? parseEnvExample(envExample) : []) {
    const value = looksLikePlaceholder(row.value) ? placeholderFor(row.key, row.isSecret) : row.value;
    merged.set(row.key, { key: row.key, value, isSecret: row.isSecret });
  }
  for (const variable of parseComposeVars(compose)) {
    if (variable.hasDefault || merged.has(variable.key)) continue;
    const isSecret = isSecretKey(variable.key);
    merged.set(variable.key, {
      key: variable.key,
      value: placeholderFor(variable.key, isSecret),
      isSecret,
    });
  }
  return [...merged.values()];
}

function encodePath(path: string): string {
  return path.split('/').map((segment) => encodeURIComponent(segment)).join('/');
}

async function githubJson<T>(url: string, fetchImpl: typeof fetch): Promise<T> {
  let res: Response;
  try {
    res = await fetchImpl(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Dockdroid',
      },
    });
  } catch {
    throw new Error('Could not reach GitHub. Check your connection.');
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    if (res.status === 404) throw new Error('Repository not found or is private.');
    if (res.status === 403 || res.status === 429) {
      throw new Error('GitHub refused the request (possibly the rate limit). Try again later, or paste the compose file manually.');
    }
    const message = typeof (data as { message?: unknown } | null)?.message === 'string'
      ? String((data as { message?: string }).message)
      : '';
    throw new Error(message || `GitHub request failed (${res.status}).`);
  }
  return data as T;
}

export async function lookupGithubRepo(input: string, fetchImpl: typeof fetch = fetch): Promise<GithubRepoLookup> {
  const ref = parseGithubRepoUrl(input);
  if (!ref) throw new Error('Enter a public GitHub repository link, like github.com/owner/repo.');
  const repoData = await githubJson<{ name?: string; default_branch?: string }>(
    `https://api.github.com/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}`,
    fetchImpl,
  );
  const branch = ref.ref || repoData?.default_branch || '';
  if (!branch) throw new Error('Could not determine the repository branch.');
  const treeUrl = `https://api.github.com/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`;
  const treeData = await githubJson<{ tree?: { path?: unknown; type?: unknown }[] }>(treeUrl, fetchImpl);
  let paths = (treeData?.tree ?? [])
    .filter((entry) => entry?.type === 'blob' && typeof entry.path === 'string')
    .map((entry) => String(entry.path));
  if (ref.subpath) {
    const prefix = ref.subpath.replace(/\/+$/, '');
    paths = paths.filter((path) => path === prefix || path.startsWith(`${prefix}/`));
  }
  const composePaths = discoverComposeFiles(paths);
  if (composePaths.length === 0) {
    throw new Error('No compose.yaml or docker-compose.yml file was found in this repository.');
  }
  const preferred = composePaths.find((path) => !path.includes('/')) ?? null;
  return {
    owner: ref.owner,
    repo: ref.repo,
    branch,
    name: repoData?.name || ref.repo,
    composePaths,
    preferred,
    envPaths: discoverEnvFiles(paths),
  };
}

async function rawFile(lookup: Pick<GithubRepoLookup, 'owner' | 'repo' | 'branch'>, path: string, fetchImpl: typeof fetch): Promise<string> {
  const url = `https://raw.githubusercontent.com/${encodeURIComponent(lookup.owner)}/${encodeURIComponent(lookup.repo)}/${encodePath(lookup.branch)}/${encodePath(path)}`;
  let res: Response;
  try {
    res = await fetchImpl(url);
  } catch {
    throw new Error('Could not reach GitHub. Check your connection.');
  }
  if (!res.ok) throw new Error(`Could not download ${path} (${res.status}).`);
  return await res.text();
}

export async function loadGithubCompose(
  lookup: GithubRepoLookup,
  composePath: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ compose: string; envVars: EnvRow[] }> {
  const compose = await rawFile(lookup, composePath, fetchImpl);
  const dir = composePath.includes('/') ? composePath.slice(0, composePath.lastIndexOf('/') + 1) : '';
  const rootEnv = lookup.envPaths.find((path) => !path.includes('/'));
  const localEnv = dir
    ? lookup.envPaths.find((path) => path.startsWith(dir) && !path.slice(dir.length).includes('/'))
    : undefined;
  const envPath = localEnv ?? rootEnv ?? lookup.envPaths[0] ?? null;
  let envExample: string | null = null;
  if (envPath) {
    try {
      envExample = await rawFile(lookup, envPath, fetchImpl);
    } catch {
      envExample = null;
    }
  }
  return { compose, envVars: buildGithubEnvRows(envExample, compose) };
}
