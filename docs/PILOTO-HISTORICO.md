# MVP SaaS: plan y checklist

## Decisión de alcance: primera versión funcional

Decisión del usuario, 19/11/2026: Zernio es la integración de mensajería obligatoria para la primera versión. Meta WhatsApp Cloud API directa queda para una etapa posterior y no es requisito de esa entrega.

Esta decisión amplía el alcance del piloto documentado abajo, que todavía no incluye canales externos. No implica que Zernio ya esté implementado o verificado.

- [ ] Verificar en la documentación oficial de Zernio las capacidades de WhatsApp, requisitos de cuenta, recepción, envío y autenticación de webhooks antes de implementar; no asumir endpoints ni funciones.
- [ ] Implementar el adaptador Zernio con resolución confiable del tenant, protección de credenciales, validación de webhooks, deduplicación y manejo de fallos según las capacidades verificadas del proveedor.
- [ ] Conectar Zernio al flujo compartido de conversaciones, IA y capacidades de negocio, con datos aislados por tenant.
- [ ] Mantener un adaptador simulado para ejecutar el E2E local sin credenciales externas.
- [ ] Verificar recepción y respuesta reales por Zernio con credenciales válidas antes de declarar terminada la integración de la primera versión. Sin credenciales, registrar la validación real como pendiente; el mock no la sustituye.

## Arquitectura

```text
Navegador / Postman
        │ Sesión HttpOnly / Bearer API key
        ▼
Cloudflare Worker (Hono)
  ├─ autenticación → tenant + usuario/rol o integración
  ├─ planes/cuotas · idempotencia · auditoría · cron de limpieza
  ├─ configuración JSON validada → módulos y tools permitidos
  ├─ catálogo/precios · citas · cotizaciones · chat de prueba
  └─ D1 compartida: claves/FK compuestas y filtros por tenant_id
```

Un Worker y una D1 para el MVP. Sin Durable Objects, Vectorize, R2 ni canales externos. Dos rubros: barbería y tienda. Plantillas JSON por industria en código; copia efectiva versionada por tenant en D1. Las claves y los secretos van fuera del JSON.

Chat simulado determinista para validación local; proveedor OpenRouter opcional. El servidor controla las herramientas y las escrituras, no el prompt. UI simple y API para Postman. Presupuesto mensual por tenant; las llamadas reales reservan presupuesto antes de consultar el proveedor.

## Ejecución

- [X] Copiar el proyecto sin Git, dependencias, datos remotos ni secretos.
- [X] Reducir dependencias y código al MVP; conservar atribución MIT.
- [X] Definir dos plantillas JSON, validación y permisos. Tests de configuración.
- [X] Crear esquema D1 con aislamiento por tenant, credenciales y datos demo. Tests de persistencia y autenticación.
- [X] Implementar precios/catálogo por tenant. Tests de CRUD y aislamiento.
- [X] Implementar citas locales sin Cal.com. Tests de disponibilidad y colisiones.
- [X] Implementar cotizaciones con precios del catálogo. Tests de totales y aislamiento.
- [X] Implementar chat simulado y tools autorizadas; IA real opcional. Tests de módulos, presupuesto y fallos.
- [X] Crear UI mínima para tenants y administración; documentación y colección Postman sin secretos.
- [X] Probar flujos completos de ambos rubros, desactivación de módulos e intentos de acceso cruzado.
- [X] Ejecutar typecheck, suite, dry run y comprobaciones HTTP en localhost.
- [X] Registrar comandos reproducibles y resultado final.

Marcar con X solo después de implementar y verificar. Si una dependencia obligatoria bloquea el siguiente paso, registrar el bloqueo y detener esa cadena. La primera etapa fue local; la segunda incorpora un piloto Cloudflare autorizado por el usuario, con recursos exclusivos.

## Fuera del MVP

Checkout y cobros automáticos, WhatsApp, archivos, RAG, agenda externa, CRM, emails automáticos, MFA y roles personalizados por industria. Las claves demo no se utilizan en producción.

## Segunda etapa: piloto SaaS operable

Reanudado el 19/11/2026. Dependencias actualizadas y lockfile consistente; auditoría completa sin vulnerabilidades conocidas. Login/activación owner comprobados en navegador local. Documentación de operación y colección Postman ampliadas. Publicado en Cloudflare con D1 exclusiva; pruebas remotas de ambos rubros aprobadas.

- [X] Usuarios por tenant, invitaciones de un uso, contraseñas, sesiones y roles owner/member/viewer; tests.
- [X] Administración de usuarios y claves, recuperación administrada y exportación del tenant; tests.
- [X] Planes manuales, estado de suscripción, cuotas y rate limiting persistente; tests.
- [X] Idempotencia de operaciones, auditoría y limpieza programada; tests.
- [X] UI de login y administración del negocio; validación en navegador.
- [X] Migraciones reproducibles, CI y guía breve de operación/recuperación.
- [X] Suite completa, tipos y build; recursos Cloudflare propios y smoke tests si hay acceso.

Cobros y alta se administran manualmente durante el piloto. No se incluye checkout, envío de email ni integración de WhatsApp en esta etapa.

### Resultado del piloto

- Worker: https://saas-asistente-pilot.fernandosanchosamata.workers.dev/.
- D1: `saas_asistente_pilot`, migración inicial aplicada y base separada de otros clientes.
- Tokens nuevos en archivos locales ignorados; ninguna clave heredada.
- Pruebas remotas: activación/login de propietarios, cookies Secure, precios aislados, chat mock, reserva/cancelación y cotización de PEN 24.00 con replay sin duplicado.
- Corregidos y probados: cambio de contraseña concurrente con recuperación administrativa y cabeceras de seguridad en respuestas idempotentes.
- Logs y trazas habilitados; cron de limpieza confirmado por API. CI y deploy manual preparados, todavía sin repositorio GitHub conectado.
- Verificación final: 53 tests, typecheck, build y auditoría completa aprobados. `pnpm run deploy` completado; localhost disponible en http://127.0.0.1:8790/.
- Pendientes externos: canal de alertas/monitor, dominio propio si se desea, email, cobros y credenciales IA reales. El alcance sigue siendo un piloto, no una operación comercial completa.

## Resultado de la primera etapa local

- 31 tests aprobados: configuracion, API/D1 y artefactos locales.
- Typecheck y build dry run correctos; sin despliegue remoto.
- Navegador local: barberia reserva/cancela; tienda cotiza dos cuadernos por PEN 24.00.
- Tests de modulos deshabilitados, acceso cruzado, concurrencia y presupuesto aprobados.
- Setup local repetido correctamente; health HTTP responde ok.
- Comandos reproducibles y limites documentados en [README](./README.md).
