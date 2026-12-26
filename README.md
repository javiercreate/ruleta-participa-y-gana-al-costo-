# Ruleta «Participa y gana» — Contreras Alcosto Minimarket

Ruleta promocional móvil. El cliente escanea el QR del cajero, se registra con nombre y teléfono,
gira dos veces y ve si ganó un premio. Todos los participantes quedan guardados para el gran sorteo.
El dueño administra premios, probabilidades, topes diarios y participantes desde un panel con clave.

- **Cliente:** `/`
- **Administrador:** `/admin`
- **Tecnología:** sitio estático + Functions de Cloudflare Pages + base de datos D1 (SQLite).
- **Publicada en:** https://ruleta-participa-y-gana-al-costo.pages.dev (cada push a `main` publica solo).

## 1. Correr en local

Requisitos: Node 20 o superior y npm.

```bash
npm install
cp .dev.vars.example .dev.vars   # escribe tu clave de administrador en ADMIN_PASSWORD
npm run dev
```

- Cliente en la computadora: `http://localhost:8788/`
- Panel: `http://localhost:8788/admin`
- En esta carpeta ya existe un `.dev.vars` local con la clave `alcosto-local-2026` (no se sube al repositorio).
- Para abrirla en tu teléfono, conecta el teléfono a la misma red Wi‑Fi y usa la dirección de red que
  muestra Wrangler al arrancar, por ejemplo `http://192.168.100.4:8788/` (o abre el panel desde esa
  misma dirección para generar el QR con esa URL).
- La base de datos local se crea sola en el primer uso, con los premios iniciales.
- Para borrar los datos de prueba: detén el servidor y elimina la carpeta `.wrangler/state`.

Prueba rápida del dueño: en `/admin` entra con la clave, edita un premio, revisa «Participantes»
(editar, reiniciar giros o eliminar a una persona), descarga el CSV y mira el «Código QR».

## 2. Reglas implementadas

- **Registro antes de girar:** nombre y teléfono (sin cédula). El teléfono se normaliza a solo dígitos.
- **Conteo de giros en el servidor:** el servidor cuenta los giros por teléfono y por día
  (hora de Venezuela, `America/Caracas`). No depende del navegador ni del caché.
- **Giros:** 2 base por día (por escaneo); «Una ronda más» suma como máximo 1 giro extra y solo se
  puede ganar una vez al día. El total por teléfono y por día nunca pasa de 3 (giros base + 1 ronda).
  En **Ajustes** se editan los giros base y el máximo diario (solo puede ser igual a los giros base
  o 1 más).
- **Premios iniciales:** «3 tickets para la rifa del jueves» (ticket), «Una ronda más» (giro extra),
  «Un kilo de arroz» (producto), «Un refresco» (producto) y «Sigue participando».
- **Regla fija 5/100:** en cualquier grupo de 100 jugadas seguidas salen como máximo 5 premios de
  producto. Si se agota, el peso del producto pasa a «Sigue participando».
- **Topes diarios:** cada premio puede tener tope por día (por defecto 2 por producto). Al llegar al
  tope, su probabilidad pasa a «Sigue participando».
- **Equilibrio por persona:** si alguien jugó en días anteriores y no ganó nada, su probabilidad de
  ticket o ronda extra sube un poco (hasta +45 % según los días seguidos sin ganar). Si ya ganó un
  producto, su probabilidad de producto baja a la mitad durante 7 días.
- **Acciones por participante:** en **Participantes**, cada fila permite editar nombre y teléfono,
  reiniciar los giros de hoy (vuelve a tener sus giros base; los premios ya ganados quedan en el
  historial) o eliminar a esa persona con confirmación (borra su registro, sus giros y sus premios)
  sin tocar a los demás. No se permite un teléfono que ya use otro participante.
- **Fin:** al agotar los giros la ruleta queda bloqueada; al día siguiente el mismo teléfono vuelve a
  tener sus 2 giros. Volver a escanear el QR el mismo día no da giros nuevos.
- **Datos y seguridad:** todo el acceso a datos pasa por las Functions. Las sesiones usan cookies
  firmadas (HMAC), `HttpOnly` y `SameSite=Lax`; el panel exige clave y las APIs de administrador
  responden 401 sin sesión. No hay lectura ni escritura pública de la base.

## 3. Subir el código al repositorio

El remoto ya está configurado en este proyecto: `origin` →
`https://github.com/javiercreate/ruleta-participa-y-gana-al-costo-.git`.

```bash
git push -u origin main
```

(Si clonas en otra máquina: `git clone https://github.com/javiercreate/ruleta-participa-y-gana-al-costo-.git`.)

## 4. Publicación en Cloudflare Pages

La publicación ya está configurada: el proyecto de Pages está conectado al repositorio y cada push a
`main` crea un deployment nuevo en https://ruleta-participa-y-gana-al-costo.pages.dev.

Configuración de referencia (ya aplicada):

1. La base D1 `ruleta-alcosto` está creada y su `database_id` está en `wrangler.toml`.
   Para aplicar el esquema a la base remota: `npm run db:remote` (la app también crea las tablas y
   los premios iniciales sola en el primer arranque).
2. Proyecto de Pages conectado a Git: marco de trabajo *None*, directorio de salida `public`
   (también está en `wrangler.toml`), sin comando de compilación.
3. Binding D1 `DB` → base `ruleta-alcosto` en **Settings → Bindings**.
4. Secreto `ADMIN_PASSWORD` en **Settings → Variables and Secrets** (opcional: `SESSION_SECRET`).
   Sin `ADMIN_PASSWORD` la app muestra un aviso de configuración y no permite jugar ni entrar al panel.
5. Abre https://ruleta-participa-y-gana-al-costo.pages.dev/admin, entra con la clave y genera el
   **Código QR** desde esa dirección pública. Imprímelo o muéstralo en el mostrador.

Alternativa sin Git: `npm run deploy` (sube `public` y `functions` con Wrangler).

## 5. Pendientes y datos por confirmar

- **Logo:** se usa el logo circular entregado por el negocio (`public/imagenes/icon-192.png`) en el
  centro de la ruleta. El encabezado mantiene la marca tipográfica «Alcosto» con la letra A en verde.
  El banner (`logo-banner.jpg.png`) está guardado sin usar.
- **Nombre del sorteo:** «gran sorteo del jueves» es editable en **Ajustes**; confírmalo.
- **«3 tickets para la rifa del jueves»:** se tomó como un premio que entrega 3 tickets. Si son tres
  premios separados o un solo ticket, se cambia el nombre/peso desde **Premios**.
- **Topes diarios iniciales:** 2 por producto (arroz y refresco) y regla fija de 5 por cada 100
  jugadas. Los topes son editables; la regla 5/100 es fija.
- **Zona horaria:** `America/Caracas` para el corte diario.
- **Datos que no se usaron:** no se inventaron teléfonos, precios, horarios ni direcciones del negocio.
- **Texto legal / tratamiento de datos:** falta que el negocio defina si quiere un aviso de privacidad.
- **Verificación del cliente:** la identidad es el teléfono (sin SMS). Alguien que conozca el teléfono
  de otra persona podría gastar sus giros; el panel no muestra claves ni probabilidades al público.
- **Aviso de premios:** la pantalla de premio muestra el texto para el cajero; no hay una pantalla
  aparte de confirmación en el celular del cajero.

## Estructura

```
public/            Sitio estático (index.html, admin/index.html, app.js, admin.js, styles.css)
public/vendor/     qrcode.js (qrcode-generator 2.0.4, MIT, Kazuhiko Arase)
functions/api/     Functions: register, state, prizes, spin y admin/*
lib/core.js        Reglas del juego, sesiones y acceso a D1
schema.sql         Esquema de referencia (la app lo crea sola)
wrangler.toml      Configuración de Cloudflare Pages + binding D1
.dev.vars.example  Ejemplo de variables locales (copia a .dev.vars)
```
