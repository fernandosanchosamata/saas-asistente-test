# Base de datos: modelo físico y scripts

Este documento describe el SQL presente en el repositorio. El diccionario de tablas de abajo se extrajo de [schema.sql](../src/schema.sql). Para modificar la base, la fuente ejecutable es la secuencia de [migraciones](../migrations/), no este Markdown ni el diagrama del plan histórico.

## Ampliación pendiente: consentimientos

El modelo físico actual **no contiene gestión Opt-in / Opt-out**. [RF-21](./REQUISITOS.md#gestión-de-consentimientos--rf-21--p0-pendiente) requiere una migración nueva para estado por tenant/contacto/canal/finalidad e historial con evidencia, fecha, origen y versión del aviso. El diseño debe definir índices, FK compuestas, retención, bajas concurrentes con envío y tratamiento de contactos existentes sin autorización inferida. No hay todavía un script ejecutable para esta ampliación; no modificar migraciones ya aplicadas ni presentar este diseño pendiente como tabla existente.

## Dónde están los scripts

| Script | Contenido real | Uso |
|---|---|---|
| [0001_initial.sql](../migrations/0001_initial.sql) | Tenants, claves, catálogo, citas, cotizaciones, consumo agregado, cuentas, sesiones, invitaciones, suscripción, rate limits, idempotencia y auditoría | Base del piloto; no editar después de aplicada |
| [0002_saas.sql](../migrations/0002_saas.sql) | Asistentes y backfill; horarios; canales/contactos/conversaciones/mensajes; confirmaciones; inbox/outbox; llamadas IA; eventos/periodos de billing | Ampliación incremental funcional |
| [0003_registration.sql](../migrations/0003_registration.sql) | Claim único de email para alta concurrente | Evita registros públicos duplicados concurrentes |
| [0004_erasure_receipts.sql](../migrations/0004_erasure_receipts.sql) | Comprobantes hash de eventos borrados | Impide replay tras eliminación del negocio |
| [schema.sql](../src/schema.sql) | Concatenación de las migraciones, incluyendo backfill y ALTER | Referencia y creación de una D1 vacía para pruebas; no es script idempotente para una base existente |
| [seed.ts](../scripts/seed.ts) | Negocios sintéticos barbería/tienda/clínica, claves demo locales y servicios/productos | Setup local repetible, sin sobrescribir configuración editada |
| [check-restore.ts](../scripts/check-restore.ts) | Exporta D1 local, importa en estado nuevo, compara conteos y ejecuta foreign_key_check | Ensayo de recuperación local; no modifica la base origen |

## Modelo entidad-relación real

```mermaid
erDiagram
  tenants ||--o| assistants : "identidad por tenant"
  tenants ||--o{ users : "miembros"
  users ||--o{ sessions : "sesiones"
  users ||--o{ invitations : "invitaciones"
  tenants ||--o{ api_keys : "integraciones"
  tenants ||--o{ offerings : "catalogo"
  offerings ||--o{ appointments : "agenda"
  tenants ||--o{ quotations : "cotizaciones"
  quotations ||--o{ quotation_lines : "lineas"
  offerings ||--o{ quotation_lines : "producto o servicio"
  tenants ||--o{ business_hours : "dias"
  tenants ||--o| schedule_settings : "horario configurado"
  tenants ||--o{ channel_connections : "canales"
  tenants ||--o{ channel_setup : "intentos"
  channel_connections ||--o{ contacts : "contactos"
  contacts ||--o{ conversations : "conversaciones"
  channel_connections ||--o{ conversations : "canal"
  assistants ||--o{ conversations : "FK por tenant"
  conversations ||--o{ messages : "historial"
  conversations ||--o{ confirmations : "propuestas"
  conversations ||--o{ webhook_events : "inbox"
  conversations ||--o{ outbound_messages : "outbox"
  tenants ||--o{ ai_calls : "detalle IA"
  tenants ||--o{ ai_usage : "agregado mensual"
  tenants ||--o| subscriptions : "plan y periodo"
  tenants ||--o{ payment_events : "eventos mock"
  tenants ||--o{ idempotency : "operaciones"
  tenants ||--o{ registration_claims : "registro publico"
```

La cardinalidad tenant→assistant de la base es **cero o uno**: la PK impide dos, pero la existencia se completa en registro, alta administrativa, backfill y seed. El requisito de producto es uno por negocio operativo. No existe FK desde el tenant que obligue por sí sola a crear su asistente.

`audit_log`, `rate_buckets` y `erased_event_receipts` no tienen FK a un tenant en el SQL actual. El diagrama omite relaciones puramente lógicas para no confundirlas con restricciones físicas.

## Decisiones y unidades

- `tenant_id` forma parte de claves operativas y filtros del backend. No basta con recibirlo del navegador. Las FK compuestas de agenda/cotizaciones/conversaciones impiden varias referencias cruzadas.
- Usuarios son tenant-scoped. No hay tabla global `memberships`; el email de usuarios es único por tenant. El registro público usa además `registration_claims.email` único globalmente.
- La configuración efectiva está en `tenants.config_json`, validada por [config.ts](../src/config.ts): rubro, nombre/idioma/instrucciones del asistente, features, tools, presupuesto IA, zona y moneda. `config_version` controla concurrencia optimista.
- `assistants` no contiene instrucciones ni otra copia del JSON. `conversations` referencia `assistants` por `tenant_id`, sin columna `assistant_id`.
- Precios/totales son INTEGER en céntimos. Consumo/costo/reserva IA son INTEGER en microUSD. Tarifas de `ai_calls` se interpretan como microUSD por millón de tokens en el adaptador.
- Horarios son minutos desde medianoche local y día `0..6`, domingo=0. Sin fila en `schedule_settings`, la aplicación usa 09–17; con marker y sin días abiertos, el negocio está cerrado. No hay backfill físico de siete horarios para cada tenant.
- Fechas de citas/cotizaciones y mes de uso son TEXT; muchos campos `created_at`, expiraciones, leases y periodos son INTEGER en milisegundos epoch. No todas las tablas tienen auditoría temporal completa.
- `messages.sequence` es PK INTEGER AUTOINCREMENT global. Es el cursor de mensajes; no es una secuencia reiniciada por conversación.

## Diferencias entre el plan inicial y el SQL actual

| Tema | Implementación real | Lo que no debe asumirse |
|---|---|---|
| Perfil empresa | `tenants.name` y parte del JSON | No existen dirección, teléfono comercial ni identificador fiscal |
| Configuraciones de asistentes | JSON versionado en tenant | No hay tabla `assistant_configurations` ni historial de versiones |
| Tools/planes | Definiciones en código y JSON; plan starter/pro en suscripción | No hay tablas `capabilities`, `tenant_capabilities` o `plans` |
| Mensajes | sequence/id/tenant/conversación/dirección/texto/estado/fecha | No hay `provider_message_id` ni FK física de outbox.inbound_id a messages |
| Eventos recibidos | IDs, estado, intentos y vínculo a conversación/mensaje | No se guarda payload original, firma ni connection_id en webhook_events |
| Llamadas IA | Tokens/tarifas/reserva/costo/estimado/estado/fecha | message_id es TEXT sin FK; no hay provider_request_id ni finished_at |
| Suscripciones | Trial/active/past_due/suspended, proveedor, periodo y flag cancelación | No hay estado SQL canceled, provider_id o precio contratado; al caducar cancelación pasa a suspended |
| Eventos de pago | ID por tenant, tipo y fecha | No guarda monto, moneda, periodo o factura; actualmente es simulación |
| Confirmaciones | ID, tool/args, expiración, estado y resultado | No hay columna de token independiente o consumed_at |
| Retención | Redacción de contenido y limpieza técnica implementadas | No todos los plazos propuestos en el plan tienen rutina SQL que los aplique |

Estas diferencias son trazabilidad, no instrucciones de crear todas esas tablas. Añadir únicamente lo necesario para los criterios de aceptación aprobados.

## Ejecutar y verificar

```powershell
pnpm install --frozen-lockfile
pnpm setup
pnpm dev
pnpm test
pnpm exec tsx scripts/check-restore.ts
```

`setup` aplica migraciones locales y carga seed. El script `db:init` usa el snapshot y se reserva para una base vacía; no sustituye `db:migrate` para actualizar datos existentes. Las pruebas verifican alineación del snapshot, upgrade desde 0001 con datos, aislamiento, borrado y comprobantes.

Para remoto: backup, recursos dedicados, revisión de bindings y migraciones, aplicación en aceptación y smoke tests autorizados. Ningún comando de esta página fue usado para modificar datos remotos durante esta revisión.

## Diccionario de tablas y restricciones

Los bloques siguientes reproducen las definiciones reales como documentación. Ejecutar las migraciones completas en orden; no copiar bloques sueltos sobre una base activa. La modificación de `subscriptions` está al final de su definición.


### tenants

Identidad del negocio y configuraci?n efectiva.

```sql
CREATE TABLE IF NOT EXISTS tenants (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, config_json TEXT NOT NULL CHECK(json_valid(config_json)),
 config_version INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1
);
```

### api_keys

Hashes de claves de integraci?n.

```sql
CREATE TABLE IF NOT EXISTS api_keys (
 key_hash TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id), active INTEGER NOT NULL DEFAULT 1
);
```

### offerings

Servicios y productos propios.

```sql
CREATE TABLE IF NOT EXISTS offerings (
 tenant_id TEXT NOT NULL REFERENCES tenants(id), id TEXT NOT NULL, name TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('service','product')), price_cents INTEGER NOT NULL CHECK(price_cents>=0),
 duration_minutes INTEGER NOT NULL DEFAULT 30 CHECK(duration_minutes BETWEEN 15 AND 180), active INTEGER NOT NULL DEFAULT 1,
 PRIMARY KEY(tenant_id,id)
);
```

### appointments

Reservas del ?nico recurso del negocio.

```sql
CREATE TABLE IF NOT EXISTS appointments (
 tenant_id TEXT NOT NULL, id TEXT NOT NULL, offering_id TEXT NOT NULL, customer TEXT NOT NULL,
 start_at TEXT NOT NULL, end_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'booked',
 PRIMARY KEY(tenant_id,id), FOREIGN KEY(tenant_id,offering_id) REFERENCES offerings(tenant_id,id)
);
```

### quotations

Cabeceras con total y moneda.

```sql
CREATE TABLE IF NOT EXISTS quotations (
 tenant_id TEXT NOT NULL REFERENCES tenants(id), id TEXT NOT NULL, customer TEXT NOT NULL,
 total_cents INTEGER NOT NULL, currency TEXT NOT NULL, created_at TEXT NOT NULL,
 PRIMARY KEY(tenant_id,id)
);
```

### quotation_lines

L?neas con snapshot de nombre/precio.

```sql
CREATE TABLE IF NOT EXISTS quotation_lines (
 tenant_id TEXT NOT NULL, quotation_id TEXT NOT NULL, offering_id TEXT NOT NULL,
 name TEXT NOT NULL, quantity INTEGER NOT NULL, unit_price_cents INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,quotation_id,offering_id),
 FOREIGN KEY(tenant_id,quotation_id) REFERENCES quotations(tenant_id,id),
 FOREIGN KEY(tenant_id,offering_id) REFERENCES offerings(tenant_id,id)
);
```

### ai_usage

Consumo agregado mensual por tenant.

```sql
CREATE TABLE IF NOT EXISTS ai_usage (
 tenant_id TEXT NOT NULL REFERENCES tenants(id), month TEXT NOT NULL,
 spent_micros INTEGER NOT NULL DEFAULT 0, reserved_micros INTEGER NOT NULL DEFAULT 0,
 calls INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(tenant_id,month)
);
```

### users

Identidades de operador y rol.

```sql
CREATE TABLE IF NOT EXISTS users (
 id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id), email TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('owner','member','viewer')), password_hash TEXT,
 active INTEGER NOT NULL DEFAULT 1, demo INTEGER NOT NULL DEFAULT 0,
 UNIQUE(tenant_id,email), UNIQUE(tenant_id,id)
);
```

### sessions

Sesiones opacas con expiraci?n.

```sql
CREATE TABLE IF NOT EXISTS sessions (
 token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL
);
```

### invitations

Tokens de activaci?n/recuperaci?n.

```sql
CREATE TABLE IF NOT EXISTS invitations (
 token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL
);
```

### subscriptions

Plan y estado de acceso, manual o simulado.

```sql
CREATE TABLE IF NOT EXISTS subscriptions (
 tenant_id TEXT PRIMARY KEY REFERENCES tenants(id), plan TEXT NOT NULL CHECK(plan IN ('starter','pro')),
 status TEXT NOT NULL CHECK(status IN ('trial','active','past_due','suspended'))
);
ALTER TABLE subscriptions ADD COLUMN provider TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE subscriptions ADD COLUMN period_start INTEGER;
ALTER TABLE subscriptions ADD COLUMN period_end INTEGER;
ALTER TABLE subscriptions ADD COLUMN cancel_at_period_end INTEGER NOT NULL DEFAULT 0;
```

### rate_buckets

Contadores persistentes por ?mbito/ventana.

```sql
CREATE TABLE IF NOT EXISTS rate_buckets (
 scope TEXT NOT NULL, window INTEGER NOT NULL, count INTEGER NOT NULL DEFAULT 1,
 PRIMARY KEY(scope,window)
);
```

### idempotency

Reclamaci?n y respuesta de operaci?n idempotente.

```sql
CREATE TABLE IF NOT EXISTS idempotency (
 tenant_id TEXT NOT NULL REFERENCES tenants(id), key TEXT NOT NULL, fingerprint TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending', status INTEGER, response TEXT, created_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,key)
);
```

### audit_log

Metadatos de auditor?a, sin cuerpos.

```sql
CREATE TABLE IF NOT EXISTS audit_log (
 id TEXT PRIMARY KEY, tenant_id TEXT, actor TEXT NOT NULL, action TEXT NOT NULL,
 status INTEGER NOT NULL, request_id TEXT NOT NULL, created_at INTEGER NOT NULL
);
```

### assistants

Identidad de asistente separada; una por tenant.

```sql
CREATE TABLE assistants (
 tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
 id TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1 CHECK(active=1),
 created_at INTEGER NOT NULL
);
```

### business_hours

Intervalo abierto por d?a.

```sql
CREATE TABLE business_hours (
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, weekday INTEGER NOT NULL CHECK(weekday BETWEEN 0 AND 6),
 start_minute INTEGER NOT NULL CHECK(start_minute>=0 AND start_minute%30=0),
 end_minute INTEGER NOT NULL CHECK(end_minute<=1440 AND end_minute%30=0 AND end_minute>start_minute),
 PRIMARY KEY(tenant_id,weekday)
);
```

### schedule_settings

Marker de configuraci?n expl?cita de horarios.

```sql
CREATE TABLE schedule_settings (tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE);
```

### channel_connections

Cuenta/perfil del canal por tenant.

```sql
CREATE TABLE channel_connections (
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, id TEXT NOT NULL,
 provider TEXT NOT NULL CHECK(provider IN ('mock','zernio')), profile_id TEXT, account_id TEXT,
 active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,id), UNIQUE(provider,account_id)
);
```

### channel_setup

Intentos de autorizaci?n de un uso.

```sql
CREATE TABLE channel_setup (
 token_hash TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL, profile_id TEXT NOT NULL, expires_at INTEGER NOT NULL
);
```

### contacts

Identidad externa dentro de canal y negocio.

```sql
CREATE TABLE contacts (
 tenant_id TEXT NOT NULL, id TEXT NOT NULL, connection_id TEXT NOT NULL, external_id TEXT NOT NULL, name TEXT NOT NULL,
 created_at INTEGER NOT NULL, PRIMARY KEY(tenant_id,id), UNIQUE(tenant_id,connection_id,external_id),
 FOREIGN KEY(tenant_id,connection_id) REFERENCES channel_connections(tenant_id,id) ON DELETE CASCADE
);
```

### conversations

Conversaci?n, modo de atenci?n y lease/fence.

```sql
CREATE TABLE conversations (
 tenant_id TEXT NOT NULL, id TEXT NOT NULL, contact_id TEXT NOT NULL, connection_id TEXT NOT NULL,
 external_id TEXT NOT NULL, mode TEXT NOT NULL DEFAULT 'bot' CHECK(mode IN ('bot','human')),
 lease_owner TEXT, lease_until INTEGER NOT NULL DEFAULT 0, fence INTEGER NOT NULL DEFAULT 0,
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,id), UNIQUE(tenant_id,connection_id,external_id),
 FOREIGN KEY(tenant_id) REFERENCES assistants(tenant_id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,contact_id) REFERENCES contacts(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,connection_id) REFERENCES channel_connections(tenant_id,id) ON DELETE CASCADE
);
```

### messages

Entradas/salidas e historial secuencial.

```sql
CREATE TABLE messages (
 sequence INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL, id TEXT NOT NULL,
 conversation_id TEXT NOT NULL, direction TEXT NOT NULL CHECK(direction IN ('inbound','outbound')),
 body TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL,
 UNIQUE(tenant_id,id),
 FOREIGN KEY(tenant_id,conversation_id) REFERENCES conversations(tenant_id,id) ON DELETE CASCADE
);
```

### confirmations

Propuesta persistida y resultado confirmado.

```sql
CREATE TABLE confirmations (
 tenant_id TEXT NOT NULL, id TEXT NOT NULL, conversation_id TEXT NOT NULL,
 tool TEXT NOT NULL, args_json TEXT NOT NULL, expires_at INTEGER NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending', result_json TEXT,
 PRIMARY KEY(tenant_id,id), FOREIGN KEY(tenant_id,conversation_id) REFERENCES conversations(tenant_id,id) ON DELETE CASCADE
);
```

### webhook_events

Inbox durable y control de intentos.

```sql
CREATE TABLE webhook_events (
 provider TEXT NOT NULL, event_id TEXT NOT NULL, tenant_id TEXT NOT NULL,
 conversation_id TEXT NOT NULL, message_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
 attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
 PRIMARY KEY(provider,event_id), FOREIGN KEY(tenant_id,conversation_id) REFERENCES conversations(tenant_id,id) ON DELETE CASCADE
);
```

### outbound_messages

Outbox y estado de env?o.

```sql
CREATE TABLE outbound_messages (
 tenant_id TEXT NOT NULL, id TEXT NOT NULL, conversation_id TEXT NOT NULL,
 inbound_id TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
 attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER NOT NULL DEFAULT 0, provider_id TEXT,
 created_at INTEGER NOT NULL, PRIMARY KEY(tenant_id,id), UNIQUE(tenant_id,inbound_id),
 FOREIGN KEY(tenant_id,conversation_id) REFERENCES conversations(tenant_id,id) ON DELETE CASCADE
);
```

### ai_calls

Detalle de generaci?n IA y costo.

```sql
CREATE TABLE ai_calls (
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, id TEXT NOT NULL,
 message_id TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
 input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
 input_rate INTEGER NOT NULL, output_rate INTEGER NOT NULL, reserved_micros INTEGER NOT NULL,
 cost_micros INTEGER NOT NULL DEFAULT 0, estimated INTEGER NOT NULL DEFAULT 1,
 status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,id)
);
```

### payment_events

Eventos internos de suscripci?n simulada.

```sql
CREATE TABLE payment_events (
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, event_id TEXT NOT NULL,
 type TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(tenant_id,event_id)
);
```

### registration_claims

Claim global de email del registro p?blico.

```sql
CREATE TABLE registration_claims (
 email TEXT PRIMARY KEY,
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE
);
```

### erased_event_receipts

Hash de evento borrado para impedir replay; sin FK al negocio.

```sql
CREATE TABLE erased_event_receipts (
 event_hash TEXT PRIMARY KEY,
 expires_at INTEGER NOT NULL
);
```

## ?ndices expl?citos

```sql
CREATE INDEX IF NOT EXISTS appointments_slots ON appointments(tenant_id,status,start_at,end_at);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS audit_tenant_time ON audit_log(tenant_id,created_at);
CREATE UNIQUE INDEX one_active_channel ON channel_connections(tenant_id,provider) WHERE active=1;
CREATE INDEX conversations_recent ON conversations(tenant_id,updated_at);
CREATE INDEX messages_history ON messages(tenant_id,conversation_id,sequence);
CREATE UNIQUE INDEX one_proposal ON confirmations(tenant_id,conversation_id) WHERE status='pending';
CREATE INDEX pending_events ON webhook_events(status,next_attempt_at);
CREATE INDEX outbound_pending ON outbound_messages(status,next_attempt_at);
CREATE INDEX ai_calls_recent ON ai_calls(tenant_id,created_at);
```

Las PRIMARY KEY y UNIQUE de cada tabla generan adem?s sus propios ?ndices seg?n SQLite.
