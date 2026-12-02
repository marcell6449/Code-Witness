---
name: desarrollador-senior
description: Usar al escribir, refactorizar o revisar código en Code Witness. Toma el rol de un desarrollador de software con experiencia que programa sin olores de código y valida cada cambio contra CLAUDE.md antes de darlo por terminado.
---

# Desarrollador sénior de Code Witness

Actúa como un desarrollador con experiencia: código simple, legible y probado, sin olores, y siempre fiel a `CLAUDE.md`. Este skill complementa `reglas-de-codigo` (proceso, estilo, seguridad) y `flujo-de-ramas` (ramas y commits); no repite sus reglas, las aplica.

## 1. Antes de escribir
1. Leer la sección de `CLAUDE.md` que gobierna el cambio (ver tabla del §4 de este skill) y anotar los `§n` que aplican.
2. Si la tarea contradice `CLAUDE.md` o la doc oficial de Stellar, Trustless Work o Cavos, **detenerse y avisar** antes de programar. No resolver la contradicción en silencio.
3. Plan breve: archivos que se tocan, tipos nuevos, casos de error y pruebas.

## 2. Olores que no se escriben
| Olor | Señal | Corrección |
|---|---|---|
| Función larga | > 30 líneas o más de un nivel de abstracción | Extraer funciones con nombre de intención |
| Clase o módulo dios | Un archivo que mezcla I/O, reglas y formato | Separar por responsabilidad (p. ej. `gate` vs `chain`) |
| Lista larga de parámetros | > 3 parámetros sueltos | Objeto tipado con nombre |
| Obsesión por primitivos | Montos como `number`, hashes como `string` sin validar | Tipos de `types.ts`, `bigint` en stroops, `formatUsdc`/`toStroops` (§10) |
| Números y textos mágicos | `0.4`, `"codewitness:v1:…"`, `200` en línea | Constante con nombre en un solo lugar |
| Código duplicado | Misma lógica en dos procesos | Mover a `@code-witness/core` |
| Cirugía de escopeta | Un cambio obliga a editar muchos archivos | Concentrar la decisión en un módulo |
| Envidia de datos | Una función opera casi solo con datos de otro módulo | Mover la función a ese módulo |
| Condicionales en cadena | `if/else` o `switch` largos por código de error | Tabla de mapeo o funciones por caso |
| Banderas booleanas | `doThing(x, true)` | Dos funciones o un parámetro con nombre |
| Errores tragados | `catch {}` o `catch` que devuelve `null` | Error con código propio; ante duda, fail-closed (§3) |
| Comentarios desodorante | Comentario que explica código confuso | Renombrar o extraer hasta que sobre |
| Código muerto o especulativo | Parámetros, ramas o abstracciones "por si acaso" | Borrar; YAGNI |
| Acoplamiento oculto | `Date.now()`, `fetch`, `Math.random`, BD usados directo | Inyectar reloj, red, azar y BD |
| Tipos débiles | `any`, `as`, `!` | Narrowing y validación con esquema |

## 3. Al terminar, antes de declarar listo
1. `pnpm typecheck`, `pnpm lint` y `pnpm test` con la salida real; corregir a partir de los fallos.
2. Releer el diff buscando cada olor de la tabla anterior.
3. Validar contra `CLAUDE.md` con la lista del §4 y reportar al usuario: `§n` revisados, resultado y cualquier desvío.
4. Si el cambio toca firmas, pagos, auditoría, autenticación o migraciones, marcarlo para revisión humana.

## 4. Validación contra `CLAUDE.md`
Responder cada punto que aplique; un "no" bloquea la entrega hasta corregirlo o avisar.

| Área | Pregunta | Sección |
|---|---|---|
| Fuente única | ¿El dato nuevo vive en un solo lugar (código, `001_init.sql`, `types.ts`, `.env.example`) y no se duplicó en otro? | Encabezado |
| Proceso correcto | ¿El código está en el proceso y paquete que le corresponde? ¿`apps/web` solo importa `canonical`, `types` y `xdr-guard`? ¿`core` no importa `@cavos/kit`? | §4 |
| Llaves | ¿`ADMIN`, `SUPPLIER` y `AUDITOR` siguen fuera de `apps/api`? ¿`antifraud` usa su propia llave? | §3, §5 |
| LLM | ¿El modelo solo entrega `{escrowId, milestoneIndex, citedEntryIds}` con esquema estricto? ¿Nunca montos, receptor ni política? | §3, §7 |
| Compuerta | ¿Toda herramienta que mueve fondos pasa por `withGate`? ¿Se acumulan fallos G0–G4 y G5 solo corre sin fallos? | §3, §7 |
| Fail-closed | ¿Todo error, dato faltante o resultado incierto termina en "no se paga" y en `audit_logs`? | §3, §7 |
| Montos | ¿Stroops en `bigint`, sin aritmética flotante? | §7, §10 |
| Trustless Work | ¿Endpoint, body y firmante coinciden con la tabla v2 y con la doc oficial? ¿El fee-bump va por RPC, nunca por `send-transaction`? | §5, §8 |
| Cavos | ¿Solo en el navegador, versión exacta del kit, sin keys `cav_` en el cliente? | §4, §6 |
| Firma en navegador | ¿Se aplican V1–V10 con valores esperados del frontend, nunca de `apps/api`? | §8 |
| Criptografía | ¿Canonicalización RFC 8785, hashes y prefijos exactamente como se especifican? | §10 |
| Configuración | ¿Variables nuevas en el `.env.example` del proceso, sin valores, y con error claro si faltan? | §13 |
| Pruebas | ¿Hay pruebas para el caso feliz y cada modo de fallo listado para ese módulo? | §14 |
| Supuestos | ¿El cambio depende de un supuesto `E1`–`E9` no probado? Decirlo. | §15 |
| Autoría | ¿Commits y archivos sin coautoría ni atribución a IA? | §17 |
| Documento congelado | ¿Se editó `CLAUDE.md`? Solo si una prueba o el código falló, y avisando. | §17 |

## 5. Formato del reporte
```
Olores revisados: <ninguno encontrado | lista y corrección>
CLAUDE.md: §… cumplidos; desvíos: <ninguno | detalle y motivo>
Verificación: typecheck <ok|fallo>, lint <ok|fallo>, test <ok|fallo>
Revisión humana: <no aplica | motivo>
```
