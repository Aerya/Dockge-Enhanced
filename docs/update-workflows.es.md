# Flujos de actualización manual

[English](update-workflows.md) · [Français](update-workflows.fr.md) · [Deutsch](update-workflows.de.md) · [Español](update-workflows.es.md) · [简体中文](update-workflows.zh-CN.md)

Un administrador puede añadir la extensión Compose `x-dockge-update` en el nivel superior para que **Update** y **Pull & Recreate** ejecuten un flujo ordenado. Sin extensión se mantiene el comportamiento habitual. Se conservan las imágenes oficiales mediante scripts montados en solo lectura, sin socket Docker en la aplicación.

## Configuración y ejecución

Haga ejecutable el script (`chmod 755 update-workflow-nextcloud.sh`) y móntelo también en **app** en `/docker-entrypoint-hooks.d/before-starting/90-dockge-maintenance.sh:ro`. Sin argumentos restablece el mantenimiento propiedad del flujo después de la migración de la imagen y antes de PHP-FPM. Despliegue ambos montajes antes de activar el flujo; se usan los hooks oficiales sin sustituir el entrypoint.

Combine el [ejemplo Nextcloud](../extra/examples/update-workflow-nextcloud.yaml) con el Compose existente. Monte el [script](../extra/examples/update-workflow-nextcloud.sh) en **app** como `./update-workflow-nextcloud.sh:/opt/dockge/update-workflow.sh:ro` y despliegue ese montaje antes de activar el flujo. Conserve almacenamiento, credenciales, definiciones y etiquetas. La comprobación cron solo verifica que el proceso exista; añada una prueba específica si hace falta.

La versión `1` exige `services` ordenados y un hook `readiness` por servicio. `stop` identifica trabajadores del grupo; `before`, `after` y `failure` son listas opcionales. Cada hook contiene `service`, `command` como matriz argv y opcionalmente `user`, `workingDir`, `timeoutSeconds` (60 por defecto, entre 1 y 600). Máximo ocho servicios y dieciséis hooks por fase. Para usar shell indique `sh -ec`. Las pruebas readiness deben ser repetibles y de solo lectura; su plazo es un presupuesto de sondeo, con un máximo de diez segundos por ejecución y posible sobrecarga de inspección/cliente.

El flujo valida contenedores activos de una réplica con imagen, descarga y protege imágenes, ejecuta `before`, detiene trabajadores y recrea los servicios en orden con `--no-deps`, esperando cada prueba. Las referencias compartidas se resuelven una vez y se fijan mediante IDs inmutables en un override temporal. No se recrean bases/proxys no seleccionados. Incluya los dependientes de namespace en el grupo. Se requiere `timeout` dentro del contenedor para terminar realmente el comando; los hooks no deben separarse en segundo plano ni delegar tareas ilimitadas.

`after` solo se ejecuta tras superar readiness. En caso de error se omiten los hooks de éxito; se intenta `failure` si comenzó `before`. No se desactiva mantenimiento, reinician trabajadores ni revierte la base implícitamente. Progreso/auditoría muestran fase y estado, ocultando comandos y salidas. `DOCKGE_UPDATE_ID` identifica la operación. No incluya secretos en argumentos ni registros.

## Alcance y recuperación

Esta primera implementación solo cubre Update manual de stack en la instancia anfitriona; actualice también los agentes vinculados. Se rechazan actualizaciones por servicio, ImageWatcher (incluso manuales) y API/webhook; la supervisión continúa. Start, Stop, Restart, Recreate, acciones de ciclo de vida programadas y Docker directo mantienen su significado sin ejecutar hooks. Desactive programaciones/auto-heal incompatibles y coordine scripts de copia externos. Se conservan las reservas internas stack/Docker; no hay bloqueo externo del host ni copia automática de base.

Solo los administradores deberían editar hooks. Un permiso delegado Update para todo el stack autoriza ese flujo configurado, incluidos hooks de otros servicios; los permisos por servicio no lo eluden. El ejemplo Nextcloud rechaza mantenimiento preexistente y registra su propiedad. El entrypoint gestiona actualizaciones compatibles; compruebe compatibilidad y copias antes de usarlo.

La última operación se guarda con modo 0600 en `/app/data/update-workflows/<SHA256-de-la-ruta-absoluta-del-stack>.json`. Un registro fallido/incompleto bloquea reintentos; después de reiniciar, `running` significa interrumpido. Inspeccione contenedores, registros, copias, fase y marcador Nextcloud `config/.dockge-update-owner`. Recupere deliberadamente la aplicación antes de borrar únicamente su registro y marcador. Nunca los borre ni desactive mantenimiento automáticamente al arrancar. Los registros completados se sustituyen y no se acumulan. Pruebe una restauración completa; retener imágenes no recupera datos.
