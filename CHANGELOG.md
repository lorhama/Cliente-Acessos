# Histórico de versões do Cliente Acessos

## 1.0.16 — 10/12/2026
- Correção: Com sessões abertas, o programa não deixa mais a aba principal do TeamViewer sair para a página da conta (login/verificação anti-robô), que derrubava as sessões
- Correção: A faixa da conexão explica a tela "Verifying that you're not a bot": é só esperar (até 1 minuto) e depois entrar na conta
- Melhoria: O registro passou a anotar quais cookies do TeamViewer existem quando a aba principal chega na página da conta (só nome e validade, nunca o valor)

## 1.0.15 — 10/12/2026
- Correção: Todas as teclas de atalho (F1 a F12, Ctrl, Alt, Esc, Tab etc.) agora vão para o computador do cliente: o programa não tem mais barra de menus nem atalhos próprios que seguravam as teclas
- Correção: A sessão que aparece (ao trocar de aba ou fechar uma janela) já fica com o teclado, sem precisar clicar nela
- Melhoria: Novo botão ☰ Menu no menu lateral (backup, modo foco, atualização, tela cheia, zoom, sair)

## 1.0.14 — 10/12/2026
- Correção: O programa deixava de fechar quando havia sessões abertas (levou 88 s na atualização e o TeamViewer mostrava “A aba principal foi fechada!”): as sessões agora somem primeiro, o aviso de “sair desta página?” do TeamViewer não trava mais o fechamento e o programa sai sozinho em 6 s se algo prender
- Melhoria: Conexão mais rápida: o Web Client do TeamViewer passa a carregar já na abertura do programa (escondido) e fica carregado; a espera antes do clique caiu de 2,5 s para 0,8 s nas conexões seguintes e a pausa entre conexões de 2,5 s para 1 s

## 1.0.13 — 10/12/2026
- Melhoria: Modo foco: esconde o menu lateral, o cabeçalho e a barra de menus do Windows; a sessão remota ocupa quase toda a janela, com as abas e os botões numa linha só (botão “Modo foco”, Ctrl+Shift+F ou menu Exibir; a escolha fica lembrada)

## 1.0.12 — 10/12/2026
- Correção: Aviso "A aba principal foi fechada!" nas sessões: a aba principal do TeamViewer e as janelas das sessões deixam de entrar em economia de energia do navegador (suspeita de causa: o sinal de vida da aba principal atrasava quando ela ficava fora de vista).
- Melhoria: O registro (conexao-automatica.log) passa a mostrar se a aba principal ou uma janela de sessão navegou, travou ou fechou, e um sinal de vida a cada 20 s (só visível/oculta e foco), para achar a causa se o aviso voltar.

## 1.0.11 — 10/12/2026
- Correção: Primeira conexão depois que a aba principal abre: o programa esvazia e preenche o ID de novo, espera um instante antes de clicar em Conectar e, se o TeamViewer não abrir a sessão em 20 s, tenta de novo (até 2 vezes) com um clique de verdade.
- Correção: Se mesmo assim a sessão não abrir, a faixa avisa que o ID já está preenchido e a fila segue (antes ficava 90 s esperando uma senha que nunca viria).
- Melhoria: O registro (conexao-automatica.log) agora mostra quando o Web Client pede uma janela de sessão e a quem ela pertence, para diagnosticar casos assim.

## 1.0.10 — 10/12/2026
- Correção: Quando o TeamViewer recusa a conexão (janela “Não é possível conectar”), o programa agora reconhece o erro, mostra a mensagem do TeamViewer na faixa e passa para a próxima conexão na hora. Antes ele esperava 90 s por uma senha que não vinha e dizia “Conectei”.
- Melhoria: O registro de diagnóstico passa a mostrar a mensagem de erro do TeamViewer e o formato do campo de ID (só a contagem de dígitos, nunca o número).

## 1.0.9 — 09/12/2026
- Melhoria: Botão “Fechar todas” na tela de cada loja: encerra de uma vez todas as sessões da loja, as abertas e as que esperam na fila, com uma pergunta só.
- Melhoria: Na aba “TeamViewer principal” há o botão “Fechar todas as sessões”, que encerra as sessões de todas as lojas.

## 1.0.8 — 09/12/2026
- Correção: O TeamViewer leva de 20 a 30 segundos para pedir a senha depois do Conectar; o programa desistia aos 30 s. Agora espera até 90 s e a faixa avisa que a demora é normal.
- Correção: A aba principal do TeamViewer não é mais escondida de verdade quando você está em outra aba (o Web Client pausava e às vezes não carregava o campo de ID).
- Melhoria: Registro de diagnóstico mostra em qual página do TeamViewer o Conectar e a senha foram enviados (sem ID nem senha).

## 1.0.7 — 09/12/2026
- Correção: Conectar todos: as sessões já feitas não caem mais quando o programa conecta as outras (aparecia “A aba principal foi fechada!”). Agora existe uma única aba do TeamViewer, igual ao Web Client no navegador, e as conexões são feitas uma de cada vez, cada sessão na sua aba.
- Melhoria: Nova aba “TeamViewer principal” (mantém todas as sessões abertas; não feche). Conexões que esperam mostram “Na fila”.
- Melhoria: Botão “Reconectar” em cada conexão: refaz só aquela sessão sem mexer nas outras (substitui “Tentar de novo” e “Recarregar”).
- Melhoria: Quando o TeamViewer encerra uma sessão, a aba avisa “Sessão encerrada” e dá para reconectar.

## 1.0.6 — 09/12/2026
- Melhoria: Conectar sozinho: ao abrir a aba, o programa preenche o ID no Web Client, clica em Conectar e digita a senha salva da conexão (uma vez só, e só no TeamViewer). Dá para desligar em Configurações; o botão “Tentar de novo” na faixa da sessão repete.
- Melhoria: Registro de diagnóstico da conexão automática (conexao-automatica.log, sem ID nem senha), para eu poder corrigir se alguma tela do TeamViewer for diferente do esperado.

## 1.0.5 — 09/12/2026
- Correção: A atualização automática voltava para a versão anterior quando um arquivo mudava sem mudar de tamanho (foi o que impediu a 1.0.3 de virar 1.0.4). Agora o atualizador confere o conteúdo de cada arquivo.

## 1.0.4 — 09/12/2026
- Melhoria: O login do TeamViewer fica guardado por até 60 dias: você entra uma vez e não precisa logar toda vez que abrir o programa
- Melhoria: Configurações: botão “Sair da conta do TeamViewer” para apagar o login guardado (trocar de conta)

## 1.0.3 — 09/12/2026
- Correção: Os avisos (toast) aparecem no topo da tela para não ficarem atrás da sessão
- Melhoria: A sessão remota do TeamViewer agora abre dentro da aba da conexão, na mesma tela do programa (antes abria em outra janela); cada conexão fica na sua aba
- Melhoria: Configurações: opção para voltar a abrir a sessão em janela separada

## 1.0.2 — 17/11/2026
- Melhoria: Senha do TeamViewer em cada conexão, já sugerida com a senha padrão (#tvtrier!), que pode ser trocada em Configurações
- Melhoria: Botão “Copiar senha” no cartão e na faixa da sessão (a senha sai da área de transferência em 1 minuto)

## 1.0.1 — 17/11/2026
- Correção: Corrigido: a tela não carregava e o botão “+ Nova loja” não respondia no programa instalado

## 1.0.0 — 17/11/2026
- Melhoria: primeira versão — menu lateral com as lojas (código, serviço e status), conexões do TeamViewer por loja, sessões do Web Client em abas dentro do programa, histórico de atendimentos, backup automático e atualização pelo GitHub.
