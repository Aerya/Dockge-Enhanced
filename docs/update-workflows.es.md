# Flujos de actualización manual

[English](update-workflows.md) · [Français](update-workflows.fr.md) · [Deutsch](update-workflows.de.md) · [Español](update-workflows.es.md) · [简体中文](update-workflows.zh-CN.md)

Un administrador añade la extensión Compose de nivel superior `x-dockge-update` para que **Update** y **Pull & Recreate** ejecuten un flujo ordenado. Sin extensión se conserva el comportamiento habitual. Se mantienen las imágenes oficiales; los scripts se montan en solo lectura, sin socket Docker en la aplicación.

## Configuración y ejecución

Haga ejecutable el script (`chmod 755 update-workflow-nextcloud.sh`) y móntelo también en **app** como `/docker-entrypoint-hooks.d/before-starting/90-dockge-maintenance.sh:ro`. Sin argumentos, reactiva el mantenimiento que pertenece al flujo después de las migraciones de la imagen y antes de PHP-FPM. Despliegue ambos montajes antes de activar el flujo; se usan los hooks oficiales sin sustituir el entrypoint.

Integre el [ejemplo Nextcloud](../extra/examples/update-workflow-nextcloud.yaml) en el Compose existente. Monte el [script](../extra/examples/update-workflow-nextcloud.sh) en **app** con `./update-workflow-nextcloud.sh:/opt/dockge/update-workflow.sh:ro` y despliegue el montaje antes de activar el flujo. Conserve almacenamiento, credenciales, definiciones y etiquetas de imagen. La prueba de cron solo comprueba que exista su proceso; amplíela si es necesario.

La versión `1` exige `services` en el orden deseado y un hook `readiness` por servicio. `stop` contiene workers del grupo; `before`, `after` y `failure` son listas opcionales. Cada hook especifica `service`, `command` como array argv y, opcionalmente, `user`, `workingDir` y `timeoutSeconds` (60 por defecto, 1–600). Máximo: ocho servicios y dieciséis hooks por fase. Use explícitamente `sh -ec` para un shell. Las sondas readiness deben ser repetibles y de solo lectura; su plazo es un presupuesto de sondeo, con diez segundos como máximo por ejecución y posible tiempo adicional de inspección y del cliente.

El flujo valida servicios de una réplica basados en imágenes y contenedores activos, descarga y protege las imágenes, ejecuta `before`, detiene los workers y recrea los servicios en orden con `--no-deps`, esperando cada sonda. Las referencias compartidas se resuelven una vez y se fijan por identificador inmutable en un override temporal. No se recrean bases de datos ni proxies no seleccionados. Incluya en el grupo todos los dependientes de namespaces. Se exige `timeout` dentro de los contenedores para terminar los comandos; los scripts no deben desacoplarse ni delegar trabajo sin límite.

`after` solo se ejecuta después de comprobar la disponibilidad. Si hay un fallo, se omiten los hooks de éxito; se intenta `failure` si comenzó `before`. No se desactiva implícitamente el mantenimiento, no se reinician workers ni se restaura la base de datos. El progreso y la auditoría ocultan comandos y salidas, mostrando fase y estado. `DOCKGE_UPDATE_ID` identifica la operación. No incluya secretos en argumentos ni registros.

## Alcance y recuperación

Esta versión solo cubre Update manual de stack en la instancia que lo aloja; actualice también los agentes vinculados. Las actualizaciones por servicio, ImageWatcher (incluso manuales) y API/webhook rechazan estos stacks; la detección continúa. Start, Stop, Restart, Recreate, las acciones de ciclo de vida programadas y los comandos Docker directos conservan su significado y no ejecutan hooks. Desactive programaciones/auto-heal incompatibles y coordine las copias externas. Se mantienen las reservas internas de stack/Docker; no se añade bloqueo externo del host ni copia automática de la base de datos.

Solo los administradores deberían modificar los hooks. El permiso Update de todo el stack delega el flujo configurado, incluidos los hooks de otros servicios; un permiso por servicio no permite eludirlo. El ejemplo Nextcloud rechaza un mantenimiento preexistente y registra su propietario. El entrypoint de la imagen gestiona las migraciones compatibles; compruebe compatibilidad y copias antes de usarlo.

El último estado se guarda con modo 0600 en `/app/data/update-workflows/<SHA256-de-la-ruta-absoluta-del-stack>.json`. Un estado fallido/incompleto bloquea otro intento; después de reiniciar, `running` significa interrumpido. Inspeccione contenedores, registros, copias, fase y marcador Nextcloud `config/.dockge-update-owner`. Recupere deliberadamente la aplicación antes de eliminar únicamente su diario y marcador para reintentar. Nunca los elimine automáticamente al iniciar ni desactive automáticamente el mantenimiento. El diario completado se sustituye en la siguiente ejecución. Pruebe una restauración completa; conservar una imagen no restaura los datos.
