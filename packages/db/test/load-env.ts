// Precarga del script "test" (CLAUDE.md §13): packages/db/.env solo si existe; una variable ya definida en
// el entorno tiene precedencia. Equivale a --env-file-if-exists, que exige Node 22.9 (el proyecto pide >=22).
import { loadEnv } from '../src/index.ts';

loadEnv(new URL('../.env', import.meta.url));
