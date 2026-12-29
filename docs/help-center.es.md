# Centro de ayuda – busca en todas las guías dentro de la app

[English](help-center.md) · **Español**

El **Centro de ayuda** es la base de conocimientos de la app: todas las guías de cada parte de NeatoOS, agrupadas por tema y con buscador, dentro de la propia app. Úsalo siempre que te preguntes «¿cómo hago …?» o «¿dónde encuentro …?», por ejemplo *programar una reunión*, *configurar el envío de correo*, *importar contactos* o *crear una factura*.

## Abrir el Centro de ayuda

- **Menú izquierdo:** **Centro de ayuda** (abajo, encima de Academia).
- **Desde cualquier página:** el **?** arriba a la derecha → **Centro de ayuda**.
- **En el móvil:** barra inferior → **Más** → **Centro de ayuda**.

## Buscar una respuesta

1. Escribe una pregunta o unas palabras en el buscador grande: *videollamada*, *agenda de la reunión*, *conectar Instagram*.
2. Los resultados muestran las secciones que mejor encajan de todas las guías, con el tema, la guía y las palabras alrededor de la coincidencia.
3. Toca un resultado: la guía se abre justo en esa sección. **← Centro de ayuda** arriba te devuelve.

Las búsquedas populares están debajo del buscador: toca una para probarla. La dirección guarda tu búsqueda (`/app/help?q=…`), así puedes enviar a un compañero un enlace a las respuestas.

## Explorar por tema

Sin búsqueda, el Centro de ayuda muestra los temas: **Primeros pasos**, **Asistente de IA y agentes**, **Chat del equipo y reuniones**, **Mensajes y canales**, **Contactos, ventas y citas**, **Marketing y sitios web**, **Facturas y pagos** y **Atención al cliente y cursos**. Cada tarjeta muestra sus guías; **Mostrar las …** abre el resto. Los administradores de la agencia ven además **Agencia y configuración** (vender subcuentas, inicio de sesión, integraciones, apariencia y copias de seguridad).

## Otras formas de obtener ayuda

- **Preguntar al asistente de IA:** el punto luminoso abajo a la derecha (o **Preguntar al asistente** en el Centro de ayuda). Responde a partir de las mismas guías y ve en qué página estás.
- **Recorridos guiados:** el **?** de cualquier página → un recorrido de esa página, o **Academia** para todos. La app resalta cada botón y te dice qué hacer.
- **Manual:** Academia → **Manual**: todo en un documento para leer o imprimir.
- **Línea «Empieza aquí» en cada página:** un consejo corto bajo el título dice qué hacer primero ([detalles](navigation.es.md#start-here)). ¿Ocultaste alguno con **×**? **Volver a mostrar los consejos**, arriba a la derecha del Centro de ayuda, los recupera todos.

## Para agencias: tus clientes también lo tienen

Cada acceso de subcuenta (un cliente al que vendiste una subcuenta) tiene el mismo Centro de ayuda, en su idioma (inglés, español o alemán), sin los temas de la agencia. Solo ven las guías para usar la app; las guías de configuración de la agencia se quedan contigo.

El Centro de ayuda se crea a partir de las guías de `docs/`: cada función nueva actualiza su guía, así el Centro de ayuda y el asistente siempre la conocen.

API (para desarrolladores): `GET /api/help/center?lang=es` lista los temas y las guías, `GET /api/help/search?q=…&lang=es` devuelve las mejores secciones. Servidor: `server/services/help-center.ts` y `server/modules/academy.ts`; página: `web/src/pages/HelpCenter.tsx`.
