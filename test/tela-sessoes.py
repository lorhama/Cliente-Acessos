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
dados2 = json.loads(json.dumps(dados))
dados2['lojas'].append({'id': 'L2', 'codigo': '33773', 'nome': 'CHUI', 'servico': 'Suporte', 'status': 'em-andamento', 'criadoEm': '',
  'conexoes': [{'id': 'd1', 'apelido': 'CAIXA', 'tvid': '905291040', 'obs': '', 'senha': '#tvtrier!'}]})
INIT = """
window.__ch=[]; window.__auto=null; window.__pop=null;
const reg=(n)=>(...a)=>{window.__ch.push([n,...a]);return true};
Object.defineProperty(window,'acessosApi',{configurable:false,writable:false,value:{
 carregar: async()=>(__DADOS__), salvar: async d=>({ok:true}), salvarSync:d=>({ok:true}), copiar: async t=>true, copiarSenha: async t=>true, sairContaTV: async()=>true,
 info: async()=>({versao:'1.0.7',pasta:'C:/x',empacotado:true}), backupAgora: async()=>({ok:true}), abrirPasta: async()=>true,
 novidades: async()=>[], updSituacao: async()=>null, updVerificar: async()=>({ok:true}), updAplicar: async()=>({ok:true}), updStatus: async()=>null, aoMenu: ()=>{},
 registrarPrincipal: reg('principal'), palco: reg('palco'), modal: reg('modal'), sessaoFechada: reg('fechada'), sessaoFechadas: reg('fechadas'), configSessaoEmAba: reg('config'),
 autoConectar: reg('auto'), configAuto: reg('configAuto'), modoFoco: reg('foco'), abrirMenu: reg('menu'), aoAuto: cb=>{window.__auto=cb}, aoPopups: cb=>{window.__pop=cb} }});
HTMLUnknownElement.prototype.getWebContentsId = function(){ return 42 };
HTMLUnknownElement.prototype.reload = function(){ window.__ch.push(['reload']) };
"""
falhas = []


def conferir(nome, cond, extra=''):
    print(('  ok   ' if cond else '  FALHA ') + nome + (('  ' + str(extra)) if (extra and not cond) else ''))
    if not cond: falhas.append(nome)


with sync_playwright() as p:
    b = p.chromium.launch()

    def nova(d=None, aceitar=True):
        pg = b.new_page(viewport={'width': 1400, 'height': 860}); pg.erros = []; pg.dialogos = []
        pg.on('pageerror', lambda e: pg.erros.append(str(e))); pg.on('console', lambda m: pg.erros.append(m.text) if m.type == 'error' else None)
        pg.on('dialog', lambda dl: (pg.dialogos.append(dl.message), dl.accept() if aceitar else dl.dismiss()))
        pg.add_init_script(INIT.replace('__DADOS__', json.dumps(d or dados))); pg.goto('file://' + RAIZ); pg.wait_for_selector('.card'); pg.wait_for_timeout(250)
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
    conferir('3 abas de conexão + a aba "TeamViewer principal"', pg.locator('#abas .aba:not(.aba-foco)').count() == 2 + 1 + 3, pg.locator('#abas .aba:not(.aba-foco)').all_inner_texts())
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
    conferir('fechar uma sessão avisa o programa e mantém a aba principal (as outras ainda precisam dela)', ['fechadas', ['c1']] in pg.ch() and pg.n_principal() == 1)
    for nome, cid in (('MATRIZ', 'c2'), ('FILIAL', 'c3')):
        pg.click('#abas .aba:has-text("' + nome + '")'); pg.wait_for_timeout(100); pg.click('#faixa button:has-text("Fechar sessão")'); pg.wait_for_timeout(120)
    conferir('fechada a última sessão, a aba principal continua carregada (a próxima conexão não espera o Web Client abrir)', pg.n_principal() == 1 and ['principal', None] not in pg.ch(), pg.ch()[-3:])
    conferir('a aba "TeamViewer principal" continua na lista (é por ela que se entra na conta do TeamViewer)', pg.locator('#abas .aba:has-text("TeamViewer principal")').count() == 1)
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

    print('Fechar todas de uma vez (botão da loja)')
    pg = nova()
    conferir('sem sessões o botão "Fechar todas" fica desabilitado', pg.locator('.toolbar button:has-text("Fechar todas")').is_disabled())
    pg.click('button:has-text("Conectar todos")'); pg.wait_for_timeout(200); pronta(pg)
    pg.auto('c1', 'ok', ''); pg.pop('c1', 1); pg.auto('c2', 'fila', 'Na fila (1ª)'); pg.auto('c3', 'fila', 'Na fila (2ª)')
    pg.click('#abas .aba:has-text("Conexões")'); pg.wait_for_timeout(100)
    conferir('o botão mostra quantas sessões a loja tem (abertas e na fila)', pg.locator('.toolbar button:has-text("Fechar todas (3)")').count() == 1, pg.inner_text('.toolbar'))
    pg.screenshot(path='/tmp/tela_fechar_todas.png')
    pg.click('.toolbar button:has-text("Fechar todas")'); pg.wait_for_timeout(200)
    conferir('uma pergunta só, citando as 3 sessões', len(pg.dialogos) == 1 and '3 sessões' in pg.dialogos[0] and '33694' in pg.dialogos[0], pg.dialogos)
    conferir('o programa recebe UM aviso com as três conexões (para a fila inteira de uma vez)', [c for c in pg.ch() if c[0] == 'fechadas'] == [['fechadas', ['c1', 'c2', 'c3']]], pg.ch())
    conferir('as abas de sessão saem; a aba "TeamViewer principal" e o Web Client carregado continuam', pg.locator('#abas .aba:not(.aba-foco)').count() == 3 and pg.n_principal() == 1 and ['principal', None] not in pg.ch(), pg.locator('#abas .aba:not(.aba-foco)').all_inner_texts())
    conferir('o botão volta a ficar desabilitado e "Conectar todos" liberado', pg.locator('.toolbar button:has-text("Fechar todas")').is_disabled() and not pg.locator('button:has-text("Conectar todos")').is_disabled())
    conferir('aviso na tela', '3 sessões fechadas' in pg.inner_text('#toast'), pg.inner_text('#toast'))
    conferir('o histórico registra o fim de cada atendimento', pg.evaluate("1") and 'em andamento' not in (pg.click('#abas .aba:has-text("Histórico")') or pg.inner_text('#viewHist')), pg.inner_text('#viewHist'))
    conferir('sem erro de JavaScript', not pg.erros, pg.erros)
    pg.close()

    print('Fechar todas: responder "Cancelar" não fecha nada')
    pg = nova(aceitar=False)
    pg.click('button:has-text("Conectar todos")'); pg.wait_for_timeout(200); pronta(pg)
    pg.click('#abas .aba:has-text("Conexões")'); pg.click('.toolbar button:has-text("Fechar todas")'); pg.wait_for_timeout(150)
    conferir('nada é fechado e nada é enviado ao programa', len(pg.dialogos) == 1 and not [c for c in pg.ch() if c[0] in ('fechada', 'fechadas')] and pg.n_principal() == 1 and pg.locator('#abas .aba:not(.aba-foco)').count() == 6, pg.ch())
    pg.close()

    print('Fechar todas: duas lojas (o botão da loja só fecha as dela; o da aba principal fecha tudo)')
    pg = nova(dados2)
    pg.click('button:has-text("Conectar todos")'); pg.wait_for_timeout(150)
    pg.click('#lista .item:has-text("33773")'); pg.wait_for_timeout(100)
    pg.click('button:has-text("Conectar todos")'); pg.wait_for_timeout(150); pronta(pg)
    pg.auto('c1', 'ok', ''); pg.pop('c1', 1); pg.auto('d1', 'fila', 'Na fila')
    pg.click('#lista .item:has-text("33694")'); pg.wait_for_timeout(100)
    pg.click('#abas .aba:has-text("Conexões")'); pg.wait_for_timeout(100)
    pg.click('.toolbar button:has-text("Fechar todas")'); pg.wait_for_timeout(200)
    conferir('fechar da loja 33694 encerra só c1, c2, c3', [c for c in pg.ch() if c[0] == 'fechadas'] == [['fechadas', ['c1', 'c2', 'c3']]], pg.ch())
    conferir('a sessão da outra loja continua e a aba principal fica (ela ainda precisa dela)', pg.n_principal() == 1 and not [c for c in pg.ch() if c[0] == 'principal' and c[1] is None] and '1 ●' in pg.inner_text('#lista .item:has-text("33773")'), pg.inner_text('#lista'))
    pg.click('#lista .item:has-text("33773")'); pg.wait_for_timeout(100)
    pg.click('#abas .aba:has-text("TeamViewer principal")'); pg.wait_for_timeout(100)
    pg.screenshot(path='/tmp/tela_principal_fechar.png')
    conferir('na aba principal há o botão "Fechar todas as sessões"', pg.locator('#faixa button:has-text("Fechar todas as sessões")').count() == 1)
    pg.dialogos.clear()
    pg.click('#faixa button:has-text("Fechar todas as sessões")'); pg.wait_for_timeout(200)
    conferir('uma sessão só: a pergunta fala dela, o aviso leva d1 e a aba principal continua', len(pg.dialogos) == 1 and [c for c in pg.ch() if c[0] == 'fechadas'][-1] == ['fechadas', ['d1']] and pg.n_principal() == 1 and ['principal', None] not in pg.ch(), (pg.dialogos, pg.ch()[-3:]))
    conferir('sem erro de JavaScript', not pg.erros, pg.erros)
    pg.close()

    print('Aba principal aquecida na abertura (a primeira conexão não espera o Web Client carregar)')
    pg = nova()
    conferir('o Web Client principal já existe logo que o programa abre, antes de qualquer conexão', pg.n_principal() == 1 and not pg.principal_visivel())
    conferir('e a tela não mostra nenhuma sessão por causa dele', pg.locator('#abas .aba:not(.aba-foco)').count() == 3 and 'TeamViewer principal' in pg.inner_text('#abas'))
    pronta(pg)
    conferir('quando ele carrega, o programa fica sabendo qual é a aba principal', ['principal', 42] in pg.ch(), pg.ch())
    pg.click('button:has-text("Conectar todos")'); pg.wait_for_timeout(250)
    conferir('Conectar todos: as três conexões entram na fila na hora, sem esperar outra carga da página', pg.autos() == ['c1', 'c2', 'c3'], pg.autos())
    conferir('e nenhuma segunda aba principal é criada', pg.n_principal() == 1 and not [c for c in pg.ch() if c[0] == 'reload'])
    pg.close()

    print('Aba principal parada há muito tempo é recarregada antes de conectar (sem sessões abertas)')
    pg = nova(); pronta(pg)
    pg.evaluate("(() => { const o = Date.now; window.__dn = 5 * 60 * 1000; Date.now = () => o.call(Date) + window.__dn; })()")
    pg.click('button:has-text("Conectar todos")'); pg.wait_for_timeout(250)
    conferir('parada há 5 minutos: não recarrega e conecta direto', not [c for c in pg.ch() if c[0] == 'reload'] and pg.autos() == ['c1', 'c2', 'c3'], pg.ch())
    pg.close()
    pg = nova(); pronta(pg)
    pg.evaluate("(() => { const o = Date.now; window.__dn = 31 * 60 * 1000; Date.now = () => o.call(Date) + window.__dn; })()")
    pg.click('button:has-text("Conectar todos")'); pg.wait_for_timeout(250)
    conferir('parada há 31 minutos: recarrega a página UMA vez e as conexões esperam ela carregar', [c for c in pg.ch() if c[0] == 'reload'] == [['reload']] and pg.autos() == [], pg.ch())
    pronta(pg)
    conferir('quando a página carrega de novo as conexões entram na fila, em ordem', pg.autos() == ['c1', 'c2', 'c3'], pg.autos())
    pg.close()


    print('Modo foco: sem menu lateral e sem cabeçalho, abas e botões da sessão na mesma linha')
    pg = nova()
    pg.click('button:has-text("Conectar todos")'); pg.wait_for_timeout(200); pronta(pg)
    pg.auto('c1', 'ok', 'Senha enviada. Entrando na sessão…'); pg.pop('c1', 1); pg.click('#abas .aba:has-text("CENTRAL")'); pg.wait_for_timeout(150)
    ret = lambda sel: pg.evaluate("s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return {x: r.x, y: r.y, w: r.width, h: r.height, b: r.bottom, r: r.right}; }", sel)
    antes = ret('#stage'); palco0 = [c for c in pg.ch() if c[0] == 'palco'][-1][1]
    conferir('sem o modo foco o palco começa depois do menu lateral e do cabeçalho', antes['x'] == 320 and antes['y'] > 150, antes)
    pg.click('#abas .aba-foco'); pg.wait_for_timeout(250)
    st = ret('#stage'); palco1 = [c for c in pg.ch() if c[0] == 'palco'][-1][1]
    conferir('o programa é avisado (a barra de menus do Windows se esconde)', ['foco', True] in pg.ch(), pg.ch()[-4:])
    conferir('menu lateral e cabeçalho somem', pg.evaluate("getComputedStyle(document.querySelector('.side')).display") == 'none' and pg.evaluate("getComputedStyle(document.getElementById('topo')).display") == 'none')
    conferir('o palco ocupa a largura inteira e começa logo abaixo de uma linha fina', st['x'] == 0 and st['w'] == 1400 and st['y'] < 45, st)
    conferir('a sessão recebe o palco maior (o programa reposiciona a janela da sessão)', palco1['x'] == 0 and palco1['w'] == 1400 and palco1['h'] > palco0['h'] + 150, (palco0, palco1))
    a, f = ret('#abas'), ret('#faixa')
    conferir('abas e botões da sessão ficam na MESMA linha', abs(a['y'] - f['y']) < 2 and f['x'] >= a['r'] - 1, (a, f))
    conferir('os botões da sessão aparecem inteiros', all(pg.locator('#faixa button:has-text("%s")' % t).is_visible() for t in ('Reconectar', 'Copiar ID', 'Copiar senha', 'Fechar sessão')) and f['r'] <= 1400.5, f)
    conferir('a identificação longa da faixa some, o tempo fica', not pg.locator('#faixa .ident').is_visible() and 'aberta há' in pg.inner_text('#faixa'), pg.inner_text('#faixa'))
    conferir('o botão "Sair do foco" é o primeiro da linha e as abas de sessão mostram só o apelido', pg.evaluate("document.querySelector('#abas').firstElementChild.classList.contains('aba-foco')") and not pg.locator('#abas .aba .tid').first.is_visible() and ret('#abas .aba-foco')['x'] < 10, pg.locator('#abas .aba').all_inner_texts())
    pg.wait_for_timeout(4200)
    pg.screenshot(path='/tmp/tela_foco.png')
    pg.click('#abas .aba:has-text("TeamViewer principal")'); pg.wait_for_timeout(120)
    f2 = ret('#faixa')
    conferir('na aba principal a faixa também cabe em uma linha', f2['h'] < 40 and f2['r'] <= 1400.5 and pg.locator('#faixa button:has-text("Recarregar")').is_visible(), f2)
    pg.click('#abas .aba:has-text("Conexões")'); pg.wait_for_timeout(120)
    conferir('na aba "Conexões" as abas ocupam a linha inteira e os cartões aparecem', ret('#abas')['w'] > 1300 and pg.locator('.card').count() == 3)
    pg.click('#abas .aba-foco'); pg.wait_for_timeout(250)
    conferir('"Sair do foco" volta tudo ao normal e avisa o programa', ret('#stage')['x'] == 320 and ['foco', False] in pg.ch() and pg.locator('.side').is_visible() and pg.locator('#topo').is_visible(), ret('#stage'))
    conferir('sem erro de JavaScript', not pg.erros, pg.erros)
    pg.close()

    print('Menu do programa: sem barra de menus; o botão "Menu" abre o menu do programa')
    pg = nova()
    pg.click('.side-foot button:has-text("Menu")'); pg.wait_for_timeout(120)
    conferir('o botão "Menu" do menu lateral pede ao programa para abrir o menu (popup, sem atalhos de teclado)', ['menu'] in pg.ch(), pg.ch())
    conferir('"Configurações e backup" continua ao lado', pg.locator('.side-foot button:has-text("Configurações e backup")').is_visible())
    pg.close()

    print('Modo foco: o botão do cabeçalho e a lembrança da escolha')
    pg = nova()
    pg.click('#topo button:has-text("Modo foco")'); pg.wait_for_timeout(200)
    conferir('o botão do cabeçalho liga o modo foco', pg.evaluate("document.body.classList.contains('foco')") and ['foco', True] in pg.ch(), pg.ch())
    pg.close()
    d3 = json.loads(json.dumps(dados)); d3['config']['modoFoco'] = True
    pg = nova(d3)
    conferir('se ela deixou no modo foco, o programa abre já nele e avisa o programa', pg.evaluate("document.body.classList.contains('foco')") and ['foco', True] in pg.ch() and not pg.locator('.side').is_visible(), pg.ch())
    conferir('sem erro de JavaScript', not pg.erros, pg.erros)
    pg.close()
    b.close()

print('\n' + ('TUDO CERTO' if not falhas else str(len(falhas)) + ' FALHA(S): ' + '; '.join(falhas)))
sys.exit(1 if falhas else 0)
