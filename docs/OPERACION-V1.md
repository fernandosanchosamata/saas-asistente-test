# Operación de la versión local

## Validación y arranque

Carga sintética aislada: `pnpm exec tsx scripts/check-load.ts`. Usa dos negocios y diez conversaciones concurrentes con IA mock; verifica respuestas sin cruces, mide wall time/p95 y guarda `.wrangler/load-report.json`. La CPU del proceso Node no equivale a CPU facturable de Workers. El objetivo inicial de 2 s no es garantía: registrar también resultados que no lo alcancen y medir por separado en el entorno desplegado autorizado.

`pnpm install --frozen-lockfile`, `pnpm setup`, `pnpm dev`. Configurar variables desde el ejemplo, sin sobrescribir secretos existentes. `pnpm verify` y `pnpm test:e2e` son las puertas de calidad. E2E utiliza puerto 8792 y estado separado; nunca apunta a D1 remota.

## Recuperación

Inbox conserva trabajo antes de notificar la cola. Cron vuelve a notificar eventos pendientes; cinco intentos fallidos dejan el evento para inspección. No borrar eventos para forzar reintentos: eso pierde la deduplicación. Queue puede repetir mensajes; herramientas con escritura usan IDs estables. Un lease impide procesamiento simultáneo de la conversación.

Outbox `uncertain` significa que el proveedor pudo aceptar el envío. Consultar la conversación en Zernio antes de decidir; ausencia de un mensaje no prueba que no se envió. Owner puede registrar el resultado con `POST /api/manage/outbox/:id/reconcile`, cuerpo `{"outcome":"sent"}` o `failed`. No hay reenvío automático de resultados inciertos.

## Privacidad

`DELETE /api/manage/conversations/:id/content` permite al owner redactar texto y nombre visible; conserva identificadores y comprobantes para impedir replays. Rechaza conversaciones en procesamiento o entregas sin resolver. Cron aplica redacción tras 30 días de inactividad. **Es redacción de contenido, no eliminación integral de datos personales**: identificadores externos, citas y cotizaciones tienen su propio ciclo y requieren revisión antes de incorporar datos reales. No certificar cumplimiento legal a partir de esta función.

## Respaldo y restauración

Ensayo local reproducible: `pnpm exec tsx scripts/check-restore.ts`. Exporta la D1 local a un archivo ignorado, importa en un estado nuevo, compara conteos de tenants/servicios/citas/conversaciones y ejecuta foreign_key_check. Nunca sobrescribe el origen ni accede a remoto.

Eliminación integral del negocio: owner envía `DELETE /api/manage/business` con `{"confirmTenantId":"ID_DEL_NEGOCIO"}` después de exportar lo que necesite conservar. Borra usuarios, credenciales y datos de negocio; bloquea procesamiento activo y envíos inciertos. Solo conserva hashes irreversibles de eventos por 60 días para prevenir replay. No elimina copias ya retenidas por Zernio, el proveedor LLM ni backups; aplicar su procedimiento y ciclo de retención por separado.

Exportar D1 con Wrangler a una ubicación fuera de Git. Restaurar siempre a una base nueva, aplicar/verificar migraciones, comprobar conteos e integridad y ejecutar aislamiento antes de cambiar bindings. El test de migraciones verifica upgrade con datos y backfill; no sustituye un ensayo remoto de backup/restore. Nunca importar sobre la base activa para probar recuperación.

## Habilitar proveedores

OpenAI necesita secreto, modelo y tarifas administrativas vigentes. Nuevos tenants tienen presupuesto cero; la plataforma lo habilita explícitamente. Zernio necesita API key, secreto HMAC, URL pública HTTPS, perfil y autorización WhatsApp. No pegar claves en el panel ni guardarlas en configuración JSON. Configurar webhook para `message.received`; el manejador persiste y responde sin esperar al LLM. Un mensaje en standby no activa el bot.

La configuración local tiene Queue emulada. Antes de publicar hay que provisionar colas y DLQ dedicadas, añadir sus bindings a configuración remota y probar cron/consumer. No desplegar el archivo local contra producción. La publicación y los gastos siguen requiriendo autorización.

## Diferencias pendientes de producción

Email/Culqi/alertas externas no integrados; billing mock no cobra. Auth conserva implementación del piloto basada en Web Crypto y sesiones, no Better Auth. Validación real de proveedores, medición de carga/CPU, restauración remota y revisión de privacidad requieren cuenta/entorno y no se presentan como completadas por las pruebas locales.
