# Checklist de avance del SaaS

Este es el tablero operativo para retomar el proyecto. Reemplaza la lista general de fases como referencia de progreso. Describe el código inspeccionado, no únicamente las intenciones del plan.

**Se puede retomar y no hay que empezar de nuevo.** Existe un MVP local que registra negocios, configura asistentes, administra servicios/horarios y permite conversar, proponer y confirmar reservas en una D1 real emulada. **La UI comercial, el perfil empresarial completo y la operación real por WhatsApp aún no están terminados.**

Documentación: [índice](./docs/README.md) · [arquitectura/componentes](./docs/ARQUITECTURA.md) · [base de datos y SQL](./docs/BASE-DE-DATOS.md) · [requisitos](./docs/REQUISITOS.md) · [intervención manual](./docs/INTERVENCION-MANUAL.md) · [operación](./docs/OPERACION-V1.md).

## Cómo interpretar el checklist

- `[x]` confirma la entrega concreta que dice la fila, con el límite indicado. No significa que todo el módulo esté listo para producción.
- `[ ] Parcial` significa que hay implementación, pero falta una parte identificada.
- `[ ] Contrato/mock` significa que existe el adaptador o la simulación; falta prueba externa real.
- `[ ] Pendiente` significa que no se encontró implementación o evidencia suficiente.
- La columna **Intervención** distingue trabajo de desarrollo de acciones manuales. Los IDs M remiten a [esta guía](./docs/INTERVENCION-MANUAL.md).

No se da un porcentaje global: registro probado y WhatsApp sin validar no equivalen a una versión comercial terminada.

## 1. Documentación y diseño

| Check | Entrega | Estado/evidencia | Qué falta / intervención |
|---|---|---|---|
| [x] | Índice de documentación | [docs/README](./docs/README.md) | Mantener enlaces y evitar duplicar estados |
| [x] | Arquitectura y responsabilidades de componentes | [ARQUITECTURA](./docs/ARQUITECTURA.md), contrastada con código | Revisar al cambiar módulos |
| [x] | Modelo físico, relaciones, restricciones y diccionario | [BASE-DE-DATOS](./docs/BASE-DE-DATOS.md), derivado del SQL | Cambiar con cada migración |
| [x] | Requisitos funcionales con aceptación y trazabilidad | [REQUISITOS](./docs/REQUISITOS.md) | Cerrar cada brecha con prueba aplicable |
| [x] | Decisiones de diseño y alcance P0/P1/P2 | [PLAN](./PLAN.md) y arquitectura | Separar decisiones pendientes de funciones ya implementadas |
| [x] | Lista de intervención manual | [INTERVENCION-MANUAL](./docs/INTERVENCION-MANUAL.md) | Completar solo cuando se habiliten cuentas/entornos |

## 2. Base de datos y entorno

| Check | Entrega | Estado/evidencia | Qué falta / intervención |
|---|---|---|---|
| [x] | SQL de la base inicial | [0001_initial.sql](./migrations/0001_initial.sql) | No editar una migración aplicada |
| [x] | Asistentes, horarios, conversaciones, canales, IA y billing | [0002_saas.sql](./migrations/0002_saas.sql) | Ver diferencias reales frente al diseño inicial en el modelo |
| [x] | Protección de registro concurrente por email | [0003_registration.sql](./migrations/0003_registration.sql), [tests](./test/saas.test.ts) | Mantener compatibilidad con identidades tenant-scoped |
| [x] | Comprobantes anónimos de eventos tras borrado | [0004_erasure_receipts.sql](./migrations/0004_erasure_receipts.sql) | Conservar plazo y limpieza documentados |
| [x] | Snapshot SQL de referencia | [schema.sql](./src/schema.sql), [test de artefactos](./test/artifacts.test.ts) | No ejecutarlo reiteradamente sobre una base inicializada |
| [x] | Datos demo y setup local | [seed.ts](./scripts/seed.ts); barbería, tienda y clínica | Instalación local: M01 |
| [x] | Upgrade de una base con datos | [migrations.test.ts](./test/migrations.test.ts) | No equivale a migración remota de la V1 |
| [x] | Script de backup/restore local | [check-restore.ts](./scripts/check-restore.ts); evidencia histórica de restauración e integridad | Ensayo remoto pendiente: M05 |
| [ ] | D1/colas V1 remotas preparadas y comprobadas | **Pendiente**; existe [ejemplo](./wrangler.production.example.toml) | Provisionar, migrar y probar en entorno dedicado: M04–M05 |

## 3. Registro, identidad y datos de empresa

| Check | Entrega | API / componente | Qué falta / intervención |
|---|---|---|---|
| [x] | Registro autónomo con owner, negocio, asistente, trial y sesión | `POST /auth/register`; [accounts.ts](./src/accounts.ts); prueba API y E2E | Trial comienza con presupuesto IA real cero |
| [x] | Login, logout y contraseña | `/auth/login`, `/auth/logout`, `/api/password`; [cuentas](./src/accounts.ts) | El usuario conserva ID de negocio; no hay recuperación pública por email |
| [x] | Sesiones, roles y API keys | [auth.ts](./src/auth.ts), [accounts.ts](./src/accounts.ts); pruebas de acceso cruzado/CSRF/roles | Clave de plataforma para administración: M02 |
| [x] | Invitaciones y recuperación administrada | Rutas `/api/manage/users` y `/api/admin/tenants/:id/users/:user/reset` | Entrega del token por canal privado; no envía email |
| [ ] | Biblioteca de autenticación mantenida | **Pendiente**; [passwords.ts](./src/passwords.ts) conserva Web Crypto del piloto | Desarrollo: seleccionar/probar migración. No está bloqueado por credenciales |
| [x] | Leer configuración operativa del negocio | `GET /api/config`; [index.ts](./src/index.ts) | Devuelve configuración y versión, no perfil empresarial completo |
| [x] | Actualizar configuración y nombre mediante owner | `PUT /api/manage/config`; [saas.ts](./src/saas.ts) | El nombre es opcional; el presupuesto queda reservado a plataforma |
| [ ] | Endpoint completo de datos de empresa | **Parcial**: nombre en tenant; rubro/zona/moneda en JSON | Definir y exponer perfil. No existen dirección, teléfono comercial o datos fiscales en el modelo actual |
| [ ] | Formulario completo de empresa | **Parcial**: registro pide nombre/rubro; panel edita asistente y zona | Añadir edición empresarial y probar lectura/guardado desde UI |

## 4. Asistente, catálogo y operaciones

| Check | Entrega | API / componente | Qué falta / intervención |
|---|---|---|---|
| [x] | Entidad de asistente separada | `GET /api/assistant`; [migración](./migrations/0002_saas.sql) | Configuración única sigue en JSON del tenant; no duplicarla |
| [x] | Nombre, instrucciones e idioma configurables | [config.ts](./src/config.ts), `PUT /api/manage/config` | El formulario actual no expone todos los campos del schema |
| [x] | Rubros barbería, tienda y odontología | [config.ts](./src/config.ts), [plantillas](./src/industries/) | Odontología usa defaults de barbería adaptados; no tiene archivo JSON propio |
| [x] | Permisos de features/tools en backend | [config.ts](./src/config.ts), [modules.ts](./src/modules.ts); pruebas de módulos bloqueados | Guardar combinación consistente de tools y features |
| [ ] | Pantalla de habilitar/deshabilitar capacidades | **Parcial**: JSON administrable y validado | Falta selector funcional para owner; no confundir API con UI completa |
| [x] | Servicios/productos y precios | `GET/POST /api/offerings`, `DELETE /api/offerings/:id`; [modules.ts](./src/modules.ts) | UI básica usa IDs; mejorar experiencia para uso comercial |
| [x] | Horarios por día | `GET /api/hours`, `PUT /api/manage/hours`; [schedules.ts](./src/schedules.ts) | Un intervalo diario; sin excepciones/feriados |
| [x] | Disponibilidad y reservas | `/api/availability`, `/api/appointments`; pruebas de colisión y aislamiento | Un recurso por negocio, sin agenda externa |
| [x] | Cotizaciones con precios del servidor | `/api/quotations`; snapshots y pruebas de totales | Sin pagos ni facturación fiscal |

## 5. Conversaciones e IA

| Check | Entrega | API / componente | Qué falta / intervención |
|---|---|---|---|
| [x] | Contactos y conversaciones persistentes | [conversations.ts](./src/conversations.ts), SQL y pruebas | No es CRM completo |
| [x] | Bandeja e historial propio | `GET /api/conversations`, `GET /api/conversations/:id` | Paginación por timestamp+ID o secuencia; ampliar pruebas de volumen/empates |
| [x] | Simulador sin canal externo | `POST /api/simulator`; E2E de dos negocios | Vocabulario mock acotado y documentado; no WhatsApp real |
| [x] | Propuesta y confirmación de reserva/cotización | [conversations.ts](./src/conversations.ts); prueba de tool call con respuesta LLM simulada | Ampliar aceptación de fallos/concurrencia de escrituras |
| [x] | Pausa, respuesta humana y reanudación | `PATCH /api/conversations/:id`, `POST /api/conversations/:id/reply` | Handoff por reconocimiento de texto; no existe tool LLM `handoff` registrada |
| [x] | Exclusión por lease y rechazo de salida obsoleta | [test de fencing](./test/saas.test.ts) | No demuestra toda la semántica de fallos distribuidos |
| [ ] | OpenAI/OpenRouter conversacional real | **Contrato/mock** en [ai.ts](./src/ai.ts) | Validar modelo, herramientas, tokens y cobro real: M03 |
| [x] | Registro de tokens/tarifas/costo por llamada del motor nuevo | [ai.ts](./src/ai.ts), `GET /api/usage/details` | Tokens mock son estimados/simulados y costo cero |
| [x] | Reserva y límite preventivo del presupuesto | [ai.ts](./src/ai.ts); casos de presupuesto agotado y suite anterior de concurrencia | Ampliar prueba concurrente del adaptador nuevo; aprobar presupuesto: M02–M03 |
| [ ] | Consumo uniforme en todas las rutas IA | **Parcial**: `/api/chat` anterior usa otra contabilidad | Unificar/deprecar ruta antigua; no afirmar que toda llamada ya tiene el mismo detalle |
| [ ] | Límite total y recuperación de ejecución ante todos los crashes | **Parcial**: límites por llamada, bucle y lease | Verificar límite total, confirmación en curso y conciliación de reservas IA retenidas |

## 6. WhatsApp con Zernio

| Check | Entrega | API / componente | Qué falta / intervención |
|---|---|---|---|
| [x] | Recepción autenticada y cuenta → tenant | `POST /webhooks/zernio`; [channels.ts](./src/channels.ts) | Pruebas de firma falsa, cuenta desconocida, standby y muestras |
| [x] | Preparación de conexión y callback | `/api/manage/channel/connect`, `/complete`; [saas.ts](./src/saas.ts) | Contrato simulado rechaza perfil ajeno y consume estado una vez |
| [x] | Deduplicación, inbox, outbox y estado incierto | [channels.ts](./src/channels.ts), [conversations.ts](./src/conversations.ts) | La clave canónica interna es cuenta+ID de mensaje; no prometer exactly-once externo |
| [x] | Recuperación local ante fallo de notificación | [tests](./test/saas.test.ts), cron en [index.ts](./src/index.ts) | Inspección manual si una entrega queda incierta: M08 |
| [ ] | Queue/DLQ V1 desplegada y observada | **Pendiente externo**; handler y configuración de ejemplo existen | M04–M05; no queda validado por el deploy del piloto anterior |
| [ ] | Mensaje entrante y respuesta real en WhatsApp | **Pendiente obligatorio V1** | Credenciales, perfil, número y autorización: M03–M05 |
| [ ] | Estado remoto, reconexión y fallos del proveedor aceptados | **Parcial** | Probar desconexión, permisos, rate limit y conciliación con cuenta real |
| [ ] | Meta directo | **Fuera de la primera versión (P2)** | No bloquea Zernio; no implementado |

## 7. UI, suscripción, privacidad y operación

| Check | Entrega | Estado/evidencia | Qué falta / intervención |
|---|---|---|---|
| [x] | UI React con navegación y recorrido local principal | [frontend](./frontend/), [flujos](./docs/FLUJOS-UI.md), [E2E](./e2e/saas.spec.ts) | Inicio, signup/login, dashboard, bandeja, simulador, asistente, catálogo, agenda, integraciones, consumo y cuenta; validación real remota pendiente |
| [x] | Demo local con usuario y contraseña | Seed crea propietario `admin / admin`; `/auth/login` y sesión bloquean el usuario demo fuera de localhost/DEV_MODE | No es administrador de plataforma; el seed no resetea contraseñas existentes |
| [x] | Dashboard y estados de configuración | `/api/overview`; contadores propios e indicadores mock/configuración/WhatsApp pendiente | El indicador verde de mock no acredita LLM real; mapping Zernio no acredita entrega |
| [x] | Login por correo sin escribir tenant | Resuelve cuenta única; pide ID si hay varias cuentas con el mismo correo | Mantiene aislamiento y compatibilidad con login por tenant explícito |
| [ ] | UI comercial completa | **Parcial**; navegación y pantallas principales React implementadas | Perfil empresarial completo, selector de capacidades, consentimientos y traslado de operaciones avanzadas; aceptación remota pendiente |
| [x] | Trial, planes/cuotas y ciclo mock | [billing.ts](./src/billing.ts), `/api/billing`; tests de renovación/cancelación | Estados y eventos simulados; no pagos reales |
| [x] | Panel de consumo y alertas 80/100% | `GET /api/usage/details`, [UI](./src/ui.ts) | Alerta es dato/visualización en panel; no aviso externo |
| [ ] | Suscripción recurrente Culqi | **Pendiente P1** | Cuenta/condiciones/contrato real: M06 |
| [ ] | Email de activación/recuperación | **Pendiente P1** | No hay adaptador email; alta actual no verifica titularidad: M06 |
| [x] | Exportación y auditoría por tenant | `/api/manage/export`, `/api/manage/audit`; tests | Exportación JSON tiene límite; no equivale a backup completo |
| [x] | Redactar conversación / borrar negocio | [privacy.ts](./src/privacy.ts), rutas `/api/manage/...`, botones UI | Borrado/retención en proveedores y backups requiere proceso separado: M07 |
| [ ] | Política completa de retención | **Parcial** | Redacción de contenido a 30 días y limpiezas técnicas existen; no todo plazo propuesto del plan está aplicado |
| [x] | Scripts de verificación y CI configurados | [package.json](./package.json), [workflow](./.github/workflows/check.yml) | Archivo de CI no prueba ejecución en GitHub: M05 |
| [x] | Ensayo de backup/restore local | [script](./scripts/check-restore.ts), evidencia histórica | Remoto y RPO/RTO pendientes |
| [ ] | Rendimiento dentro del objetivo | **No acreditado**; carga histórica sin errores, p95 6,80–7,36 s | Objetivo inicial 2 s no cumplido en esa medición; falta perfilar y medir runtime real |
| [ ] | CPU Workers y disponibilidad/SLA comprobados | **Pendiente** | Node/Miniflare no mide CPU facturable de Workers; M05 |
| [ ] | Monitor/alertas externas e incidentes | **Pendiente P1** | Elegir destino y configurar: M06–M07 |
| [ ] | Aceptación con 2–3 negocios reales | **Pendiente** | M07 y validaciones reales antes de prometer operación comercial |

## 7.1. Consentimientos — P0 obligatorio, pendiente

Aceptación detallada en [RF-21](./docs/REQUISITOS.md#gestión-de-consentimientos--rf-21--p0-pendiente). Estas tareas son desarrollo pendiente, no funciones disponibles.

| Check | Entrega | Cierre verificable / intervención |
|---|---|---|
| [ ] | Modelo y migración incremental | Estado por tenant/contacto/canal/finalidad, historial y evidencia; contactos anteriores sin opt-in inferido |
| [ ] | Servicio y API de consulta/aceptación/retiro | Permisos de operador, evidencia e idempotencia; aislamiento entre negocios |
| [ ] | Opt-out recibido por mensaje | Baja determinista sin depender del LLM; reautorización explícita |
| [ ] | Control central de envíos | Bloquear envíos afectados de bot/operador, pendientes y reintentos; probar carreras con bajas |
| [ ] | Panel de consentimientos | Estado, finalidades, origen e historial; cambios manuales auditados |
| [ ] | Pruebas y privacidad | Aislamiento, replay, concurrencia, exportación/borrado y retención; textos/política requieren responsable antes de uso real |
| [ ] | Compatibilidad con Zernio | Verificar mecanismos reales de sincronización y aceptación con cuenta; no atribuirlos al mock |

## 8. Evidencia de esta revisión

Actualización React del 23/11/2026: `pnpm verify` aprobado (lint, TypeScript, **76 tests** y build de frontend/Worker sin desplegar). `pnpm test:e2e` aprobado: **3 pruebas**, incluyendo dos negocios aislados, reservas desde simulador y agenda, respuesta humana, demo/móvil y reingreso por email sin tenant. Dashboard inspeccionado visualmente en navegador. Servidor local en 8790; no se ha publicado la UI en el piloto remoto. La evidencia de abajo corresponde a la revisión documental anterior.

Código, rutas y SQL inspeccionados directamente. La suite ejecutada en esta entrega contiene **72 tests**; el total anterior de 71 quedó desactualizado al añadirse una prueba de ingestión concurrente. El resultado final de lint/tipos/build/E2E se registra al concluir la revisión, sin atribuir a tests unitarios cobertura de pantallas no recorridas.

Evidencia histórica, no repetida automáticamente en esta entrega: restore local con conteos/FK aprobados; carga de dos tenants/diez conversaciones sin cruces. El reporte local de carga más reciente encontrado indica p95 **6801 ms** y objetivo no cumplido. No representa rendimiento de producción.

## 9. Orden concreto para continuar

| Orden | Trabajo de desarrollo | Cierre verificable | ¿Necesita al usuario? |
|---|---|---|---|
| S01 | Completar perfil empresarial y formulario; decidir campos mínimos | Guardar/leer nombre y datos acordados; validación y prueba de aislamiento/API/UI | Solo definición de campos de negocio si se desea ampliar el mínimo |
| S02 | Resolver autenticación mantenida y recuperación | Implementación/migración probada sin romper cuentas; email según alcance | Cuenta email solo si se habilita envío real; desarrollo puede avanzar localmente |
| S03 | Revisar seguridad de confirmaciones, borrado y reintentos | Tests de escritura concurrente, expiración y fallos intermedios | No |
| S04 | Unificar IA/consumo y completar configuración de tools en UI | Todas las rutas reales registran uso; owner gestiona capacidades permitidas | Aprobar modelo/tarifa/budget solo al conectar proveedor |
| S05 | Perfilar rendimiento y cerrar huecos operativos | Métricas reproducibles, retención aplicada y tests de volumen | Remoto requiere M04–M05 |
| S05b | Implementar consentimientos RF-21 antes de S06 | SQL, API, bajas, control de envíos, UI y pruebas aprobadas | Política/textos para uso real; desarrollo local sin credenciales |
| S06 | Habilitar Zernio y LLM en entorno de aceptación | Dos negocios con recepción/respuesta real y datos aislados | M02–M05 |
| S07 | Primera aceptación comercial | Probar recorridos y recuperación con negocios reales | M07; cobros/email/monitor según decisión P1 |

**Dónde seguiría ahora:** S01 y S02, con S03 como revisión obligatoria antes de datos reales. El código base y las pruebas se conservan. No hace falta conectar Zernio para terminar esos trabajos.

## 10. Regla para mantener este tablero

Cuando cambie una fila: actualizar estado, endpoint/archivo, prueba específica y pendiente manual. Marcar `[x]` solo para el criterio escrito. Una pantalla construida no acredita su E2E; un contrato HTTP simulado no acredita una integración real; un deploy antiguo no acredita la V1. Mantener la historia en [PLAN](./PLAN.md), no convertirla en la única fuente de estado actual.
