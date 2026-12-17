# Operación del piloto

## Accesos y configuración

1. Abrir el panel; usar la clave plataforma en Administración SaaS.
2. Crear tenant con industria y copiar su API key una sola vez.
3. En Alta y suscripción, invitar propietario. Entregar token por canal privado; expira en 30 minutos.
4. El propietario activa su contraseña (12–128 caracteres), inicia sesión e invita operadores.
5. Admin modifica JSON versionado y asigna plan/estado. Las plantillas no sobrescriben tenants existentes.

Recuperación: admin genera un token nuevo con tenant ID y user ID; revoca sesiones y contraseña anteriores. No se envían emails ni se verifica su titularidad. Si una invitación queda pendiente, usar esta recuperación. Las claves técnicas permiten acceso owner; rotar creando una nueva, actualizar integración y revocar la anterior. Máximo 5 claves activas.

Sesiones opacas de 8 horas: HttpOnly, SameSite=Strict y Secure en HTTPS. Contraseñas PBKDF2-SHA256 con salt aleatorio y 100.000 iteraciones; hashes de tokens/API keys en D1. El piloto aplica throttling; MFA/SSO/proveedor de identidad quedan pendientes para una operación de mayor alcance.

## Planes manuales

| Plan | Usuarios activos | Servicios/productos activos | Peticiones/minuto por tenant |
|---|---:|---:|---:|
| starter | 3 | 100 | 60 |
| pro | 20 | 1000 | 240 |

`trial` y `active` operan normalmente; `past_due` deja solo lectura y cambio de contraseña; `suspended` bloquea acceso al tenant. `trial` no caduca automáticamente: el administrador gestiona el piloto y los cobros. Bajar de plan no borra datos: bloquea nuevas altas por encima de cuota. Features/tools siguen controladas por JSON; los planes actuales modifican cuotas, no módulos.

Login: 10 intentos por cuenta/15 min, además de 30 peticiones auth/IP/min. API: 300 peticiones/IP/min y cuota del tenant. Los límites por minuto usan ventanas fijas, comparten D1 entre instancias y devuelven 429/Retry-After. El presupuesto IA es independiente de estas cuotas.

## Cloudflare

Recursos exclusivos del piloto en [configuración](./wrangler.pilot.toml); no usan bases de otros proyectos. [Configuración local](./wrangler.toml) sigue aislada. `pnpm setup` solo modifica localhost.

URL: https://saas-asistente-pilot.fernandosanchosamata.workers.dev/. Los accesos iniciales de ambos negocios sintéticos están en `.secrets/pilot-access.json`; clave plataforma en `.secrets/pilot.json`. Estos archivos están fuera del control de versiones. Usar tenant ID/email/contraseña en el login normal y la clave plataforma solo en Administración SaaS.

```powershell
pnpm typecheck
pnpm test
pnpm audit --prod
pnpm build
pnpm db:migrate:remote
pnpm run deploy
pnpm logs
```

`pnpm run deploy` usa un wrapper pequeño: Wrangler 4.165 puede subir el código y fallar con 10007 al consultar la URL del Worker. Solo para ese error posterior a una subida confirmada, completa y verifica workers.dev/cron usando las [APIs documentadas](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/subdomain/methods/create/). Otros errores detienen el despliegue. En local reutiliza el perfil OAuth de Wrangler; en CI usa `CLOUDFLARE_API_TOKEN`. No imprime tokens. El procedimiento tiene tests y fue probado contra la cuenta del piloto.

Para el primer secreto de plataforma:

```powershell
pnpm exec tsx scripts/create-pilot-secret.ts
pnpm exec wrangler secret bulk .secrets/pilot.json --config wrangler.pilot.toml
```

La carpeta local de secretos está ignorada por Git. No copiar claves demo al piloto. El archivo de acceso generado por el smoke test contiene URL, usuarios, contraseñas y API keys de prueba; conservarlo fuera del repositorio. El modo IA remoto es `mock`; OpenRouter requiere secreto nuevo y cambiar `AI_MODE` explícitamente.

Prueba remota reproducible (crea o reutiliza los tenants sintéticos y deja cotizaciones de prueba; nunca apunta a otros Workers):

```powershell
pnpm exec tsx scripts/pilot-smoke.ts https://saas-asistente-pilot.fernandosanchosamata.workers.dev
```

## Datos, incidencias y recuperación

- `/health`: proceso; `/ready`: D1. El panel owner consulta últimas 100 operaciones y exporta datos del tenant sin credenciales. Exportación JSON limitada a 10.000 filas por tabla; no es un mecanismo de restauración.
- Auditoría: actor, tenant, ruta, estado, request ID y fecha. Sin cuerpos, contraseñas, tokens ni mensajes. Retención 90 días. Cada respuesta lleva `X-Request-Id`.
- Logs y trazas habilitados. Limpieza diaria 04:17 UTC: sesiones/invitaciones vencidas, buckets antiguos, idempotencia >7 días y auditoría >90 días.
- Idempotencia pendiente después de fallo: comprobar cita/cotización o consumo antes de reintentar. No borrar reclamaciones pendientes a ciegas.
- No hay alertas externas configuradas: conectar monitor a `/ready` y alertas de errores/consumo antes de incorporar clientes reales.

Backup SQL completo (contiene hashes y datos de todos los tenants; guardar fuera de Git):

```powershell
New-Item -ItemType Directory -Force backups
pnpm exec wrangler d1 export DB --remote --config wrangler.pilot.toml --output backups/pilot.sql
```

Recuperación: crear D1 nueva, importar el SQL allí, verificar conteos/aislamiento y apuntar el Worker a su UUID. No restaurar directamente encima de la base activa. D1 Time Travel es otra opción operativa; consultar su ventana disponible antes de restaurar. Código y datos se revierten por separado. [Comandos oficiales D1](https://developers.cloudflare.com/d1/wrangler-commands/).

## GitHub

[CI](./.github/workflows/check.yml) verifica tipos, tests, dependencias de producción y build en push/PR. [Deploy](./.github/workflows/deploy.yml) es manual (`workflow_dispatch`), valida antes de migrar/publicar y serializa despliegues. Configurar environment `pilot`, secretos `CLOUDFLARE_API_TOKEN` y `CLOUDFLARE_ACCOUNT_ID`; el secreto de la aplicación ya vive en Workers. Token CI con permisos Workers Scripts Edit y D1 Edit en la cuenta elegida. [Guía oficial de CI](https://developers.cloudflare.com/workers/ci-cd/external-cicd/).

No se creó repositorio GitHub ni se vinculó una cuenta/remoto. Para despliegues automáticos, configurar el workflow de deploy en push de la rama elegida después de subir el proyecto.
