# Intervención manual y dependencias externas

No necesitas intervenir para seguir desarrollando las tareas locales. Esta lista identifica acciones que el código no sustituye y cuándo son necesarias. No compartir claves por chat ni guardarlas en documentos o JSON del negocio.

| ID | Acción y responsable | Cuándo hace falta | Entrega que permite continuar | Estado en esta revisión |
|---|---|---|---|---|
| M01 | Operador instala Node/pnpm, dependencias y Chromium, copia el ejemplo solo si falta configuración local | Para ejecutar el proyecto desde otra máquina | `pnpm setup`, `pnpm dev`, `pnpm verify`, `pnpm test:e2e` | Entorno local y pruebas disponibles; no requiere cuentas externas |
| M02 | Administrador SaaS define credencial de plataforma, plan y presupuesto autorizado por negocio | Antes de gasto real o administración remota | Secret nuevo y configuración administrada; presupuesto positivo solo a negocios aprobados | Las altas públicas empiezan en cero; no se inspeccionaron secretos en esta revisión |
| M03 | Titular de cuentas proporciona acceso a Zernio y LLM, escoge modelo y aprueba tarifas vigentes | Validación externa de IA/WhatsApp | Secrets instalados en entorno de aceptación; permisos inbox, perfil y número aptos | No hay evidencia en esta revisión de integración real verificada; no se asume que no tengas cuentas |
| M04 | Dueño del negocio autoriza su WhatsApp por el flujo de Zernio/Meta | Al conectar cada negocio | Cuenta/perfil/número pertenecientes al negocio y mapping verificado | Debe ejecutarlo el titular; la autorización del número no se reemplaza con mock |
| M05 | Titular Cloudflare autoriza entorno dedicado; provisiona D1, Queue y DLQ, URL HTTPS y secretos; configura webhook y CI | Antes de aceptación remota/despliegue V1 | Migraciones, bindings, cron, worker/consumer y URL pública probados | Hay ejemplo y piloto anterior, no aceptación remota de esta V1 |
| M06 | Responsable comercial decide si habilita cobros/email/alertas; da acceso a Culqi/proveedor email/destino monitor | P1 o antes de venta según alcance elegido | Contratos y credenciales; modelo de cobro/cancelación y mensajes reales | Adaptadores reales no implementados; no basta con pegar claves |
| M07 | Responsable comercial y de datos acepta aviso/finalidad/retención/proveedores, soporte e incidentes y elige 2–3 negocios reales | Antes de tratar datos reales o prometer servicio comercial | Criterios de aceptación y operación aprobados; pruebas con propietarios | Requiere decisión humana; las pruebas técnicas no certifican cumplimiento |
| M08 | Operador concilia envío `uncertain` con historial del proveedor, o decide reintento de un evento fallido tras investigarlo | Solo si ocurre una incidencia | Resultado comprobado y registrado; sin reenvío ciego | Ruta de conciliación existe; operación real no ensayada |

## Lo que ya puedes hacer sin estas cuentas

Crear un negocio desde la UI; añadir un servicio y horario; simular consultas; preparar y confirmar una reserva; consultar historial; derivar a humano; probar suscripción simulada; exportar, redactar o borrar datos locales; ejecutar pruebas de aislamiento, migraciones y restauración local.

## Orden de conexión real

1. Terminar las brechas locales priorizadas en [AVANCE](../AVANCE.md), sin esperar credenciales.
2. Aprobar un entorno de aceptación dedicado y completar M02, M03 y M05. El [ejemplo remoto](../wrangler.production.example.toml) contiene placeholders; no es un entorno provisionado.
3. El dueño completa M04. Configurar y verificar webhook firmado; registrar recepción y respuesta real sin publicar contenido ni secretos en evidencias.
4. Habilitar modelo/tarifa/presupuesto explícitos. Verificar tool call, confirmación, tokens, costo y límite real.
5. Repetir con dos negocios, cuenta/conversación de cada uno y pruebas de acceso cruzado; comprobar restauración y monitor.
6. Completar aceptación comercial/privacidad M07 y decidir P1 en M06.

## Qué puede y qué no puede darse por terminado

- Un adaptador simulado permite probar el dominio, no demuestra que el plan de Zernio permita usar inbox o que un número esté autorizado.
- Un archivo de deploy o una ejecución dry-run no crea colas ni aplica migraciones remotas.
- Un secreto configurado no acredita que el proveedor haya respondido correctamente.
- No se realizaron compras, mensajes reales ni despliegues como parte de esta revisión documental.

Responsables técnicos pueden implementar perfil empresarial, autenticación, pruebas y mejoras de rendimiento con datos sintéticos. Una decisión rutinaria de desarrollo no debe convertirse en una solicitud de permiso innecesaria.
