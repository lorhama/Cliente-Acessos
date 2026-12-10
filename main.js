// Cliente Acessos — painel de acessos remotos por loja. Janela principal (Electron).
// A tela (renderer) mostra as lojas e abre o Web Client do TeamViewer em abas (<webview>) dentro do próprio programa.
const { app, BrowserWindow, Menu, dialog, shell, ipcMain, session, clipboard, webContents, WebContentsView } = require('electron');
const path = require('path');
const fs = require('fs');
const dados = require('./dados');
const atu = require('./atualizador');
const { HOSTS_OK, HOSTS_LOGIN, hostDe, ehHttps, urlTeamViewerOk, limparUA, cookiePersistente } = require('./util');
const embutir = require('./embutir');
const autoconectar = require('./autoconectar');

const PARTICAO = 'persist:teamviewer';   // sessão própria: o login do TeamViewer fica guardado entre as aberturas
let win = null;
let autoLigado = true;    // conexão automática (preencher ID e senha no Web Client); desligável em Configurações
let sessaoEmAba = true;   // abrir a sessão remota dentro da aba (padrão) ou em janela separada (Configurações)

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

  // Segurança: os <webview> só podem carregar o TeamViewer, sem acesso ao Node e sem preload.
  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-attach-webview', (e, prefs, params) => {
      delete prefs.preload; delete prefs.preloadURL;
      prefs.nodeIntegration = false; prefs.nodeIntegrationInSubFrames = false; prefs.contextIsolation = true;
      if (params.partition !== PARTICAO || !urlTeamViewerOk(params.src)) e.preventDefault();
    });
    if (wc.getType() === 'webview') tratarJanelas(wc);
  });

  // Janelas que o Web Client abre (a sessão remota, login com Google/Microsoft/Apple, transferência de arquivos). Só TeamViewer e os
  // sites de login são aceitos; o resto vai para o navegador. A janela da sessão fica DENTRO da aba da conexão (embutidor);
  // se a opção estiver desligada, ou der erro, abre numa janela separada como antes.
  function tratarJanelas(wc) {
    wc.setWindowOpenHandler(({ url, disposition }) => {
      const ok = url === 'about:blank' || (ehHttps(url) && (HOSTS_OK.test(hostDe(url)) || HOSTS_LOGIN.test(hostDe(url))));
      const alvo = url === 'about:blank' ? 'about:blank' : (ehHttps(url) ? hostDe(url) : 'outro');   // só o site: nunca o endereço completo
      if (!ok) { registrarAuto('janela recusada pelo programa (' + alvo + ')'); if (ehHttps(url)) shell.openExternal(url); return { action: 'deny' }; }
      const conId = embutidor.dono(wc.id);   // aba principal: a conexão da vez; janela da sessão: a conexão dela
      const emAba = !!(sessaoEmAba && conId && typeof WebContentsView === 'function' && disposition !== 'background-tab');
      registrarAuto((conId ? conId.slice(0, 8) : 'sem-dona') + ' o Web Client pediu uma janela (' + alvo + ', ' + (emAba ? 'dentro da aba' : 'janela separada') + ')');
      if (emAba) {
        return { action: 'allow', createWindow: options => {
          try { return embutidor.novoPopup(conId, options); }
          catch (e) { sessaoEmAba = false; enviarMenu('embutir-falhou'); throw e; }
        } };
      }
      return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, width: 560, height: 720 } };
    });
    // a conexão automática acompanha as páginas da conexão: ao carregar de novo (ex.: depois do login) ela ganha mais tempo
    wc.on('did-finish-load', () => { const c = embutidor.dono(wc.id); if (c) auto.renovar(c); });
    // janela separada (opção desligada ou falha ao embutir): também pertence à conexão que a abriu
    wc.on('did-create-window', w => { try { const c = embutidor.dono(wc.id); if (c && w && w.webContents) embutidor.registrar(c, w.webContents.id); } catch (e) { /* */ } });
  }
  const enviar = (canal, ...args) => { if (win && !win.isDestroyed()) win.webContents.send(canal, ...args); };
  const embutidor = embutir.criar({
    WebContentsView, janela: () => win, zoom: () => (win && !win.isDestroyed() ? win.webContents.getZoomFactor() : 1), aoCriar: tratarJanelas,
    // a próxima janela que a aba principal abrir é da conexão que está conectando; sem conexão automática, da aba da frente que ainda não tem sessão
    vez: () => auto.ativa() || embutidor.frenteSemSessao(),
    aoMudar: (conId, n) => enviar('sessao:popups', conId, n),
  });
  setInterval(() => embutidor.ajustar(), 1000);   // recolhe a janela da sessão quando o TeamViewer a fecha

  // Registro de diagnóstico da conexão automática (conexao-automatica.log na pasta de dados). Nunca guarda ID, senha ou o que foi digitado.
  function registrarAuto(linha) {
    try {
      const f = path.join(app.getPath('userData'), 'conexao-automatica.log');
      try { if (fs.statSync(f).size > 200000) fs.renameSync(f, f + '.1'); } catch (e) { /* ainda não existe */ }
      fs.appendFileSync(f, '[' + new Date().toLocaleString('sv-SE') + '] ' + linha + '\n', 'utf8');
    } catch (e) { /* */ }
  }
  const auto = autoconectar.criar({
    // a aba principal (única) e as janelas que a conexão já abriu
    contextos: conId => [embutidor.principalId(), ...embutidor.idsDe(conId)].filter(id => id != null).map(id => { try { return webContents.fromId(id); } catch (e) { return null; } }).filter(w => w && !w.isDestroyed()),
    temSessao: conId => embutidor.idsDe(conId).length > 0,
    executar: (wc, codigo) => wc.executeJavaScriptInIsolatedWorld(autoconectar.MUNDO, [{ code: codigo }]),
    digitar: async (wc, texto) => { wc.focus(); await wc.insertText(texto); },
    // clique de verdade (mouse) na posição x,y da página, em pixels da página: usado quando o clique de script não abriu a sessão
    clicar: async (wc, x, y) => {
      const z = (typeof wc.getZoomFactor === 'function' && wc.getZoomFactor()) || 1;
      const px = Math.round(x * z), py = Math.round(y * z), espera = ms => new Promise(r => setTimeout(r, ms));
      wc.focus();
      wc.sendInputEvent({ type: 'mouseMove', x: px, y: py });
      await espera(80);
      wc.sendInputEvent({ type: 'mouseDown', x: px, y: py, button: 'left', clickCount: 1 });
      await espera(60);
      wc.sendInputEvent({ type: 'mouseUp', x: px, y: py, button: 'left', clickCount: 1 });
    },
    avisar: (conId, estado, texto) => enviar('sessao:auto', conId, estado, texto),
    log: registrarAuto,
  });

  const confiavel = e => { try { return String(e.senderFrame.url).startsWith('file://'); } catch (x) { return false; } };

  function prepararSessao() {
    const s = session.fromPartition(PARTICAO);
    s.setUserAgent(limparUA(s.getUserAgent()));
    const permitidas = new Set(['clipboard-read', 'clipboard-sanitized-write', 'media', 'fullscreen']);
    s.setPermissionRequestHandler((wc, perm, cb, det) => cb(permitidas.has(perm) && HOSTS_OK.test(hostDe((det && det.requestingUrl) || wc.getURL()))));
    s.setPermissionCheckHandler((wc, perm, origin) => permitidas.has(perm) && HOSTS_OK.test(hostDe(origin)));
    // Login guardado: cookies "de sessão" do TeamViewer ganham validade (60 dias) para não se perderem quando o programa fecha
    s.cookies.on('changed', (_e, c, _causa, removido) => {
      if (removido) return;
      const novo = cookiePersistente(c, Date.now());
      if (novo) s.cookies.set(novo).catch(() => { /* cookie recusado: fica como estava */ });
    });
    setInterval(() => { s.cookies.flushStore().catch(() => { /* */ }); }, 20000);   // grava os cookies em disco sem esperar o programa fechar
    app.on('before-quit', () => { s.cookies.flushStore().catch(() => { /* */ }); });
    ipcMain.handle('tv:sair', async e => {   // botão "Sair da conta do TeamViewer": apaga o login guardado
      if (!confiavel(e)) return false;
      await s.clearStorageData();
      return true;
    });
  }

  function enviarMenu(acao) { if (win && !win.isDestroyed()) win.webContents.send('menu:acao', acao); }

  function menu() {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: 'Sistema', submenu: [
        { label: 'Fazer backup agora', click: () => enviarMenu('backup') },
        { label: 'Abrir pasta de dados e backups', click: () => shell.openPath(app.getPath('userData')) },
        { label: 'Iniciar com o Windows', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin, click: m => app.setLoginItemSettings({ openAtLogin: m.checked }) },
        { type: 'separator' }, { role: 'quit', label: 'Sair' }] },
      { label: 'Exibir', submenu: [{ role: 'togglefullscreen', label: 'Tela cheia' }, { role: 'zoomIn', label: 'Aumentar' }, { role: 'zoomOut', label: 'Diminuir' }, { role: 'resetZoom', label: 'Tamanho normal' }] },
      { label: 'Ajuda', submenu: [
        { label: 'Verificar atualização…', click: () => enviarMenu('atualizacao') },
        { label: 'Novidades da versão', click: () => enviarMenu('novidades') },
        { label: 'Sobre o Cliente Acessos', click: () => enviarMenu('sobre') }] },
    ]));
  }

  function criarJanela() {
    win = new BrowserWindow({
      width: 1400, height: 860, minWidth: 960, minHeight: 600, title: 'Cliente Acessos', backgroundColor: '#11151b',
      icon: path.join(__dirname, 'build', 'icon.png'),
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: true },
    });
    win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
    win.webContents.setWindowOpenHandler(({ url }) => { if (ehHttps(url)) shell.openExternal(url); return { action: 'deny' }; });
    win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file://')) e.preventDefault(); });
    win.on('closed', () => { win = null; });
  }

  ipcMain.handle('dados:carregar', e => confiavel(e) ? dados.carregar() : null);
  ipcMain.handle('dados:salvar', (e, d) => confiavel(e) ? dados.salvar(d) : { ok: false });
  ipcMain.on('dados:salvar-sync', (e, d) => { e.returnValue = confiavel(e) ? dados.salvar(d) : { ok: false }; });
  ipcMain.handle('copiar', (e, t) => { if (confiavel(e)) clipboard.writeText(String(t == null ? '' : t).slice(0, 200)); return true; });
  // Sessão dentro da aba: a tela informa a aba principal do Web Client (webview única), qual aba está na frente e onde fica o palco
  ipcMain.on('sessao:principal', (e, wcId) => {
    if (!confiavel(e)) return;
    if (wcId == null) { embutidor.principal(null); return; }
    const g = webContents.fromId(Number(wcId));
    if (g && !g.isDestroyed() && g.getType() === 'webview' && win && g.hostWebContents === win.webContents) {
      embutidor.principal(g.id);
      g.once('destroyed', () => { if (embutidor.principalId() === g.id) embutidor.principal(null); });
    }
  });
  ipcMain.on('sessao:palco', (e, p) => { if (confiavel(e)) embutidor.palco(p); });
  ipcMain.on('sessao:modal', (e, aberto) => { if (confiavel(e)) embutidor.modal(aberto); });
  ipcMain.on('sessao:fechada', (e, conId, tudo) => { if (confiavel(e)) { embutidor.fechar(conId, !!tudo); auto.parar(String(conId || '').slice(0, 40)); } });
  // várias sessões de uma vez ("Fechar todas"): a fila para inteira antes de fechar as janelas, para nenhuma conexão começar no meio
  ipcMain.on('sessao:fechadas', (e, ids) => {
    if (!confiavel(e) || !Array.isArray(ids)) return;
    const lista = ids.slice(0, 200).map(x => String(x || '').slice(0, 40)).filter(Boolean);
    auto.pararVarias(lista);
    lista.forEach(id => embutidor.fechar(id, true));
  });
  ipcMain.on('sessao:auto', (e, conId, tvid, senha) => { if (confiavel(e) && autoLigado) auto.iniciar(conId, { tvid, senha }); });
  ipcMain.on('config:auto', (e, b) => { if (!confiavel(e)) return; autoLigado = !!b; if (!autoLigado) auto.pararTodas(); });
  ipcMain.on('config:sessao-em-aba', (e, b) => { if (confiavel(e)) sessaoEmAba = !!b; });

  // Senha do TeamViewer: vai para a área de transferência e sai de lá sozinha em 1 minuto (se ainda for ela que estiver copiada)
  let senhaCopiada = '', tLimpar = null;
  const limparSenhaCopiada = () => { try { if (senhaCopiada && clipboard.readText() === senhaCopiada) clipboard.clear(); } catch (x) { /* */ } senhaCopiada = ''; };
  ipcMain.handle('copiar-senha', (e, t) => {
    if (!confiavel(e)) return false;
    senhaCopiada = String(t == null ? '' : t).slice(0, 100); if (!senhaCopiada) return false;
    clipboard.writeText(senhaCopiada); clearTimeout(tLimpar); tLimpar = setTimeout(limparSenhaCopiada, 60000);
    return true;
  });
  app.on('before-quit', limparSenhaCopiada);
  ipcMain.handle('app:info', e => confiavel(e) ? { versao: app.getVersion(), pasta: app.getPath('userData'), empacotado: app.isPackaged } : null);
  ipcMain.handle('backup:agora', e => confiavel(e) ? dados.backup(true) : { ok: false });
  ipcMain.handle('pasta:abrir', e => { if (confiavel(e)) shell.openPath(app.getPath('userData')); return true; });
  ipcMain.handle('upd:novidades', e => confiavel(e) ? atu.novidades() : []);
  ipcMain.handle('upd:situacao', e => confiavel(e) ? atu.situacao() : null);
  ipcMain.handle('upd:verificar', e => confiavel(e) ? atu.verificar() : { ok: false });
  ipcMain.handle('upd:status', e => confiavel(e) ? atu.status() : null);
  ipcMain.handle('upd:aplicar', async e => { if (!confiavel(e)) return { ok: false }; try { return await atu.aplicar(() => app.quit()); } catch (x) { return { ok: false, erro: x.message }; } });

  app.whenReady().then(() => {
    dados.init(app.getPath('userData'));
    dados.backup(false);                       // backup ao abrir (um por dia; guarda os últimos 14)
    prepararSessao();
    criarJanela(); menu();
    atu.agendar();
    win.webContents.once('did-finish-load', () => {
      const r = atu.resultado();               // resultado da atualização que acabou de acontecer
      if (r) dialog.showMessageBox(win, r.ok
        ? { type: 'info', title: 'Atualização concluída', message: 'O Cliente Acessos foi atualizado para a versão ' + r.versao + '.' }
        : { type: 'warning', title: 'Atualização não concluída', message: String(r.erro || 'A atualização falhou.') });
    });
  });
  app.on('will-quit', () => { try { dados.backup(false); } catch (e) { /* */ } });   // depois que a tela gravou os dados ao fechar
  app.on('window-all-closed', () => app.quit());
}
