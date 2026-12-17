# Documentación del proyecto

## Empezar aquí

Para navegar y probar como un cliente nuevo: [flujos de la UI React](./FLUJOS-UI.md), con accesos locales, mapa de pantallas y recorridos paso a paso. También hay una guía dentro del panel.

1. [Avance por funcionalidad](../AVANCE.md): qué está implementado, qué se probó, qué falta y quién interviene.
2. [Arquitectura y componentes](./ARQUITECTURA.md): responsabilidades, dependencias, flujos y diferencias entre local y remoto.
3. [Modelo y scripts de base de datos](./BASE-DE-DATOS.md): diagrama real, diccionario de tablas, restricciones y migraciones.
4. [Requisitos funcionales y no funcionales](./REQUISITOS.md): aceptación, trazabilidad y límites de la implementación.
5. [Intervención manual y puesta en marcha](./INTERVENCION-MANUAL.md): tareas del administrador y del dueño del negocio; dependencias externas.
6. [Operación V1](./OPERACION-V1.md): recuperación, borrado, backup/restore y pruebas locales.

El [README principal](../README.md) contiene comandos de arranque. El [plan](../PLAN.md) conserva alcance, fases y decisiones históricas. El [histórico del piloto](./PILOTO-HISTORICO.md) y la [operación del piloto](../OPERACION.md) describen la etapa anterior; no acreditan el despliegue de las funciones nuevas.

## Cómo leer los estados

**Local verificado** significa que existe código y una prueba aplicable; no significa listo para producción. **Parcial** indica una brecha concreta. **Contrato/mock** significa que se simula el servicio externo. **Pendiente** significa que falta implementación o aceptación. **Manual** identifica una acción de cuenta, credenciales o decisión de negocio que el código no sustituye.

La evidencia está en el código, migraciones y pruebas enlazadas. No se calcula porcentaje global: una prueba local aprobada no compensa una integración obligatoria sin validar.
