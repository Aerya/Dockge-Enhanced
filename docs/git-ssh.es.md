[English](git-ssh.md) · [Français](git-ssh.fr.md) · [Deutsch](git-ssh.de.md) · [Español](git-ssh.es.md) · [简体中文](git-ssh.zh-CN.md) · [Русский](git-ssh.ru.md)

# Una clave SSH por repositorio Git

Configura esta opción en la instancia que aloja la stack. Se aplica a `pull` y `push` en el panel Git y a `pull` en los repositorios locales de compilación. El clon y la rama de seguimiento deben existir. Empieza con un árbol de trabajo limpio.

**Usa este montaje solo con hosts y repositorios de confianza.** Los administradores de Docker pueden acceder a las claves. Guárdalas fuera de las stacks, de los contextos de compilación y de sus copias de seguridad. Nunca montes tu directorio personal `~/.ssh`.

## Preparar una clave y verificar el servidor

En el host, crea una clave de despliegue distinta para cada repositorio. Elige un nombre libre y un propietario que permita a Dockge leer los archivos. Las transferencias se realizan sin agente SSH ni solicitud de frase de contraseña.

```sh
install -d -m 700 /etc/dockge/git-ssh
ssh-keygen -t ed25519 -N "" -f /etc/dockge/git-ssh/wiki.key -C dockge-wiki
chmod 600 /etc/dockge/git-ssh/wiki.key
```

Registra solo `wiki.key.pub` en el servidor Git para este repositorio. Concede acceso de solo lectura salvo que necesites `push`. Pide al administrador del servidor Git la entrada OpenSSH de `git.example.org` y guárdala en `wiki.known_hosts`. Antes de transferir datos, verifica el nombre del host y compara la huella con la obtenida por un canal independiente.

```sh
ssh-keygen -F git.example.org -f /etc/dockge/git-ssh/wiki.known_hosts
ssh-keygen -lf /etc/dockge/git-ssh/wiki.known_hosts
```

## Asociar el clon y montar el directorio

Crea `/etc/dockge/git-ssh/repositories.json` (máximo 256 KiB). Usa la raíz real del repositorio Git dentro del contenedor, aunque la stack esté en un subdirectorio. Para un clon de compilación independiente, indica su propia raíz. El campo `identity` admite de 1 a 64 letras ASCII, dígitos, guiones o guiones bajos.

```json
{
  "/opt/stacks/wiki": {
    "identity": "wiki",
    "remote": "git@git.example.org:team/wiki.git"
  }
}
```

Añade el montaje a los volúmenes existentes de Dockge y vuelve a crear su contenedor. Utiliza archivos normales sin enlaces simbólicos. Para cambiar la ruta interna, asigna a `DOCKGE_GIT_SSH_DIR` la ruta absoluta del montaje.

```yaml
services:
  dockge:
    volumes:
      - /etc/dockge/git-ssh:/run/dockge-git-ssh:ro
```

Comprueba que `pull` funciona en una rama ya actualizada. El destino SSH efectivo debe coincidir con `remote` después de las reescrituras de Git, también para `push`. Para un puerto personalizado, usa por ejemplo `ssh://git@git.example.org:2222/team/wiki.git` y `[git.example.org]:2222` en el archivo de hosts. Las claves de host desconocidas o modificadas bloquean la transferencia. Verifica la nueva huella antes de sustituir la entrada.

Las transferencias asociadas desactivan los hooks de Git y no admiten Git LFS. Git conserva su comportamiento habitual si faltan tanto el montaje predeterminado como la variable, o si la raíz no figura en un manifiesto válido. Una ruta configurada explícitamente pero ausente o un manifiesto ilegible bloquean las transferencias.

El panel Git rechaza credenciales HTTP, contraseñas, parámetros de consulta y fragmentos en las URL. Oculta las consultas y los fragmentos de los repositorios existentes sin cambiar su configuración. Para IPv6, use `ssh://git@[2001:db8::1]:2222/team/wiki.git`.
