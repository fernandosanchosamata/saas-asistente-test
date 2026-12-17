# Flujos para probar el producto

La interfaz principal es React + TypeScript, compilada con Vite y servida por el mismo Worker que la API. No utiliza Astro. Los datos se guardan en D1; la sesión usa una cookie HttpOnly. El panel anterior conserva temporalmente funciones avanzadas en `/legacy`.

## Arranque y accesos locales

Desde la raíz del proyecto:

```powershell
pnpm install --frozen-lockfile
if (!(Test-Path .dev.vars)) { Copy-Item .dev.vars.example .dev.vars }
pnpm setup
pnpm dev
```

Abrir [localhost](http://127.0.0.1:8790). `pnpm dev` compila React y arranca Wrangler; `pnpm dev:ui` en otra terminal recompila al modificar el frontend (recargar el navegador después). `pnpm build` compila React y valida el Worker sin publicar. No se ha desplegado esta interfaz en el piloto remoto.

| Acceso | Uso |
|---|---|
| `admin` / `admin` | Propietario del negocio demo `barberia_001`, creado por el seed local. No es administrador de plataforma. Se rechaza fuera de localhost o con `DEV_MODE` distinto de `1`, incluso usando la cookie o el email demo. |
| Cuenta nueva | Registro con nombre, rubro, correo y contraseña de al menos 12 caracteres. Crea negocio/tenant/asistente/trial y abre sesión automáticamente. |
| Cuenta existente | Login por correo y contraseña. Solo si ese correo pertenece a varios negocios se requiere especificar el tenant. |

El seed no restablece contraseñas existentes. Si cambias la contraseña demo, el acceso utiliza la nueva contraseña. No se incluyen credenciales reales en el frontend.

## Mapa de navegación

```mermaid
flowchart TD
 Inicio --> Registro
 Inicio --> Login
 Registro --> Dashboard[Resumen / dashboard]
 Login --> Dashboard
 Dashboard --> Asistente
 Dashboard --> Catalogo[Servicios y productos]
 Dashboard --> Agenda[Agenda y horarios]
 Dashboard --> Simulador
 Simulador --> Bandeja
 Dashboard --> Integraciones
 Dashboard --> Consumo[Consumo y plan]
 Dashboard --> Cuenta[Cuenta y equipo]
 Cuenta --> Avanzado[Herramientas avanzadas]
 Dashboard --> Guia[Guía del producto]
 Dashboard --> Salir[Cerrar sesión]
 Salir --> Login
```

Las rutas de pantalla usan `/#/dashboard`, `/#/inbox`, `/#/simulator`, `/#/assistant`, `/#/catalog`, `/#/schedule`, `/#/integrations`, `/#/usage`, `/#/account` y `/#/guide`. Recargar conserva la sesión; cerrar sesión la revoca en servidor.

## Recorrido A: explorar sin registrarse

1. Abrir Inicio y pulsar **Entrar a la demo**.
2. Iniciar sesión con `admin` / `admin`.
3. En Resumen, revisar contadores y pasos de configuración. No son cifras decorativas: vienen de `/api/overview` y de los datos de ese tenant.
4. Entrar en Integraciones: IA simulada disponible y WhatsApp pendiente, salvo que el entorno ya tenga otra configuración.
5. Abrir Simulador, consultar precios y revisar la conversación en Bandeja.

La demo modifica datos locales persistentes. No reinicia el catálogo ni el historial al salir.

## Recorrido B: probar como cliente nuevo

1. Cerrar sesión si hay una abierta. En Inicio, pulsar **Crear mi negocio**.
2. Completar nombre, rubro, correo y contraseña. El servidor genera el tenant; no hay que inventarlo.
3. El dashboard muestra la bienvenida con el tenant y los pasos pendientes. Un registro nuevo no tiene catálogo ni conversaciones.
4. En **Asistente**, guardar nombre, instrucciones y zona horaria.
5. En **Servicios y productos**, agregar un servicio con precio y duración. Para repetir el ejemplo textual, desplegar Referencia e indicar `consulta` como ID.
6. En **Agenda y horarios**, marcar días abiertos y guardar. Para el ejemplo de abajo debe estar abierto el martes a las 09:00 en America/Lima o America/Bogota.
7. En **Simulador**, consultar precios. Usar la sugerencia de reserva o enviar `reservar consulta 2040-01-03T09:00:00-05:00 nombre: Ana` y después `CONFIRMAR`. La reserva se crea realmente en D1 local; ese horario debe estar libre.
8. En **Agenda**, comprobar la reserva. En **Bandeja**, seleccionar el cliente y leer el historial.
9. Pulsar **Tomar conversación**, responder como operador y luego **Reanudar asistente** si corresponde.
10. Consultar **Consumo y plan**; las operaciones de suscripción son mock y no cobran.
11. Cerrar sesión e ingresar por correo/contraseña. Recargar y comprobar que persisten negocio, historial y reservas.

## Estados de integración

| Indicador | Significado |
|---|---|
| Verde: IA simulada disponible | El motor mock se puede usar; no hay conexión LLM real ni gasto de proveedor. |
| LLM configurado · sin verificar | Hay clave y tarifas configuradas. No se ha certificado conectividad ni ejecución real. Presupuesto cero bloquea llamadas reales. |
| LLM pendiente | Falta configuración administrativa. |
| WhatsApp pendiente | No hay una cuenta Zernio activa vinculada a este negocio. |
| WhatsApp vinculado · validar envío | Hay mapping local activo; todavía requiere comprobar recepción/respuesta reales. |

El propietario puede iniciar la autorización Zernio cuando la plataforma tenga credenciales. La configuración de secretos y presupuesto es administrativa. Nunca se muestran claves del proveedor en respuestas ni componentes.

## Límites que siguen abiertos

- Opt-in / Opt-out: RF-21 pendiente; la pantalla de guía lo informa.
- Perfil empresarial completo, selector de capacidades y recuperación pública por email pendientes.
- Herramientas de activación, API keys, auditoría, cotizaciones directas y borrado continúan en `/legacy`; no se han eliminado.
- La conexión Zernio/LLM real y la operación comercial completa siguen sujetas a las validaciones del [checklist](../AVANCE.md).

## Evidencia

[Pruebas E2E](../e2e/saas.spec.ts): dos negocios aislados recorren registro/configuración/catálogo/horario/reserva/bandeja/humano/recarga; demo local y navegación móvil; registro seguido de logout y login por correo sin tenant. Pruebas API cubren el rechazo remoto de usuario/cookie demo y la resolución de cuentas por correo.
