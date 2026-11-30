#!/usr/bin/env node
/**
 * Lanza un servidor MCP publicado en npm con `pnpm dlx`, igual en Windows, Linux
 * y macOS. `.mcp.json` es un único archivo versionado: el comando que declara
 * (`node`) debe resolverse en todas las plataformas, y la diferencia vive aquí.
 *
 * Uso: node scripts/mcp/pnpm-dlx.mjs <paquete@x.y.z> [opciones del paquete]
 */
import { spawn } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const PINNED_PACKAGE = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*@\d+\.\d+\.\d+$/u;

const SIMPLE_OPTION = /^[\w.=:/-]+$/u;

export function dlxCommand(pkg, platform = process.platform, options = []) {
  if (typeof pkg !== 'string' || !PINNED_PACKAGE.test(pkg)) {
    throw new Error('pnpm-dlx MCP: se espera un paquete npm con versión exacta (pkg@x.y.z).');
  }
  // En Windows pasan por cmd: solo opciones sin metacaracteres de shell.
  if (options.some((option) => !SIMPLE_OPTION.test(option))) {
    throw new Error('pnpm-dlx MCP: opción no admitida.');
  }
  // Windows nativo no resuelve `pnpm.cmd` sin shell.
  return platform === 'win32'
    ? { command: 'cmd', args: ['/c', 'pnpm', 'dlx', pkg, ...options] }
    : { command: 'pnpm', args: ['dlx', pkg, ...options] };
}

function main() {
  let target;
  try {
    target = dlxCommand(process.argv[2], process.platform, process.argv.slice(3));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
    return;
  }

  const child = spawn(target.command, target.args, { stdio: 'inherit' });
  child.once('error', () => {
    process.stderr.write('pnpm-dlx MCP: no fue posible iniciar pnpm.\n');
    process.exitCode = 1;
  });
  child.once('exit', (code, signal) => {
    process.exitCode = signal ? 1 : (code ?? 1);
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
