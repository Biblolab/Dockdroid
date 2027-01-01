import { buildTerminalWsUrl, calculateTerminalSize } from '../utils/terminal';

declare const process: { exit(code: number): never };
let failures = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log(`  ok - ${name}`);
  else {
    failures++;
    console.log(`  FAIL - ${name}`, extra ?? '');
  }
}

const url = new URL(
  buildTerminalWsUrl('https://dock.example', 'abc/123', {
    shell: '/bin/bash',
    user: 'root&evil=1',
    envId: '2',
  }),
);
check('ws protocol', url.protocol === 'wss:');
check('container id encoded', url.pathname === '/api/containers/abc%2F123/exec');
check('shell param', url.searchParams.get('shell') === '/bin/bash');
check('user param encoded safely', url.searchParams.get('user') === 'root&evil=1' && !url.searchParams.has('evil'));
check('envId param', url.searchParams.get('envId') === '2');

const noUser = new URL(buildTerminalWsUrl('http://10.0.0.5:3000', 'abc', { shell: '/bin/sh', user: '   ' }));
check('empty user omitted', !noUser.searchParams.has('user'));
check('http becomes ws', noUser.protocol === 'ws:');

const size = calculateTerminalSize(800, 500, 8, 16);
check('size from viewport/cell', size.cols === 100 && size.rows === 31);
const minSize = calculateTerminalSize(10, 10, 8, 16);
check('size has minimums', minSize.cols === 24 && minSize.rows === 10);
const invalid = calculateTerminalSize(0, 0, 0, 0);
check('invalid metrics fallback', invalid.cols === 80 && invalid.rows === 24);

console.log(failures === 0 ? '\nALL TERMINAL TESTS PASSED' : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
