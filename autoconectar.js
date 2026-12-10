'use strict';
// Conexão automática: depois que a aba abre o Web Client do TeamViewer, o programa preenche o ID, clica em "Conectar" e, quando o
// TeamViewer pede a senha do computador do cliente, digita a senha salva na conexão.
//
// Várias conexões ("Conectar todos"): o Web Client tem UMA aba principal, compartilhada. As conexões entram numa fila e são feitas UMA POR
// VEZ nessa aba: preenche o ID, clica em Conectar, envia a senha; a janela da sessão que o TeamViewer abre vira a aba daquela conexão
// (ver embutir.js) e só então a próxima conexão começa. Assim as sessões convivem, como no aplicativo de desktop.
//
// Como funciona: a cada ~0,6 s o programa roda o PASSO (abaixo) dentro da página do TeamViewer. O PASSO é um "mundo isolado": a página não
// enxerga as variáveis dele (a senha não fica ao alcance do código da página). Ele devolve o que fez/viu e o programa decide o próximo passo.
//
// Regras de segurança (testadas em test/testes.js e em página simulada):
//  - só age em páginas https do teamviewer.com, e nunca nas telas de login da conta (account./login.);
//  - a senha só é enviada depois que o próprio programa clicou em Conectar, e UMA vez por conexão (senha errada não é repetida:
//    o TeamViewer bloqueia o ID depois de várias tentativas erradas);
//  - não age em tela que tenha campo de e-mail/usuário junto do campo de senha (é login);
//  - nada de ID/senha vai para o registro (log): só o que a página tem (nomes de campos e textos de botões), nunca valores digitados.
const { HOSTS_OK, hostDe } = require('./util');

const MUNDO = 1010;               // mundo isolado do Electron (1..536870911; 999 é o do contextIsolation)
const INTERVALO = 600;            // ms entre as tentativas
const PRAZO = 120000;             // ms que o programa insiste (renova quando a página carrega ou quando espera o login)
const PRAZO_MAXIMO = 600000;      // teto de espera total (ex.: a pessoa demorando para entrar na conta)
const ESPERA_SEM_SENHA = 90000;   // depois do clique em Conectar, quanto esperar o pedido de senha antes de dar por concluído (medido no Windows dela: o TeamViewer leva de 20 a 30 s)
const ESPERA_JANELA = 25000;      // depois de terminar, quanto esperar a janela da sessão aparecer antes de passar para a próxima conexão
const PAUSA_ENTRE = 1000;         // folga entre uma conexão e a próxima (era 2,5 s até a 1.0.13)
const ESPERA_ANTES_CLIQUE = 2500; // depois de preencher o ID, quanto esperar antes de clicar em Conectar (o Web Client valida o ID e a página recém-carregada ainda "assenta")
const ESPERA_ANTES_CLIQUE_QUENTE = 800;   // o mesmo, quando a aba principal já abriu uma sessão há pouco (a página já está "assentada"): só a primeira conexão espera 2,5 s
const TEMPO_QUENTE = 10 * 60 * 1000;     // por quanto tempo a aba principal conta como "quente" depois de abrir uma sessão
const ESPERA_ABRIR = 20000;       // depois do clique em Conectar, quanto esperar a janela da sessão aparecer; se não aparecer, clica de novo
const MAX_RECLIQUES = 2;          // quantas vezes tenta de novo (com clique de verdade) quando o Conectar não abriu a sessão

// Roda dentro da página (mundo isolado). Sem variáveis de fora: o texto da função é enviado à página. cfg = { run, id, digitarId, verSenha, temSenha, senha }
// run: número da tentativa. A aba principal é a mesma página para todas as conexões; quando o número muda, o andamento da página recomeça.
function PASSO(cfg) {
  var saida = function (e, extra) { var o = extra || {}; o.e = e; return JSON.stringify(o); };
  try {
    var S = window.__ca;
    if (!S || S.run !== cfg.run) S = window.__ca = { run: cfg.run, t0: Date.now(), preench: 0, idT: 0, conectou: false, digitouId: false, senhaOk: 0, senhaT: 0, digitouSenha: false, logon: false, diagT: 0 };
    var host = location.hostname;
    if (!/(^|\.)teamviewer\.com$/i.test(host) || location.protocol !== 'https:') return saida('fora');
    if (/^(account|login|sso|auth|accounts)\./i.test(host)) return saida('login');

    var todos = function (sel, raiz) { return Array.prototype.slice.call((raiz || document).querySelectorAll(sel)); };
    var texto = function (e) { return String((e && (e.innerText || e.textContent)) || '').replace(/\s+/g, ' ').trim(); };
    var visivel = function (e) {
      var r = e.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return false;
      var s = getComputedStyle(e); return s.visibility !== 'hidden' && s.display !== 'none';
    };
    var desabilitado = function (b) { return !!(b.disabled || b.getAttribute('aria-disabled') === 'true' || /(^|\s)disabled(\s|$)/i.test(String(b.className))); };
    var rotulo = function (i) {
      var p = [i.placeholder, i.getAttribute('aria-label'), i.name, i.id, i.title];
      (i.getAttribute('aria-labelledby') || '').split(/\s+/).forEach(function (id) { var x = id && document.getElementById(id); if (x) p.push(texto(x)); });
      if (i.labels) for (var k = 0; k < i.labels.length; k++) p.push(texto(i.labels[k]));
      var a = i.parentElement;
      for (var n = 0; a && n < 3; n++, a = a.parentElement) { var t = texto(a); if (t && t.length <= 60) { p.push(t); break; } }
      return p.filter(Boolean).join(' | ');
    };
    // preenche como a pessoa digitando: valor pelo "setter" nativo (o React/Angular não percebem se for pela propriedade da instância) + eventos
    var setar = function (el, v) {
      var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      var set = Object.getOwnPropertyDescriptor(proto, 'value').set;
      el.focus(); try { el.select(); } catch (x) { /* */ }
      set.call(el, v);
      try { el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: v })); } catch (x) { el.dispatchEvent(new Event('input', { bubbles: true })); }
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    var enter = function (el) {
      ['keydown', 'keypress', 'keyup'].forEach(function (t) { el.dispatchEvent(new KeyboardEvent(t, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true })); });
    };
    var diag = function () {
      return {
        url: location.origin + location.pathname,
        campos: todos('input,textarea,select').slice(0, 25).map(function (i) { return { t: i.type, v: visivel(i), d: !!i.disabled, ph: String(i.placeholder || '').slice(0, 40), al: String(i.getAttribute('aria-label') || '').slice(0, 40), n: String(i.name || '').slice(0, 30), id: String(i.id || '').slice(0, 30), ac: i.autocomplete || '', r: i.getAttribute('role') || '' }; }),
        botoes: todos('button,[role=button]').filter(visivel).slice(0, 30).map(function (b) { return { t: texto(b).slice(0, 30), d: desabilitado(b) }; }),
        dialogos: todos('[role=dialog],[role=alertdialog],dialog').filter(visivel).length
      };
    };
    // botões que passam no filtro, procurando a partir do campo e subindo pelos ancestrais (até achar algum)
    var achar = function (inicio, filtro) {
      var a = inicio.parentElement;
      for (var n = 0; a && n < 8; n++, a = a.parentElement) {
        var r = todos('button,[role=button],input[type=submit]', a).filter(visivel).filter(filtro); if (r.length) return r;
      }
      return [];
    };
    var RE_ID = /(^|[^a-z0-9])id([^a-z0-9]|$)/i;
    var RE_BUSCA = /pesquis|search|busca|suche|rechercher|cerca/i;
    var RE_CONECTAR = /^(conectar|connect|verbinden|se connecter|conectarse|connettiti|connetti|verbinding maken|połącz|подключиться|接続|连接|連線|연결)$/i;
    var RE_CONFIRMAR = /^(fazer logon|logon|log on|login|log in|entrar|conectar|connect|ok|continuar|continue|confirmar|confirm|anmelden|se connecter|iniciar sess[ãa]o|aceptar|acceder|accedi|zaloguj|войти)$/i;
    var RE_USUARIO = /(^|[^a-z])(username|user|email|e-mail|login)([^a-z]|$)/i;
    // janela de erro do TeamViewer depois do Conectar ("Não é possível conectar: seu parceiro não está conectado…")
    var RE_FALHA = /n[ãa]o [ée] poss[ií]vel conectar|n[ãa]o foi poss[ií]vel conectar|parceiro n[ãa]o est[áa] conectado|n[ãa]o consegu(?:imos|iu) conectar|cannot connect|can[’']t connect|unable to connect|could not connect|couldn[’']t connect|partner (?:is not|isn[’']t) connected|autentica[çc][ãa]o falhou|authentication failed|acesso negado|access denied|limite de sess|session limit|conex[ãa]o recusada|connection (?:was )?(?:refused|rejected)|vers[ãa]o incompat[ií]vel|incompatible version/i;
    var RE_OK = /^(ok|fechar|close|entendi|got it)$/i;

    var idTxt = String(cfg.id || '').replace(/\D/g, '');
    // como o campo mostra o ID (ex.: "NNN NNN NNN"), para o registro; nunca os números
    var formato = function (c) { return String(c.value || '').replace(/\d/g, 'N').replace(/[^N\s.\-]/g, '?').slice(0, 20); };

    // ---- 1) pedido de senha (só depois que o programa clicou em Conectar) ----
    if (cfg.verSenha) {
      var pw = todos('input[type=password]').filter(function (i) { return visivel(i) && !i.disabled; })[0];
      if (pw) {
        var caixa = pw.closest('[role=dialog],[role=alertdialog],dialog,form') || (pw.parentElement && pw.parentElement.parentElement && pw.parentElement.parentElement.parentElement) || document;
        var ehLogin = todos('input', caixa).some(function (i) {
          return i !== pw && visivel(i) && (i.type === 'email' || RE_USUARIO.test((i.name || '') + ' ' + (i.id || '') + ' ' + (i.autocomplete || '')));
        });
        if (ehLogin) return saida('login');
        if (!cfg.temSenha) return saida('pede-senha');
        if (S.logon) return saida('feito');
        if (!S.senhaOk || pw.value !== cfg.senha) {
          if (S.senhaOk >= 3) { if (!S.digitouSenha) { S.digitouSenha = true; pw.focus(); try { pw.select(); } catch (x) { /* */ } return saida('usar-digitacao', { alvo: 'senha' }); } }
          else { setar(pw, cfg.senha); S.senhaOk++; S.senhaT = Date.now(); return saida('senha-preenchida'); }
        }
        if (pw.value !== cfg.senha) {   // o campo ainda não ficou com a senha (a página apagou o texto, ou a digitação ainda não chegou)
          if (S.digitouSenha && Date.now() - S.senhaT > 6000) return saida('botao-travado');
          return saida('aguardando-botao-senha');
        }
        var botoes = achar(pw, function (b) {
          var t = texto(b) || b.value || b.getAttribute('aria-label') || ''; return RE_CONFIRMAR.test(t) && !/cancel|fechar|close|voltar|back|esqueci|forgot/i.test(t);
        });
        var ok = botoes.filter(function (b) { return !desabilitado(b); })[0];
        if (ok) { S.logon = true; ok.click(); return saida('logon-clicado'); }
        if (botoes.length) {   // botão ainda desabilitado: a página pode não ter percebido o texto
          if (Date.now() - S.senhaT > 2500 && !S.digitouSenha) { S.digitouSenha = true; pw.focus(); try { pw.select(); } catch (x) { /* */ } return saida('usar-digitacao', { alvo: 'senha' }); }
          if (Date.now() - S.senhaT > 6000) return saida('botao-travado');
          return saida('aguardando-botao-senha');
        }
        if (Date.now() - S.senhaT > 800) { S.logon = true; enter(pw); return saida('logon-clicado', { via: 'enter' }); }
        return saida('aguardando-botao-senha');
      }
    }

    // ---- 1b) o TeamViewer recusou a conexão: aparece uma janela de erro com botão OK e nenhum pedido de senha (só depois do nosso clique em Conectar) ----
    if (cfg.verSenha) {
      var corpo = texto(document.body).slice(0, 6000), falha = RE_FALHA.exec(corpo);
      if (falha && todos('button,[role=button],input[type=button],input[type=submit]').some(function (b) { return visivel(b) && RE_OK.test(texto(b) || b.value || b.getAttribute('aria-label') || ''); })) {
        return saida('recusada', { msg: corpo.slice(falha.index, falha.index + 200).replace(/\d[\d\s.\-]{5,}\d/g, '…') });   // sem números: nunca o ID
      }
    }

    // ---- 2) campo de ID e botão Conectar ----
    var campos = todos('input').filter(function (i) { return visivel(i) && !i.disabled && !i.readOnly && /^(|text|search|tel|number)$/i.test(i.type); });
    var campo = null;
    campos.forEach(function (i) { var r = rotulo(i); if (!campo && RE_ID.test(r) && !RE_BUSCA.test(r)) campo = i; });
    if (!campo) {
      var o = {}; if (Date.now() - S.t0 > 8000 && Date.now() - S.diagT > 15000) { S.diagT = Date.now(); o.diag = diag(); }
      return saida(S.conectou ? 'aguardando-senha' : 'sem-campo', o);
    }
    if (S.conectou) return saida('aguardando-senha');
    // ao começar cada tentativa o campo é esvaziado e preenchido de novo: se o ID já estava lá (sobra da conexão anterior, ou a mesma
    // máquina cadastrada duas vezes), o Web Client não receberia nenhum evento e o Conectar não faria nada
    if (cfg.digitarId && !S.limpo) { S.limpo = true; if (campo.value) { setar(campo, ''); S.idT = 0; return saida('id-preenchido'); } }
    var v = String(campo.value || '').replace(/\D/g, '');
    if (v !== idTxt) {
      if (!cfg.digitarId) return saida('id-diferente');
      if (S.preench >= 3) {
        if (S.digitouId) return saida('botao-travado');
        S.digitouId = true; campo.focus(); try { campo.select(); } catch (x) { /* */ } return saida('usar-digitacao', { alvo: 'id' });
      }
      setar(campo, idTxt); S.preench++; S.idT = Date.now(); return saida('id-preenchido');
    }
    if (!S.idT) S.idT = Date.now();
    var btn = achar(campo, function (b) {
      return (campo.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) && RE_CONECTAR.test(texto(b) || b.value || b.getAttribute('aria-label') || '');
    })[0] || null;
    if (!btn) {
      if (Date.now() - S.idT > 1500) { S.conectou = true; enter(campo); return saida('conectar-clicado', { via: 'enter', n: idTxt.length, fmt: formato(campo) }); }
      return saida('sem-botao');
    }
    if (desabilitado(btn)) {
      var espera = Date.now() - S.idT;
      if (espera > 2000 && S.preench < 3) { setar(campo, idTxt); S.preench++; S.idT = Date.now(); return saida('id-preenchido'); }
      if (espera > 3000 && !S.digitouId) { S.digitouId = true; S.preench = 3; campo.focus(); try { campo.select(); } catch (x) { /* */ } return saida('usar-digitacao', { alvo: 'id' }); }
      if (espera > 8000) return saida('botao-travado');
      return saida('aguardando-botao');
    }
    var calma = cfg.espera == null ? 2500 : cfg.espera;   // ID preenchido há pouco: dá tempo ao Web Client de validar antes do clique
    if (Date.now() - S.idT < calma) return saida('aguardando-botao');
    S.conectou = true;
    if (cfg.confiavel) {   // nova tentativa: o programa clica de verdade (evento do mouse), no centro do botão
      var rc = btn.getBoundingClientRect();
      return saida('usar-clique', { x: Math.round(rc.left + rc.width / 2), y: Math.round(rc.top + rc.height / 2), n: idTxt.length, fmt: formato(campo) });
    }
    btn.click();
    return saida('conectar-clicado', { n: idTxt.length, fmt: formato(campo) });
  } catch (e) {
    return JSON.stringify({ e: 'erro', msg: String(e && e.message || e).slice(0, 120) });
  }
}
const codigoPasso = cfg => '(' + PASSO.toString() + ')(' + JSON.stringify(cfg) + ')';

const TEXTOS = {
  fila: 'Na fila: o TeamViewer conecta uma sessão por vez. Esta é a vez de outra conexão; já chega a sua.',
  procurando: 'Conectando sozinho: procurando o campo de ID no Web Client…',
  login: 'O TeamViewer está na página da conta. Se aparecer “Verifying that you’re not a bot”, espere (pode levar 1 minuto); depois entre na sua conta. Aí eu preencho o ID e a senha sozinho.',
  id: 'Preenchendo o ID…',
  conectando: 'ID enviado. O TeamViewer demora de 20 a 30 s para pedir a senha; aguardando…',
  senha: 'Digitando a senha…',
  ok: 'Senha enviada. Entrando na sessão…',
  semsenha: 'Conectei. O TeamViewer não pediu senha (ou a tela mudou). Se pedir, use “Copiar senha”.',
  manual: 'O TeamViewer pediu a senha, mas esta conexão não tem senha salva. Digite a senha (ou use “Editar” para salvá-la).',
  parou: 'Não consegui preencher sozinho. Use “Copiar ID” e “Copiar senha” e cole no Web Client.',
  travou: 'O botão do TeamViewer não liberou. Clique nele você mesmo (ID e senha: “Copiar ID” / “Copiar senha”).',
  recusada: 'O TeamViewer não deixou conectar. Confira o ID desta conexão e se o computador está ligado.',
  semjanela: 'Cliquei em Conectar, mas o TeamViewer não abriu a sessão. O ID já está preenchido: clique em “Conectar” você mesmo, ou use “Reconectar”.',
};
// a mensagem do próprio TeamViewer (primeira frase, sem números) + o que testar
const textoRecusada = msg => {
  const frase = (String(msg || '').replace(/\s+/g, ' ').split(/(?<=[.!?])\s/)[0] || '').slice(0, 160);
  return 'O TeamViewer não deixou conectar' + (frase ? ': “' + frase + '”' : '.') +
    ' Confira o ID e se o computador está ligado. Se esta conexão já está aberta no aplicativo do TeamViewer, feche lá e use “Reconectar” para testar.';
};
// terminou sem ter aberto sessão: não há janela para esperar
const SEM_JANELA = { parou: 1, travou: 1, recusada: 1, semjanela: 1 };

// criar({ contextos, temSessao, executar, digitar, avisar, log, agora, setIntervalo, limparIntervalo })
//   contextos(conId)       páginas (webContents) usadas pela conexão: a aba principal e as janelas que a conexão já abriu
//   temSessao(conId)       true quando a janela da sessão da conexão já existe
//   executar(ctx, codigo)  roda o código no mundo isolado da página e devolve o texto retornado
//   digitar(ctx, texto)    digita no campo que a página deixou em foco (só se o preenchimento normal não pegar)
//   avisar(conId, estado, texto)  mostra o andamento na tela
//   clicar(ctx, x, y)      clique de verdade (mouse) na posição x,y da página (opcional; sem ela as novas tentativas usam o clique de script)
//   log(texto)             registro de diagnóstico
function criar({ contextos, temSessao = () => true, executar, digitar, clicar = null, avisar, log, agora = Date.now, setIntervalo = setInterval, limparIntervalo = clearInterval }) {
  const est = new Map();   // conId -> andamento (inclui as que esperam na fila)
  const fila = [];         // conIds esperando a vez, na ordem
  let ativa = null;        // conexão que está usando a aba principal agora
  let naoAntes = 0;        // a próxima conexão só começa depois deste instante
  let quenteAte = 0;       // até quando a aba principal conta como "quente" (uma conexão abriu sessão há pouco): a espera antes do clique é curta
  let seq = 0;
  let timer = null;
  const registrar = t => { try { if (log) log(t); } catch (e) { /* */ } };

  const RANK = { procurando: 0, login: 1, id: 2, conectando: 3, senha: 4 };
  function dizer(conId, st, estado, texto) {
    if (st.ultimo === estado && estado !== 'fila') return;
    // depois do clique em Conectar o andamento só avança (a aba e a janela da sessão respondem na mesma rodada)
    if (st.conectou && RANK[estado] !== undefined && RANK[st.ultimo] !== undefined && RANK[estado] < RANK[st.ultimo]) return;
    st.ultimo = estado;
    try { avisar(conId, estado, texto || TEXTOS[estado] || ''); } catch (e) { /* */ }
  }
  function anunciarFila() {
    fila.forEach((c, i) => {
      const st = est.get(c); if (!st || st.pos === i + 1) return;
      st.pos = i + 1;
      dizer(c, st, 'fila', 'Na fila (' + (i + 1) + 'ª): o TeamViewer conecta uma sessão por vez. Começo assim que a conexão da frente terminar.');
    });
  }
  function liberada(conId, st) {
    if (SEM_JANELA[st.resultado]) return true;
    return !!temSessao(conId) || agora() - st.tFim > ESPERA_JANELA;
  }
  // passa a vez: a conexão ativa terminou (e a janela da sessão dela já existe) ou foi retirada
  function avancar() {
    if (ativa) {
      const st = est.get(ativa);
      if (st && (!st.fim || !liberada(ativa, st))) return;
      if (st && st.resultado === 'ok' && temSessao(ativa)) quenteAte = agora() + TEMPO_QUENTE;
      ativa = null; naoAntes = agora() + PAUSA_ENTRE;
    }
    if (agora() < naoAntes) return;
    let prox = null, st = null;
    while (fila.length && !st) { prox = fila.shift(); st = est.get(prox); }
    if (!st) return;
    const t = agora();
    ativa = prox; st.prazo = t + PRAZO; st.limite = t + PRAZO_MAXIMO;
    registrar(prox.slice(0, 8) + ' vez da conexão');
    dizer(prox, st, 'procurando'); anunciarFila();
  }
  function pararLista(ids) {
    ids.forEach(retirar); anunciarFila(); avancar();
    if (!ativa && !fila.length) desligar();
  }
  function terminar(conId, st, estado, texto) {
    st.fim = true; st.tFim = agora(); st.resultado = estado;
    dizer(conId, st, estado, texto); registrar(conId.slice(0, 8) + ' fim: ' + estado);
    avancar();
  }
  function retirar(conId) {
    const i = fila.indexOf(conId); if (i >= 0) fila.splice(i, 1);
    est.delete(conId);
    if (ativa === conId) { ativa = null; naoAntes = 0; }
  }

  // só o primeiro trecho do endereço (ex.: /Connect), para o registro mostrar em qual página cada passo aconteceu
  const caminho = ctx => { try { return '/' + (new URL(ctx.getURL()).pathname.split('/')[1] || ''); } catch (e) { return '?'; } };

  async function tick(conId) {
    const st = est.get(conId);
    if (conId !== ativa || !st || st.ocupado) return;
    if (st.fim) { avancar(); return; }
    st.ocupado = true;
    try {
      const t = agora();
      if (!st.viuJanela && temSessao(conId)) st.viuJanela = true;
      const fimSemSenha = () => (st.viuJanela ? terminar(conId, st, 'semsenha') : terminar(conId, st, 'semjanela'));
      if (t > st.prazo) { if (st.conectou) fimSemSenha(); else terminar(conId, st, 'parou'); return; }
      if (st.conectou && !st.logons && t - st.tConectou > ESPERA_SEM_SENHA) { fimSemSenha(); return; }
      // clicou em Conectar e a sessão não abriu (nenhuma janela /Connect): clica de novo, desta vez de verdade, com o ID preenchido outra vez
      if (st.conectou && !st.logons && !st.viuJanela && st.tentativas < MAX_RECLIQUES && t - st.tClique > ESPERA_ABRIR) {
        st.tentativas++; st.run = ++seq; st.conectou = false; st.tClique = 0;
        st.prazo = Math.min(Math.max(st.prazo, t + PRAZO), st.limite);
        registrar(conId.slice(0, 8) + ' o TeamViewer não abriu a sessão em ' + Math.round(ESPERA_ABRIR / 1000) + ' s; tentando de novo (' + st.tentativas + '/' + MAX_RECLIQUES + ')');
        dizer(conId, st, 'id', 'O TeamViewer não abriu a sessão. Preenchendo o ID e clicando em Conectar de novo (' + st.tentativas + '/' + MAX_RECLIQUES + ')…');
        return;
      }
      for (const ctx of contextos(conId) || []) {
        if (st.fim) break;
        let url = ''; try { url = ctx.getURL(); } catch (e) { continue; }
        if (!/^https:/i.test(url) || !HOSTS_OK.test(hostDe(url))) continue;
        if (caminho(ctx) === '/Connect') st.viuJanela = true;
        const cfg = { run: st.run, id: st.tvid, digitarId: !st.conectou, confiavel: st.tentativas > 0 && !!clicar, espera: (agora() < quenteAte && !st.tentativas) ? ESPERA_ANTES_CLIQUE_QUENTE : ESPERA_ANTES_CLIQUE, verSenha: st.conectou && !st.logons, temSenha: !!st.senha, senha: st.conectou && !st.logons ? st.senha : '' };
        let r; try { r = JSON.parse(await executar(ctx, codigoPasso(cfg))); } catch (e) { continue; }   // a página pode estar trocando de tela
        if (!r || !r.e) continue;
        if (r.diag) registrar(conId.slice(0, 8) + ' sem campo de ID; estrutura da página: ' + JSON.stringify(r.diag));
        if (r.e === 'erro') { registrar(conId.slice(0, 8) + ' erro no passo: ' + r.msg); continue; }
        switch (r.e) {
          case 'login': st.prazo = Math.min(Math.max(st.prazo, t + PRAZO), st.limite); dizer(conId, st, 'login'); break;
          case 'sem-campo': case 'sem-botao': case 'id-diferente': case 'fora': if (!st.conectou) dizer(conId, st, 'procurando'); break;
          case 'id-preenchido': case 'aguardando-botao': dizer(conId, st, 'id'); break;
          case 'usar-clique':
            r.via = 'clique de verdade';
            try { await clicar(ctx, r.x, r.y); } catch (e) { registrar('erro ao clicar: ' + e.message); }
          // eslint-disable-next-line no-fallthrough
          case 'conectar-clicado':
            st.conectou = true; st.tConectou = agora(); st.tClique = st.tConectou; st.prazo = Math.min(agora() + PRAZO, st.limite);
            registrar(conId.slice(0, 8) + ' clicou em Conectar' + (st.tentativas ? ' [tentativa ' + (st.tentativas + 1) + ']' : '') + (r.via ? ' (' + r.via + ')' : '') + (r.n ? ' [campo de ID com ' + r.n + ' dígitos, formato ' + String(r.fmt || '').replace(/[^N\s.\-?]/g, '') + ']' : '') + ' em ' + caminho(ctx)); dizer(conId, st, 'conectando'); break;
          case 'aguardando-senha': dizer(conId, st, 'conectando'); break;
          case 'senha-preenchida': case 'aguardando-botao-senha': dizer(conId, st, 'senha'); break;
          case 'logon-clicado': st.logons++; registrar(conId.slice(0, 8) + ' senha enviada' + (r.via ? ' (' + r.via + ')' : '') + ' em ' + caminho(ctx)); terminar(conId, st, 'ok'); break;
          case 'feito': terminar(conId, st, 'ok'); break;
          case 'pede-senha': terminar(conId, st, 'manual'); break;
          case 'recusada': {   // a janela de erro do TeamViewer ("Não é possível conectar"): não adianta esperar a senha, e a fila segue
            const msg = String(r.msg || '').replace(/\s+/g, ' ').replace(/\d[\d\s.\-]{5,}\d/g, '…').slice(0, 200);
            registrar(conId.slice(0, 8) + ' recusada pelo TeamViewer em ' + caminho(ctx) + ': ' + msg);
            terminar(conId, st, 'recusada', textoRecusada(msg)); break;
          }
          case 'botao-travado': registrar(conId.slice(0, 8) + ' botão não liberou'); terminar(conId, st, 'travou'); break;
          case 'usar-digitacao':
            registrar(conId.slice(0, 8) + ' preenchimento normal não pegou; digitando em ' + r.alvo);
            try { await digitar(ctx, r.alvo === 'senha' ? st.senha : st.tvid); } catch (e) { registrar('erro ao digitar: ' + e.message); }
            break;
          default: break;
        }
      }
    } finally { st.ocupado = false; }
  }
  async function rodada() {
    avancar();
    if (ativa) await tick(ativa).catch(() => { /* */ });
    if (!ativa && !fila.length) desligar();
  }
  function ligar() { if (!timer) timer = setIntervalo(() => rodada(), INTERVALO); }
  function desligar() { if (timer) { limparIntervalo(timer); timer = null; } }

  return {
    // põe a conexão na fila (ou recomeça a dela). A primeira da fila começa na hora; as outras esperam a vez
    iniciar(conId, { tvid, senha }) {
      conId = String(conId || '').slice(0, 40); tvid = String(tvid || '').replace(/\D/g, '');
      if (!conId || tvid.length < 8 || tvid.length > 12) return false;
      retirar(conId);
      est.set(conId, { run: ++seq, tvid, senha: String(senha || '').slice(0, 100), prazo: 0, limite: 0, conectou: false, tConectou: 0, tClique: 0, tentativas: 0, viuJanela: false, logons: 0, fim: false, tFim: 0, resultado: '', ocupado: false, ultimo: '', pos: 0 });
      fila.push(conId);
      registrar(conId.slice(0, 8) + ' entrou na fila da conexão automática');
      avancar(); anunciarFila(); ligar(); return true;
    },
    // a página carregou de novo (ex.: depois do login): dá mais tempo à conexão da vez
    renovar(conId) { const st = est.get(conId); if (st && conId === ativa && !st.fim) st.prazo = Math.min(Math.max(st.prazo, agora() + PRAZO), st.limite); },
    parar(conId) { pararLista([conId]); },
    // retira várias de uma vez SEM passar a vez para outra da lista que também está saindo (fechar todas)
    pararVarias(ids) { pararLista(ids); },
    pararTodas() { est.clear(); fila.length = 0; ativa = null; naoAntes = 0; quenteAte = 0; desligar(); },
    // a aba principal carregou de novo: a primeira conexão volta a esperar o tempo inteiro antes do clique
    esfriar() { quenteAte = 0; },
    // conexão que está usando a aba principal agora (dona da próxima janela de sessão)
    ativa: () => ativa,
    estado(conId) { const st = est.get(conId); return st ? { fim: st.fim, conectou: st.conectou, logons: st.logons } : null; },
    posicao(conId) { const i = fila.indexOf(conId); return i < 0 ? 0 : i + 1; },
    tick, rodada,
  };
}

module.exports = { criar, PASSO, codigoPasso, MUNDO, TEXTOS, INTERVALO, PRAZO, ESPERA_SEM_SENHA, ESPERA_JANELA, PAUSA_ENTRE, ESPERA_ANTES_CLIQUE, ESPERA_ANTES_CLIQUE_QUENTE, TEMPO_QUENTE, ESPERA_ABRIR, MAX_RECLIQUES };
