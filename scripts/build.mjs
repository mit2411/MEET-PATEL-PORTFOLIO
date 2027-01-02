import * as esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const API_DIR = path.join(ROOT, 'api');

fs.rmSync(DIST_DIR, { recursive: true, force: true });
fs.mkdirSync(DIST_DIR, { recursive: true });
fs.mkdirSync(API_DIR, { recursive: true });

// 1. Bundle browser Firebase Auth client module
await esbuild.build({
  entryPoints: [path.join(ROOT, 'src/client/firebase-client.ts')],
  bundle: true,
  outfile: path.join(ROOT, 'public/firebase-client.js'),
  format: 'esm',
  platform: 'browser',
  minify: true,
});

// 2. Copy static web root files and assets into dist/ for Vercel CDN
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

// 3. Bundle Express backend cleanly as an ESM Vercel Serverless Function (api/index.js)
fs.rmSync(path.join(API_DIR, 'index.mjs'), { force: true });
await esbuild.build({
  entryPoints: [path.join(ROOT, 'server.ts')],
  bundle: true,
  outfile: path.join(API_DIR, 'index.js'),
  format: 'esm',
  platform: 'node',
  target: 'node20',
  packages: 'external',
  minify: false,
  sourcemap: false,
});

console.log('Built static site (dist/) and serverless API handler (api/index.js).');
