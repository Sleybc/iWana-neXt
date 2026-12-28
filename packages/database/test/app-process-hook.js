/**
 * Precarga del proceso hijo de `app-process.js`. Ejecuta `<app>/src/main.ts` sin compilar (el CI de
 * integración no genera el `dist` de las apps) y mata el proceso si la prueba muere sin limpiar.
 */
const { readFileSync } = require('node:fs');
const Module = require('node:module');
const { dirname, join } = require('node:path');

// El canal IPC se corta aunque Jest reciba SIGKILL; `unref` para que no mantenga vivo al hijo.
process.on('disconnect', () => process.kill(process.pid, 'SIGKILL'));
process.channel.unref();

const appDir = dirname(dirname(process.argv[1]));
const appRequire = Module.createRequire(join(appDir, 'package.json'));
const ts = appRequire('typescript');
const { options } = ts.parseJsonConfigFileContent(
  ts.readConfigFile(join(appDir, 'tsconfig.json'), ts.sys.readFile).config,
  ts.sys,
  appDir,
);

// Transpilar archivo a archivo conserva imports que solo son tipos: `express` no es dependencia
// directa de las apps y se toma la de `@nestjs/platform-express`.
const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function resolveWithExpress(request, ...rest) {
  try {
    return resolveFilename.call(this, request, ...rest);
  } catch (error) {
    if (request !== 'express') throw error;
    return Module.createRequire(appRequire.resolve('@nestjs/platform-express')).resolve('express');
  }
};

require.extensions['.ts'] = (module, filename) => {
  const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { ...options, sourceMap: false, inlineSourceMap: true },
    fileName: filename,
  });
  module._compile(outputText, filename);
};
