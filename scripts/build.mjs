import * as esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const LEGACY_API_DIR = path.join(ROOT, 'api');
const VERCEL_OUTPUT_DIR = path.join(ROOT, '.vercel', 'output');
const VERCEL_STATIC_DIR = path.join(VERCEL_OUTPUT_DIR, 'static');
const VERCEL_FUNC_DIR = path.join(VERCEL_OUTPUT_DIR, 'functions', 'api', 'index.func');

fs.rmSync(DIST_DIR, { recursive: true, force: true });
fs.rmSync(LEGACY_API_DIR, { recursive: true, force: true });
fs.rmSync(VERCEL_OUTPUT_DIR, { recursive: true, force: true });

fs.mkdirSync(DIST_DIR, { recursive: true });
fs.mkdirSync(VERCEL_STATIC_DIR, { recursive: true });
fs.mkdirSync(VERCEL_FUNC_DIR, { recursive: true });

// 1. Bundle browser Firebase Auth client module
await esbuild.build({
  entryPoints: [path.join(ROOT, 'src/client/firebase-client.ts')],
  bundle: true,
  outfile: path.join(ROOT, 'public/firebase-client.js'),
  format: 'esm',
  platform: 'browser',
  minify: true,
});

// 2. Copy static web root files and assets into dist/ and .vercel/output/static/
const publicDir = path.join(ROOT, 'public');
if (fs.existsSync(publicDir)) {
  fs.cpSync(publicDir, DIST_DIR, { recursive: true });
}

const srcAssetsDir = path.join(ROOT, 'src/assets');
if (fs.existsSync(srcAssetsDir)) {
  fs.cpSync(srcAssetsDir, path.join(DIST_DIR, 'src/assets'), { recursive: true });
}

const rootStaticFiles = [
  'index.html',
  'resume.pdf',
  'portfolio.png',
  'google12ca10a0b4066cb6 (1).html',
];

for (const file of rootStaticFiles) {
  const srcPath = path.join(ROOT, file);
  if (fs.existsSync(srcPath)) {
    fs.copyFileSync(srcPath, path.join(DIST_DIR, file));
  }
}

fs.cpSync(DIST_DIR, VERCEL_STATIC_DIR, { recursive: true });

// 3. Bundle Express backend as a single self-contained ESM serverless function
//    for Vercel Build Output API v3 (eliminates unused_function & HTTP 405).
const vercelHandlerSource = `
import app from './server.ts';

export default function handler(req, res) {
  const rawUrl = typeof req.url === 'string' ? req.url : '/';
  if (rawUrl.includes('__vercel_path=')) {
    try {
      const parsed = new URL(rawUrl, 'http://localhost');
      const originalPath = parsed.searchParams.get('__vercel_path');
      if (originalPath && originalPath.startsWith('/') && !originalPath.startsWith('//')) {
        parsed.searchParams.delete('__vercel_path');
        const qs = parsed.searchParams.toString();
        req.url = qs ? originalPath + '?' + qs : originalPath;
      }
    } catch {
      // Keep incoming req.url if URL parsing fails
    }
  }
  return app(req, res);
}
`;

await esbuild.build({
  stdin: {
    contents: vercelHandlerSource,
    resolveDir: ROOT,
    sourcefile: 'vercel-entry.ts',
    loader: 'ts',
  },
  bundle: true,
  outfile: path.join(VERCEL_FUNC_DIR, 'index.mjs'),
  format: 'esm',
  platform: 'node',
  target: 'node20',
  external: ['pg-native', 'esbuild', 'fsevents', 'lightningcss'],
  banner: {
    js: 'import { createRequire as __vercelCreateRequire } from "node:module"; const require = __vercelCreateRequire(import.meta.url);',
  },
  minify: false,
  sourcemap: false,
  logLevel: 'warning',
});

// 4. Write Vercel Build Output API v3 metadata files
fs.writeFileSync(
  path.join(VERCEL_FUNC_DIR, 'package.json'),
  JSON.stringify({ type: 'module' }, null, 2) + '\n'
);

fs.writeFileSync(
  path.join(VERCEL_FUNC_DIR, '.vc-config.json'),
  JSON.stringify(
    {
      runtime: 'nodejs22.x',
      handler: 'index.mjs',
      launcherType: 'Nodejs',
      shouldAddHelpers: false,
      supportsResponseStreaming: true,
    },
    null,
    2
  ) + '\n'
);

fs.writeFileSync(
  path.join(VERCEL_OUTPUT_DIR, 'config.json'),
  JSON.stringify(
    {
      version: 3,
      routes: [
        { src: '^/(api(?:/.*)?)$', dest: '/api/index?__vercel_path=/$1' },
        { src: '^/(invoice(?:/.*)?)$', dest: '/api/index?__vercel_path=/$1' },
        { handle: 'filesystem' },
        { src: '/(.*)', dest: '/index.html' },
      ],
    },
    null,
    2
  ) + '\n'
);

console.log('Built static site (dist/) and Vercel Build Output API v3 (.vercel/output/).');
