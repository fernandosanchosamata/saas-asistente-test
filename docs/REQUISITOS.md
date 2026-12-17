# Requisitos y aceptación

Trazabilidad del MVP a la implementación actual. **Existir en código, pasar una prueba local y estar aceptado en producción son estados diferentes.** Los checks de trabajo están en [AVANCE](../AVANCE.md); esta página define qué debe cumplir cada función.

## Alcance

P0: SaaS multitenant de asistentes con registro, configuración, catálogo, agenda, conversaciones, límites y WhatsApp por Zernio. Debe poder probarse localmente sin credenciales. Primera versión real requiere recepción/respuesta por Zernio y LLM real. P1: email, Culqi, monitor externo y endurecimiento comercial. P2: Meta directo, archivos/RAG, audio, múltiples recursos, CRM y MFA/SSO.

## Requisitos funcionales

| ID / prioridad | Requisito y criterio de aceptación | Implementación y evidencia | Brecha actual |
|---|---|---|---|
| RF-01 / P0 | Registrar propietario/negocio/asistente/trial y autenticar; registro duplicado concurrente no deja huérfanos | [accounts.ts](../src/accounts.ts), [saas.test.ts](../test/saas.test.ts), [E2E](../e2e/saas.spec.ts) | Solución de identidad mantenida pendiente; email sin verificar |
| RF-02 / P0 | Administrar datos del negocio; solo owner modifica el suyo | `/api/config`, `/api/manage/config`, [config](../src/config.ts) y [saas](../src/saas.ts) | Perfil empresarial completo y su formulario parciales |
| RF-03 / P0 | Configurar rubro, instrucciones, nombre, idioma, zona y moneda con control de versión | Schema y actualización versionada; pruebas de versiones/módulos | UI solo expone parte de los campos; conservar presupuesto controlado por plataforma |
| RF-04 / P0 | Un asistente activo por negocio, separado del tenant | [SQL](../src/schema.sql), registro/backfill en [migraciones](../migrations/) | PK limita a uno; la existencia para todo tenant depende de creación por servicios/seed |
| RF-05 / P0 | Habilitar capacidades y rechazar tools deshabilitadas aunque el modelo las solicite | [config.ts](../src/config.ts), [modules.ts](../src/modules.ts), tests de módulos | Selector funcional de capacidades pendiente; no existe registro independiente con todos los metadatos propuestos |
| RF-06 / P0 | Administrar servicios/precios/horarios y resolver reservas concurrentes sin colisión | `/api/offerings`, `/api/hours`, `/api/availability`, `/api/appointments`; [tests API](../test/api.test.ts) | Un recurso y un intervalo por día; sin feriados o agenda externa |
| RF-07 / P0 real | Recibir mensaje WhatsApp y enviar respuesta por Zernio | [channels.ts](../src/channels.ts), contrato y firma en [tests](../test/saas.test.ts) | Recepción/envío reales pendientes de credenciales y aceptación |
| RF-08 / P0 | Resolver tenant por contexto confiable; no usar un ID del cliente/modelo como autorización | [auth.ts](../src/auth.ts), mapping cuenta/perfil en [channels](../src/channels.ts) | Ampliar pruebas distribuidas y de reconexión con proveedor real |
| RF-09 / P0 | Procesar varios turnos, conservar contexto y acotar llamadas/tools | [conversations.ts](../src/conversations.ts), [ai.ts](../src/ai.ts) | Mock acotado; real simulado en tests; límite total temporal por verificar |
| RF-10 / P0 | Proponer escritura, obtener confirmación explícita y ejecutar operación idempotente | Confirmaciones D1, IDs estables y tests de replay/tool call | Ampliar pruebas de caducidad, interrupción y concurrencia durante escritura |
| RF-11 / P0 | Listar conversaciones y mensajes propios, paginar y persistir tras recarga | [saas.ts](../src/saas.ts), [UI](../src/ui.ts), E2E | Ampliar aceptación de paginación bajo volumen y empates |
| RF-12 / P0 | Derivar a humano, pausar bot, responder y reanudar | Modo `human`, rutas de conversación, [tests](../test/saas.test.ts) | Derivación por texto; no tool LLM `handoff` |
| RF-13 / P0 | Medir llamadas, tokens, modelo y costo/estimación por tenant | [ai.ts](../src/ai.ts), `/api/usage/details` | Ruta `/api/chat` anterior no comparte todo el registro; mock usa costo cero y tokens estimados |
| RF-14 / P0 | Reservar presupuesto antes de llamar al proveedor, rechazar agotamiento y mostrar alerta | [ai.ts](../src/ai.ts), [operations.ts](../src/operations.ts), tests presupuesto | Conciliación de crashes y prueba concurrente del adaptador nuevo por ampliar; alerta externa P1 |
| RF-15 / P0 mock, P1 real | Trial finito, activar/renovar/fallar/cancelar; evento duplicado no altera periodo dos veces | [billing.ts](../src/billing.ts), [tests](../test/saas.test.ts) | Solo manual/mock; sin Culqi, cobro ni tabla de precio contratado |
| RF-16 / P0 | Panel permite el recorrido completo sin herramientas administrativas externas | [Frontend React](../frontend/), [flujos](./FLUJOS-UI.md), [E2E](../e2e/saas.spec.ts) de registro, dashboard, reserva, bandeja y reingreso | Navegación y pantallas principales locales; funciones avanzadas en `/legacy`, consentimientos y aceptación comercial pendientes |
| RF-17 / P0 | Reintentar trabajo durable sin duplicar operaciones y tratar envíos inciertos | Inbox/outbox/leases en [conversaciones](../src/conversations.ts) y [canales](../src/channels.ts) | Queue/DLQ remota, interfaz de incidencias y escenarios de fallo por ampliar |
| RF-18 / P0 | Ejecutar demo y pruebas básicas localmente sin credenciales o pagos | [setup/seed](../scripts/seed.ts), Miniflare, [E2E](../e2e/saas.spec.ts) | No acredita conectividad externa |
| RF-19 / P0 real | Activar LLM real por configuración segura; comprobar tools/usage con modelo autorizado | Adaptadores OpenAI/OpenRouter en [ai.ts](../src/ai.ts) | Prueba real y tarifas aprobadas pendientes; altas nuevas tienen presupuesto cero |
| RF-20 / P0 | Exportar, redactar, eliminar datos propios y aplicar retención definida | [privacy.ts](../src/privacy.ts), exportación y [test de migraciones](../test/migrations.test.ts) | Borrado externo/backups y todos los plazos de retención requieren proceso adicional |

## Gestión de consentimientos — RF-21 / P0, pendiente

Requisito incorporado a la primera versión por decisión del usuario. **No implementado**: no hay todavía tablas, endpoints, controles de envío ni pantalla de consentimientos. Pausar el bot, confirmar una reserva y borrar datos no sustituyen este requisito.

- Registrar estado por tenant, contacto, canal y finalidad (atención, recordatorios y marketing), sin convertir un mensaje entrante en autorización de marketing. Definir la política de respuestas a consultas separadamente de los envíos proactivos.
- Conservar eventos de aceptación y retiro con fecha, origen, actor y versión del aviso; no aceptar una afirmación del LLM como evidencia. Estado inicial sin autorización proactiva; no inferir opt-in al migrar contactos existentes.
- Permitir opt-in explícito y opt-out por mensaje y panel. Una nueva autorización debe ser explícita y quedar registrada; reanudar el bot no reactiva permisos retirados.
- Comprobar permisos en el servidor inmediatamente antes de todos los envíos aplicables, incluidos operador, outbox y reintentos. Invalidar pendientes afectados por una baja y definir el tratamiento de envíos ya en curso o inciertos.
- Mostrar estado, finalidades e historial en el panel; la modificación manual debe registrar evidencia y actor, sin permitir fabricar una aceptación.
- Probar aislamiento entre negocios, idempotencia de eventos, baja concurrente con envío, pendientes/reintentos bloqueados y autorización por finalidad. Verificar con Zernio cualquier sincronización externa; el mock no acredita ese contrato.
- Incluir exportación, borrado y retención de evidencias en el diseño de privacidad. Acordar textos y política antes de uso real; el desarrollo local puede avanzar con textos de prueba.

Entregables: migración incremental y modelo documentado, servicio de consentimientos, API tenant-scoped, procesamiento de bajas, control central de envíos, panel y pruebas.

## Requisitos no funcionales

Estos son objetivos de aceptación iniciales, no garantías comerciales.

| ID | Objetivo | Evidencia y límite |
|---|---|---|
| RNF-01 Aislamiento | Un tenant no lee ni modifica datos de otro | Tests API/E2E y FK compuestas; revisión de todos los caminos nuevos sigue siendo necesaria |
| RNF-02 Seguridad | Roles, validación, sesiones, CSRF, firma webhook, secretos fuera de JSON | Implementados y parcialmente cubiertos; no auditoría de seguridad ni cumplimiento certificado |
| RNF-03 Rendimiento | p95 API propia <500 ms; mock <2 s; respuesta real objetivo <30 s | Carga histórica local más reciente encontrada: p95 6801 ms, objetivo mock no cumplido. No medir CPU Workers desde Node |
| RNF-04 Webhook | Persistir y aceptar dentro del contrato temporal del proveedor | Diseño asíncrono implementado; medir p95 y fallos en entorno remoto autorizado |
| RNF-05 Concurrencia | Dos tenants y diez conversaciones concurrentes sin cruce ni reserva duplicada | Carga y tests de colisiones/ingestión/fencing; no cubre todas las escrituras durante crashes |
| RNF-06 Recuperación | Inbox durable, conciliación y restore; objetivos RPO24h/RTO4h | Restore local con conteos/FK aprobado históricamente. RPO/RTO y restore remoto no aceptados |
| RNF-07 Disponibilidad | Health/readiness, detección de fallos y monitor | Rutas health/ready y logs; monitor externo/SLA no implementados |
| RNF-08 Costos | Claves administradas y límites preventivos por tenant | Reserva IA y cuotas; sin presupuesto integral de canal/infra/pagos verificado |
| RNF-09 Privacidad | Finalidad, mínimos datos, retención, exportación y borrado | Funciones locales presentes; revisión legal, proveedores, incidentes y backups pendientes antes de datos reales |
| RNF-10 Mantenibilidad | Migraciones y pruebas reproducibles, CI y docs trazables | Scripts y workflow existen; la presencia de YAML no acredita ejecución en GitHub |

## Aceptación de versión

1. El recorrido local debe aprobar código, SQL, API, UI e integridad de datos.
2. La versión real requiere validar Zernio/LLM con cuentas dedicadas y dos negocios aislados.
3. Un requisito parcial no se cierra porque otra prueba pase. Si se cambia el alcance, registrar la decisión y la prueba que aplica.
4. Pagos/email pueden continuar manuales/mock si se comunica explícitamente; Zernio real sigue siendo requisito de la primera versión real.

La [lista de intervención](./INTERVENCION-MANUAL.md) indica lo que depende de cuentas o decisiones; el resto puede continuar como desarrollo local.
