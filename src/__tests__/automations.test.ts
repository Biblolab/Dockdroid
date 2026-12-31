import { DockhandClient, normalizeBackupConfig, normalizeStackDeploys } from '../api/client';

declare const process: { exit(code: number): never };
let failures = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log(`  ok - ${name}`);
  else {
    failures++;
    console.log(`  FAIL - ${name}`, extra ?? '');
  }
}

const cfg = normalizeBackupConfig({
  id: '7',
  type: 'container',
  targetName: 'postgres',
  environmentId: '2',
  destinationId: '3',
  enabled: true,
  schedule: '0 3 * * *',
  allVolumes: false,
  selectedVolumes: '["/var/lib/postgresql/data"]',
  stopBeforeBackup: true,
  retention: '{"keepDaily":7}',
  lastBackupAt: '2026-12-30T03:00:00Z',
  lastBackupStatus: 'success',
});
check('backup config: normalized basics', cfg?.id === 7 && cfg.destinationId === 3 && cfg.targetName === 'postgres' && cfg.environmentId === 2);
check('backup config: options parsed', cfg?.allVolumes === false && cfg?.selectedVolumes?.[0] === '/var/lib/postgresql/data' && cfg?.stopBeforeBackup === true);
check('backup config: retention retained', typeof cfg?.retention === 'string' && cfg.retention.includes('keepDaily'));
check('backup config: invalid dropped', normalizeBackupConfig({ name: 'nothing' }) === null);

const deploys = normalizeStackDeploys({
  runs: [
    { id: 12, environmentId: 2, triggeredBy: 'manual', triggeredAt: '2026-12-30T10:00:00Z', startedAt: '2026-12-30T10:00:01Z', completedAt: '2026-12-30T10:00:20Z', duration: 19, status: 'success', errorMessage: null },
    { id: '13', triggered_by: 'schedule', status: 'failed', errorMessage: 'compose error' },
    { status: 'success' },
  ],
});
check('stack deploys: normalized runs', deploys.length === 2 && deploys[0]?.id === 12 && deploys[0]?.duration === 19);
check('stack deploys: cancelled fields', deploys[1]?.triggeredBy === 'schedule' && deploys[1]?.status === 'failed' && deploys[1]?.errorMessage === 'compose error');

async function testBackupApi() {
  const calls: { url: string; method: string; body: unknown }[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    let body: unknown = null;
    if (typeof init?.body === 'string') body = JSON.parse(init.body);
    calls.push({ url, method, body });
    if (url.includes('/deploys') && url.includes('/log')) {
      return new Response('line one\nline two', { status: 200 });
    }
    const deployPayload = url.includes('/deploys')
      ? { runs: [{ id: 12, triggeredBy: 'manual', status: 'success', duration: 5 }] }
      : null;
    const payload = deployPayload ??
      (method === 'DELETE'
        ? { success: true }
        : {
            id: 7,
            type: 'container',
            targetName: 'postgres',
            environmentId: 2,
            destinationId: 3,
            enabled: true,
            schedule: '0 3 * * *',
            allVolumes: true,
            stopBeforeBackup: false,
          });
    return new Response(JSON.stringify(payload), { status: 200 });
  }) as typeof fetch;
  try {
    const client = new DockhandClient({ baseUrl: 'https://dock.example', token: 'dh_token', envId: '2' });
    const created = await client.createBackupConfig({
      destinationId: 3,
      type: 'container',
      targetName: 'postgres',
      environmentId: 2,
      enabled: true,
      allVolumes: true,
      stopBeforeBackup: false,
      schedule: '0 3 * * *',
    });
    check('backup api: create returns config', created.id === 7);
    const postCall = calls.find((c) => c.method === 'POST' && c.url.includes('/api/backup/configs'));
    check('backup api: create body', (postCall?.body as { targetName?: string })?.targetName === 'postgres');

    await client.updateBackupConfig(7, { enabled: false, schedule: '' });
    const putCall = calls.find((c) => c.method === 'PUT' && c.url.includes('/api/backup/configs/7'));
    check('backup api: update PUT', (putCall?.body as { enabled?: boolean })?.enabled === false && (putCall?.body as { schedule?: string })?.schedule === '');

    await client.deleteBackupConfig(7, true);
    const delCall = calls.find((c) => c.method === 'DELETE' && c.url.includes('/api/backup/configs/7'));
    check('backup api: delete with snapshots query', delCall?.url.includes('deleteSnapshots=true') === true);

    const runs = await client.getStackDeploys('my stack');
    check('deploy api: list runs', runs.length === 1 && runs[0]?.id === 12);
    const listCall = calls.find((c) => c.method === 'GET' && c.url.includes('/api/stacks/my%20stack/deploys'));
    check('deploy api: stack name encoded', !!listCall);
    const log = await client.getStackDeployLog('my stack', 12);
    check('deploy api: log text', log.includes('line one') && log.includes('line two'));
  } finally {
    globalThis.fetch = originalFetch;
  }
}

void testBackupApi().then(() => {
  console.log(failures === 0 ? '\nALL AUTOMATION TESTS PASSED' : `\n${failures} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
});
