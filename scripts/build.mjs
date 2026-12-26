import { build } from 'esbuild';
import { mkdir, rm } from 'node:fs/promises';

const watch = process.argv.includes('--watch');
await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });

const common = {
  bundle: true,
  sourcemap: true,
  logLevel: 'info',
  target: 'node20',
  format: 'cjs',
  platform: 'node',
  minify: !watch
};

if (watch) {
  const { context } = await import('esbuild');
  const extensionCtx = await context({
    ...common,
    entryPoints: ['src/client/extension.ts'],
    outfile: 'dist/extension.js',
    external: ['vscode']
  });
  const serverCtx = await context({
    ...common,
    entryPoints: ['src/server.ts'],
    outfile: 'dist/server.js',
    external: ['vscode']
  });
  await Promise.all([extensionCtx.watch(), serverCtx.watch()]);
  console.log('Observando alterações...');
} else {
  await Promise.all([
    build({
      ...common,
      entryPoints: ['src/client/extension.ts'],
      outfile: 'dist/extension.js',
      external: ['vscode']
    }),
    build({
      ...common,
      entryPoints: ['src/server.ts'],
      outfile: 'dist/server.js',
      external: ['vscode']
    })
  ]);
}
