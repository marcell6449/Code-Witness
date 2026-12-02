---
name: flujo-de-ramas
description: Usar antes de cualquier cambio, commit, push o merge en Code Witness. Cada bloque del plan se trabaja en su propia rama; nada llega a main salvo que el usuario diga explícitamente que se pase a main.
---

# Flujo de ramas de Code Witness

## Regla
Nada se agrega a `main`: ni commit, ni merge, ni push, ni pull request fusionado. Solo cuando el usuario diga **explícitamente** que ese trabajo se pase a `main`. Un permiso general ("haz lo que necesites") no cuenta, y un permiso anterior no vale para el trabajo siguiente.

## Ramas por bloque
Los bloques están en `PLAN_DE_EJECUCION.md`.

| Caso | Nombre | Ejemplo |
|---|---|---|
| Trabajo de una persona | `<a\|b>/bloque-NN-tema` | `a/bloque-01-base-datos` |
| Punto de integración | `integracion/N` | `integracion/1` |
| Fuera del plan | `<a\|b>/extra-tema` | `a/extra-readme` |

## Pasos
1. Antes de editar, comprobar la rama (`git branch --show-current`). Si es `main`, crear la rama del bloque.
2. Un bloque nuevo parte de `main`; si depende de un bloque aún no integrado, parte de la rama de ese bloque.
3. Commits pequeños, en español, a nombre del usuario, sin líneas de coautoría ni atribución a ninguna IA.
4. Push solo de la rama de trabajo (`git push -u origin <rama>`), cuando el usuario lo pida.
5. En los puntos de integración, unir las ramas de A y B en `integracion/N`, no en `main`.
6. Cuando el usuario ordene pasar a `main`: `pnpm typecheck` y `pnpm test` en verde, sin push forzado.
