'use strict';
// Sessão remota dentro da aba. Quando a pessoa clica em "Conectar" no Web Client do TeamViewer, a página abre a sessão numa janela
// (window.open). Em vez de deixar o Windows criar uma janela separada, essa janela vira uma WebContentsView presa à janela principal,
// posicionada exatamente sobre a área da aba da conexão (o "palco"). Cada conexão tem a sua aba, então cada sessão fica na sua aba.
//
// A lógica fica aqui, separada do main.js, para ser testada sem o Electron (ver test/testes.js).
// Dependências recebidas por parâmetro:
//   WebContentsView  classe do Electron
//   janela()         devolve a janela principal (BrowserWindow) ou null
//   zoom()           fator de zoom da página principal (o palco chega em pixels CSS; a view usa pixels da janela)
//   aoCriar(wc)      chamado com o webContents de cada janela embutida (para tratar janelas abertas por ela)
function criar({ WebContentsView, janela, zoom, aoCriar }) {
  const conDe = new Map();    // id do webContents (webview da aba ou janela embutida) -> id da conexão
  const popups = new Map();   // id da conexão -> [WebContentsView] (a última é a que aparece)
  let palco = { conId: null, x: 0, y: 0, w: 0, h: 0 };
  let modal = false;          // janela de diálogo aberta na tela principal: esconde a sessão para não ficar por cima dela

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

  function ajustar() {
    limparMortos();
    const w = win(); if (!w) return;
    const z = Number(zoom && zoom()) || 1;
    for (const [conId, lista] of popups) {
      lista.forEach((v, i) => {
        const ver = !modal && conId === palco.conId && i === lista.length - 1 && palco.w > 2 && palco.h > 2;
        try {
          if (ver) v.setBounds({ x: Math.round(palco.x * z), y: Math.round(palco.y * z), width: Math.max(1, Math.round(palco.w * z)), height: Math.max(1, Math.round(palco.h * z)) });
          v.setVisible(ver);
        } catch (e) { /* a view pode ter acabado de fechar */ }
      });
    }
  }

  return {
    // a aba (webview) da conexão avisa o seu webContents; janelas abertas por ela herdam a conexão
    registrar(conId, wcId) { conId = String(conId || '').slice(0, 40); if (conId && Number.isInteger(wcId)) conDe.set(wcId, conId); },
    conDe(wcId) { return conDe.get(wcId) || null; },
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
