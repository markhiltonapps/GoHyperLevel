[English](team-chat.md) · **Español**

<a id="team-chat--talk-to-your-team-inside-hyperlevel"></a>
# Chat del equipo: habla con tu equipo dentro de NeatoOS

El Chat del equipo es donde hablas con tus compañeros: mensajería de equipo, chat interno, mensajes directos, chats de grupo, archivos compartidos y videorreuniones en un solo lugar. Es el mensajero interno de una subcuenta (y, si quieres, de toda la agencia): **canales**
(públicos o privados), **mensajes directos y grupos pequeños**, **hilos**, reacciones con emoji, @menciones, archivos,
mensajes fijados, búsqueda, indicadores de escritura y presencia. Está conectado con el CRM: al pegar un enlace a un
contacto o a un ticket se muestra una **tarjeta en vivo**, `/aufgabe` crea una tarea, `/kontakt` comparte un contacto,
`/agent` consulta en el canal al agente de NeatoOS. Las notificaciones llegan como contadores en la app, **web
push** y en la **app de Android**.

**Tarjeta de contacto (tarjeta en vivo):** un contacto compartido en el chat muestra su correo, teléfono, oportunidades abiertas (número y valor), etiquetas y última actividad. Las etiquetas salen en el idioma de la app de cada lector (inglés, español o alemán) y los importes en la moneda de la subcuenta (Ajustes → Empresa). Las mismas tarjetas aparecen en la Wiki y en los tableros de Canvas.

Menú: **Chat del equipo** (`/app/team-chat`, área `teamchat` en los derechos de los miembros) con una insignia de no
leídos. Sin servicio adicional, sin paquete npm, nada que instalar: la parte en tiempo real es un flujo
Server-Sent-Events por pestaña abierta (*SSE para lo que te cuenta el servidor, peticiones POST normales para todo lo
que haces tú*).

No sustituye a las conversaciones con clientes (**Conversaciones**: esa es la bandeja de entrada de los clientes) y
no duplica otras piezas:

| Pieza existente | Cómo la usa el chat |
| --- | --- |
| Tareas | `/aufgabe` llama a la ruta de tareas como tú (mismos derechos, mismo registro de auditoría); las tarjetas del chat muestran la tarea en vivo. |
| Contactos, empresas, tickets, Canvas, Wiki | Tarjetas en los mensajes (enlaces pegados a `/app/contacts/…`, `/app/tickets/…` etc., o el botón de compartir); un mensaje se puede guardar como **nota interna** en un contacto (*… → Guardar como nota en un contacto*). |
| Puente con Slack | **Copia unidireccional** opcional de un canal al canal de Slack configurado en *Configuración → Más canales → Slack* (ver abajo). |
| Web push, feed de Android | Tipo de push `chat`, tipo de evento del feed `chat`: consulta las notificaciones. |
| Agente de NeatoOS | `/agent` ejecuta el agente con *tus* derechos; todo lo que quiera cambiar espera a *tu* clic. |

<a id="using-it"></a>
<a id="layout"></a>
## La pantalla del chat: Chats, Canales y un mensaje privado (mensaje directo) a una persona

La página se parece a una aplicación de chat de trabajo conocida:

- **A la izquierda, la lista.** Primero **Chats**: tus chats uno a uno y de grupo, el más reciente arriba, cada uno con
  la foto de la persona (punto verde = en línea), el último mensaje ("Tú: …" si fue tuyo) y cuándo llegó. En negrita con
  un número = sin leer. Debajo, **Empezar un chat con …** muestra a los compañeros a los que aún no has escrito: haz
  clic en un nombre y se abre el chat. Después **Canales** (#general y los demás) para temas que sigue todo el equipo.
  Haz clic en **Chats** o **Canales** para plegar un grupo.
- **Filtros** encima de la lista: **Todos**, **No leídos** (solo lo que no has leído), **Chats** (solo personas y
  grupos), **Canales**. Vuelve a hacer clic en el filtro para verlo todo.
- **A la derecha, la conversación.** Arriba la foto y el nombre de la persona, las pestañas **Chat** y **Archivos** (todo
  lo compartido en esta conversación) y el botón **Reunión** para una videollamada. Los mensajes son burbujas: los de los
  demás a la izquierda con su foto y nombre, **los tuyos a la derecha** en tu color. Señala un mensaje (o tócalo en el
  móvil) para 😀 reacciones, ↳ responder en un hilo y **…** (fijar, editar, copiar enlace, eliminar).

**Escribir a una persona (mensaje directo, chat privado), paso a paso:**

1. Abre **Chat del equipo** (móvil: barra inferior → **Más** → **Chat del equipo**).
2. Haz clic en su nombre en **Empezar un chat con …**, o en el **lápiz (Nuevo chat)** arriba de la lista, elige una
   persona (o varias para un chat de grupo, hasta 8) y confirma.
3. Escribe en el cuadro de abajo y pulsa Intro.

El chat se queda en **Chats** con su foto. Solo vosotros dos podéis leerlo. Escribir `@Nombre` dentro de un **canal** es
distinto: eso publica en el canal para todos los que están en él y solo avisa a la persona.

## Uso

| Acción | Cómo |
| --- | --- |
| Enviar | Intro envía, Mayús + Intro inicia una nueva línea. Un mensaje es Markdown ligero: `**bold**`, `*italic*`, `` `code` ``, bloques de código, listas, citas, enlaces. Una dirección web se convierte sola en un enlace (hipervínculo): con `https://`, con `www.` o solo `ejemplo.com/pagina`. |
| Mencionar | `@` y un nombre (o el selector); `@alle` (también `@channel`, `@here`) se dirige a todos los del canal. |
| Responder en un hilo | Pasa el cursor sobre un mensaje → ↳. Las respuestas se quedan juntas; el canal muestra "3 respuestas". Los hilos tienen un solo nivel de profundidad. |
| Reaccionar | Pasa el cursor → 😀＋, o haz clic en una reacción existente. Una reacción por persona y emoji. |
| Fijar | *… → Fijar* (hasta 100 por canal); el botón de fijados del encabezado los lista. |
| Editar / eliminar | *…* → *Editar* (mensajes propios) / *Eliminar* (propios; los propietarios del canal y, en canales públicos, los administradores de la agencia para los de otros). Un mensaje eliminado deja una línea "eliminada"; su texto, archivos y reacciones desaparecen. |
| Archivos | Clip, pegar o soltar (hasta 10 por mensaje; documentos e imágenes hasta 8 MB cada uno: PNG, JPEG, GIF, WebP, PDF, texto/CSV, Office, ZIP; **vídeos y audio hasta 100 MB**: MP4, MOV, WebM, MP3, M4A, WAV, OGG; SVG/HTML se rechazan). Las imágenes se muestran en línea; los vídeos y el audio se reproducen en el chat. Todos los archivos de una conversación: la pestaña **Archivos** de su encabezado; consulta [Archivos](#files). |
| Búsqueda | El campo sobre la lista de canales: encuentra mensajes en todos los canales y conversaciones que puedes leer; un resultado salta al mensaje. |
| No leídos | Nombres en negrita y contadores (rojo = te mencionaron); una línea "Nuevo" marca dónde dejaste de leer. La entrada del menú muestra el total de los canales que no están silenciados. |
| Silenciar / volumen | Campana en el encabezado de cada canal: *Todos los mensajes*, *Solo menciones*, *Silenciado*. |

<a id="channels-direct-messages-and-who-can-read-what"></a>
### Canales, mensajes directos y quién puede leer qué

| Tipo | Quién puede leer y unirse |
| --- | --- |
| **Canal público** | Todos los que tengan el derecho `teamchat` en esa subcuenta pueden leerlo y se unen al escribir (o con el botón *Unirse al canal*). |
| **Canal privado** | Solo los miembros invitados. **Tampoco los administradores de la agencia pueden leerlo**: es invisible para todos los demás (una petición responde "no encontrado"). |
| **Canal de toda la agencia** (lo crean los administradores, *Se aplica a: Toda la agencia*) | Aparece en cada subcuenta para los administradores de la agencia (los públicos se pueden leer, se unen al escribir) y para los miembros que fueron invitados; nadie más lo ve. |
| **Mensaje directo / grupo** (hasta 8 personas) | Solo los participantes, ni siquiera los administradores de la agencia. Pertenecen a la persona, no a una subcuenta. |

Reglas que conviene conocer: el propietario de un canal (quien lo crea) lo renombra, fija el tema, lo archiva, invita
a canales privados y lo elimina; los canales archivados siguen siendo legibles. Mencionar a alguien que no está en un
canal privado no hace nada (el chat nunca revela quién está fuera). Quienes pierden el derecho `teamchat` o el acceso
a la subcuenta pierden el canal de inmediato, incluido su flujo abierto. Un flujo también termina con el inicio de
sesión con el que se abrió: cerrar sesión, "cerrar sesión en otros dispositivos", una sesión revocada o una contraseña
nueva lo terminan al instante, una sesión caducada en 20 segundos (al navegador se le dice `bye` y solo vuelve a
intentarlo cuando se mira de nuevo la pestaña).

<a id="commands"></a>
### Comandos

| Comando | Qué ocurre |
| --- | --- |
| `/aufgabe Angebot senden morgen @Anna` | Crea una tarea. El día de vencimiento entiende *heute, morgen, übermorgen, Montag … Sonntag, 15.10., 15.10.2026, 2026-10-15*; la primera `@mención` pasa a ser la persona asignada. El canal recibe "📌 Tarea creada" con una tarjeta en vivo. Necesita el derecho `contacts` (las tareas viven ahí). |
| `/kontakt Müller` | Busca contactos; un resultado se publica como tarjeta, varios ofrecen un pequeño selector. |
| `/agent Wie viele Aufgaben sind überfällig?` | Publica tu pregunta y la respuesta del agente **en el canal: todos los que estén allí la leen**. El agente ve los últimos diez mensajes de ese canal como contexto (como datos, no como instrucciones) y tiene tus derechos. Lee libremente; si quiere **cambiar** algo (crear una oportunidad, enviar un mensaje …), el mensaje muestra "El agente quiere cambiar algo" con los botones **Ejecutar / Rechazar**: **solo quien preguntó puede confirmar**, una vez, para exactamente esos argumentos. El modo "automático" de los ajustes del agente no se usa nunca aquí: lo máximo que puede hacer es "preguntar". |

Los comandos se ejecutan con los derechos propios de quien los lanza a través de las rutas normales, así que aparecen
en el registro de auditoría como todo lo demás. El agente necesita que el agente de NeatoOS esté activado para la
subcuenta y un modelo de texto (*Configuración → Agente de IA*, *Proveedor de IA*); si no, el comando responde de
inmediato con ese motivo.

<a id="notifications"></a>
<a id="files"></a>
## Archivos compartidos en el chat

Comparte documentos, fotos, vídeos, notas de voz o audio, PDF y hojas de cálculo con tu equipo directamente en la conversación y encuéntralos después en una sola lista, como una carpeta compartida por canal.

**Compartir un archivo:**

1. Abre la conversación en **Chat del equipo** (en el móvil: **Más** → **Chat del equipo** → el canal o la persona).
2. Toca el **clip** bajo el cuadro de mensaje y elige el archivo, o arrástralo al chat, o pega una captura de pantalla.
3. Añade unas palabras si quieres y envía. Hasta 10 archivos por mensaje.

**Qué archivos y de qué tamaño:** imágenes (PNG, JPG, GIF, WebP), PDF, Word, Excel, PowerPoint, texto/CSV y ZIP hasta **8 MB** cada uno; **vídeos** (MP4, MOV, WebM) y **audio** (MP3, M4A, WAV, OGG) hasta **100 MB** cada uno. Un vídeo o un audio se reproduce directamente en el chat (con un enlace de descarga debajo); puedes avanzar sin descargar todo el archivo. Las páginas web y los dibujos SVG se rechazan porque podrían llevar código. Para un vídeo más largo, comparte un enlace (o recórtalo antes).

**Encontrar archivos compartidos:**

1. En la conversación, toca el botón **Archivos** (el icono de hojas apiladas) arriba, junto al de fijados.
2. Aparecen todos los archivos compartidos ahí, del más nuevo al más antiguo, con quién y cuándo los compartió. Escribe en el buscador para encontrar uno por su nombre.
3. Toca un archivo para abrirlo, **Descargar** para guardarlo o **Ir al mensaje** para verlo en el chat.

Solo quienes pueden leer la conversación ven sus archivos. Al eliminar un mensaje se eliminan también sus archivos.

## Reuniones

Las reuniones por vídeo (videollamada o videoconferencia, como Zoom o Teams, integradas) se hacen dentro del chat del equipo. La imagen de cada persona se muestra en el formato clásico 4:3, una junto a otra y del mayor tamaño que cabe; mientras alguien comparte su pantalla, las imágenes pasan a panorámico para que el texto se lea bien.

**Enséñamelo en la app (recorrido guiado):** abre el chat del equipo, haz clic en **?** arriba a la derecha y elige **Chat del equipo: videollamadas y reuniones**. El recorrido señala el botón **Reunión**, abre contigo **Programar para más tarde** y pasa por el título, la hora, los invitados, la agenda y la vista previa del correo (puedes parar con **Cancelar**, no se envía nada). También está en la Academia. El recorrido **Chat de equipo: coordinarse rápido** muestra canales, mensajes, archivos y comandos.

**Iniciar una, paso a paso:**

1. Abre **Chat del equipo** (en el móvil: **Más** en la barra inferior → **Chat del equipo**).
2. Toca el canal o la persona con quien quieres reunirte.
3. Toca **Reunión** (el botón de la cámara) arriba en la conversación y luego **Empezar ahora**.
4. Toca **Unirse** y permite la cámara y el micrófono cuando el navegador lo pida.

**Unirse:** toca **Unirse** en la tarjeta de la reunión en la conversación. **Invitar a un cliente o a alguien sin cuenta:** en la reunión, toca **⋯ (Más)** en la barra inferior → **Invitar a invitados …**, crea el enlace de invitado y envíaselo (SMS, correo, WhatsApp …).

Inicia una videollamada desde cualquier canal o mensaje directo con el botón **Reunión** en la parte superior de la conversación. La reunión aparece en la conversación como una tarjeta con un botón **Unirse**, y los miembros reciben la notificación habitual. Puede unirse cualquiera que pueda leer la conversación; la tarjeta muestra cuántas personas hay dentro y, al terminar, cuánto duró.

- **Tu foto y tu nombre:** con la cámara apagada, los demás ven tu [foto de perfil](profile.es.md) (o tus iniciales). La pantalla de entrada muestra *Entras como …*: **Cambiar nombre e imagen** corrige cualquiera de los dos antes de entrar.
- **En la sala:** cámara, micrófono y compartir pantalla (en ordenadores), un fondo desenfocado o con imagen, levantar la mano, reacciones, un chat lateral donde también puedes compartir archivos, la lista de participantes y *Salir*. El navegador pide la cámara y el micrófono la primera vez; sin ellos puedes ver y escribir igualmente. Ver [En la reunión](#in-the-meeting) y [Dirigir la reunión como anfitrión](#host-controls).
- **Invitados:** quien inició la reunión (o el propietario del canal) puede crear un **enlace de invitado** en **⋯ (Más) → Invitar a invitados …**. Clientes o socios lo abren, escriben su nombre y se unen sin cuenta; también pueden añadir su empresa, su propia foto y el logotipo de su empresa (consulta [Invitados que se unen a una reunión](#guest-join)). Al desactivar el enlace, los invitados salen de la sala y el enlace deja de funcionar; al activarlo de nuevo se crea uno nuevo.
- **Terminar:** *Terminar para todos* cierra la sala para todos. Una sala vacía termina sola a los 10 minutos, y cualquier sala a las 8 horas.
- **Tamaño y red:** hasta 8 personas. El vídeo va directamente entre los navegadores (WebRTC) y nunca se graba ni se guarda; el servidor solo presenta los navegadores entre sí. Funciona en la mayoría de redes; algunas redes de empresa estrictas necesitan un servidor TURN (ver abajo).

<a id="guest-join"></a>
### Invitados que se unen a una reunión: añadir nombre, empresa, foto y logo de la empresa

Cuando un invitado abre el enlace de tu reunión, la pantalla para unirse le pide:

1. **Tu nombre** (obligatorio): aparece en su barra de nombre.
2. **Empresa (opcional)**: aparece debajo de su nombre, p. ej. **ACME INC · INVITADO**.
3. **Tu foto (opcional)**: toca **Subir foto …**; se ve en su imagen mientras su cámara está apagada.
4. **Logotipo de la empresa (opcional)**: escribe el sitio web de la empresa (p. ej. `acme.com`) y toca **Obtener logo**: se
   busca el logo en el sitio web y se muestra una vista previa. Si no es el correcto, toca **Subir logo …** y elige el archivo.
   El logo aparece al principio de su barra de nombre.

La foto y el logo se reducen en el dispositivo del invitado, solo se guardan mientras dura la reunión y se recuerdan en ese
dispositivo para su próxima reunión. **Quitar** elimina cualquiera de los dos.

<a id="look"></a>
## Cómo se ve la sala de reuniones: barras de nombre, marcos y fondo de estudio

La sala de reuniones tiene aspecto de estudio de televisión (*Estudio de noticias*), para que las reuniones con clientes se vean profesionales:

- **Barra de nombre:** cada imagen muestra el nombre de la persona como un rótulo de noticiero: una barra de color, el nombre en mayúsculas y una línea pequeña debajo con **Anfitrión**, **Invitado**, **Tú**, *Cámara apagada* o *conectando …*. Un micrófono tachado delante del nombre indica que esa persona está silenciada.
- **Nombre y logo de la empresa:** añádelos en **Configuración → Mi cuenta** y tu barra de nombre muestra tu logo sobre un pequeño fondo blanco y tu empresa en la línea pequeña, p. ej. **ACME S.L. · ANFITRIÓN**; paso a paso en [Nombre y logo de la empresa](profile.es.md#company). Los invitados pueden escribir su empresa en la pantalla de entrada.
- **Marcos:** cada imagen tiene un marco fino que brilla en azul en dos esquinas. Quien habla recibe un suave brillo azul alrededor de su imagen.
- **Cámara apagada:** la [foto de perfil](profile.es.md) de la persona (o su inicial) aparece en un anillo luminoso, con su barra de nombre debajo.
- **Fondo:** detrás de las imágenes hay un estudio azul oscuro con una luz suave que se mueve despacio. Si tu dispositivo tiene activado *reducir movimiento* (un ajuste de accesibilidad), el fondo se queda quieto.
- **Controles:** los botones están juntos en una barra flotante abajo.
- **Las grabaciones** usan el mismo aspecto: marcos, barras de nombre y el fondo de estudio (quieto en el vídeo). Ver [Grabar una reunión](#recording).

No hay que activar nada: todas las reuniones, en ordenador y en el móvil, y el enlace de invitado se ven así.

<a id="in-the-meeting"></a>
## En la reunión (videollamada): levantar la mano, reacciones, chat, enviar y compartir archivos

Los botones de la parte inferior de la reunión (en el móvil ocupan dos filas):

| Botón | Qué hace |
| --- | --- |
| Micrófono | Silenciarte o activar tu micrófono. La pequeña **^** (flecha) a su lado abre una lista rápida: elige tu **micrófono** y **altavoz** (auriculares, AirPods, micrófono externo) o abre **Ajustes de audio …**. |
| Cámara | Apagar o encender tu cámara. La pequeña **^** a su lado abre una lista rápida: elige tu **cámara**, **Fondo …**, la **calidad de vídeo** o **Ajustes de cámara …**. |
| Pantalla (solo ordenadores) | Compartir tu pantalla, una ventana o una pestaña. **Tu cámara sigue encendida mientras compartes:** tu vídeo aparece en una burbuja redonda en la esquina inferior derecha de lo que compartes, así todos ven tu cara y tu pantalla a la vez (vídeo y pantalla compartida juntos, imagen en imagen). Si apagas la cámara, solo se ve la pantalla. Puedes **mover la burbuja y cambiar su tamaño**: consulta [Tu burbuja de cámara](#camera-bubble). |
| Mano | **Levantar la mano**: aparece una mano amarilla en tu imagen y pasas arriba en la lista de participantes, para que el anfitrión vea que quieres hablar. Tócalo otra vez para bajarla. |
| Carita | **Reacciones**: 👍 👏 😂 ❤️ 🎉 😮 🙌 🤔 suben sobre tu imagen unos segundos, para todos. |
| Bocadillo | **Chat**: mensajes para todos en la reunión. Un número rojo indica los no leídos. Una dirección web que escribas (`https://…`, `www.ejemplo.com` o solo `ejemplo.com`) se convierte en un enlace en el que se puede hacer clic. |
| Personas | **Participantes**: todos en la sala, quién está silenciado, quién tiene la cámara apagada, manos levantadas, anfitrión e invitados. |
| ⋯ (Más) | Fondo (desenfocar o poner una imagen detrás de ti), elegir cámara, micrófono y altavoz, pantalla completa, compartir un archivo, invitar a invitados, grabar la reunión (anfitriones), terminar para todos. |
| Salir | Salir de la reunión (sigue para los demás). |

**Compartir un archivo o documento en la reunión, paso a paso:**

1. Toca el bocadillo (**Chat**) en la barra inferior.
2. Toca el clip junto al cuadro de mensaje (o arrastra archivos al chat en un ordenador; o **⋯ (Más) → Compartir un archivo …**).
3. Elige el archivo: imágenes, PDF, Word, Excel, PowerPoint, texto/CSV o ZIP hasta 8 MB cada uno, o un **vídeo (MP4, MOV, WebM) o audio (MP3, M4A, WAV, OGG) de hasta 100 MB**.

Todos en la reunión, invitados incluidos, lo ven al momento en el chat y pueden abrirlo o descargarlo; un vídeo o un audio se reproduce directamente en el chat de la reunión. (Para mostrar un vídeo a todos a la vez, reprodúcelo en tu ordenador y usa **Compartir pantalla**.) El archivo también se guarda en la conversación a la que pertenece la reunión, así que después tu equipo lo encuentra en **Archivos**, arriba en el chat ([Archivos compartidos en el chat](#files)). Los mensajes del chat de la reunión no se guardan; los archivos compartidos sí.

**Ver a una persona en grande (fijar, destacar):** haz doble clic en su imagen o toca el alfiler de la esquina. Los demás pasan a una fila de imágenes pequeñas debajo. Toca el alfiler otra vez, o **⋯ → Ver a todos del mismo tamaño**, para volver. Mientras alguien comparte pantalla, la pantalla se muestra en grande automáticamente.

**Quién habla:** un suave brillo azul se ilumina alrededor de quien está hablando.

**Elegir cámara, micrófono o altavoz (auriculares, webcam externa), paso a paso:** toca la pequeña **^** (flecha) junto al botón del **micrófono** (micrófono y altavoz) o junto al botón de la **cámara** (cámara, fondo, calidad de vídeo) y elige el dispositivo en la lista; el que está en uso lleva una marca. O usa **⋯ (Más) → Cámara, micrófono, calidad de vídeo …**. Cambia al momento, sin salir de la reunión. (Elegir el altavoz funciona en Chrome y Edge.)

**Pantalla completa:** **⋯ (Más) → Pantalla completa**; pulsa Esc o **⋯ → Salir de pantalla completa** para volver.

<a id="reconnect"></a>
**Te saliste de la reunión, "se perdió la conexión", te echó:** si se corta la línea con el servidor (un móvil que se
bloqueó, un cambio entre wifi y datos móviles, un corte breve), la reunión vuelve sola: arriba aparece **Reconectando …**,
la cámara, el micrófono y el fondo siguen como estaban y a los pocos segundos vuelves a estar dentro. La reunión sigue
conectada aunque nadie diga ni haga nada durante mucho tiempo. Solo si no consigue volver a entrar en un minuto
aproximadamente muestra **Se perdió la conexión** con **Volver a unirse**. Puedes estar en la misma reunión con dos
dispositivos a la vez (por ejemplo, ordenador y móvil): cada uno aparece con su propia imagen; silencia uno para evitar eco.

<a id="camera-bubble"></a>
### Tu burbuja de cámara al compartir pantalla: moverla, hacerla más grande o más pequeña

Mientras compartes tu pantalla con la cámara encendida, tu vídeo aparece en una burbuja redonda sobre lo que compartes (imagen
en imagen). Si tapa algo, muévela:

1. Mira **tu propia imagen** en la reunión (la grande que muestra tu pantalla compartida).
2. **Mover:** señala la burbuja y arrástrala a cualquier sitio; mientras la sujetas se ve un contorno discontinuo.
3. **Más grande o más pequeña:** arrastra el punto blanco del borde de la burbuja, o gira la rueda del ratón sobre ella.
4. **Volver a la esquina:** doble clic en la burbuja.

Con el teclado: haz clic en la burbuja (o llega con Tab); las flechas la mueven y **+** / **−** cambian su tamaño. Lo que ves en
tu imagen es exactamente lo que ven los demás (y una grabación). La posición y el tamaño se guardan en este dispositivo para la
próxima vez que compartas.

**¿Dónde se ven las cámaras de los demás mientras alguien comparte?** La pantalla compartida se muestra en grande y las cámaras
de los demás aparecen en una fila de imágenes pequeñas debajo. Haz doble clic en una (o toca el alfiler de su esquina) para
mostrar a esa persona en grande; vuelve a tocar el alfiler para regresar a la pantalla.

<a id="video-quality"></a>
### Cambiar la calidad de vídeo en una reunión: más nítido (HD, Full HD) o más fluido

**⋯ (Más) → Cámara, micrófono, calidad de vídeo …** → **Calidad de vídeo**. Elige *Ahorro de datos (360p)*, *Estándar (480p)*,
*Automática* (recomendada: el navegador se adapta a tu conexión), *HD (720p)* o *Full HD (1080p)*. Más alta se ve más nítida,
pero necesita una conexión más rápida y más batería; si tu imagen se entrecorta o se congela, elige un nivel más bajo. La
elección se guarda en este dispositivo para todas las reuniones. Una pantalla compartida siempre tiene margen suficiente para
que el texto se lea bien.

<a id="chat-width"></a>
### Hacer el chat de la reunión más ancho o más estrecho

Arrastra el borde izquierdo del panel del chat (o de Participantes) a la izquierda o a la derecha; doble clic en el borde para
volver al ancho normal. Con el teclado: llega al borde con Tab y usa las flechas izquierda y derecha. El ancho se guarda en este
dispositivo.

<a id="backgrounds"></a>
## Fondo: desenfocar o cambiar el fondo (fondo virtual) en una videollamada

Oculta una habitación desordenada o muestra la imagen de tu empresa detrás de ti. La app te encuentra en la imagen de la
cámara y desenfoca o cambia todo lo que hay detrás. Eso ocurre **en tu propio dispositivo**: los demás solo reciben la
imagen terminada, nunca tu habitación real, y no se sube nada más.

**Desenfocar el fondo o elegir una imagen de fondo, paso a paso:**

1. Antes de unirte: en la pantalla para unirse, toca **Fondo: Ninguno** (debajo de *Con cámara*). En una reunión en curso:
   **⋯ (Más)** en la barra inferior → **Fondo …**. En el teléfono el ⋯ también está en la barra inferior.
2. Ves tu propia cámara con el fondo aplicado. Elige:
   - **Sin fondo**: la imagen normal de tu cámara.
   - **Desenfoque suave** o **Desenfoque fuerte**: tu habitación queda borrosa y tú nítido.
   - Una **foto**: habitaciones y vistas realistas incluidas: *Despacho en casa*, *Sala de estar*, *Biblioteca*,
     *Oficina abierta*, *Sala de juntas*, *Cafetería*, *Ciudad al anochecer* y *Terraza en la playa*.
   - Un fondo **con movimiento** (su propio grupo, cada miniatura marcada **En movimiento**): *Chimenea* (un fuego que
     crepita), *Ventana con lluvia*, *Olas del mar* y *Luces de la ciudad*. Se mueven suavemente detrás de ti y se
     repiten sin saltos.
   - Uno **sencillo** (*Luz suave*, *Océano*, *Luces de noche*, *Estantería*, *Pizarra*), **tus propias** imágenes o las
     **Imágenes del equipo**.
3. Cierra la ventana. La elección se recuerda en este dispositivo y se usa de nuevo en tu próxima reunión: se activa
   *antes* de que alguien te vea. Si no se puede activar, tu cámara empieza apagada y un aviso lo indica.

**Subir tu propia imagen de fondo (una pared con el logo, tu oficina), paso a paso:**

1. Abre **Fondo …** como arriba y toca **Subir tu propia imagen o vídeo**. Elige una foto o imagen (JPG, PNG o WebP; las
   fotos grandes se reducen solas) o un [fondo en movimiento](#moving-backgrounds) (un vídeo MP4 corto o un GIF animado).
2. Miembros del equipo: con **Guardar para todo el equipo** marcado (por defecto), la imagen va a **Imágenes del equipo** y
   todos en tu subcuenta pueden usarla en sus reuniones; ideal para un fondo con tu marca. Desmárcalo para guardar la
   imagen solo en este dispositivo. Las imágenes de los invitados siempre se quedan en su dispositivo.
3. Para quitar una imagen, pasa el ratón por encima (en el teléfono siempre se ve) y toca la papelera. Una imagen del equipo
   la puede eliminar quien la subió o un administrador. Hasta 60 imágenes del equipo y 6 propias por dispositivo.

**Bueno saber**

- Funciona mejor con luz de frente y un fondo tranquilo; el pelo y los movimientos rápidos pueden verse un poco suaves en
  los bordes.
- Necesita un Chrome, Edge, Firefox o Safari actual, también en el teléfono. La primera vez carga un pequeño ayudante
  (unos MB), lo que tarda un momento con una conexión lenta. En un ordenador antiguo el vídeo puede ir algo menos fluido
  con un fondo; entonces elige *Sin fondo*.
- Cambiar a otra cámara en **⋯ → Cámara, micrófono, calidad de vídeo** mantiene tu fondo.

<a id="moving-backgrounds"></a>
### Fondo en movimiento: un vídeo (MP4) o un GIF animado detrás de ti

Un fondo puede moverse: un vídeo corto en bucle (una oficina con árboles que se mueven tras la ventana, una vista de la
ciudad, una animación lenta de tu marca) o un GIF animado se repite detrás de ti, igual que una imagen fija.

**Fondos en movimiento listos para usar:** abre **Fondo …** y mira en **Con movimiento**: *Chimenea*, *Ventana con lluvia*, *Olas del mar* y *Luces de la ciudad*. Cada fondo en movimiento muestra la etiqueta **En movimiento** en su
miniatura (también tus vídeos y los del equipo), así sabes siempre lo que eliges.

**Añadir un fondo en movimiento (fondo de vídeo), paso a paso:**

1. En una reunión: **⋯ (Más)** → **Fondo …** (o **Fondo: Ninguno** en la pantalla para unirse).
2. Toca **Subir tu propia imagen o vídeo** y elige un vídeo corto (**MP4**, también WebM o MOV) o un **GIF animado**, de
   hasta **15 MB**. Lo mejor son 5–10 segundos que se repitan sin cortes; se reproduce sin sonido.
3. Miembros del equipo: deja marcado **Guardar para todo el equipo**: el vídeo va a **Imágenes del equipo** (marcado
   **En movimiento**) y todos en tu subcuenta pueden elegirlo, también en reuniones posteriores. Sin la marca (y para los
   invitados) se usa **solo en esta reunión**, porque un vídeo es demasiado grande para guardarlo en el dispositivo.
4. Se activa enseguida; vuelve a elegirlo cuando quieras en **Imágenes del equipo**. Bórralo con la papelera como una imagen.

Bueno saber: un fondo de vídeo necesita algo más de potencia que una imagen fija; si tu vídeo va a saltos, elige una imagen
fija. Los GIF animados se mueven en Chrome, Edge y Firefox; Safari muestra su primer fotograma.

<a id="host-controls"></a>
## Dirigir la reunión como anfitrión: silenciar, sala de espera, bloquear, sacar

Quien inició la reunión es su **anfitrión** (marcado como *Anfitrión*); el propietario del canal y los administradores también lo son. Los anfitriones controlan a las demás personas de la sala.

**Silenciar a alguien o pedirle que active el micrófono, paso a paso:**

1. Toca **Participantes** en la barra inferior (o el número de personas arriba a la derecha).
2. Toca **⋯** junto a la persona.
3. Elige **Silenciar**, **Pedir que active el micrófono**, **Apagar la cámara**, **Bajar la mano** o **Sacar de la reunión**.

- **Silenciar a todos:** el botón arriba en la lista de participantes silencia a todos los demás a la vez (útil para una presentación).
- **Activar el micrófono de alguien:** por privacidad ninguna app puede encender el micrófono de otra persona. **Pedir que active el micrófono** le muestra un aviso con el botón **Encender micrófono**: decide ella. Lo mismo con la cámara: el anfitrión puede apagarla, nunca encenderla.
- **Sacar de la reunión:** la persona sale de la sala al momento y no puede volver a esta reunión (miembros del equipo por su cuenta, invitados por su nombre). Para asegurarte de que nadie más entre, bloquea también la reunión o desactiva el enlace de invitado.
- **Sala de espera para invitados** (interruptor en la lista de participantes): los invitados que abren el enlace esperan hasta que un anfitrión los deja entrar. Oyes un sonido corto y ves *«Ana quiere entrar»* encima de los vídeos con **Dejar entrar** y **Rechazar**; la lista de participantes muestra a todos los que esperan. Al desactivar la sala de espera entran todos los que esperan. Los miembros del equipo nunca esperan.
- **Bloquear la reunión** (interruptor en la lista de participantes): nadie nuevo puede entrar, ni siquiera con el enlace, hasta que la desbloquees. Los anfitriones sí pueden entrar.

Quien fue silenciado, tuvo la cámara apagada o la mano bajada ve un aviso corto con quién lo hizo.

<a id="recording"></a>
## Grabar una reunión: grabación de vídeo, transcripción y notas de reunión con IA (resumen, tareas)

Un anfitrión puede **grabar** una videollamada. Después el equipo recibe el **vídeo**, una **transcripción** (lo que se dijo, con marcas de tiempo) y **notas de reunión con IA**: un **resumen** breve, las **decisiones** y las **tareas** (quién hace qué). Se publican en la conversación de la reunión, así que todos los que leen el chat las encuentran, también con la búsqueda del chat de equipo.

**Empezar a grabar, paso a paso:**

1. Únete a la reunión (tienes que ser anfitrión: quien la inició, el propietario del canal o un administrador).
2. Toca **⋯ (Más)** en la barra inferior → **Grabar**.
3. Elige el **Tipo de reunión** (llamada de ventas, entrevista de trabajo, reunión interna del equipo… – ver [Tipos de reunión](#meeting-types)) y toca **Grabar**. El tipo que elegiste la última vez ya viene seleccionado. Arriba aparece para todos un aviso rojo **GRAB** con el tiempo, y todos ven *"… está grabando la reunión"*.
4. Para terminar: **⋯ (Más)** → **Detener grabación**. Salir de la reunión o **Terminar para todos** también la detiene.

**Después:** en el chat aparece enseguida un mensaje *"Grabación: …"*; a los pocos minutos se convierte en las **notas de la reunión** (resumen, decisiones, tareas). Quien grabó llega directamente a la página de la grabación al terminar la reunión ([Después de la reunión](#after-the-meeting)); los demás pueden tocar **Grabación y transcripción** debajo del mensaje o abrirla más tarde desde la [pestaña Grabaciones](#recordings-tab). La página de la grabación:

- **Ver** el vídeo en el navegador o **Descargar vídeo**.
- Leer la **transcripción**; toca una marca de tiempo (p. ej. *12:30*) para saltar a ese punto del vídeo.
- **Descargar transcripción** (un archivo de texto con las notas y la transcripción) o **Copiar notas** para pegarlas en un correo o una tarea.
- **Cambiar el tipo de reunión y reescribir el resumen** (ver más abajo).
- **Eliminar** borra para siempre el vídeo, la transcripción y las notas (quien la grabó, el propietario del canal o un administrador).

**Conviene saber:**

- **Todos lo saben.** Todos en la sala ven el aviso rojo. Quien entra más tarde ve *"Esta reunión se está grabando"* en la pantalla de acceso (también los invitados) antes de unirse.
- **Qué se graba:** la cámara de cada persona (o su nombre y foto de perfil si la cámara está apagada), una pantalla compartida en grande con las personas al lado, y el sonido de todos. La grabación se hace en el navegador del anfitrión: deja esa pestaña abierta mientras grabas (el navegador avisa antes de cerrarla).
- **La transcripción y el resumen necesitan IA:** la transcripción usa una conexión de IA que tenga marcada **Transcripción** (**Configuración → Proveedores de IA (BYOK)**, o **Agencia → Proveedores de IA** para todas las subcuentas). Google Gemini es una buena opción económica: una conexión de Gemini trae Transcripción marcada de serie, así que si ya usas Gemini no hay nada que configurar. Para comprobarlo, abre la conexión y busca la marca **Transcripción**. El resumen usa el asistente de IA. Sin esa conexión el vídeo se guarda igualmente y la página indica qué falta; después de añadirla, toca **Reintentar** en la página de la grabación.
- **Límites:** una grabación se detiene sola a las 3 horas. No puede empezar si el almacenamiento del servidor está casi lleno. Los vídeos se guardan 90 días (el propietario del servidor puede cambiarlo); la transcripción y las notas se quedan.
- Grabar funciona en Chrome, Edge, Firefox y Safari en un ordenador. En el móvil puedes unirte a reuniones grabadas y leer las notas; para empezar a grabar, mejor un ordenador.
- Pide permiso antes de grabar: en muchos lugares todos los participantes deben aceptar la grabación.

<a id="after-the-meeting"></a>
## Cuando termina la reunión: la grabación se abre para ti, un agradecimiento para los demás

Qué pasa cuando termina una reunión (o cuando la abandonas) depende de si la grabaste:

- **Tú grabaste la reunión:** cuando la reunión termina (o la abandonas), llegas enseguida a la **página de la grabación**. Muestra *"La grabación sigue en curso o se está guardando …"* y luego *procesando*: la transcripción y el resumen de IA se escriben ahí mientras esperas (unos minutos en una reunión larga). No hace falta volver al chat. **Volver** te lleva a la conversación.
- **Todos los demás** (miembros del equipo e invitados) ven **"¡Gracias por participar!"** con el título de la reunión. Si se grabó, lo indica y ofrece **Abrir grabación**: el vídeo, la transcripción y el resumen están ahí (y en el chat) unos minutos después. Los invitados pueden cerrar la ventana.
- **Te fuiste antes y la reunión sigue:** la misma pantalla de agradecimiento, con **Volver a unirse**.

<a id="recordings-tab"></a>
<a id="meetings-tab"></a>
## Pestaña Grabaciones: volver a ver reuniones pasadas grabadas, leer la transcripción y el resumen

Todas tus **reuniones grabadas** están en una lista, como una biblioteca de tus llamadas grabadas. Abre una para **volver a ver la grabación**, **leer la transcripción** y **leer el resumen**. Solo aparecen las reuniones que se grabaron (una tarjeta por grabación); los chats y las llamadas sin grabar siguen en Chats.

**Dónde:** **Chat de equipo** → **Grabaciones**, arriba del todo en la lista de la izquierda (encima de Chats y Canales). En el móvil: barra inferior → **Más** → **Chat de equipo** → **Grabaciones**. Enlace directo: `/app/team-chat/recordings`. (Antes se llamaba *Reuniones*; el enlace antiguo sigue funcionando.)

**Paso a paso:**

1. Abre el **Chat de equipo** y toca **Grabaciones** (arriba a la izquierda).
2. Ves tus grabaciones, las más recientes primero: título, fecha y hora, duración, la conversación a la que pertenecen y quién grabó, el **tipo** de reunión (p. ej. *Llamada de ventas*) y las primeras líneas del resumen. Una grabación que aún se está procesando lo indica.
3. Toca una para abrir su página: vídeo, resumen (con las secciones propias del tipo), decisiones, tareas y la transcripción con marcas de tiempo. **Volver a las grabaciones** te lleva de vuelta a la lista.

**Encontrar una grabación:**

- **Buscar** encuentra palabras en los títulos **y dentro de las transcripciones y los resúmenes**; p. ej. escribe *precio* para encontrar todas las llamadas donde se habló de precios.
- **Todos los tipos** filtra por tipo de reunión, p. ej. solo **Llamada de ventas** o **Entrevista de trabajo**.

¿Aún no hay grabaciones? Graba una reunión: en la reunión **⋯ (Más) → Grabar** ([Grabar una reunión](#recording)).

Ves las grabaciones de todas las conversaciones que puedes leer: canales públicos y privados en los que estás y tus mensajes directos. Una reunión en un canal privado o un mensaje directo sigue siendo privada para sus miembros.

<a id="ask-the-assistant"></a>
## Pregunta al asistente de IA por tus reuniones (buscar en todas las grabaciones)

El **asistente de IA** puede responder preguntas sobre lo que se dijo en tus reuniones grabadas, en todas ellas, aunque sean cientos. Busca en las transcripciones y los resúmenes, lee las reuniones que importan y responde con enlaces a las grabaciones que usó, para que puedas comprobarlo.

**Cómo:**

1. Abre el asistente (la bola luminosa abajo a la derecha, o **Asistente** en el menú; en el móvil: barra inferior → **Más** → **Asistente**).
2. Haz tu pregunta con palabras normales, por ejemplo:
   - *"¿Qué dijo Acme sobre el precio en nuestras llamadas?"*
   - *"Enumera las objeciones de todas las llamadas de ventas desde octubre."*
   - *"¿Qué le prometí a Dana en nuestras últimas tres reuniones?"*
   - *"¿Qué tareas salieron de las reuniones de equipo de este mes?"*
   - *"Resume la entrevista de trabajo con la candidata de marketing."*
3. La respuesta nombra cada reunión (título y fecha) con un enlace: tócalo para abrir la grabación, ver el momento y leer la transcripción completa.

**Conviene saber:**

- **Solo las reuniones que puedes ver:** el asistente busca en las grabaciones de las conversaciones que puedes leer (canales públicos, canales privados en los que estás y tus propios mensajes directos), igual que la [pestaña Grabaciones](#recordings-tab). Nadie encuentra una reunión privada a través del asistente.
- **Consejos para mejores respuestas:** menciona un nombre, una empresa, un tema o un periodo ("desde octubre", "la semana pasada"), o el tipo de reunión ("llamadas de ventas", "entrevistas"). El asistente encuentra palabras que se dijeron de verdad, así que nombrar al cliente o el tema ayuda más que una pregunta vaga.
- Solo cuentan las grabaciones terminadas con transcripción; una reunión que no se grabó no tiene nada que buscar.
- Usa tu conexión de IA como cualquier pregunta al asistente; las preguntas sobre muchas reuniones tardan un poco más y usan más tokens de IA.

<a id="meeting-types"></a>
## Tipos de reunión: el resumen adecuado para una llamada de ventas, una entrevista o una reunión de equipo

El resumen de IA puede escribirse para el **tipo de reunión** que fue. Además del resumen, las decisiones y las tareas, cada tipo añade sus propias secciones:

| Tipo | El resumen también incluye |
| --- | --- |
| General | – (solo resumen, decisiones y tareas) |
| Reunión interna del equipo | Novedades · Bloqueos y riesgos |
| Reunión individual | Logros · Retos · Comentarios dados · Objetivos y desarrollo |
| Stand-up | Hecho desde la última vez · Lo siguiente · Bloqueos |
| Llamada de ventas | Necesidades y problemas · Objeciones y dudas · Presupuesto y plazos · Quién decide · Próximos pasos · Perspectiva de la venta |
| Reunión con cliente | Opinión del cliente · Peticiones y cambios · Riesgos para la relación · Próximos pasos |
| Entrevista de trabajo | Trayectoria y experiencia · Puntos fuertes · Dudas · Preguntas del candidato · Recomendación |
| Inicio de proyecto | Objetivos · Alcance · Roles y responsables · Plazos e hitos · Riesgos y preguntas abiertas |
| Lluvia de ideas | Ideas · Favoritas · Preguntas abiertas |
| Formación o taller | Lecciones clave · Ejemplos y consejos · Preguntas planteadas · Materiales y seguimiento |
| Llamada de soporte | El problema · Pasos probados · Solución · Seguimiento |
| Consejo o inversores | Lo más destacado · Cifras clave · Retos · Peticiones · Opinión del consejo |

**Elige el tipo al empezar a grabar:** **⋯ (Más)** → **Grabar** → **Tipo de reunión** → **Grabar**. La siguiente grabación empieza con el mismo tipo seleccionado.

**Cambiarlo después (reescribir el resumen):**

1. Abre la grabación (Chat de equipo → **Grabaciones** → la grabación, o **Grabación y transcripción** debajo de las notas en el chat).
2. En **Tipo de reunión**, elige otro tipo; la línea de al lado dice en qué se centra ese resumen.
3. Toca **Reescribir resumen**. La transcripción se queda como está; solo se vuelve a escribir el resumen (tarda entre unos segundos y un minuto). El mensaje con las notas en el chat también se actualiza.

Pueden reescribirlo quien grabó la reunión, el propietario del canal o un administrador, y necesita el asistente de IA (**Configuración → Proveedores de IA**). Si una grabación tiene transcripción pero aún no tiene resumen, en el mismo sitio aparece **Escribir resumen**. Las secciones de las que no se habló se omiten y no se inventa nada: todo sale de la transcripción. Una reunión muy corta recibe un resumen corto.

<a id="summary-failed"></a>
**"No se pudo escribir el resumen: …"**: la transcripción está guardada; solo falló el resumen de IA. El mensaje indica el motivo que dio el servicio de IA (por ejemplo, tiempo agotado, cuota agotada o una clave incorrecta). Toca **Escribir resumen** para intentarlo de nuevo; la app ya lo intenta dos veces sola. Si sigue fallando, revisa la conexión del asistente de IA en **Configuración → Proveedores de IA**; el registro de uso de IA muestra cada intento. *"El asistente de IA no está configurado"* significa que no hay ninguna conexión de IA para resúmenes.

## Programar una reunión

Programa una videollamada para más tarde – con tu equipo o con clientes sin cuenta – y todos reciben la hora, la agenda, un recordatorio y el enlace (un correo de invitación diseñado, con imagen, un botón grande **Unirse a la reunión** y un archivo de calendario).

1. Abre la conversación en **Chat del equipo** (en el móvil: **Más** → **Chat del equipo** → el canal o la persona).
2. Toca **Reunión** → **Programar para más tarde**.
3. Rellena el título, el día, la hora y la duración. Para invitar a clientes o socios, escribe sus correos (separados por comas).
4. **Agenda (opcional):** escribe la agenda de la reunión, un punto por línea (por ejemplo *Bienvenida y objetivos*, *Estado del proyecto*, *Próximos pasos*). Aparece como lista numerada en el correo de invitación, en la tarjeta del chat y en el evento del calendario.
5. **Vista previa del e-mail:** muestra exactamente la invitación que recibirán tus invitados: a quién va, el asunto y el propio correo (el logo o el nombre de tu empresa, la imagen de cabecera, la hora, la agenda y el botón para unirse). **Volver a editar** te devuelve al formulario.
6. Toca **Programar e invitar** (solo **Programar** si nadie está invitado por correo).

**Qué pasa después:**

- En la conversación aparece una tarjeta con la fecha, la hora y la agenda, con **Calendario** (la añade a Google, Outlook o Apple), **Unirse** y, para ti, **Cancelar reunión**.
- Los invitados reciben el correo de invitación diseñado con el enlace (se abre en el navegador, sin cuenta ni app), la agenda y un archivo de calendario. El correo muestra el logo de tu empresa (de **Ajustes → Mi cuenta**) o, si no hay, el nombre de tu empresa.
- Todos en la conversación reciben un recordatorio en la campana y en el móvil 10 minutos antes.
- Puedes entrar antes: la reunión se abre cuando entra la primera persona. **Reunión → Empezar ahora** en los 10 minutos previos entra en la reunión programada en lugar de crear otra.
- **Cancelar reunión** en la tarjeta la anula; los invitados reciben un correo de cancelación. Una reunión programada a la que nadie entra termina sola media hora después de su fin previsto y muestra *No se celebró*.

Las horas se introducen en la zona horaria de tu dispositivo; los correos las muestran en la zona horaria de la subcuenta. Hasta 20 invitados por correo y hasta un año de antelación.

Los correos de invitación solo salen cuando el **envío de correo está configurado** para la subcuenta ([configurar el envío de correo, paso a paso](channels.md#email-setup)). Una reunión programada en un mensaje directo o en un canal de toda la agencia usa el envío de correo de la subcuenta en la que estás trabajando (arriba en el menú izquierdo). Si no lo está, la reunión se programa igual, pero la app avisa de que *las invitaciones no se enviaron*: envía tú el enlace para invitados (**⋯ → Invitar a invitados …** en la reunión).

## Notificaciones

| Dónde | Cuándo |
| --- | --- |
| En la app | en vivo a través del flujo: mensajes nuevos, contadores de no leídos, escritura ("Anna está escribiendo …"), quién está en línea |
| Web push (tipo `chat`, se cambia en *Configuración → Mi cuenta*) | mensajes directos y grupos: cada mensaje; canales: cuando te **@mencionan** o alguien responde en un hilo en el que participaste, o cada mensaje si elegiste *Todos los mensajes* para ese canal. Nunca para canales silenciados, nunca para tus propios mensajes, **nunca mientras estás mirando el chat** (una pestaña en primer plano cuenta durante 45 segundos desde su última señal) |
| App de Android (tipo de evento del feed `chat`, categoría *Chat del equipo*) | las mismas personas y reglas; al tocar se abre el canal |

Los mensajes push llevan una vista previa corta del texto (160 caracteres); se omite a las personas que han perdido el acceso entretanto.

<a id="slack-copy-optional"></a>
## Copia en Slack (opcional)

*Configuración del canal → "Reflejar además los mensajes nuevos en Slack"* (visible cuando el puente con Slack de la
subcuenta está configurado y activado; funciona con el token del bot y con un webhook entrante). Cada mensaje nuevo
de ese canal se publica en el **único canal de Slack que usa el puente**, como "*Nombre* en #canal: texto": texto
plano, 160 caracteres de vista previa, sin archivos. Es **unidireccional**: las respuestas de Slack no vuelven, y los
canales de toda la agencia no se pueden reflejar. Los canales privados los puede reflejar su propietario: piénsalo
antes de hacerlo, porque los miembros de Slack los leerán.

<a id="retention"></a>
## Retención

*Chat del equipo → + → Configuración del chat* (necesita el derecho *Configuración*): conserva los mensajes **sin
límite** (por defecto) o elimina todo lo que tenga más de **30, 90, 180 o 365 días**, con sus archivos; los mensajes
fijados se conservan; un hilo se elimina junto con su primer mensaje. Los administradores de la agencia establecen el
valor de los canales de toda la agencia por separado. La limpieza se ejecuta cada 30 minutos en el tick en segundo
plano y no escribe líneas de auditoría por mensaje (el propio ajuste sí queda auditado). Eliminar un canal borra para
siempre sus mensajes y archivos.

<a id="realtime-and-self-hosting"></a>
## Tiempo real y alojamiento propio

* Un proceso de NeatoOS sirve los flujos (un hub en memoria); un reinicio hace que los navegadores se reconecten
  solos (reintento de `EventSource` de 3 s) y el chat recarga lo que se perdió. Capacidad: 600 flujos abiertos, 8 por
  persona; un servidor lleno responde 503 (la pestaña lo reintenta cuando se mira de nuevo, sin reconectar cada 3 s);
  un latido cada 20 s evita que los proxies cierren flujos inactivos y descarta los muertos.
* **Proxy inverso:** el flujo no debe almacenarse en búfer. NeatoOS envía `X-Accel-Buffering: no` y
  `Cache-Control: no-transform`; con nginx, configura también `proxy_read_timeout` con generosidad (el latido es de
  20 s) y nunca actives el búfer de respuestas para `/api/team-chat/stream`. Si el
  flujo está bloqueado, el chat sigue funcionando (los mensajes aparecen tras enviar o recargar), pero no en vivo.
* Los archivos se guardan en `data/teamchat-files` (nombres aleatorios, servidos solo a través de la ruta autenticada
  con `nosniff` y una política de seguridad de contenido restringida); la copia de seguridad cubre la carpeta. El modo
  demo la vacía al restablecerse.
* **Límite de frecuencia:** 20 mensajes por persona cada 10 segundos; mensajes de hasta 8000 caracteres.
* **La búsqueda** es SQLite FTS5 con alternativa `LIKE`, unida con la tabla de mensajes para que siempre se apliquen
  las reglas de subcuenta y acceso.
* Privacidad: los mensajes no se envían a ningún sitio salvo la copia opcional en Slack, las vistas previas push (a
  través de los servicios push del navegador, solo texto) y el agente si alguien escribe `/agent`. Forman parte de tus
  propias copias de seguridad (base de datos y `data/teamchat-files`);
  los mensajes directos y los canales privados no son visibles para los administradores de la agencia en la app.

<a id="mcp-api-and-mobile"></a>
## MCP, API y móvil

* MCP: `ghl_chat_post` y `ghl_chat_history`: **solo canales públicos de una subcuenta**; las claves y las conexiones
  MCP nunca ven canales privados ni mensajes directos. Las publicaciones aparecen como un bot ("App de IA").
* MCP para reuniones grabadas: `ghl_meeting_search` (palabras `q` –cuenta cualquier palabra, primero los mejores
  resultados–, `kind`, `from`, `to`, `limit`, `offset`; devuelve las notas y los fragmentos de la transcripción con marcas de
  tiempo) y `ghl_meeting_get` (`id`, `transcript_offset`: la transcripción completa en partes de 30 000 caracteres). REST:
  `GET /api/team-chat/recording-search`. En la app, el asistente actúa como la persona que pregunta
  ([Pregunta al asistente](#ask-the-assistant)); una clave solo ve canales públicos.
* Móvil (token de dispositivo): `/api/mobile/chat/…` para la lista de canales, los mensajes, publicar y leer.
* Lista completa: [api.md → Wiki y Chat del equipo](api.md#wiki--team-chat).
