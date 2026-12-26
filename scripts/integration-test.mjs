import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const cwd = process.cwd();
const isLinux = process.platform === 'linux';
const isMac = process.platform === 'darwin';

// 1) Compila a extensão e o servidor.
const buildResult = spawnSync('npm', ['run', 'build'], { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
if (buildResult.status !== 0) process.exit(buildResult.status ?? 1);

// 2) Compila o runner de testes de integração.
mkdirSync(path.join(cwd, 'dist-test'), { recursive: true });
await build({
  entryPoints: ['test/integration/runner.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['vscode'],
  outfile: 'dist-test/integration.js',
  logLevel: 'error'
});

function findCodeBinary() {
  const candidates = [
    process.env.VSCODE_BIN,
    isLinux ? '/usr/share/code/code' : undefined,
    isMac ? '/Applications/Visual Studio Code.app/Contents/MacOS/Electron' : undefined,
    isMac ? '/Applications/Visual Studio Code.app/Contents/MacOS/Code' : undefined
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return 'code';
}

if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
  console.error('Integration tests precisam de um display gráfico (DISPLAY/WAYLAND_DISPLAY) ou xvfb-run.');
  process.exit(2);
}

const userData = mkdtempSync(path.join(tmpdir(), 'ftlplus-vscode-user-'));
const extensionsDir = mkdtempSync(path.join(tmpdir(), 'ftlplus-vscode-ext-'));
const logFile = path.join(tmpdir(), `ftlplus-vscode-integration-${Date.now()}.log`);
const code = findCodeBinary();
const args = [
  '--no-sandbox',
  '--disable-gpu',
  '--skip-welcome',
  '--skip-release-notes',
  '--disable-workspace-trust',
  `--user-data-dir=${userData}`,
  `--extensions-dir=${extensionsDir}`,
  `--extensionDevelopmentPath=${cwd}`,
  `--extensionTestsPath=${path.join(cwd, 'dist-test/integration.js')}`,
  path.join(cwd, 'fixtures/sample-spring')
].filter(Boolean);

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const result = spawnSync(code, args, {
  cwd,
  env,
  timeout: 120000,
  encoding: 'utf8'
});
const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
try {
  writeFileSync(logFile, output);
} catch {
  // ignora
}

const relevant = output.split('\n').filter(line =>
  /FTLPLUS|AssertionError|Error:.*ftl|extension test|Failed/.test(line) &&
  !/AgentHost|mcp|catalog|chat/i.test(line)
);
console.log(relevant.join('\n') || '(sem saída relevante)');

rmSync(userData, { recursive: true, force: true });
rmSync(extensionsDir, { recursive: true, force: true });

if (result.error) {
  console.error(`Falha ao executar ${code}: ${result.error.message}`);
  process.exit(1);
}
if (result.status !== 0) {
  console.error(`Testes de integração falharam (exit ${result.status ?? result.signal}). Log: ${logFile}`);
  process.exit(result.status ?? 1);
}
console.log(`Integração VS Code concluída com sucesso. Log: ${logFile}`);
