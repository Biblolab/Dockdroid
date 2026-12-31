import { DockhandClient, normalizeTemplates, normalizeTemplateSources } from '../api/client';
import {
  buildGithubEnvRows,
  discoverComposeFiles,
  discoverEnvFiles,
  loadGithubCompose,
  lookupGithubRepo,
  parseComposeVars,
  parseEnvExample,
  parseGithubRepoUrl,
} from '../api/github';
import { suggestStackName } from '../utils/templates';

declare const process: { exit(code: number): never };
let failures = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log(`  ok - ${name}`);
  else {
    failures++;
    console.log(`  FAIL - ${name}`, extra ?? '');
  }
}

// ---- Dockdroid template normalization
const templates = normalizeTemplates([
  {
    id: 'abc',
    type: 'container',
    title: 'Nginx',
    description: 'Web server',
    logo: 'https://example.com/nginx.png',
    categories: ['Web', 'Proxy'],
    source: 'Lissy93',
    image: 'nginx:latest',
    ports: ['80:80/tcp'],
    volumes: [{ bind: '/data', container: '/usr/share/nginx/html' }],
    env: [{ name: 'TZ', label: 'Timezone', default: 'UTC' }],
    restartPolicy: 'unless-stopped',
    projectUrl: 'https://nginx.org',
    detailsUrl: 'https://portainer-templates.as93.net/nginx',
  },
  {
    id: 'def',
    type: 'stack',
    title: 'WordPress',
    description: 'Blog + MySQL',
    categories: ['CMS'],
    source: 'Portainer',
    repository: { url: 'https://github.com/example/templates', stackfile: 'wordpress/docker-compose.yml' },
  },
]);
check('templates: two entries normalized', templates.length === 2);
check('templates: container fields kept', templates[0]?.title === 'Nginx' && templates[0]?.image === 'nginx:latest');
check('templates: env defaults kept', templates[0]?.env?.[0]?.default === 'UTC');
check('templates: links kept', templates[0]?.detailsUrl === 'https://portainer-templates.as93.net/nginx');
check('templates: stack repository kept', templates[1]?.type === 'stack' && templates[1]?.repository?.stackfile === 'wordpress/docker-compose.yml');
check('templates: invalid entries dropped', normalizeTemplates([{ description: 'no title' }, null, 4]).length === 0);
check('templates: object wrapper accepted', normalizeTemplates({ templates: [{ id: 'x', type: 'container', title: 'X' }] }).length === 1);

const sources = normalizeTemplateSources([
  { id: 1, name: 'LinuxServer.io', url: 'https://fleet.linuxserver.io/api/v1/images', enabled: true, builtin: true },
  { id: '2', name: 'Custom', url: 'https://example.com/templates.json', enabled: false, builtin: false },
]);
check('sources: normalized', sources.length === 2 && sources[0]?.id === 1 && sources[1]?.id === 2);
check('sources: enabled and builtin booleans', sources[0]?.enabled === true && sources[0]?.builtin === true && sources[1]?.enabled === false && sources[1]?.builtin === false);
check('sources: invalid dropped', normalizeTemplateSources([{ name: 'no url' }, { url: 'no name' }]).length === 0);

// ---- stack names
check('stack name: sanitized', suggestStackName('My App! (v2)') === 'my-app-v2');
check('stack name: fallback', suggestStackName('!!!') === 'stack');
check('stack name: trim and collapse', suggestStackName('  --Hello   World-- ') === 'hello-world');

// ---- GitHub URL parsing
const gh = parseGithubRepoUrl('https://github.com/acme/widgets');
check('github url: basic', gh?.owner === 'acme' && gh.repo === 'widgets' && gh.ref === null && gh.subpath === null);
const ghNoScheme = parseGithubRepoUrl('github.com/acme/widgets.git');
check('github url: no scheme and .git', ghNoScheme?.owner === 'acme' && ghNoScheme.repo === 'widgets');
const ghTree = parseGithubRepoUrl('https://github.com/acme/widgets/tree/dev/apps/web/');
check('github url: tree branch and path', ghTree?.ref === 'dev' && ghTree?.subpath === 'apps/web');
check('github url: rejects other host', parseGithubRepoUrl('https://gitlab.com/acme/widgets') === null);
check('github url: rejects incomplete', parseGithubRepoUrl('https://github.com/acme') === null && parseGithubRepoUrl('not a url') === null);

// ---- compose/env discovery and parsing
const files = discoverComposeFiles([
  'README.md',
  'docs/compose.yaml',
  'deploy/docker-compose.yml',
  'docker-compose.yml',
  'compose.yaml',
  '.env.example',
]);
check('compose files: only compose names', files.length === 4);
check('compose files: root compose.yaml first', files[0] === 'compose.yaml' && files[1] === 'docker-compose.yml');
check('compose files: nested included', files.includes('docs/compose.yaml') && files.includes('deploy/docker-compose.yml'));

const envFiles = discoverEnvFiles(['.env.example', 'app/.env.sample', 'other.env', 'env.example', 'README.md']);
check('env files: example/sample only', envFiles.length === 3 && envFiles.includes('.env.example') && envFiles.includes('app/.env.sample'));

const vars = parseComposeVars('image: app:${TAG}\nenv:\n - A=${A}\n - B=${B:-fallback}\n - C=${C-default}\n - D=${D:?required}\n - E=$E');
check('compose vars: extracted in order', vars.map((v) => v.key).join(',') === 'TAG,A,B,C,D');
check('compose vars: defaults detected', vars.find((v) => v.key === 'A')?.hasDefault === false && vars.find((v) => v.key === 'B')?.hasDefault === true && vars.find((v) => v.key === 'C')?.hasDefault === true);

const envParsed = parseEnvExample('# comment\nTZ=UTC\nexport API_KEY="abc"\nEMPTY=\n');
check('env parse: keys and values', envParsed.length === 3 && envParsed[0]?.key === 'TZ' && envParsed[0]?.value === 'UTC');
check('env parse: export and quotes', envParsed[1]?.key === 'API_KEY' && envParsed[1]?.value === 'abc');
check('env parse: secret detection', envParsed[1]?.isSecret === true && envParsed[0]?.isSecret === false);

const rows = buildGithubEnvRows(
  '# example\nTZ=Europe/Oslo\nAPI_TOKEN=change_me\nDATABASE_URL=postgres://user:pass@db:5432/app\n',
  'environment:\n - TZ=${TZ}\n - DATABASE_URL=${DATABASE_URL}\n - API_TOKEN=${API_TOKEN}\n - REQUIRED_VAR=${REQUIRED_VAR}\n - WITH_DEFAULT=${WITH_DEFAULT:-x}\n',
);
const byKey = Object.fromEntries(rows.map((row) => [row.key, row]));
check('env rows: example values kept', byKey.TZ?.value === 'Europe/Oslo');
check('env rows: placeholder secrets', byKey.API_TOKEN?.value === '(secret)' && byKey.API_TOKEN?.isSecret === true);
check('env rows: placeholder required vars', byKey.REQUIRED_VAR?.value === '(required)');
check('env rows: vars with defaults not duplicated', !byKey.WITH_DEFAULT);
check('env rows: URL containing credentials kept', byKey.DATABASE_URL?.value.includes('postgres://user:pass@'));

// ---- GitHub lookup and compose loading
async function testGithubFetch() {
  const calls: string[] = [];
  const responses: Record<string, string> = {
    'https://api.github.com/repos/acme/widgets': JSON.stringify({ name: 'widgets', default_branch: 'main' }),
    'https://api.github.com/repos/acme/widgets/git/trees/main?recursive=1': JSON.stringify({
      tree: [
        { path: 'README.md', type: 'blob' },
        { path: 'compose.yaml', type: 'blob' },
        { path: 'examples/docker-compose.yml', type: 'blob' },
        { path: '.env.example', type: 'blob' },
      ],
      truncated: false,
    }),
    'https://raw.githubusercontent.com/acme/widgets/main/compose.yaml': 'services:\n  app:\n    image: nginx:latest\n',
    'https://raw.githubusercontent.com/acme/widgets/main/.env.example': 'TZ=UTC\n',
  };
  const mockFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    const body = responses[url];
    if (body === undefined) return new Response('not found', { status: 404 });
    return new Response(body, { status: 200 });
  }) as typeof fetch;

  const lookup = await lookupGithubRepo('https://github.com/acme/widgets', mockFetch);
  check('github lookup: branch and name', lookup.branch === 'main' && lookup.name === 'widgets');
  check('github lookup: compose paths and preferred', lookup.preferred === 'compose.yaml' && lookup.composePaths.includes('examples/docker-compose.yml'));
  check('github lookup: env paths discovered', lookup.envPaths.includes('.env.example'));

  const loaded = await loadGithubCompose(lookup, 'compose.yaml', mockFetch);
  check('github load: compose returned', loaded.compose.includes('nginx:latest'));
  check('github load: env rows built', loaded.envVars.length === 1 && loaded.envVars[0]?.key === 'TZ' && loaded.envVars[0]?.value === 'UTC');
  check('github fetch: raw used for files', calls.some((u) => u.startsWith('https://raw.githubusercontent.com/acme/widgets/main/')));

  let missing = false;
  try {
    await lookupGithubRepo('https://github.com/acme/missing', mockFetch);
  } catch (e) {
    missing = e instanceof Error && e.message.length > 0;
  }
  check('github lookup: errors surface', missing);
}

async function testTemplateApi() {
  const calls: { url: string; method: string; body: unknown }[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    let body: unknown = null;
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    calls.push({ url, method, body });
    let payload: unknown = { ok: true };
    if (url.includes('/api/templates/compose')) payload = { compose: 'services:\n  app:\n    image: nginx:latest\n' };
    else if (method === 'GET' && url.includes('/api/templates/sources')) payload = [];
    else if (method === 'GET' && url.includes('/api/templates')) payload = [];
    else if (method === 'POST' && url.includes('/api/templates/sources')) {
      payload = { id: 5, name: 'Custom', url: 'https://example.com/t.json', enabled: true, builtin: false };
    }
    return new Response(JSON.stringify(payload), { status: 200 });
  }) as typeof fetch;
  try {
    const client = new DockhandClient({ baseUrl: 'https://dock.example', token: 'dh_token', envId: '2' });
    const template = normalizeTemplates([{ id: 'abc', type: 'container', title: 'Nginx', image: 'nginx:latest' }])[0];
    const compose = await client.getTemplateCompose(template);
    check('api: compose fetched', compose.includes('nginx:latest'));
    const composeCall = calls.find((c) => c.url.includes('/api/templates/compose'));
    check('api: compose POST body has template', composeCall?.method === 'POST' && (composeCall?.body as { template?: { id?: string } })?.template?.id === 'abc');
    await client.updateTemplateSource(3, { enabled: false });
    const updateCall = calls.find((c) => c.method === 'PUT' && c.url.includes('/api/templates/sources'));
    check('api: source update PUT', !!updateCall?.body && (updateCall.body as { id?: number; enabled?: boolean }).id === 3 && (updateCall.body as { enabled?: boolean }).enabled === false);
    const added = await client.addTemplateSource(' Custom ', ' https://example.com/t.json ');
    check('api: source add returns normalized', added.id === 5 && added.name === 'Custom' && added.builtin === false);
    await client.deleteTemplateSource(5);
    const deleteCall = calls.find((c) => c.method === 'DELETE' && c.url.includes('/api/templates/sources'));
    check('api: source delete uses id query', deleteCall?.url.includes('id=5') === true);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

void testGithubFetch()
  .then(testTemplateApi)
  .then(() => {
    console.log(failures === 0 ? '\nALL TEMPLATE/GITHUB TESTS PASSED' : `\n${failures} FAILED`);
    process.exit(failures === 0 ? 0 : 1);
  });
