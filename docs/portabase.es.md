[English](portabase.md) · [Français](portabase.fr.md) · [Deutsch](portabase.de.md) · [Español](portabase.es.md) · [简体中文](portabase.zh-CN.md)

# Portabase

En Copias de seguridad, conectar una instalación [Portabase](https://github.com/Portabase/portabase) existente con su origen HTTP(S) y clave API. Usa API v1 y `x-api-key`, verificados contra el commit `02e248815e2582ee71c9fc1c0da7e14d9b9442f0`. Desactivado por defecto; la conexión por sí sola no instala servicios. La instalación guiada se describe abajo.

1. Activar `API_ENABLED=true` en Portabase y reiniciarlo antes de crear una clave API estándar (`sk_`) para la integración. Configurar bases, agentes, almacenamiento y retención en Portabase. Limitar permisos y usar HTTPS en redes no fiables.
2. Guardar la conexión. La clave permanece en el servidor en `portabase-settings.json` (0600); vacío conserva la clave solo con la misma URL. Cambiar URL exige otra clave. El archivo no está cifrado en reposo: proteger los datos Dockge y sus copias.
3. Actualizar bases y asociarlas explícitamente a stacks locales. Se permiten varias bases por stack. Solo administradores; configurar cada instancia por separado.
4. Activar opcionalmente la copia previa. Dockge crea una copia nueva por base y sigue su identificador exacto. Solo `success` permite actualizar. Espera total de 30–3600 segundos para todas las bases. Fallos, respuestas inesperadas, copias concurrentes o pérdida de acceso bloquean. Un POST agotado no se repite automáticamente; comprobar Portabase antes de reintentar.

Protege actualizaciones de stacks/servicios y Pull & Recreate, ImageWatcher y automatización/API/webhooks. No reemplaza la recuperación de la autoactualización de Dockge, ni protege iniciar/parar/reiniciar/recrear explícitos, ni se ejecuta antes del rollback de imágenes. Eliminar una asociación o desmarcarla elimina esa protección. Desactivar la conexión con asociaciones protegidas mantiene el bloqueo. Los horarios externos de Portabase son independientes; no hay bloqueo de mantenimiento compartido. Otros stacks pueden seguir escribiendo en una base compartida.

La tabla muestra el último estado y éxito dentro de las últimas 50 copias. Actualizar explícitamente; estar en cola no significa éxito. Un historial desconocido no cuenta como protección. El enlace directo usa la ruta del proyecto si existe; en caso contrario abre el panel. Seleccionar la organización correcta cuando sea necesario. Restaurar en Portabase. La versión referenciada no restaura Redis/Valkey.

Una copia correcta no es un snapshot completo ni una restauración probada. Mantener Restic/Zerobyte para otros archivos y probar restauraciones por separado antes de revertir migraciones de esquema. No declara cobertura en el informe de volúmenes Dockge ni restaura automáticamente bases al fallar una actualización.

API: `GET /api/v1/databases`, `GET/POST /api/v1/databases/{id}/backup`, `GET /api/v1/databases/{id}/backup/{backupId}`. Se rechazan redirecciones, hay límites de tiempo y respuestas de hasta 2 MiB; solo los campos de resumen llegan al navegador. No se devuelven ni registran secretos o errores remotos. Se auditan cambios de configuración y solicitudes manuales de copia.

## Portabase opcional e instalación guiada

Portabase adopta la presentación de Zerobyte: icono de base de datos, título, espaciado e interruptor "Activar" a la derecha. Los ajustes desactivados se ocultan. Abrir la configuración no guarda ni activa una conexión incompleta; guardar la activa, mientras que desactivar una conexión existente se guarda inmediatamente.

"Instalar un nuevo servidor Portabase" prepara Portabase con PostgreSQL 17 y secretos aleatorios en el editor Compose; compruebe el puerto y el nombre de la stack antes de desplegar. Configure la cuenta, la clave API, los agentes y los destinos en Portabase. Proteja .env y ambos volúmenes persistentes. Los servidores existentes no se modifican automáticamente.

[Docker Compose](https://portabase.io/docs/installation/docker)
