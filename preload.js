// Ponte segura entre a tela (renderer) e o programa (main). A tela não tem acesso direto ao Node.
const { contextBridge, ipcRenderer } = require('electron');

// O nome exposto NÃO pode coincidir com nenhuma const/let/function de nível superior do app.js
// (o contextBridge cria a propriedade como não configurável: 'const api' na tela daria SyntaxError e a tela não carregaria).
contextBridge.exposeInMainWorld('acessosApi', {
  carregar: () => ipcRenderer.invoke('dados:carregar'),
  salvar: d => ipcRenderer.invoke('dados:salvar', d),
  salvarSync: d => ipcRenderer.sendSync('dados:salvar-sync', d),
  copiar: t => ipcRenderer.invoke('copiar', t),
  copiarSenha: t => ipcRenderer.invoke('copiar-senha', t),
  sairContaTV: () => ipcRenderer.invoke('tv:sair'),
  // sessão remota dentro da aba (ver embutir.js)
  registrarPrincipal: wcId => ipcRenderer.send('sessao:principal', wcId),
  aoPopups: cb => ipcRenderer.on('sessao:popups', (_e, conId, n) => cb(conId, n)),
  palco: p => ipcRenderer.send('sessao:palco', p),
  modal: aberto => ipcRenderer.send('sessao:modal', !!aberto),
  sessaoFechada: (conId, tudo) => ipcRenderer.send('sessao:fechada', conId, !!tudo),
  sessaoFechadas: ids => ipcRenderer.send('sessao:fechadas', Array.isArray(ids) ? ids.slice(0, 200).map(x => String(x)) : []),
  configSessaoEmAba: b => ipcRenderer.send('config:sessao-em-aba', !!b),
  // conexão automática (ver autoconectar.js)
  autoConectar: (conId, tvid, senha) => ipcRenderer.send('sessao:auto', conId, tvid, senha),
  configAuto: b => ipcRenderer.send('config:auto', !!b),
  aoAuto: cb => ipcRenderer.on('sessao:auto', (_e, conId, estado, texto) => cb(conId, estado, texto)),
  info: () => ipcRenderer.invoke('app:info'),
  backupAgora: () => ipcRenderer.invoke('backup:agora'),
  abrirPasta: () => ipcRenderer.invoke('pasta:abrir'),
  novidades: () => ipcRenderer.invoke('upd:novidades'),
  updSituacao: () => ipcRenderer.invoke('upd:situacao'),
  updVerificar: () => ipcRenderer.invoke('upd:verificar'),
  updAplicar: () => ipcRenderer.invoke('upd:aplicar'),
  updStatus: () => ipcRenderer.invoke('upd:status'),
  abrirMenu: () => ipcRenderer.send('menu:abrir'),
  aoMenu: cb => ipcRenderer.on('menu:acao', (_e, acao) => cb(acao)),
  modoFoco: on => ipcRenderer.send('janela:foco', !!on),
});
