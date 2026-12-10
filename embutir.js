'use strict';
// Sessão remota dentro da aba. Quando a pessoa clica em "Conectar" no Web Client do TeamViewer, a página abre a sessão numa janela
// (window.open). Em vez de deixar o Windows criar uma janela separada, essa janela vira uma WebContentsView presa à janela principal,
// posicionada exatamente sobre a área da aba da conexão (o "palco"). Cada conexão tem a sua aba, então cada sessão fica na sua aba.
//
// O Web Client do TeamViewer só aceita várias sessões ao mesmo tempo a partir de UMA aba principal: se uma segunda aba principal abre no
// mesmo perfil, as sessões da primeira caem com "A aba principal foi fechada". Por isso existe uma única aba principal (principal(wcId));
// as janelas que ela abre pertencem à conexão da "vez" (vez()): a que está conectando agora, ou a aba da frente que ainda não tem sessão.
//
// A lógica fica aqui, separada do main.js, para ser testada sem o Electron (ver test/testes.js).
// Dependências recebidas por parâmetro:
//   WebContentsView  classe do Electron
//   janela()         devolve a janela principal (BrowserWindow) ou null
//   zoom()           fator de zoom da página principal (o palco chega em pixels CSS; a view usa pixels da janela)
//   aoCriar(wc)      chamado com o webContents de cada janela embutida (para tratar janelas abertas por ela)
//   vez()            id da conexão dona da próxima janela que a aba principal abrir (ou null)
//   aoMudar(conId,n) chamado quando muda o número de janelas embutidas da conexão (n=0: a sessão acabou)
function criar({ WebContentsView, janela, zoom, aoCriar, vez, aoMudar }) {
  const conDe = new Map();    // id do webContents (janela embutida ou separada) -> id da conexão
  const avisadas = new Map(); // id da conexão -> quantas janelas já foram avisadas a aoMudar
  let principalId = null;     // webContents da aba principal do Web Client (única)
  const popups = new Map();   // id da conexão -> [WebContentsView] (a última é a que aparece)
  let palco = { conId: null, x: 0, y: 0, w: 0, h: 0 };
  let modal = false;          // janela de diálogo aberta na tela principal: esconde a sessão para não ficar por cima dela
  const noFoco = new Set();   // sessões que já estavam à vista: só a que ACABA de aparecer recebe o teclado (não rouba o foco a cada ajuste)
  let encerrando = false;     // o programa está fechando: as sessões somem antes da aba principal (o TeamViewer mostraria "A aba principal foi fechada!")

  const vivo = v => { try { return !v.webContents.isDestroyed(); } catch (e) { return false; } };
  const win = () => { try { const w = janela(); return w && !w.isDestroyed() ? w : null; } catch (e) { return null; } };
  const tirar = v => { const w = win(); if (w) { try { w.contentView.removeChildView(v); } catch (e) { /* já saiu */ } } };

  function limparMortos() {
    for (const [conId, lista] of [...popups]) {
      const vivos = [];
      for (const v of lista) { if (vivo(v)) vivos.push(v); else tirar(v); }
      if (vivos.length) popups.set(conId, vivos); else popups.delete(conId);
    }
  }

  function notificar() {
    if (!aoMudar) return;
    for (const c of new Set([...popups.keys(), ...avisadas.keys()])) {
      const n = (popups.get(c) || []).length;
      if ((avisadas.get(c) || 0) === n) continue;
      if (n) avisadas.set(c, n); else avisadas.delete(c);
      try { aoMudar(c, n); } catch (e) { /* a tela pode ter fechado */ }
    }
  }

  function ajustar() {
    limparMortos();
    notificar();
    const w = win(); if (!w) return;
    const z = Number(zoom && zoom()) || 1;
    for (const [conId, lista] of popups) {
      lista.forEach((v, i) => {
        const ver = !encerrando && !modal && conId === palco.conId && i === lista.length - 1 && palco.w > 2 && palco.h > 2;
        try {
          if (ver) v.setBounds({ x: Math.round(palco.x * z), y: Math.round(palco.y * z), width: Math.max(1, Math.round(palco.w * z)), height: Math.max(1, Math.round(palco.h * z)) });
          v.setVisible(ver);
          if (!ver) noFoco.delete(v);
          else if (!noFoco.has(v)) { noFoco.add(v); try { v.webContents.focus(); } catch (e) { /* */ } }
        } catch (e) { /* a view pode ter acabado de fechar */ }
      });
    }
  }

  return {
    // a aba principal do Web Client (única, compartilhada por todas as conexões); null quando ela sai
    principal(wcId) { principalId = Number.isInteger(wcId) ? wcId : null; },
    principalId: () => principalId,
    // registra uma janela (aberta pela aba principal ou por outra janela) como pertencente à conexão
    registrar(conId, wcId) { conId = String(conId || '').slice(0, 40); if (conId && Number.isInteger(wcId)) conDe.set(wcId, conId); },
    conDe(wcId) { return conDe.get(wcId) || null; },
    // conexão dona do que a página abrir: a da vez (aba principal) ou a conexão da janela que abriu
    dono(wcId) {
      if (wcId === principalId) { let v = null; try { v = vez && vez(); } catch (e) { /* */ } return v ? String(v).slice(0, 40) : null; }
      return conDe.get(wcId) || null;
    },
    // conexão da aba que está na frente, se ela ainda não tem sessão (conexão manual: o ID foi colado na aba principal)
    frenteSemSessao() { const c = palco.conId; return c && !(popups.get(c) || []).length ? c : null; },
    // ids dos webContents da conexão: a aba (primeiro) e as janelas que ela abriu
    idsDe(conId) { conId = String(conId || '').slice(0, 40); return [...conDe].filter(([, c]) => c === conId).map(([id]) => id); },

    // chamado pelo Electron (createWindow do setWindowOpenHandler): devolve o webContents que vai receber a janela
    novoPopup(conId, options) {
      const w = win(); if (!w) throw new Error('janela principal indisponível');
      const op = { webPreferences: options && options.webPreferences };
      if (options && options.webContents) op.webContents = options.webContents;   // não passar "undefined" (quebra no Electron 31)
      const v = new WebContentsView(op);
      const wc = v.webContents;
      conDe.set(wc.id, conId);
      w.contentView.addChildView(v);
      try { v.setVisible(false); } catch (e) { /* */ }
      popups.set(conId, (popups.get(conId) || []).concat(v));
      if (aoCriar) aoCriar(wc);
      try { wc.once('destroyed', ajustar); } catch (e) { /* o evento pode não existir nesta versão */ }
      try { wc.on('close', ajustar); } catch (e) { /* idem */ }
      ajustar();
      try { if (palco.conId === conId) wc.focus(); } catch (e) { /* */ }
      return wc;
    },

    // a tela principal informa qual conexão está na frente e o retângulo do palco (pixels CSS)
    palco(p) {
      p = p || {};
      const n = v => (Number.isFinite(+v) ? +v : 0);
      palco = { conId: p.conId ? String(p.conId).slice(0, 40) : null, x: n(p.x), y: n(p.y), w: n(p.w), h: n(p.h) };
      ajustar();
    },
    modal(aberto) { modal = !!aberto; ajustar(); },
    // o programa vai fechar (atualização, X da janela): esconde todas as sessões já, para o aviso do TeamViewer não aparecer
    esconder() { encerrando = true; ajustar(); },

    // fecha as janelas embutidas da conexão (ao recarregar a aba); com tudo=true a aba foi fechada e o registro dela também sai
    fechar(conId, tudo) {
      conId = String(conId || '').slice(0, 40);
      for (const v of popups.get(conId) || []) {
        let id = null; try { id = v.webContents.id; } catch (e) { /* */ }
        try { v.webContents.close(); } catch (e) { /* */ }
        tirar(v); if (id != null) conDe.delete(id);
      }
      popups.delete(conId);
      if (tudo) for (const [id, c] of [...conDe]) if (c === conId) conDe.delete(id);
      ajustar();
    },
    ajustar,
    quantas: () => [...popups.values()].reduce((n, l) => n + l.length, 0),
  };
}

module.exports = { criar };
