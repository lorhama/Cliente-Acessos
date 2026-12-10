#!/usr/bin/env python3
"""Testa a TELA (renderer/app.js) com a ponte do programa simulada: uma única aba principal do Web Client, fila de conexões, abas por conexão,
aviso de fila / sessão encerrada, Reconectar e fechar sessões. Precisa de Playwright. Uso: python3 test/tela-sessoes.py
O <webview> do Electron não existe no Chromium puro; o teste só confere a lógica da tela (quantas abas principais, o que aparece em cada aba, o
que a tela manda ao programa)."""
import json, os, sys
from playwright.sync_api import sync_playwright

RAIZ = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'renderer', 'index.html'))
dados = {'versaoDados': 1, 'lojas': [{'id': 'L1', 'codigo': '33694', 'nome': 'SARANDI', 'servico': 'Implantação', 'status': 'em-andamento', 'criadoEm': '',
  'conexoes': [{'id': 'c1', 'apelido': 'CENTRAL', 'tvid': '798854303', 'obs': '', 'senha': '#tvtrier!'},
               {'id': 'c2', 'apelido': 'MATRIZ', 'tvid': '230851532', 'obs': '', 'senha': ''},
               {'id': 'c3', 'apelido': 'FILIAL', 'tvid': '798854303', 'obs': '', 'senha': '#tvtrier!'}]}],
  'historico': [], 'config': {'urlWebClient': 'https://web.teamviewer.com/', 'senhaPadrao': '#tvtrier!', 'sessaoEmAba': True, 'conexaoAuto': True}, 'ui': {'sel': 'L1', 'filtro': 'todas'}}
INIT = """
window.__ch=[]; window.__auto=null; window.__pop=null;
const reg=(n)=>(...a)=>{window.__ch.push([n,...a]);return true};
Object.defineProperty(window,'acessosApi',{configurable:false,writable:false,value:{
 carregar: async()=>(%s), salvar: async d=>({ok:true}), salvarSync:d=>({ok:true}), copiar: async t=>true, copiarSenha: async t=>true, sairContaTV: async()=>true,
 info: async()=>({versao:'1.0.7',pasta:'C:/x',empacotado:true}), backupAgora: async()=>({ok:true}), abrirPasta: async()=>true,
 novidades: async()=>[], updSituacao: async()=>null, updVerificar: async()=>({ok:true}), updAplicar: async()=>({ok:true}), updStatus: async()=>null, aoMenu: ()=>{},
 registrarPrincipal: reg('principal'), palco: reg('palco'), modal: reg('modal'), sessaoFechada: reg('fechada'), configSessaoEmAba: reg('config'),
 autoConectar: reg('auto'), configAuto: reg('configAuto'), aoAuto: cb=>{window.__auto=cb}, aoPopups: cb=>{window.__pop=cb} }});
HTMLUnknownElement.prototype.getWebContentsId = function(){ return 42 };
HTMLUnknownElement.prototype.reload = function(){ window.__ch.push(['reload']) };
""" % json.dumps(dados)
falhas = []


def conferir(nome, cond, extra=''):
    print(('  ok   ' if cond else '  FALHA ') + nome + (('  ' + str(extra)) if (extra and not cond) else ''))
    if not cond: falhas.append(nome)


with sync_playwright() as p:
    b = p.chromium.launch()

    def nova():
        pg = b.new_page(viewport={'width': 1400, 'height': 860}); pg.erros = []
        pg.on('pageerror', lambda e: pg.erros.append(str(e))); pg.on('console', lambda m: pg.erros.append(m.text) if m.type == 'error' else None)
        pg.on('dialog', lambda d: d.accept())
        pg.add_init_script(INIT); pg.goto('file://' + RAIZ); pg.wait_for_selector('.card'); pg.wait_for_timeout(250)
        pg.ch = lambda: pg.evaluate('window.__ch')
        pg.autos = lambda: [c[1] for c in pg.ch() if c[0] == 'auto']
        pg.n_principal = lambda: pg.locator('webview.principal').count()
        pg.principal_visivel = lambda: pg.evaluate("!!document.querySelector('webview.principal.visivel')")
        pg.espera_visivel = lambda: pg.evaluate("!document.getElementById('viewEspera').hidden")
        pg.auto = lambda c, e, t='': pg.evaluate('([c,e,t]) => window.__auto(c,e,t)', [c, e, t])
        pg.pop = lambda c, n: pg.evaluate('([c,n]) => window.__pop(c,n)', [c, n])
        return pg

    def pronta(pg):
        pg.evaluate("document.querySelector('webview.principal').dispatchEvent(new Event('dom-ready'))"); pg.wait_for_timeout(120)

    print('Conectar todos: uma aba principal só, conexões na fila em ordem')
    pg = nova()
    pg.click('button:has-text("Conectar todos")'); pg.wait_for_timeout(250)
    conferir('só UM Web Client (aba principal) para as 3 conexões', pg.n_principal() == 1, pg.n_principal())
    conferir('3 abas de conexão + a aba "TeamViewer principal"', pg.locator('#abas .aba').count() == 2 + 1 + 3, pg.locator('#abas .aba').all_inner_texts())
    conferir('nada é enviado ao programa antes da aba principal carregar', pg.autos() == [], pg.autos())
    pronta(pg)
    conferir('a aba principal é registrada uma vez', [c for c in pg.ch() if c[0] == 'principal'] == [['principal', 42]], pg.ch())
    conferir('as conexões entram na fila na ordem em que foram abertas', pg.autos() == ['c1', 'c2', 'c3'], pg.autos())
    pg.auto('c1', 'procurando', 'Conectando sozinho…'); pg.auto('c2', 'fila', 'Na fila (1ª)'); pg.auto('c3', 'fila', 'Na fila (2ª)')
    conferir('aba da conexão que está conectando mostra o Web Client principal', pg.principal_visivel() and not pg.espera_visivel())
    pg.click('#abas .aba:has-text("MATRIZ")'); pg.wait_for_timeout(120)
    conferir('aba de quem espera na fila mostra o aviso (e não a aba principal)', pg.espera_visivel() and not pg.principal_visivel() and 'fila' in pg.inner_text('#viewEspera').lower(), pg.inner_text('#viewEspera'))
    conferir('a faixa da fila mostra a posição', 'Na fila (1ª)' in pg.inner_text('#faixa .auto'), pg.inner_text('#faixa .auto'))
    pg.screenshot(path='/tmp/tela_fila.png')

    print('A sessão da primeira abre; a vez passa para a segunda')
    pg.auto('c1', 'ok', 'Senha enviada.'); pg.pop('c1', 1); pg.auto('c2', 'procurando', 'Conectando sozinho…')
    pg.click('#abas .aba:has-text("CENTRAL")'); pg.wait_for_timeout(120)
    conferir('com a sessão aberta a aba mostra a sessão remota (nem aviso, nem Web Client por cima)', not pg.principal_visivel() and not pg.espera_visivel())
    palco = [c for c in pg.ch() if c[0] == 'palco'][-1][1]
    conferir('o palco da sessão é a aba da conexão da frente', palco['conId'] == 'c1' and palco['w'] > 300, palco)
    pg.click('#abas .aba:has-text("MATRIZ")'); pg.wait_for_timeout(120)
    conferir('a segunda, ao ser a vez dela, passa a mostrar o Web Client principal', pg.principal_visivel() and not pg.espera_visivel())
    pg.auto('c2', 'ok', 'Senha enviada.'); pg.pop('c2', 1); pg.wait_for_timeout(100)
    conferir('as duas sessões convivem: nenhuma foi fechada nem recarregada', not [c for c in pg.ch() if c[0] in ('fechada', 'reload')], pg.ch())
    conferir('continua só um Web Client', pg.n_principal() == 1)

    print('Aba "TeamViewer principal"')
    pg.click('#abas .aba:has-text("TeamViewer principal")'); pg.wait_for_timeout(120)
    conferir('mostra o Web Client e avisa que recarregar derruba todas as sessões', pg.principal_visivel() and 'todas' in pg.inner_text('#faixa').lower(), pg.inner_text('#faixa'))
    conferir('o palco fica sem conexão (as sessões ficam escondidas)', [c for c in pg.ch() if c[0] == 'palco'][-1][1]['conId'] is None)

    print('Sessão encerrada pelo TeamViewer e Reconectar')
    pg.pop('c1', 0); pg.click('#abas .aba:has-text("CENTRAL")'); pg.wait_for_timeout(120)
    conferir('aba mostra "Sessão encerrada" e continua existindo', pg.espera_visivel() and 'encerrada' in pg.inner_text('#viewEspera').lower(), pg.inner_text('#viewEspera'))
    antes = len(pg.autos()); pg.click('#faixa button:has-text("Reconectar")'); pg.wait_for_timeout(150)
    conferir('Reconectar só desta conexão: fecha a janela dela (sem tirar o registro) e entra na fila de novo', ['fechada', 'c1', False] in pg.ch() and pg.autos()[antes:] == ['c1'], (pg.ch()[-4:], pg.autos()))
    conferir('as outras sessões não foram mexidas', [c for c in pg.ch() if c[0] == 'fechada' and c[1] != 'c1'] == [] and not [c for c in pg.ch() if c[0] == 'reload'])
    pg.auto('c1', 'fila', 'Na fila'); pg.pop('c1', 1); pg.wait_for_timeout(100)
    pg.pop('c1', 1)

    print('Fechar sessões')
    pg.click('#faixa button:has-text("Fechar sessão")'); pg.wait_for_timeout(150)
    conferir('fechar uma sessão avisa o programa e mantém a aba principal (as outras ainda precisam dela)', ['fechada', 'c1', True] in pg.ch() and pg.n_principal() == 1)
    for nome, cid in (('MATRIZ', 'c2'), ('FILIAL', 'c3')):
        pg.click('#abas .aba:has-text("' + nome + '")'); pg.wait_for_timeout(100); pg.click('#faixa button:has-text("Fechar sessão")'); pg.wait_for_timeout(120)
    conferir('fechada a última sessão, a aba principal também sai', pg.n_principal() == 0 and ['principal', None] in pg.ch(), pg.ch()[-3:])
    conferir('não sobra a aba "TeamViewer principal"', pg.locator('#abas .aba:has-text("TeamViewer principal")').count() == 0)
    conferir('sem erro de JavaScript', not pg.erros, pg.erros)
    pg.close()

    print('Uma conexão de cada vez, sem conexão automática (modo manual)')
    pg = nova()
    pg.click('#abas .aba:has-text("Conexões")'); pg.click('text=Configurações e backup'); pg.wait_for_timeout(100)
    pg.click('#conexaoAuto'); pg.wait_for_timeout(100); pg.click('#dlgCfg .dlg-actions [data-action=fechar]'); pg.wait_for_timeout(100)
    pg.click('.card:has-text("CENTRAL") button:has-text("Conectar")'); pg.wait_for_timeout(200); pronta(pg)
    conferir('manual: nada é preenchido pelo programa e a aba mostra o Web Client para colar o ID', pg.autos() == [] and pg.principal_visivel())
    conferir('manual: o palco informa a conexão da frente (dona da próxima janela de sessão)', [c for c in pg.ch() if c[0] == 'palco'][-1][1]['conId'] == 'c1')
    conferir('manual: botões Copiar ID / Reconectar presentes', pg.locator('#faixa button:has-text("Copiar ID")').count() == 1 and pg.locator('#faixa button:has-text("Reconectar")').count() == 1)
    pg.close()

    print('Recarregar a aba principal')
    pg = nova()
    pg.click('button:has-text("Conectar todos")'); pg.wait_for_timeout(200); pronta(pg)
    pg.auto('c1', 'ok', ''); pg.pop('c1', 1)
    pg.click('#abas .aba:has-text("TeamViewer principal")'); pg.wait_for_timeout(100)
    pg.click('#faixa button:has-text("Recarregar")'); pg.wait_for_timeout(150)
    fech = [c for c in pg.ch() if c[0] == 'fechada']
    conferir('recarregar encerra todas as sessões (c1, c2, c3) e recarrega a aba principal uma vez', sorted(c[1] for c in fech) == ['c1', 'c2', 'c3'] and [c for c in pg.ch() if c[0] == 'reload'] == [['reload']], pg.ch())
    n = len(pg.autos()); pronta(pg)
    conferir('depois que a página carrega as conexões entram na fila de novo, em ordem', pg.autos()[n:] == ['c1', 'c2', 'c3'], pg.autos())
    pg.close()
    b.close()

print('\n' + ('TUDO CERTO' if not falhas else str(len(falhas)) + ' FALHA(S): ' + '; '.join(falhas)))
sys.exit(1 if falhas else 0)
