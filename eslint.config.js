/**
 * eslint.config.js — Configuracion ESLint v9 raiz (flat config)
 *
 * Las reglas sintácticas se aplican a todo TypeScript. Las que requieren tipos
 * se limitan a código fuente con tsconfig para conservar los lint focalizados.
 */
import tsParser from '@typescript-eslint/parser';
import tsEslintPlugin from '@typescript-eslint/eslint-plugin';
import reactHooks from 'eslint-plugin-react-hooks';

const rechartsRestriction = {
  name: 'recharts',
  message: 'Recharts solo se importa en packages/ui/src/chart (ADR-112 D2): usa Chart/PortalChart.',
};
const rechartsSubpathRestriction = {
  group: ['recharts/*'],
  message: 'Recharts solo se importa en packages/ui/src/chart (ADR-112 D2): usa Chart/PortalChart.',
};

/**
 * Contrato DS «lenguaje visual único» §4.5, punto 5: aviso en el editor para U1/U2 con los mismos
 * criterios que el motor `packages/ui/src/architecture/ui-reuse.engine.ts` (el arch-spec sigue
 * siendo el gate; esta regla no lo sustituye). `<input type="hidden|file|radio">` queda exento.
 */
const EXEMPT_INPUT_TYPES = '/^(hidden|file|radio)$/';
const uiReuseSelectors = [
  {
    selector: "JSXOpeningElement[name.type='JSXIdentifier'][name.name='button']",
    message: 'U1: no uses <button> nativo; usa Button (o su variante) de @iwana/ui.',
  },
  {
    selector:
      "JSXOpeningElement[name.type='JSXIdentifier'][name.name='input']" +
      `:not(:has(> JSXAttribute[name.name='type'][value.value=${EXEMPT_INPUT_TYPES}]))` +
      `:not(:has(> JSXAttribute[name.name='type'][value.expression.value=${EXEMPT_INPUT_TYPES}]))`,
    message:
      'U1: no uses <input> nativo; usa Input, Checkbox, Switch u otro campo de @iwana/ui (solo hidden, file y radio quedan exentos).',
  },
  {
    selector: "JSXOpeningElement[name.type='JSXIdentifier'][name.name='select']",
    message: 'U1: no uses <select> nativo; usa Select de @iwana/ui.',
  },
  {
    selector: "JSXOpeningElement[name.type='JSXIdentifier'][name.name='textarea']",
    message: 'U1: no uses <textarea> nativo; usa Textarea de @iwana/ui.',
  },
  {
    selector: "JSXOpeningElement[name.type='JSXIdentifier'][name.name='table']",
    message: 'U1: no uses <table> nativo; usa Table de @iwana/ui.',
  },
  {
    selector:
      "JSXAttribute[name.name='role'][value.value=/^(tablist|dialog|menu|listbox|combobox)$/]," +
      "JSXAttribute[name.name='role'][value.expression.value=/^(tablist|dialog|menu|listbox|combobox)$/]",
    message:
      'U2: no declares este role a mano; usa Tabs, Dialog, DropdownMenu, Select o el primitive de @iwana/ui que ya lo resuelve.',
  },
];
/** Fuera del alcance de U1/U2: specs, fixtures y el propio gate (igual que el motor). */
const uiReuseIgnores = [
  '**/*.spec.ts',
  '**/*.spec.tsx',
  '**/*.test.ts',
  '**/*.test.tsx',
  '**/*.stories.ts',
  '**/*.stories.tsx',
  '**/*.d.ts',
  '**/__mocks__/**',
  '**/__fixtures__/**',
  '**/__tests__/**',
  '**/architecture/**',
];

/** @type {import('eslint').Linter.Config[]} */
export default [
  {
    // Ignorar artefactos de build y dependencias en todos los paquetes
    ignores: [
      '**/dist/**',
      '**/.next/**',
      '**/node_modules/**',
      '**/coverage/**',
      '**/.turbo/**',
      '**/build/**',
    ],
  },
  {
    // Configurar parser TypeScript para todos los archivos .ts y .tsx
    files: ['**/*.ts', '**/*.tsx'],
    plugins: {
      '@typescript-eslint': tsEslintPlugin,
      'react-hooks': reactHooks,
    },
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        sourceType: 'module',
      },
    },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    // ADR-112 D2: Recharts solo en la entrada `@iwana/ui/chart` (packages/ui/src/chart/**).
    files: ['**/*.ts', '**/*.tsx'],
    ignores: ['packages/ui/src/chart/**'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        { paths: [rechartsRestriction], patterns: [rechartsSubpathRestriction] },
      ],
    },
  },
  {
    // ADR-112 D4: en las apps, `@iwana/ui/chart` solo por `import()` dinámico (PortalChart/WebChart) o `import type`.
    // Este bloque reemplaza la regla del anterior para apps/**: repite la restricción de Recharts.
    files: ['apps/**/*.ts', 'apps/**/*.tsx'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            rechartsRestriction,
            {
              name: '@iwana/ui/chart',
              allowTypeImports: true,
              message:
                'Carga diferida obligatoria (ADR-112 D4): usa PortalChart (portal) o WebChart (web) de components/shared/.',
            },
          ],
          patterns: [rechartsSubpathRestriction],
        },
      ],
    },
  },
  {
    // E2E queda fuera: no tiene un tsconfig type-aware en el baseline actual.
    files: [
      'apps/*/src/**/*.ts',
      'apps/*/src/**/*.tsx',
      'packages/*/src/**/*.ts',
      'packages/*/src/**/*.tsx',
    ],
    ignores: [
      '**/*.spec.ts',
      '**/*.fixture.ts',
      '**/*.spec.tsx',
      '**/*.test.ts',
      '**/*.test.tsx',
      '**/*.integration.spec.ts',
    ],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // Deuda de baseline: el informe de remediación registra el rollout a error.
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-floating-promises': 'warn',
    },
  },
  {
    // §4.5 punto 5: U1/U2 en `error` en la web (su línea base es 0). `packages/ui` queda fuera: ahí viven los primitives.
    files: ['apps/web/src/**/*.tsx'],
    ignores: uiReuseIgnores,
    rules: { 'no-restricted-syntax': ['error', ...uiReuseSelectors] },
  },
  {
    // §4.5 punto 5: U1/U2 en `error` en el portal (6b1 B5); `scheduling/` queda abajo en `warn`.
    files: ['apps/portal/src/**/*.tsx'],
    ignores: uiReuseIgnores,
    rules: { 'no-restricted-syntax': ['error', ...uiReuseSelectors] },
  },
  {
    // Excepción temporal: se quita en 6b2 B11 (la Agenda migra a CalendarGrid/DragHandle).
    files: ['apps/portal/src/components/scheduling/**/*.tsx'],
    ignores: uiReuseIgnores,
    rules: { 'no-restricted-syntax': ['warn', ...uiReuseSelectors] },
  },
];
