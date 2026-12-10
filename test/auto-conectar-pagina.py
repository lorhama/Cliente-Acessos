#!/usr/bin/env python3
"""Testa o passo do autoconectar.js (o código que roda dentro do Web Client) contra a página simulada em pagina-simulada/web-client.html.
Precisa de Playwright (pip install playwright). Não faz parte do 'node test/testes.js'. Uso: python3 test/auto-conectar-pagina.py
Imita o que o main.js faz: roda o passo a cada ~0,6 s, troca o cfg depois do clique em Conectar e, quando o passo pede 'usar-digitacao',
digita no campo em foco (o que o webContents.insertText faz no Electron)."""
import json, os, subprocess, sys, time
from playwright.sync_api import sync_playwright

RAIZ = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
HTML = open(os.path.join(RAIZ, 'test', 'pagina-simulada', 'web-client.html'), encoding='utf-8').read()
PASSO = subprocess.check_output(['node', '-e', "process.stdout.write(require('./autoconectar').PASSO.toString())"], cwd=RAIZ, text=True)
TVID, SENHA = '798854303', 'S3nh@-Secreta!'
falhas = []


def conferir(nome, cond, extra=''):
    print(('  ok   ' if cond else '  FALHA ') + nome + (('  ' + str(extra)) if (extra and not cond) else ''))
    if not cond:
        falhas.append(nome)


def rodar(pg, senha=SENHA, max_passos=45, parar_em=('logon-clicado', 'feito'), run=1, tvid=TVID, confiavel=False):
    conectou, logons, vistos, digitados = False, 0, [], []
    for _ in range(max_passos):
        cfg = {'run': run, 'id': tvid, 'digitarId': not conectou, 'confiavel': confiavel, 'verSenha': conectou and not logons, 'temSenha': bool(senha), 'senha': senha if (conectou and not logons) else ''}
        try:
            r = json.loads(pg.evaluate('(' + PASSO + ')(' + json.dumps(cfg) + ')'))
        except Exception as e:
            r = {'e': 'excecao', 'msg': str(e)[:80]}
        vistos.append(r['e']); rodar.rs.append(r)
        if r['e'] == 'conectar-clicado': conectou = True
        if r['e'] == 'usar-clique':   # clique de verdade do mouse, como o webContents.sendInputEvent do main.js
            conectou = True; pg.mouse.click(r['x'], r['y'])
        if r['e'] in parar_em: logons = 1; break
        if r['e'] in ('pede-senha', 'botao-travado', 'login', 'erro') and (r['e'] != 'login' or len(vistos) > 4): break
        if r['e'] == 'usar-digitacao':
            texto = tvid if r['alvo'] == 'id' else senha
            pg.keyboard.insert_text(texto); digitados.append(r['alvo'])
        time.sleep(0.6)
    return vistos, digitados


rodar.rs = []   # resultados de cada passo (para os testes que querem ver os detalhes)

with sync_playwright() as p:
    b = p.chromium.launch()

    def pagina(host, query='', html=HTML):
        pg = b.new_page()
        pg.route('https://' + host + '/**', lambda rota: rota.fulfill(body=html, content_type='text/html; charset=utf-8'))
        erros = []; pg.on('pageerror', lambda e: erros.append(str(e)))
        pg.goto('https://' + host + '/' + query); pg.erros = erros
        return pg

    print('Página normal (campos controlados como no React), português')
    pg = pagina('web.teamviewer.com', '?modo=normal')
    vistos, dig = rodar(pg)
    est = pg.evaluate('({e: window.__estado, c: window.__cliques, l: window.__logon, busca: document.querySelector("input[placeholder^=Pesquisar]").value})')
    conferir('terminou com a senha enviada', vistos[-1] == 'logon-clicado', vistos)
    conferir('ID preenchido sem digitação do teclado', est['e']['id'] == TVID and not dig, (est, dig))
    conferir('clicou em Conectar uma vez só', est['c']['conectar'] == 1, est['c'])
    conferir('esperou um pouco entre preencher o ID e clicar em Conectar', 'aguardando-botao' in vistos[vistos.index('id-preenchido'):vistos.index('conectar-clicado')], vistos)
    conferir('senha entregue ao campo de senha e Fazer logon clicado uma vez', est['l'] == SENHA and est['c']['logon'] == 1, est)
    conferir('a caixa de busca do topo não foi tocada', est['busca'] == '')
    conferir('depois do logon o passo não faz mais nada', json.loads(pg.evaluate('(' + PASSO + ')(' + json.dumps({'run': 1, 'id': TVID, 'digitarId': False, 'verSenha': False, 'temSenha': True, 'senha': ''}) + ')'))['e'] in ('aguardando-senha', 'id-diferente', 'sem-campo'))
    conferir('sem erro de JavaScript na página', not pg.erros, pg.erros)
    pg.close()

    print('Página em inglês')
    pg = pagina('web.teamviewer.com', '?modo=normal&idioma=en')
    vistos, dig = rodar(pg); est = pg.evaluate('({e: window.__estado, c: window.__cliques, l: window.__logon})')
    conferir('funciona com "Partner ID" / "Connect" / "Log on"', vistos[-1] == 'logon-clicado' and est['l'] == SENHA and est['c']['conectar'] == 1, (vistos, est))
    pg.close()

    print('Página que só aceita digitação de verdade (ignora eventos sintéticos)')
    pg = pagina('web.teamviewer.com', '?modo=confiavel')
    vistos, dig = rodar(pg, max_passos=70); est = pg.evaluate('({e: window.__estado, c: window.__cliques, l: window.__logon})')
    conferir('cai para a digitação do ID e da senha e conclui', vistos[-1] == 'logon-clicado' and dig == ['id', 'senha'] and est['l'] == SENHA, (vistos, dig, est))
    conferir('mesmo assim clicou uma vez em cada botão', est['c'] == {'conectar': 1, 'logon': 1}, est['c'])
    pg.close()

    print('Aba principal única: duas conexões em seguida na MESMA página')
    pg = pagina('web.teamviewer.com', '?modo=normal&reuso=1')
    v1, _ = rodar(pg, run=1, tvid='798854303', senha='senhaA!')
    time.sleep(0.6)
    v2, _ = rodar(pg, run=2, tvid='123456789', senha='senhaB!')
    est = pg.evaluate('({c: window.__cliques, h: window.__hist})')
    conferir('as duas conexões terminaram com a senha enviada', v1[-1] == 'logon-clicado' and v2[-1] == 'logon-clicado', (v1, v2))
    conferir('cada conexão usou o seu ID e a sua senha, nesta ordem', est['h'] == [{'id': '798854303', 'senha': 'senhaA!'}, {'id': '123456789', 'senha': 'senhaB!'}], est)
    conferir('um clique em Conectar e um em Fazer logon por conexão', est['c'] == {'conectar': 2, 'logon': 2}, est['c'])
    pg.close()
    pg = pagina('web.teamviewer.com', '?modo=normal&reuso=1')
    rodar(pg, run=1, tvid='798854303', senha='senhaA!'); time.sleep(0.6)
    v2, _ = rodar(pg, run=1, tvid='123456789', senha='senhaB!', max_passos=6)
    conferir('(controle) sem trocar o número da tentativa o passo não recomeçaria: é ele que faz a segunda conexão andar', 'logon-clicado' not in v2, v2)
    pg.close()

    print('Duas conexões com o MESMO ID em seguida (campo já vem preenchido da anterior)')
    pg = pagina('web.teamviewer.com', '?modo=normal&reuso=1')
    v1, _ = rodar(pg, run=1, senha='senhaA!'); time.sleep(0.6)
    v2, _ = rodar(pg, run=2, senha='senhaB!')
    est = pg.evaluate('({c: window.__cliques, h: window.__hist, d: window.__digitado})')
    conferir('as duas terminaram e cada uma usou a sua senha', v1[-1] == 'logon-clicado' and v2[-1] == 'logon-clicado' and [x['senha'] for x in est['h']] == ['senhaA!', 'senhaB!'], (v1, v2, est))
    conferir('na segunda o campo foi esvaziado e preenchido de novo (a página recebeu os dois eventos)', est['d'].count('id') == 3, est['d'])
    pg.close()

    print('Primeiro clique não abre a sessão (a página ignora o clique de script); nova tentativa com clique de verdade')
    pg = pagina('web.teamviewer.com', '?modo=cliquereal')
    vistos, _ = rodar(pg, max_passos=14, parar_em=())
    est = pg.evaluate('({c: window.__cliques, i: window.__ignorados, e: window.__estado})')
    conferir('o clique de script foi dado e ignorado pela página (reproduz o defeito)', 'conectar-clicado' in vistos and est['i'] == 1 and est['c']['conectar'] == 0 and 'logon-clicado' not in vistos, (vistos, est))
    rodar.rs = []
    v2, _ = rodar(pg, run=2, confiavel=True, parar_em=('logon-clicado', 'feito'))
    est = pg.evaluate('({c: window.__cliques, i: window.__ignorados, l: window.__logon, e: window.__estado})')
    conferir('a nova tentativa pede o clique de verdade, a sessão abre e a senha é enviada', 'usar-clique' in v2 and v2[-1] == 'logon-clicado' and est['c'] == {'conectar': 1, 'logon': 1} and est['l'] == SENHA, (v2, est))
    pedido = [r for r in rodar.rs if r['e'] == 'usar-clique']
    conferir('o pedido de clique traz só posição e formato do campo (sem o ID)', len(pedido) == 1 and set(pedido[0]) == {'e', 'x', 'y', 'n', 'fmt'} and TVID not in json.dumps(pedido[0]), pedido)
    pg.close()

    print('O TeamViewer recusa a conexão (janela "Não é possível conectar", sem pedido de senha)')
    pg = pagina('web.teamviewer.com', '?modo=recusa')
    rodar.rs = []
    vistos, dig = rodar(pg, parar_em=('logon-clicado', 'feito', 'recusada'))
    clique = [r for r in rodar.rs if r['e'] == 'conectar-clicado']
    conferir('reconhece a janela de erro e termina como "recusada"', vistos[-1] == 'recusada', vistos)
    conferir('a mensagem do TeamViewer vem no resultado, sem os números do ID', 'Não é possível conectar' in rodar.rs[-1].get('msg', '') and TVID not in rodar.rs[-1].get('msg', '') and not any(ch.isdigit() for ch in rodar.rs[-1].get('msg', '')), rodar.rs[-1])
    conferir('o clique em Conectar informa só a contagem e o formato do campo de ID', len(clique) == 1 and clique[0].get('n') == len(TVID) and set(clique[0].get('fmt', '')) <= set('N .-'), clique)
    pg.close()
    print('Segurança')
    pg = pagina('account.teamviewer.com', '?modo=loginform')
    vistos, _ = rodar(pg, max_passos=8)
    conferir('tela de login da conta (account.): não mexe em nada', set(vistos) == {'login'} and pg.evaluate('window.__estado.id') == '', vistos)
    pg.close()
    pg = pagina('web.teamviewer.com', '?modo=loginform')
    vistos, _ = rodar(pg, max_passos=14)
    conferir('formulário de login (e-mail + senha) depois do Conectar: não digita a senha', 'logon-clicado' not in vistos and vistos[-1] == 'login' and pg.evaluate('document.querySelector("input[type=password]").value') == '', vistos)
    pg.close()
    pg = pagina('web.teamviewer.com', '?modo=normal')
    vistos, _ = rodar(pg, senha='', max_passos=14, parar_em=())
    conferir('sem senha salva: para no pedido de senha e não digita nada', vistos[-1] == 'pede-senha' and pg.evaluate('document.querySelector("input[type=password]").value') == '', vistos)
    pg.close()
    pg = pagina('web.teamviewer.com', '?modo=sessao')
    vistos, _ = rodar(pg, max_passos=4, parar_em=())
    conferir('tela de sessão remota (sem campo de ID): não digita no chat', set(vistos) <= {'sem-campo'} and pg.evaluate('document.querySelector("input").value') == '', vistos)
    pg.close()
    pg = pagina('web.teamviewer.com.evil.io', '?modo=normal')
    vistos, _ = rodar(pg, max_passos=2, parar_em=())
    conferir('site que só parece o TeamViewer: não faz nada', set(vistos) == {'fora'} and pg.evaluate('window.__estado.id') == '', vistos)
    pg.close()
    b.close()

print('\n' + ('TUDO CERTO' if not falhas else str(len(falhas)) + ' FALHA(S): ' + '; '.join(falhas)))
sys.exit(1 if falhas else 0)
