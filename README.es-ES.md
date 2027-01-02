<p align="center">
  <img src="https://raw.githubusercontent.com/Aerya/Dockge-Enhanced/main/frontend/public/icon.svg" width="120" alt="Dockge Enhanced logo">
</p>

# Dockge Enhanced


Dockge Enhanced es un fork de [Dockge](https://github.com/louislam/dockge) para administrar tus entornos Docker Compose desde una interfaz web, en uno o varios servidores. Reúne la gestión de stacks y contenedores, la búsqueda global y el acceso a archivos, la migración y replicación, las copias con Restic o Zerobyte, las actualizaciones con rollback, la supervisión, los controles de seguridad y la automatización. Sus integraciones y herramientas de recuperación facilitan el seguimiento y mantenimiento diario de tus servicios.

<p align="center">
  🇪🇸 Español ·
  🇬🇧 <a href="https://github.com/Aerya/Dockge-Enhanced/blob/main/README.md">English</a> ·
  🇫🇷 <a href="https://github.com/Aerya/Dockge-Enhanced/blob/main/README.fr.md">Français</a> ·
  🇨🇳 <a href="https://github.com/Aerya/Dockge-Enhanced/blob/main/README.zh-CN.md">简体中文</a> ·
  🇩🇪 <a href="https://github.com/Aerya/Dockge-Enhanced/blob/main/README.de.md">Deutsch</a> ·
  🇷🇺 <a href="https://github.com/Aerya/Dockge-Enhanced/blob/main/README.ru.md">Русский</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Linux-FCC624?logo=linux&logoColor=black" alt="Linux">
  <a href="extra/unraid/README.es.md"><img src="https://img.shields.io/badge/Unraid-F15A2C?logo=unraid&logoColor=white" alt="Unraid"></a>
  <a href="docs/windows.es.md"><img src="https://img.shields.io/badge/Windows-WSL2-0078D4" alt="Windows — WSL2"></a>
  <img src="https://img.shields.io/badge/arch-amd64%20%7C%20arm64-lightgrey" alt="multi-arch">
  <img src="https://img.shields.io/badge/i18n-EN%20%7C%20FR%20%7C%20ES%20%7C%20DE%20%7C%20zh--CN%20%7C%20RU-blue" alt="i18n">
  <img src="https://img.shields.io/badge/based%20on-Dockge-orange?logo=github&logoColor=white" alt="based on Dockge">
  <img src="https://img.shields.io/badge/license-MIT-green" alt="MIT">
</p>

<p align="center">
  <strong>¿Lo usas? ¿Te gusta?</strong>
  <a href="https://github.com/Aerya/Dockge-Enhanced"><strong>⭐ ¡Dale una estrella!</strong></a>
  — solo toma dos segundos.
</p>

---

## Funcionalidades

### Lo que distingue a Dockge Enhanced

| Área | Lo que agrega Dockge Enhanced |
| --- | --- |
| **Multiservidor** | Administra las instancias enlazadas desde cualquier interfaz. Elige una malla completa, enlaces unidireccionales, un hub sin Docker local, agentes sin interfaz o conexiones inversas con un token por nodo. Filtra los stacks por etiqueta de agente |
| **Gestión de stacks** | Fija y agrupa stacks, programa operaciones, gestiona dependencias VPN e inicia, detén o reinicia una selección de contenedores. Herramientas Git y terminal táctil |
| **Edición de Compose** | Edita Compose, sus archivos de sobrescritura y `.env`. Usa plantillas personales, predeterminadas o el catálogo de aplicaciones (beta). Previsualiza perfiles y servicios, repara YAML y revisa puertos, imágenes y comprobaciones de estado |
| **Copias de seguridad y recuperación** | Guarda copias de montajes y volúmenes con Restic, revisa su cobertura, compara instantáneas y prueba restauraciones selectivas. Integración opcional con Zerobyte y copias de bases de datos con Portabase |
| **Actualizaciones** | Consulta versiones y CVE de las imágenes, elige actualizaciones manuales o automáticas, combina Git con la actualización de imágenes y configura la recuperación. La actualización de Enhanced incluye una copia de seguridad por defecto |
| **Migración y replicación** | Transferencias transaccionales entre instancias, migración de Compose y datos persistentes, trabajos reanudables, finalización explícita de movimientos, réplicas en frío programadas, snapshots de recuperación y flujos de recuperación |
| **Seguridad y autenticación** | Permisos por stack y servicio, TOTP, OIDC, proxies de confianza, Turnstile, gestores de secretos por stack y análisis de Trivy con excepciones de CVE, Malcontent, Regctl y Falco opcional |
| **Monitorización** | Historial de CPU y RAM, alertas de estado, recuperación automática, búsqueda en registros por contenedor, mapa de conexiones entre instancias y supervisión y actualización opcionales de hosts (beta) |
| **Recursos Docker** | Inspecciona contenedores en todas las instancias, consulta la topología Docker, configura redes y previsualiza la limpieza de imágenes, volúmenes, redes y caché de compilación con exclusiones |
| **Búsqueda y archivos** | Búsqueda entre instancias, exploración de archivos de contenedores en modo de solo lectura, edición de archivos montados y transferencias con el gestor de archivos del host de acceso restringido |
| **Stacks externos** | Consulta los proyectos Compose externos y los contenedores independientes en Inicio o en la barra lateral. Integra los proyectos sin mover los datos tras autorizar sus rutas |
| **Automatización y auditoría** | API REST limitada por permisos, webhooks por stack, integración con Home Assistant, operaciones programadas e historial centralizado con origen, estado y duración |
| **Integraciones** | Zerobyte, Portabase, PowerWatch, PowerWatch Hub, Dozzle, Kula, Home Assistant y etiquetas de PlugNPiN para Nginx Proxy Manager, Pi-hole y AdGuard Home |
| **Apariencia** | Diseños Clásico, Órbita y Consola con paletas de día y noche y ajustes de la barra lateral independientes. Nombre y logotipo por instancia, enlaces de navegación por cuenta |
| **Notificaciones y acceso** | Notificaciones Discord y Apprise localizadas en EN/FR/ES/zh-CN, soporte multiinstancia, anuncios remotos y clientes móviles de terceros |

## Últimas novedades

<details>
<summary>Mostrar las últimas novedades</summary>

Selecciona un mes para consultar sus novedades.

<details open>
<summary><strong>🆕 Enero de 2027</strong></summary>

**Seguridad Docker** - Malcontent busca código sospechoso en las capas de las imágenes. Regctl compara la configuración de inicio, los scripts y los ejecutables. Trivy conserva sus excepciones de CVE. Falco se activa por separado en Linux compatible, salvo en Synology DSM.

**Terminales en pantallas táctiles** - Toca la consola o el terminal de un contenedor para escribir con el teclado virtual. Desliza el dedo para recorrer el historial. El terminal se ajusta al ancho disponible y los registros siguen siendo de solo lectura.

**Estado de stacks con puntos o mayúsculas en el nombre** - Si Compose omite la ruta del archivo, Enhanced puede asociar el proyecto `monsite` a la carpeta `Mon.Site` en la lista de stacks y el mapa de red. El nombre exacto tiene prioridad. Si coinciden varios nombres normalizados, los stacks se mantienen separados.

**Instancias vinculadas en Órbita y Consola** - Inicio muestra en columnas el estado, los stacks, los stacks fijados, la CPU, la RAM, el espacio usado y total de cada punto de montaje, la potencia de PowerWatch y el tiempo de actividad. Pulsa el nombre de una instancia en línea para filtrar los stacks. Cuando hay enlaces disponibles, la flecha abre la instancia remota y la lectura de potencia abre PowerWatch. La cabecera o el menú móvil incluye enlaces a Dockge y Dockge-Enhanced en GitHub. El selector queda a la derecha en los tres diseños, incluido Clásico.

**Mis plantillas Compose** - Cada administrador puede guardar una copia personalizada del YAML de un stack en su biblioteca. Las variables simples rellenan el .env de un nuevo borrador sin desplegarlo. Se excluyen el .env y el override originales. Retira los secretos del YAML antes de guardarlo en texto plano en el servidor. `$TAG` / `${TAG}`. Para valores predeterminados y nombres que empiecen por COMPOSE_ o DOCKER_, usa el editor .env.

</details>

<details>
<summary><strong>Diciembre de 2026</strong></summary>

**Acciones en grupo para contenedores** - Los administradores pueden seleccionar varios contenedores visibles de un stack, incluidas las réplicas. Confirma el inicio, la parada o el reinicio de los contenedores compatibles. Las órdenes se ejecutan una a una y se muestra cada resultado. Permanece en la página hasta el final.

**Tres diseños de interfaz**

Elige **Clásico**, **Órbita** o **Consola** en la cabecera o en **Configuración → Apariencia → Diseño de interfaz**. Clásico sigue siendo el diseño predeterminado. Órbita ofrece indicadores circulares y tarjetas por stack. Consola muestra una tabla y clasifica los stacks por consumo de memoria. **Inicio** vuelve a las instancias y estadísticas. Los demás enlaces están en el menú superior derecho.

En escritorio, Órbita y Consola muestran la lista de stacks a la izquierda de forma predeterminada. Pulsa **Stacks** para ocultarla o mostrarla. El navegador recuerda la visibilidad, el ancho y las paletas de día y de noche de cada diseño. El ancho sigue al de Clásico hasta que muevas el separador con el ratón o las flechas. Haz doble clic en el separador o selecciónalo y pulsa Inicio para restablecer el ancho del diseño actual. La **Densidad de visualización** se ajusta por separado. En el móvil, Clásico siempre se inicia con la lista plegada y no guarda su visibilidad.

**Enlaces del catálogo de aplicaciones** - Cuando el botón "Sitio de la aplicación" usa la primera URL HTTPS de la descripción, Dockge excluye el paréntesis que cierra el enlace Markdown, como en la ficha de Bambu Studio. Se conservan los paréntesis de la URL.

**Listas y mapas YAML en línea** - Al añadir o quitar una entrada entre corchetes o llaves, el editor visual conserva los comentarios, las líneas en blanco, las comillas y las anclas de las demás entradas. Usa el editor de texto si el cambio rompe un alias.

**AutoLog en modo claro y oscuro** - En **Configuración → Apariencia**, elige **AutoLog** en **Paleta de día**, en **Paleta de noche** o en ambas. Cada navegador recuerda tus preferencias. El modo **Auto** cambia de paleta según el tema del sistema.

**Progreso de Compose línea por línea** - El terminal de progreso muestra los eventos con `--progress plain` sin volver a dibujar grandes tablas de estado. El terminal interactivo no cambia.

**Logotipos JPEG y WebP** - El navegador convierte archivos JPEG y WebP estáticos a PNG. Los límites de 512 × 512 px y 128 KiB se aplican antes y después de la conversión. Los PNG se conservan sin cambios.

**Clave SSH por repositorio** - El panel Git y las actualizaciones con compilación pueden usar una clave dedicada por repositorio. Monte las claves y las claves de host verificadas en modo de solo lectura en la instancia que aloja la stack. Para actualizar, es preferible una clave de despliegue de solo lectura. [Clave SSH por repositorio](docs/git-ssh.es.md)

**Recuperación del arranque con ImageWatcher** - En actualizaciones normales, ImageWatcher verifica imágenes, réplicas y salud. Puede intentar iniciar una vez un reemplazo apto que nunca arrancó y sigue en Created. Los servicios detenidos siguen detenidos. Los flujos de trabajo y despliegues graduales conservan sus reglas de recuperación. `DOCKGE_RECREATE_TIMEOUT_SECONDS` Tiempo límite de recreación por instancia en segundos enteros (solo dígitos, de 30 a 1800). Si el valor no es válido, se aplican 300 segundos.

**Actualizaciones de Git e imágenes** - En stacks nativos con clones Git locales de confianza puedes actualizar y reconstruir, descargar las demás imágenes o combinar ambas acciones con un solo Compose up para servicios activos. Usa repositorios limpios con rama de seguimiento. Si falla, las fuentes pueden quedar actualizadas. Los flujos y despliegues progresivos conservan sus acciones.

**Nombre y logotipo personalizados** - En Apariencia, los administradores pueden elegir un nombre público y un logotipo PNG para esta instancia. Se muestran en la cabecera, al iniciar sesión y en la pestaña del navegador. Para restablecer los valores predeterminados, borra el nombre, pulsa Quitar logotipo y guarda.

**Conservación de archivos por defecto** - Al eliminar un stack nativo se retiran los contenedores y se conserva la carpeta editable por defecto. Para borrar la carpeta y todos sus datos, marca la opción y escribe el nombre exacto del stack.

**Medición de volúmenes sin crear directorios** - La página del stack solo mide los volúmenes de los contenedores en ejecución. Los demás montajes siguen visibles con el tamaño N/D. Si el almacenamiento aún no está montado, la medición ya no crea directorios ausentes en el host. Si un contenedor se detiene fuera de Dockge, actualiza los volúmenes o recarga la página del stack para actualizar el tamaño mostrado. Tampoco se miden los contenedores detenidos al preparar una transferencia. Si falta algún tamaño, comprueba el espacio disponible antes de copiar los datos.

**Resumen antes de eliminar un stack** - El diálogo muestra qué se elimina y qué se conserva. Escribe el nombre exacto del stack para borrar su carpeta o forzar la eliminación. Borrar la carpeta elimina todos los datos que contiene.

**Stacks externos con Docker Socket Proxy** - La autorización de rutas y la eliminación protegida de los archivos de origen usan `DOCKER_HOST` de Dockge por TCP sin montar el socket de Docker. El proxy debe permitir iniciar el contenedor auxiliar y recrear Dockge.

**Stacks y contenedores externos** - Solo para administradores. Inicio muestra los proyectos Compose externos y los contenedores independientes por instancia y en total. Activa Externos en la barra lateral para los servidores seleccionados. Cada proyecto cuenta una sola vez por instancia. Abre un proyecto para preparar su importación o un contenedor para gestionarlo. La tabla completa está en Recursos Docker. Filtra por instancia, origen, estado o nombre para iniciar, detener o reiniciar un contenedor. Los administradores pueden consultar montajes, redes y registros en directo, abrir una terminal y gestionar cada contenedor. La eliminación requiere detenerlo y confirmar dos veces. Dockge queda en solo lectura. Si no se identifica, la protección cubre toda la instancia. Los archivos Compose no cambian.

**Perfiles de Compose** - Al crear o editar un stack nativo, elige los perfiles encima de .env y revisa los servicios en la instancia de destino antes del despliegue. Las casillas modifican COMPOSE_PROFILES en el borrador .env. Desmarcar un perfil puede dejar contenedores en ejecución. Con un COMPOSE_FILE personalizado no hay vista previa ni casillas. Edita COMPOSE_PROFILES directamente en .env.

**Interfaz en ruso** - Selecciona Русский para ver las funciones de Enhanced, los mensajes del servidor y las notas de versión en ruso. Gracias a TrexMonster.

**Rutas favoritas** - En el editor del servicio, abre Volúmenes y luego Rutas favoritas para guardar una ruta del host y reutilizarla con distintos destinos. Solo añadir el montaje modifica el borrador en sintaxis corta. Usa rutas absolutas de Linux sin : ni $. Los favoritos se guardan en este navegador por cuenta e instancia. Si algún volumen del servicio usa la sintaxis larga, edita los montajes en YAML. Las rutas favoritas no están disponibles para ese servicio.

**Comprobación de imágenes multiplataforma en los flujos** - Si Docker confirma que el índice local compartido contiene la imagen exacta aprobada para la plataforma de destino, el flujo usa esa imagen y mantiene la etiqueta en el índice. Las demás pilas conservan el acceso a sus plataformas. Si la imagen en conflicto es distinta o Docker no puede comprobar la coincidencia, se aplaza la actualización del grupo.

**Marcas de inicio en los registros** - La vista conjunta muestra el último inicio conocido y sigue recibiendo líneas después de limpiarla. En cada pestaña de contenedor, un separador marca las líneas del último inicio. Limpiar la vista pausa la actualización automática de la pestaña. La actualización manual carga los registros una sola vez. Reanudar reactiva las actualizaciones automáticas. Se conservan los registros de Docker.

**Selector de idioma** - Al cargar la traducción al español, el selector sigue mostrando "Español" en lugar de "Inglés". ([jandradap, Dockge #1018](https://github.com/louislam/dockge/pull/1018))

**Ruta de los volúmenes en el host** — En Volúmenes montados, despliega Ruta en el host bajo el nombre del volumen para ver la ruta completa en el servidor Docker. Copiar ruta también funciona con montajes de tipo bind.

**Actualizaciones manuales de imágenes mediante flujos de stack** — En stacks con un flujo configurado, el botón de actualización de Images ejecuta las comprobaciones y los hooks de mantenimiento incluso sin `automatic: true`. Solo se actualiza la imagen elegida para los servicios que la comparten. Los demás servicios del flujo se recrean con sus versiones actuales. Se respetan los bloqueos de copia y los digests omitidos. Las imágenes reservadas para recuperar el flujo se excluyen de la reversión individual.

**Filtro de contenedores detenidos** — En un stack, el filtro oculta los contenedores en estado exited, created o dead. Las réplicas activas siguen visibles. Al editar se muestran todos los servicios. Los registros y el estado del stack no cambian.

**Puertos y variables de Compose** — Los puertos numéricos como 3000 se muestran igual que los escritos entre comillas. Las variables también se resuelven en listas anidadas, incluidos los puertos y volúmenes con sintaxis larga. El servidor identifica los errores de validación en sus respuestas. Gracias a [@Manoj7ar](https://github.com/Manoj7ar) (Dockge [#1019](https://github.com/louislam/dockge/pull/1019), [#1020](https://github.com/louislam/dockge/pull/1020), [#1021](https://github.com/louislam/dockge/pull/1021)).

**Archivos override de Compose** — El editor conserva el nombre del archivo activo en las stacks nativas (`compose.override.yml`, `compose.override.yaml`, `docker-compose.override.yml`, `docker-compose.override.yaml`). Si hay varios archivos, el primero de esta lista tiene prioridad y el editor impide borrarlo. Si cambia el archivo activo durante la edición, vuelva a cargar la stack antes de guardar o desplegar. Un archivo override local adicional bloquea la sincronización y activación de una réplica en frío. Tras volver a una versión anterior, use un agente compatible con los cuatro nombres para restaurar revisiones guardadas con un nombre distinto de `compose.override.yaml`.

**Direcciones IPv6 de los contenedores** — Las redes Docker y la topología muestran las direcciones IPv4 e IPv6 disponibles de cada contenedor.

**Tiempo máximo de arranque** — El sidecar espera hasta 15 minutos en modo de compatibilidad Synology y 3 minutos en los demás casos. Un valor fijo de 1 a 30 minutos prevalece aunque cambie el modo. Tiempo para que Dockge-Enhanced arranque y permanezca listo durante 15 segundos tras la actualización. El mismo límite se aplica a la reversión.

**Actualizaciones automáticas mediante flujos de trabajo de la stack** — ¡Gracias a [@sjg2203](https://github.com/sjg2203) por la [PR #772](https://github.com/Aerya/Dockge-Enhanced/pull/772)! Con `automatic: true` en `x-dockge-update`, ImageWatcher ejecuta el flujo de la stack en las actualizaciones inmediatas y programadas. Agrupa las imágenes que deben actualizarse en una sola ejecución y conserva las versiones en uso de las demás.

**Protección de las actualizaciones automáticas** ([PR #776](https://github.com/Aerya/Dockge-Enhanced/pull/776)) — El hook opcional `preflight` se ejecuta antes de la descarga por digest aprobado y de nuevo tras verificar el manifiesto, antes de los hooks `before`. Antes del mantenimiento, las etiquetas de Compose apuntan a las imágenes verificadas para futuras recreaciones. Si una etiqueta señala una tercera imagen, se aplaza todo el grupo. Las tareas programadas aplazadas se reintentan cada minuto si las reglas lo permiten. Los inmediatos esperan la próxima comprobación dirigida habilitada o análisis completo. Las copias/restauraciones nativas excluyen los flujos dentro del proceso; las externas necesitan coordinación compartida durante los reemplazos. Fallos/interrupciones requieren recuperación deliberada. Actualice instancias y agentes antes de guardar los campos nuevos.

**Retención y acceso a Restic** — El repositorio principal ofrece una vista previa de la limpieza puntual. Selecciona solo contenedores anteriores de esta instalación. La política guardada usa periodos UTC para las copias programadas y conserva por separado las dos últimas de actualización. La confirmación elimina las manuales y las creadas al guardar. Las no clasificadas se conservan. Prueba la restauración antes de confirmar. La comprobación lee la configuración y reintenta una vez tras un tiempo de espera de 60 segundos. Se mantienen los bloqueos activos.

**Paginación de snapshots Restic** — El explorador muestra 10 entradas por página de forma predeterminada, con opciones de 20 o 50. Los filtros se aplican a toda la lista y los enlaces directos abren la página correcta.

**Dependencia de compresión de Restic actualizada** — La construcción de imágenes utiliza `klauspost/compress` 1.20.3, como Restic 0.20.0, en lugar de degradarla a 1.18.7. Esto corrige la alerta Trivy CVE-2026-116591 sin desactivar el control de seguridad.

**Operaciones Git seguras en repositorios superiores** — Las stacks dentro de un repositorio Git superior, incluidos directorios anidados, pueden confirmar archivos seguros manteniendo excluidos los archivos `.env` ignorados. La preparación y las diferencias preparadas/no preparadas comparten exclusiones recursivas sin distinguir mayúsculas para archivos de entorno, `secret/`, `secrets/` y archivos terminados en `.pem`, `.key`, `.p12` o `.pfx`. Otros archivos sensibles (por ejemplo `id_rsa`) deben excluirse explícitamente en `.gitignore`. Las reglas no protegen archivos ya seguidos por Git: retirarlos del seguimiento en un commit separado antes de usar esta herramienta, conservando las copias locales necesarias. Esto no borra el historial; renovar las credenciales expuestas. El commit comparte el bloqueo de la stack con el guardado de Dockge. Se rechazan merge, cherry-pick, revert o rebase en curso antes de preparar archivos; revisar todo el índice y terminar o cancelar la operación con Git. Las plantillas de entorno como `.env.example` también se excluyen de la preparación automática y de las diferencias. Los commits se limitan a la stack seleccionada y conservan los cambios preparados fuera de ella. Se conservan los archivos `.gitignore` existentes; nunca se fuerza la inclusión de archivos sensibles.

**Presentación de Portabase alineada con Zerobyte** — Portabase adopta la presentación de Zerobyte: icono de base de datos, título, espaciado e interruptor "Activar" a la derecha. Los ajustes desactivados se ocultan. Abrir la configuración no guarda ni activa una conexión incompleta; guardar la activa, mientras que desactivar una conexión existente se guarda inmediatamente.

**Mapa de red unificado y colector Synology** — La vista "Todos" reúne las instancias seleccionadas en un solo mapa, con casillas para incluir o excluir cada servidor. Las conexiones, los grupos de stacks y la información emergente conservan el nombre de la instancia, incluso si las stacks tienen el mismo nombre. La instalación del colector en Synology DSM usa límites de procesos y CPU compatibles y mantiene el aislamiento de red, el acceso de solo lectura a los procesos del host y el socket Unix privado.

**Portabase opcional e instalación guiada** — El panel Portabase comienza plegado y enlaza al proyecto oficial. "Instalar un nuevo servidor Portabase" prepara Portabase con PostgreSQL 17 y secretos aleatorios en el editor Compose; compruebe el puerto y el nombre de la stack antes de desplegar. Configure la cuenta, la clave API, los agentes y los destinos en Portabase. Proteja .env y ambos volúmenes persistentes. Los servidores existentes no se modifican automáticamente.

**Colores de instancia coherentes y configurables** — Las tarjetas de instancias y la lista de stacks comparten colores de identidad estables. Al añadir o editar, elija Automático o una paleta sin rojo; la elección se guarda en la instancia actual del panel. Los colores de estado y error siguen siendo independientes.

**Copias de bases con Portabase** — Conexión opcional a un servidor Portabase existente, asociaciones explícitas entre bases y stacks, historial e inicio manual. La protección opcional espera el éxito de la nueva copia exacta antes de actualizar stacks, servicios, ImageWatcher o automatizaciones; los errores, el tiempo agotado o la conexión desactivada bloquean la actualización protegida. La restauración permanece en Portabase. Configure cada instancia por separado. [Portabase](docs/portabase.es.md).

**Comprobación y retención de actualizaciones más ligeras** — La comprobación del almacenamiento Docker permite cinco minutos para motores lentos, desactiva los registros y controles de salud heredados y elimina su propio contenedor auxiliar si falla. Las actualizaciones conservan los dos últimos snapshots de recuperación verificados con Restic forget selectivo; el prune global sigue en la retención de las copias ordinarias, sin reempaquetar el repositorio en cada actualización.

**Verificación Restic en almacenamiento lento** — La verificación del archivo de recuperación antes de una actualización dispone de cinco minutos en lugar de treinta segundos. El agotamiento del plazo se indica explícitamente; una instantánea ilegible o inválida sigue bloqueando la actualización.

**Instalación centralizada del colector** — El botón "Instalar colector" de cada instancia crea y despliega el colector opcional mediante Dockge, también en instancias vinculadas. Se muestran el progreso y los errores; la recopilación puede activarse tras la comprobación autenticada. La confirmación explícita abarca la lectura de /proc del host y SYS_PTRACE. No requiere publicar puertos ni recrear Dockge. La instalación automática exige un montaje bind de los datos de Dockge; los volúmenes con nombre requieren configuración manual. DB-IP Lite se descarga localmente; si falla la descarga, la tabla de conexiones sigue disponible sin geolocalización. [Guide](extra/network-map/README.md).

**Seguridad de las dependencias de compilación nativa** - SQLite utiliza instaladores nativos actualizados que eliminan `glob` 7. Un adaptador local de flujos permite usar [`tar` 8](extra/tar-stream-compat/package.json), que sigue encargándose de leer los archivos y aplicar los controles de seguridad. Se elimina la excepción temporal de compilación para `tar` 7. El enlace al adaptador, el motor de archivos y `node-gyp` se retiran de las dependencias de ejecución tras compilar.

**Modo de compatibilidad Synology** — Usa json-file con rotación (3 archivos de 10 MB) para Dockge-Enhanced y su actualizador en las siguientes actualizaciones y recuperaciones. Independiente del modo de bajo consumo de supervisión. No modifica el motor Docker ni otras stacks. Las llamadas Docker del actualizador tienen plazos máximos, incluidas las inspecciones y la recuperación por API. Esta protección no desbloquea un motor bloqueado ni protege frente a otros contenedores que usan db. Desactivado por defecto; al activarlo también se sustituye cualquier controlador de registros personalizado de Dockge en la siguiente recreación.

**Disponibilidad de los controles del mapa** — Las casillas de recopilación permanecen desactivadas hasta confirmar la conexión y la configuración del recopilador. Una desconexión o solicitud fallida las bloquea; una respuesta tardía no las reactiva. Los mensajes distinguen instancia desconectada, comprobación en curso y recopilador sin configurar. Cada host necesita un recopilador local, instalado por separado de la actualización de Dockge; el seguimiento puede controlarse después desde una instancia vinculada.

**Conflictos de operaciones más claros** — Los mensajes de conflicto siguen el idioma de la interfaz e indican la operación activa y su duración. También se traducen los bloqueos de cola, limpieza y recuperación.

**Colores CPU/RAM según los límites Docker** — Los indicadores de stacks y servicios usan la suma de los límites estrictos aplicados por Docker a las réplicas en ejecución: naranja al 70 %, rojo al 85 %. La CPU sigue mostrando 100 % por núcleo y la RAM en bytes. CPU y RAM conservan independientemente el comportamiento anterior si alguna réplica activa no tiene un límite conocido. Los agentes antiguos mantienen los colores anteriores. Sin configuración adicional. [#749](https://github.com/Aerya/Dockge-Enhanced/issues/749).

**Recuperación tras un reemplazo Compose interrumpido** — Antes de recrear el servicio, la actualización automática elimina únicamente los contenedores temporales de reemplazo Compose nunca iniciados del servicio Dockge correspondiente. La restauración desde snapshot acepta HTTP 304 de Docker cuando el contenedor ya está detenido. Se conservan los contenedores en ejecución y los volúmenes.

**Mapa de conexiones de stacks** — Recopilación en el servidor e historial local de 24 h limitado a 10.000 conexiones, con activación persistente independiente del navegador. El mapa permite zoom, desplazamiento y burbujas de países/ciudades con recuentos por stack; conserva la vista al actualizar. Las conexiones se agrupan por stack y se contraen por defecto; el inventario anterior también. Las tablas siguen el tema claro/oscuro. Gluetun mantiene activación independiente, sin atribución individual ni garantía de ruta VPN. Filtros alineados y burbujas de azul a rojo con umbrales fijos y leyenda: 1–9, 10–49, 50–99, 100–499, 500+ conexiones. [Guide](extra/network-map/README.md).

**Antigüedad de las imágenes aclarada :** La lista de imágenes indica explícitamente la antigüedad desde el build. No corresponde a la descarga, al despliegue ni al inicio de la conservación para rollback.

**Eliminación de imágenes de rollback y limpieza de Enhanced** — Eliminar un rollback ahora borra la imagen anterior tras la confirmación y verifica su ausencia. Un rechazo o error de Docker se muestra y conserva la entrada de rollback. Las imágenes utilizadas por contenedores, retenidas por otro servicio, reservadas para recuperación o excluidas siguen protegidas. La limpieza diaria de imágenes antiguas de Enhanced permanece activa con la limpieza unificada, independientemente de su retención general, con una antigüedad mínima de 48 horas y las mismas exclusiones.

**Recuperación de las actualizaciones automáticas** — Un fallo de notificación o de escritura de ajustes ya no bloquea permanentemente las comprobaciones de imágenes. Si no se puede leer la ventana de mantenimiento, las actualizaciones automáticas se aplazan hasta recuperar su lectura; las manuales no cambian.

**Limpieza automática de imágenes restablecida** — La limpieza programada de imágenes huérfanas y sin usar ya no se bloquea por su propia reserva de Docker. Las actualizaciones simultáneas y las demás comprobaciones de seguridad siguen aplazando la limpieza. [#742](https://github.com/Aerya/Dockge-Enhanced/issues/742).

**Actualizaciones manuales en cola :** Las actualizaciones manuales de stacks y servicios se ejecutan por orden de llegada en cada instancia, incluso para distintos servicios del mismo stack. El terminal indica la espera; se rechazan duplicados y un fallo libera el siguiente turno. La sesión y los permisos se vuelven a comprobar antes de una solicitud diferida. La cola reside en memoria: un reinicio la vacía y una sesión desconectada cancela sus solicitudes pendientes. Los bloqueos de seguridad existentes siguen activos.

**Cabecera de escritorio sin solapamientos :** Los enlaces a servicios y aplicaciones tienen entradas separadas. El título permanece en una línea, las insignias conservan su espacio y la navegación se distribuye en varias filas y permanece centrada verticalmente cuando falta espacio.

</details>

<details>
<summary><strong>Noviembre de 2026</strong></summary>

**Indicador de Dockge tras la autoactualización :** El indicador de actualización de la stack comprueba la imagen realmente ejecutada tras una autoactualización por digest, aunque la etiqueta local latest sea antigua o no exista. Una réplica que aún ejecuta una imagen antigua conserva el indicador; una imagen no verificable permanece en estado desconocido. Se admiten los formatos de identificador de Docker y Podman. [#724](https://github.com/Aerya/Dockge-Enhanced/issues/724).

**Supervisión de hosts más clara :** El panel de componentes se pliega tras la instalación; la supervisión y las actualizaciones programadas tienen estados separados. Se distingue la falta de inventario de los datos conservados. Se explica el alcance de las actualizaciones APT y se seleccionan franjas horarias con su equivalente local y UTC, con un aviso sobre el cambio de hora.

**Apprise y diagnósticos traducidos :** Los canales Apprise vacíos permanecen desactivados; las copias usan sus URLs de destino guardadas. Los registros del servidor están en inglés; los errores WebUI conocidos, resultados de limpieza y etiquetas siguen el idioma elegido. Guarde y pruebe los destinatarios de copias por separado. [→](docs/apprise-notifications.es.md).

**Flujos de actualización manual :** Con `x-dockge-update`, Update ejecuta hooks en contenedores, recrea los servicios en orden y comprueba su disponibilidad con imágenes oficiales. Los hooks de éxito no se ejecutan tras un requisito fallido; los diarios fallidos/interrumpidos requieren inspección de recuperación. Las actualizaciones por servicio, ImageWatcher y API/webhook no pueden eludir el flujo. Las acciones de ciclo de vida conservan su significado; coordine las copias externas. [→](docs/update-workflows.es.md).

**Instalación de componentes del host :** Instalar componentes del host desde Dockge: estado explícito, instalación/reparación y permisos en la interfaz, primer inventario inmediato. Sin comandos ni cambios Compose por parte del usuario. [→](docs/host-management.es.md).

**Autoactualización protegida frente a ImageWatcher :** ImageWatcher sigue supervisando Dockge-Enhanced, pero excluye su imagen de las recreaciones automáticas y manuales, también como dependiente de un espacio de nombres de red. Utilice el mecanismo dedicado con su sidecar de recuperación. Se eliminan las actualizaciones de imagen pendientes antiguas para esta imagen; se mantiene la protección que bloquea reintentos de un digest fallido. [→](docs/self-update-recovery.es.md).

**Actualizaciones de hosts (Beta) :** Opcional y desactivado por defecto en `/watcher/hosts`: inventario y detección de actualizaciones Debian/Ubuntu y Arch/Garuda, análisis CVE Debian/Ubuntu y actualizaciones APT manuales o programadas tras instalación y autorización locales. Perfiles: todas las permitidas, solo seguridad, prudente, seguridad y prudente. Notificaciones configurables de detecciones y operaciones. Informes de solo lectura y federación existente. Arch/Garuda solo permiten supervisión; AUR, RPM/APK/Zypper, operaciones de flota y cobertura CVE completa siguen sin estar disponibles. [→](docs/host-management.es.md). La pestaña Actualizaciones de hosts siempre está visible; solo la supervisión está desactivada por defecto. Actualizaciones agrupa Dockge-Enhanced, Imágenes Docker y Actualizaciones de hosts (Beta) en tres subpestañas visibles. Se mantienen ocho pestañas principales, las URL existentes y los enlaces a instancias remotas.

**Overrides Compose durante las actualizaciones :** Las actualizaciones automáticas y manuales de imágenes conservan la configuración Compose efectiva: overrides predeterminados, `COMPOSE_FILE`, `.env` y `global.env` compartido. Los proyectos externos mantienen el orden explícito de sus archivos y sus archivos de entorno. Las actualizaciones progresivas verifican la configuración original antes de añadir un override temporal. [Selección de archivos Compose](docs/image-update-verification.es.md).

**1Password: nueva API de secretos :** 1Password utiliza ahora `listSecrets` con los valores revelados en lugar de `getVariables`, cuya retirada está prevista para el 20 de enero de 2027. El SDK se fija en `0.0.0-credential-broker-dev-preview.4`. Actualice también las instancias vinculadas.

**Kula: acceso mediante DNS local :** En Monitoring, use **Hosts permitidos** para añadir nombres exactos como `server.example`, uno por línea o separados por comas, sin protocolo, puerto ni ruta. Al guardar se reinicia Kula si está activado y se conservan sus datos. Una lista vacía mantiene la protección predeterminada; se rechazan comodines. La URL personalizada solo cambia el enlace: añada también su nombre de host. Configure cada instancia vinculada por separado.


**Gestores de secretos por stack :** Conecte Bitwarden Secrets Manager, 1Password, Doppler o Infisical a las operaciones Compose sin copiar los valores recuperados a `.env`. 1Password utiliza una versión preliminar de su SDK. Bitwarden requiere su CLI oficial, instalable desde los ajustes. Si falla el proveedor, se bloquea la operación; el estado de los contenedores sigue disponible. Se ocultan la salida de los comandos y la configuración resuelta. Docker conserva las variables de entorno inyectadas. Configure cada instancia vinculada por separado. [Gestores de secretos por stack](docs/stack-secrets.es.md). Corrección de Bitwarden: el perfil temporal utiliza el formato TOML que espera el CLI oficial, lo que restablece la recuperación de secretos.

**Valor global para las actualizaciones de imágenes :** En Imágenes, elija Manual, Inmediata o Programada como valor global para las imágenes Compose actuales y futuras sin una regla explícita. Active ImageWatcher para ejecutar las actualizaciones. Las excepciones por imagen y los ajustes grupales por stack tienen prioridad; elija Heredar ajuste global para eliminarlos. Los servicios detenidos heredan la regla pero su actualización se aplaza hasta que se inicien; nunca se inician automáticamente. Se respetan las exclusiones Compose, las pausas y la ventana de mantenimiento. Cada instancia vinculada tiene sus propios ajustes.

**Selección de actualización automática:** El selector conserva el modo elegido durante la edición y el guardado. La actualización del estado en segundo plano no puede sobrescribirlo con una respuesta anterior; los errores de guardado permanecen visibles.

**Despliegues avanzados** - Canary requiere un relé TCP gestionado ya instalado, réplicas sanas y confirmación explícita de que no hace falta una migración. Se rechazan todos los montajes con permisos de escritura, incluso los privados. El relé dirige a la nueva versión el 10 %, el 25 % y el 50 % de las nuevas conexiones en tres etapas. El porcentaje de solicitudes puede variar. En cada etapa, Enhanced verifica el estado de salud de las réplicas antiguas y nuevas que comunica Docker cada 2 segundos durante al menos 30 segundos. En modo manual hay unos 30 minutos por etapa para confirmar el avance. Tras la última etapa, una comprobación final precede al cambio al 100 %. No se garantiza la continuidad del servicio. Ante un fallo o reinicio antes de la promoción, la recuperación usa el diario y solo puede restaurar la ruta anterior si todas las réplicas anteriores están presentes, en ejecución, sin pausa y sanas. En caso contrario, ambas versiones pueden seguir recibiendo conexiones hasta que se intervenga manualmente. De uno a cuatro servicios, imagen o Compose estricto. Sin red, puertos publicados, montajes compartidos, recursos externos, builds ni privilegios. Raíz de solo lectura, CPU/RAM limitadas y datos temporales privados. Salud hasta 60 s tras iniciar y después eliminación. Recuperación limpia restos tras reiniciar. No es entorno navegable ni prueba de bases de datos o migraciones. Se pueden descargar imágenes ausentes. Se conserva su caché.

**Cobertura de copias:** Inventario de solo lectura bajo demanda por instancia y stack de volúmenes con nombre y bind mounts montados. La configuración no prueba una copia. Los nuevos historiales Restic guardan alcance e identidad del repositorio; los antiguos son indeterminados. Las exclusiones integradas o personalizadas implican cobertura parcial. Leer un archivo no es una restauración completa. El éxito Zerobyte se muestra por separado; sin alcance del snapshot su cobertura es indeterminada. Se indican agentes antiguos/inaccesibles y stacks no desplegados. Sin cambios en retención ni destinos.


**Observación de red — `/topology`:** Recopilación opcional por instancia, solo para administradores. Tasas aproximadas desde contadores Docker; espacios compartidos/host no disponibles. Hasta 30 muestras en memoria. Los detalles del host requieren un espacio Linux nativo comprobado y un socket Docker local; se indican las herramientas o permisos ausentes. Sin sondeos activos, privilegios adicionales ni cambios VPN. Las interfaces WireGuard no demuestran la salud del túnel.

**Medición opcional del tamaño de los volúmenes :** Configura `DOCKGE_DISABLE_VOLUME_USAGE=1` en el entorno Compose de la instancia Enhanced que aloja las stacks para desactivar la medición de volúmenes y bind mounts, incluidas las solicitudes de actualización. Los tamaños muestran N/A; los montajes siguen visibles y el explorador de archivos, las copias de seguridad y las transferencias siguen disponibles. Valor predeterminado: `0` (medición activada). Recrea el contenedor Enhanced tras cambiar la variable; configura cada instancia vinculada que aloje las stacks afectadas.

**Intervalos de análisis Trivy :** Las opciones de 3 y 7 días conservan 72/168 horas tras guardar y reiniciar. Los intervalos largos cuentan el tiempo desde el último análisis terminado, incluso manual, con comprobación cada minuto; los cambios de mes y hora no los acortan. Sin historial o con un análisis atrasado, comienza en el siguiente minuto. Los horarios de 12/24 horas no cambian. Actualice también las instancias vinculadas.

**Detección de fallos por contenedor :** Los contadores siguen el ID del contenedor Docker. Los contenedores temporales que reutilizan un nombre ya no acumulan falsas alertas; las salidas repetidas del mismo contenedor, incluso con código 0, siguen vigiladas. Actualice también las instancias vinculadas.

**Comparar vulnerabilidades de imágenes :** Antes del despliegue, compare la imagen en ejecución con el destino actual de su tag: CVE ya no detectadas, nuevas y persistentes. Solo para administradores, bajo demanda y con confirmación; ambos análisis usan las mismas bases. Requiere escáner temporal, disco y descargas. No despliega ni cambia las actualizaciones automáticas; una CVE ausente no garantiza una corrección. Actualice también las instancias vinculadas.

**Vista previa de versiones de imágenes :** Antes de actualizar, consulte el digest de destino y los tags de versión verificados con ese digest. Las sugerencias mantienen la variante y comprueban la plataforma; no se adivinan versiones para tags flotantes. Solo lectura para administradores; las actualizaciones automáticas no cambian. Incluso una actualización menor puede requerir migraciones. Actualice también las instancias vinculadas.

**Compartir conexiones SSO :** Añada el servidor remoto una vez y use Compartir esta conexión para elegir instancias de confianza y autorizar el envío del token Enhanced y las credenciales del proxy. Cada destinatario se prueba por separado; no se sobrescriben conexiones existentes. Actualice los destinatarios primero. Las copias son independientes: gestione cambios de credenciales y eliminación en cada destinatario. No requiere conexión de retorno.

**Verificación de actualizaciones y botones de instancias :** Un fallo de conexión al registro ya no oculta la compilación instalada ni se presenta como una imagen local desconocida. Los errores DNS tienen un mensaje específico; las actualizaciones automáticas siguen bloqueadas mientras falle la verificación. Los botones de agentes inversos quedan alineados y se adaptan a pantallas estrechas.

**Instancias vinculadas detrás de SSO :** Las conexiones unidireccionales opcionales permiten gestionar un servidor remoto sin conexión de retorno ni propagación en la malla. Utilice un token de federación Enhanced y, si hace falta, credenciales HTTP Basic separadas para el proxy mediante HTTPS/WebSocket. Authentik requiere una cuenta autorizada (existente o preferiblemente dedicada), una contraseña de aplicación y autenticación por cabeceras; Enhanced no configura el proxy. El SSO público permanece activo. [Instancias vinculadas detrás de SSO](docs/sso-federation.es.md).

**Agente sin interfaz web :** DOCKGE_AGENT_ONLY=1 desactiva opcionalmente la WebUI local; la imagen dedicada dockge-enhanced-agent no incluye archivos frontend. El transporte HTTP/Socket.IO autenticado y el backend siguen siendo necesarios: no se promete reducir la RAM. Use autenticación local e inicialice un agente nuevo con DOCKGE_BOOTSTRAP_USERNAME y DOCKGE_BOOTSTRAP_PASSWORD_FILE; añada su dirección desde la instancia central o configure la conexión inversa existente. Proteja el acceso mediante red de confianza/cortafuegos o TLS. Actualice el agente desde su Compose anfitrión, no mediante autoactualización interna; stacks y programaciones conservan su funcionamiento.

**Modo solo hub :** DOCKGE_HUB_ONLY=1 convierte esta instancia en una interfaz central para servidores vinculados, sin acciones Docker, supervisión, programaciones ni autoactualizaciones locales. Desactivado por defecto; requiere reinicio. Para un nuevo hub, use un volumen de datos propio sin montar el socket Docker ni directorios de stacks del host. Use una instancia separada y no cambie durante una operación. Los archivos locales existentes quedan intactos pero ocultos; desactivar el modo restaura el funcionamiento normal.

**Pestañas de registros por contenedor :** El panel de registros ofrece Todos y una pestaña por contenedor real, incluidas las réplicas de instancias vinculadas. Cada pestaña conserva búsqueda, pausa y posición mientras esta página permanezca abierta (hasta 20 vistas guardadas). Las pestañas individuales actualizan las últimas 200 líneas cada 10 segundos; Todos conserva el flujo en directo y los filtros por servicio existentes.

**Crear stacks mediante la API :** POST /api/v1/stacks guarda un Compose nuevo, un override y un .env opcionales, sin desplegar. El permiso separado stack:create requiere acceso a todos los stacks y confirmación del riesgo: proporcionar un Compose arbitrario es un privilegio de administrador, no aislamiento entre clientes. No se sobrescriben stacks existentes; el despliegue requiere autorización independiente. [API](docs/AUTOMATION.es.md).

**Catálogos cargados automáticamente :** Todos los repositorios están activados por defecto y se cargan progresivamente al abrir Aplicaciones. Desactive los que desee en Gestionar repositorios. Las categorías tienen búsqueda propia y una lista de altura limitada con desplazamiento, separada de la búsqueda de aplicaciones. Preferencias guardadas por cuenta en esta instancia.

**Explorador de contenedores de solo lectura :** Los administradores pueden explorar, previsualizar y descargar archivos de un contenedor o réplica activo, también en instancias vinculadas con esta versión. Se conserva el usuario del contenedor sin privilegios adicionales; su pertenencia al stack se verifica en cada solicitud. Los archivos fuera de volúmenes desaparecen al recrear y pueden contener secretos. Límites: 500 entradas, 1 MiB por archivo; requiere sh, timeout, readlink, stat y dd. Para contenedores detenidos o imágenes mínimas, use el explorador de volúmenes existente. Sin escritura ni eliminación.

**Progreso de los despliegues :** Los despliegues muestran etapas reales: guardado, requisitos, Docker Compose y metadatos. El último estado persiste tras reiniciar Enhanced; una operación incompleta queda « interrumpida », nunca como falso éxito. Los administradores pueden reintentar explícitamente el Compose guardado tras revisar los contenedores. La consola solo permanece en memoria y puede contener secretos. Las instancias vinculadas necesitan esta versión. El éxito de Compose no garantiza la salud de la aplicación.

**Catálogo de aplicaciones (BETA) :** Explore aplicaciones por categoría, logotipo y repositorio, con enlaces a sus sitios web. Elija una fuente e importe un borrador Compose/.env editable; sin despliegue automático. Se ofrecen Lissy93, Portainer, Pi-Hosted, LinuxServer, Umbrel, Runtipi, RoqueOS y Yundera; TrueNAS es solo de consulta. Las plantillas específicas de una plataforma requieren adaptación. Solo administradores: revise puertos, montajes, permisos, secretos y archivos adicionales ausentes antes de desplegar.

**Nombres de instancias en Archivos :** El selector utiliza los nombres configurados, como en la página de inicio. Las instancias vinculadas sin nombre siguen mostrando su dirección.

**Nombres de servicios del terminal :** El terminal acepta nombres de servicio Compose válidos, como _app. Se pasan como argumentos después de --, nunca como opciones Docker.

**Reinicio de red coordinado :** La acción de stack Reinicio de red muestra y pide confirmar el orden de reinicio de los contenedores activos que comparten un espacio de red Docker entre stacks de la misma instancia. Los detenidos siguen detenidos; Compose e imágenes no cambian. Se esperan los healthchecks existentes; sin ellos solo se comprueba el arranque, no la conexión VPN. Esta acción manual interrumpe el servicio y no modifica las actualizaciones automáticas. Un fallo detiene los pasos siguientes; actualice la vista previa antes de reintentar. Solo administradores; actualice también las instancias vinculadas.

**Selección de shell del contenedor :** Elija sh, bash, ash, zsh o fish en el terminal del contenedor. DOCKGE_DEFAULT_SHELL define el valor predeterminado de la instancia que aloja la stack (sh en su defecto); si falta la shell, se intenta sh una sola vez. La shell debe existir en la imagen. Cambiarla abre una sesión distinta sin detener la anterior. Solo administradores; actualice las instancias vinculadas para el selector, los agentes antiguos conservan su terminal habitual.

**Variables de entorno compartidas :** La configuración de .env global explica la herencia ya utilizada por las stacks gestionadas: global.env y después el .env de la stack, incluidos valores vacíos. Se usan los archivos de la instancia anfitriona; las stacks externas conservan sus archivos declarados. Guardar no redespliega contenedores. Compose debe referenciar las variables; los secretos de cada servicio deben seguir siendo locales.

**Grupos de stacks anidados :** Organice los grupos personalizados en hasta cinco niveles desde Gestionar → Grupo padre. Se guardan por cuenta en esta instancia, también para stacks vinculadas. La búsqueda revela las ramas correspondientes. Eliminar un grupo conserva sus hijos en la raíz y no elimina stacks ni datos Docker.

**Rutas de stacks coherentes :** Los ejemplos de instalación montan /opt/stacks en la misma ruta del anfitrión y del contenedor y explican los montajes relativos. No se trasladan automáticamente las configuraciones ni los datos existentes; consérvelos antes de adaptar una instalación.

**Fechas de los contenedores :** La ficha de un contenedor distingue su creación, último inicio y tiempo en ejecución desde ese inicio. Cada réplica tiene sus propias fechas, leídas de Docker en su instancia anfitriona. Los contenedores detenidos no muestran un tiempo creciente; las fechas no disponibles quedan sin indicar. Actualice también las instancias vinculadas.

**Menú superior personalizable :** Ajustes → Apariencia permite mostrar u ocultar enlaces de navegación en escritorio y móvil. Inicio y Enhanced siguen visibles; se mantiene el acceso a los ajustes de la cuenta. Preferencias guardadas por cuenta en esta instancia entre navegadores. Se conserva la elección anterior de Consola; permisos y acceso directo no cambian.

**Consulta de logs en móviles :** Al abrir una stack, el visor de logs ya no recibe el foco. En pantallas táctiles, los terminales interactivos esperan un toque voluntario; la búsqueda en los logs mantiene el foco en su campo.

**Variables en enlaces de stacks :** Compose resuelve los enlaces guardados en la instancia anfitriona, con variables globales/locales y overrides. Solo se devuelven enlaces HTTP/HTTPS validados, nunca el entorno completo. Actualice las instancias enlazadas; la vista previa del borrador sigue siendo local hasta guardarlo.

**Edición localizada de Compose :** El editor visual modifica las zonas YAML afectadas sin reconstruir todo el archivo. Guardar sin cambios conserva el texto original; se rechazan cambios incoherentes. El formateo explícito sigue separado.

**Dependencia de seguridad de Restic :** Restic 0.19.1 incluido se recompila con golang.org/x/net 0.62.0 en lugar de 0.60.0 por CVE-2026-78661. No cambian los ajustes de copia ni los controles Trivy; esto no demuestra que sea explotable en Enhanced.

**Alineación de la vista compacta :** Las filas de servicios permanecen alineadas con sus encabezados en pantallas anchas. El modo de actualización y la hora tienen el mismo ancho, con espacio antes de los botones de acción.

**Topología Docker :** Mapa e inventario de puertos de solo lectura para instancias locales y vinculadas, con grupos de la cuenta y filtros independientes de detenidos/externos. Acceda a stacks, contenedores y puertos TCP según la preferencia IP/hostname de cada instancia. Los espacios de red compartidos conservan su propietario. Solo administradores; actualice también las instancias vinculadas. Las líneas muestran configuración, no tráfico. Las declaraciones Traefik y PlugNPiN/NPM se distinguen de rutas verificadas. Los puertos host solo se atribuyen con procesos visibles y legibles; en caso contrario se indica. Sin privilegios adicionales ni peticiones a los proxies.

**Interfaz compacta :** Vista opcional inspirada en ethanpil/dockge-mod: servicios en filas sobre Logs y Compose. Seleccione Compacta en Ajustes → Apariencia → Diseño. Clásica sigue siendo la opción predeterminada. Guardada por cuenta en este navegador.

**Grupos personalizados de stacks :** Los grupos se guardan en la base de datos de esta instancia para su cuenta y están disponibles desde cualquier navegador. Pueden reunir stacks locales y vinculados sin cambiar permisos. Importe los grupos del navegador explícitamente sin sustituir los del servidor. Las modificaciones simultáneas se rechazan con una advertencia.

**Limpieza después de actualizar :** Dos opciones independientes, activadas por defecto: limpiar las imágenes sustituidas y conservar un rollback durante 24 horas. Configura todos los servicios actuales desde el editor del stack o personaliza cada servicio. Sin rollback, la limpieza es posible tras una actualización verificada; con rollback, espera 24 horas. La cola específica sobrevive a los reinicios y funciona aunque la limpieza global esté desactivada. Se conservan las imágenes usadas en otro lugar, excluidas o protegidas. Actualiza también las instancias vinculadas. El rollback de imagen no restaura los datos de la aplicación.

**Recuperación de la conexión Docker :** Recuperación opcional cuando un reinicio de Docker deja montado el socket antiguo. Configura `DOCKGE_DOCKER_RECOVERY_RETRIES` (`0` por defecto, desactivado) y `DOCKGE_DOCKER_RECOVERY_INTERVAL_SECONDS` (`30` por defecto). Tras fallos consecutivos de conexión, Enhanced termina ordenadamente para que `restart: unless-stopped` o `always` lo reinicie; las operaciones activas aplazan la salida. Cada proceso debe haber conectado correctamente con Docker antes de permitir la salida, evitando bucles al arrancar. Los errores de permisos, TLS o configuración no activan la recuperación.

**Mensajes de la interfaz :** Los mensajes habituales de copias, planificación, ImageWatcher y limpieza siguen el idioma de la interfaz, incluidos los de instancias enlazadas antiguas. Los detalles técnicos desconocidos se conservan sin cambios.

**Terminal web :** El terminal web declara correctamente xterm-256color: funcionan los colores y la limpieza de pantalla sin cambiar los permisos ni los entornos restringidos explícitamente.

**Enlaces de servicios :** Una página independiente para administradores agrupa accesos HTTP/HTTPS manuales y `x-dockge.urls` de stacks locales y vinculadas, con búsqueda y ordenación. El inicio no cambia. Actualiza las instancias vinculadas para mostrar sus enlaces; los accesos no comprueban la disponibilidad de los servicios.

**Reparación de red al iniciar :** Desactivado por defecto. Al iniciar/desplegar, recrea este servicio detenido solo si su red se ha recreado con el mismo nombre. No se elimina ningún volumen. Las réplicas o dependientes del espacio de red en ejecución requieren una recreación explícita. Actualice también las instancias enlazadas que alojan las stacks. `dockge.start.repair-network: "true"`.

**Herramientas de configuración :** Historial cifrado (20 versiones), vista de Compose combinado guardado, formulario `.env` y diagnóstico de instancias vinculadas. Restaurar archivos no redespliega contenedores automáticamente. [Herramientas de configuración](docs/configuration-tools.es.md).

**Conteo anónimo por período :** Estimaciones semanales y mensuales, con un acumulado anual que suma los meses medidos, incluido el mes actual. Discord muestra solo estadísticas; se conserva el historial mensual.

**Autoactualización con directorio compartido :** El updater reutiliza el montaje existente cuando los directorios de datos y Compose coinciden, evitando el error Docker «Duplicate mount point» antes del reemplazo. Los datos de recuperación mantienen la escritura y el alias de la ruta del host sigue en solo lectura.

**Búferes de comandos configurables :** Los límites de salida capturada se ajustan mediante variables de entorno acotadas. Los desbordamientos indican la familia del comando, ubicación del código y límite, sin argumentos ni salida capturada. Se conservan los valores predeterminados y los comandos en streaming. [Búferes de comandos](docs/command-buffers.es.md).

**Listado fiable de volúmenes de las stacks :** Los volúmenes montados siguen visibles cuando Docker devuelve descripciones grandes de los contenedores. Enhanced lee solo los campos necesarios en pequeños lotes, sin limitar el número de contenedores ni de volúmenes. Los errores identifican la operación fallida sin exponer secretos. Actualiza también las instancias vinculadas que alojan las stacks.

**Validación de Windows 11 / WSL2:** guía de instalación, acciones Compose, copias Restic/Zerobyte e instancias vinculadas probadas. Las correcciones de los montajes Windows del sidecar y del reinicio ordenado de servicios con red compartida conservan las rutas y permisos Linux/Unraid. [Windows 11 con Docker Desktop (WSL2)](docs/windows.es.md). Tras reiniciar Windows, algunos montajes WSL requieren la recuperación manual descrita en la guía.

**Verificación de actualizaciones de imágenes :** ImageWatcher recupera imágenes cuyo tag local desapareció, verifica cada réplica afectada después de Compose y señala las discrepancias como fallos. Las actualizaciones no verificables no cambian la fecha. Las imágenes descargadas quedan protegidas de la limpieza durante 24 horas tras un intento interrumpido o no verificado. [Verificación de actualizaciones de imágenes](docs/image-update-verification.es.md).

**Compatibilidad mejorada con Unraid :** Correcciones verificadas en una VM con Unraid 7.3.4: restaurar los archivos `.env` de las stacks, editar Compose sin alterar los permisos de configs/secrets y abrir los enlaces correctos de los puertos publicados. Estas correcciones comunes también benefician a otras instalaciones, sin activar un modo especial para Unraid. Incluye plantilla y guía de instalación; Zerobyte gestionado se reconecta tras recrear Enhanced. [Guía de instalación Unraid](extra/unraid/README.es.md).

**Reintentar actualizaciones programadas aplazadas :** Si otra actualización ocupa el bloqueo de Docker a la hora prevista, la imagen permanece en espera y se reintenta en los siguientes ciclos de un minuto, incluso tras reiniciar Enhanced. Se respetan las pausas, exclusiones, cambios de horario y la ventana global de mantenimiento. Los fallos reales de actualización no se reintentan cada minuto.

</details>

<details>
<summary><strong>Octubre de 2026</strong></summary>

**Monitorización con versiones recientes de Docker :** Lectura de `Action` y `Actor.ID` en los eventos Docker, con respaldo de los campos antiguos, para recuperar las alertas de reinicios en bucle, notificaciones unhealthy y acciones auto-heal configuradas. Se conservan los intervalos entre alertas y las protecciones de actualización sin interrupción.

**Iconos del navegador y móviles :** Los iconos ICO y PNG se regeneran a partir del logotipo SVG de Enhanced en lugar de mostrar rayas de colores. Las URL versionadas renuevan la caché del navegador; puede ser necesario volver a crear un acceso directo ya instalado en la pantalla de inicio.

**Elegir la copia previa a la autoactualización :** Tres opciones antes de actualizar Enhanced: Restic (predeterminada), Zerobyte con copia verificada o ninguna copia previa tras aceptar el riesgo de pérdida de datos. En este último modo, Enhanced no ejecuta ni verifica ninguna copia y no exige pruebas de una copia externa. Con Zerobyte, una tarea dedicada debe completarse correctamente y su nuevo snapshot debe contener el archivo de recuperación de esta actualización; un fallo o un plazo de 30 minutos bloquea la actualización. El rollback de imagen no restaura datos modificados.

**Notificaciones de limpieza más claras :** Los informes de Discord y Apprise identifican la instancia y resumen cada categoría; la salida completa de Docker se conserva en el historial. Las protecciones de imágenes detectadas en la última comprobación se distinguen de los fallos reales. La imagen de Enhanced incluye Buildx.

**Hora predeterminada de las actualizaciones programadas :** Elige la hora propuesta para las actualizaciones de imágenes programadas en Imágenes. Los horarios existentes no cambian; las stacks vinculadas utilizan el ajuste y la zona horaria de planificación de su instancia anfitriona.

**Actualizaciones sin interrupción del servicio :** Enhanced inicia y comprueba el contenedor nuevo antes de cambiar el tráfico y retirar el antiguo. Opción desactivada por defecto; requiere una aplicación que admita dos copias simultáneas temporalmente, CPU/RAM adicional y Traefik o el relé TCP propuesto. La instalación inicial, los reinicios, Recreate y el rollback pueden interrumpir el acceso. [Configuración y precauciones](docs/service-rollout.es.md) · [Wowu/docker-rollout](https://github.com/Wowu/docker-rollout).

**Inicio de sesión OIDC nativo:** inicia sesión con un proveedor OpenID Connect como Pocket ID, Authentik, Keycloak o Google, sin proxy inverso y junto con las cuentas locales y la 2FA. Se configura con las variables de entorno `DOCKGE_OIDC_*` y el flujo Authorization Code con PKCE. Los nuevos usuarios OIDC son cuentas limitadas sin acceso hasta que un administrador lo conceda, salvo que figuren en `DOCKGE_OIDC_ADMIN_USERS` o pertenezcan a `DOCKGE_OIDC_ADMIN_GROUPS`; con grupos de administración, el rol sigue la pertenencia al grupo en cada inicio de sesión. No existe la regla implícita «el primer usuario es administrador»: en una instalación nueva, crea primero el administrador o configura una correspondencia de administración. Una cuenta local existente solo se vincula con `DOCKGE_OIDC_LINK_EXISTING=true`. Los inicios de sesión OIDC no piden el código TOTP local, y OIDC se ignora en los modos `disabled` y `trusted-proxy`. Si activas `DOCKGE_OIDC_DISABLE_LOCAL_LOGIN=true`, ten a mano el procedimiento de recuperación. [Guía](docs/oidc.es.md).

**Nombre predeterminado del archivo Compose :** COMPOSE_FILENAME permite elegir compose.yaml (predeterminado), compose.yml, docker-compose.yaml o docker-compose.yml solo para stacks nuevos. Los stacks existentes y adoptados conservan sus archivos. Se rechazan otros nombres y rutas.

**Puertos predeterminados de Socket.IO :** Un origen del navegador con el puerto HTTP/HTTPS implícito coincide ahora con una cabecera Host con :80/:443 explícito, también en IPv6. Se siguen rechazando hosts y puertos no equivalentes; las cabeceras del proxy no evitan esta comprobación.

**Límites de CPU/RAM por servicio :** Límites opcionales de CPU/RAM por servicio en el editor Compose del administrador. Los alias existentes siguen siendo coherentes; los demás ajustes y los permisos restringidos se conservan. Aplique al borrador, guarde y despliegue explícitamente. Inspirado en Isurupro7 (Dockge #1006). Un límite de RAM demasiado bajo puede detener el contenedor por falta de memoria. La CPU se limita. Eliminar un límite no reserva recursos. Las expresiones existentes se conservan hasta editarlas. Los demás ajustes no cambian. Los overrides, extends o archivos incluidos pueden seguir imponiendo límites: revise el Compose final. Una advertencia visible sobre la RAM exige confirmación antes de aplicar un límite de memoria nuevo o modificado.

**Se respetan las imágenes ignoradas:** ImageWatcher vuelve a comprobar **Ignore** tras la consulta al registro, antes de la descarga y de nuevo justo antes de recrear los contenedores, incluidas las actualizaciones programadas ya seleccionadas y el contenedor Dozzle gestionado. También se bloquean los candidatos obsoletos de los lotes manuales. Una descarga ya iniciada puede terminar, pero no le sigue ninguna recreación; una recreación de Docker ya en curso no se interrumpe.

**Cuentas locales con acceso limitado:** En **Ajustes → Seguridad → Usuarios y permisos**, cree cuentas limitadas y seleccione por stack local o vinculada los permisos de consulta, registros, iniciar, detener, reiniciar, actualizar y recrear. Sin selección no hay acceso. Las cuentas existentes siguen siendo administradoras. El espacio dedicado no permite acceder a Compose/.env, terminal, archivos, eliminación, copias de seguridad ni ajustes. Actualice ambos extremos de las instancias vinculadas, incluidos los agentes inversos; no se omiten las protecciones para agentes antiguos. Los permisos identifican instancia y nombre de stack: revíselos al reutilizar un nombre. Revocar desconecta las sesiones, pero no cancela operaciones Docker ya iniciadas. Los registros pueden contener secretos. Autenticación local con permisos opcionales por servicio para todas sus réplicas, incluso tras recrearlas. Cada usuario gestiona contraseña, TOTP y códigos de recuperación; el administrador puede restablecer 2FA o eliminar solo la cuenta. Se rechazan acciones que afecten a dependientes del espacio de red; el inicio delegado no inicia dependencias. Con la autenticación por trusted proxy, cada identidad del proxy usa la cuenta local con el mismo nombre; una identidad desconocida se crea como cuenta limitada sin permisos, salvo el primer usuario de una instalación nueva y las identidades indicadas en `DOCKGE_AUTH_PROXY_ADMIN_USERS`. [Detalles técnicos](docs/scoped-users.md).

**Plantillas Compose y agentes remotos:** Enlaces HTTP/HTTPS con nombre, plantilla .env predeterminada configurable, etiquetas persistentes de agentes y filtrado, además de conexiones inversas opcionales con tokens individuales y registro automático tras configurar la cuenta local. Los agentes inversos pertenecen a su servidor central; las transferencias de datos entre servidores siguen requiriendo federación directa. Basta con una cuenta de administrador local existente; no hay que crear otra. [Documentación](docs/compose-and-reverse-agents.md).

**Enlaces de puertos:** Elija Nombre de host o Dirección IP para los enlaces de puertos en Ajustes → General. Cada instancia vinculada conserva su elección; se mantiene el comportamiento predeterminado. El modo Nombre de host prioriza el nombre principal y después la dirección del navegador/agente. El modo IP usa una IP conocida o una IPv4/IPv6 explícita accesible. Sin IP conocida, el puerto sigue visible sin enlace y con una explicación emergente. Configure cada instancia anfitriona por separado y actualice ambos extremos para transmitir esta preferencia; los agentes antiguos conservan su comportamiento. No cambia los puertos Docker, DNS ni los nombres guardados.

**Seguridad TLS y actualizaciones de seguridad:** Se actualizan los almacenes de certificados y los componentes TLS de las imágenes tras el incidente de eMudhra. Las pruebas incluyen las cadenas afectadas, los dos casos No CT y una conexión HTTPS válida. Las imágenes en ejecución no cambian; su sustitución debe planificarse después de la validación. La imagen pasa además a Node.js 26.12.1 para las versiones de seguridad de Node.js de octubre de 2026, y `follow-redirects` y la compilación de Restic incluida reciben correcciones de seguridad. [Detalles del incidente](https://emudhra.we-have-a-problem.com/) · [Comprobaciones TLS](security/emudhra/README.md)

**Comprobaciones Compose y Home Assistant:** Avisos de conflictos de puertos antes de guardar/desplegar, con variables, overrides y rangos resueltos; comparación de referencias de imágenes ejecutadas y corrección del YAML para revisar. Integración opcional de Home Assistant con sensores y controles de inicio/parada/reinicio limitados por permisos. [Guide](docs/HOME-ASSISTANT.md).

**Instance / Global:** Inicio: estadísticas locales primero y totales globales independientes de los filtros de stacks debajo. Cada tarjeta de resumen ofrece detalles por instancia y enlaces directos a sus menús. Las instancias desconectadas o antiguas aparecen como no disponibles; el resumen de copias distingue las instancias desactivadas.

**Estado de servicios de stacks detectadas:** Los proyectos Compose detectados pero no adoptados, como DDEV, ya no generan errores repetidos `spawn docker ENOENT` cuando su directorio no existe en la raíz de stacks. Las stacks externas adoptadas usan su directorio, nombre de proyecto y archivos Compose registrados para consultar el estado.

**Autenticación TOTP de dos factores opcional:** Actívela en **Ajustes → Seguridad → Ajustes 2FA** con su contraseña actual, escanee el código QR y confirme un código de su aplicación de autenticación. Guarde los diez códigos de recuperación de un solo uso; solo se muestran una vez. Está desactivada de forma predeterminada y protege el inicio de sesión local, no la autenticación por proxy ni los tokens de federación. Antes de activar la 2FA, utilice tokens de federación para las instancias vinculadas; las conexiones solo con contraseña dejarán de funcionar.

Guarde todo `/app/data`, incluido `two-factor.key`. Restaurar solo la base de datos no permite descifrar el secreto sin esta clave. Si pierde la aplicación y todos los códigos de recuperación, un administrador del contenedor puede ejecutar `./node_modules/.bin/tsx ./extra/reset-two-factor.ts --username ACCOUNT --confirm` desde `/app` y reiniciar Enhanced; la contraseña no cambia.

**Historial CPU/RAM por servicio Compose:** Active la grabación en **Monitorización** y abra **Consumo de recursos** en las acciones del stack. Los gráficos compactos muestran el total del stack y un historial por servicio Compose, incluidos los proyectos Compose no gestionados. Las actualizaciones y recreaciones conservan el mismo historial; las réplicas simultáneas se suman antes de calcular promedios y máximos. Las mediciones existentes se conservan sin reinicio. Períodos: 24 horas, 7 días, 1 mes, 1 año o todos los datos registrados. La grabación está desactivada por defecto y recoge muestras cada 5 minutos sin navegador abierto. CPU: 100 % equivale a un núcleo; la RAM en Linux excluye la caché recuperable. Se conservan los huecos y pueden perderse picos entre muestras. Los totales excluyen procesos nativos del host y contenedores fuera de Compose. Se mantiene la ordenación CPU/RAM en la lista de stacks.

**Copias con Zerobyte:** conecta una instancia existente o instala una instancia Compose dedicada desde **Copias de seguridad → Zerobyte**. Úsala junto con Restic nativo o para tus copias programadas, con repositorios separados. Incluye asistente de configuración, parada y reinicio protegidos de aplicaciones, comprobaciones del almacenamiento, restauraciones de prueba dedicadas y supervisión multiservidor de solo lectura. Si el almacenamiento de red no está disponible, la copia se bloquea sin recurrir al almacenamiento local. [Guía de configuración y recuperación](docs/zerobyte.es.md).

**Evitar que Restic guarde su propio repositorio:** si un repositorio local está dentro de una carpeta seleccionada, Enhanced le avisa y lo excluye automáticamente. Por ejemplo, puede mantener `/app/data` como origen y `/app/data/backups` como repositorio. No se permite seleccionar el propio repositorio ni sus subcarpetas como origen. Se conservan las rutas, contraseñas y opciones de retención existentes.

**Asistente opcional de comprobación de salud por servicio:** pulse **Configurar comprobación de salud** en un servicio de una stack existente o al crear una nueva. El asistente propone una URL HTTP local o un puerto TCP según los puertos internos de Compose. Revise o cambie el destino y el comando exacto antes de añadirlo al YAML; las comprobaciones existentes nunca se reemplazan automáticamente. La prueba se ejecuta dentro de la imagen, que debe incluir `/bin/sh` y `curl`/`wget` o `nc`. Compruebe el estado tras el despliegue; un puerto TCP abierto no garantiza que la aplicación esté lista.

En el modo de edición de Compose, **Comprobaciones de salud** también aparece en la barra de acciones de la stack. Elija el servicio si hay varios.

#### Actualizaciones e ImageWatcher


**Zona horaria de programaciones y TZ opcional por stack:** Seleccione la **Zona horaria de las programaciones** en **Ajustes → General**. Controla el inicio/parada de stacks, las actualizaciones de imágenes, las franjas de autoactualización y los crons nativos de Restic y seguridad de esta instancia. Sin elección explícita se conserva la zona actual del proceso; no se reescriben las horas guardadas. Las instancias vinculadas y herramientas externas como Zerobyte conservan sus propios ajustes. Los intervalos relativos, vencimientos de pausas y retenciones no cambian. Se aplica el horario de verano de la zona elegida: una hora inexistente no garantiza ejecución y una hora repetida puede ocurrir dos veces. Es preferible elegir una hora fuera de la transición, como las 04:00.

En las acciones de edición del stack, **Zona horaria de los contenedores** ofrece una opción **desactivada por defecto** para añadir `TZ` al borrador Compose y su override. Los valores existentes o heredados, incluidos los posibles valores de `env_file`/`extends`, requieren confirmación. Revise el YAML, guarde y recree/despliegue los contenedores. Las imágenes deben admitir `TZ`. No se modifican archivos `.env`/`env_file`; futuros cambios globales no reescriben ni recrean los stacks automáticamente.

**Notificaciones de actualizaciones de imágenes:** Discord y Apprise anuncian una actualización pendiente una sola vez por stack, imagen y digest remoto, incluso si espera una franja programada. Este registro se conserva tras reiniciar Enhanced. Un nuevo digest se vuelve a anunciar; los resultados de las actualizaciones automáticas mantienen su propia notificación. Los envíos fallidos se reintentan en las comprobaciones siguientes, por separado para cada webhook de Discord y el destino Apprise configurado.

**Los servicios detenidos permanecen detenidos:** una actualización automática de imagen se aplaza si un servicio Compose seleccionado, incluido un compañero necesario del espacio de nombres de red, está detenido o ausente. ImageWatcher vuelve a comprobarlo después de la descarga y antes de recrearlo, y reintenta más adelante. No utiliza `compose up` para iniciar un servicio detenido.

**Intervalos de comprobación:** en **Watcher > Imágenes**, el análisis general cubre todas las imágenes cada **6 horas por defecto**. Las imágenes en modo **Inmediato** también reciben comprobaciones específicas cada **5 minutos por defecto**. Este intervalo se puede ajustar en minutos u horas (entre 5 minutos y 24 horas), o desactivar solo las comprobaciones periódicas específicas; el análisis general sigue activo. Al seleccionar el modo Inmediato, todavía se puede iniciar una comprobación específica puntual.

**Preparación de montajes del host en macOS**

Antes de iniciar o actualizar una pila, Enhanced pide a Docker que prepare directamente cada directorio de origen de un montaje bind. Esto también cubre las rutas compartidas por Docker Desktop en macOS, como `/Users/...`, sin suponer que montar `/` permite acceder al sistema de archivos de macOS. Los montajes de archivos como `/etc/localtime` no se crean como directorios. Si Docker no puede acceder a una ruta de origen, la operación se detiene con el error real de Docker; compruebe que el directorio esté compartido con Docker Desktop.

**Espacio de Docker y conservación de imágenes antiguas de Enhanced**

Antes de la copia de seguridad o la descarga, la autoactualización comprueba el espacio libre del almacenamiento del daemon Docker. Se aplaza si falta espacio o no puede comprobarse; una actualización manual se detiene con una explicación. Un updater desaparecido se detecta en cualquier etapa; una descarga todavía activa después de 20 minutos se señala sin declararla detenida. Después de una actualización correcta, las imágenes antiguas de Enhanced sin uso obtenidas por digest se revisan cada día y pueden eliminarse tras 48 horas. Las imágenes activas, de reversión, recuperación o explícitamente excluidas siguen protegidas; esto no activa la limpieza general de imágenes.

**Coordinación más segura entre ImageWatcher y Self-Update**

Las consultas de registros y DNS ya no retrasan la actualización de Dockge-Enhanced. Las actualizaciones de imágenes, reversiones y limpiezas de etiquetas de rollback que modifican Docker comparten una reserva exclusiva con Self-Update: las operaciones incompatibles se aplazan en lugar de ejecutarse a la vez. El estado `scheduled` no bloquea innecesariamente ImageWatcher; el estado persistente protege al sidecar después de un reinicio. El panel de Actualizaciones prioriza la operación activa frente a una comprobación antigua de disponibilidad.

**Actualizaciones de imágenes agrupadas por stack**

La página de un stack permite aplicar los modos **Desactivado**, **Inmediato** o **Programado** a todas las imágenes elegibles. La vista previa muestra los cambios y se puede **conservar las excepciones individuales** (opción predeterminada) o reemplazarlas. Los servicios con `dockge.imageupdates.check=false` permanecen protegidos, las imágenes compartidas se cuentan una sola vez y las instancias vinculadas usan la misma validación. Las imágenes futuras no heredan esta configuración.

**ImageWatcher: actualizaciones inmediatas más rápidas y fiables**

Para las imágenes configuradas como **Inmediato**, ImageWatcher realiza una comprobación dirigida al activar la opción y después cada **5 minutos**, sin aumentar la frecuencia del análisis global. Cuando varias stacks comparten la misma imagen `:latest`, Enhanced comprueba la imagen **realmente ejecutada por cada contenedor**, no solo la etiqueta local: un servicio que sigue utilizando una versión antigua ya no aparece incorrectamente como actualizado. Las peticiones idénticas a los registros se comparten, los límites HTTP 429 activan una espera y cada comprobación se resume en los logs. Se respetan las pausas, las ventanas de mantenimiento y las protecciones de rollback.

**Exclusiones de estado y actualizaciones por servicio**

El editor visual de Compose puede añadir `dockge.status.ignore: "true"` para que un servicio opcional no degrade el estado global del stack tras desplegarlo, aunque su propio estado siga visible. También puede añadir `dockge.imageupdates.check: "false"` para excluir un servicio de las comprobaciones de ImageWatcher y de las actualizaciones automáticas o por lotes. La actualización explícita del servicio sigue disponible. Se conservan las etiquetas existentes y su sintaxis YAML. Funciones inspiradas en [hamphh/dockge](https://github.com/hamphh/dockge).

**Actualizar todas las imágenes Docker disponibles**

La página Actualizaciones procesa las imágenes detectadas una por una mediante el flujo Compose y de reversión existente. Muestra el progreso, se detiene ante el primer error y mantiene separada la autoactualización de Enhanced.

**Diagnósticos y metadatos de ImageWatcher (#493–#495)**

La vista Imágenes permite ordenar primero los errores. Se conservan los objetivos temporalmente inaccesibles, los tiempos de espera de manifiestos tienen reintentos limitados, los errores de registro/autenticación/digest son más claros y la fecha del stack solo cambia tras una actualización aplicada y confirmada.

**Controles de actualización de stacks e imágenes (#489–#490)**

La política automática de todo un stack se abre desde la barra de acciones en un diálogo, sin cambiar los ajustes individuales de contenedores. Los botones de actualizar, ignorar, pausar y revertir imágenes son más compactos y mantienen etiquetas accesibles.

**DNS de respaldo para comprobaciones de registries**

En **Watcher > Imágenes > DNS de respaldo**, se puede activar el respaldo DNS (desactivado por defecto), añadir, editar o eliminar servidores IPv4/IPv6 y probar consultas A y AAAA con tiempos y diagnósticos. El DNS del sistema tiene prioridad: el respaldo solo se usa ante fallos de resolución DNS en las solicitudes HTTP compatibles de ImageWatcher a registries y servicios de tokens. Quad9 (`9.9.9.9`, `2620:fe::fe`) y Cloudflare (`1.1.1.1`, `2606:4700:4700::1111`) son ejemplos modificables. Se conservan los ajustes guardados. No cambia el DNS del host ni de Docker Engine; las descargas y autoactualizaciones realizadas por Docker Engine no están cubiertas.

**Autoactualización mediante Docker Socket Proxy**

La comprobación de autoactualización y el sidecar de actualización siguen el endpoint Docker que Enhanced usa realmente: un socket Unix (incluido `DOCKGE_DOCKER_SOCKET`) o `DOCKER_HOST=tcp://…` detrás de un Docker Socket Proxy de confianza. En modo TCP no se monta ningún socket ficticio; el sidecar se conecta a las redes Docker de la instancia antes de consumir el plan firmado. Los permisos que debe permitir el proxy se describen más abajo, en la sección del flujo de actualización automática.

#### Copias de seguridad, limpieza y fiabilidad

**Limpieza de imágenes Docker más rápida y resistente a carreras**

La limpieza por lotes ahora carga el inventario Docker una sola vez y después revalida únicamente la imagen objetivo justo antes de cada `docker rmi`. La página Recursos ya no ejecuta un enorme `docker image inspect` solo para mostrar la lista, la inspección se limita por lotes y tolera que una imagen desaparezca durante una limpieza concurrente, y la expiración de rollbacks utiliza el mismo bloqueo de limpieza Docker. Se mantienen las protecciones de contenedores, rollback/recuperación y periodos de gracia.

**La limpieza usa ahora las referencias Docker reales**

La limpieza de imágenes sin uso ya no supone que el `Repository:Tag` mostrado por `docker images` sea una referencia realmente asociada y eliminable. Utiliza los `RepoTags` y `RepoDigests` inspeccionados, retira todas las referencias necesarias y, si hace falta, aplica un fallback seguro por Image ID antes de verificar que la imagen física desapareció. Se mantienen las protecciones de contenedores, exclusiones, Enhanced activa, recuperación, rollback y periodos de gracia.

**Los informes de limpieza ahora coinciden con el estado observado de Docker**

Cuando una inspección por lotes no devuelve una imagen, la limpieza comprueba ahora directamente su Image ID antes de declararla ausente. Cada eliminación se verifica de nuevo y un inventario final ligero de Docker confirma el resultado informado. Recursos muestra por separado el uso Docker y el estado de limpieza: una imagen `sin uso` todavía puede ser Enhanced activa, estar protegida para recuperación o rollback, ser demasiado reciente o estar excluida. Las imágenes sin etiqueta se describen de forma neutral como **Imagen sin etiqueta**, no como imágenes antiguas. El flujo sigue limitado a un inventario inicial, controles dirigidos y una verificación final ligera.

**Limpieza fiable de imágenes antiguas Dockge-Enhanced `<none>`**

Las imágenes antiguas `ghcr.io/aerya/dockge-enhanced:<none>` ahora se seleccionan desde el inventario Docker en lugar de depender de metadatos `RepoDigests` que pueden desaparecer tras un retag. Las imágenes que superan la protección de 48 h del self-update pueden limpiarse de forma fiable, mientras la imagen activa y las imágenes protegidas por recuperación permanecen intactas. El resumen de limpieza tampoco cuenta ya las imágenes normales realmente usadas como candidatas protegidas.

**Las imágenes sin uso `repository:<none>` ahora se eliminan realmente**

Docker puede conservar el nombre del repositorio de una imagen aunque su etiqueta pase a `<none>`. Hasta ahora esas imágenes quedaban entre la limpieza de huérfanas (`<none>:<none>`) y la de imágenes sin uso con etiqueta, por lo que los botones y la limpieza programada podían dejarlas acumulándose. Ahora se tratan como imágenes sin uso por Image ID, respetando contenedores, exclusiones, protecciones de rollback/recuperación y periodos de gracia. Las imágenes antiguas de Dockge-Enhanced mantienen además su protección especial de 48 h para self-update.

**Edad de limpieza por imagen para versiones antiguas de Dockge-Enhanced**

Las imágenes antiguas `ghcr.io/aerya/dockge-enhanced:<none>` obtenidas por digest ahora caducan de forma independiente. Una nueva autoactualización correcta ya no reinicia el plazo de 48 h de todas las imágenes Enhanced anteriores: cada imagen obsoleta se evalúa según su propia fecha de creación, mientras la imagen activa y los snapshots de recuperación siguen protegidos. Si la limpieza Docker unificada usa un periodo de gracia mayor, ese valor más alto sigue teniendo prioridad.

**Limpieza Docker unificada y recuperación exacta**

Recursos Docker comparte un único inventario por Image ID entre la página Imágenes, la vista previa de Limpieza y las purgas. El mismo periodo de gracia se aplica ahora a la limpieza manual y automática, las distintas etiquetas de una misma imagen física cuentan una sola vez y una imagen que desaparece durante la limpieza se considera ya ausente en lugar de un error. Las imágenes de contenedores detenidos y los recursos de rollback/recuperación siguen protegidos. Imágenes, redes, volúmenes y caché de build se seleccionan por separado, los resultados se guardan por categoría y los vencimientos se comprueban cada 15 minutos con una sola recuperación tras una suspensión o reinicio. Al activar la limpieza unificada se suspenden los ajustes antiguos sin borrarlos.

**Inicialización y usabilidad de Restic (#491)**

Guardar ajustes, ejecutar copias y mantener repositorios son acciones separadas; el estado del repositorio y la ayuda de retención son más claros y se refuerza la inicialización.

**Mensajes backend en inglés (#477)**

Los errores de contraseña de Restic, los informes de limpieza y los mensajes de autoactualización dejan de mostrarse en francés en instalaciones inglesas.

**Healthcheck con un proxy HTTP configurado**

El healthcheck integrado del contenedor ignora las variables de proxy y consulta directamente `127.0.0.1`, de modo que un proxy configurado o inaccesible ya no marca Enhanced como «unhealthy». Los demás accesos de red siguen usando el proxy configurado.

#### Supervisión e integraciones

**Monitorización eléctrica opcional con PowerWatch**

[PowerWatch](https://github.com/Aerya/PowerWatch) puede conectarse en modo **Externo**, que solo lee un contenedor local o una URL HTTP(S) existente sin controlarlo nunca, o desplegarse en modo **Gestionado** como una stack Compose real. La instalación gestionada detecta las capacidades RAPL, MSR y NVIDIA del host, activa únicamente los accesos necesarios, nunca utiliza `privileged: true` y conserva el historial y los ajustes en un volumen persistente al detenerse o desactivarse.

La potencia instantánea global, su nivel de confianza y un enlace directo a la WebUI aparecen en Monitoring, la barra del sistema y los resúmenes compactos de instancias vinculadas mediante la federación existente. La barra del sistema y las tarjetas de instancia muestran solo los vatios junto al icono eléctrico; el tooltip identifica PowerWatch y su confianza Measured o Estimated. PowerWatch mide o estima el consumo según los sensores disponibles.

También puede instalarse y gestionarse un **PowerWatch Hub** desde Enhanced, o conectarse uno existente mediante su URL WebUI. Sigue siendo un servicio independiente: agrupa las API HTTP privadas de instancias PowerWatch existentes en su propio panel y no necesita privilegios de hardware del host. Dockge-Enhanced solo abre este enlace global del Hub; no lo duplica para cada instancia vinculada. PowerWatch dispone ahora de autenticación nativa opcional, **desactivada por defecto**, con tokens API Bearer de solo lectura. **Enhanced ya admite los tokens Bearer de solo lectura** para consultar directamente instancias PowerWatch protegidas. Introduce el token en **Monitorización → PowerWatch → Token API de solo lectura**. El token guardado permanece oculto y nunca se envía al Hub. El Hub también ofrece un token opcional para proteger su administración. Nunca expongas una interfaz sin protección a Internet.

**Servicios opcionales: Kula, Dozzle, PowerWatch y Hub**

En **Monitoring** (`/watcher/monitoring`), los cuatro servicios de terceros tienen tarjetas independientes con descripción y enlace a GitHub. PowerWatch y Hub incluyen modos externo y gestionado, instalación, inicio, reinicio, parada y prueba de conexión. El Hub gestionado utiliza el binario `powerwatch-hub` de la imagen PowerWatch, escucha de forma predeterminada en `127.0.0.1:3065` y conserva los datos en su propio volumen Docker.

El Hub funciona sin un PowerWatch local. Un servicio accesible únicamente en `127.0.0.1` del host **no puede ser alcanzado directamente desde el contenedor Hub**: se necesita una dirección privada accesible y protegida. No exponga interfaces sin protección a Internet: la autenticación nativa de PowerWatch es opcional.

Para conectar un **PowerWatch existente**, indique únicamente la dirección de su **WebUI** (por ejemplo, `http://192.168.0.64:3064`) en el campo URL de PowerWatch: Enhanced consultará automáticamente `/api/snapshot` en esa dirección. Una URL de WebUI distinta solo es necesaria en configuraciones especiales con proxy inverso y permanece en las opciones avanzadas. Para un **Hub existente**, basta con su dirección WebUI; Enhanced utiliza `/api/hub/snapshot` automáticamente.

**Historial opcional de CPU/RAM del host**

Monitoring puede guardar una muestra ligera de CPU y RAM cada 5 minutos sin navegador abierto. El gráfico SVG adaptable ofrece 24 horas, 7 días, 1 mes o un rango personalizado; el periodo mostrado puede guardarse y restaurarse en la siguiente visita. Los periodos largos se agregan en el servidor y los apagados quedan visibles como huecos. El registro está desactivado por defecto y continúa en modo de bajo consumo si se activa expresamente.

El historial opcional de CPU/RAM conserva sus interrupciones reales de muestreo, pero usa un gráfico más compacto inspirado en PowerWatch, con líneas de cuadrícula más ligeras y áreas rellenas sutiles.

#### Stacks, interfaz y usabilidad

**Acciones de stack accesibles directamente**

Todas las acciones del stack están disponibles directamente en la barra de acciones, sin submenús, en grupos separados visualmente que pasan a la línea siguiente según el ancho disponible. Los modos solo iconos e iconos con texto conservan sus tooltips; los comandos, las condiciones de disponibilidad y las confirmaciones no cambian.

**Interfaz en alemán**

La interfaz y las novedades están disponibles en alemán, con README y changelog en alemán. Las notificaciones de Discord y Apprise usan el inglés cuando se selecciona el alemán.

**Contadores de contenedores en la página de inicio**

La página de inicio muestra los contenedores en ejecución, detenidos y en pausa, incluidos los de las instancias vinculadas accesibles. Los contadores de stacks y contenedores siguen el filtro de instancia de la lista de stacks.

**Arranques de stacks más seguros y comprobaciones de imágenes inmediatas**

Antes de las operaciones de inicio, despliegue o recreación, Enhanced prepara los directorios de bind absolutos que faltan cuando el montaje es claramente un directorio. Es especialmente útil en NAS como Synology, donde Docker rechaza un origen de bind que aún no existe. Los orígenes que parecen archivos nunca se crean como directorios. Elegir la actualización automática **Inmediato** para una imagen lanza ahora una comprobación dirigida en cuanto se guarda la política. Los reinicios correctos de un stack también actualizan su estado real y ocultan la salida de progreso de Compose ya obsoleta.

**Volúmenes y registros más claros en las stacks**

Los volúmenes montados y los contenedores reales usan filas compactas en lugar de botones de ancho completo. En los registros, los tres filtros aparecen uno debajo de otro, las acciones se agrupan y la búsqueda queda al final; los nombres de los filtros siguen disponibles para las tecnologías de asistencia. Los ajustes de apariencia permiten activar las marcas de tiempo por defecto en este navegador.

**Paletas de colores para el día y la noche**

Los ajustes de apariencia ofrecen ahora paletas distintas para los modos claro y oscuro: cuatro opciones de día y ocho de noche, incluidos los temas originales. Catppuccin, Nord, Solarized, Dracula, Gruvbox, Tokyo Night y Rosé Pine cambian los colores de la página, la cabecera, los paneles y los controles. Las preferencias se guardan en el navegador y el modo Auto sigue el tema del sistema.

**Conexiones fiables entre instancias vinculadas**

Añadir o modificar una instancia vinculada ahora actualiza las sesiones del navegador sin desconectar las conexiones de federación. Ambas instancias permanecen conectadas tras sincronizar la malla y después de un reinicio.

**Gestores de contraseñas**

La creación de la cuenta identifica ahora los campos de usuario y nueva contraseña para los gestores de contraseñas del navegador.

**Controles de stacks y creación Compose**

La pausa/reanudación congela los contenedores sin eliminar volúmenes. Las actualizaciones automáticas de imágenes esperan hasta reanudar; la acción se bloquea durante copias o restauraciones Restic y la pausa no está disponible para la propia stack de Enhanced ni para stacks con políticas de copia que detienen servicios o usan hooks. Los ajustes generales incluyen una plantilla Compose predeterminada validada solo para nuevas stacks. El README.md de cada stack se abre desde un botón en lugar de una barra de ancho completo; los iconos de acciones de contenedor muestran ayuda contextual. La protección ya existente para modos octales `tmpfs` y el resaltado de variables Compose no cambian.

**Acciones de stack más claras**

Los botones explican ahora qué ejecutan. Un panel de ayuda muestra los comandos Docker Compose reales de la stack seleccionada, incluidas sus opciones de proyecto y archivos Compose, con enlaces a la documentación Docker. El antiguo botón « Detener y desactivar » se llama ahora « Desmontar la stack »: ejecuta `docker compose down` tras una confirmación y elimina contenedores y redes Compose, pero no volúmenes con nombre, datos bind, archivos Compose ni imágenes. Los volúmenes anónimos pueden no volver a montarse con el siguiente `up`.

**Nombre visible de las stacks**

Puede definir un nombre visible desde la página de cada stack. Su nombre técnico, proyecto Compose, selección de copias de seguridad y ruta de restauración no cambian; el nombre técnico sigue visible junto al alias.

**Vista por contenedor real**

Cada servicio Compose muestra sus contenedores por separado, incluidas las réplicas. Puede abrir uno para ver su estado, salud, imagen, puertos, recursos y registros recientes, o iniciar, detener y reiniciar solo ese contenedor. Las acciones sobre el servicio completo no cambian. Función inspirada en [Lorwell/dockge](https://github.com/Lorwell/dockge).

**Gestor de archivos del host opcional**

La página Archivos, activada expresamente, permite explorar un directorio dedicado del host, editar pequeños archivos UTF-8, transferir archivos y seguir registros escritos en archivos, tanto localmente como en una instancia Enhanced vinculada. Es independiente del navegador de volúmenes por pila y no permite acceder a rutas fuera de la raíz autorizada.

Monte únicamente el directorio que quiera exponer en Enhanced y configure `DOCKGE_FILE_MANAGER_ROOT` con su ruta **dentro del contenedor**. Por ejemplo, añada `- /srv/compartido:/managed-files` a `volumes:` y `DOCKGE_FILE_MANAGER_ROOT: /managed-files` a `environment:`. Sin esta configuración, el gestor permanece desactivado; **no monte `/` ni un directorio amplio del host**. También rechaza operaciones si la autenticación está desactivada. `DOCKGE_FILE_MANAGER_MAX_FILE_SIZE` limita opcionalmente las transferencias (100 MiB por defecto); la edición de texto en línea se limita a 1 MiB. Cada instancia vinculada necesita su propio montaje y ajuste.

**Copiar y pegar en los terminales de contenedores**

El clic derecho abre el menú nativo Copiar/Pegar del terminal. El pegado con teclado también funciona en direcciones HTTP locales sin depender de la API del portapapeles del navegador.

**README.md para las pilas gestionadas**

La página de una pila permite mostrar y editar un `README.md` en Markdown, guardado junto al archivo Compose. Es distinto de la nota breve y se transfiere al copiarla o moverla a otra instancia Dockge-Enhanced. Esta función no modifica las pilas externas.

</details>

<details>
<summary><strong>Septiembre de 2026</strong></summary>

**Limpieza automática de imágenes más fiable**

La limpieza ya no salta la siguiente ejecución programada si la anterior terminó unos segundos después de la hora prevista. Se conservan las imágenes usadas por cualquier contenedor, incluso detenido, y las imágenes de rollback. Las imágenes antiguas de Dockge-Enhanced descargadas por digest pueden eliminarse en la siguiente limpieza al menos 48 horas después de una autoactualización correcta; se conservan la imagen activa y las de recuperación. Los errores Docker de la última limpieza aparecen en Recursos Docker.

**Alertas de disponibilidad de federación sin spam nocturno**

Las notificaciones del disyuntor ahora están ligadas a un episodio continuo de indisponibilidad: cada instancia vinculada envía como máximo una alerta mientras el peer siga fuera de línea y la alerta solo se rearma después de que el peer vuelva a autenticarse correctamente. Cada instancia remota también puede marcarse localmente como **Máquina intermitente — no alertar si no está disponible**. Este modo está pensado para PC, portátiles y otros peers que se apagan o suspenden habitualmente; las reconexiones automáticas, el backoff y la protección del disyuntor siguen activos. Como la preferencia es local, hay que marcar el peer intermitente en cada instancia Dockge siempre encendida desde la que no se quieran recibir alertas.

**Transporte de federación compartido a nivel de proceso**

La federación utiliza ahora un único transporte saliente compartido por proceso Dockge-Enhanced, en lugar de un conjunto de conexiones por socket WebUI. Las instancias vinculadas se cargan desde SQLite y se conectan automáticamente cuando el servidor empieza a escuchar. Abrir varias WebUI ya no multiplica los sockets remotos, cerrar el último navegador no desconecta las instancias vinculadas y el reintento del disyuntor continúa tras unos 5 minutos incluso sin ninguna WebUI abierta. Los cambios de credenciales, la reparación del mesh y la eliminación de un peer resincronizan inmediatamente el transporte compartido.

**Protección contra tormentas de reconexión de federación**

Los sockets federados usan ahora una ruta de autenticación ligera y ya no ejecutan la inicialización WebUI de stacks/agentes. Las reconexiones Socket.IO están explícitamente limitadas mediante backoff exponencial, jitter y un disyuntor de 5 minutos. Los handshakes de federación entrantes excesivos se rechazan antes de autenticar y se limita el número de sockets federados entrantes simultáneos. Si se activa una protección de reconexión o se detecta contención SQLite/Knex, la configuración Discord/Apprise existente envía una alerta limitada sin consultar SQLite.

**Actualizaciones dirigidas seguras para namespaces de red**

Las actualizaciones dirigidas de imágenes, las recreaciones de servicios y los rollbacks de imágenes resuelven ahora el modelo Compose completo antes de sustituir un contenedor. Cuando otros servicios comparten su namespace de red mediante `network_mode: service:<servicio>` o `network_mode: container:<container_name>`, todos los consumidores directos y transitivos se recrean de forma forzada junto con el proveedor en una única operación Compose dirigida. Los servicios no relacionados no se modifican y las stacks VPN, Gluetun y los sidecars ya no conservan el namespace obsoleto de un contenedor eliminado.

**Stacks externas (Beta)**

Enhanced puede detectar proyectos Docker Compose existentes, adoptarlos **sin mover su Compose/.env ni sus datos** y gestionarlos después desde la interfaz normal de stacks. Si una ruta de origen aún no es accesible desde Enhanced, una autorización protegida en un clic adapta automáticamente el Compose de Enhanced. Las stacks adoptadas conservan el nombre del proyecto sin el prefijo redundante `external-` y muestran la insignia **Externa**; borrar los archivos de origen requiere una confirmación explícita adicional. El escáner también relaciona el directorio de stacks de Enhanced con su bind del host, por lo que las stacks ya gestionadas por la instancia se excluyen incluso cuando las etiquetas de Docker Compose contienen rutas del host.

Cuando se selecciona la eliminación permanente del origen, Enhanced retira ahora el bind de origen y su entrada de autorización de su propio Compose mediante el helper protegido, recrea únicamente su contenedor y después elimina la carpeta del host. Así se evitan los errores `EBUSY` causados al intentar borrar un directorio que todavía es un punto de montaje de Enhanced.

Un caso admitido explícitamente es [Gluetun-Companion](https://github.com/Aerya/Gluetun-Companion): puede recrear una stack Gluetun ya gestionada por Enhanced desde una ruta `/compose` montada mediante bind. Enhanced ahora relaciona este tipo de alias de ruta Compose con la stack nativa y deja de proponerla erróneamente como externa.

**Conteo anónimo de instalaciones**

El informe utiliza el `download_count` público de los archivos semanales y mensuales de la release de GitHub. El acumulado anual suma los meses medidos del año actual, incluido el mes en curso. Una instalación puede contribuir en varios meses: no es un número anual de instalaciones distintas. El antiguo contador anual independiente se conserva por compatibilidad, pero ya no se utiliza en los informes. Los pulls Docker no se convierten en instalaciones.

No se genera ni se transmite ningún identificador de instalación. La solicitud no contiene hostname, nombre de instancia, stack, contenedor, imagen Docker, configuración, ruta, cuenta de GitHub, correo electrónico, arquitectura ni identificador de build. Como con cualquier descarga de un asset de GitHub, la conexión es procesada por GitHub; Dockge-Enhanced no recibe ni almacena las direcciones IP de las instalaciones.

Los períodos contabilizados se guardan localmente. El conteo puede desactivarse con `DOCKGE_USAGE_COUNT=false`. Se conservan los contadores mensuales existentes, sin volver a contar el mes al migrar. Reiniciar los datos o realizar descargas externas puede sobrecontar; versiones antiguas, desactivación y fallos de red pueden infracontar. No son usuarios únicos, nuevas instalaciones ni instancias actualmente encendidas. Los contadores semanales/anuales empiezan con versiones compatibles: no se inventa el historial.

El mecanismo es público: [código Enhanced](./backend/anonymous-install-count.ts), [workflow de preparación de períodos](./.github/workflows/usage-count-asset.yml) y [contadores agregados](https://github.com/Aerya/Dockge-Enhanced/releases/tag/usage-count). Los períodos siguientes se preparan por adelantado; se registran errores sin identificadores ni secretos, con un reintento como máximo cada 12 horas por período.

El secreto Actions `USAGE_COUNT_DISCORD_WEBHOOK` permite recibir informes los lunes, miércoles y sábados a las 20:00 Europe/Paris (horario de verano/invierno automático): semana natural anterior, mes actual, todos los meses anteriores y acumulado anual de los meses. El mensaje solo contiene estadísticas; las mediciones ausentes muestran N/D. Las mediciones pueden ser parciales, especialmente durante la migración. GitHub puede retrasar las tareas programadas. Se mantiene la ejecución manual; los artefactos se conservan 7 días. El webhook permanece secreto.

**Búsqueda global multi-instancia V2 (`Ctrl+K`)**

La paleta global admite ahora **búsqueda difusa** para pequeños errores de escritura y operadores asistidos como `type:`, `stack:`, `image:`, `port:`, `instance:` y filtros operativos `is:update`, `is:stopped`, `is:vulnerable`, `is:critical` e `is:backup-failed`. Los operadores aparecen como botones dentro de la propia paleta, por lo que no hace falta memorizar la sintaxis. Los resultados Compose y `.env` abren la stack correspondiente y llevan CodeMirror directamente a la línea encontrada. Las búsquedas recientes y fijadas se guardan localmente en el navegador.

La búsqueda histórica en **snapshots Restic recientes** se activa de forma explícita y está limitada a 5 snapshots y 80 archivos Compose/.env por instancia para proteger repositorios remotos. La búsqueda dentro de **valores `.env`** también es opcional: el valor solo se usa para detectar coincidencias, nunca se devuelve ni se muestra y, mientras este modo sensible está activo, la consulta no se guarda en recientes ni favoritos. Las instancias vinculadas usan el protocolo V2 cuando está disponible y conservan un fallback V1 para búsquedas simples en instancias antiguas.

**Protección de la actualización automática durante la edición de Compose/.env**

Cuando un compose, su override o su `.env` contiene cambios no guardados en la WebUI, la instancia Dockge-Enhanced propietaria bloquea temporalmente su actualización automática, incluso si la edición se abrió desde otra WebUI vinculada. El editor mantiene un lease corto mediante heartbeat para que las sesiones abandonadas caduquen automáticamente. Si una actualización queda lista mientras hay trabajo sin guardar, un diálogo permite **guardar y actualizar**, **aplazar 30 minutos**, **aplazar 1 hora** o **seguir trabajando**. El backend vuelve a comprobar los bloqueos antes de preparar y lanzar el sidecar para evitar que una edición iniciada durante el backup o la verificación sea interrumpida por el reinicio.

**Resumen de las instancias vinculadas en la página de inicio**

El panel de agentes existente en la página de inicio funciona ahora también como resumen compacto de la infraestructura. Cada instancia Dockge-Enhanced vinculada muestra el número y estado de sus stacks, el uso de CPU/RAM del host, el uptime y el número de stacks fijados, conservando las acciones existentes para renombrar, reautenticar, eliminar y añadir agentes. Un clic en una instancia filtra la lista de stacks de la izquierda a ese servidor; un segundo clic restaura la vista de todos los servidores.

**Estadísticas CPU/RAM por stack entre instancias vinculadas**

La opción **Mostrar estadísticas CPU / RAM por stack** pertenece ahora a cada instancia Dockge-Enhanced. Cuando se activa en un servidor, ese servidor recopila sus propias estadísticas Docker y las expone mediante el canal existente de instancias vinculadas. Cualquier WebUI vinculada que muestre ese servidor presenta los mismos indicadores CPU/RAM para sus stacks y contenedores. Ocultar el servidor oculta sus estadísticas; desactivar la opción en la instancia propietaria detiene su recopilación y exposición.

**Stacks fijados persistentes entre instancias vinculadas**

Los stacks fijados pertenecen ahora a la instancia Dockge-Enhanced que los aloja, y ya no al `localStorage` de un navegador. Fijar un stack de Garuda, DockerLab o LincStation guarda la preferencia en el servidor correspondiente. Cualquier WebUI vinculada que muestre ese servidor ve el mismo stack fijado; ocultar el servidor oculta sus pins sin borrarlos. Los pins sobreviven así a cierres e inicios de sesión, cambios de navegador y actualizaciones de Dockge-Enhanced. Los pins locales anteriores se migran automáticamente cuando sus instancias propietarias están disponibles.

**Retención dedicada de las copias de self-update**

Los snapshots Restic (cuando se elige este proveedor) creados antes de una autoactualización protegida de Dockge-Enhanced usan ahora una política de retención dedicada. Una vez que el nuevo snapshot se ha **creado y verificado**, Dockge-Enhanced conserva los **2 últimos snapshots de self-update de esta instalación** y elimina las generaciones anteriores antes de iniciar el sidecar. Una etiqueta estable específica de la instalación evita limpiar snapshots de otra instancia Dockge-Enhanced que comparta el mismo repositorio Restic. La retención normal (`keepLast`, diaria, semanal y mensual) no cambia. Si esta limpieza dedicada falla, se conserva la copia verificada y la actualización puede continuar; el error queda registrado y una autoactualización posterior volverá a intentar la limpieza.

**Correspondencia de nombres de proyecto Docker Compose**

Las stacks gestionadas cuyo directorio contiene puntos o mayúsculas se relacionan ahora con Docker Compose mediante la ruta real `ConfigFiles`, en lugar de depender únicamente del nombre de proyecto normalizado por Docker. Esto evita entradas duplicadas “gestionada/detenida” y “externa/en ejecución” para la misma stack.

**Compatibilidad con la sintaxis larga de puertos Compose**

Las tarjetas de contenedores admiten ahora tanto la sintaxis corta como la larga de puertos Compose. Las definiciones con `published`, `target`, `protocol`, `mode` o `host_ip` ya no provocan `split is not a function` ni hacen desaparecer la tarjeta del contenedor. Los valores IPv6 de `host_ip` también se formatean correctamente en los enlaces generados.

**Corrección y formato YAML de Compose**

El editor de la stack incluye una acción **Corregir / formatear YAML** para `compose.yaml`. Si el documento ya es válido, la sangría se normaliza a **2 espacios**. Si es inválido por errores comunes de sangría de Compose, Dockge-Enhanced intenta realinear claves y listas (`services`, opciones de servicio, `environment`, `ports`, `volumes`, `healthcheck.test`, etc.), valida el resultado y después lo formatea. Se conservan los comentarios y los permisos `tmpfs.mode` con cero inicial. Si no puede producirse una corrección segura, el contenido original no se modifica y se muestra el error.

**Conservación de permisos tmpfs en el editor Compose**

El editor visual de Compose conserva ahora los valores octales con cero inicial, como `tmpfs.mode: 01777`, cuando regenera el YAML. Modificar otro campo ya no reescribe silenciosamente ese permiso como `1777`.

**Protección reforzada contra path traversal en stacks**

Los nombres de stacks enviados a las operaciones backend se validan ahora antes de resolver cualquier ruta, incluidos los caminos de código que omiten intencionadamente el descubrimiento del sistema de archivos. Un nombre manipulado como `../outside` ya no puede salir del directorio de stacks gestionadas para acceder a archivos Compose o `.env` de otra aplicación.

**Autoactualización protegida de Dockge-Enhanced**

Dockge-Enhanced puede actualizarse mediante un sidecar deliberadamente restringido. Cada actualización exige una copia Restic y una comprobación de integridad del repositorio antes de reemplazar el contenedor. La nueva versión debe superar las comprobaciones de disponibilidad o se restaura automáticamente la imagen anterior.

**Estado de actualizaciones en servidores remotos**

La información de actualización de imágenes se obtiene independientemente de cada instancia conectada, por lo que las stacks remotas muestran sus propios indicadores sin mezclar servidores.

**Identificación clara de builds y progreso**

La página de Actualizaciones identifica los builds mediante metadatos OCI y muestra de forma coherente las etapas, el progreso Restic y el tiempo transcurrido.

**Anuncios remotos**

Dockge-Enhanced puede mostrar un **anuncio operativo de solo texto publicado desde este repositorio de GitHub**, de forma independiente al mecanismo de actualización de la imagen Docker. Este canal de seguridad se añadió tras el incidente de autoactualización de finales de agosto / principios de septiembre de 2026: si una futura compilación presenta un problema importante, una versión instalada afectada podrá recibir una advertencia sin tener que esperar a que funcione ese mismo mecanismo de actualización.

Los anuncios proceden de [`remote-announcements.json`](remote-announcements.json). Son opcionales, se obtienen únicamente mediante HTTPS, se validan con un esquema estricto, tienen límites de tamaño y cantidad y pueden dirigirse por versión de la aplicación, revisión Git o fecha de compilación OCI. **No pueden ejecutar comandos, inyectar HTML ni iniciar una actualización**. Los enlaces se limitan al repositorio GitHub de Dockge-Enhanced. Si GitHub no está disponible o el documento no es válido, no se muestra ningún anuncio.

Cerrar un anuncio solo lo oculta durante la sesión del navegador. **No volver a mostrar** guarda su identificador en los datos persistentes de Dockge-Enhanced; un nuevo anuncio utiliza un identificador nuevo.

**Compatibilidad entre instancias vinculadas**

**Copiar**, **Mover** y **Replicar** negocian un **protocolo de transferencia** independiente del SHA del build. Se permiten builds diferentes cuando su protocolo es compatible. Si los protocolos son incompatibles, no comienza ninguna transferencia. Una instancia remota suficientemente reciente puede actualizarse desde la WebUI mediante el self-update normal (copia Restic, sidecar, healthcheck y rollback), y Dockge-Enhanced espera hasta **2 horas** a que vuelva a conectarse antes de continuar. Una versión demasiado antigua para responder al handshake requiere actualización manual. La réplica permanente pasa a **Esperando compatibilidad** y reintenta aproximadamente cada 10 minutos sin modificar datos.

**Identificación permanente de la instancia local**

El **nombre de la instancia local** configurado en Dockge Agents se muestra permanentemente en la cabecera de escritorio/móvil y en el título de la pestaña (`NombreInstancia · Dockge-Enhanced`). Si no hay nombre, se utiliza el host (`IP:puerto` o dominio). No se necesita ningún ajuste adicional.

**Registro de novedades no leídas**

La ventana de novedades conserva ahora cada entrada de release individualmente. Si se instalan varias actualizaciones automáticas sin abrir la WebUI, **todas las novedades acumuladas** se muestran en la siguiente visita. Abrir o recargar la página no marca nada como leído: las entradas mostradas solo se confirman cuando el usuario cierra explícitamente la ventana. El seguimiento usa los IDs de las releases y ya no depende de su posición en la lista. El antiguo marcador `releaseNewsSeen` se migra automáticamente sin volver a mostrar todo el historial a los usuarios existentes.

</details>

<details>
<summary><strong>Agosto de 2026</strong></summary>

**Migración transaccional y replicación de stacks**

Cree las nuevas políticas de replicación **directamente en la instancia de origen**. Cada política se guarda en la instancia donde se creó y no se comparte automáticamente entre instancias vinculadas. Las políticas anteriores creadas desde otra instancia siguen gestionándose allí; revise y elimine manualmente cualquier política duplicada antes de crear otra. Este cambio no elimina políticas ni datos de réplicas.

Al ver una stack de origen vinculada, Enhanced muestra el estado de replicación de la instancia de origen en modo de solo lectura, separado de cualquier política anterior gestionada por la instancia actual. La configuración de la política no se envía a la vista vinculada.

Las stacks pueden copiarse o moverse entre instancias junto con su configuración Compose y sus datos persistentes, con transferencias reanudables y rollback.

**Requisitos del host y recuperación automática**

Una stack puede requerir montajes del host o servicios `systemd` antes de arrancar y Dockge-Enhanced puede supervisar su disponibilidad.

**Interfaz responsive y monitorización mejorada**

La navegación, Logs/Compose, indicadores de recursos, tarjetas de salud, temas y vista móvil fueron ampliamente renovados.

</details>

➡️ **[Consultar el changelog completo](CHANGELOG.es-ES.md)**

</details>

---

## Catálogo de funcionalidades

<details>
<summary>Mostrar todas las funcionalidades</summary>

### Multiservidor y federación

- Conexiones unidireccionales y autenticación del proxy para instancias protegidas por SSO ; Uso compartido explícito con instancias de confianza seleccionadas ([Instancias vinculadas detrás de SSO](docs/sso-federation.es.md))

- **Agente sin interfaz web** — `DOCKGE_AGENT_ONLY=1`, `ghcr.io/aerya/dockge-enhanced-agent:latest`.

- **Modo solo hub** — `DOCKGE_HUB_ONLY=1`
- Federación en malla completa entre instancias Dockge-Enhanced, administrables desde cualquier WebUI vinculada
- Conexiones inversas opcionales para hosts detrás de NAT/CGNAT, con un token por nodo, conexión automática y revocación; los agentes inversos pertenecen a su servidor central ([guía](docs/compose-and-reverse-agents.md))
- Etiquetas de agente persistentes y filtrado por etiqueta, combinados con el filtro por instancia
- Selección y agrupación de servidores; colores coherentes entre tarjetas y stacks, con paleta sin rojo configurable al añadir o editar.
- Resumen de instancias vinculadas en la página de inicio, con estadísticas Instance / Global, accesibilidad y enlaces directos a cada WebUI. Órbita y Consola muestran en columnas los recursos y el espacio usado por punto de montaje. Selecciona una instancia conectada para filtrar los stacks
- Estado de los stacks, insignias de actualización de imágenes y estadísticas CPU/RAM por stack desde cada instancia
- Tokens de federación dedicados, reparación de enlaces rotos y conexiones conservadas al refrescar el navegador
- Transporte de federación compartido por el proceso, reconexiones limitadas, circuit breaker y una sola alerta de disponibilidad por caída
- Máquinas intermitentes que pueden excluirse de las alertas de disponibilidad
- Negociación del protocolo de transferencia entre versiones distintas de Dockge-Enhanced
- Elección por instancia de nombre de host o dirección IP para los enlaces de puertos de los contenedores

### Gestión de stacks

- Teclado virtual y desplazamiento táctil en los terminales
- **Acciones en grupo para contenedores** - Los administradores pueden iniciar, detener o reiniciar los contenedores y réplicas seleccionados en un stack, con confirmación y un resultado por contenedor
- Resumen de eliminación y conservación de archivos por defecto
- Ocultar contenedores detenidos
- Progreso de despliegues con etapas reales, consola limitada y reintento explícito.
- Si hay un conflicto en un stack, se muestra la operación activa y el tiempo transcurrido

- Catálogo de aplicaciones (BETA): plantillas comunitarias importadas como borradores editables, con procedencia y advertencias. [Catálogo de aplicaciones (BETA)](docs/application-catalog.es.md).
- Selector de shell del contenedor, valor predeterminado por instancia y alternativa sh. Admite nombres de servicio Compose válidos.

- Reinicio manual coordinado de dependientes de red entre stacks, con vista previa, healthchecks y confirmación.
- Grupos personalizados de stacks de hasta cinco niveles, guardados por cuenta en la base de datos de esta instancia y disponibles desde cualquier navegador.
- Reparar una red recreada al iniciar (`dockge.start.repair-network`)
- Windows 11 con Docker Desktop/WSL2: [instalación y límites](docs/windows.es.md)
- Crear, editar, iniciar, detener, reiniciar, actualizar, recrear, pausar/reanudar y desmontar stacks Compose
- Barra de acciones del stack accesible directamente, en modo solo iconos o iconos con texto, con los comandos Compose explicados
- Acciones por servicio y por contenedor, incluidos los contenedores reales y las réplicas Compose; creación, último inicio y tiempo en ejecución en la ficha del contenedor
- Recreación automática de los servicios directos y transitivos que comparten un namespace de red VPN mediante `service:` o `container:`
- Build + Recreate para imágenes construidas localmente
- Inicio/parada programados de stacks y contenedores
- Requisitos de arranque del host (montajes y servicios `systemd`), con supervisión y recuperación opcionales
- Stacks fijados guardados en el servidor y compartidos entre WebUI vinculadas
- Nombre visible opcional en la WebUI, sin cambiar el proyecto Compose ni la identidad Restic
- Notas por stack, `README.md` en Markdown y herramientas Git
- Ordenación por nombre, estado, instancia, fecha de creación, última actualización, CPU o RAM
- Barra lateral plegable y redimensionable con indicadores compactos de estado, CPU y RAM, y espacio Logs/Compose flexible
- Asociación de proyectos Compose a carpetas con puntos o mayúsculas mediante la ruta del archivo o, si falta, una coincidencia de nombre inequívoca
- Inicio y la barra lateral muestran a los administradores los proyectos Compose externos y los contenedores independientes de cada instancia
- Detección y adopción de stacks Compose externos sin mover archivos ni datos, con autorización protegida de rutas
- Eliminación completa opcional de los stacks externos adoptados y limpieza por etiquetas de stacks externos rotos, con confirmaciones reforzadas
- Opción por servicio para ignorar un servicio opcional en el estado global del stack

### Edición de Compose

- **Mis plantillas Compose** - Guarda el YAML de un stack como borrador personal sin su `.env` ni los archivos de sobrescritura. Los administradores deben quitar los secretos antes de guardarlo en texto plano
- Listas y mapas YAML en línea
- Perfiles de Compose (Mostrar perfiles y servicios)
- Rutas favoritas (Ruta absoluta del host)
- global.env compartido con prioridad del .env de cada stack; precedencia y ámbito por instancia explicados en la configuración.

- **Herramientas de configuración** — Historial cifrado (20 versiones), vista de Compose combinado guardado, formulario `.env` y diagnóstico de instancias vinculadas. Restaurar archivos no redespliega contenedores automáticamente. [Guide](docs/configuration-tools.es.md).

- **Nombre predeterminado del archivo Compose** — COMPOSE_FILENAME permite elegir compose.yaml (predeterminado), compose.yml, docker-compose.yaml o docker-compose.yml solo para stacks nuevos. Los stacks existentes y adoptados conservan sus archivos. Se rechazan otros nombres y rutas.
- límites opcionales de CPU/RAM por servicio — Solo modifica el borrador. Guarde y despliegue/recree explícitamente para aplicarlo a los contenedores; los contenedores activos no se modifican aquí.
- Editores de Compose, `compose.override.{yml,yaml}` / `docker-compose.override.{yml,yaml}` y `.env` con resaltado de variables, plegado, búsqueda y pantalla completa
- Plantillas Compose y `.env` por defecto validadas, aplicadas solo a los stacks nuevos
- Enlaces HTTP/HTTPS con nombre para los stacks
- Acción Corregir / formatear YAML, conservación de valores entre comillas y de los modos octales de `tmpfs`
- Compatibilidad con la sintaxis larga de puertos
- Asistente opcional de healthcheck por servicio, con propuesta HTTP/TCP editable y vista previa del comando
- Comprobaciones orientativas de conflictos de puertos y diferencias con la imagen en ejecución antes de guardar o desplegar
- `TZ` opcional por stack, aplicada solo tras revisión y confirmación
- Asistente de etiquetas PlugNPiN para Nginx Proxy Manager, Pi-hole y AdGuard Home

### Migración y replicación
- Copiar o mover stacks entre instancias con su configuración Compose
- Transferencia de bind mounts y volúmenes con nombre, con correspondencias origen → destino editables
- Transferencias HTTP directas reanudables, repositorios Restic compartidos o perfiles SSH/rsync explícitos
- Verificación SHA-256, despliegue transaccional y rollback
- Transferencia opcional de imágenes Docker locales y de credenciales cifradas de registros privados
- Detección de conflictos de `container_name` y errores de despliegue reales
- Finalización explícita de un traslado o vuelta al origen
- Réplicas en frío programadas, configuradas en la instancia de origen, con snapshots conservados y conmutación manual
- Pruebas aisladas de recuperación ante desastres y perfiles de aplicación para PostgreSQL, MariaDB/MySQL, Redis y SQLite

### Copias y recuperación
- Copias Restic nativas de Compose, `.env`, bind mounts, volúmenes con nombre y `/app/data`
- Varios destinos: local, SFTP/NAS, S3/Backblaze B2 y REST Server
- Copias programadas, **Crear copia ahora** y copias al guardar el Compose, con protección contra ejecuciones simultáneas
- Coherencia por stack: en caliente, detener y reiniciar, o hooks de aplicación
- Exclusión de stacks, patrones de exclusión integrados y personalizados, y exclusión automática de repositorios locales anidados
- Inicialización solo de los repositorios ausentes, con bloqueo ante errores de acceso, red o contraseña
- Retención ordinaria y retención dedicada a las copias de autoactualización
- Reinicio seguro de repositorios Local, SFTP, S3 y REST, conservando el repositorio anterior para la recuperación
- Explorador de snapshots con vistas previas y diferencias, restauración selectiva y restauración por stack (10 / 20 / 50)
- Vista previa por host y filtro de copias de actualización
- **Cobertura de copias** - Comprueba la cobertura de montajes y volúmenes por stack. La configuración o el éxito de una tarea por sí solos no demuestran la cobertura. [Guía](docs/restic.es.md#cobertura-de-copias)
- Pruebas de restauración tras las copias programadas, `restic check`, historial y alertas de copias atrasadas
- Zerobyte opcional: conexión a una instancia existente o instalación Compose gestionada dedicada, junto a Restic o para las copias programadas, con repositorios separados
- Creación guiada de orígenes, repositorios y trabajos de Zerobyte; los trabajos nuevos permanecen desactivados hasta su revisión, y los existentes pueden migrarse tras confirmación
- Flujos protegidos de parada/reinicio de Zerobyte, comprobaciones de integridad, diario de recuperación persistente y recuperación manual dirigida
- Comprobaciones del almacenamiento de red de Zerobyte sin respaldo local, restauraciones de prueba dedicadas y estado federado de solo lectura
- Guías: [Copias Restic y recuperación](docs/restic.es.md) · [Instalación y recuperación de Zerobyte](docs/zerobyte.es.md)

### Actualizaciones e ImageWatcher

- Recuperación del arranque con ImageWatcher (`DOCKGE_RECREATE_TIMEOUT_SECONDS`)
- Reconstrucción desde Git y descarga de imágenes juntas o por separado
- [Clave SSH por repositorio](docs/git-ssh.es.md)
- Modo de compatibilidad Synology : json-file (3 × 10 MB). Tiempo máximo de arranque (1–30 min). [Modo de compatibilidad Synology](docs/self-update-recovery.es.md)
- Cola de actualizaciones manuales por instancia, con mensajes en el terminal, rechazo de duplicados y protecciones conservadas (`--progress plain`).
- Flujos opcionales de stack: hooks, servicios ordenados, disponibilidad y diarios de recuperación; actualización manual desde Images mediante el flujo para la imagen elegida; automatización explícita que respeta políticas y horarios de imágenes. [→](docs/update-workflows.es.md).

- **Comparar vulnerabilidades de imágenes** — Antes del despliegue, compare la imagen en ejecución con el destino actual de su tag: CVE ya no detectadas, nuevas y persistentes. Solo para administradores, bajo demanda y con confirmación; ambos análisis usan las mismas bases. Requiere escáner temporal, disco y descargas. No despliega ni cambia las actualizaciones automáticas; una CVE ausente no garantiza una corrección. Actualice también las instancias vinculadas.

- Vista previa de digests y versiones antes de actualizar, también en instancias vinculadas.
- Limpieza de imágenes tras actualizar y rollback independiente de 24 horas por servicio

- **Actualizaciones sin interrupción del servicio** - Comprueba la compatibilidad TCP y los recursos disponibles antes de activar `dockge.rollout.enabled`. La instalación inicial del relé puede interrumpir el acceso. [Guía](docs/service-rollout.es.md)
- **Modo Canary** - Desvía las nuevas conexiones TCP por etapas mediante el relé existente. Se requieren réplicas sanas y confirmación de que no hace falta una migración. [Guía](docs/service-rollout.es.md#modo-canary)
- **Vista previa de salud aislada** - Comprueba temporalmente el estado de hasta cuatro servicios, sin acceso a la red ni montajes compartidos. [Guía](docs/service-rollout.es.md#vista-previa-de-salud-aislada)
- Detección de actualizaciones de imágenes por digest, sin pull, también en instancias remotas [Verificación de actualizaciones de imágenes](docs/image-update-verification.es.md). Se conservan los overrides Compose y el orden explícito de archivos.
- Políticas Desactivado, Inmediato y Programado por imagen, y políticas agrupadas por stack que conservan por defecto las excepciones individuales
- Valor global para imágenes actuales y futuras, excepciones explícitas y retorno a la herencia; los servicios detenidos permanecen detenidos; Hora programada predeterminada configurable (02:00), sin cambiar los horarios existentes; cada instancia anfitriona conserva su ajuste
- Análisis completo cada 6 horas por defecto y comprobaciones dirigidas en modo Inmediato cada 5 minutos por defecto, configurables o desactivables por separado
- Comprobación de las imágenes que usa realmente cada contenedor, peticiones de registro compartidas y reintentos ante HTTP 429/503
- DNS de respaldo opcional para las comprobaciones de registros, sin cambiar el DNS del host ni de Docker Engine
- **Ignore** y `dockge.imageupdates.check: "false"` se respetan antes de cualquier pull o recreación, incluido el Dozzle gestionado
- Actualizaciones de imágenes manuales, automáticas y «actualizar todo» secuenciales, con rollback a la imagen anterior
- Los stacks detenidos o en pausa no se despiertan con las actualizaciones automáticas
- Pausa global y por imagen, versiones omitidas e historial de actualizaciones automáticas
- Una sola notificación de actualización pendiente por stack, imagen, digest y destino
- Ventana de mantenimiento global: si las actualizaciones automáticas de Dockge-Enhanced usan una, también se aplica a las actualizaciones automáticas de imágenes; si no, se aplican los horarios por imagen; **Actualizar ahora** sigue siendo inmediato
- Autoactualización protegida: Restic por defecto, copia Zerobyte verificada o ninguna copia previa tras aceptar el riesgo. Se mantienen el estado de recuperación firmado, la comprobación de espacio, el healthcheck y el rollback de imagen.
- Autoactualización mediante socket Unix o un Docker Socket Proxy de confianza, con control del espacio en disco y protección mientras haya cambios de Compose o `.env` sin guardar
- Cronología persistente de la autoactualización en 8 etapas, con carga del host en directo
- Detección fiable del contenedor actual con valores Compose `hostname:` personalizados, y estado degradado visible si la verificación no es posible

### Seguridad y autenticación

- Gestores de secretos por stack: Bitwarden, 1Password, Doppler e Infisical, resolución local, tokens de conexión cifrados y operaciones bloqueadas en caso de fallo. [Gestores de secretos por stack](docs/stack-secrets.es.md).
- Cuentas locales con 2FA TOTP opcional, secretos cifrados, códigos de recuperación de un solo uso y revocación de sesiones
- Cuentas locales con acceso limitado y permisos por instancia, stack y servicio, con espacio de trabajo dedicado ([guía](docs/scoped-users.md)); desactívelas antes de volver a una versión anterior de Enhanced
- Autenticación por trusted proxy limitada a redes explícitamente autorizadas, con identidades del proxy asociadas a cuentas locales
- Inicio de sesión OIDC nativo (Pocket ID, Authentik, Keycloak…) con PKCE, cuentas limitadas por defecto y correspondencia de administración opcional por usuario o grupo ([guía](docs/oidc.es.md))
- Creación no interactiva del primer administrador desde un archivo secreto
- Protección del inicio de sesión con Cloudflare Turnstile
- Trivy analiza vulnerabilidades con excepciones de CVE. Los intervalos de 3 y 7 días se mantienen tras reiniciar.
- Análisis manual o programado de las imágenes de contenedores en ejecución con Malcontent y Regctl (máximo 16 GiB por imagen). El control opcional antes de iniciar, recrear o actualizar con Compose detiene la operación ante alertas altas o críticas nuevas, cambios sensibles o análisis incompletos. Revisa ambos informes, aprueba el digest exacto para este stack y reintenta. Compila explícitamente las imágenes locales que falten. Se necesita espacio temporal en disco.
- Falco supervisa contenedores con eBPF en Linux compatible (5.8+, amd64/arm64, BTF, Docker como root, autenticación obligatoria, excepto Synology DSM). El sensor persistente avisa sin bloquear. El sensor, los análisis programados de imágenes, las comprobaciones previas a la actualización y las alertas Discord/Apprise están desactivados por defecto.
- Validación centralizada de los nombres de stacks contra recorridos de rutas
- Sidecar de autoactualización restringido con plan de actualización firmado
- Transferencia cifrada de credenciales de registros privados
- Protecciones y confirmaciones en las operaciones destructivas
- Comprobaciones de los almacenes de certificados TLS tras el incidente de eMudhra ([comprobaciones TLS](security/emudhra/README.md))

### Monitorización

- **Mapa de conexiones de stacks** — Recopilación en el servidor e historial local de 24 h limitado a 10.000 conexiones, con activación persistente independiente del navegador. El mapa permite zoom, desplazamiento y burbujas de países/ciudades con recuentos por stack; conserva la vista al actualizar. Las conexiones se agrupan por stack y se contraen por defecto; el inventario anterior también. Las tablas siguen el tema claro/oscuro. Gluetun mantiene activación independiente, sin atribución individual ni garantía de ruta VPN. Filtros alineados y burbujas de azul a rojo con umbrales fijos y leyenda: 1–9, 10–49, 50–99, 100–499, 500+ conexiones. El colector puede instalarse por instancia desde la página central, con confirmación explícita y progreso. [Guide](extra/network-map/README.md). Un mapa común reúne las instancias seleccionadas, con un filtro por servidor.

- **Actualizaciones de hosts (Beta)** — Opcional y desactivado por defecto en `/watcher/hosts`: inventario y detección de actualizaciones Debian/Ubuntu y Arch/Garuda, análisis CVE Debian/Ubuntu y actualizaciones APT manuales o programadas tras instalación y autorización locales. Perfiles: todas las permitidas, solo seguridad, prudente, seguridad y prudente. Notificaciones configurables de detecciones y operaciones. Informes de solo lectura y federación existente. Arch/Garuda solo permiten supervisión; AUR, RPM/APK/Zypper, operaciones de flota y cobertura CVE completa siguen sin estar disponibles. [→](docs/host-management.es.md). La pestaña Actualizaciones de hosts siempre está visible; solo la supervisión está desactivada por defecto.
- **Recuperación de la conexión Docker** — `DOCKGE_DOCKER_RECOVERY_RETRIES` / `DOCKGE_DOCKER_RECOVERY_INTERVAL_SECONDS`
- Estadísticas de CPU, RAM y disco del sistema, los stacks y los contenedores, con barra de estado configurable — Colores CPU/RAM según los límites Docker
- Detalles del sistema host, temperaturas y particiones de disco supervisadas
- Historial opcional de CPU/RAM cada 5 minutos para el host y por servicio Compose, con interrupciones visibles
- Tarjetas de salud del panel, detección de bucles de fallos por ID de contenedor Docker y auto-reparación de healthchecks
- Logs en directo responsivos y a pantalla completa con filtro por servicio, búsqueda, rangos de tiempo, **desde el último reinicio**, copia de las últimas 50 / 100 / 150 líneas o de todo lo cargado, pausa del desplazamiento, gestión de líneas largas y marcas de tiempo por defecto opcionales; pestañas por contenedor con búsqueda y pausa independientes. Marcas de inicio en los registros (Limpiar vista).
- Modo de bajo consumo para NAS y hosts pequeños
- Integraciones opcionales Kula, Dozzle, PowerWatch y PowerWatch Hub, con la potencia de PowerWatch visible en las instancias vinculadas

### Recursos Docker
- **Topología Docker** — `/topology` · TCP/UDP Recopilación opcional por instancia, solo para administradores. Tasas aproximadas desde contadores Docker; espacios compartidos/host no disponibles. Hasta 30 muestras en memoria. Los detalles del host requieren un espacio Linux nativo comprobado y un socket Docker local; se indican las herramientas o permisos ausentes. Sin sondeos activos, privilegios adicionales ni cambios VPN. Las interfaces WireGuard no demuestran la salud del túnel.
- Búsqueda de imágenes, volúmenes y redes y consulta de la fecha de compilación de las imágenes
- Los administradores pueden inspeccionar y gestionar los contenedores aptos de todas las instancias, incluidos los independientes. El propio contenedor de Dockge permanece en modo de solo lectura. Eliminar requiere un contenedor detenido y dos confirmaciones. Los archivos Compose no cambian
- Gestión de redes `bridge`, `macvlan` e `ipvlan` con IPv4 e IPv6 por contenedor
- Limpieza manual y automática unificada de imágenes, redes, volúmenes y caché de compilación, con vistas previas, exclusiones e historial
- Informes de limpieza Discord/Apprise breves y traducidos, con nombre de instancia y detalles completos en el historial
- Recuperación exacta de las ejecuciones perdidas y clasificación por Image ID
- Protección de los contenedores activos y detenidos, de las imágenes de rollback y recuperación y de las imágenes recientes de Dockge-Enhanced

### Búsqueda y archivos

- Explorador de archivos de contenedores de solo lectura, selección de réplica y descargas limitadas.
- Búsqueda global multiinstancia (`Ctrl+K`) en stacks, archivos Compose/`.env`, recursos Docker y snapshots Restic recientes
- Búsqueda opcional en los valores de `.env`, que nunca se devuelven ni se guardan en el historial
- Volúmenes montados con ruta del host que se puede copiar y explorador y editor de archivos, incluso con el contenedor detenido. La página del stack solo mide tamaños para contenedores en ejecución. Inspección por lotes acotados. `DOCKGE_DISABLE_VOLUME_USAGE=1` desactiva la medición en la instancia anfitriona.
- Gestor opcional de archivos del host limitado a una raíz, con transferencias por fragmentos, edición de texto y lectura de archivos de log

### Automatización y auditoría
- [Búferes de comandos configurables](docs/command-buffers.es.md)
- Tokens de API REST limitados por permisos y por stack; permiso explícito de administrador para crear stacks sin desplegar
- Webhooks por stack
- Integración personalizada y ejemplos opcionales de Home Assistant
- Historial de auditoría centralizado con origen, estado y duración
- Guías: [API REST, webhooks y Home Assistant](docs/AUTOMATION.es.md) · [Integración con Home Assistant](docs/HOME-ASSISTANT.md)

### Integraciones

- Unraid: [plantilla y guía de instalación](extra/unraid/README.es.md), sin plugin Compose adicional.
- Zerobyte: instalación gestionada o conexión externa
- Integración Portabase: copias de bases, asociaciones a stacks y protección opcional antes de actualizar; panel como Zerobyte con interruptor de activación e instalación preparada en Compose. [Portabase](docs/portabase.es.md).
- PowerWatch y PowerWatch Hub: observación externa o despliegue gestionado
- PlugNPiN para Nginx Proxy Manager, Pi-hole y AdGuard Home
- Dozzle
- Kula — Hosts permitidos configurables para Kula, conservando la protección contra DNS rebinding
- Home Assistant

### Apariencia e idiomas
- Nombre, logotipo y favicon por instancia (PNG, JPEG, WebP)
- Enlaces de navegación opcionales por cuenta. Inicio y Enhanced siguen accesibles. Órbita y Consola agrupan los enlaces secundarios en el menú superior derecho.
- **Enlaces de servicios** — `/service-links` · HTTP/HTTPS · `x-dockge.urls`
- Diseños Clásico, Órbita y Consola con paletas de día y de noche por diseño, incluidos los temas originales de Dockge-Enhanced. Los tres diseños incluyen el selector a la derecha y enlaces a GitHub.
- Opciones AutoLog (claro y oscuro), Catppuccin, Nord, Solarized, Dracula, Gruvbox, Tokyo Night y Rosé Pine
- Preferencias guardadas en el navegador y modo Auto que sigue al sistema
- Funciones de Enhanced traducidas al inglés, francés, alemán, español, ruso y chino simplificado. Los demás idiomas de la interfaz usan el inglés para estas funciones

### Notificaciones y acceso
- Notificaciones de Discord y Apprise, localizadas en EN / FR / ES / zh-CN [→](docs/apprise-notifications.es.md).
- Nombre de la instancia en las notificaciones y enlaces `DOCKGE_PUBLIC_URL`
- Anuncios operativos remotos y registro persistente de novedades no leídas
- Informes opcionales del conteo anónimo de instalaciones tres noches por semana mediante un webhook de Discord en GitHub Actions
- Clientes móviles de terceros

</details>

---

## Flujo de actualización automática de Dockge-Enhanced

> **Independiente de ImageWatcher:** el modo Inmediato comprueba las imágenes de las stacks cada 5 minutos. El flujo siguiente corresponde únicamente a la autoactualización protegida de Dockge-Enhanced.

<details>
<summary>Mostrar el proceso de actualización protegida</summary>

Dockge-Enhanced gestiona automáticamente todo el flujo: copia Restic por defecto, verificación de integridad, reemplazo controlado del contenedor, healthcheck y confirmación final. Las notificaciones Discord/Apprise permiten seguir la operación sin mantener abierta la WebUI.

El updater admite el socket Unix habitual (incluido `DOCKGE_DOCKER_SOCKET`) y un Docker Socket Proxy de confianza configurado con `DOCKER_HOST=tcp://proxy:2375`. En modo TCP no monta ningún socket: el sidecar arranca conectado a una de las redes Docker de la instancia, se conecta después a las redes adicionales y solo ejecuta el plan firmado cuando recibe la señal de que todas están listas. Utiliza el mismo endpoint Docker configurado. El proxy debe permitir inspeccionar, crear, iniciar, detener y eliminar contenedores, inspeccionar/descargar imágenes y conectar redes; un proxy de solo lectura no puede realizar un self-update. Un endpoint TCP sin cifrar debe permanecer únicamente en una red interna de confianza. Los parámetros TLS se conservan si el directorio de certificados está montado en Enhanced; de lo contrario la actualización se detiene de forma segura antes de reemplazar nada.

Antes de iniciar una autoactualización, Enhanced comprueba también que no haya ninguna operación sensible en curso: copia o restauración Restic, copia/traslado/transferencia de datos o replicación de stacks, comprobaciones/actualizaciones de imágenes Docker, análisis Trivy e integración protegida de stacks externas. Si una operación bloquea la actualización, esta queda en espera, la razón aparece en la WebUI y se envía mediante Discord/Apprise, y el watcher la reintenta automáticamente.

<table>
<tr>
<td align="center" width="50%"><a href="screens/AutoUpdate-ResticVerification.png"><img src="screens/AutoUpdate-ResticVerification.png" width="100%" alt="1. Verificación Restic - control de la copia antes del reemplazo."/></a><br/><sub><strong>1. Verificación Restic</strong> - control de la copia antes del reemplazo.</sub></td>
<td align="center" width="50%"><a href="screens/AutoUpdate-Healthcheck.png"><img src="screens/AutoUpdate-Healthcheck.png" width="100%" alt="2. Healthcheck - validación del nuevo contenedor."/></a><br/><sub><strong>2. Healthcheck</strong> - validación del nuevo contenedor.</sub></td>
</tr>
<tr>
<td align="center" width="50%"><a href="screens/AutoUpdate-Completed.png"><img src="screens/AutoUpdate-Completed.png" width="100%" alt="3. Actualización completada - build instalado y estado final."/></a><br/><sub><strong>3. Actualización completada</strong> - build instalado y estado final.</sub></td>
<td align="center" width="50%"><a href="screens/AutoUpdate-Notifications.png"><img src="screens/AutoUpdate-Notifications.png" width="100%" alt="4. Notificaciones - disponibilidad, cambios y confirmación final."/></a><br/><sub><strong>4. Notificaciones</strong> - disponibilidad, cambios y confirmación final.</sub></td>
</tr>
</table>

</details>

## Capturas de pantalla

Compara los tres diseños con los mismos datos de ejemplo. Haz clic en una imagen para verla a tamaño completo.

<table>
  <tr>
    <td align="center" width="50%">
      <a href="screens/Layout-classic-light.png"><img src="screens/Layout-classic-light.png" width="100%" alt="Panel · Clásico · Claro"/></a>
      <br/><sub><strong>Clásico</strong> · Claro</sub>
    </td>
    <td align="center" width="50%">
      <a href="screens/Layout-classic-dark.png"><img src="screens/Layout-classic-dark.png" width="100%" alt="Panel · Clásico · Oscuro"/></a>
      <br/><sub><strong>Clásico</strong> · Oscuro</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <a href="screens/Layout-orbit-light.png"><img src="screens/Layout-orbit-light.png" width="100%" alt="Panel · Órbita · Claro"/></a>
      <br/><sub><strong>Órbita</strong> · Claro</sub>
    </td>
    <td align="center" width="50%">
      <a href="screens/Layout-orbit-dark.png"><img src="screens/Layout-orbit-dark.png" width="100%" alt="Panel · Órbita · Oscuro"/></a>
      <br/><sub><strong>Órbita</strong> · Oscuro</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <a href="screens/Layout-console-light.png"><img src="screens/Layout-console-light.png" width="100%" alt="Panel · Consola · Claro"/></a>
      <br/><sub><strong>Consola</strong> · Claro</sub>
    </td>
    <td align="center" width="50%">
      <a href="screens/Layout-console-dark.png"><img src="screens/Layout-console-dark.png" width="100%" alt="Panel · Consola · Oscuro"/></a>
      <br/><sub><strong>Consola</strong> · Oscuro</sub>
    </td>
  </tr>
</table>

<details>
<summary>Mostrar las capturas de pantalla</summary>

<table>
  <tr>
    <td align="center" width="33%">
      <a href="screens/1.png"><img src="screens/1.png" width="100%" alt="Panel multiinstancia y estado global"/></a>
      <sub>Panel multiinstancia y estado global</sub>
    </td>
    <td align="center" width="33%">
      <a href="screens/2.png"><img src="screens/2.png" width="100%" alt="Vista de una stack con Compose, contenedores y registros"/></a>
      <sub>Vista de una stack con Compose, contenedores y registros</sub>
    </td>
    <td align="center" width="33%">
      <a href="screens/3.png"><img src="screens/3.png" width="100%" alt="Gestión detallada de una stack y sus acciones"/></a>
      <sub>Gestión detallada de una stack y sus acciones</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <a href="screens/4.png"><img src="screens/4.png" width="100%" alt="Asistente de copia/migración - selección de datos"/></a>
      <sub>Asistente de copia/migración — selección de datos</sub>
    </td>
    <td align="center" width="33%">
      <a href="screens/5.png"><img src="screens/5.png" width="100%" alt="Asistente de copia/migración - preparación de la transferencia"/></a>
      <sub>Asistente de copia/migración — preparación de la transferencia</sub>
    </td>
    <td align="center" width="33%">
      <a href="screens/6.png"><img src="screens/6.png" width="100%" alt="Asistente de copia/migración - mapeo y validación de volúmenes"/></a>
      <sub>Asistente de copia/migración — mapeo y validación de volúmenes</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <a href="screens/7.png"><img src="screens/7.png" width="100%" alt="Vista de stack con herramientas avanzadas de operación"/></a>
      <sub>Vista de stack con herramientas avanzadas de operación</sub>
    </td>
    <td align="center" width="33%">
      <a href="screens/8.png"><img src="screens/8.png" width="100%" alt="Supervisión de actualizaciones de imágenes"/></a>
      <sub>Supervisión de actualizaciones de imágenes</sub>
    </td>
    <td align="center" width="33%">
      <a href="screens/9.png"><img src="screens/9.png" width="100%" alt="Estado detallado de las imágenes supervisadas"/></a>
      <sub>Estado detallado de las imágenes supervisadas</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <a href="screens/10.png"><img src="screens/10.png" width="100%" alt="Programación del inicio y parada de stacks"/></a>
      <sub>Programación del inicio y parada de stacks</sub>
    </td>
    <td align="center" width="33%">
      <a href="screens/11.png"><img src="screens/11.png" width="100%" alt="Análisis de seguridad y resultados de Trivy"/></a>
      <sub>Análisis de seguridad y resultados de Trivy</sub>
    </td>
    <td align="center" width="33%">
      <a href="screens/12.png"><img src="screens/12.png" width="100%" alt="Configuración de copias Restic"/></a>
      <sub>Configuración de copias Restic</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <a href="screens/13.png"><img src="screens/13.png" width="100%" alt="Volúmenes incluidos, exclusiones y coherencia de las copias"/></a>
      <sub>Volúmenes incluidos, exclusiones y coherencia de las copias</sub>
    </td>
    <td align="center" width="33%">
      <a href="screens/14.png"><img src="screens/14.png" width="100%" alt="Gestión de recursos Docker"/></a>
      <sub>Gestión de recursos Docker</sub>
    </td>
    <td align="center" width="33%">
      <a href="screens/15.png"><img src="screens/15.png" width="100%" alt="Supervisión y estado de los contenedores"/></a>
      <sub>Supervisión y estado de los contenedores</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <a href="screens/16.png"><img src="screens/16.png" width="100%" alt="Interfaz responsive / móvil"/></a>
      <sub>Interfaz responsive / móvil</sub>
    </td>
    <td align="center" width="33%">
      <a href="screens/17.png"><img src="screens/17.png" width="100%" alt="Historial y registro de auditoría"/></a>
      <sub>Historial y registro de auditoría</sub>
    </td>
    <td align="center" width="33%">
      <a href="screens/18.png"><img src="screens/18.png" width="100%" alt="Ajustes de seguridad y autenticación"/></a>
      <sub>Ajustes de seguridad y autenticación</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <a href="screens/19.png"><img src="screens/19.png" width="100%" alt="Integraciones opcionales"/></a>
      <sub>Integraciones opcionales</sub>
    </td>
    <td align="center" width="33%">
      <a href="screens/20.png"><img src="screens/20.png" width="100%" alt="Automatización, API y webhooks"/></a>
      <sub>Automatización, API y webhooks</sub>
    </td>
    <td align="center" width="33%">
      <a href="screens/21.png"><img src="screens/21.png" width="100%" alt="Página Acerca de e información de versión"/></a>
      <sub>Página Acerca de e información de versión</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <a href="screens/EnhancedUpdate.png"><img src="screens/EnhancedUpdate.png" width="100%" alt="Actualización integrada de Dockge Enhanced"/></a>
      <sub>Actualización integrada de Dockge Enhanced</sub>
    </td>
    <td align="center" width="33%">
      <a href="screens/DiscordUpdates.png"><img src="screens/DiscordUpdates.png" width="100%" alt="Discord - alertas de actualizaciones de imágenes"/></a>
      <sub>Discord — alertas de actualizaciones de imágenes</sub>
    </td>
    <td align="center" width="33%">
      <a href="screens/DiscordTrivy.png"><img src="screens/DiscordTrivy.png" width="100%" alt="Discord - alertas de seguridad Trivy"/></a>
      <sub>Discord — alertas de seguridad Trivy</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <a href="screens/DiscordBackup.png"><img src="screens/DiscordBackup.png" width="100%" alt="Discord - notificaciones de copias de seguridad"/></a>
      <sub>Discord — notificaciones de copias de seguridad</sub>
    </td>
    <td align="center" width="33%">
      <a href="screens/DiscordEnhancedUpdate.png"><img src="screens/DiscordEnhancedUpdate.png" width="100%" alt="Discord - alertas de actualización de Dockge Enhanced"/></a>
      <sub>Discord — alertas de actualización de Dockge Enhanced</sub>
    </td>
  </tr>
</table>

</details>

---

## Instalación

Unraid: [plantilla y guía de instalación](extra/unraid/README.es.md), sin plugin Compose adicional.

Windows 11 con Docker Desktop/WSL2: [instalación y límites](docs/windows.es.md).

```yaml
# compose.yaml
services:
  dockge:
    image: ghcr.io/aerya/dockge-enhanced:latest
    container_name: dockge-enhanced
    restart: unless-stopped
    ports:
      - 5001:5001
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - ../../data:/app/data
      - /opt/stacks:/opt/stacks
      - ../../backup/dockge:/backup          # opcional — volumen local dedicado para copias de seguridad
      - ../../docker:/dockers-data           # opcional — datos adicionales para copiar de seguridad
    environment:
      - DOCKGE_STACKS_DIR=/opt/stacks
      - DOCKGE_DATA_DIR=/app/data
#      - DOCKER_API_VERSION=x.xx             # opcional — para dispositivos NAS con API de Docker más antigua
      - TZ=Europe/Paris                      # zona del proceso opcional; programaciones configurables en la WebUI
```

```bash
docker compose up -d
```

> **Rutas del directorio de stacks:** use la misma ruta absoluta en el anfitrión Docker y dentro de Enhanced, y configure `DOCKGE_STACKS_DIR` con ella. Por ejemplo, `/srv/stacks:/srv/stacks` y `DOCKGE_STACKS_DIR=/srv/stacks`. Compose resuelve `./data` desde el directorio de la stack; el daemon Docker abre esa ruta en su propio anfitrión. Rutas diferentes pueden crear o utilizar un directorio incorrecto. En instalaciones existentes, localice y conserve sus stacks y datos antes de cambiar los montajes: este ejemplo no los migra. Para Unraid y Windows/WSL2, siga las guías anteriores.

Abre **http://localhost:5001**, crea tu cuenta de administrador y luego haz clic en **Monitoreo** en la barra de navegación.

> El volumen `/backup:/backup` es opcional pero recomendado si usas **local** como destino de copia de seguridad Restic — establece la ruta del destino en `/backup` para que tus instantáneas caigan en un directorio de anfitrión dedicado fuera del contenedor.

> **¿Necesitas respaldar varios directorios de datos?** Añade tantos volúmenes como necesites (por ejemplo `../../media:/media-data`) y selecciona las rutas montadas en **Backup → Docker volumes to backup**; Restic las incluye en cada copia. Consulta la [guía de Restic](docs/restic.es.md).

> **¿Monitoreando una partición de disco diferente a `/`?** Las estadísticas de disco se leen desde dentro del contenedor con `df`. Si quieres rastrear una ruta de anfitrión como `/mnt/data`, montala de solo lectura y agrégalas en la pestaña **Monitoreo** bajo *Particiones de disco monitoreadas*:
> ```yaml
>       - /mnt/data:/mnt/data:ro
> ```

**PowerWatch y PowerWatch Hub son opcionales**: no hace falta añadirlos al Compose de Enhanced. Tras instalarlo, abre **Monitorización** (`/watcher/monitoring`) para conectar instancias existentes o instalar los servicios gestionados por separado. Las instancias PowerWatch protegidas se admiten: introduce su token API Bearer de solo lectura en Monitorización → PowerWatch. Las instancias sin autenticación siguen funcionando sin token.

### Probar Dockge-Enhanced junto a Dockge

Dockge y Dockge-Enhanced pueden ejecutarse en el mismo host Docker, pero sus configuraciones Compose predeterminadas no pueden utilizarse sin cambios porque ambos publican el puerto `5001`.

Para probarlos en paralelo:

- instale Dockge-Enhanced desde un directorio Compose separado;
- utilice otro puerto del host, por ejemplo `5002:5001`;
- utilice un directorio `/app/data` separado;
- utilice preferiblemente un directorio de stacks separado con una stack dedicada a la prueba.

Ejemplo:

```yaml
ports:
  - 5002:5001
volumes:
  - ./enhanced-data:/app/data
  - /opt/dockge-enhanced-test-stacks:/opt/dockge-enhanced-test-stacks
environment:
  - DOCKGE_STACKS_DIR=/opt/dockge-enhanced-test-stacks
  - DOCKGE_DATA_DIR=/app/data
```

Después puede abrir Dockge-Enhanced en **http://localhost:5002**, mientras su instalación de Dockge permanece disponible en el puerto `5001`.

Ambas aplicaciones pueden acceder al mismo directorio de stacks, pero nunca deben editar, desplegar, actualizar ni realizar otra operación sobre la misma stack **simultáneamente**. Para una prueba prudente, es preferible utilizar un directorio de stacks separado.

### Migrar de Dockge a Dockge-Enhanced

La migración es sencilla porque Dockge-Enhanced comparte la misma base que Dockge:

1. Detenga Dockge.
2. Haga una copia de seguridad del archivo Compose, del directorio de datos y del directorio de stacks de Dockge.
3. En el archivo Compose existente de Dockge, sustituya la imagen por:

   ```yaml
   image: ghcr.io/aerya/dockge-enhanced:latest
   ```

4. Conserve los montajes existentes de `/app/data` y del directorio de stacks.
5. Descargue la imagen y reinicie el proyecto Compose:

   ```bash
   docker compose pull
   docker compose up -d
   ```

Dockge-Enhanced se iniciará con su cuenta, configuración y stacks existentes.

Conserve la copia de seguridad creada antes de la migración. Si decide volver a Dockge, detenga Dockge-Enhanced y restaure esa copia antes de reiniciar la imagen original de Dockge.

### Integración opcional PlugNPiN

<details>
<summary>Mostrar las instrucciones de configuración</summary>

Abre **Configuración → Integraciones** para configurar [PlugNPiN](https://github.com/DeepSpace2/PlugNPiN). La integración permanece totalmente inactiva hasta que se selecciona **Habilitar PlugNPiN** y se guarda el formulario. Habilitarlo crea el stack gestionado `plugnpin-dockge-enhanced`; deshabilitarlo ejecuta Compose down y elimina el directorio de stack generado.

Las credenciales de Nginx Proxy Manager son requeridas por PlugNPiN. Pi-hole, AdGuard Home, métricas y registro de depuración permanecen opcionalmente individuales. Las contraseñas se escriben a través de stdin en el volumen Docker dedicado `dockge_enhanced_plugnpin_secrets` y nunca se devuelven al navegador ni se incluyen en el archivo Compose generado.

Para publicar un servicio, edita su stack y usa **Publicación PlugNPiN (opcional)** debajo del editor Compose. El asistente genera y puede aplicar las etiquetas requeridas `plugNPiN.ip` y `plugNPiN.url` más opciones NPM seleccionadas. Las etiquetas y comentarios en formato de mapeo existentes se conservan. Para etiquetas en formato de lista, Dockge ofrece deliberadamente salida de solo copia en lugar de reescribir la estructura existente.

> Deshabilitar el controlador detiene sus contenedores pero no puede garantizar la eliminación inmediata de entradas que creó mientras los contenedores de aplicación etiquetados aún se están ejecutando. Elimina las etiquetas o detén las aplicaciones afectadas mientras PlugNPiN se está ejecutando si esas entradas deben eliminarse primero.

> PlugNPiN `1.0.0` está actualmente publicado upstream solo para `amd64`. Dockge mantiene la integración deshabilitada con un mensaje claro en arquitecturas no compatibles; el resto de Dockge Enhanced permanece multi-arquitectura.

</details>

---

## Variables de entorno

| Variable | Predeterminado | Descripción |
|---|---|---|
| `DOCKGE_IMAGE_AUTO_UPDATE_MODE` | `off` | Modo global: `off` (manual), `immediate` o `scheduled`. Sustituye el valor guardado al iniciar; los modos automáticos también activan ImageWatcher. Las excepciones por imagen no cambian. Los cambios de la interfaz duran hasta el próximo reinicio. |
| `DOCKGE_RECREATE_TIMEOUT_SECONDS` | `300` | Tiempo límite de recreación por instancia en segundos enteros (solo dígitos, de 30 a 1800). Si el valor no es válido, se aplican 300 segundos. |
| `DOCKGE_IMAGE_AUTO_UPDATE_TIME` | `02:00` | Hora global programada (`HH:MM`), también propuesta para nuevas programaciones explícitas. Sustituye el valor guardado al iniciar; los horarios específicos existentes no cambian. Zona horaria de planificación de la instancia. |
| `DOCKGE_STACKS_DIR` | `/opt/stacks` | Directorio que contiene los stacks Docker Compose |
| `COMPOSE_FILENAME` | `compose.yaml` | COMPOSE_FILENAME permite elegir compose.yaml (predeterminado), compose.yml, docker-compose.yaml o docker-compose.yml solo para stacks nuevos. Los stacks existentes y adoptados conservan sus archivos. Se rechazan otros nombres y rutas. |
| `DOCKGE_DATA_DIR` | `/app/data` | Directorio de datos de Dockge; cámbialo solo para un montaje persistente personalizado |
| `DOCKGE_GIT_SSH_DIR` | `/run/dockge-git-ssh` | Directorio opcional para claves Git SSH y repositories.json |
| `DOCKGE_AGENT_ONLY` | `0` | Agente sin interfaz web (`1`) |
| `DOCKGE_HUB_ONLY` | `0` | Solo hub — seleccione una instancia vinculada para las acciones Docker. (`1`) |
| `DOCKGE_DISABLE_VOLUME_USAGE` | `0` | Desactiva la medición de volúmenes (`1`); predeterminado `0`. Recrea el contenedor Enhanced anfitrión. |
| `DOCKGE_DOCKER_RECOVERY_RETRIES` | `0` | Fallos consecutivos antes de salir (0 desactiva; máximo 100) |
| `DOCKGE_DOCKER_RECOVERY_INTERVAL_SECONDS` | `30` | Segundos entre comprobaciones terminadas (5–3600; cada comprobación expira en 5 segundos) |
| `DOCKGE_PUBLIC_URL` | *(ninguna)* | URL pública usada en enlaces de notificaciones Discord (por ejemplo `https://dockge.example.com`) |
| `DOCKER_API_VERSION` | *(ninguna)* | Fija la versión de la API de Docker negociada por el cliente — útil en ciertos sistemas NAS (por ejemplo Synology DSM 7.x) |
| `TZ` | `UTC` | Zona del proceso en el contenedor; predeterminada para programaciones hasta elegir una en **Ajustes → General**. La elección WebUI tiene prioridad para las programaciones de Enhanced. |
| `DOCKGE_PORT` | `5001` | Puerto de la interfaz web |
| `DOCKGE_DEFAULT_SHELL` | `sh` | Shell predeterminada del contenedor, nombre de ejecutable o ruta absoluta sin argumentos |
| `DOCKGE_SSL_KEY` / `DOCKGE_SSL_CERT` | — | Habilita HTTPS |
| `DOCKGE_AUTH_MODE` | *(no establecido)* | Modo de autenticación: `local`, `disabled`, o `trusted-proxy`. Cuando no está establecido, se conserva el comportamiento histórico y la configuración `disableAuth` |
| `DOCKGE_AUTH_PROXY_HEADER` | `x-forwarded-user` | Encabezado que contiene la identidad validada por proxy en modo `trusted-proxy` |
| `DOCKGE_AUTH_PROXY_TRUSTED_NETWORKS` | *(requerido en modo proxy)* | Direcciones o CIDRs separados por comas permitidos para proporcionar el encabezado de identidad |
| `DOCKGE_BOOTSTRAP_USERNAME` | *(ninguna)* | Nombre del primer administrador, creado solo cuando la base de datos no contiene usuarios |
| `DOCKGE_BOOTSTRAP_PASSWORD_FILE` | *(ninguna)* | Archivo secreto que contiene la contraseña; recomendado para bootstrap automatizado |
| `DOCKGE_BOOTSTRAP_PASSWORD` | *(ninguna)* | Alternativa de contraseña directa, menos segura porque es visible en el entorno del contenedor |
| `DOCKGE_TRANSFER_RSYNC_PROFILES` | `[]` | Array JSON de perfiles SSH/rsync locales (`label`, `host`, `port`, `user`, `path`, `keyPath`, opcional `bandwidthKbps`). Configura la misma identidad de destino en ambas instancias; las rutas de clave nunca salen de su instancia |
| `DOCKGE_AUTH_PROXY_ADMIN_USERS` | *(ninguno)* | Identidades del proxy, separadas por comas, que se crean como administradores en su primer inicio de sesión en modo `trusted-proxy`; las demás identidades nuevas quedan limitadas y sin permisos |
| `DOCKGE_REVERSE_HUB_URL` | *(ninguno)* | Origen del servidor central para una conexión inversa opcional (HTTP(S), sin ruta); consulta la [guía de agentes inversos](docs/compose-and-reverse-agents.md) |
| `DOCKGE_REVERSE_TOKEN_FILE` / `DOCKGE_REVERSE_TOKEN` | *(ninguno)* | Token propio del nodo para la conexión inversa; el archivo tiene prioridad y es la opción recomendada |
| `DOCKGE_FILE_MANAGER_ROOT` | *(ninguno)* | Ruta del contenedor expuesta por el gestor opcional de archivos del host; desactivado si no se define |
| `DOCKGE_FILE_MANAGER_MAX_FILE_SIZE` | `104857600` | Tamaño máximo de transferencia del gestor de archivos del host, en bytes (100 MiB) |
| `DOCKGE_DOCKER_SOCKET` | `/var/run/docker.sock` | Ruta del socket Docker, por ejemplo para Docker rootless o Podman |
| `DOCKER_HOST` | *(ninguno)* | Endpoint de Docker, por ejemplo `tcp://proxy:2375` con un Docker Socket Proxy de confianza |
| `DOCKGE_CONTAINER_ID` | *(ninguno)* | ID explícito del contenedor de Enhanced cuando no puede deducirse de `HOSTNAME` |
| `DOCKGE_USAGE_COUNT` | *(activado)* | Usar `false` para desactivar los contadores anónimos semanales/mensuales/anuales |
| `DOCKGE_COMMAND_BUFFER_MULTIPLIER` | `1` | Multiplicador de los límites existentes (entero 1–16); aumentar con precaución: crece la memoria por comando simultáneo. [Búferes de comandos](docs/command-buffers.es.md) |
| `DOCKGE_COMMAND_BUFFER_MAX_MIB` | `256` | Límite absoluto por comando, en MiB (entero 1–256). |
| `DOCKGE_OIDC_ISSUER` | *(ninguno)* | URL del emisor OpenID Connect; al definirla se activa el inicio de sesión OIDC nativo. Todas las opciones `DOCKGE_OIDC_*` se describen en la [guía de OIDC](docs/oidc.es.md) |

> ℹ️ Sin `DOCKGE_DATA_DIR`, Dockge-Enhanced usa su volumen persistente `/app/data`. Una ruta configurada explícitamente siempre tiene prioridad.

> ℹ️ `DOCKGE_PUBLIC_URL` es opcional. Si no está configurado, las notificaciones Discord se envían sin enlace. Funciona con proxies inversos y dominios HTTPS.

> Los perfiles SSH/rsync requieren que la clave privada y un archivo `known_hosts` poblado estén montados de solo lectura en cada instancia Dockge participante. `StrictHostKeyChecking=yes` siempre se aplica; las contraseñas y comandos remotos arbitrarios no se aceptan desde la WebUI.

### Autenticación y configuración inicial

**Las instalaciones existentes no requieren cambios.** Sin las variables anteriores, las cuentas, la página de inicio de sesión, 2FA y la configuración **Deshabilitar autenticación** funcionan exactamente como antes. En el primer inicio de una nueva instalación, abre `/setup` y crea el administrador normalmente. Una vez inicializado, el servidor rechaza todo intento de configuración posterior incluso si la URL SPA permanece conocida.

Para un bootstrap sin interacción, es preferible montar un secreto y establecer solo estas variables opcionales:

```yaml
services:
  dockge:
    environment:
      - DOCKGE_BOOTSTRAP_USERNAME=admin
      - DOCKGE_BOOTSTRAP_PASSWORD_FILE=/run/secrets/dockge_admin_password
    secrets:
      - dockge_admin_password

secrets:
  dockge_admin_password:
    file: ./secrets/dockge_admin_password
```

El bootstrap se ignora tan pronto como existe un usuario, por lo que nunca cambia una cuenta o contraseña existente.

Para delegar el acceso a [OAuth2 Proxy](https://oauth2-proxy.github.io/oauth2-proxy/configuration/overview/) o Traefik ForwardAuth:

```yaml
environment:
  - DOCKGE_AUTH_MODE=trusted-proxy
  - DOCKGE_AUTH_PROXY_HEADER=x-forwarded-user
  - DOCKGE_AUTH_PROXY_TRUSTED_NETWORKS=172.20.0.0/24
```

Sustituye el CIDR de ejemplo por la red exacta del proxy y configúralo para que transmita el encabezado elegido. El puerto de Dockge no debe ser accesible directamente: solo los proxies declarados pueden aportar una identidad. Cada identidad del proxy usa la cuenta local con el mismo nombre de usuario: una cuenta limitada restringe a ese usuario del proxy y una cuenta de administrador conserva el acceso completo. Una identidad sin cuenta se crea como cuenta limitada sin permisos, salvo el primer usuario de una instalación nueva y las identidades indicadas en `DOCKGE_AUTH_PROXY_ADMIN_USERS`, que pasan a ser administradores. Las cuentas existentes conservan su rol, y un cambio de rol o una desactivación puede tardar hasta 30 segundos en aplicarse a las sesiones del proxy. La gestión de cuentas solo está disponible con autenticación local. Nunca excluyas `/setup`, `/socket.io` ni `/api/*` de la autenticación; el proxy debe reenviar WebSockets y proteger todo el host.

### Inicio de sesión OIDC nativo (Pocket ID, Authentik, Keycloak…)

Sin proxy inverso, Dockge-Enhanced puede iniciar la sesión de los usuarios directamente con un proveedor OpenID Connect, junto con las cuentas locales y la 2FA:

```yaml
environment:
  - DOCKGE_OIDC_ISSUER=https://id.example.com
  - DOCKGE_OIDC_CLIENT_ID=dockge
  - DOCKGE_OIDC_CLIENT_SECRET_FILE=/run/secrets/dockge_oidc_secret
  - DOCKGE_OIDC_REDIRECT_URI=https://dockge.example.com/api/auth/oidc/callback
  - DOCKGE_OIDC_ADMIN_GROUPS=dockge-admins
```

Los nuevos usuarios OIDC son cuentas limitadas sin acceso hasta que un administrador lo conceda, salvo que pertenezcan a `DOCKGE_OIDC_ADMIN_GROUPS` o `DOCKGE_OIDC_ADMIN_USERS`. Nadie se convierte en administrador de forma implícita: en una instalación nueva, crea el primer administrador con `/setup` o `DOCKGE_BOOTSTRAP_*`, o configura una correspondencia de administración; de lo contrario, el primer inicio de sesión OIDC se rechaza. Una cuenta local existente nunca se vincula sin `DOCKGE_OIDC_LINK_EXISTING=true`. OIDC solo funciona con autenticación local y no pide el código TOTP local. `DOCKGE_OIDC_DISABLE_LOCAL_LOGIN=true` deja solo el botón SSO; si el proveedor deja de estar disponible, elimina esa variable y reinicia el contenedor. [Todas las opciones, ejemplos por proveedor y recuperación](docs/oidc.es.md).

---

## Actualizaciones automáticas

Este fork rastrea automáticamente los lanzamientos upstream de Dockge a través de GitHub Actions:
- **Diario** — verifica un nuevo lanzamiento estable
- **Si se encuentra** — fusiona cambios upstream y abre un PR
- **Al fusionar** — reconstruye y publica imágenes Docker (`amd64` + `arm64`) a GHCR
- **En conflictos de autenticación** — mantiene temporalmente la versión Enhanced en la rama de sincronización y lista explícitamente archivos que requieren comparación antes de fusionar

La ventana configurada en la pestaña **Actualizaciones** es global: cuando está activa para la autoactualización de Dockge-Enhanced, también controla todas las actualizaciones automáticas de imágenes. Las imágenes detectadas fuera de los días y horas permitidos quedan pendientes. Las acciones manuales **Actualizar ahora** nunca se retrasan por esta ventana.

---

## Apps móviles / clientes de terceros

Dockge-Enhanced es gratuito y de código abierto.

Actualmente no hay una app oficial de iOS o Android mantenida por este proyecto.

Pueden existir clientes de terceros, pero son independientes de Dockge-Enhanced a menos que se listen explícitamente aquí.

---

## Atribución

Si tu app, servicio, artículo o integración usa funcionalidades, endpoints API, capturas de pantalla, documentación o marca Dockge-Enhanced, por favor acredita el proyecto y enlaza a este repositorio.

Los clientes de terceros comerciales están permitidos por la licencia, pero no deben implicar afiliación oficial sin permiso.

---

## Créditos

- [**Apprise**](https://github.com/caronc/apprise-api) — gateway de notificación multiplataforma
- [**senpaiSubby/dockge**](https://github.com/senpaiSubby/dockge) - Inspiración para las actualizaciones de stacks, el progreso de Compose, la personalización y los formatos de logotipo, la conservación de archivos y el acceso SSH a repositorios privados. Ambas paletas se inspiran en el [tema AutoLog](https://github.com/senpaiSubby/dockge/commit/1fcc5362b3115ddab515b4091f7f04dfbd1c2595) de [Facinorous-420](https://github.com/Facinorous-420).
- [**crossly/Dockge-Enhanced**](https://github.com/crossly/Dockge-Enhanced) — fuente de mejoras importantes de UI/UX, temas, internacionalización y arquitectura frontend adaptadas en este proyecto
- [**darthrater78/dockge**](https://github.com/darthrater78/dockge) / [**ha-dockge**](https://github.com/darthrater78/ha-dockge) — inspiración para la detección de conflictos de puertos, diferencias Compose e integración Home Assistant.
- [**Dockge**](https://github.com/louislam/dockge) por louislam — el proyecto original (licencia MIT)
- [**Dozzle**](https://github.com/amir20/dozzle) por Amir Rajan — visor de registros Docker en tiempo real (licencia MIT)
- [**ethanpil/dockge-mod**](https://github.com/ethanpil/dockge-mod) — inspiración para el historial, Compose combinado, formulario `.env` y diagnóstico. Interfaz compacta.
- [**hamphh/dockge**](https://github.com/hamphh/dockge) por hamphh — inspiración y etiquetas compatibles para excluir por servicio el estado global y las actualizaciones de imágenes
- [**Isurupro7**](https://github.com/Isurupro7) / [**Dockge #1006**](https://github.com/louislam/dockge/pull/1006) — inspiración para límites opcionales de CPU/RAM por servicio, sin modificar los permisos restringidos
- [**Kula**](https://github.com/c0m4r/kula) por c0m4r — monitor de sistema ligero (AGPLv3)
- [**Lissy93/portainer-templates**](https://github.com/Lissy93/portainer-templates) — Catálogo de aplicaciones (BETA).
- [**Lorwell/dockge**](https://github.com/Lorwell/dockge) por Lorwell — inspiración para el gestor de archivos del host restringido y la vista por contenedor real adaptados a Enhanced (licencia MIT)
- [**NekoSuneProjectsForks/dockge**](https://github.com/NekoSuneProjectsForks/dockge) — inspiración para el catálogo de aplicaciones, el seguimiento de despliegues y el explorador de contenedores.
- [PatchBase](https://github.com/patchbase/patchbase) — Inspiración para inventario de paquetes, correlación de avisos y detección de vulnerabilidades.
- [PatchMon](https://github.com/PatchMon/PatchMon) — Inspiración para inventario de sistemas, supervisión y orquestación de actualizaciones.
- [**PlugNPiN**](https://github.com/DeepSpace2/PlugNPiN) por DeepSpace2 — automatización opcional de DNS y Nginx Proxy Manager (GPLv3)
- [**Portabase**](https://github.com/Portabase/portabase) — Aplicación de copia y restauración de bases de datos, conectable a Enhanced (Apache-2.0).
- [**PowerWatch**](https://github.com/Aerya/PowerWatch) — monitorización eléctrica Linux y Hub de agregación, integrados opcionalmente en Enhanced
- [**QFgood**](https://github.com/QFgood) / [**Dockge #1013**](https://github.com/louislam/dockge/pull/1013) — inspiración para el panel de enlaces de servicios.
- [**Restic**](https://restic.net/) — herramienta de copia de seguridad encriptada
- [**RichyHBM**](https://github.com/RichyHBM) / [**Dockge #84**](https://github.com/louislam/dockge/pull/84) — Nombre predeterminado del archivo Compose.
- [**TapMap**](https://github.com/olalie/tapmap) — inspiración para visualizar localmente la ubicación de las conexiones de red.
- [**Trivy**](https://github.com/aquasecurity/trivy) — escáner de vulnerabilidades
- [**Malcontent**](https://github.com/chainguard-dev/malcontent) · [**Regctl**](https://github.com/regclient/regclient) · [**Falco**](https://github.com/falcosecurity/falco)
- [**Wowu/docker-rollout**](https://github.com/Wowu/docker-rollout) — Actualizaciones sin interrupción del servicio.
- Gracias a **yodadl**.
- [**Zerobyte**](https://github.com/nicotsx/zerobyte) — aplicación de copias basada en Restic, conectada o desplegada opcionalmente por Enhanced

---

## Licencia

MIT — ver [LICENSE](LICENSE).

**Operaciones diarias de las stacks**

Enhanced prepara ahora los directorios host que falten para bind mounts absolutos antes de iniciar, desplegar o recrear cuando el montaje sea claramente un directorio. Resulta especialmente útil en NAS Synology, donde Docker rechaza una fuente bind que todavía no existe. Las fuentes que parezcan archivos nunca se crean automáticamente como carpetas. El modo **Inmediato** de una imagen lanza su comprobación dirigida al guardar la política. Tras un reinicio correcto, Enhanced recarga además el estado real de la stack y oculta la salida de progreso Compose obsoleta.

El historial CPU/RAM conserva los huecos reales de muestreo, pero usa un gráfico más compacto inspirado en PowerWatch, con rejilla más ligera y áreas de relleno sutiles.
