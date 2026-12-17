# Arquitectura y componentes

Esta página describe el código inspeccionado en esta revisión. El [avance](../AVANCE.md) distingue implementación local, contratos simulados y aceptación remota pendiente. El [modelo físico](./BASE-DE-DATOS.md) deriva del SQL, no de las tablas propuestas en versiones anteriores del plan.

## Contexto y límites

Un tenant representa un negocio. Sus operadores inician sesión en el panel; los clientes finales conversan por simulador o WhatsApp. La identidad de un operador y la identidad de un contacto son distintas. Un backend compartido atiende los rubros barbería, tienda y odontología. El caso odontología solo informa y agenda; no almacena historias clínicas.

El proyecto usa TypeScript, Hono, un Worker y D1. El mismo Worker exporta `fetch`, `queue` y `scheduled`. La interfaz principal es React + TypeScript compilada con Vite, sin Astro. El Worker sirve el documento inicial desde [ui.ts](../src/ui.ts), los assets desde el binding `ASSETS` y las APIs autenticadas. Zod valida configuración y entradas. Los adaptadores externos se seleccionan con variables/secretos de plataforma.

El [frontend](../frontend/) contiene navegación por hash y pantallas de inicio, registro/login, dashboard, bandeja, simulador, asistente, catálogo, agenda, integraciones, consumo y cuenta. [Flujos de UI](./FLUJOS-UI.md) documenta los recorridos. `/api/overview` devuelve contadores y estado de configuración sin secretos; configuración no equivale a validación remota. El panel anterior sigue en `/legacy` mediante [legacy-ui.ts](../src/legacy-ui.ts) para operaciones avanzadas todavía no trasladadas. No hay dos backends ni una segunda base de datos.

```mermaid
flowchart TD
  Operador[Propietario u operador] --> UI[Panel React / Vite]
  UI --> HTTP[Hono /auth y /api]
  HTTP --> Acceso[Sesión o API key + rol + tenant]
  Acceso --> Negocio[Config / catálogo / agenda / billing]
  Acceso --> Sim[Simulador autenticado]
  Cliente[Cliente WhatsApp] --> Z[Zernio]
  Z --> WH[Webhook HMAC]
  WH --> M[Cuenta y perfil verificados → tenant]
  M --> Inbox[(D1: evento + mensaje)]
  Inbox --> Queue[Queue: provider y eventId]
  Queue --> Worker[Consumidor]
  Sim --> Inbox
  Sim --> Worker
  Worker --> Conversacion[Historial + lease + plan]
  Conversacion --> IA[Mock o OpenAI/OpenRouter]
  IA --> Tools[Backend autoriza herramientas]
  Tools --> Negocio
  Conversacion --> Outbox[(D1: respuesta pendiente)]
  Outbox --> Envio[Mock o Zernio]
  Envio --> Z
  Cron[scheduled] --> Recuperar[Recuperar eventos / entregar outbox]
  Cron --> Limpiar[Billing / sesiones / retención]
```

En el simulador el procesamiento se ejecuta dentro de la petición. El webhook real persiste y notifica Queue, sin esperar a la IA. Son dos formas de activar los mismos servicios de conversación, no dos motores de negocio separados.

## Componentes implementados y por completar

| Componente | Responsabilidad y límites | Código | Brecha principal |
|---|---|---|---|
| Entrada HTTP y handlers | Rutas, límites de cuerpo, cabeceras, errores, handlers fetch/queue/scheduled | [index.ts](../src/index.ts) | Verificación remota del conjunto V1 |
| Identidad y cuentas | Registro, login, sesiones, roles, invitaciones, contraseña, API keys | [auth.ts](../src/auth.ts), [accounts.ts](../src/accounts.ts), [passwords.ts](../src/passwords.ts) | No se incorporó una biblioteca de autenticación mantenida; recuperación por administrador |
| Negocio y asistente | Tenant, asistente único, JSON efectivo, versiones y edición owner | [config.ts](../src/config.ts), [saas.ts](../src/saas.ts) | Perfil empresarial completo y formulario de capacidades |
| Catálogo y agenda | Servicios/productos, precios, disponibilidad, reservas, cotizaciones | [modules.ts](../src/modules.ts), [schedules.ts](../src/schedules.ts) | Un solo recurso; no calendario externo |
| Conversaciones | Contacto, historial, modo bot/human, propuestas, confirmación, orden y leases | [conversations.ts](../src/conversations.ts) | Ampliar pruebas de fallos y concurrencia en escrituras |
| Adaptador IA y schemas | Definiciones de tools, generación, reserva y liquidación del consumo | [ai.ts](../src/ai.ts) | Validar con credenciales reales y unificar comportamiento de ruta antigua |
| Chat anterior | Prueba simple con acciones explícitas, generación OpenRouter informativa | [chat.ts](../src/chat.ts) | Convive con motor conversacional nuevo; no comparte todos sus registros |
| Canales | Firma Zernio, mapping, recepción, envío/outbox, recuperación | [channels.ts](../src/channels.ts), [saas.ts](../src/saas.ts) | Cuenta real, errores de proveedor y operación remota |
| Suscripción y control | Trial, planes, cuotas, eventos mock, rate limits e idempotencia | [billing.ts](../src/billing.ts), [operations.ts](../src/operations.ts) | Culqi real, precio contratado y conciliación comercial |
| Privacidad | Redacción, borrado tenant, comprobantes hash y retención de contenido | [privacy.ts](../src/privacy.ts) | Revisión de retención completa y copias en proveedores/backups |
| Panel | Inicio, signup/login, dashboard, navegación, edición, catálogo, horario, simulador, bandeja, consumo y cuenta | [frontend](../frontend/), [ui.ts](../src/ui.ts), [flujos](./FLUJOS-UI.md) | Panel React local; herramientas avanzadas en `/legacy`; aceptación comercial/remota pendiente |
| Persistencia | Modelo relacional y migraciones incrementales | [migrations/](../migrations/), [schema.sql](../src/schema.sql) | Ver [modelo real y diferencias](./BASE-DE-DATOS.md) |

No existe un componente independiente de email, pagos Culqi, monitor externo, RAG o Meta directo. No se deben contabilizar como implementados por aparecer en el alcance.

## Componentes a completar o construir

Los nombres siguientes identifican responsabilidades propuestas; no son archivos que ya existan.

| Componente previsto | Trabajo concreto | Criterio de entrega | Dependencia |
|---|---|---|---|
| Perfil de empresa | Acordar campos mínimos; extender modelo si hace falta, lectura/edición owner y formulario | Datos guardados y leídos en UI/API, con tests de otro tenant y validación | Desarrollo local; RF-02 |
| Gestión funcional de capacidades | Selector de módulos/tools; evitar configuraciones inconsistentes y permisos no autorizados | Owner guarda combinación válida, deshabilitar bloquea conversación/API | Servicios actuales de configuración; RF-05 |
| Identidad mantenida | Probar biblioteca compatible, plan de migración de hashes/cuentas/sesiones y recuperación | Registro/login/invitación/roles/CSRF y cuentas previas pasan la suite | Desarrollo local; cuenta email solo para envío real |
| Motor IA/consumo unificado | Resolver convivencia del chat anterior y motor persistente; meter todas las llamadas bajo la misma medición/política | Costos/tokens y límites consistentes en cada ruta habilitada | RF-13/14/19 |
| Operación y conciliación | Pantalla de incidentes y procedimiento para eventos fallidos/outbox incierta/reservas IA retenidas | Operador inspecciona sin duplicar acciones; recuperación probada | Inbox/outbox existentes; aceptación remota adicional |
| Email y pagos reales | Adaptadores transaccionales, contratos y webhooks de pago | Activación/recuperación y ciclo de suscripción real con pruebas | P1; cuentas y decisión comercial |
| Monitor y métricas remotas | Alertas, mediciones CPU/latencia, criterios de recuperación y carga | Evidencia del runtime real y ensayo de incidentes | P1/operación; entorno autorizado |

Las tareas locales no están bloqueadas por la falta de credenciales de Zernio o LLM. Aprobar una compra, autorizar un número o decidir un aviso de privacidad sí requiere al responsable correspondiente.

## Flujo principal implementado

```mermaid
sequenceDiagram
  actor Owner
  participant Panel
  participant API
  participant DB as D1
  participant Motor
  participant Tools
  Owner->>Panel: Registrar negocio
  Panel->>API: POST /auth/register
  API->>DB: Batch tenant + claim email + asistente + owner + trial + sesión
  API-->>Panel: Cookie e identificador del negocio
  Owner->>Panel: Asistente, servicios y horarios
  Panel->>API: Guardar configuración versionada y catálogo
  Owner->>Panel: Probar mensaje del cliente
  Panel->>API: POST /api/simulator
  API->>DB: Contacto, conversación, evento y entrada idempotentes
  API->>Motor: Procesar evento
  Motor->>DB: Lease, plan e historial
  Motor->>Tools: Consultar disponibilidad o preparar propuesta
  Motor->>DB: Guardar propuesta y respuesta
  API-->>Panel: Historial
  Owner->>Panel: CONFIRMAR como cliente de prueba
  Panel->>API: Nueva entrada
  Motor->>Tools: Ejecutar propuesta con ID estable
  Tools->>DB: Reserva o cotización real
  API-->>Panel: Resultado persistido
```

## Reglas de seguridad y consistencia

- El servidor resuelve el tenant a partir de sesión/API key. En Zernio lo resuelve una cuenta y perfil asociados, después de validar HMAC. Los argumentos del modelo no cambian ese contexto.
- Configuración e instrucciones viven en `tenants.config_json`. `assistants` separa identidad y ciclo de vida; no contiene otra copia editable del prompt.
- El LLM solo solicita tools tipadas. Las reglas y permisos se ejecutan en backend. Confirmar es una entrada explícita del cliente ligada a una propuesta en D1.
- Los IDs estables, restricciones UNIQUE y claves idempotentes limitan replays. Un lease con contador fence protege el procesamiento de conversaciones. La prueba actual cubre bloqueo y rechazo de salida obsoleta; no acredita todos los fallos posibles de producción.
- Inbox y outbox persisten en D1. Un timeout de envío puede ser `uncertain`: no se reenvía ciegamente; un operador debe conciliar.
- No hay garantía de entrega exactly-once en el proveedor externo. El cron recupera trabajo durable y realiza limpieza.

## Entornos y despliegue

| Entorno | Estado comprobable | Configuración |
|---|---|---|
| Local | D1 y Queue emuladas; IA/canal/billing mock; E2E Chromium | [wrangler.toml](../wrangler.toml) |
| Piloto anterior | Existe configuración específica; el historial documenta un deploy previo | [wrangler.pilot.toml](../wrangler.pilot.toml), [histórico](./PILOTO-HISTORICO.md) |
| Producción V1 | Ejemplo con placeholders; recursos/credenciales/aceptación pendientes | [wrangler.production.example.toml](../wrangler.production.example.toml) |

El deploy del piloto no prueba que las nuevas migraciones, Queue/DLQ y rutas estén publicados. El rendimiento de Node con Miniflare no equivale a latencia ni CPU de Workers desplegados.

## Dónde continuar

Primero cerrar el perfil empresarial y la configuración funcional del panel, decidir e implementar la solución de autenticación, y revisar seguridad/consistencia de los flujos de escritura. Después consolidar IA/consumo y rendimiento, preparar el entorno remoto dedicado y validar Zernio/LLM reales. Las tareas exactas y las intervenciones manuales están en [AVANCE](../AVANCE.md) y [INTERVENCION-MANUAL](./INTERVENCION-MANUAL.md).
