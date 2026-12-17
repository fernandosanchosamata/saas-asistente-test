# SaaS asistente · MVP

## Panel React para probar el producto (23/11/2026)

Inicio público, signup/login, dashboard con pasos y estados reales de configuración, menú lateral, bandeja, simulador, asistente, servicios, agenda, integraciones, consumo y cuenta. React + TypeScript + Vite, sin Astro. [Flujos y mapa de pantallas](./docs/FLUJOS-UI.md).

Ejecutar `pnpm setup` y `pnpm dev`; abrir **http://127.0.0.1:8790**. Demo local: **admin / admin** (propietario del negocio demo, no administrador de plataforma). También puedes crear tu cuenta con el formulario; se genera un tenant automáticamente y luego puedes ingresar por correo/contraseña. `DEV_MODE=1` en el archivo local habilita la demo; nunca funciona en hosts externos. El registro normal mantiene contraseña mínima de 12 caracteres.

El punto verde de IA identifica explícitamente el modo simulado. WhatsApp permanece pendiente hasta vincular la cuenta; configuración no equivale a validación real. El panel anterior está en `/legacy` para operaciones avanzadas pendientes de trasladar. Esta interfaz no se ha publicado en el Worker remoto.

## Ampliación funcional local (19/11/2026)

El alcance vigente está en [PLAN](./PLAN.md). La descripción del piloto que sigue es histórica y no representa todas las funciones nuevas. Registro público, asistente por negocio, configuración owner, horarios editables, conversaciones persistentes, simulador con confirmación, bandeja/humano, consumo por llamada y suscripción simulada están implementados localmente. Zernio es obligatorio para la primera versión real; su validación con cuenta y credenciales continúa pendiente. No se ha publicado esta ampliación.

Ejecutar `pnpm setup` para aplicar las migraciones incrementales y después `pnpm dev`. En la página inicial, crear un negocio; conservar el identificador mostrado para volver a iniciar sesión. Añadir servicios y probar: `disponibilidad corte 2040-01-03`, `reservar corte 2040-01-03T09:00:00-05:00 nombre: Ana`, y finalmente `CONFIRMAR`. Sustituir `corte` por el ID creado. El modo mock interpreta este vocabulario acotado; la reserva se escribe realmente en D1 local. Solicitar `humano` pausa el bot y permite responder desde la bandeja.

Validación: `pnpm verify` ejecuta lint, tipos, tests y build; `pnpm test:e2e` levanta un entorno local aislado en 8792 y comprueba dos negocios desde Chromium. Instalar navegador con `pnpm exec playwright install chromium`. Ninguna prueba necesita claves externas.

Los registros nuevos tienen presupuesto real cero. Un administrador debe aprobar presupuesto antes de habilitar IA real. Para OpenAI: configurar `AI_MODE=openai`, `OPENAI_API_KEY`, modelo y tarifas administrativas `AI_INPUT_RATE`/`AI_OUTPUT_RATE` en microUSD por millón de tokens. Para Zernio: API key, secreto webhook, `PUBLIC_URL` HTTPS y autorización del número desde el panel. No confundir pruebas de contrato con conexión real. Billing mock no cobra dinero; Culqi real y email transaccional siguen pendientes.

Los comandos de despliegue del piloto no provisionan las nuevas colas. Revisar bindings y recursos antes de cualquier despliegue autorizado. La autenticación conserva sesiones y Web Crypto del piloto; Better Auth fue evaluado documentalmente pero no integrado. Retención/eliminación, ensayo de restore, cobertura adicional y endurecimiento remoto siguen en el plan.

Un Worker Hono + una D1. Tenants aislados por sesión o API key, configuración JSON versionada y filtros/FK por tenant. Dos plantillas: barbería y tienda. Usuarios/roles, invitaciones, cuotas, suscripción manual, idempotencia y auditoría. [Arquitectura y avance](./PLAN.md) · [Operación y Cloudflare](./OPERACION.md).

Piloto: **https://saas-asistente-pilot.fernandosanchosamata.workers.dev/**. Accesos de prueba en el archivo local ignorado `.secrets/pilot-access.json`; clave plataforma en `.secrets/pilot.json`. Son negocios sintéticos separados: `barberia_piloto` y `tienda_piloto`. IA simulada por defecto, sin gasto OpenRouter.

## Localhost

Node >=22.13, pnpm 12 (lockfile y scripts de build autorizados en la configuración del workspace).

```powershell
pnpm install --frozen-lockfile
Copy-Item .dev.vars.example .dev.vars
pnpm setup
pnpm dev
```

Copiar la plantilla solo si no existe el archivo local. Abrir **http://127.0.0.1:8790**. El selector conecta cada demo; los datos persisten localmente. `setup` es idempotente y no reemplaza configuraciones/precios editados.

| Acceso local | Clave demo |
|---|---|
| Barbería `barberia_001` | `demo-barber-local-key` |
| Tienda `tienda_001` | `demo-retail-local-key` |
| Administración SaaS | `demo-admin-local-key` |

Son credenciales públicas de desarrollo. Se rechazan en hosts externos o si `DEV_MODE` no es `1`. El panel no guarda claves en almacenamiento del navegador. Tenants nuevos reciben una clave aleatoria mostrada una sola vez; D1 solo guarda su hash.

Para probar login: administración SaaS → crear tenant o usar demo → invitar propietario → activar token con contraseña → iniciar sesión con tenant ID/email/contraseña. Se puede hacer todo desde la UI. Los emails funcionan como identificador; no se envían correos. Las API keys tienen permisos de propietario y son para integraciones confiables.

## Configuración

[Plantillas JSON](./src/industries/) → copia efectiva en `tenants.config_json`. Una modificación del template no sobrescribe tenants existentes. El administrador guarda el JSON completo con `expectedVersion`; una versión obsoleta devuelve 409.

- Identidad: `tenantId` debe coincidir con la fila. No se acepta un tenant operativo enviado por header/query/body.
- `features`: módulos habilitados. `tools`: subconjunto autorizado del asistente y acciones API. Desactivar un módulo exige retirar sus tools del JSON.
- Solo configuración validada con [Zod](./src/config.ts). Credenciales fuera del JSON.
- Las plantillas son defaults, no permisos inmutables por rubro; el admin puede habilitar combinaciones válidas por tenant.

La UI permite crear tenants, editar configuración, servicios/productos, consultar/reservar/cancelar citas y crear cotizaciones. Las citas usan un único recurso por tenant, intervalos de 30 minutos y horario fijo 09:00–17:00 todos los días en su zona. No hay calendario externo. Importes enteros en céntimos; cotizaciones conservan precio/nombre al crear.

## API / Postman

Importar [colección](./postman/saas-asistente.postman_collection.json). Las rutas `/api/*` aceptan Bearer o cookie de sesión; `/api/admin/*` exige la clave administrativa independiente. Con cookies, las escrituras exigen `Origin` del servidor. Roles: owner administra usuarios/claves; member opera; viewer solo consulta y cambia su contraseña.

La carpeta SaaS de Postman prueba invitación, activación, login, claves y suscripción. Completar `email` único y `password` (12+ caracteres); habilitar cookie jar. El resto conserva credenciales demo locales. Para remoto, cambiar URL, tenant y claves por los del piloto.

| Endpoint | Operación |
|---|---|
| `GET /health`, `GET /` | Salud y UI |
| `GET /api/config`, `/api/usage` | JSON efectivo y consumo propio |
| `GET /api/prices`, `/api/catalog` | Precios y productos habilitados |
| `GET/POST /api/offerings`, `DELETE /api/offerings/:id` | Listar, crear/actualizar y desactivar |
| `GET /api/availability?offeringId=corte&date=2040-01-03` | Horarios libres |
| `GET/POST /api/appointments`, `DELETE /api/appointments/:id` | Listar, reservar y cancelar |
| `GET/POST /api/quotations`, `GET /api/quotations/:id` | Cotizar con precios del servidor |
| `POST /api/chat` | Prueba del asistente; sin canales externos |
| `GET/POST /api/admin/tenants` | Listar/crear tenants |
| `PUT /api/admin/tenants/:id/config` | JSON + `expectedVersion` |
| `PATCH /api/admin/tenants/:id/status` | Activar/suspender |
| `POST /auth/login`, `/auth/activate`, `/auth/logout` | Sesión, activación/recuperación y salida |
| `GET /api/me`, `POST /api/password` | Identidad/plan y cambio de contraseña |
| `GET/POST /api/manage/users`, `PATCH /api/manage/users/:id` | Invitar y activar/desactivar usuarios |
| `GET/POST /api/manage/keys`, `DELETE /api/manage/keys/:id` | Crear/revocar API keys |
| `GET /api/manage/audit`, `/api/manage/export` | Auditoría y exportación JSON |
| `POST /api/admin/tenants/:id/users` | Primer propietario o invitación administrada |
| `POST /api/admin/tenants/:id/users/:user/reset` | Recuperación administrada; revoca sesiones |
| `PUT /api/admin/tenants/:id/subscription` | Plan y estado manuales |
| `GET /ready` | Disponibilidad de D1 |

Ejemplo chat/tool:

```json
{"message":"Ver precios","action":{"tool":"getPrices","args":{}}}
```

Acciones con escritura requieren `confirm:true` en el chat. Los POST de reserva/cotización son confirmaciones explícitas por definición. No se infiere una reserva/cotización desde lenguaje libre. Enviar `Idempotency-Key` en POST de citas/cotizaciones/chat y conservarla al reintentar. Retención: 7 días; distinta entrada con la misma clave devuelve 409. Un crash/5xx conserva la operación pendiente: revisar registros antes de crear otra clave. La UI envía estas claves y evita envíos simultáneos.

## IA

`AI_MODE=mock`: pruebas deterministas, sin gasto ni llamadas externas; incluye precios reales de la D1 del tenant. No pretende comprender lenguaje libre.

Opcional: `AI_MODE=openrouter` y `OPENROUTER_API_KEY` en el archivo local. Modelo acotado `openai/gpt-4.1-mini`; respuestas de hasta 256 tokens. Recibe solo contexto del tenant; la generación es informativa, sin ejecutar herramientas solicitadas por el modelo. Las acciones se invocan explícitamente mediante API/chat.

El presupuesto reserva USD 0.01 por petición real con UPDATE atómico por tenant/mes UTC. Éxito liquida el costo reportado, si existe; sin costo reportado o ante timeout/5xx se conserva una estimación conservadora. Rechazo 4xx devuelve la reserva. Un crash puede dejar una reserva retenida: se prefiere bloquear gasto adicional. No es facturación ni un límite impuesto en la cuenta del proveedor; los modos mock/tool no consumen IA.

## Verificación

```powershell
pnpm typecheck
pnpm test
pnpm build
```

Las pruebas HTTP utilizan la aplicación real y D1 en Miniflare; incluyen colisiones concurrentes y acceso cruzado. No requieren cuentas ni claves externas.

## Alcance

Sin WhatsApp, archivos, RAG, checkout, emails automáticos, MFA ni conversaciones persistentes. No hay registro público: alta administrada durante el piloto. Las credenciales representan operadores, no clientes finales. [wrangler.toml](./wrangler.toml) usa D1 local; [wrangler.pilot.toml](./wrangler.pilot.toml) usa recursos remotos separados. IA simulada por defecto en ambos entornos.

Base derivada de Forja/gradIA; simplificada para validar arquitectura. [MIT y atribución original](./LICENSE). No se heredó historial Git ni se copiaron secretos o datos de Cloudflare.
