const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

async function run() {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'scripleaf-nativefiles-'));
  const server = http.createServer((request, response) => {
    const redirect = /^\/redirect\/(\d+)$/.exec(request.url);
    if (redirect && +redirect[1] > 0) {
      response.writeHead(302, { Location: '/redirect/' + (+redirect[1] - 1) });
      response.end();
    } else if (request.url !== '/stall') {
      response.writeHead(200, { 'Content-Type': 'image/svg+xml' });
      response.end('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>');
    }
  });
  try {
    const root = path.join(__dirname, '..');
    const binary = path.join(scratch, 'test-nativefiles');
    const compile = spawnSync('swiftc', ['-o', binary, 'native/workspace.swift', 'native/previewimages.swift',
      'native/archive.swift', 'native/drafts.swift', 'native/legacymigration.swift', 'native/l10n.swift', 'native/exportcommand.swift',
      'native/filetargets.swift', 'native/remoteimage.swift', 'test/nativefiles/main.swift',
      '-framework', 'WebKit', '-framework', 'AppKit'], { cwd: root, stdio: 'inherit' });
    // 没有 swiftc（Linux CI、只装了 Node 的机器）：跳过，而不是不出结果行
    if (compile.error && compile.error.code === 'ENOENT') {
      console.log('  - SKIP 没有 swiftc，跳过原生文件操作测试\n\n✅ 0 passed, 0 failed（1 项跳过）');
      return 0;
    }
    if (compile.status !== 0) return compile.status ?? 1;

    // Restricted runners still exercise the download delegate with URLProtocol.
    // Where available, loopback also covers redirects and the real resource timeout.
    const endpoint = await new Promise((resolve, reject) => {
      server.once('error', (error) => {
        if (error.code === 'EPERM' || error.code === 'EACCES') {
          console.log('Loopback unavailable. Skipping HTTP redirect and stall integration checks.');
          resolve('');
        } else {
          reject(error);
        }
      });
      server.listen(0, '127.0.0.1', () => resolve('http://127.0.0.1:' + server.address().port));
    });
    return await new Promise((resolve, reject) => {
      const env = { ...process.env, SCRIPLEAF_TEST_IMAGE_SERVER: endpoint };
      const test = spawn(binary, [scratch], { stdio: 'inherit', env });
      test.once('error', reject);
      test.once('exit', (status) => resolve(status ?? 1));
    });
  } finally {
    server.close();
    server.closeAllConnections();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

run().then((status) => { process.exitCode = status; }).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
