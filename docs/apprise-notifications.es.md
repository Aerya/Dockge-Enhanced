# Canales Apprise y mensajes de diagnóstico

[English](apprise-notifications.md) · [Français](apprise-notifications.fr.md) · [Deutsch](apprise-notifications.de.md) · [Español](apprise-notifications.es.md) · [简体中文](apprise-notifications.zh-CN.md)

Apprise solo envía si están configuradas la URL compartida del servidor y al menos una URL de destino del canal correspondiente. Las listas vacías o con solo espacios desactivan el envío sin una solicitud `/notify/` vacía. Los destinatarios de copias están separados de los de imágenes y Trivy.

En Notificaciones, guarde la URL compartida del servidor y después añada y guarde las URLs de destino en Copias. Pruebe esa sección después de guardar. La prueba general utiliza la primera lista no vacía (imágenes, Trivy y copias) y puede funcionar aunque las notificaciones de copias estén desactivadas. Probar valores editados no los guarda. Configure cada instancia vinculada por separado.

Las copias leen las URLs guardadas de su canal desde el directorio de datos de la instancia. El notificador usa Apprise sin estado con URLs explícitas, no destinos predeterminados del servidor. Los diagnósticos del servidor están en inglés independientemente del idioma de la interfaz. Los errores conocidos de la interfaz y los resultados de limpieza siguen el idioma elegido; rutas, nombres de recursos y salidas originales de Docker/Restic no cambian. Las notificaciones mantienen su idioma configurado. Los errores Apprise muestran el estado HTTP sin respuestas del proveedor que puedan incluir credenciales.
