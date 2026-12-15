# Flujos de actualización de stacks

[English](update-workflows.md) · [Français](update-workflows.fr.md) · [Deutsch](update-workflows.de.md) · [Español](update-workflows.es.md) · [简体中文](update-workflows.zh-CN.md)

Un administrador añade la extensión Compose de nivel superior `x-dockge-update` para que **Update** y **Pull & Recreate** ejecuten un flujo ordenado. Sin extensión se conserva el comportamiento habitual. Se mantienen las imágenes oficiales; los scripts se montan en solo lectura, sin socket Docker en la aplicación.

## Configuración y ejecución

Haga ejecutable el script (`chmod 755 update-workflow-nextcloud.sh`) y móntelo también en **app** como `/docker-entrypoint-hooks.d/before-starting/90-dockge-maintenance.sh:ro`. Sin argumentos, reactiva el mantenimiento que pertenece al flujo después de las migraciones de la imagen y antes de PHP-FPM. Despliegue ambos montajes antes de activar el flujo; se usan los hooks oficiales sin sustituir el entrypoint.

Integre el [ejemplo Nextcloud](../extra/examples/update-workflow-nextcloud.yaml) en el Compose existente. Monte el [script](../extra/examples/update-workflow-nextcloud.sh) en **app** con `./update-workflow-nextcloud.sh:/opt/dockge/update-workflow.sh:ro` y despliegue el montaje antes de activar el flujo. Conserve almacenamiento, credenciales, definiciones y etiquetas de imagen. La prueba de cron solo comprueba que exista su proceso; amplíela si es necesario.

La versión `1` exige `services` en el orden deseado y un hook `readiness` por servicio. `stop` contiene workers del grupo; `before`, `after` y `failure` son listas opcionales. Cada hook especifica `service`, `command` como array argv y, opcionalmente, `user`, `workingDir` y `timeoutSeconds` (60 por defecto, 1–600). Máximo: ocho servicios y dieciséis hooks por fase. Use explícitamente `sh -ec` para un shell. Las sondas readiness deben ser repetibles y de solo lectura; su plazo es un presupuesto de sondeo, con diez segundos como máximo por ejecución y posible tiempo adicional de inspección y del cliente.

El flujo valida servicios de una réplica basados en imágenes y contenedores activos, descarga y protege las imágenes, ejecuta `before`, detiene los workers y recrea los servicios en orden con `--no-deps`, esperando cada sonda. Las referencias compartidas se resuelven una vez y se fijan por identificador inmutable en un override temporal. No se recrean los servicios externos al grupo del flujo. Incluya en el grupo todos los dependientes de namespaces. Se exige `timeout` dentro de los contenedores para terminar los comandos; los scripts no deben desacoplarse ni delegar trabajo sin límite.

`after` solo se ejecuta después de comprobar la disponibilidad. Si hay un fallo, se omiten los hooks de éxito; se intenta `failure` si comenzó `before`. No se desactiva implícitamente el mantenimiento, no se reinician workers ni se restaura la base de datos. El progreso y la auditoría ocultan comandos y salidas, mostrando fase y estado. `DOCKGE_UPDATE_ID` identifica la operación. No incluya secretos en argumentos ni registros.

## Alcance y recuperación

**Update** ejecuta el flujo en la instancia que aloja el stack. ImageWatcher automático requiere `automatic: true`; omitirlo o usar `false` mantiene la protección manual. Se siguen rechazando actualizaciones por servicio, de imagen manuales y por API/webhook. Start, Stop, Restart, Recreate, acciones de ciclo de vida programadas y Docker directo conservan su significado sin hooks. Actualice también los agentes vinculados. Coordine copias externas y desactive tareas/auto-heal incompatibles; no hay bloqueo del host ni dump implícitos.

Solo los administradores deberían modificar los hooks. El permiso Update de todo el stack delega el flujo configurado, incluidos los hooks de otros servicios; un permiso por servicio no permite eludirlo. El ejemplo Nextcloud rechaza un mantenimiento preexistente y registra su propietario. El entrypoint de la imagen gestiona las migraciones compatibles; compruebe compatibilidad y copias antes de usarlo.

El último estado se guarda con modo 0600 en `/app/data/update-workflows/<SHA256-de-la-ruta-absoluta-del-stack>.json`. Un estado fallido/incompleto bloquea otro intento; después de reiniciar, `running` significa interrumpido. Inspeccione contenedores, registros, copias, fase y marcador Nextcloud `config/.dockge-update-owner`. Recupere deliberadamente la aplicación antes de eliminar únicamente su diario y marcador para reintentar. Nunca los elimine automáticamente al iniciar ni desactive automáticamente el mantenimiento. El diario completado se sustituye en la siguiente ejecución. Pruebe una restauración completa; conservar una imagen no restaura los datos.

## Actualizaciones automáticas y coordinación externa

Añada `automatic: true` al bloque `x-dockge-update` completo y configure las políticas en **Images**, por ejemplo Scheduled a las `03:00` en la zona horaria de la instancia. Guardar una hora no convierte Immediate en Scheduled. Para cualquier aplicación se reutilizan hooks, orden, comprobaciones, retención de imágenes, bloqueo del stack y reserva Docker de Update manual.

Las imágenes pendientes del mismo stack se agrupan. Las imágenes Off, Ignored, pausadas, omitidas por digest o previstas para después no se actualizan: sus servicios se fijan a los identificadores realmente ejecutados, aunque la etiqueta local haya cambiado. **Todos los servicios de `services` se recrean en orden**; los externos al grupo no. Incluya todos los servicios que comparten una imagen seleccionada y sus dependientes de namespace; cada referencia se resuelve una vez. Sin extensión se mantiene el comportamiento anterior. No se permite eludir el flujo por servicio, imagen manual, API o webhook.

`preflight` es una lista opcional con formato argv/user/workingDir/timeout como `before`. Las pruebas deben ser de solo lectura, repetibles y seguras dos veces: antes de descargar e inmediatamente antes de `before`. El código `75` indica una operación externa ocupada: no se ejecutan hooks de mantenimiento/recreación/fallo ni queda un diario fallido. Otros errores detienen el intento con salida saneada. Los trabajos programados diferidos siguen pendientes y se reintentan en minutos posteriores, incluso tras reiniciar. Un fallo o interrupción real exige recuperación deliberada.

Una prueba por sí sola **no es un mutex**: la copia podría empezar después. El hook before de la aplicación y la copia deben compartir un bloqueo o protocolo de propiedad que proteja también los reemplazos. Monte solo el bloqueo/estado necesario; no se añade shell del host ni socket Docker a la aplicación. Las copias/restauraciones nativas también difieren estos flujos. Una copia a las 02:00 y una actualización a las 03:00 necesitan esta coordinación.

Los trabajos inmediatos diferidos esperan la siguiente comprobación dirigida habilitada (cinco minutos por defecto) o análisis completo. Si estas comprobaciones están desactivadas, el intento puede esperar al análisis completo; no se guarda un trabajo inmediato en la cola persistente de minutos.

Copias/restauraciones nativas y flujos usan admisión síncrona compartida durante toda la operación, incluso tras la última prueba. Esto coordina el proceso de backend activo; scripts externos y otras instancias siguen necesitando su protocolo compartido. En flujos automáticos, Portabase se prepara después de la admisión del diario/preflight; un aplazamiento posterior por políticas o preflight externo puede requerir otra copia Portabase al reintentar.
