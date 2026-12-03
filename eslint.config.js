// Reglas de código (.claude/skills/reglas-de-codigo/SKILL.md) que el lint puede comprobar.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const MAX_FUNCTION_LINES = 30;

export default tseslint.config(
  { ignores: ['**/node_modules/**', 'docs-cache/**', '.claude/**', '**/.next/**', '**/next-env.d.ts'] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      'max-lines-per-function': ['error', { max: MAX_FUNCTION_LINES, skipBlankLines: true, skipComments: true }],
    },
  },
  {
    // Las pruebas agrupan casos dentro de describe(): el límite aplica a cada caso, no al bloque.
    files: ['**/test/**/*.ts'],
    rules: { 'max-lines-per-function': 'off' },
  },
);
