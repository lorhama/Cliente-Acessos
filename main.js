// Cliente Acessos — painel de acessos remotos por loja. Janela principal (Electron).
// A tela (renderer) mostra as lojas e abre o Web Client do TeamViewer em abas (<webview>) dentro do próprio programa.
const { app, BrowserWindow, Menu, dialog, shell, ipcMain, session, clipboard, webContents, WebContentsView } = require('electron');
const path = require('path');
const fs = require('fs');
const dados = require('./dados');
const atu = require('./atualizador');
const { HOSTS_OK, HOSTS_LOGIN, hostDe, ehHttps, urlTeamViewerOk, limparUA, cookiePersistente, bloquearSaidaParaConta } = require('./util');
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
      prefs.backgroundThrottling = false;   // a aba principal tem de continuar "batendo" mesmo fora de vista: as sessões dependem dela
      if (params.partition !== PARTICAO || !urlTeamViewerOk(params.src)) e.preventDefault();
    });
    if (wc.getType() === 'webview') tratarJanelas(wc);
  });

  // Janelas que o Web Client abre (a sessão remota, login com Google/Microsoft/Apple, transferência de arquivos). Só TeamViewer e os
  // sites de login são aceitos; o resto vai para o navegador. A janela da sessão fica DENTRO da aba da conexão (embutidor);
  // se a opção estiver desligada, ou der erro, abre numa janela separada como antes.
  // Diagnóstico de "A aba principal foi fechada!": o registro mostra se a aba principal ou uma janela de sessão navegou, travou ou foi destruída.
  // Só tipo, caminho (primeiro trecho) e motivo; nunca ID, senha ou endereço completo. Também desliga a economia de energia do Chromium para
  // essas páginas (uma aba principal "em segundo plano" poderia atrasar o sinal de vida que as sessões esperam dela).
  function observar(wc) {
    const nome = wc.getType() === 'webview' ? 'aba principal' : 'janela da sessão', id = wc.id;
    const cam = u => { try { const x = new URL(u); return x.hostname + '/' + (x.pathname.split('/')[1] || ''); } catch (e) { return '?'; } };
    const quem = () => { let c = null; try { c = nome === 'aba principal' ? null : embutidor.dono(id); } catch (e) { /* */ } return (c ? String(c).slice(0, 8) : '-') + ' '; };
    try { if (typeof wc.setBackgroundThrottling === 'function') wc.setBackgroundThrottling(false); } catch (e) { /* versão sem a função */ }
    try {
      wc.on('did-start-navigation', (e, ...r) => {
        const url = (e && e.url) || r[0]; const raiz = e && typeof e.isMainFrame === 'boolean' ? e.isMainFrame : r[2];
        if (raiz) registrarAuto(quem() + nome + ' navegando para ' + cam(url));
      });
      if (nome === 'aba principal') {
        // segura a aba principal enquanto há sessões abertas: o Web Client a mandou para a página da conta (login/verificação) e derrubou a sessão
        const segurar = (ev, ...r) => {
          const url = (ev && ev.url) || (typeof r[0] === 'string' ? r[0] : '');
          let n = 0; try { n = embutidor.quantas(); } catch (x) { /* */ }
          if (!bloquearSaidaParaConta(url, n)) return;
          try { ev.preventDefault(); } catch (x) { /* */ }
          registrarAuto('aba principal: o Web Client quis ir para ' + cam(url) + ' com ' + n + ' sessão(ões) aberta(s); bloqueado para não derrubá-las');
          enviarMenu('login-bloqueado');
        };
        wc.on('will-navigate', segurar);
        wc.on('will-redirect', segurar);
        // quando ela chega na página da conta, o registro diz quais cookies o programa tem (só nome, site e validade; nunca o valor)
        wc.on('did-start-navigation', (e, ...r) => { const url = (e && e.url) || r[0]; if (/^account\./i.test(hostDe(url))) resumoCookies(); });
      }
      wc.on('render-process-gone', (_e, d) => registrarAuto(quem() + nome + ': o processo da página terminou (' + String((d && d.reason) || '?').slice(0, 40) + ')'));
      wc.on('unresponsive', () => registrarAuto(quem() + nome + ' parou de responder'));
      wc.on('responsive', () => registrarAuto(quem() + nome + ' voltou a responder'));
      wc.once('destroyed', () => registrarAuto(quem() + nome + ' foi fechada(o)'));
    } catch (e) { /* */ }
  }
  async function resumoCookies() {
    try {
      const lista = await session.fromPartition(PARTICAO).cookies.get({});
      const tv = lista.filter(c => HOSTS_OK.test(String(c.domain || '').replace(/^\./, '')));
      const txt = tv.slice(0, 40).map(c => String(c.domain || '').replace(/^\./, '').replace(/\.?teamviewer\.com$/i, '') + ':' + String(c.name).slice(0, 40) + ':' +
        (c.session ? 'sessão' : Math.round(((c.expirationDate || 0) * 1000 - Date.now()) / 86400000) + 'd')).join(' | ');
      registrarAuto('cookies do TeamViewer (' + tv.length + '): ' + txt);
    } catch (e) { /* */ }
  }
  // sinal de vida da aba principal enquanto há janelas de sessão: a cada 20 s confere se ela responde (visibilidade e foco são só "visible/hidden" e true/false)
  let ultimoBatimento = '', tBatimento = 0;
  setInterval(async () => {
    try {
      const n = embutidor.quantas(); if (!n) { ultimoBatimento = ''; return; }
      const pid = embutidor.principalId();
      let txt;
      const w = pid == null ? null : webContents.fromId(pid);
      if (!w || w.isDestroyed()) txt = 'aba principal: não existe mais';
      else {
        const r = await Promise.race([w.executeJavaScript('document.visibilityState + "/" + document.hasFocus()').catch(() => 'erro'), new Promise(ok => setTimeout(() => ok('sem resposta em 3 s'), 3000))]);
        txt = 'aba principal: ' + String(r).slice(0, 40);
      }
      txt += ' · ' + n + ' janela(s) de sessão';
      if (txt !== ultimoBatimento || Date.now() - tBatimento > 300000) { ultimoBatimento = txt; tBatimento = Date.now(); registrarAuto('sinal de vida: ' + txt); }
    } catch (e) { /* */ }
  }, 20000);

  function tratarJanelas(wc) {
    observar(wc);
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

  // O programa NÃO tem barra de menus: ela captura teclas antes de chegarem na sessão remota (F11, Ctrl+Mais/Menos/0, Alt, F10 abrem
  // menu ou ação do programa em vez de ir para o computador do cliente). O menu abre pelo botão "Menu" do menu lateral, sem nenhum atalho.
  function modeloMenu() {
    const zoom = d => { try { const w = win.webContents; w.setZoomLevel(Math.max(-3, Math.min(4, w.getZoomLevel() + d))); } catch (x) { /* */ } };
    return [
      { label: 'Fazer backup agora', click: () => enviarMenu('backup') },
      { label: 'Abrir pasta de dados e backups', click: () => shell.openPath(app.getPath('userData')) },
      { label: 'Iniciar com o Windows', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin, click: m => app.setLoginItemSettings({ openAtLogin: m.checked }) },
      { type: 'separator' },
      { label: 'Modo foco (Ctrl+Shift+F)', click: () => enviarMenu('foco') },
      { label: 'Tela cheia do Windows', click: () => { try { win.setFullScreen(!win.isFullScreen()); } catch (x) { /* */ } } },
      { label: 'Aumentar o programa', click: () => zoom(0.5) }, { label: 'Diminuir o programa', click: () => zoom(-0.5) },
      { label: 'Tamanho normal', click: () => { try { win.webContents.setZoomLevel(0); } catch (x) { /* */ } } },
      { type: 'separator' },
      { label: 'Verificar atualização…', click: () => enviarMenu('atualizacao') },
      { label: 'Novidades da versão', click: () => enviarMenu('novidades') },
      { label: 'Sobre o Cliente Acessos', click: () => enviarMenu('sobre') },
      { type: 'separator' }, { label: 'Sair', click: () => app.quit() },
    ];
  }
  function menu() { Menu.setApplicationMenu(null); }

  function criarJanela() {
    win = new BrowserWindow({
      width: 1400, height: 860, minWidth: 960, minHeight: 600, title: 'Cliente Acessos', backgroundColor: '#11151b',
      icon: path.join(__dirname, 'build', 'icon.png'),
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: true },
    });
    try { win.removeMenu(); win.setMenuBarVisibility(false); } catch (x) { /* */ }
    // Só a tela do programa (não a sessão remota) trata este atalho; com o foco na sessão, TODAS as teclas vão para o computador do cliente.
    win.webContents.on('before-input-event', (ev, input) => {
      if (input.type === 'keyDown' && input.control && input.shift && !input.alt && !input.meta && String(input.key).toLowerCase() === 'f') { ev.preventDefault(); enviarMenu('foco'); }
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
      embutidor.principal(g.id); auto.esfriar();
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
  // Modo foco: a barra de menus do Windows (Sistema/Exibir/Ajuda) some e volta com a tecla Alt; ao sair do modo ela fica fixa de novo
  ipcMain.on('menu:abrir', e => { if (!confiavel(e) || !win || win.isDestroyed()) return; try { Menu.buildFromTemplate(modeloMenu()).popup({ window: win }); } catch (x) { /* */ } });
  ipcMain.on('janela:foco', (e, on) => {
    if (!confiavel(e) || !win || win.isDestroyed()) return;
    try { win.setAutoHideMenuBar(!!on); win.setMenuBarVisibility(!on); } catch (x) { /* */ }
  });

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
  // As páginas do TeamViewer têm aviso de "sair desta página?" (beforeunload). Sem tratar o evento o Electron cancela o fechamento em silêncio:
  // foi o que fez o programa levar 88 s para fechar na atualização 1.0.12 -> 1.0.13 (o atualizador teve de encerrar os processos à força).
  app.on('web-contents-created', (e, wc) => { wc.on('will-prevent-unload', ev => { try { ev.preventDefault(); } catch (x) { /* */ } }); });
  // Ao fechar o programa as sessões somem primeiro (o TeamViewer mostraria "A aba principal foi fechada!" em cada uma) e, se algo ainda
  // prender o programa, ele sai por conta própria depois de 6 s (o backup é feito antes).
  let saindo = false;
  app.on('before-quit', () => {
    try { embutidor.esconder(); } catch (x) { /* */ }
    if (saindo) return; saindo = true;
    const t = setTimeout(() => { try { dados.backup(false); } catch (x) { /* */ } try { app.exit(0); } catch (x) { /* */ } }, 6000);
    try { t.unref(); } catch (x) { /* */ }
  });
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
