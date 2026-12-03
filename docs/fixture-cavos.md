# Capturar la firma real de Cavos (`cavos-sign-message.json`)

Lo tiene que hacer una persona: hace falta el `appId` de Cavos y un login real. Nadie fabrica este archivo: las pruebas se activan solas cuando existe y verifican la firma real.

## Qué consume el fixture
`packages/core/test/cavos-signature.test.ts` tiene 5 pruebas omitidas mientras no exista `packages/core/test/fixtures/cavos-sign-message.json`:
1. la firma verifica con la copia de `prefixedMessageBytes` de core sobre `"Code Witness: aprobación ñ"`;
2. la llave de control es signer con peso > 0 en el snapshot de Horizon (G0);
3. el prefijo que calculó `@cavos/kit` en el navegador es idéntico byte a byte al de `cavos-prefix.ts`;
4. los bytes firmados son el UTF-8 del mensaje;
5. la misma firma no verifica sobre otro mensaje.

El archivo se lee con un parser estricto (`test/cavos-fixture.ts`): si falta un campo o un tipo no cuadra, la prueba falla en vez de omitirse.

## Pasos
1. En el panel de Cavos, en la app ya creada:
   - añadir `http://localhost:3000` a los orígenes permitidos;
   - en la política **Approvals**, dejar "Ask the user" (con "Block it" se rechaza la firma);
   - copiar el `appId` público. Nunca una key `cav_…`: `pnpm check:env` la rechaza.
2. En `apps/web/.env.local` (copia de `.env.example`), poner `NEXT_PUBLIC_CAVOS_APP_ID=<appId>`. No cambiar `appSalt` (`codewitness`).
3. `pnpm --filter @code-witness/web dev` y abrir `http://localhost:3000`.
4. Tesorería → **Entrar con Google** (u **Otras opciones (correo)**). Si el estado queda en `needs-device-approval`, aprobar el dispositivo como indique Cavos.
5. **1. Crear cuenta (0 XLM)** si el estado es `undeployed`. Luego **Actualizar desde Horizon**: la cuenta tiene que existir y la llave de control tiene que aparecer como signer con peso > 0.
6. **3. Firmar mensaje (signMessage)** y confirmar en Cavos. La tarjeta verifica la firma en el navegador (prefijo + Ed25519 + signer en Horizon) antes de mostrar nada. Si falla, muestra el código (`INVALID_SIGNATURE`, `CONTROL_NOT_SIGNER`, `ACCOUNT_NOT_FOUND`…) y no ofrece descarga.
7. **Descargar cavos-sign-message.json** y moverlo, sin editarlo, a `packages/core/test/fixtures/cavos-sign-message.json`.
8. Comprobar:
   ```
   pnpm --filter @code-witness/core test
   ```
   `cavos-signature.test.ts` debe pasar 14 de 14, sin omitidas. Si falla la prueba 3, `@cavos/kit` cambió su prefijo: avisar antes de tocar `cavos-prefix.ts`.
9. Commit del fixture en la rama del bloque. Solo contiene la llave pública, la cuenta, la firma y el snapshot público de Horizon: no hay secretos. Marcar para revisión humana (firmas).
10. Anotar la cuenta Cavos (`account` del JSON) en el README, en "Cuenta Cavos", con su enlace a `https://stellar.expert/explorer/testnet/account/<account>`.

## Qué no cubre
- `signXdr` (fondeo y co-aprobación) sigue pendiente (§6, E7).
- La verificación en servidor dentro de `register-skill` usa la misma `verifyCavosSignature`; con este fixture queda probada contra una firma real (E6).
