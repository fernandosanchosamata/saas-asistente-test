# Plan del SaaS funcional — primera versión

19/11/2026. Sustituye el alcance reducido del piloto. Su [histórico](./docs/PILOTO-HISTORICO.md) conserva resultados previos; no acredita este MVP. El usuario autoriza implementar todas las fases usando mocks donde falten proveedores. Zernio obligatorio; Meta directo posterior. No se autorizan compras ni despliegues productivos.

## Visión y prioridades

Plataforma compartida para pequeños negocios: un asistente configurable por tenant atiende WhatsApp y ejecuta capacidades autorizadas. Sin código ni despliegue por negocio. Validar con 2–3 tenants; demostrar barbería y odontología; conservar tienda como regresión. Odontología solo información y agenda, sin historia clínica ni diagnóstico.

P0: registro/login, onboarding, asistente separado, configuración, catálogo, horarios, conversaciones persistentes, IA con herramientas, confirmación, simulador, bandeja/humano, consumo y límites, suscripción mock, panel y adaptadores Zernio/OpenAI. P1: Culqi real, email, alertas externas, robustez comercial y revisión de privacidad. P2: Meta directo, RAG, R2/archivos, audio, CRM, múltiples recursos y MFA/SSO. React + TypeScript + Vite por decisión del usuario; sin Astro.

Hito A: SaaS completo local sin claves externas. Hito B: WhatsApp Zernio y LLM reales validados con credenciales. No declarar B mediante mocks. El SaaS administra claves; el negocio autoriza su WhatsApp. Cobros/email pueden ser mock claramente identificados. Un recurso de agenda por negocio; intervalos de 30 minutos. S/99 es solo ejemplo, no tarifa aprobada.

## Gestión de consentimientos — ampliación P0

Incluir Opt-in / Opt-out en la primera versión con Zernio. Estado: **pendiente de implementación**. [RF-21](./docs/REQUISITOS.md#gestión-de-consentimientos--rf-21--p0-pendiente) define aceptación, evidencia por contacto/canal/finalidad, baja, control de outbox/reintentos, UI y pruebas. No inferir autorización de marketing a partir de mensajes entrantes ni de contactos migrados. Implementar y validar antes de aceptación real de la V1.

## Inventario

Base existente: Hono/Worker/D1/TypeScript estricto; sesiones, usuarios/roles, API keys, invitaciones, configuración versionada, catálogo, citas, cotizaciones, cuotas, auditoría, idempotencia y presupuesto agregado. Antes de ampliar: 53 tests y typecheck aprobados. Chat mock/OpenRouter informativo sin historial ni herramientas solicitadas por modelo. Alta manual. Reutilizar código probado; no modificar migración inicial aplicada.

## Arquitectura y ADRs

```mermaid
flowchart TD
 UI[Panel y simulador] --> H[Worker Hono fetch]
 Z[Zernio] --> W[Webhook firmado]
 W --> I[D1 inbox durable]
 I --> Q[Queue: IDs]
 Q --> C[Worker queue consumer]
 H --> S[Servicios compartidos]
 C --> S
 S --> O[Orquestación y capabilities]
 O --> AI[Mock / OpenAI]
 O --> D[(D1 multitenant)]
 O --> OUT[Outbox]
 OUT --> Z
 CR[Cron: recuperar y limpiar] --> D
```

| ADR | Decisión y consecuencia |
|---|---|
| 001 | Monolito modular: un Worker fetch/queue/scheduled y D1; sin microservicios |
| 002 | assistants separado, tenant_id UNIQUE; configuración efectiva JSON versionada única, sin copias editables divergentes |
| 003 | Capabilities tipadas en código; backend autoriza cada tool call; sin scripts arbitrarios del tenant |
| 004 | Zernio P0, simulador comparte dominio, Meta directo P2 |
| 005 | Inbox/outbox durable, idempotencia y leases con fencing; no prometer exactly-once externo |
| 006 | Actualizado por decisión del usuario: React + TypeScript + Vite, sin Astro; navegación y recorridos de producto conservando API/D1. Panel anterior temporalmente en `/legacy` para funciones avanzadas |
| 007 | Identidad tenant-scoped actual; memberships globales innecesarios. Evaluar auth mantenida antes de ampliar |
| 008 | Secretos de plataforma; mapping externo verificado por servidor; perfil/cuenta por negocio |

Módulos: identidad, tenant/asistente, catálogo/agenda, capacidades, conversaciones, IA/consumo, canales y billing. Adaptadores no deciden permisos. Persistir inbox antes de notificar Queue; cron recupera el hueco entre ambas operaciones. Consumidor recarga tenant, conexión, plan y permisos. Orden por secuencia interna; lease durable por conversación, vencimiento y fencing. Outbox única por entrada; timeout ambiguo marca uncertain, sin reenvío ciego. Las reservas conservan protección atómica.

Local Wrangler/Miniflare con D1/Queue y proveedores mock. Remoto con bindings/secretos exclusivos. Workers escalan horizontalmente; D1 compartida limita escritura. Índices/paginación/retención antes de dividir bases; R2/DO no necesarios inicialmente.

## Modelo de datos y migraciones

TEXT para UUID/JSON/fechas UTC; INTEGER para booleanos, céntimos, microUSD y epochs. Tablas operativas con tenant_id, PK/FK compuestas e índices tenant+fecha. Tenant confiable desde sesión, clave o mapping de cuenta firmada; nunca body/query/modelo. Configuración en tenants.config_json sigue siendo fuente única, incluyendo assistant/features/tools. assistants separado contiene identidad/ciclo de vida y relación uno-a-uno.

```mermaid
erDiagram
 tenants ||--|| assistants : tiene
 tenants ||--o{ users : autoriza
 tenants ||--o{ channel_connections : conecta
 channel_connections ||--o{ contacts : identifica
 contacts ||--o{ conversations : inicia
 assistants ||--o{ conversations : atiende
 conversations ||--o{ messages : conserva
 messages ||--o{ ai_calls : mide
 messages ||--o| outbound_messages : responde
 tenants ||--o{ business_hours : abre
 tenants ||--o{ offerings : ofrece
 offerings ||--o{ appointments : reserva
 tenants ||--|| subscriptions : contrata
 subscriptions ||--o{ payment_events : cambia
 channel_connections ||--o{ webhook_events : recibe
```

| Tabla | Columnas/restricciones incrementales |
|---|---|
| assistants | tenant_id PK/FK, id UNIQUE, active, created_at; backfill y creación con tenant |
| business_hours | tenant+weekday PK, start/end minutos; CHECK 0..1440/start<end/múltiplos30; ausencia=cerrado |
| channel_connections | tenant+id PK, provider, profile_id, account_id UNIQUE por proveedor, active/fechas; una Zernio activa por tenant |
| channel_setup | intento opaco de un uso, tenant/user/profile esperado/expiración, si requiere callback |
| contacts | tenant+id PK, connection_id FK compuesta, external_id/name/fecha; UNIQUE tenant+connection+external_id |
| conversations | tenant+id PK, assistant/contact/connection/external_id, mode bot/human, sequence, lease_owner/until/fence, fechas |
| messages | tenant+id PK, conversation FK compuesta, direction/body/status/sequence/provider_id/fecha; UNIQUE conversación+sequence y dedupe externo |
| confirmations | propuesta tool/args, conversación, token/expiración, estado consumido/resultado; replay seguro |
| webhook_events | provider+event_id PK, tenant/conexión, payload normalizado mínimo, status/attempts/next_attempt_at/fechas |
| outbound_messages | tenant+id PK, conversación/inbound_id UNIQUE por tenant, body/status/attempts/provider_id/fechas |
| ai_calls | tenant+id PK, message_id, provider/model, tokens entrada/salida, tarifas snapshot, reserva/costo/estado/fechas/request_id |
| subscriptions | ampliar existente: provider, period_start/end, cancel_at_period_end y provider_id; trial finito/active/past_due/suspended/canceled |
| payment_events | provider+event_id PK, tenant, tipo/importe/moneda/periodo/estado/fecha; sin PAN/CVV |

Conservar tenants/users/sessions/invitations/api_keys/offerings/appointments/quotations/ai_usage/idempotency/audit/rate_buckets. UNIQUE(tenant,email normalizado), FK compuestas y snapshot de precios existentes. No crear tablas de capacidades/plantillas innecesarias. Índices nuevos: mensajes tenant+conversación+sequence; conversaciones tenant+updated; eventos/outbox status+next_attempt; ai_calls tenant+fecha.

Migraciones incrementales 0002 entidades/horarios, 0003 conversaciones/canales y 0004 uso/billing o equivalentes documentados. Backfill de asistente/horario 09–17; conservar datos. Probar base vacía y upgrade desde 0001 con datos. Actualizar snapshot src/schema.sql y seed idempotente sin sobrescribir ediciones. Backup antes de migración remota autorizada.

Retención propuesta, no plazo legal: mensajes/contactos inactivos 30 días; payloads webhook 7; tombstones dedupe 60; auditoría 90; consumo agregado 12 meses. Sesiones/invitaciones al expirar. No borrar trabajo pendiente ni claves que permitan duplicación. Exportación/eliminación tenant-scoped y paginación.

## Capabilities y orquestación

Registro con id/description/schema entrada y salida/feature/permisos/handler/errores. Publicar al LLM tools habilitadas y revalidar antes de cada ejecución. Errores tipados: invalid_input, forbidden, not_found, conflict, budget_exhausted, provider_unavailable.

| Tool | Entrada → salida | Regla |
|---|---|---|
| getPrices/getCatalog | vacío → catálogo/céntimos/moneda | Solo negocio propio, feature activa |
| getAvailability | offeringId/date → slots UTC/zona | Futuro, servicio propio y horario configurado |
| createAppointment | offeringId/customer/startAt → reserva | Confirmación cliente persistida, idempotencia y disponibilidad |
| createQuotation | customer/items → cotización | Precio servidor y snapshot, confirmación |
| handoff | motivo → modo human | Pausar bot, responder/reanudar desde bandeja |

FAQ por instrucciones/datos; captureLead P1 si hace falta. Últimos 20 mensajes y tamaño total acotado; máximo 3 llamadas LLM/5 herramientas por entrada; 512 tokens salida/llamada; timeout 15 s y total 60 s. Modelos no otorgan consentimiento con confirm:true. Mostrar resumen de acción y exigir mensaje siguiente explícito ligado a propuesta persistida; expira/se invalida al cambiar datos, consumo atómico y replay con mismo resultado. Mock determinista entiende diálogos documentados, sin prometer comprensión general. No herramientas de navegación/ejecución de código.

## Requisitos verificables

| RF | Prioridad/dependencias | Aceptación |
|---|---|---|
| 01 Registro/login | P0 datos/auth | Owner/tenant/asistente/trial sin clave admin; fallo sin huérfanos |
| 02 Tenant | P0 01 | Owner edita solo su negocio; aislamiento negativo probado |
| 03 Configuración | P0 02 | Nombre/rubro/instrucciones/zona y versión validados |
| 04 Asistente | P0 datos | Entidad única activa en negocios nuevos/previos |
| 05 Tools | P0 03 | Desactivar capacidad bloquea API y conversación |
| 06 Catálogo/horario | P0 02 | CRUD UI y reservas simultáneas sin colisión |
| 07 Zernio | P0-B canal | Mensaje firmado real recibe respuesta real al mismo negocio |
| 08 Resolución | P0 07 | Cuenta verificada resuelve un tenant; desconocida no usa IA |
| 09 Conversación IA | P0 mensajes | Historial multi-turno, tool calls y límites de bucle |
| 10 Acciones | P0 05/09 | Confirmación crea cita real; replay no duplica |
| 11 Historial | P0 mensajes | Bandeja paginada propia persiste tras recargar |
| 12 Humano | P0 11 | Pausa bot, operador responde y reanuda |
| 13 Consumo | P0 IA | Tokens/modelo/costo/estado por llamada |
| 14 Presupuesto | P0 13 | Reserva previa concurrente, alertas 80/100% |
| 15 Suscripción | P0 mock/P1 Culqi | Contratar/renovar/fallar/cancelar con reloj controlado y eventos únicos |
| 16 Panel | P0 APIs | Onboarding/catálogo/horario/chat/bandeja/uso/plan con mock visible |
| 17 Recuperación | P0 queue | Caídas no repiten herramientas; inciertos visibles |
| 18 Local | P0 mocks | Setup limpio y dos tenants E2E sin claves/red externa |
| 19 OpenAI | P0-B IA | Adaptador configurable y contrato probado; prueba real identificada aparte |
| 20 Privacidad | P0 datos | Exportación/retención/eliminación propias sin secretos |

RNF: objetivos iniciales, no SLA: 2 tenants y 10 conversaciones concurrentes; p95 API <500 ms sin proveedor; webhook p95 <1 s y dentro de 5 s; mock <2 s; respuesta real <30 s sujeta a proveedor. Medir entorno/resultados, no inferir de unit tests. Recuperación propuesta RPO24h/RTO4h pendiente de ensayo.

Seguridad: cookies HttpOnly/Secure/SameSite, CSRF/Origin para sesión, firma para webhook, rate limit IP/tenant/conversación, tamaños acotados, render seguro XSS. Trial remoto sin gasto real hasta verificación/activación; tokens de email mock solo en local. Evaluar [Better Auth/D1](https://better-auth.com/docs/adapters/other-relational-databases) y compatibilidad de hashes; conservar auth actual solo registrando desvío explícito, sin nueva criptografía casera. HMAC sobre bytes originales, dedupe durable; callback de un uso ligado a sesión y corroboración profile/account por API servidor. Query string no prueba propiedad. Instrucciones/catalogo/mensajes no cambian permisos del backend.

Presupuesto solo admin/plan; owner no lo aumenta mediante JSON. Reserva máxima por llamada antes del fetch, incluyendo todas las iteraciones. Costo microUSD = ceil((inputTokens*inputRate+outputTokens*outputRate)/1e6), tarifas por millón con snapshot. Falta usage: estimación conservadora, nunca cero por defecto. Timeout/crash ambiguo conserva reserva hasta conciliación. Mock etiqueta consumo simulado y usa el mismo control. Alertas 80/100% en panel. Costos IA, WhatsApp/Zernio, Cloudflare y pagos separados, sin inventar precios externos. Suscripción mensual fija sin cargos extra; trial finito, periodo activo, past_due solo lectura; suspended/canceled bloquean operaciones, preservando acceso restringido a recuperación/exportación/billing.

Logs solo IDs/códigos/latencias, sin teléfonos, prompts o cuerpos. Backoff para fallos conocidos reintentables; incertidumbre requiere conciliación. Backup/restore en base nueva; runbook Queue/DLQ/secretos. Privacidad Perú: responsable/encargado, finalidad/aviso/base aplicable, proveedores/transferencias, derechos, retención e incidentes antes de clientes reales; revisión legal de aplicabilidad, no certificación desde código. [ANPD DS016-2024-JUS](https://www.gob.pe/institucion/anpd/normas-legales/6554453-n-016-2024-jus).

## Integraciones y restricciones verificadas documentalmente

Consulta 19/11/2026; no equivale a prueba con cuenta. [Zernio conexión](https://docs.zernio.com/platforms/whatsapp/connect): perfil/cuenta y autorización Embedded Signup; propietario autoriza su número, sin compras automáticas. [Webhooks](https://docs.zernio.com/webhooks): X-Zernio-Signature HMAC-SHA256 body original; event ID y respuesta 2xx en 5 s. Persistir antes de aceptar, no esperar IA. Ruta nuestra POST /webhooks/zernio. [Inbox](https://docs.zernio.com/webhooks/inbox) documenta message.received. [Envío](https://docs.zernio.com/messages/send-inbox-message): Idempotency-Key para éxitos durante 24h; fallos ambiguos necesitan conciliación; fuera de ventana WhatsApp 24h requiere plantilla aprobada. MVP responde a entradas, sin inventar plantillas. Validar payload/permisos/plan/fixtures en cuenta real.

IA: mock y OpenAI directo, conservar OpenRouter si compatible. generate(messages,tools,bounds) devuelve texto/tool_calls/usage/model/requestId. [Function calling](https://developers.openai.com/api/docs/guides/function-calling): modelo solicita, backend ejecuta. Claves de plataforma, modelos/tarifas administrativos. Validar usage real al conectar.

Pagos: mock obligatorio. [Culqi](https://docs.culqi.com/es/documentacion/pagos-online/recurrencia/suscripciones/suscripciones/) publica planes, tarjeta tokenizada y suscripción/eventos asíncronos. Real P1 pendiente de credenciales/contrato de autenticidad; no inventar firma de webhook ni realizar cobros.

Cloudflare: [D1](https://developers.cloudflare.com/d1/platform/limits/) 500MB Free/10GB Paid y escritura serial por base; [Queues](https://developers.cloudflare.com/queues/platform/limits/) 128KB, transportar IDs; [entrega al menos una vez](https://developers.cloudflare.com/queues/reference/delivery-guarantees/) exige dedupe. [Local Queue](https://developers.cloudflare.com/queues/configuration/local-development/) soportada, concurrencia consumer no reproduce producción. [Workers CPU](https://developers.cloudflare.com/workers/platform/limits/) Free HTTP10ms, distinto de espera de red; medir auth antes de prometer plan Free.

## Flujos E2E

```mermaid
sequenceDiagram
 actor Owner
 participant UI
 participant API
 participant DB as D1
 participant Z as Zernio
 Owner->>UI: Registrar negocio/contraseña
 UI->>API: Registro
 API->>DB: Owner/tenant/asistente/trial/defaults atómicos
 API-->>UI: Sesión/onboarding
 Owner->>UI: Instrucciones/servicios/horario
 UI->>API: Guardar con versión
 API->>DB: Autorizar y persistir
 Owner->>API: Conectar WhatsApp
 API->>DB: Intento opaco de un uso
 API->>Z: URL autorización
 Z-->>Owner: Autorizar número
 Z->>API: Callback
 API->>Z: Corroborar pertenencia cuenta/perfil
 API->>DB: Mapping único
```

```mermaid
sequenceDiagram
 actor Cliente
 participant Z as Zernio o simulador
 participant W as Webhook
 participant DB as D1
 participant Q as Queue
 participant O as Orquestador
 participant L as LLM o mock
 Cliente->>Z: Consultar disponibilidad
 Z->>W: Evento firmado
 W->>W: Firma y cuenta
 W->>DB: Inbox único
 W->>Q: ID de trabajo
 W-->>Z: Aceptación durable
 Q->>O: Procesar
 O->>DB: Lease/historial/presupuesto
 O->>L: Tools permitidas
 L-->>O: getAvailability
 O->>DB: Consulta autorizada
 O->>L: Resultado
 L-->>O: Propuesta
 O->>DB: Consumo/mensajes/confirmación/outbox
 O->>Z: Respuesta con clave estable
 Z-->>Cliente: Propuesta
 Cliente->>Z: Confirmar
 Z->>W: Nueva entrada
 W->>DB: Persistir/dedupe
 Q->>O: Procesar
 O->>DB: Consumir propuesta y reservar
 O->>Z: Confirmación real
```

```mermaid
sequenceDiagram
 actor Owner
 participant B as Billing mock
 participant DB as D1
 participant Cron
 Owner->>B: Contratar
 B->>DB: Evento único y periodo
 Cron->>B: Renovar
 B->>DB: Éxito/fallo idempotente
 Owner->>B: Cancelar al fin del periodo
 B->>DB: Marcar cancelación
 Cron->>DB: Finalizar al vencer
```

Fallos: firma inválida no usa IA; replay no repite; cron recupera inbox sin queue; lease vencido permite retomar con fencing; timeout envío queda uncertain. Clínica y barbería con mismo contacto externo e IDs similares prueban aislamiento de mensajes/citas/consumo.

## Estructura y comandos

Conservar src/index.ts y módulos existentes; añadir servicios assistants/conversations/capabilities/channels/ai/billing/queue según necesidad. test/ integración/contratos y navegador; migrations/ cambios; scripts/ seeds/smoke; docs/ histórico/evidencias. No mover por estética.

Comandos existentes: pnpm install --frozen-lockfile; copiar .dev.vars.example solo si no existe .dev.vars; pnpm setup; pnpm dev (127.0.0.1:8790); pnpm typecheck; pnpm test; pnpm build. Añadir lint/test:e2e/verify cuando existan. Modos AI_MODE mock/openai/openrouter, CHANNEL_MODE mock/zernio y BILLING_MODE mock/manual. Secrets OPENAI_API_KEY/ZERNIO_API_KEY/ZERNIO_WEBHOOK_SECRET/ADMIN_API_KEY; nunca frontend/fixtures. Simulación solo local o prueba explícita protegida. Webhook sin secreto deshabilitado. Callback/base URL permitidos configurados, sin hosts arbitrarios.

## Fases y definición de terminado

| Fase | Tareas/archivos | Dependencias | Comandos, pruebas y aceptación |
|---|---|---|---|
| 0 | PLAN/README/histórico: arquitectura, ADR/modelo/RF/RNF/flujos | Inspección | Revisión de coherencia y alcance, sin checks ficticios |
| 1 | package/config/workflows: entorno/fixtures/scripts lint/E2E | 0 | install/typecheck/test/build; base intacta |
| 2 | migrations/schema/seed/tests: asistentes/horarios/conversaciones/canales/confirmación/uso/billing | 1 | setup/test, D1 limpia y upgrade0001, FK cruzadas y seed repetible |
| 3 | accounts/auth/passwords/UI/tests: registro atómico/onboarding, evaluar biblioteca | 2 | test/typecheck: duplicados/CSRF/fallo parcial; dos owners sin clave admin |
| 4 | config/modules/industries/UI/tests: whitelist owner, odontología, horarios/tools | 3 | test/typecheck: módulos/versiones/IDs ajenos/concurrencia |
| 5 | chat/conversations/ai: contexto/tools/mock/OpenAI, confirmación/consumo/leases/outbox | 4 | test/typecheck: diálogo, injection, timeout, replay y concurrencia |
| 6 | UI/endpoints/E2E: onboarding, simulador, bandeja/humano/estados | 5 | test:e2e: registro→configurar→chat→confirmar→cita→recargar; Hito A |
| 7 | operations/billing/UI/cron: tarifas/tokens, trial/renovar/fallar/cancelar/alertas | 5 | test con reloj: mes, periodos, eventos duplicados y presupuesto concurrente |
| 8 | channels/queue/wrangler/test: Zernio/firma/mapping/queue/recovery/DLQ/contratos | 5/7 | test/build: firma/callback inválidos, cuenta ajena, fallo cola/envío; real solo con credenciales |
| 9 | README/OPERACION/tests/workflows: calidad/retención/exportación/restore/runbook | 1–8 | verify/E2E/setup limpio, matriz negativa y pendientes externos honestos |

El checklist por funcionalidad, API, UI, evidencia y dependencias manuales se mantiene en [AVANCE.md](./AVANCE.md). La lista anterior por fases se retir? de esta secci?n porque mezclaba entregas parciales y aceptaci?n de producci?n. Las fases y sus objetivos siguen definidos en la tabla anterior.

Definition of Done: tipos/lint/build y migraciones pasan; dos negocios registrados desde UI con asistente único; configuración/servicios/horarios/tools independientes; diálogo multi-turno confirma y crea reserva real; historial/humano/consumo/presupuesto aislados; ciclo billing mock; firma/callback/IDOR/CSRF/XSS/plan/budget/concurrencia con tests negativos; replay sin duplicar escrituras; inciertos recuperables; E2E sin claves; exportación/retención/restore y pasos desde cero. Preparado Cloudflare sin secretos ni deploy inferido. Hito B requiere prueba real de Zernio/LLM.

## Evidencias y bloqueos

### Pausa solicitada por el usuario — 19/11/2026

Trabajo pausado explícitamente; reanudar desde este punto, sin reiniciar el proyecto. Solo F0 se marca terminada: las demás tienen implementación parcial pendiente de validación final.

Implementado en esta sesión:
- Migración incremental `0002_saas.sql` y snapshot: asistentes separados, horarios, canales/contactos/conversaciones/mensajes, confirmaciones, inbox/outbox, llamadas IA y periodos/eventos de suscripción. Migración aplicada exitosamente a D1 **local**, conservando el piloto local. Seed incorpora odontología.
- Registro owner/tenant/asistente/trial/sesión; presupuesto inicial cero para evitar gasto real de altas públicas. Configuración owner versionada, presupuesto controlado por plataforma y horarios editables.
- Conversaciones persistentes, simulador, mock con propuestas/CONFIRMAR, reserva/cotización con ID estable, pausa/humano/reanudación, historial, exportación y detalle de consumo.
- Adaptador OpenAI/OpenRouter con tools, límites y registro tokens/costo/reserva; suscripción mock con activar/renovar/fallar/cancelar y reloj controlable.
- Adaptador HTTP Zernio, firma webhook, mapping tenant, dedupe, inbox/Queue/outbox, estados inciertos y recuperación. Onboarding de conexión y reconciliación por owner implementados pero contratos completos y validación real aún pendientes.
- Panel ampliado con registro, configuración, horario, simulador, bandeja/humano, consumo/billing y conexión Zernio.
- Playwright/E2E y ESLint incorporados. Biome se descartó por fallo al ejecutar su binario en Windows; ESLint ya instalado, todavía no ejecutado.

Evidencia real al pausar:
- `pnpm test`: **66/66 tests**, 5 archivos, aprobados tras corregir escape JS del panel y fecha de prueba.
- `pnpm typecheck`: aprobado.
- `pnpm build`: dry run aprobado con binding Queue; ningún deploy remoto.
- `pnpm setup`: migración local y seed aprobados.
- `pnpm test:e2e`: **falló** al esperar el registro en navegador. La respuesta del Worker era texto que empezaba por `Your worke...`, no JSON; contexto en `test-results/`. Una petición manual posterior al mismo endpoint devolvió **201**. Investigar arranque/transitoriedad del Worker y capturar respuesta completa/errores de página antes de modificar auth.
- Chromium instalado para Playwright. Servidor de prueba iniciado por esta sesión detenido al pausar.

Orden concreto para retomar:
1. Revisar cambios actuales; no existe repositorio `.git` en esta carpeta. No hay commits.
2. Ejecutar `pnpm lint` (ESLint sustituyó Biome) y corregir configuración si hace falta; verificar que el lockfile siga consistente.
3. Repetir `pnpm test:e2e`; capturar status/body de `/auth/register` si vuelve a fallar. El test usa puerto 8792 y estado aislado `.wrangler/e2e`; su servidor aplica migraciones, arranca Wrangler y debe cerrarse al terminar.
4. Completar pruebas de upgrade/backfill, confirmación concurrente, tools reales/malformadas, presupuesto concurrente del nuevo adaptador y contratos de onboarding/envío Zernio. No confundir los 66 tests con cobertura completa del nuevo plan.
5. Completar retención/eliminación, restore/backup local y runbooks; actualizar README/OPERACION y CI, aún describen el piloto anterior.
6. Revisar riesgos detectados: registro con email duplicado concurrente necesita restricción/claim atómico; paginación de bandeja con timestamps iguales; preservar dedupe tras eliminación; usar fecha original Zernio para ventana 24h; reconciliar estados inciertos también en mensajes de UI; actualizar tipos generados/bindings y configuración remota de Queue sin crear recursos ni desplegar sin autorización.
7. Documentar decisión de identidad mantenida (Better Auth evaluado documentalmente, no integrado; implementación conserva auth Web Crypto del piloto) y diferencias pendientes frente al adjunto.
8. Ejecutar verificación completa y E2E, medir límites locales y actualizar checks por evidencia. Credenciales Zernio/LLM no verificadas; Hito B permanece pendiente.

Archivos principales nuevos: `src/ai.ts`, `src/billing.ts`, `src/channels.ts`, `src/conversations.ts`, `src/saas.ts`, `src/schedules.ts`, migración, `test/saas.test.ts`, `e2e/saas.spec.ts`, `playwright.config.ts`, `scripts/e2e-server.ts`, `eslint.config.js`. También modificados accounts/config/index/modules/operations/types/ui/schema, seed, ejemplo de variables, Wrangler local, package/lockfile y test de artefactos.

Continuar implementación sin detener cadenas independientes por credenciales. Pendientes externos iniciales: cuenta/key/secreto webhook/número/perfil Zernio y callback público; key LLM/modelo/tarifas; permisos Cloudflare para pruebas externas; email/alertas/Culqi P1; revisión privacidad. No marcar validación real con mocks. Registrar aquí comandos/resultados/desvíos de cada fase.

### Reanudación — 19/11/2026

- Corregido script lint obsoleto y nombre de regla ESLint; lint aprobado.
- Corregida pérdida de acciones en el panel: se encolan en lugar de ignorarse cuando otra acción sigue ejecutándose.
- E2E Chromium aprobado: dos negocios se registran/configuran, reservan mediante confirmación, recargan historial y rechazan acceso cruzado.
- Añadida migración 0003_registration con claim único de email para registro concurrente (falta traducir conflicto de constraint a respuesta 409 y test concurrente específico).
- Corregida ventana WhatsApp para usar sentAt original, sin aceptar fechas futuras; reconciliación actualiza estado de mensaje además de outbox.
- README ampliado con recorrido local, comandos y límites reales. Sin despliegue remoto.
- pnpm verify aprobado: lint, tipos, 66 tests y dry build. Después del último ajuste de ventana/reconciliación también typecheck aprobado; E2E repetido para verificar la nueva migración.
- Continúan pendientes retención/eliminación, restore, pruebas adicionales y endurecimiento/validación real indicados en el punto de pausa. No declarar todas las fases terminadas.

### Implementación adicional — 19/11/2026

Añadido src/privacy.ts: redacción owner de texto/historial/outbox/propuestas y nombre visible, protección de trabajo pendiente y limpieza programada por inactividad. Conserva comprobantes e identificadores para impedir replay; no es eliminación integral de PII. Añadido test de actualización de D1 desde 0001 con datos, backfill, redacción y dedupe. Runbook en docs/OPERACION-V1.md.

Validación: 67 tests aprobados (6 archivos), lint y typecheck aprobados; dry build aprobado. E2E de dos tenants se repite al cierre. No se publicaron cambios ni se realizaron cargos.

Estado honesto: recorrido local funcional implementado; fases con tareas aún incompletas no se marcan terminadas. Pendientes concretos: eliminación integral de identificadores/datos relacionados; ensayo real de backup/restore; migración de auth mantenida; completar contratos y casos negativos de onboarding Zernio; pruebas adicionales de concurrencia/fencing; paginación sin perder empates; provisión y configuración remota Queue/DLQ; email/Culqi/alertas P1; validación real Zernio/LLM y carga/privacidad con cuenta habilitada. Este registro no sustituye esas tareas ni acredita producción completa.

Cierre de verificación: E2E Chromium aprobado tras aislar base por ejecución. El 429 anterior provenía de buckets persistidos entre pruebas, no de un fallo de registro funcional. Se mantiene rate limiting en la aplicación. 67 tests/tipos/lint/build aprobados; no afirmar terminación de pendientes listados arriba.

### Recuperación y eliminación — 19/11/2026

Resuelto: restauración local real mediante scripts/check-restore.ts (exportar/importar en estado nuevo, conteos y foreign_key_check aprobados); eliminación integral del tenant mediante DELETE /api/manage/business con confirmación del ID, rechazo de procesamiento/envíos inciertos y tombstones SHA256 de eventos durante 60 días; migración 0004 aplicada localmente y snapshot actualizado. Test de migraciones comprueba eliminación sin contactos/mensajes residuales. Proveedores externos y backups siguen su ciclo separado.

También resuelto: conflicto de registro concurrente devuelve 409; cursor de bandeja admite beforeId para timestamps iguales; CI ejecuta lint y E2E; test-results/playwright-report ignorados; ejemplo remoto con Queue/DLQ sin provisionar ni desplegar. Ver docs/OPERACION-V1.md para procedimientos. Restauración comprobada con 3 tenants, 5 offerings y 1 cita. Último E2E aprobado.

Pendientes que no deben ocultarse: adoptar o acordar excepción de biblioteca de autenticación mantenida; ampliar pruebas de fencing/callback Zernio; interfaz de borrado integral y paginación avanzada; medición de CPU/carga y alertas externas; credenciales y prueba real Zernio/LLM; Culqi/email P1. Las instrucciones anteriores que decían que restore y eliminación integral faltaban quedan reemplazadas por esta evidencia.

Verificación posterior: 69/69 tests aprobados, typecheck y lint aprobados. E2E de dos negocios y build dry-run aprobados durante esta reanudación. Ningún deploy remoto. No marcar pruebas reales de proveedor como completas.

### Acceso restablecido — 19/11/2026

El error de runtime ownership ya no se reproduce: lectura, edición y ejecución disponibles. Añadido test de onboarding Zernio: tenant/actor ligado a state, perfil ajeno rechazado, cuenta verificada y callback consumido una vez. pnpm verify aprobado con 70 tests, lint, typecheck y build. F1/F2/F6 marcadas completas por evidencia, sin extender esa marca al resto de tareas. Credenciales solo bloquean validación real, no desarrollo local.

### Interfaz y consumidores concurrentes — 19/11/2026

Implementado: interfaz owner de eliminación de contenido/negocio con confirmación explícita; botones para paginar conversaciones con timestamp+ID y mensajes con secuencia; prueba de lease activo y fencing de consumidor obsoleto que no publica outbox ni libera el lease de reemplazo. Suite con 71 tests aprobados, lint/typecheck aprobados y build seco aprobado. No confundir esta evidencia con validación real de Zernio/LLM.

Actualización de pendientes: las tareas anteriores de interfaz de borrado/paginación y prueba básica de fencing quedan resueltas. Continúan identidad mantenida, métricas de carga/CPU y aceptación remota; email/Culqi/alertas externas conservan prioridad P1. La decisión de conservar Web Crypto no acredita integración de Better Auth. El usuario autorizó avanzar sin confirmaciones rutinarias; no esperar otro mensaje para las tareas locales pendientes.

### Carga local reproducible — 19/11/2026

Añadido scripts/check-load.ts: D1 efímera aislada, dos tenants, diez conversaciones simultáneas, sin proveedor externo. Resultado medido: 10/10 HTTP200, cero respuestas cruzadas, wall 7359ms, p95 7355ms; NO cumple objetivo inicial mock p95<2000ms. Host Node CPU 4421ms, NO representa CPU facturable de Cloudflare. Reporte local ignorado .wrangler/load-report.json. La prueba mide aplicación invocada desde Node con D1 Miniflare por puente; no permite concluir latencia de producción ni elegibilidad Free. Procedimiento documentado en docs/OPERACION-V1.md.

Pendiente rendimiento: perfilar y optimizar viajes D1 y repetir mediciones; la aceptación de CPU remota sigue requiriendo entorno autorizado. No ocultar el resultado desfavorable ni marcar RNF cumplido.

### Reorganización documental y checklist por funcionalidad

Se creó AVANCE.md como tablero operativo: estado de UI, endpoints de empresa, conversaciones, esquema/migraciones, IA, Zernio, billing, privacidad y operación; cada fila identifica evidencia y brecha/manual. Se retiró de esta sección el checklist genérico de fases y se enlazó el tablero desde el encabezado y README.

Documentación separada en docs/README.md, ARQUITECTURA.md, BASE-DE-DATOS.md, REQUISITOS.md e INTERVENCION-MANUAL.md. Modelo/diccionario extraído del SQL real: 29 tablas, índices y ALTER de subscriptions; se documentaron diferencias respecto a diseños propuestos anteriormente. Arquitectura diferencia componentes existentes de componentes por realizar. RF/RNF con aceptación, fuente y brecha. Intervenciones M01–M08 con responsable, momento y criterio de cierre.

Validación ejecutada en esta entrega: pnpm verify (lint, tipos, 72 tests y build dry-run) aprobado; pnpm test:e2e aprobado (1 test que recorre dos negocios); enlaces locales de 10 documentos comprobados sin rotos; diccionario sin tablas SQL omitidas. No se modificaron funciones de aplicación ni se desplegó. Restore/carga se identifican como evidencia histórica; no se atribuye a esta revisión una ejecución que no se hizo.

Próximo trabajo de desarrollo recomendado: perfil empresarial completo y formulario, decisión/implementación de identidad mantenida, revisión de escritura/reintentos, unificación de IA/consumo y mejora de rendimiento. Credenciales y aceptación remota no impiden esas tareas locales.

## Panel React navegable (23/11/2026)

Implementada interfaz React/TypeScript/Vite sobre API y D1 actuales, sin Astro. Inicio, registro, login por correo, dashboard, bandeja, simulador, asistente, servicios, agenda, integraciones, consumo y cuenta. Seed local crea propietario demo admin/admin; los usuarios demo se rechazan fuera de localhost/DEV_MODE incluso mediante cookie. No se reduce la longitud de claves para cuentas nuevas. Herramientas avanzadas del panel previo siguen en /legacy. [Flujos y accesos](./docs/FLUJOS-UI.md).

Verificado: pnpm verify (76 tests, lint, tipos y build) y pnpm test:e2e (3 pruebas, dos tenants, reservas manuales/simulador, humano, persistencia, demo, vista móvil y reingreso por correo). No se desplegó. Consentimientos RF-21 y aceptación real Zernio/LLM siguen pendientes.
