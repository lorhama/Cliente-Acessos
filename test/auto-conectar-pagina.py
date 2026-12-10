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


def rodar(pg, senha=SENHA, max_passos=45, parar_em=('logon-clicado', 'feito')):
    conectou, logons, vistos, digitados = False, 0, [], []
    for _ in range(max_passos):
        cfg = {'id': TVID, 'digitarId': not conectou, 'verSenha': conectou and not logons, 'temSenha': bool(senha), 'senha': senha if (conectou and not logons) else ''}
        try:
            r = json.loads(pg.evaluate('(' + PASSO + ')(' + json.dumps(cfg) + ')'))
        except Exception as e:
            r = {'e': 'excecao', 'msg': str(e)[:80]}
        vistos.append(r['e'])
        if r['e'] == 'conectar-clicado': conectou = True
        if r['e'] in parar_em: logons = 1; break
        if r['e'] in ('pede-senha', 'botao-travado', 'login', 'erro') and (r['e'] != 'login' or len(vistos) > 4): break
        if r['e'] == 'usar-digitacao':
            texto = TVID if r['alvo'] == 'id' else senha
            pg.keyboard.insert_text(texto); digitados.append(r['alvo'])
        time.sleep(0.6)
    return vistos, digitados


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
    conferir('senha entregue ao campo de senha e Fazer logon clicado uma vez', est['l'] == SENHA and est['c']['logon'] == 1, est)
    conferir('a caixa de busca do topo não foi tocada', est['busca'] == '')
    conferir('depois do logon o passo não faz mais nada', json.loads(pg.evaluate('(' + PASSO + ')(' + json.dumps({'id': TVID, 'digitarId': False, 'verSenha': False, 'temSenha': True, 'senha': ''}) + ')'))['e'] in ('aguardando-senha', 'id-diferente', 'sem-campo'))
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
