/* Cliente de la ruleta: registro, dos giros, resultado y fin. */
(function () {
  'use strict';

  const COLORES_RUEDA = [
    { fondo: '#1f8f3a', texto: '#ffffff' },
    { fondo: '#f4ead5', texto: '#101010' },
    { fondo: '#101010', texto: '#ffffff' },
    { fondo: '#ffffff', texto: '#101010' },
  ];

  const NEGRO = '#101010';
  const VERDE = '#1f8f3a';
  const BLANCO = '#ffffff';
  const CREMA = '#f4ead5';

  const $ = (sel) => document.querySelector(sel);

  const state = {
    config: { negocio_nombre: 'Contreras Alcosto Minimarket', sorteo_texto: 'gran sorteo del jueves' },
    premios: [],
    giros: { usados: 0, total_hoy: 2, disponibles: 0, base: 2, max: 3 },
    girando: false,
    premioActual: null,
  };

  /* ---------------------------------------------------------------- */
  /* Utilidades                                                       */
  /* ---------------------------------------------------------------- */

  async function api(url, options = {}) {
    const opts = { method: options.method || 'GET', credentials: 'same-origin', headers: {} };
    if (options.body !== undefined) {
      opts.headers['content-type'] = 'application/json';
      opts.body = JSON.stringify(options.body);
    }
    let res;
    try {
      res = await fetch(url, opts);
    } catch {
      const err = new Error('No hay conexión con el servidor. Revisa tu internet e intenta de nuevo.');
      err.code = 'sin_conexion';
      throw err;
    }
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const err = new Error((data && data.mensaje) || 'Ocurrió un error. Intenta de nuevo.');
      err.code = data && data.error;
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function capitalize(str) {
    const s = String(str || '');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function aplicarTextos() {
    const cfg = state.config;
    document.querySelectorAll('.js-negocio').forEach((el) => {
      el.textContent = cfg.negocio_nombre;
    });
    document.querySelectorAll('.js-sorteo').forEach((el) => {
      el.textContent = cfg.sorteo_texto;
    });
    const baseEl = $('#texto-giros-base');
    if (baseEl) baseEl.textContent = String(state.giros.base || 2);
  }

  function mostrarPantalla(nombre) {
    document.querySelectorAll('.pantalla').forEach((p) => p.classList.remove('activa'));
    const el = $('#pantalla-' + nombre);
    if (el) el.classList.add('activa');
    window.scrollTo(0, 0);
  }

  function mostrarError(el, mensaje) {
    if (!el) return;
    if (!mensaje) {
      el.hidden = true;
      el.textContent = '';
      return;
    }
    el.textContent = mensaje;
    el.hidden = false;
  }

  /* ---------------------------------------------------------------- */
  /* Ruleta en canvas                                                 */
  /* ---------------------------------------------------------------- */

  class Ruleta {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.premios = [];
      this.rotacion = -0.35;
      this.size = 320;
      this.animando = false;
      window.addEventListener('resize', () => {
        if (this.canvas.offsetParent !== null) {
          this.ajustarTamano();
          this.dibujar();
        }
      });
    }

    setPremios(premios) {
      this.premios = Array.isArray(premios) ? premios.slice() : [];
      this.dibujar();
    }

    ajustarTamano() {
      const rect = this.canvas.getBoundingClientRect();
      const cssSize = Math.max(180, Math.round(Math.min(rect.width || 320, rect.height || 320)));
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      this.size = cssSize;
      this.canvas.width = Math.round(cssSize * dpr);
      this.canvas.height = Math.round(cssSize * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    colorSlice(i, n) {
      let idx = i % COLORES_RUEDA.length;
      // Evita que el último segmento quede del mismo color que el primero.
      if (n > 1 && i === n - 1 && idx === 0) idx = 1;
      return COLORES_RUEDA[idx];
    }

    envolverTexto(texto, maxChars, maxLineas) {
      const palabras = String(texto || '').split(/\s+/).filter(Boolean);
      const lineas = [];
      let actual = '';
      for (const palabra of palabras) {
        const candidata = actual ? actual + ' ' + palabra : palabra;
        if (candidata.length <= maxChars || !actual) {
          actual = candidata.length <= maxChars ? candidata : candidata.slice(0, maxChars - 1) + '…';
        } else {
          lineas.push(actual);
          actual = palabra;
        }
        if (lineas.length === maxLineas) break;
      }
      if (actual && lineas.length < maxLineas) lineas.push(actual);
      if (lineas.length === maxLineas && palabras.join(' ').length > lineas.join(' ').length) {
        const ult = lineas[maxLineas - 1];
        lineas[maxLineas - 1] = ult.length > maxChars - 1 ? ult.slice(0, maxChars - 1) + '…' : ult + '…';
      }
      return lineas;
    }

    dibujar() {
      const ctx = this.ctx;
      const size = this.size;
      const n = this.premios.length;
      const cx = size / 2;
      const cy = size / 2;
      const R = size / 2;

      ctx.clearRect(0, 0, size, size);

      // Fondo (por si la lista está vacía).
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fillStyle = CREMA;
      ctx.fill();
      ctx.restore();

      if (!n) return;

      const seg = (Math.PI * 2) / n;
      for (let i = 0; i < n; i++) {
        const inicio = i * seg + this.rotacion;
        const fin = inicio + seg;
        const color = this.colorSlice(i, n);

        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, R, inicio, fin);
        ctx.closePath();
        ctx.fillStyle = color.fondo;
        ctx.fill();
        if (n > 1) {
          ctx.lineWidth = Math.max(2, size * 0.006);
          ctx.strokeStyle = NEGRO;
          ctx.stroke();
        }

        // Texto radial dentro del segmento.
        const premio = this.premios[i];
        const nombre = String(premio.nombre || '');
        const fontSize = Math.max(10, Math.min(20, Math.round(size * (n > 8 ? 0.032 : 0.043))));
        const maxChars = Math.max(7, Math.round((seg * R * 0.58) / (fontSize * 0.56)));
        const lineas = this.envolverTexto(nombre, maxChars, 3);
        const lineHeight = fontSize * 1.08;

        ctx.save();
        ctx.translate(cx, cy);
        const anguloMedio = inicio + seg / 2;
        ctx.rotate(anguloMedio);
        // Voltea el texto del lado izquierdo para que se lea derecho.
        const dosPi = Math.PI * 2;
        const normalizado = ((anguloMedio % dosPi) + dosPi) % dosPi;
        const voltear = normalizado > Math.PI / 2 && normalizado < Math.PI * 1.5;
        if (voltear) ctx.rotate(Math.PI);
        ctx.fillStyle = color.texto;
        ctx.font = '800 ' + fontSize + 'px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
        ctx.textAlign = voltear ? 'left' : 'right';
        ctx.textBaseline = 'middle';
        const xTexto = voltear ? -R * 0.94 : R * 0.94;
        const yInicial = -((lineas.length - 1) * lineHeight) / 2;
        for (let j = 0; j < lineas.length; j++) {
          ctx.fillText(lineas[j], xTexto, yInicial + j * lineHeight);
        }
        ctx.restore();
      }
    }

    /**
     * Gira hasta detenerse en el segmento indicado.
     * La posición final se calcula para que el centro de ese segmento
     * quede debajo del puntero (arriba).
     */
    girarHasta(indice, duracion = 7000) {
      return new Promise((resolve) => {
        const n = this.premios.length;
        if (!n) {
          resolve();
          return;
        }
        const seg = (Math.PI * 2) / n;
        const idx = Math.max(0, Math.min(n - 1, Number(indice) || 0));
        const centroSegmento = idx * seg + seg / 2;
        const dosPi = Math.PI * 2;
        const jitter = (Math.random() - 0.5) * seg * 0.55;
        const objetivo = -Math.PI / 2 - centroSegmento + jitter;

        const actual = this.rotacion;
        let delta = ((objetivo - actual) % dosPi + dosPi) % dosPi;
        // Varias vueltas completas (9 a 11) para que el resultado no se adivine antes de tiempo.
        delta += dosPi * (9 + Math.floor(Math.random() * 3));

        const inicio = actual;
        const t0 = performance.now();
        // Arranca con fuerza y frena poco a poco hasta detenerse.
        const ease = (t) => 1 - Math.pow(1 - t, 3);

        const paso = (ahora) => {
          const p = Math.min(1, (ahora - t0) / duracion);
          this.rotacion = inicio + delta * ease(p);
          this.dibujar();
          if (p < 1) {
            requestAnimationFrame(paso);
          } else {
            this.rotacion = (inicio + delta) % dosPi;
            this.dibujar();
            resolve();
          }
        };
        requestAnimationFrame(paso);
      });
    }
  }

  /* ---------------------------------------------------------------- */
  /* Flujo de pantallas                                               */
  /* ---------------------------------------------------------------- */

  let ruleta = null;

  function aplicarEstado(data) {
    if (data.config) state.config = data.config;
    if (data.giros) state.giros = data.giros;
    if (Array.isArray(data.premios)) state.premios = data.premios;
    aplicarTextos();
    if (ruleta) ruleta.setPremios(state.premios);
  }

  function irSegunEstado() {
    if (state.giros.disponibles > 0) {
      mostrarRuleta();
    } else {
      mostrarFin();
    }
  }

  function mostrarRuleta() {
    mostrarPantalla('ruleta');
    const g = state.giros;
    const numero = Math.min(g.usados + 1, g.total_hoy);
    $('#contador-giro').textContent = 'Giro ' + numero + ' de ' + g.total_hoy;
    mostrarError($('#error-ruleta'), '');
    const btn = $('#btn-girar');
    btn.disabled = false;
    btn.textContent = 'Girar';
    if (ruleta) {
      ruleta.setPremios(state.premios);
      requestAnimationFrame(() => {
        ruleta.ajustarTamano();
        ruleta.dibujar();
      });
    }
  }

  function mostrarResultado(data) {
    const premio = data.premio || {};
    const config = data.config || state.config;
    state.premioActual = premio;
    if (data.giros) state.giros = data.giros;
    state.config = config;

    const gano = premio.tipo !== 'nada';
    const seccion = $('#pantalla-resultado');
    seccion.classList.toggle('sin-premio', !gano);

    $('#res-insignia').textContent = gano ? '★' : '↻';
    $('#res-titulo').textContent = gano ? '¡Ganaste!' : 'Sigue participando';
    $('#res-premio').textContent = gano
      ? premio.nombre
      : 'No fue premio esta vez';

    let texto;
    if (!gano) {
      texto =
        'No te desanimes. Quedas participando en el ' + config.sorteo_texto + '.';
    } else if (premio.tipo === 'ronda') {
      texto = 'Tienes un giro extra. Aprovéchalo ahora mismo.';
    } else {
      texto = 'Muéstrale esta pantalla al cajero para reclamar tu premio.';
    }
    $('#res-texto').textContent = texto;

    const disp = state.giros.disponibles;
    const info = $('#res-giro-info');
    if (disp > 0) {
      info.textContent = disp === 1 ? 'Te queda 1 giro hoy.' : 'Te quedan ' + disp + ' giros hoy.';
    } else {
      info.textContent = 'Ya no te quedan giros hoy.';
    }

    $('#btn-res-continuar').textContent = disp > 0 ? 'Siguiente giro' : 'Continuar';
    mostrarPantalla('resultado');
  }

  function mostrarFin() {
    const g = state.giros;
    const usados = Math.max(1, g.usados);
    const inicio = usados === 1 ? 'Ya usaste tu 1 giro.' : 'Ya usaste tus ' + usados + ' giros.';
    $('#fin-texto').textContent =
      inicio + ' Quedas participando en el ' + state.config.sorteo_texto + '.';
    mostrarPantalla('fin');
  }

  async function recargarEstado() {
    const data = await api('/api/state');
    if (!data.sesion) {
      mostrarPantalla('registro');
      return;
    }
    aplicarEstado(data);
    irSegunEstado();
  }

  /* ---------------------------------------------------------------- */
  /* Registro                                                         */
  /* ---------------------------------------------------------------- */

  async function enviarRegistro(ev) {
    ev.preventDefault();
    const form = ev.currentTarget;
    const nombre = form.nombre.value.trim();
    const telefono = form.telefono.value.trim();
    const errorEl = $('#error-registro');
    mostrarError(errorEl, '');

    if (nombre.replace(/\s+/g, '').length < 2) {
      mostrarError(errorEl, 'Escribe tu nombre para continuar.');
      form.nombre.focus();
      return;
    }
    const soloDigitos = telefono.replace(/\D/g, '');
    if (soloDigitos.length < 10 || soloDigitos.length > 15) {
      mostrarError(errorEl, 'Escribe un teléfono válido (solo números, al menos 10 dígitos).');
      form.telefono.focus();
      return;
    }

    const btn = $('#btn-participar');
    const texto = btn.querySelector('.btn-texto');
    const cargando = btn.querySelector('.btn-cargando');
    btn.disabled = true;
    texto.hidden = true;
    cargando.hidden = false;

    try {
      const data = await api('/api/register', {
        method: 'POST',
        body: { nombre, telefono },
      });
      aplicarEstado(data);
      if (state.giros.disponibles > 0) {
        mostrarRuleta();
      } else {
        mostrarFin();
      }
    } catch (err) {
      mostrarError(errorEl, err.message);
    } finally {
      btn.disabled = false;
      texto.hidden = false;
      cargando.hidden = true;
    }
  }

  /* ---------------------------------------------------------------- */
  /* Giro                                                             */
  /* ---------------------------------------------------------------- */

  async function girar() {
    if (state.girando) return;
    const btn = $('#btn-girar');
    const errorEl = $('#error-ruleta');
    state.girando = true;
    btn.disabled = true;
    btn.textContent = 'Girando…';
    mostrarError(errorEl, '');

    try {
      const data = await api('/api/spin', { method: 'POST' });
      if (data.config) {
        state.config = data.config;
        aplicarTextos();
      }
      if (Array.isArray(data.ruleta)) {
        state.premios = data.ruleta.map((p) => ({ ...p }));
        if (ruleta) {
          ruleta.setPremios(state.premios);
          ruleta.ajustarTamano();
        }
      }
      if (ruleta) {
        await ruleta.girarHasta(data.indice, 7000);
      }
      mostrarResultado(data);
    } catch (err) {
      if (err.code === 'sin_giros') {
        try {
          await recargarEstado();
        } catch {
          mostrarError(errorEl, err.message);
        }
      } else if (err.code === 'sin_sesion') {
        mostrarPantalla('registro');
        mostrarError($('#error-registro'), err.message);
      } else {
        mostrarError(errorEl, err.message);
      }
    } finally {
      state.girando = false;
      btn.disabled = false;
      btn.textContent = 'Girar';
    }
  }

  /* ---------------------------------------------------------------- */
  /* Modal de premios                                                 */
  /* ---------------------------------------------------------------- */

  async function abrirPremios() {
    const modal = $('#modal-premios');
    const lista = $('#lista-premios');
    lista.innerHTML = '';

    let premios = state.premios;
    if (!premios || !premios.length) {
      try {
        const data = await api('/api/prizes');
        premios = data.premios || [];
        if (data.config) {
          state.config = data.config;
          aplicarTextos();
        }
      } catch {
        premios = [];
      }
    }

    premios.forEach((p) => {
      const li = document.createElement('li');
      li.textContent = p.nombre;
      if (p.tipo === 'nada') li.className = 'tipo-nada';
      lista.appendChild(li);
    });

    modal.hidden = false;
    $('#btn-cerrar-modal').focus();
  }

  function cerrarPremios() {
    $('#modal-premios').hidden = true;
  }

  /* ---------------------------------------------------------------- */
  /* Inicio                                                           */
  /* ---------------------------------------------------------------- */

  function enlazar() {
    $('#form-registro').addEventListener('submit', enviarRegistro);
    $('#btn-girar').addEventListener('click', girar);
    $('#btn-res-continuar').addEventListener('click', irSegunEstado);
    $('#btn-ver-premios-registro').addEventListener('click', abrirPremios);
    $('#btn-ver-premios-ruleta').addEventListener('click', abrirPremios);
    $('#btn-ver-premios-fin').addEventListener('click', abrirPremios);
    $('#btn-cerrar-modal').addEventListener('click', cerrarPremios);
    $('#btn-cerrar-modal-2').addEventListener('click', cerrarPremios);
    $('#modal-premios').addEventListener('click', (ev) => {
      if (ev.target === ev.currentTarget) cerrarPremios();
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && !$('#modal-premios').hidden) cerrarPremios();
    });
  }

  async function iniciar() {
    ruleta = new Ruleta($('#ruleta'));
    enlazar();

    // Textos públicos (nombre del negocio, sorteo y giros base).
    try {
      const pub = await api('/api/prizes');
      if (pub.config) state.config = pub.config;
      if (pub.config && pub.config.giros_base) state.giros.base = pub.config.giros_base;
      if (Array.isArray(pub.premios)) ruleta.setPremios(pub.premios);
      aplicarTextos();
    } catch {
      // Si falla, se muestra el registro con los textos por defecto.
    }

    try {
      const estado = await api('/api/state');
      $('#pantalla-cargando').classList.remove('activa');
      $('#pantalla-cargando').style.display = 'none';
      if (estado.sesion) {
        aplicarEstado(estado);
        irSegunEstado();
      } else {
        aplicarTextos();
        mostrarPantalla('registro');
      }
    } catch (err) {
      $('#pantalla-cargando').classList.remove('activa');
      $('#pantalla-cargando').style.display = 'none';
      mostrarPantalla('registro');
      mostrarError($('#error-registro'), err.message);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciar);
  } else {
    iniciar();
  }
})();
