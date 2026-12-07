// Starts a free Cloudflare quick tunnel to http://localhost:4000 and prints the
// public HTTPS link. The link works over mobile data (no Wi-Fi needed) while
// this process and the app are running.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

const root = path.resolve(process.cwd());
const toolsDir = path.join(root, '.tools');
const binary = path.join(toolsDir, 'cloudflared');
const PORT = process.env.PORT ?? '4000';
const target = `http://localhost:${PORT}`;

const ASSETS = {
  'darwin-arm64': 'cloudflared-darwin-arm64.tgz',
  'darwin-x64': 'cloudflared-darwin-amd64.tgz',
  'linux-x64': 'cloudflared-linux-amd64',
  'linux-arm64': 'cloudflared-linux-arm64',
  'win32-x64': 'cloudflared-windows-amd64.exe',
};

async function ensureBinary() {
  if (existsSync(binary) || existsSync(`${binary}.exe`)) return;
  const key = `${process.platform}-${process.arch}`;
  const asset = ASSETS[key];
  if (!asset) {
    console.error(`Unsupported platform: ${key}. Install cloudflared manually.`);
    process.exit(1);
  }
  mkdirSync(toolsDir, { recursive: true });
  const url = `https://github.com/cloudflare/cloudflared/releases/latest/download/${asset}`;
  console.log(`Downloading Cloudflare tunnel helper (${key})...`);
  const res = await fetch(url);
  if (!res.ok || !res.body) {
    console.error(`Download failed: HTTP ${res.status}`);
    process.exit(1);
  }
  if (asset.endsWith('.tgz')) {
    const archive = path.join(toolsDir, 'cloudflared.tgz');
    await pipeline(Readable.fromWeb(res.body), createWriteStream(archive));
    const result = spawnSync('tar', ['-xzf', archive, '-C', toolsDir], { stdio: 'inherit' });
    if (result.status !== 0) process.exit(result.status ?? 1);
  } else {
    await pipeline(Readable.fromWeb(res.body), createWriteStream(binary));
    spawnSync('chmod', ['+x', binary]);
  }
}

function run() {
  const bin = existsSync(binary) ? binary : `${binary}.exe`;
  return spawn(bin, ['tunnel', '--url', target, '--no-autoupdate'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

await ensureBinary();
const child = run();

let printed = false;
const printLink = (chunk) => {
  const text = chunk.toString();
  const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
  if (match && !printed) {
    printed = true;
    const link = match[0];
    console.log('');
    console.log('  Public link for your phone (works on mobile data):');
    console.log(`  ${link}`);
    console.log('');
    console.log('  Keep this window open. Ctrl+C stops the link.');
    console.log('');
  }
  if (!printed) process.stdout.write(text);
};

child.stdout.on('data', printLink);
child.stderr.on('data', printLink);
child.on('exit', (code) => process.exit(code ?? 0));

process.on('SIGINT', () => {
  child.kill('SIGINT');
  process.exit(0);
});
