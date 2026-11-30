import assert from 'node:assert/strict';
import test from 'node:test';

import { dlxCommand } from './pnpm-dlx.mjs';

test('dlxCommand: en Linux y macOS lanza pnpm directo', () => {
  for (const platform of ['linux', 'darwin']) {
    assert.deepEqual(dlxCommand('@playwright/mcp@0.0.82', platform), {
      command: 'pnpm',
      args: ['dlx', '@playwright/mcp@0.0.82'],
    });
  }
});

test('dlxCommand: en Windows envuelve con cmd /c', () => {
  assert.deepEqual(dlxCommand('@upstash/context7-mcp@4.1.1', 'win32'), {
    command: 'cmd',
    args: ['/c', 'pnpm', 'dlx', '@upstash/context7-mcp@4.1.1'],
  });
});

test('dlxCommand: pasa opciones simples y rechaza las que llevan metacaracteres', () => {
  assert.deepEqual(dlxCommand('@playwright/mcp@0.0.82', 'linux', ['--browser', 'chromium']).args, [
    'dlx',
    '@playwright/mcp@0.0.82',
    '--browser',
    'chromium',
  ]);
  assert.throws(
    () => dlxCommand('@playwright/mcp@0.0.82', 'win32', ['--x=a & calc']),
    /no admitida/u,
  );
});

test('dlxCommand: rechaza paquetes sin versión exacta o con metacaracteres de shell', () => {
  for (const pkg of [undefined, '', 'pkg', 'pkg@latest', 'pkg@1.2', 'pkg@1.2.3 & calc', '--help']) {
    assert.throws(() => dlxCommand(pkg, 'win32'), /versión exacta/u);
  }
});
