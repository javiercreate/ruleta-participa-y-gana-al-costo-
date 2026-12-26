/* Panel de administrador: premios, participantes, ajustes y código QR. */
(function () {
  'use strict';

  const $ = (sel) => document.querySelector(sel);

  const TIPOS = [
    ['producto', 'Producto'],
    ['ticket', 'Ticket para la rifa'],
    ['ronda', 'Ronda extra (giro)'],
    ['nada', 'Sigue participando'],
  ];

  const fmtFecha = new Intl.DateTimeFormat('es-VE', {
    timeZone: 'America/Caracas',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  let lastOverview = null;
  let avisoTimer = null;
  let buscarTimer = null;
  let participantesCargados = false;
  let participantesData = null;
  let editandoId = null;

  /* ---------------------------------------------------------------- */
  /* Utilidades                                                       */
  /* ---------------------------------------------------------------- */

  function esc(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fechaCorta(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return fmtFecha.format(d).replace(',', '');
  }

  function fechaDia(dia) {
    const partes = String(dia || '').split('-');
    return partes.length === 3 ? partes[2] + '/' + partes[1] + '/' + partes[0] : String(dia || '');
  }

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

  function avisar(mensaje, esError = false, selector = '#aviso-global', autoOcultar = true) {
    const el = $(selector);
    if (!el) return;
    el.textContent = mensaje;
    el.classList.toggle('error', !!esError);
    el.hidden = false;
    if (autoOcultar && !esError) {
      clearTimeout(avisoTimer);
      avisoTimer = setTimeout(() => {
        if (el.textContent === mensaje) el.hidden = true;
      }, 3600);
    }
  }

  function ocultarAviso(selector) {
    const el = $(selector);
    if (el) {
      el.hidden = true;
      el.textContent = '';
    }
  }

  function manejarError(err, selector) {
    if (err && err.status === 401) {
      volverAlLogin();
      return;
    }
    avisar((err && err.message) || 'Ocurrió un error.', true, selector, false);
  }

  /* ---------------------------------------------------------------- */
  /* Sesión                                                           */
  /* ---------------------------------------------------------------- */

  function mostrarLogin() {
    $('#admin-app').hidden = true;
    $('#admin-login').hidden = false;
  }

  function volverAlLogin() {
    mostrarLogin();
    avisar('Tu sesión de administrador terminó. Ingresa la clave otra vez.', true, '#error-login', false);
  }

  async function mostrarPanel() {
    $('#admin-login').hidden = true;
    $('#admin-app').hidden = false;
    await cargarOverview();
    if ($('#panel-participantes').classList.contains('activo')) {
      await cargarParticipantes();
    }
  }

  async function iniciarSesion(ev) {
    ev.preventDefault();
    const form = ev.currentTarget;
    const clave = form.password.value;
    const btn = $('#btn-login');
    ocultarAviso('#error-login');
    if (!clave) {
      avisar('Escribe la clave de administrador.', true, '#error-login', false);
      form.password.focus();
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Ingresando…';
    try {
      await api('/api/admin/login', { method: 'POST', body: { password: clave } });
      form.password.value = '';
      await mostrarPanel();
    } catch (err) {
      avisar(err.message, true, '#error-login', false);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Ingresar';
    }
  }

  async function cerrarSesion() {
    try {
      await api('/api/admin/logout', { method: 'POST' });
    } catch {
      // Aunque falle la petición, se oculta el panel en este navegador.
    }
    participantesCargados = false;
    participantesData = null;
    editandoId = null;
    lastOverview = null;
    ocultarAviso('#error-login');
    mostrarLogin();
  }

  /* ---------------------------------------------------------------- */
  /* Resumen y premios                                                */
  /* ---------------------------------------------------------------- */

  function renderStats(stats) {
    const items = [
      ['Participantes', stats.participantes],
      ['Giros hoy', stats.giros_hoy],
      ['Productos hoy', stats.productos_hoy],
      ['Productos en las últimas 100 jugadas', stats.productos_ultimas_100 + ' / ' + stats.limite_productos_100],
    ];
    $('#admin-stats').innerHTML = items
      .map(
        ([label, valor]) =>
          '<div class="admin-stat"><strong>' + esc(valor) + '</strong><span>' + esc(label) + '</span></div>'
      )
      .join('');
  }

  function opcionesTipo(actual) {
    return TIPOS.map(
      ([valor, texto]) =>
        '<option value="' + valor + '"' + (valor === actual ? ' selected' : '') + '>' + esc(texto) + '</option>'
    ).join('');
  }

  function renderPremios() {
    const cont = $('#lista-premios-admin');
    const premios = lastOverview ? lastOverview.premios : [];
    if (!premios.length) {
      cont.innerHTML = '<div class="tabla-vacia">No hay premios registrados.</div>';
      return;
    }
    cont.innerHTML = premios
      .map((p) => {
        const esNada = p.tipo === 'nada';
        const prob = (Number(p.probabilidad) || 0).toFixed(1).replace('.', ',');
        const tope = p.tope_diario == null ? null : Number(p.tope_diario);
        const topeAlcanzado = tope !== null && Number(p.ganados_hoy) >= tope;
        const etiquetas = [
          '<span class="etiqueta">Prob. ≈ ' + esc(prob) + ' %</span>',
          '<span class="etiqueta">Ganados hoy: ' + esc(p.ganados_hoy) + (tope !== null ? ' / ' + esc(tope) : '') + '</span>',
        ];
        if (topeAlcanzado) {
          etiquetas.push('<span class="etiqueta">Tope alcanzado: pasa a «Sigue participando»</span>');
        }
        if (!p.activo) etiquetas.push('<span class="etiqueta">Inactivo: no sale en la ruleta</span>');
        if (esNada) etiquetas.push('<span class="etiqueta">Recibe las probabilidades bloqueadas</span>');

        return (
          '<div class="admin-tarjeta premio-item" data-id="' + esc(p.id) + '">' +
          '<div class="premio-admin">' +
          '<div class="premio-admin-fila">' +
          '<div class="admin-campo"><label>Nombre</label>' +
          '<input data-campo="nombre" type="text" maxlength="60" value="' + esc(p.nombre) + '"></div>' +
          '<div class="admin-campo"><label>Tipo</label>' +
          '<select data-campo="tipo"' + (esNada ? ' disabled' : '') + '>' + opcionesTipo(p.tipo) + '</select></div>' +
          '<div class="admin-campo"><label>Peso</label>' +
          '<input data-campo="peso" type="number" min="0" max="10000" step="0.1" value="' + esc(p.peso) + '"></div>' +
          '<div class="admin-campo"><label>Tope diario</label>' +
          '<input data-campo="tope" type="number" min="1" step="1" placeholder="Sin tope" value="' +
          (tope === null ? '' : esc(tope)) + '"' + (esNada ? ' disabled' : '') + '></div>' +
          '<div class="admin-campo"><label>Estado</label>' +
          '<label class="check-activo"><input data-campo="activo" type="checkbox"' +
          (p.activo ? ' checked' : '') + (esNada ? ' disabled' : '') + '> Activo</label></div>' +
          '</div>' +
          '<div class="premio-admin-pie">' +
          '<div class="premio-admin-info">' + etiquetas.join('') + '</div>' +
          '<div class="premio-admin-acciones">' +
          '<button class="btn-admin verde" type="button" data-accion="guardar">Guardar</button>' +
          (esNada
            ? ''
            : '<button class="btn-admin peligro" type="button" data-accion="eliminar">Eliminar</button>') +
          '</div></div></div></div>'
        );
      })
      .join('');
  }

  function rellenarAjustes(config) {
    $('#ajuste-negocio').value = config.negocio_nombre;
    $('#ajuste-sorteo').value = config.sorteo_texto;
    $('#ajuste-giros-base').value = config.giros_base;
    $('#ajuste-max-giros').value = config.max_giros_dia;
  }

  async function cargarOverview() {
    const data = await api('/api/admin/overview');
    lastOverview = data;
    renderStats(data.stats);
    renderPremios();
    rellenarAjustes(data.config);
    $('#admin-negocio').textContent = data.config.negocio_nombre + ' · Hoy ' + fechaDia(data.dia);
    return data;
  }

  async function guardarPremio(card, premio) {
    const campo = (nombre) => card.querySelector('[data-campo="' + nombre + '"]');
    const body = {
      id: premio.id,
      nombre: campo('nombre').value.trim(),
      tipo: campo('tipo').value,
      peso: Number(campo('peso').value),
      tope_diario: campo('tope').value === '' ? null : Number(campo('tope').value),
      activo: campo('activo').checked,
      orden: premio.orden,
    };
    if (!body.nombre) {
      avisar('El nombre del premio no puede quedar vacío.', true, '#error-premios', false);
      return;
    }
    if (!Number.isFinite(body.peso) || body.peso < 0) {
      avisar('El peso debe ser un número mayor o igual a 0.', true, '#error-premios', false);
      return;
    }
    ocultarAviso('#error-premios');
    const botones = card.querySelectorAll('button');
    botones.forEach((b) => (b.disabled = true));
    try {
      await api('/api/admin/prizes', { method: 'PUT', body });
      await cargarOverview();
      avisar('Premio «' + body.nombre + '» guardado.');
    } catch (err) {
      manejarError(err, '#error-premios');
    } finally {
      botones.forEach((b) => (b.disabled = false));
    }
  }

  async function eliminarPremio(premio) {
    const seguro = window.confirm(
      '¿Eliminar el premio «' + premio.nombre + '» de la ruleta?\n\n' +
        'Los participantes que ya lo ganaron lo conservan en su historial.'
    );
    if (!seguro) return;
    ocultarAviso('#error-premios');
    try {
      await api('/api/admin/prizes?id=' + encodeURIComponent(premio.id), { method: 'DELETE' });
      await cargarOverview();
      avisar('Premio eliminado.');
    } catch (err) {
      manejarError(err, '#error-premios');
    }
  }

  async function agregarPremio(ev) {
    ev.preventDefault();
    const form = ev.currentTarget;
    const nombre = $('#nuevo-nombre').value.trim();
    const tipo = $('#nuevo-tipo').value;
    const peso = Number($('#nuevo-peso').value);
    const topeValor = $('#nuevo-tope').value;
    const activo = $('#nuevo-activo').checked;
    ocultarAviso('#error-nuevo-premio');

    if (!nombre) {
      avisar('Escribe el nombre del premio nuevo.', true, '#error-nuevo-premio', false);
      $('#nuevo-nombre').focus();
      return;
    }
    if (!Number.isFinite(peso) || peso < 0) {
      avisar('El peso debe ser un número mayor o igual a 0.', true, '#error-nuevo-premio', false);
      $('#nuevo-peso').focus();
      return;
    }
    const body = {
      nombre,
      tipo,
      peso,
      tope_diario: topeValor === '' ? null : Number(topeValor),
      activo,
    };
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      await api('/api/admin/prizes', { method: 'POST', body });
      form.reset();
      $('#nuevo-peso').value = '5';
      $('#nuevo-activo').checked = true;
      await cargarOverview();
      avisar('Premio «' + nombre + '» agregado a la ruleta.');
    } catch (err) {
      manejarError(err, '#error-nuevo-premio');
    } finally {
      btn.disabled = false;
    }
  }

  /* ---------------------------------------------------------------- */
  /* Participantes                                                    */
  /* ---------------------------------------------------------------- */

  function renderParticipantes(data) {
    participantesData = data;
    const resumen = $('#participantes-resumen');
    if (!data.total) {
      resumen.textContent = 'Todavía no hay participantes registrados.';
    } else if (data.total > data.mostrados) {
      resumen.textContent =
        'Mostrando ' + data.mostrados + ' de ' + data.total + ' participantes (los más recientes primero).';
    } else {
      resumen.textContent =
        data.total === 1 ? '1 participante registrado.' : data.total + ' participantes registrados.';
    }

    const cont = $('#tabla-participantes');
    if (!data.participantes.length) {
      cont.innerHTML = '<div class="tabla-vacia">No se encontraron participantes.</div>';
      return;
    }

    const filas = data.participantes
      .map((p) => {
        const editando = p.id === editandoId;
        let premiosHtml = '—';
        if (p.premios && p.premios.length) {
          premiosHtml = p.premios
            .map((pr) => {
              const veces = pr.veces > 1 ? ' ×' + pr.veces : '';
              return (
                '<span class="chip-premio' + (pr.tipo === 'producto' ? ' producto' : '') + '">' +
                esc(pr.nombre + veces) +
                '</span>'
              );
            })
            .join('');
        }
        const celdaNombre = editando
          ? '<input class="campo-mini" data-campo="nombre" type="text" maxlength="60" value="' +
            esc(p.nombre) + '" aria-label="Nombre">'
          : esc(p.nombre);
        const celdaTelefono = editando
          ? '<input class="campo-mini" data-campo="telefono" type="tel" inputmode="tel" maxlength="25" value="' +
            esc(p.telefono) + '" aria-label="Teléfono">'
          : esc(p.telefono);
        const acciones = editando
          ? '<button class="btn-admin verde mini" type="button" data-accion="guardar">Guardar</button>' +
            '<button class="btn-admin mini" type="button" data-accion="cancelar">Cancelar</button>'
          : '<button class="btn-admin mini" type="button" data-accion="editar">Editar</button>' +
            '<button class="btn-admin mini" type="button" data-accion="reiniciar">Reiniciar giros</button>' +
            '<button class="btn-admin peligro mini" type="button" data-accion="eliminar">Eliminar</button>';
        return (
          '<tr data-id="' + esc(p.id) + '">' +
          '<td>' + celdaNombre + '</td>' +
          '<td class="telefono">' + celdaTelefono + '</td>' +
          '<td>' + esc(fechaCorta(p.creado_en)) + '</td>' +
          '<td>' + esc(p.giros_totales) + ' en total<br>' + esc(p.giros_hoy) + ' hoy</td>' +
          '<td>' + premiosHtml + '</td>' +
          '<td><div class="participantes-acciones">' + acciones + '</div></td>' +
          '</tr>'
        );
      })
      .join('');

    cont.innerHTML =
      '<table class="tabla">' +
      '<thead><tr><th>Nombre</th><th>Teléfono</th><th>Registro</th><th>Giros</th><th>Premios ganados</th><th>Acciones</th></tr></thead>' +
      '<tbody>' + filas + '</tbody>' +
      '</table>';
  }

  function participantePorId(id) {
    if (!participantesData) return null;
    return participantesData.participantes.find((p) => p.id === id) || null;
  }

  async function cargarParticipantes() {
    ocultarAviso('#error-participantes');
    editandoId = null;
    const q = $('#buscar-participantes').value.trim();
    $('#participantes-resumen').textContent = 'Cargando participantes…';
    try {
      const data = await api('/api/admin/participants?q=' + encodeURIComponent(q) + '&limit=2000');
      participantesCargados = true;
      renderParticipantes(data);
    } catch (err) {
      manejarError(err, '#error-participantes');
    }
  }

  function iniciarEdicionParticipante(id) {
    editandoId = id;
    ocultarAviso('#error-participantes');
    renderParticipantes(participantesData);
    const input = document.querySelector('#tabla-participantes tr[data-id="' + id + '"] [data-campo="nombre"]');
    if (input) input.focus();
  }

  async function guardarEdicionParticipante(id) {
    const p = participantePorId(id);
    const tr = document.querySelector('#tabla-participantes tr[data-id="' + id + '"]');
    if (!p || !tr) return;
    const nombre = tr.querySelector('[data-campo="nombre"]').value.trim();
    const telefono = tr.querySelector('[data-campo="telefono"]').value.trim();
    ocultarAviso('#error-participantes');
    if (nombre.length < 2 || nombre.length > 60) {
      avisar('Escribe un nombre de 2 a 60 letras.', true, '#error-participantes', false);
      return;
    }
    const digitos = telefono.replace(/\D/g, '');
    if (digitos.length < 10 || digitos.length > 15) {
      avisar('Escribe un teléfono válido (solo números, al menos 10 dígitos).', true, '#error-participantes', false);
      return;
    }
    const botones = tr.querySelectorAll('button');
    botones.forEach((b) => (b.disabled = true));
    try {
      await api('/api/admin/participants', { method: 'PUT', body: { id, nombre, telefono } });
      await cargarParticipantes();
      avisar('Datos de «' + nombre + '» guardados.');
    } catch (err) {
      botones.forEach((b) => (b.disabled = false));
      manejarError(err, '#error-participantes');
    }
  }

  async function reiniciarGirosParticipante(p) {
    const seguro = window.confirm(
      '¿Reiniciar los giros de hoy de ' + p.nombre + ' (' + p.telefono + ')?\n\n' +
        'Podrá volver a girar hoy con sus giros base. Los premios que ya ganó quedan en su historial.'
    );
    if (!seguro) return;
    ocultarAviso('#error-participantes');
    try {
      await api('/api/admin/participants', {
        method: 'POST',
        body: { id: p.id, accion: 'reiniciar_giros' },
      });
      await cargarParticipantes();
      avisar('Giros de hoy reiniciados para ' + p.nombre + '.');
    } catch (err) {
      manejarError(err, '#error-participantes');
    }
  }

  async function eliminarParticipante(p) {
    const seguro = window.confirm(
      '¿Eliminar a ' + p.nombre + ' (' + p.telefono + ')?\n\n' +
        'Se borran su registro, sus giros y sus premios de la lista. No se puede deshacer.'
    );
    if (!seguro) return;
    ocultarAviso('#error-participantes');
    try {
      await api('/api/admin/participants?id=' + encodeURIComponent(p.id), { method: 'DELETE' });
      if (editandoId === p.id) editandoId = null;
      await Promise.all([cargarParticipantes(), cargarOverview()]);
      avisar('Participante eliminado.');
    } catch (err) {
      manejarError(err, '#error-participantes');
    }
  }

  async function exportarCSV() {
    ocultarAviso('#error-participantes');
    try {
      const res = await fetch('/api/admin/export', { credentials: 'same-origin' });
      if (!res.ok) {
        let mensaje = 'No se pudo descargar el CSV.';
        try {
          const data = await res.json();
          if (data && data.mensaje) mensaje = data.mensaje;
        } catch {
          // sin cuerpo JSON
        }
        if (res.status === 401) {
          volverAlLogin();
          return;
        }
        throw new Error(mensaje);
      }
      const blob = await res.blob();
      const cd = res.headers.get('content-disposition') || '';
      const m = /filename="?([^";]+)"?/.exec(cd);
      const nombreArchivo = m ? m[1] : 'participantes-alcosto.csv';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = nombreArchivo;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      avisar('Descargando la lista de participantes en CSV.');
    } catch (err) {
      avisar(err.message, true, '#error-participantes', false);
    }
  }

  /* ---------------------------------------------------------------- */
  /* Ajustes                                                          */
  /* ---------------------------------------------------------------- */

  async function guardarAjustes(ev) {
    ev.preventDefault();
    ocultarAviso('#error-ajustes');
    const body = {
      negocio_nombre: $('#ajuste-negocio').value.trim(),
      sorteo_texto: $('#ajuste-sorteo').value.trim(),
      giros_base: Number($('#ajuste-giros-base').value),
      max_giros_dia: Number($('#ajuste-max-giros').value),
    };
    if (!body.negocio_nombre || !body.sorteo_texto) {
      avisar('El nombre del negocio y el nombre del sorteo no pueden quedar vacíos.', true, '#error-ajustes', false);
      return;
    }
    if (!Number.isInteger(body.giros_base) || body.giros_base < 1) {
      avisar('Los giros base deben ser un número entero mayor o igual a 1.', true, '#error-ajustes', false);
      return;
    }
    if (!Number.isInteger(body.max_giros_dia) || body.max_giros_dia < body.giros_base) {
      avisar('El máximo de giros por día no puede ser menor que los giros base.', true, '#error-ajustes', false);
      return;
    }
    if (body.max_giros_dia > body.giros_base + 1) {
      avisar('El máximo de giros por día solo puede ser igual a los giros base o 1 más (una ronda extra).', true, '#error-ajustes', false);
      return;
    }
    const btn = $('#btn-guardar-ajustes');
    btn.disabled = true;
    try {
      const data = await api('/api/admin/config', { method: 'PUT', body });
      if (lastOverview) lastOverview.config = data.config;
      rellenarAjustes(data.config);
      $('#admin-negocio').textContent =
        data.config.negocio_nombre + ' · Hoy ' + fechaDia(lastOverview ? lastOverview.dia : '');
      avisar('Ajustes guardados.');
    } catch (err) {
      manejarError(err, '#error-ajustes');
    } finally {
      btn.disabled = false;
    }
  }

  /* ---------------------------------------------------------------- */
  /* Código QR                                                        */
  /* ---------------------------------------------------------------- */

  function renderQR() {
    const url = window.location.origin + '/';
    $('#qr-url').textContent = url;
    $('#enlace-ruleta').href = url;
    const cont = $('#qr-contenedor');
    try {
      let qr = null;
      for (let tipo = 0; tipo <= 10 && !qr; tipo++) {
        try {
          const intento = window.qrcode(tipo, 'M');
          intento.addData(url);
          intento.make();
          qr = intento;
        } catch {
          qr = null;
        }
      }
      if (!qr) throw new Error('sin qr');
      cont.innerHTML = qr.createSvgTag({ cellSize: 8, margin: 4, scalable: true });
    } catch {
      cont.innerHTML =
        '<p class="ayuda" style="margin:0;">No se pudo dibujar el QR. Abre este enlace en el celular: <strong>' +
        esc(url) +
        '</strong></p>';
    }
  }

  /* ---------------------------------------------------------------- */
  /* Navegación y eventos                                             */
  /* ---------------------------------------------------------------- */

  function activarTab(nombre) {
    document.querySelectorAll('.admin-tab').forEach((tab) => {
      const activo = tab.dataset.tab === nombre;
      tab.classList.toggle('activo', activo);
      tab.setAttribute('aria-selected', activo ? 'true' : 'false');
    });
    document.querySelectorAll('.admin-panel').forEach((panel) => {
      panel.classList.toggle('activo', panel.id === 'panel-' + nombre);
    });
    ocultarAviso('#aviso-global');
    if (nombre === 'participantes' && !participantesCargados) cargarParticipantes();
    if (nombre === 'qr') renderQR();
  }

  function enlazar() {
    $('#form-login').addEventListener('submit', iniciarSesion);
    $('#btn-logout').addEventListener('click', cerrarSesion);

    document.querySelectorAll('.admin-tab').forEach((tab) => {
      tab.addEventListener('click', () => activarTab(tab.dataset.tab));
    });

    $('#lista-premios-admin').addEventListener('click', (ev) => {
      const btn = ev.target.closest('button[data-accion]');
      if (!btn) return;
      const card = btn.closest('.premio-item');
      if (!card || !lastOverview) return;
      const id = Number(card.dataset.id);
      const premio = lastOverview.premios.find((p) => p.id === id);
      if (!premio) return;
      if (btn.dataset.accion === 'guardar') {
        guardarPremio(card, premio);
      } else if (btn.dataset.accion === 'eliminar') {
        eliminarPremio(premio);
      }
    });

    $('#form-nuevo-premio').addEventListener('submit', agregarPremio);
    $('#form-ajustes').addEventListener('submit', guardarAjustes);
    $('#tabla-participantes').addEventListener('click', (ev) => {
      const btn = ev.target.closest('button[data-accion]');
      if (!btn) return;
      const tr = btn.closest('tr[data-id]');
      if (!tr) return;
      const id = Number(tr.dataset.id);
      const p = participantePorId(id);
      if (!p) return;
      const accion = btn.dataset.accion;
      if (accion === 'editar') {
        iniciarEdicionParticipante(id);
      } else if (accion === 'cancelar') {
        editandoId = null;
        renderParticipantes(participantesData);
      } else if (accion === 'guardar') {
        guardarEdicionParticipante(id);
      } else if (accion === 'reiniciar') {
        reiniciarGirosParticipante(p);
      } else if (accion === 'eliminar') {
        eliminarParticipante(p);
      }
    });
    $('#tabla-participantes').addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter') return;
      const input = ev.target.closest('input[data-campo]');
      if (!input) return;
      const tr = input.closest('tr[data-id]');
      if (!tr) return;
      ev.preventDefault();
      guardarEdicionParticipante(Number(tr.dataset.id));
    });
    $('#btn-buscar').addEventListener('click', cargarParticipantes);
    $('#btn-exportar').addEventListener('click', exportarCSV);
    $('#buscar-participantes').addEventListener('input', () => {
      clearTimeout(buscarTimer);
      buscarTimer = setTimeout(cargarParticipantes, 350);
    });
    $('#buscar-participantes').addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        clearTimeout(buscarTimer);
        cargarParticipantes();
      }
    });
    $('#btn-imprimir-qr').addEventListener('click', () => window.print());
  }

  async function iniciar() {
    enlazar();
    try {
      const sesion = await api('/api/admin/session');
      if (sesion.admin) {
        await mostrarPanel();
      } else {
        mostrarLogin();
      }
    } catch (err) {
      mostrarLogin();
      avisar(err.message, true, '#error-login', false);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciar);
  } else {
    iniciar();
  }
})();
