'use strict';
// Tela do Cliente Acessos: menu lateral com as lojas, conexões do TeamViewer da loja e sessões do Web Client em abas.
// Tudo é montado com textContent (nunca innerHTML com dados digitados), então nome/observação não executam nada.

const api = window.acessosApi;   // exposto pelo preload (nome diferente de 'api' de propósito: ver preload.js)
const $ = id => document.getElementById(id);
const HOSTS_OK = /(^|\.)(teamviewer\.com|tvwebservices\.org)$/i;
const URL_PADRAO = 'https://web.teamviewer.com/';
const STATUS = { 'em-andamento': 'Em andamento', aguardando: 'Aguardando', concluido: 'Concluído' };
const FILTROS = [['todas', 'Todas'], ['em-andamento', 'Em andamento'], ['aguardando', 'Aguardando'], ['concluido', 'Concluídas']];
const FASES = { ocioso: 'Pronto', baixando: 'Baixando a nova versão…', conferindo: 'Conferindo o pacote (SHA-256 e assinatura)…', iniciando: 'Iniciando o atualizador…', reiniciando: 'O programa vai fechar e abrir sozinho com a nova versão…', erro: 'A atualização não foi concluída.' };

let D = null;                 // dados (lojas, historico, config, ui)
let info = { versao: '', pasta: '', empacotado: false };
const sessoes = new Map();    // conId -> { conId, lojaId, apelido, tvid, histId, inicio, estado, autoTxt, popups, tevePopup, pendente }
let principal = null;         // { wv, pronta }: a ÚNICA aba principal do Web Client; todas as sessões saem dela (ver garantirPrincipal)
const abaDaLoja = {};         // lojaId -> 'lista' | 'hist' | 'principal' | conId
let editLoja = null, editCon = null, pollUpd = null;

// ---------- utilidades ----------
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  kids.flat().forEach(c => { if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c))); });
  return e;
}
const novoId = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36);
const fmtId = t => String(t || '').replace(/\D/g, '').replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
function fmtDur(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return s + ' s';
  const m = Math.floor(s / 60);
  if (m < 60) return m + ' min';
  return Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') + ' min';
}
function fmtCron(ms) { const s = Math.max(0, Math.floor(ms / 1000)); return Math.floor(s / 3600) + ':' + String(Math.floor(s % 3600 / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); }
const fmtData = iso => { const d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); };
const urlOk = u => { try { const x = new URL(u); return x.protocol === 'https:' && HOSTS_OK.test(x.hostname); } catch (e) { return false; } };
const lojaAtual = () => D.lojas.find(l => l.id === D.ui.sel) || null;
const tituloLoja = l => 'Farmácia ' + l.codigo + (l.nome ? ' · ' + l.nome : '');
const abertasDaLoja = id => [...sessoes.values()].filter(s => s.lojaId === id);
function abaAtual() {
  const l = lojaAtual(); if (!l) return 'lista';
  const a = abaDaLoja[l.id] || 'lista';
  return (a === 'lista' || a === 'hist' || (a === 'principal' && principal) || sessoes.has(a)) ? a : 'lista';
}
// O que a aba de uma conexão mostra: a sessão remota (janela embutida), a fila/aviso, ou o Web Client principal (conectando ou manual)
function modoDaAba(s) {
  if (s.popups > 0) return 'sessao';
  if (s.estado === 'fila' || s.estado === 'encerrada') return 'espera';
  return 'principal';
}
let tt = 0;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), Math.max(4200, Math.min(15000, msg.length * 60))); }

let tSalvar = 0;
function persistir() { clearTimeout(tSalvar); tSalvar = setTimeout(() => api.salvar(D).then(r => { if (r && r.ok === false) toast('Não foi possível gravar os dados: ' + (r.erro || 'erro desconhecido')); }), 250); }

// ---------- menu lateral ----------
function renderChips() {
  const box = $('chips'); box.replaceChildren();
  FILTROS.forEach(([k, nome]) => {
    const n = k === 'todas' ? D.lojas.length : D.lojas.filter(l => l.status === k).length;
    box.append(h('button', { class: 'chip', type: 'button', 'aria-pressed': String(D.ui.filtro === k), onclick: () => { D.ui.filtro = k; persistir(); render(); } }, nome + ' (' + n + ')'));
  });
}
function renderLista() {
  const q = $('busca').value.trim().toLowerCase();
  const nav = $('lista'); nav.replaceChildren();
  const itens = D.lojas.filter(l => (D.ui.filtro === 'todas' || l.status === D.ui.filtro) &&
    (!q || (l.codigo + ' ' + l.nome + ' ' + l.servico).toLowerCase().includes(q)));
  if (!itens.length) nav.append(h('div', { class: 'vazio-lista' }, D.lojas.length ? 'Nenhuma loja neste filtro.' : 'Nenhuma loja ainda. Clique em “+ Nova loja”.'));
  itens.forEach(l => {
    const ab = abertasDaLoja(l.id).length;
    nav.append(h('button', { class: 'item' + (l.id === D.ui.sel ? ' ativo' : ''), type: 'button', 'aria-current': l.id === D.ui.sel ? 'true' : null, onclick: () => selecionar(l.id) },
      h('span', { class: 'dot ' + l.status, title: STATUS[l.status] }),
      h('span', { class: 'item-txt' },
        h('strong', null, 'Loja ' + l.codigo + (l.nome ? ' · ' + l.nome : '')),
        h('small', null, (l.servico || 'Sem serviço') + ' · ' + STATUS[l.status])),
      h('span', { class: 'count' + (ab ? ' aberta' : ''), title: ab ? ab + ' sessão(ões) aberta(s)' : l.conexoes.length + ' conexão(ões)' }, ab ? ab + ' ●' : l.conexoes.length)));
  });
}
function selecionar(id) { D.ui.sel = id; persistir(); render(); }

// ---------- topo, abas, faixa ----------
function renderTopo() {
  const t = $('topo'); t.replaceChildren();
  const l = lojaAtual();
  if (!l) {
    t.append(h('div', null, h('h2', null, 'Bem-vinda ao Cliente Acessos'),
      h('div', { class: 'meta' }, D.lojas.length ? 'Escolha uma loja no menu à esquerda.' : 'Cadastre a primeira loja para começar.')));
    return;
  }
  const sel = h('select', { 'aria-label': 'Status da loja', onchange: e => { l.status = e.target.value; persistir(); render(); } },
    Object.entries(STATUS).map(([k, v]) => h('option', { value: k, selected: l.status === k }, v)));
  t.append(
    h('div', null, h('h2', null, tituloLoja(l)),
      h('div', { class: 'meta' }, h('span', { class: 'badge ' + l.status }, STATUS[l.status]), l.servico ? '· ' + l.servico : '')),
    h('div', { class: 'head-actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => definirFoco(true), title: 'Esconde o menu lateral e o cabeçalho para a sessão ocupar a janela (Ctrl+Shift+F). A barra de menus do Windows volta com a tecla Alt.' }, 'Modo foco'),
      h('label', { class: 'status-sel' }, 'Status', sel),
      h('button', { class: 'btn', type: 'button', onclick: () => abrirLoja(l) }, 'Editar'),
      h('button', { class: 'btn danger', type: 'button', onclick: () => excluirLoja(l) }, 'Excluir')));
}
function renderAbas() {
  const box = $('abas'); box.replaceChildren();
  const l = lojaAtual(); if (!l) return;
  const a = abaAtual();
  box.append(h('button', { class: 'aba' + (a === 'lista' ? ' ativa' : ''), type: 'button', onclick: () => irAba('lista') }, 'Conexões (' + l.conexoes.length + ')'));
  box.append(h('button', { class: 'aba' + (a === 'hist' ? ' ativa' : ''), type: 'button', onclick: () => irAba('hist') }, 'Histórico'));
  if (principal) box.append(h('button', { class: 'aba' + (a === 'principal' ? ' ativa' : ''), type: 'button', onclick: () => irAba('principal'), title: 'O Web Client do TeamViewer que mantém todas as sessões abertas' }, 'TeamViewer principal'));
  abertasDaLoja(l.id).forEach(s => box.append(
    h('div', { class: 'aba' + (a === s.conId ? ' ativa' : ''), role: 'tab', tabindex: '0', title: s.apelido + ' · ' + fmtId(s.tvid), onclick: () => irAba(s.conId) },
      h('span', { class: 'pt' }), s.apelido, h('span', { class: 'tid' }, ' · ' + fmtId(s.tvid)),
      h('span', { class: 'x', title: 'Fechar sessão', onclick: e => { e.stopPropagation(); fecharSessao(s.conId, true); } }, '×'))));
  const bFoco = h('button', { class: 'aba aba-foco', type: 'button', onclick: () => definirFoco(!emFoco()), title: emFoco() ? 'Sair do modo foco: volta o menu lateral e o cabeçalho (Ctrl+Shift+F)' : 'Esconde o menu lateral e o cabeçalho (Ctrl+Shift+F)' }, emFoco() ? '⤡ Sair do foco' : '⤢ Modo foco');
  if (emFoco()) box.prepend(bFoco); else box.append(bFoco);   // no foco o botão fica sempre à esquerda, onde nunca sai da tela
}
// Modo foco: só as abas e os botões da sessão ficam por cima da tela remota; o resto da janela é dela
const emFoco = () => document.body.classList.contains('foco');
function definirFoco(on) {
  on = !!on; if (on === emFoco()) return;
  document.body.classList.toggle('foco', on);
  D.config.modoFoco = on; persistir(); api.modoFoco(on);
  render();
}
function irAba(a) { const l = lojaAtual(); if (!l) return; abaDaLoja[l.id] = a; render(); }
function renderFaixa() {
  const f = $('faixa'); f.replaceChildren();
  const l = lojaAtual();
  if (l && principal && abaAtual() === 'principal') {
    f.hidden = false;
    f.append(h('span', null, h('b', null, 'Aba principal do TeamViewer.'), ' Ela mantém todas as sessões abertas: se for recarregada, todas acabam.'),
      h('span', { class: 'espaco' }),
      h('button', { class: 'btn danger', type: 'button', onclick: fecharTodasAsSessoes, title: 'Encerra as sessões de todas as lojas' }, 'Fechar todas as sessões'),
      h('button', { class: 'btn danger', type: 'button', onclick: recarregarPrincipal }, 'Recarregar'));
    return;
  }
  const s = sessoes.get(abaAtual());
  f.hidden = !s || !l;
  if (!s || !l) return;
  const c = l.conexoes.find(x => x.id === s.conId);
  f.append(
    h('span', { class: 'info' }, h('span', { class: 'ident' }, 'Sessão ', h('b', null, s.apelido), ' · ID ', h('b', null, fmtId(s.tvid)), ' · '), 'aberta há ', h('b', { id: 'tempo' }, fmtCron(Date.now() - s.inicio))),
    h('span', { class: 'espaco' }),
    h('span', { class: 'auto', 'data-auto': s.conId, title: s.autoTxt || TEXTO_MANUAL }, s.autoTxt || TEXTO_MANUAL),
    h('button', { class: 'btn', type: 'button', onclick: () => reconectar(s), title: 'Encerra a sessão desta conexão (se houver) e conecta de novo' }, 'Reconectar'),
    h('button', { class: 'btn', type: 'button', onclick: () => copiarId(s.tvid) }, 'Copiar ID'),
    h('button', { class: 'btn', type: 'button', onclick: () => copiarSenha(c), disabled: !(c && c.senha) }, 'Copiar senha'),
    h('button', { class: 'btn danger', type: 'button', onclick: () => fecharSessao(s.conId, true) }, 'Fechar sessão'));
}
setInterval(() => { const s = sessoes.get(abaAtual()), t = $('tempo'); if (s && t) t.textContent = fmtCron(Date.now() - s.inicio); }, 1000);

// ---------- conteúdo: conexões e histórico ----------
function renderViews() {
  const l = lojaAtual(), a = abaAtual();
  $('viewLista').hidden = !!l && a !== 'lista';
  $('viewHist').hidden = !(l && a === 'hist');
  renderEspera(l, a);
  const v = $('viewLista'); v.replaceChildren();
  if (!l) {
    v.append(h('div', { class: 'vazio' }, h('h3', null, D.lojas.length ? 'Nenhuma loja selecionada' : 'Nenhuma loja cadastrada'),
      h('div', null, 'Cada loja guarda os TeamViewers do atendimento. As sessões abrem em abas aqui dentro.'),
      h('p', null, h('button', { class: 'btn primary', type: 'button', onclick: () => abrirLoja(null) }, '+ Nova loja'))));
    return;
  }
  if (a === 'lista') {
    const abertas = abertasDaLoja(l.id).length;
    v.append(h('div', { class: 'toolbar' },
      h('button', { class: 'btn primary', type: 'button', onclick: () => abrirCon(null) }, '+ Novo TeamViewer'),
      h('button', { class: 'btn', type: 'button', disabled: !l.conexoes.length || abertas === l.conexoes.length, onclick: () => conectarTodos(l) }, 'Conectar todos'),
      h('button', { class: 'btn danger', type: 'button', disabled: !abertas, title: 'Encerra todas as sessões desta loja, as abertas e as que esperam na fila', onclick: () => fecharTodasDaLoja(l) },
        abertas > 1 ? 'Fechar todas (' + abertas + ')' : 'Fechar todas')));
    const cards = h('div', { class: 'cards' });
    if (!l.conexoes.length) cards.append(h('div', { class: 'vazio' }, h('h3', null, 'Nenhum TeamViewer nesta loja'), h('div', null, 'Adicione o ID de cada computador que você atende (caixa, servidor, retaguarda…).')));
    l.conexoes.forEach(c => {
      const aberta = [...sessoes.values()].find(s => s.conId === c.id);
      cards.append(h('div', { class: 'card' },
        h('div', { class: 'card-top' }, h('h3', null, c.apelido),
          h('div', { class: 'card-menu' },
            h('button', { class: 'mini', type: 'button', onclick: () => abrirCon(c) }, 'Editar'),
            h('button', { class: 'mini', type: 'button', onclick: () => excluirCon(l, c) }, 'Excluir'))),
        h('div', { class: 'tvid' }, fmtId(c.tvid)),
        h('p', { class: 'obs' }, c.obs || ''),
        h('div', { class: 'senha-info' }, c.senha ? 'Senha salva' : 'Sem senha salva'),
        h('div', { class: 'card-actions' },
          h('button', { class: 'btn primary', type: 'button', onclick: () => abrirSessao(l, c) }, aberta ? 'Ir para a sessão' : 'Conectar'),
          h('button', { class: 'btn', type: 'button', onclick: () => copiarId(c.tvid) }, 'Copiar ID'),
          h('button', { class: 'btn', type: 'button', disabled: !c.senha, onclick: () => copiarSenha(c) }, 'Copiar senha'))));
    });
    v.append(cards);
  }
  if (a === 'hist') renderHist(l);
}
function renderHist(l) {
  const v = $('viewHist'); v.replaceChildren();
  const hs = D.historico.filter(x => x.lojaId === l.id).slice().reverse();
  v.append(h('div', { class: 'toolbar' }, h('button', { class: 'btn danger', type: 'button', disabled: !hs.length, onclick: () => limparHist(l) }, 'Limpar histórico desta loja')));
  if (!hs.length) { v.append(h('div', { class: 'vazio' }, h('h3', null, 'Sem atendimentos registrados'), h('div', null, 'Cada sessão aberta aqui entra no histórico com início, fim e duração.'))); return; }
  const tb = h('tbody');
  hs.forEach(x => {
    const ini = new Date(x.inicio).getTime(), fim = x.fim ? new Date(x.fim).getTime() : NaN;
    const aberta = [...sessoes.values()].some(s => s.histId === x.id);
    tb.append(h('tr', null, h('td', null, x.apelido), h('td', null, fmtData(x.inicio)),
      h('td', null, aberta ? 'em andamento' : (x.fim ? fmtData(x.fim) : 'sem registro')),
      h('td', null, !isNaN(fim) && !isNaN(ini) ? fmtDur(fim - ini) : '—')));
  });
  v.append(h('table', { class: 'tabela' }, h('thead', null, h('tr', null, ['Conexão', 'Início', 'Fim', 'Duração'].map(t => h('th', null, t)))), tb));
}
function limparHist(l) {
  if (!confirm('Apagar o histórico de atendimentos da loja ' + l.codigo + '?')) return;
  const abertas = new Set(abertasDaLoja(l.id).map(s => s.histId));
  D.historico = D.historico.filter(x => x.lojaId !== l.id || abertas.has(x.id));
  persistir(); render();
}

// ---------- palco: mostra só a sessão da aba ativa ----------
// O Web Client principal (webview) aparece na aba "TeamViewer principal" e na aba da conexão que ainda está conectando (ou em modo manual).
// A sessão remota de cada conexão é uma janela embutida que o programa posiciona sobre o palco (ver enviarPalco).
function atualizarPalco() {
  if (!principal) return;
  const l = lojaAtual(), a = abaAtual(), s = sessoes.get(a);
  const ver = !!l && (a === 'principal' || (!!s && s.lojaId === l.id && modoDaAba(s) === 'principal'));
  principal.wv.classList.toggle('visivel', ver);
}
// Aba "na fila" ou "sessão encerrada": aviso no lugar da sessão
function renderEspera(l, a) {
  const v = $('viewEspera'); v.replaceChildren();
  const s = l ? sessoes.get(a) : null;
  v.hidden = !(s && s.lojaId === l.id && modoDaAba(s) === 'espera');
  if (v.hidden) return;
  const fila = s.estado === 'fila';
  v.append(h('div', { class: 'vazio' }, h('h3', null, fila ? 'Na fila para conectar' : 'Sessão encerrada'),
    h('div', null, s.autoTxt || (fila ? TEXTOS_FILA : 'A sessão desta conexão acabou. Use “Reconectar” para abrir de novo.')),
    h('p', null, h('button', { class: 'btn', type: 'button', onclick: () => irAba('principal') }, 'Ver o TeamViewer principal'))));
}
const TEXTOS_FILA = 'O TeamViewer conecta uma sessão por vez; começo assim que a conexão da frente terminar.';
function render() {
  renderChips(); renderLista(); renderTopo(); renderAbas(); renderFaixa(); renderViews(); atualizarPalco();
  requestAnimationFrame(enviarPalco);
}
// Diz ao programa qual conexão está na frente e onde fica a área da aba: a sessão remota (janela do Web Client) é posicionada ali
let ultimoPalco = '';
function enviarPalco() {
  if (!D) return;   // os dados ainda estão carregando
  const l = lojaAtual(), s = l ? sessoes.get(abaAtual()) : null, r = $('stage').getBoundingClientRect();
  const p = { conId: s && s.lojaId === l.id ? s.conId : null, x: r.left, y: r.top, w: r.width, h: r.height };
  const k = JSON.stringify(p); if (k === ultimoPalco) return; ultimoPalco = k;
  api.palco(p);
}
window.addEventListener('resize', enviarPalco);
new ResizeObserver(enviarPalco).observe($('stage'));
// janela de diálogo aberta (nova loja, configurações...): a sessão remota fica escondida enquanto ela estiver aberta
let modalAnterior = false;
function enviarModal() { const m = !!document.querySelector('dialog[open]'); if (m !== modalAnterior) { modalAnterior = m; api.modal(m); } }
new MutationObserver(enviarModal).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });

// ---------- sessões do Web Client ----------
function copiarSenha(c) {
  if (!c || !c.senha) { toast('Esta conexão não tem senha salva. Use “Editar” para colocar.'); return; }
  api.copiarSenha(c.senha); toast('Senha copiada. Cole no campo de senha; ela sai da área de transferência em 1 minuto.');
}
function copiarId(tvid) { api.copiar(String(tvid).replace(/\D/g, '')); toast('ID ' + fmtId(tvid) + ' copiado.'); }
const TEXTO_MANUAL = 'Cole o ID (Ctrl+V) no Web Client; na tela da senha, use “Copiar senha”.';
function conDaSessao(s) { const l = D.lojas.find(x => x.id === s.lojaId); return l ? l.conexoes.find(x => x.id === s.conId) : null; }
function atualizarAutoTxt(s) { const el = document.querySelector('[data-auto="' + s.conId + '"]'); if (el) { el.textContent = s.autoTxt || TEXTO_MANUAL; el.title = el.textContent; } }
// Conexão automática: o programa preenche o ID, clica em Conectar e digita a senha salva (ver autoconectar.js). Usa os dados atuais da conexão.
function iniciarAuto(s) {
  const c = conDaSessao(s);
  if (!c || D.config.conexaoAuto === false) { s.estado = ''; s.autoTxt = ''; atualizarAutoTxt(s); return; }
  s.estado = 'preparando'; s.autoTxt = 'Preparando a conexão automática…'; atualizarAutoTxt(s);
  api.autoConectar(c.id, c.tvid, c.senha || '');
}
// A aba principal do Web Client é UMA só para todas as conexões: o TeamViewer só mantém várias sessões ao mesmo tempo quando todas saem
// da mesma aba principal (uma segunda aba principal derruba as sessões da primeira: "A aba principal foi fechada!").
const IDADE_MAXIMA_PRINCIPAL = 30 * 60 * 1000;   // aba principal parada (sem sessões) há mais que isso: recarrega antes de conectar, para não pegar um login vencido
function garantirPrincipal() {
  if (principal) return principal;
  const wv = document.createElement('webview');
  wv.className = 'sessao principal';
  wv.setAttribute('partition', 'persist:teamviewer');   // mesmo login entre as aberturas do programa
  wv.setAttribute('allowpopups', '');
  wv.addEventListener('did-fail-load', e => { if (e.isMainFrame && e.errorCode !== -3) toast('Não foi possível carregar o Web Client (' + (e.errorDescription || 'erro') + '). Confira a internet.'); });
  wv.addEventListener('render-process-gone', () => { if (principal) principal.desde = 0; if (sessoes.size) toast('A aba principal do TeamViewer parou de responder; as sessões abertas podem ter acabado. Use “Reconectar” em cada conexão.'); });
  // o endereço precisa estar definido ANTES de entrar na tela: é nesse momento que o programa confere partição e endereço
  wv.setAttribute('src', urlOk(D.config.urlWebClient) ? D.config.urlWebClient : URL_PADRAO);
  const p = principal = { wv, pronta: false, desde: Date.now() };
  // quando a aba principal carrega, o programa fica sabendo qual é ela (as janelas que ela abrir, como as sessões remotas, vão para as abas)
  wv.addEventListener('dom-ready', () => {
    if (p.pronta || principal !== p) return;
    try { api.registrarPrincipal(wv.getWebContentsId()); p.pronta = true; p.desde = Date.now(); } catch (e) { return; /* tenta de novo no próximo carregamento */ }
    sessoes.forEach(s => { if (s.pendente) { s.pendente = false; iniciarAuto(s); } });   // na ordem em que as abas foram abertas
  });
  $('stage').append(wv);
  return p;
}
// A aba principal fica aberta (carregada) desde que o programa abre, mesmo sem sessões: a primeira conexão não espera o Web Client carregar.
// Se ficou parada há muito tempo, recarrega antes da próxima conexão (só quando não há nenhuma sessão, porque recarregar derruba todas).
function renovarPrincipalSeVelha() {
  if (!principal || !principal.pronta || sessoes.size || Date.now() - principal.desde < IDADE_MAXIMA_PRINCIPAL) return;
  principal.pronta = false;
  try { principal.wv.reload(); } catch (e) { principal.pronta = true; }
}
function recarregarPrincipal() {
  if (!principal) return;
  if (sessoes.size && !confirm('Recarregar a aba principal encerra TODAS as sessões abertas. Continuar?')) return;
  sessoes.forEach(s => { api.sessaoFechada(s.conId, false); s.popups = 0; s.tevePopup = false; s.estado = ''; s.autoTxt = ''; });
  try { principal.wv.reload(); } catch (e) { toast('Não foi possível recarregar agora.'); return; }
  sessoes.forEach(s => { s.pendente = true; });
  principal.pronta = false;   // quando a página carregar de novo, as conexões entram na fila outra vez
  render();
}
function criarSessao(l, c) {
  const s = { conId: c.id, lojaId: l.id, apelido: c.apelido, tvid: c.tvid, histId: '', inicio: Date.now(), estado: '', autoTxt: '', popups: 0, tevePopup: false, pendente: false };
  renovarPrincipalSeVelha();
  const p = garantirPrincipal();
  const hist = { id: novoId(), lojaId: l.id, conId: c.id, apelido: c.apelido, inicio: new Date().toISOString(), fim: '' };
  D.historico.push(hist);
  s.histId = hist.id;
  sessoes.set(c.id, s);
  if (p.pronta) iniciarAuto(s); else s.pendente = true;   // a fila anda na ordem em que as conexões foram abertas
  return s;
}
function abrirSessao(l, c, quieto) {
  if (!sessoes.has(c.id)) {
    criarSessao(l, c);
    if (!quieto) { copiarId(c.tvid); persistir(); }
  }
  abaDaLoja[l.id] = c.id;
  if (!quieto) render();
}
function conectarTodos(l) {
  const antes = abertasDaLoja(l.id).length;
  l.conexoes.forEach(c => abrirSessao(l, c, true));
  const novas = abertasDaLoja(l.id).length - antes;
  if (novas) { copiarId(l.conexoes[0].tvid); abaDaLoja[l.id] = l.conexoes[0].id; }
  persistir(); render();
  toast(novas + ' sessão(ões) aberta(s). ' + (D.config.conexaoAuto !== false
    ? 'Conecto uma de cada vez; as outras esperam na fila. O TeamViewer pode limitar as sessões abertas juntas (em muitas licenças, 3).'
    : 'Em cada aba use “Copiar ID” e cole no Web Client.'));
}
function fecharSessao(conId, perguntar) {
  const s = sessoes.get(conId); if (!s) return;
  fecharVarias([s], perguntar ? 'Fechar a sessão “' + s.apelido + '”? A conexão com o computador do cliente será encerrada.' : '');
}
// Fecha de uma vez as sessões da lista (as abertas e as que ainda esperam na fila): uma pergunta só e o programa para a fila inteira de uma vez,
// para a conexão seguinte não começar a conectar no meio do fechamento. Devolve quantas fechou.
function fecharVarias(lista, pergunta) {
  lista = lista.filter(s => sessoes.get(s.conId) === s);
  if (!lista.length) return 0;
  if (pergunta && !confirm(pergunta)) return 0;
  const fim = new Date().toISOString();
  lista.forEach(s => {
    const hh = D.historico.find(x => x.id === s.histId); if (hh) hh.fim = fim;
    sessoes.delete(s.conId);
    if (abaDaLoja[s.lojaId] === s.conId) abaDaLoja[s.lojaId] = 'lista';
  });
  api.sessaoFechadas(lista.map(s => s.conId));   // fecha as sessões remotas embutidas e tira as conexões da fila
  persistir(); render();
  return lista.length;
}
function fecharTodasDaLoja(l) {
  const ab = abertasDaLoja(l.id); if (!ab.length) return;
  const n = fecharVarias(ab, ab.length === 1
    ? 'Fechar a sessão “' + ab[0].apelido + '”? A conexão com o computador do cliente será encerrada.'
    : 'Fechar as ' + ab.length + ' sessões da loja ' + l.codigo + '? As conexões com os computadores dos clientes serão encerradas.');
  if (n) toast(n + (n === 1 ? ' sessão fechada.' : ' sessões fechadas.'));
}
function fecharTodasAsSessoes() {
  const todas = [...sessoes.values()]; if (!todas.length) return;
  const n = fecharVarias(todas, todas.length === 1
    ? 'Fechar a sessão aberta? A conexão com o computador do cliente será encerrada.'
    : 'Fechar TODAS as ' + todas.length + ' sessões abertas (de todas as lojas)? As conexões com os computadores dos clientes serão encerradas.');
  if (n) toast(n + (n === 1 ? ' sessão fechada.' : ' sessões fechadas.'));
}
// Conecta de novo só esta conexão: encerra a sessão dela (se houver) e volta para a fila. As outras sessões continuam como estão.
function reconectar(s) {
  if (!conDaSessao(s)) return;
  if (s.popups > 0 && !confirm('Encerrar a sessão “' + s.apelido + '” e conectar de novo?')) return;
  api.sessaoFechada(s.conId, false);
  s.popups = 0; s.tevePopup = false; s.estado = ''; s.autoTxt = '';
  if (principal && principal.pronta) iniciarAuto(s); else s.pendente = true;
  render();
}

// ---------- lojas e conexões (janelas) ----------
function abrirLoja(l) {
  editLoja = l ? l.id : null;
  $('tituloLoja').textContent = l ? 'Editar loja' : 'Nova loja';
  const f = $('formLoja');
  f.codigo.value = l ? l.codigo : ''; f.nome.value = l ? l.nome : ''; f.servico.value = l ? l.servico : ''; f.status.value = l ? l.status : 'em-andamento';
  $('dlgLoja').showModal(); f.codigo.focus();
}
$('formLoja').addEventListener('submit', e => {
  e.preventDefault();
  const f = e.target, v = { codigo: f.codigo.value.trim(), nome: f.nome.value.trim(), servico: f.servico.value.trim(), status: f.status.value };
  if (!v.codigo) return;
  let l = D.lojas.find(x => x.id === editLoja);
  if (l) Object.assign(l, v);
  else { l = { id: novoId(), ...v, criadoEm: new Date().toISOString(), conexoes: [] }; D.lojas.push(l); D.ui.sel = l.id; if (D.ui.filtro !== 'todas' && D.ui.filtro !== l.status) D.ui.filtro = 'todas'; }
  $('dlgLoja').close(); persistir(); render();
});
function excluirLoja(l) {
  const ab = abertasDaLoja(l.id).length;
  if (!confirm('Excluir a loja ' + l.codigo + ' com ' + l.conexoes.length + ' conexão(ões) e o histórico dela?' + (ab ? '\n\n' + ab + ' sessão(ões) aberta(s) será(ão) encerrada(s).' : '') + '\n\nIsso não pode ser desfeito (só pelos backups).')) return;
  fecharVarias(abertasDaLoja(l.id), '');
  D.lojas = D.lojas.filter(x => x.id !== l.id);
  D.historico = D.historico.filter(x => x.lojaId !== l.id);
  delete abaDaLoja[l.id];
  D.ui.sel = D.lojas.length ? D.lojas[0].id : null;
  persistir(); render();
}
function mostrarSenha(id, ver) {
  const i = $(id); i.type = ver ? 'text' : 'password';
  const b = document.querySelector('[data-action="ver-senha"][data-alvo="' + id + '"]'); if (b) b.textContent = ver ? 'Ocultar' : 'Mostrar';
}
function ajudaSenha(nova) {
  const a = $('ajudaSenha'); a.replaceChildren();
  a.append(h('span', null, nova ? 'Sugerida: a senha padrão (muda em Configurações). Pode trocar só desta conexão.' : 'Deixe em branco se não quiser guardar a senha desta conexão.'),
    h('button', { class: 'mini', type: 'button', onclick: () => { $('formCon').senha.value = D.config.senhaPadrao; } }, 'Usar a senha padrão'));
}
function abrirCon(c) {
  editCon = c ? c.id : null;
  $('tituloCon').textContent = c ? 'Editar TeamViewer' : 'Novo TeamViewer';
  const f = $('formCon');
  f.apelido.value = c ? c.apelido : ''; f.tvid.value = c ? fmtId(c.tvid) : ''; f.obs.value = c ? c.obs : '';
  f.senha.value = c ? (c.senha || '') : D.config.senhaPadrao;   // nova conexão já vem com a senha padrão sugerida
  mostrarSenha('conSenha', false); ajudaSenha(!c);
  $('dlgCon').showModal(); f.apelido.focus();
}
$('formCon').addEventListener('submit', e => {
  e.preventDefault();
  const l = lojaAtual(); if (!l) return;
  const f = e.target, tvid = f.tvid.value.replace(/\D/g, '');
  if (tvid.length < 8 || tvid.length > 12) { toast('O ID do TeamViewer tem de 8 a 12 números.'); f.tvid.focus(); return; }
  const v = { apelido: f.apelido.value.trim(), tvid, obs: f.obs.value.trim(), senha: f.senha.value.trim() };
  if (!v.apelido) return;
  const c = l.conexoes.find(x => x.id === editCon);
  if (c) { Object.assign(c, v); const s = sessoes.get(c.id); if (s) { s.apelido = v.apelido; s.tvid = tvid; } }
  else l.conexoes.push({ id: novoId(), ...v });
  $('dlgCon').close(); persistir(); render();
});
function excluirCon(l, c) {
  const aberta = sessoes.has(c.id);
  if (!confirm('Excluir o TeamViewer “' + c.apelido + '”?' + (aberta ? '\n\nA sessão aberta dele será encerrada.' : ''))) return;
  if (aberta) fecharSessao(c.id, false);
  l.conexoes = l.conexoes.filter(x => x.id !== c.id);
  persistir(); render();
}

// ---------- configurações, atualização, novidades, sobre ----------
function abrirCfg() { $('conexaoAuto').checked = D.config.conexaoAuto !== false; $('sessaoEmAba').checked = D.config.sessaoEmAba !== false; $('urlWeb').value = D.config.urlWebClient; $('senhaPadrao').value = D.config.senhaPadrao; mostrarSenha('senhaPadrao', false); $('dlgCfg').showModal(); }
function salvarUrl(url) {
  if (!urlOk(url)) { toast('Use um endereço https do teamviewer.com (ex.: ' + URL_PADRAO + ').'); return; }
  D.config.urlWebClient = url; $('urlWeb').value = url; persistir(); toast('Endereço salvo. Vale para as próximas sessões.');
}
async function backupAgora() { const r = await api.backupAgora(); toast(r && r.ok ? 'Backup feito.' : 'Não foi possível fazer o backup' + (r && r.erro ? ': ' + r.erro : '.')); }

function abrirInfo(titulo, corpo) { $('infoTitulo').textContent = titulo; const c = $('infoCorpo'); c.replaceChildren(...corpo); $('dlgInfo').showModal(); }
function listaNotas(notas) {
  return h('ul', { class: 'notas' }, (notas || []).map(n => h('li', null, h('span', { class: 'tipo ' + (n.tipo === 'correcao' ? 'correcao' : 'melhoria') }, n.tipo === 'correcao' ? 'Correção' : 'Melhoria'), n.texto)));
}
async function abrirNovidades() {
  const vs = await api.novidades();
  abrirInfo('Novidades', vs.length ? vs.map(v => h('div', null, h('h3', null, 'Versão ' + v.versao + (v.data ? ' · ' + v.data : '')), listaNotas(v.itens))) : [h('div', null, 'Sem novidades registradas.')]);
}
function abrirSobre() {
  abrirInfo('Sobre o Cliente Acessos', [
    h('p', null, 'Versão ' + info.versao + '. Organiza os acessos do TeamViewer por farmácia e abre as sessões do Web Client em abas dentro do programa.'),
    h('div', { class: 'dica' }, 'Dados e backups: ' + info.pasta),
    h('div', { class: 'dica' }, 'O Web Client só faz conexões de saída e envia arquivos do seu computador para o cliente (o contrário não é permitido pelo TeamViewer).')]);
}

async function renderUpd() {
  const s = await api.updSituacao(); const corpo = $('updCorpo'), ac = $('updAcoes');
  corpo.replaceChildren(); ac.replaceChildren();
  if (!s) { corpo.append(h('div', null, 'Não foi possível consultar a atualização.')); ac.append(h('button', { class: 'btn primary', 'data-action': 'fechar' }, 'Fechar')); return; }
  corpo.append(h('p', null, 'Versão instalada: ', h('b', null, s.versao), s.checado ? ' · última checagem ' + fmtData(s.checado) : ''));
  if (s.erro) corpo.append(h('div', { class: 'dica' }, 'Não deu para checar agora: ' + s.erro));
  if (s.disponivel) {
    corpo.append(h('p', null, 'Nova versão disponível: ', h('b', null, s.disponivel.versao), s.disponivel.data ? ' (' + s.disponivel.data + ')' : ''), listaNotas(s.disponivel.notas));
    if (!s.pode) corpo.append(h('div', { class: 'dica' }, 'A atualização automática só funciona no programa instalado (Windows).'));
  } else if (!s.erro) corpo.append(h('p', null, s.checado ? 'Você está com a versão mais recente.' : 'Ainda não foi checado. Clique em “Verificar agora”.'));
  corpo.append(h('div', { id: 'updFase' }), h('div', { class: 'barra', id: 'updBarra', hidden: true }, h('i')));
  ac.append(
    h('button', { class: 'btn', id: 'btnVer', type: 'button', onclick: verificarAgora }, 'Verificar agora'),
    h('button', { class: 'btn primary', id: 'btnAtu', type: 'button', disabled: !(s.disponivel && s.pode), onclick: atualizarAgora }, 'Atualizar agora'),
    h('button', { class: 'btn', 'data-action': 'fechar', type: 'button' }, 'Fechar'));
  if (['baixando', 'conferindo', 'iniciando', 'reiniciando'].includes(s.fase)) acompanhar();
}
async function abrirUpd(verificar) { $('dlgUpd').showModal(); await renderUpd(); if (verificar) verificarAgora(); }
async function verificarAgora() {
  const b = $('btnVer'); if (b) { b.disabled = true; b.textContent = 'Verificando…'; }
  await api.updVerificar(); await renderUpd(); atualizarBanner();
}
async function atualizarAgora() {
  const n = sessoes.size;
  if (n && !confirm('Há ' + n + ' sessão(ões) aberta(s). Atualizar fecha o programa e encerra as sessões. Continuar?')) return;
  $('btnAtu').disabled = true; $('btnVer').disabled = true;
  const r = await api.updAplicar();
  if (!r || r.ok === false) { toast((r && r.erro) || 'Não foi possível iniciar a atualização.'); return renderUpd(); }
  acompanhar();
}
function acompanhar() {
  clearInterval(pollUpd);
  pollUpd = setInterval(async () => {
    const st = await api.updStatus(); if (!st) return;
    const f = $('updFase'), b = $('updBarra');
    if (!f) { clearInterval(pollUpd); return; }
    f.textContent = (FASES[st.fase] || st.fase) + (st.fase === 'baixando' ? ' ' + Math.round(st.pct || 0) + '%' : '') + (st.erro ? ' ' + st.erro : '');
    b.hidden = !['baixando', 'conferindo'].includes(st.fase); b.firstChild.style.width = Math.round(st.pct || 0) + '%';
    if (st.fase === 'erro') { clearInterval(pollUpd); renderUpd().then(() => { const ff = $('updFase'); if (ff) ff.textContent = st.erro || FASES.erro; }); }
  }, 700);
}
async function atualizarBanner() {
  const s = await api.updSituacao(), b = $('updBanner');
  if (s && s.disponivel) { b.hidden = false; b.replaceChildren(h('span', null, 'Nova versão ' + s.disponivel.versao), h('button', { class: 'btn', type: 'button', onclick: () => abrirUpd(false) }, 'Ver')); }
  else b.hidden = true;
}

// ---------- eventos gerais ----------
document.addEventListener('click', e => {
  const a = e.target.closest('[data-action]'); if (!a) return;
  switch (a.dataset.action) {
    case 'nova-loja': abrirLoja(null); break;
    case 'config': abrirCfg(); break;
    case 'menu': api.abrirMenu(); break;
    case 'fechar': { const d = a.closest('dialog'); if (d) d.close(); clearInterval(pollUpd); break; }
    case 'salvar-url': salvarUrl($('urlWeb').value.trim()); break;
    case 'url-padrao': salvarUrl(URL_PADRAO); break;
    case 'sair-tv': if (confirm('Apagar o login do TeamViewer guardado neste programa? As abas abertas voltam a pedir o login.')) api.sairContaTV().then(() => toast('Login do TeamViewer apagado. Use “Recarregar” na aba “TeamViewer principal” para entrar de novo.')); break;
    case 'ver-senha': { const id = a.dataset.alvo; mostrarSenha(id, $(id).type === 'password'); break; }
    case 'salvar-senha-padrao': D.config.senhaPadrao = $('senhaPadrao').value.trim(); persistir(); toast(D.config.senhaPadrao ? 'Senha padrão salva. Já vem preenchida nas novas conexões.' : 'Senha padrão apagada. As novas conexões vão sem senha sugerida.'); break;
    case 'backup': backupAgora(); break;
    case 'pasta': api.abrirPasta(); break;
  }
});
$('busca').addEventListener('input', renderLista);
$('conexaoAuto').addEventListener('change', e => { D.config.conexaoAuto = e.target.checked; persistir(); api.configAuto(e.target.checked); if (!e.target.checked) sessoes.forEach(x => { if (x.estado !== 'encerrada') { x.estado = ''; x.autoTxt = ''; } }); render(); toast(e.target.checked ? 'Conexão automática ligada: o programa preenche o ID e a senha.' : 'Conexão automática desligada: use “Copiar ID” e “Copiar senha”.'); });
$('sessaoEmAba').addEventListener('change', e => { D.config.sessaoEmAba = e.target.checked; persistir(); api.configSessaoEmAba(e.target.checked); toast(e.target.checked ? 'As próximas sessões remotas abrem dentro da aba.' : 'As próximas sessões remotas abrem em janela separada.'); });
window.addEventListener('beforeunload', () => {
  const agora = new Date().toISOString();
  sessoes.forEach(s => { const hh = D && D.historico.find(x => x.id === s.histId); if (hh && !hh.fim) hh.fim = agora; });
  if (D) api.salvarSync(D);
});

(async function iniciar() {
  info = (await api.info()) || info;
  D = await api.carregar();
  if (!D) { document.body.textContent = 'Não foi possível carregar os dados.'; return; }
  if (D.ui.sel && !D.lojas.some(l => l.id === D.ui.sel)) D.ui.sel = null;
  if (!D.ui.sel && D.lojas.length) D.ui.sel = D.lojas[0].id;
  // sessões que ficaram abertas quando o programa foi fechado de forma inesperada ficam sem horário de fim
  $('versao').textContent = 'Versão ' + info.versao;
  api.configSessaoEmAba(D.config.sessaoEmAba !== false);
  api.configAuto(D.config.conexaoAuto !== false);
  if (D.config.modoFoco === true) { document.body.classList.add('foco'); api.modoFoco(true); }
  garantirPrincipal();                     // aquece o Web Client já na abertura (escondido): a primeira conexão não espera ele carregar
  // andamento da conexão automática (fila, ID, senha...); mudou o que a aba mostra? redesenha
  api.aoAuto((conId, estado, texto) => {
    const s = sessoes.get(conId); if (!s || s.estado === 'encerrada') return;
    const antes = modoDaAba(s); s.estado = estado; s.autoTxt = texto; atualizarAutoTxt(s);
    if (modoDaAba(s) !== antes || modoDaAba(s) === 'espera') render();
  });
  // a sessão remota da conexão abriu (n>0) ou acabou (n=0): a aba troca entre a sessão e o aviso
  api.aoPopups((conId, n) => {
    const s = sessoes.get(conId); if (!s) return;
    s.popups = n;
    if (n > 0) s.tevePopup = true;
    else if (s.tevePopup) { const recusada = s.estado === 'recusada'; s.estado = 'encerrada'; if (!recusada) s.autoTxt = 'A sessão desta conexão foi encerrada. Use “Reconectar” para abrir de novo.'; }   // recusada: a explicação do TeamViewer continua na tela
    render();
  });
  render();
  api.aoMenu(acao => { ({ foco: () => definirFoco(!emFoco()), backup: backupAgora, atualizacao: () => abrirUpd(true), novidades: abrirNovidades, sobre: abrirSobre,
    'login-bloqueado': () => { toast('O TeamViewer quis levar a aba principal para a página da conta (login ou verificação anti-robô). Bloqueei para as sessões abertas não caírem. Quando terminar o atendimento, feche as sessões e use Recarregar na aba “TeamViewer principal”.'); },
    'embutir-falhou': () => { D.config.sessaoEmAba = false; persistir(); toast('Não foi possível abrir a sessão dentro da aba. Clique em Conectar de novo: ela vai abrir em janela separada (dá para trocar em Configurações).'); } })[acao]?.(); });
  atualizarBanner(); setInterval(atualizarBanner, 60000);
})();
