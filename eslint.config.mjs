import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import jsxA11y from 'eslint-plugin-jsx-a11y-x';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

const reactFiles = ['webview/**/*.{ts,tsx}', 'terminal/**/*.{ts,tsx,mts}'];
const appFiles = ['src/**/*.{ts,tsx}', ...reactFiles];

export default defineConfig([
  globalIgnores(['out/', 'work/']),
  {
    files: ['*.mjs'],
    extends: [js.configs.recommended]
  },
  {
    files: [...appFiles, 'test/**/*.ts'],
    extends: [js.configs.recommended, tseslint.configs.recommended]
  },
  {
    files: appFiles,
    languageOptions: { parserOptions: { projectService: true } },
    rules: {
      '@typescript-eslint/no-floating-promises': ['warn', { checkThenables: true }],
      '@typescript-eslint/no-misused-promises': 'warn',
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'warn',
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-duplicate-imports': ['error', { allowSeparateTypeImports: true }],
      eqeqeq: ['error', 'always', { null: 'ignore' }],

      'max-lines': ['warn', 400],
      'max-lines-per-function': ['warn', { max: 80, skipBlankLines: true, skipComments: true }],
      'max-params': ['warn', 4],
      'max-depth': ['warn', 3],
      complexity: ['warn', 15],
      'no-magic-numbers': ['warn', {
        ignore: [-1, 0, 1, 2],
        ignoreArrayIndexes: true,
        ignoreDefaultValues: true,
        enforceConst: true
      }],
      'no-nested-ternary': 'error',
      'no-unneeded-ternary': ['error', { defaultAssignment: false }],
      'no-negated-condition': 'warn',
      'no-else-return': 'warn',
      'no-lonely-if': 'warn'
    }
  },
  {
    files: reactFiles,
    extends: [reactHooks.configs.flat.recommended]
  },
  {
    files: ['webview/**/*.tsx'],
    extends: [jsxA11y.configs.recommended]
  },
  {
    // Install the VS Code module stub before loading the extension in command tests.
    files: ['test/commands.test.ts'],
    rules: {
      '@typescript-eslint/no-require-imports': ['error', { allow: ['^node:module$', '^\\.\\./src/'] }]
    }
  }
]);
