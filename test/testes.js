// Testes automáticos do Cliente Acessos (rodam sem Electron): node test/testes.js
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const RAIZ = path.join(__dirname, '..');
const util = require('../util');
const lib = require('../versao-lib');
const dados = require('../dados');

let ok = 0, falhas = 0;
const pendentes = [];   // testes assíncronos (async): o resultado só conta quando terminam
function t(nome, fn) {
  const certo = () => { ok++; console.log('  ok   ' + nome); }, errado = e => { falhas++; console.log('  FALHA ' + nome + '\n        ' + (e && e.message)); };
  try { const r = fn(); if (r && typeof r.then === 'function') pendentes.push(r.then(certo, errado)); else certo(); } catch (e) { errado(e); }
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'clienteacessos-test-'));

console.log('util');
t('aceita só https do TeamViewer', () => {
  assert(util.urlTeamViewerOk('https://web.teamviewer.com/'));
  assert(util.urlTeamViewerOk('https://login.teamviewer.com/x?y=1'));
  assert(util.urlTeamViewerOk('https://teamviewer.com/'));
  for (const u of ['http://web.teamviewer.com/', 'https://teamviewer.com.evil.io/', 'https://evilteamviewer.com/', 'https://evil.com/?https://web.teamviewer.com/', 'javascript:alert(1)', 'file:///c:/x', '', null, 'web.teamviewer.com'])
    assert(!util.urlTeamViewerOk(u), 'deveria recusar ' + u);
});
t('login guardado: cookie de sessão do TeamViewer ganha validade; os demais ficam como estão', () => {
  const agora = Date.UTC(2026, 11, 9, 12, 0, 0);
  const base = { name: 'tv_session', value: 'abc', domain: '.teamviewer.com', hostOnly: false, path: '/', secure: true, httpOnly: true, session: true, sameSite: 'lax' };
  const r = util.cookiePersistente(base, agora);
  assert.strictEqual(r.expirationDate, Math.floor(agora / 1000) + 60 * 86400);
  assert.strictEqual(r.url, 'https://teamviewer.com/'); assert.strictEqual(r.domain, '.teamviewer.com'); assert.strictEqual(r.value, 'abc');
  assert(r.secure && r.httpOnly); assert.strictEqual(r.sameSite, 'lax');
  const h = util.cookiePersistente({ ...base, domain: 'login.teamviewer.com', hostOnly: true, path: '/app' }, agora);
  assert.strictEqual(h.url, 'https://login.teamviewer.com/app'); assert(!('domain' in h), 'host-only não leva domain');
  assert.strictEqual(util.cookiePersistente({ ...base, session: false }, agora), null, 'já tem validade');
  assert.strictEqual(util.cookiePersistente({ ...base, domain: '.google.com' }, agora), null, 'não é do TeamViewer');
  assert.strictEqual(util.cookiePersistente({ ...base, domain: '.evilteamviewer.com' }, agora), null);
  assert.strictEqual(util.cookiePersistente(null, agora), null);
});
t('limparUA tira Electron e o nome do programa (com ou sem espaço), mantém Chrome', () => {
  const base = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ';
  const fim = 'Chrome/126.0.6478.61 Safari/537.36';
  for (const nome of ['cliente-acessos/1.0.0 ', 'Cliente Acessos/1.0.0 ', 'ClienteAcessos/1.0.0 ', '']) {
    const r = util.limparUA(base + nome + 'Chrome/126.0.6478.61 Electron/31.0.0 Safari/537.36');
    assert.strictEqual(r, base + fim, JSON.stringify(nome) + ' -> ' + r);
  }
  assert.strictEqual(util.limparUA(base + fim), base + fim);
  assert.strictEqual(util.limparUA(''), '');
});
t('hosts de login (Google/Microsoft/Apple) reconhecidos', () => {
  assert(util.HOSTS_LOGIN.test('accounts.google.com') && util.HOSTS_LOGIN.test('login.microsoftonline.com') && util.HOSTS_LOGIN.test('appleid.apple.com'));
  assert(!util.HOSTS_LOGIN.test('google.com.evil.io') && !util.HOSTS_LOGIN.test('notgoogle.com'));
});

console.log('versão e assinatura');
t('comparação de versões', () => {
  assert(lib.maior('1.0.1', '1.0.0') && lib.maior('1.1.0', '1.0.9') && lib.maior('2.0.0', '1.9.9') && lib.maior('1.0.10', '1.0.9'));
  assert(!lib.maior('1.0.0', '1.0.0') && !lib.maior('1.0.0', '1.0.1'));
});
const par = crypto.generateKeyPairSync('ed25519');
const pubPem = par.publicKey.export({ type: 'spki', format: 'pem' });
const sha = crypto.createHash('sha256').update('pacote').digest('hex');
const assinar = (versao, s) => crypto.sign(null, Buffer.from(versao + '|' + s), par.privateKey).toString('base64');
const manifesto = (o = {}) => JSON.stringify(Object.assign({ versao: '1.0.1', data: '18/11/2026', arquivo: 'atualizacao-1.0.1.zip', sha256: sha, tamanho: 10, assinatura: assinar('1.0.1', sha), notas: [] }, o));
t('manifesto assinado é aceito', () => { assert.strictEqual(lib.lerManifesto(manifesto(), pubPem).versao, '1.0.1'); });
t('versão adulterada é recusada', () => { assert.throws(() => lib.lerManifesto(manifesto({ versao: '9.9.9' }), pubPem), /assinatura/); });
t('SHA-256 adulterado é recusado', () => { assert.throws(() => lib.lerManifesto(manifesto({ sha256: crypto.createHash('sha256').update('outro').digest('hex') }), pubPem), /assinatura/); });
t('assinatura de outra chave é recusada', () => {
  const outra = crypto.generateKeyPairSync('ed25519');
  const falsa = crypto.sign(null, Buffer.from('1.0.1|' + sha), outra.privateKey).toString('base64');
  assert.throws(() => lib.lerManifesto(manifesto({ assinatura: falsa }), pubPem), /assinatura/);
});
t('sem assinatura, JSON inválido e campos faltando são recusados', () => {
  assert.throws(() => lib.lerManifesto(manifesto({ assinatura: '' }), pubPem));
  assert.throws(() => lib.lerManifesto('não é json', pubPem), /inválido/);
  assert.throws(() => lib.lerManifesto(manifesto({ arquivo: '' }), pubPem), /campos/);
  assert.throws(() => lib.lerManifesto(manifesto({ versao: '1.0' }), pubPem), /campos/);
});
t('manifesto publicado (atualizacoes/versao.json) confere com a chave embutida e com o zip', () => {
  const mf = path.join(RAIZ, 'atualizacoes', 'versao.json');
  if (!fs.existsSync(mf)) return;   // ainda não publicado
  const pem = fs.readFileSync(path.join(RAIZ, 'atualizacao-publica.pem'), 'utf8');
  const m = lib.lerManifesto(fs.readFileSync(mf, 'utf8'), pem);
  const zip = fs.readFileSync(path.join(RAIZ, 'atualizacoes', m.arquivo));
  assert.strictEqual(crypto.createHash('sha256').update(zip).digest('hex'), m.sha256, 'SHA-256 do zip diferente do manifesto');
  assert.strictEqual(zip.length, m.tamanho, 'tamanho do zip diferente do manifesto');
  const pkg = JSON.parse(fs.readFileSync(path.join(RAIZ, 'package.json'), 'utf8'));
  if (!process.env.PUBLICANDO) assert(!lib.maior(pkg.version, m.versao) , 'package.json (' + pkg.version + ') está à frente do manifesto (' + m.versao + '): falta rodar o publicador');
});

// Leitor mínimo do índice de um .zip: nome, data/hora (formato DOS) e tamanho de cada arquivo
function entradasZip(buf) {
  let e = buf.length - 22; while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  assert(e >= 0, 'zip sem índice');
  const n = buf.readUInt16LE(e + 10); let p = buf.readUInt32LE(e + 16); const r = {};
  for (let i = 0; i < n; i++) {
    const nome = buf.toString('utf8', p + 46, p + 46 + buf.readUInt16LE(p + 28));
    r[nome] = { hora: buf.readUInt16LE(p + 12), data: buf.readUInt16LE(p + 14), tamanho: buf.readUInt32LE(p + 24) };
    p += 46 + buf.readUInt16LE(p + 28) + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return r;
}
t('atualização: cada pacote tem data diferente do anterior (o robocopy pula arquivo com mesmo tamanho e mesma data: 1.0.3 -> 1.0.4 falhou assim)', () => {
  if (process.env.PUBLICANDO) return;   // o pacote novo ainda não foi gerado; a conferência final do publicador roda isto de novo
  const pasta = path.join(RAIZ, 'atualizacoes'); if (!fs.existsSync(pasta)) return;
  const zips = fs.readdirSync(pasta).filter(f => /^atualizacao-\d+\.\d+\.\d+\.zip$/.test(f)).sort((a, b) => (lib.maior(a.slice(12, -4), b.slice(12, -4)) ? 1 : -1));
  if (zips.length < 2) return;
  const [ant, atual] = zips.slice(-2).map(f => entradasZip(fs.readFileSync(path.join(pasta, f))));
  const a = ant['package.json'], b = atual['package.json']; assert(a && b, 'sem package.json no pacote');
  assert(a.data !== b.data || a.hora !== b.hora, 'o package.json do pacote novo tem a mesma data do pacote anterior: se o tamanho também for igual, o atualizador não o troca');
  const iguais = Object.keys(atual).filter(k => ant[k] && ant[k].data === atual[k].data && ant[k].hora === atual[k].hora);
  assert.deepStrictEqual(iguais, [], 'arquivos com a mesma data do pacote anterior: ' + iguais.join(', '));
});
t('atualizar.ps1 copia também arquivo igual em tamanho e data e confere o conteúdo de cada arquivo', () => {
  const ps = fs.readFileSync(path.join(RAIZ, 'atualizar.ps1'), 'utf8');
  assert(/robocopy \$tmp \$Dir [^\n]*\/IS \/IT/.test(ps), 'robocopy sem /IS /IT');
  assert(/Get-FileHash/.test(ps) && /Copy-Item -LiteralPath/.test(ps), 'sem a conferência arquivo por arquivo');
  assert(ps.indexOf('Get-FileHash') < ps.indexOf('Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue\n  $verInstalada'), 'a conferência tem de vir antes de apagar a pasta temporária');
});

console.log('dados');
t('normalizar corrige lixo e limita campos', () => {
  const n = dados.normalizar({ lojas: [{ codigo: 'x'.repeat(100), status: 'invalido', conexoes: [{ apelido: 'A', tvid: '12a3 456-789', obs: 'o' }, null, 5] }, null, 'x'], historico: [{ lojaId: 'a' }, 7], config: { urlWebClient: 'http://evil.com' }, ui: { filtro: 'xx', sel: 'q' } });
  assert.strictEqual(n.lojas.length, 1); assert.strictEqual(n.lojas[0].codigo.length, 30);
  assert.strictEqual(n.lojas[0].status, 'em-andamento'); assert.strictEqual(n.lojas[0].conexoes.length, 1);
  assert.strictEqual(n.lojas[0].conexoes[0].tvid, '123456789'); assert(n.lojas[0].id && n.lojas[0].conexoes[0].id);
  assert.strictEqual(n.historico.length, 1); assert.strictEqual(n.config.urlWebClient, dados.URL_PADRAO); assert.strictEqual(n.ui.filtro, 'todas');
  assert.deepStrictEqual(dados.normalizar(null).lojas, []);
});
t('senha: cada conexão guarda a sua; a senha padrão vem como #tvtrier! e pode ser trocada; limites', () => {
  assert.strictEqual(dados.SENHA_PADRAO, '#tvtrier!');
  assert.strictEqual(dados.normalizar(null).config.senhaPadrao, '#tvtrier!');
  assert.strictEqual(dados.normalizar({ config: {} }).config.senhaPadrao, '#tvtrier!', 'dados antigos (sem o campo) ganham a padrão');
  assert.strictEqual(dados.normalizar({ config: { senhaPadrao: 'outra#1' } }).config.senhaPadrao, 'outra#1');
  assert.strictEqual(dados.normalizar({ config: { senhaPadrao: '' } }).config.senhaPadrao, '', 'vazia é permitido (sem sugestão)');
  assert.strictEqual(dados.normalizar({ config: { senhaPadrao: 5 } }).config.senhaPadrao, '#tvtrier!');
  const n = dados.normalizar({ lojas: [{ codigo: '1', conexoes: [{ apelido: 'A', tvid: '123456789', senha: '#tvtrier!' }, { apelido: 'B', tvid: '987654321' }, { apelido: 'C', tvid: '111111111', senha: 'x'.repeat(300) }] }] });
  assert.strictEqual(n.lojas[0].conexoes[0].senha, '#tvtrier!'); assert.strictEqual(n.lojas[0].conexoes[1].senha, ''); assert.strictEqual(n.lojas[0].conexoes[2].senha.length, 100);
  const d = tmp(); dados.init(d); dados.salvar(n);
  assert.deepStrictEqual(dados.carregar(), n);
});
t('config: sessão remota dentro da aba é o padrão e só desliga se estiver explicitamente false', () => {
  assert.strictEqual(dados.normalizar(null).config.sessaoEmAba, true);
  assert.strictEqual(dados.normalizar({ config: {} }).config.sessaoEmAba, true);
  assert.strictEqual(dados.normalizar({ config: { sessaoEmAba: false } }).config.sessaoEmAba, false);
  assert.strictEqual(dados.normalizar({ config: { sessaoEmAba: 'x' } }).config.sessaoEmAba, true);
});
t('config: modo foco começa desligado e só liga se estiver explicitamente true', () => {
  assert.strictEqual(dados.normalizar(null).config.modoFoco, false);
  assert.strictEqual(dados.normalizar({ config: {} }).config.modoFoco, false, 'dados antigos (sem o campo) abrem no modo normal');
  assert.strictEqual(dados.normalizar({ config: { modoFoco: true } }).config.modoFoco, true);
  assert.strictEqual(dados.normalizar({ config: { modoFoco: 'sim' } }).config.modoFoco, false);
  assert.strictEqual(dados.normalizar({ config: { modoFoco: 1 } }).config.modoFoco, false);
});
t('salvar e carregar (ida e volta)', () => {
  const d = tmp(); dados.init(d);
  const x = dados.normalizar({ lojas: [{ id: 'L1', codigo: '33281', nome: 'Fraga', servico: 'Implantação', status: 'aguardando', conexoes: [{ id: 'C1', apelido: 'Caixa 1', tvid: '123456789', obs: '' }] }], ui: { sel: 'L1', filtro: 'todas' } });
  assert.strictEqual(dados.salvar(x).ok, true);
  assert.deepStrictEqual(dados.carregar(), x);
  assert(!fs.existsSync(path.join(d, 'dados.json.tmp')), 'não pode sobrar arquivo temporário');
});
t('arquivo danificado: guarda cópia e volta para o último backup', () => {
  const d = tmp(); dados.init(d);
  dados.salvar(dados.normalizar({ lojas: [{ id: 'L1', codigo: '77', conexoes: [] }] })); dados.backup(false);
  fs.writeFileSync(path.join(d, 'dados.json'), '{ quebrado');
  const r = dados.carregar();
  assert.strictEqual(r.lojas.length, 1); assert.strictEqual(r.lojas[0].codigo, '77');
  assert(fs.readdirSync(d).some(n => n.startsWith('dados-danificado-')), 'deveria guardar o arquivo danificado');
});
t('sem arquivo: começa vazio', () => { const d = tmp(); dados.init(d); assert.deepStrictEqual(dados.carregar().lojas, []); });
t('backups: guarda só os 14 mais recentes', () => {
  const d = tmp(); dados.init(d); dados.salvar(dados.normalizar({}));
  const pasta = path.join(d, 'backups');
  for (let i = 1; i <= 20; i++) fs.writeFileSync(path.join(pasta, 'dados-2026-01-' + String(i).padStart(2, '0') + '.json'), '{}');
  const r = dados.backup(false);
  assert.strictEqual(r.ok, true);
  const l = dados.listaBackups(); assert.strictEqual(l.length, 14);
  assert(!l.includes('dados-2026-01-01.json') && l.includes('dados-2026-01-20.json'));
});

console.log('projeto');
const pkg = JSON.parse(fs.readFileSync(path.join(RAIZ, 'package.json'), 'utf8'));
t('fechamento do programa: ignora o aviso "sair desta página?" do TeamViewer, esconde as sessões primeiro e tem saída de emergência', () => {
  const m = fs.readFileSync(path.join(RAIZ, 'main.js'), 'utf8');
  assert(/web-contents-created[\s\S]{0,200}will-prevent-unload[\s\S]{0,80}preventDefault/.test(m), 'will-prevent-unload tratado em todos os webContents');
  assert(/before-quit[\s\S]{0,120}embutidor\.esconder\(\)/.test(m), 'sessões escondidas antes de fechar');
  assert(/app\.exit\(0\)/.test(m), 'saída de emergência');
});
t('aba principal: não sai para a página da conta (login/verificação anti-robô) enquanto há sessões abertas', () => {
  const { bloquearSaidaParaConta: b } = require(path.join(RAIZ, 'util.js'));
  assert.strictEqual(b('https://account.teamviewer.com/', 1), true);
  assert.strictEqual(b('https://account.teamviewer.com/.within.website/x/cmd/anubis/api/pass-challenge?x=1', 2), true);
  assert.strictEqual(b('https://login.teamviewer.com/', 1), true);
  assert.strictEqual(b('https://account.teamviewer.com/', 0), false, 'sem sessões: pode ir (é o login normal)');
  assert.strictEqual(b('https://web.teamviewer.com/remote-support', 3), false, 'o próprio Web Client continua livre');
  assert.strictEqual(b('http://account.teamviewer.com/', 1), false);
  assert.strictEqual(b('https://account.teamviewer.com.falso.com/', 1), false);
  assert.strictEqual(b('', 1), false);
  const m = fs.readFileSync(path.join(RAIZ, 'main.js'), 'utf8');
  assert(/wc\.on\('will-navigate', segurar\)/.test(m) && /wc\.on\('will-redirect', segurar\)/.test(m), 'a aba principal confere a saída');
  assert(/bloquearSaidaParaConta\(url, n\)/.test(m) && /embutidor\.quantas\(\)/.test(m), 'usa a contagem de sessões');
  assert(/login-bloqueado/.test(fs.readFileSync(path.join(RAIZ, 'renderer', 'app.js'), 'utf8')), 'a tela avisa');
  assert(!/c\.value/.test(m.slice(m.indexOf('async function resumoCookies'), m.indexOf('async function resumoCookies') + 900)), 'o resumo de cookies nunca lê o valor');
});
t('teclado: o programa não tem barra de menus nem atalhos de menu (todas as teclas vão para a sessão remota)', () => {
  const m = fs.readFileSync(path.join(RAIZ, 'main.js'), 'utf8');
  assert(/Menu\.setApplicationMenu\(null\)/.test(m), 'sem menu da aplicação');
  assert(!/accelerator\s*:/.test(m), 'nenhum item de menu pode ter acelerador (F11, Ctrl+Mais, Ctrl+0 ficariam presos no programa)');
  assert(!/role\s*:\s*'(togglefullscreen|zoomIn|zoomOut|resetZoom|reload|toggleDevTools|close|quit|minimize)'/.test(m), 'sem roles que trazem atalho próprio');
  assert(/win\.webContents\.on\('before-input-event'/.test(m), 'o atalho do modo foco só vale na tela do programa');
  assert(!/embutidor[^\n]*before-input-event|v\.webContents\.on\('before-input-event'/.test(m), 'a sessão remota não pode ter filtro de teclas');
  assert(/removeMenu\(\)/.test(m));
});
t('arquivos do instalador (build.files) existem', () => {
  for (const p of pkg.build.files) {
    const alvo = path.join(RAIZ, p.replace(/\/\*\*$/, ''));
    assert(fs.existsSync(alvo), 'não existe: ' + p);
  }
});
t('versão do package.json aparece em novidades.json', () => {
  const nov = JSON.parse(fs.readFileSync(path.join(RAIZ, 'novidades.json'), 'utf8')).versoes;
  assert(nov.some(v => v.versao === pkg.version), 'novidades.json sem a versão ' + pkg.version);
});
t('atualizacao.json aponta para https', () => {
  const j = JSON.parse(fs.readFileSync(path.join(RAIZ, 'atualizacao.json'), 'utf8'));
  assert(/^https:\/\//.test(j.manifesto));
});
t('chave privada não está dentro do projeto versionado', () => {
  const gi = fs.readFileSync(path.join(RAIZ, '.gitignore'), 'utf8');
  assert(/\.chaves\//.test(gi));
  const pub = fs.readFileSync(path.join(RAIZ, 'atualizacao-publica.pem'), 'utf8');
  assert(/BEGIN PUBLIC KEY/.test(pub) && !/PRIVATE/.test(pub));
  for (const n of fs.readdirSync(RAIZ)) if (fs.statSync(path.join(RAIZ, n)).isFile()) assert(!/PRIVATE KEY/.test(fs.readFileSync(path.join(RAIZ, n), 'utf8').slice(0, 4000)) || n === 'testes.js', 'chave privada encontrada em ' + n);
});
t('atualizar.ps1 é ASCII puro (não quebra no PowerShell 5.1) e tem os parâmetros esperados', () => {
  const b = fs.readFileSync(path.join(RAIZ, 'atualizar.ps1'));
  for (const x of b) assert(x < 128, 'caractere não-ASCII no atualizar.ps1');
  const s = b.toString();
  for (const p of ['$Zip', '$Dir', '$Versao', '$Anterior', '$Exe', '$Data', '$Elevado', '$Self']) assert(s.includes(p), 'faltando ' + p);
});
t('tela: index.html liga style.css e app.js, com CSP', () => {
  const h = fs.readFileSync(path.join(RAIZ, 'renderer', 'index.html'), 'utf8');
  assert(h.includes('style.css') && h.includes('app.js') && /Content-Security-Policy/.test(h));
  assert(!/<script(?![^>]*src=)/.test(h), 'script inline não é permitido pela CSP');
  assert(!/ on\w+=/.test(h), 'atributo de evento inline não é permitido pela CSP');
});

t('tela: app.js executa sem erro quando a ponte do preload é uma propriedade global não configurável (como no Electron)', () => {
  const vm = require('vm');
  const pre = fs.readFileSync(path.join(RAIZ, 'preload.js'), 'utf8');
  const nomes = [...pre.matchAll(/exposeInMainWorld\(\s*'([^']+)'/g)].map(m => m[1]);
  assert(nomes.length === 1, 'esperava uma ponte no preload');
  const src = fs.readFileSync(path.join(RAIZ, 'renderer', 'app.js'), 'utf8');
  const el = () => new Proxy(function () {}, { get: (_t, k) => k === 'classList' ? { toggle() {}, add() {}, remove() {} } : (k === 'dataset' ? {} : el()), apply: () => el(), set: () => true });
  const ctx = vm.createContext({ document: { getElementById: el, createElement: el, addEventListener() {}, createTextNode: el, body: el() }, window: { addEventListener() {} }, setInterval() { return 0; }, setTimeout() { return 0; }, clearTimeout() {}, clearInterval() {}, requestAnimationFrame() { return 0; },
    ResizeObserver: class { observe() {} }, MutationObserver: class { observe() {} }, console });
  // a ponte: não configurável e não gravável, igual ao contextBridge
  vm.runInContext('Object.defineProperty(globalThis, ' + JSON.stringify(nomes[0]) + ', { value: { info: async () => null, carregar: async () => null }, configurable: false, writable: false });', ctx);
  ctx.window.acessosApi = vm.runInContext(nomes[0], ctx);
  vm.runInContext(src, ctx, { filename: 'app.js' });   // SyntaxError aqui = a tela inteira não carrega
  // e o mesmo nome 'api' (versão 1.0.0) tem de ser detectado como erro
  const ctx2 = vm.createContext({});
  vm.runInContext("Object.defineProperty(globalThis, 'api', { value: {}, configurable: false });", ctx2);
  assert.throws(() => vm.runInContext('const api = 1;', ctx2), /already been declared/);
});

console.log('conexão automática (autoconectar.js, com páginas simuladas)');
{
  const ac = require('../autoconectar');
  const TVID = '798854303', SENHA = 'S3nh@-Secreta!';
  const cfgDe = codigo => JSON.parse(/\)\((\{.*\})\)$/s.exec(codigo)[1]);   // o cfg que foi enviado à página
  // monta um cenário: páginas falsas com respostas combinadas, relógio falso e tudo o que o módulo avisou/registrou
  const cenario = (respostas, { urls = ['https://web.teamviewer.com/'], senha = SENHA, temSessao, clicar } = {}) => {
    const c = { t: 1000, avisos: [], textos: [], logs: [], codigos: [], digitados: [] };
    const ctxs = urls.map((u, i) => ({ i, getURL: () => u }));
    const fila = respostas.slice();
    const a = ac.criar({
      contextos: () => ctxs, agora: () => c.t, setIntervalo: () => 1, limparIntervalo: () => {}, ...(temSessao ? { temSessao } : {}), ...(clicar ? { clicar } : {}),
      executar: async (ctx, codigo) => { c.codigos.push({ ctx: ctx.i, codigo, cfg: cfgDe(codigo) }); const r = fila.length > 1 ? fila.shift() : fila[0]; return JSON.stringify(typeof r === 'function' ? r(ctx, cfgDe(codigo)) : r); },
      digitar: async (ctx, texto) => { c.digitados.push(texto); },
      avisar: (conId, estado, texto) => { c.avisos.push(estado); c.textos.push(texto); }, log: l => c.logs.push(l),
    });
    c.a = a; c.iniciar = () => a.iniciar('conexao-1', { tvid: TVID, senha });
    c.passos = async n => { for (let i = 0; i < n; i++) { await a.tick('conexao-1'); c.t += 600; } };
    return c;
  };
  t('fluxo completo: preenche o ID, clica em Conectar, digita a senha uma vez e termina', async () => {
    const c = cenario([{ e: 'sem-campo' }, { e: 'id-preenchido' }, { e: 'conectar-clicado' }, { e: 'aguardando-senha' }, { e: 'senha-preenchida' }, { e: 'logon-clicado' }]);
    assert(c.iniciar()); await c.passos(8);
    assert.deepStrictEqual(c.avisos, ['procurando', 'id', 'conectando', 'senha', 'ok']);
    assert.strictEqual(c.codigos.length, 6, 'depois de enviar a senha não roda mais nada: ' + c.codigos.length);
    assert.deepStrictEqual(c.a.estado('conexao-1'), { fim: true, conectou: true, logons: 1 });
  });
  t('a senha só vai para a página depois do clique em Conectar, e nunca para o registro', async () => {
    const c = cenario([{ e: 'sem-campo' }, { e: 'id-preenchido' }, { e: 'conectar-clicado' }, { e: 'senha-preenchida' }, { e: 'logon-clicado' }]);
    c.iniciar(); await c.passos(6);
    const antes = c.codigos.slice(0, 3), depois = c.codigos.slice(3);
    antes.forEach(x => { assert(!x.codigo.includes(SENHA), 'senha enviada antes de Conectar'); assert.strictEqual(x.cfg.verSenha, false); assert.strictEqual(x.cfg.senha, ''); assert.strictEqual(x.cfg.digitarId, true); });
    depois.forEach(x => { assert.strictEqual(x.cfg.verSenha, true); assert.strictEqual(x.cfg.senha, SENHA); assert.strictEqual(x.cfg.digitarId, false); });
    c.logs.forEach(l => { assert(!l.includes(SENHA), 'senha no registro'); assert(!l.includes(TVID), 'ID no registro'); });
  });
  t('só age em páginas https do teamviewer.com (nunca em site parecido, http ou outro domínio)', async () => {
    const c = cenario([{ e: 'sem-campo' }], { urls: ['https://teamviewer.com.evil.io/', 'http://web.teamviewer.com/', 'https://evilteamviewer.com/', 'about:blank', 'https://accounts.google.com/'] });
    c.iniciar(); await c.passos(3); assert.strictEqual(c.codigos.length, 0);
    const c2 = cenario([{ e: 'sem-campo' }], { urls: ['https://web.teamviewer.com/'] }); c2.iniciar(); await c2.passos(1); assert.strictEqual(c2.codigos.length, 1);
  });
  t('conexão sem senha salva: não manda senha nenhuma e avisa para digitar', async () => {
    const c = cenario([{ e: 'conectar-clicado' }, { e: 'pede-senha' }], { senha: '' });
    c.iniciar(); await c.passos(3);
    assert.deepStrictEqual(c.avisos, ['procurando', 'conectando', 'manual']); c.codigos.forEach(x => assert.strictEqual(x.cfg.senha, ''));
    assert.strictEqual(c.a.estado('conexao-1').logons, 0);
  });
  t('tela de login da conta: espera sem desistir e continua quando a página volta', async () => {
    const c = cenario([{ e: 'login' }, { e: 'login' }, { e: 'sem-campo' }, { e: 'id-preenchido' }]);
    c.iniciar(); c.t += 100000; await c.passos(1);   // 100 s esperando o login: dentro do prazo, e o prazo foi renovado
    c.t += 100000; await c.passos(4);
    assert.deepStrictEqual(c.avisos.slice(0, 4), ['procurando', 'login', 'procurando', 'id']);
  });
  t('sem conseguir preencher em 2 minutos: desiste e manda usar Copiar ID/Copiar senha', async () => {
    const c = cenario([{ e: 'sem-campo' }]);
    c.iniciar(); await c.passos(2); c.t += ac.PRAZO + 1000; await c.passos(1);
    assert.deepStrictEqual(c.avisos, ['procurando', 'parou']); assert.strictEqual(c.a.estado('conexao-1').fim, true);
    const n = c.codigos.length; await c.passos(3); assert.strictEqual(c.codigos.length, n, 'depois de desistir não roda mais nada');
  });
  t('conectou e o TeamViewer não pediu senha em 30 s: dá por concluído sem digitar nada', async () => {
    const c = cenario([{ e: 'conectar-clicado' }, { e: 'aguardando-senha' }]);
    c.iniciar(); await c.passos(2); c.t += ac.ESPERA_SEM_SENHA + 1000; await c.passos(1);
    assert.deepStrictEqual(c.avisos, ['procurando', 'conectando', 'semsenha']); assert.strictEqual(c.a.estado('conexao-1').logons, 0);
  });
  // o Conectar foi clicado e o TeamViewer não abriu nenhuma janela de sessão (caso real: 1ª conexão depois da aba principal recém-carregada)
  const clicaEEspera = (ctx, cfg) => (cfg.digitarId ? (cfg.confiavel ? { e: 'usar-clique', x: 120, y: 40, n: 9, fmt: 'NNNNNNNNN' } : { e: 'conectar-clicado', n: 9, fmt: 'NNNNNNNNN' }) : { e: 'aguardando-senha' });
  t('clicou em Conectar e a sessão não abriu: tenta de novo com clique de verdade (no máximo 2 vezes) e termina como "semjanela"', async () => {
    const cliques = [];
    const c = cenario([clicaEEspera], { temSessao: () => false, clicar: async (ctx, x, y) => { cliques.push([ctx.i, x, y]); } });
    c.iniciar(); await c.passos(1);
    assert.strictEqual(c.codigos[0].cfg.confiavel, false, 'a primeira tentativa usa o clique de script'); assert.strictEqual(c.codigos[0].cfg.espera, ac.ESPERA_ANTES_CLIQUE);
    c.t += ac.ESPERA_ABRIR - 1000; await c.passos(1); assert.strictEqual(c.logs.filter(l => /tentando de novo/.test(l)).length, 0, 'antes do prazo não tenta de novo');
    c.t += 2000; await c.passos(2);   // estourou o prazo: refaz o ID e clica de verdade
    assert(c.logs.some(l => /não abriu a sessão em 20 s; tentando de novo \(1\/2\)/.test(l)), c.logs.join(' | '));
    assert.deepStrictEqual(cliques, [[0, 120, 40]]); assert.strictEqual(c.codigos[c.codigos.length - 1].cfg.confiavel, true);
    assert(c.logs.some(l => /clicou em Conectar \[tentativa 2\] \(clique de verdade\)/.test(l)), c.logs.join(' | '));
    c.t += ac.ESPERA_ABRIR + 1000; await c.passos(2);
    assert(c.logs.some(l => /tentando de novo \(2\/2\)/.test(l))); assert.strictEqual(cliques.length, 2);
    c.t += ac.ESPERA_ABRIR + 1000; await c.passos(1); assert.strictEqual(c.logs.filter(l => /tentando de novo/.test(l)).length, 2, 'só 2 novas tentativas');
    assert.strictEqual(c.avisos.includes('semjanela'), false, 'ainda dentro da espera final');
    c.t += ac.ESPERA_SEM_SENHA + 1000; await c.passos(1);
    assert.strictEqual(c.avisos[c.avisos.length - 1], 'semjanela'); assert(/não abriu a sessão/.test(c.textos[c.textos.length - 1]));
    assert.deepStrictEqual(c.a.estado('conexao-1'), { fim: true, conectou: true, logons: 0 });
    c.logs.forEach(l => { assert(!l.includes(TVID), 'ID no registro'); assert(!l.includes(SENHA), 'senha no registro'); });
    assert.strictEqual(c.codigos.filter(x => x.cfg.digitarId && x.codigo.includes(SENHA)).length, 0, 'a senha não vai à página nas tentativas de preencher/clicar (só depois do clique, como sempre)');
  });
  t('a sessão abriu (janela da conexão ou página /Connect): não clica de novo, mesmo passando o prazo', async () => {
    const cliques = [];
    const c1 = cenario([clicaEEspera], { clicar: async () => { cliques.push(1); } });   // temSessao padrão: a janela existe
    c1.iniciar(); await c1.passos(1); c1.t += ac.ESPERA_ABRIR + 5000; await c1.passos(2);
    assert.strictEqual(cliques.length, 0); assert.strictEqual(c1.logs.filter(l => /tentando de novo/.test(l)).length, 0);
    const c2 = cenario([clicaEEspera], { temSessao: () => false, urls: ['https://web.teamviewer.com/remote-support', 'https://web.teamviewer.com/Connect?x=1'], clicar: async () => { cliques.push(2); } });
    c2.iniciar(); await c2.passos(1); c2.t += ac.ESPERA_ABRIR + 5000; await c2.passos(2);
    assert.strictEqual(cliques.length, 0); assert.strictEqual(c2.logs.filter(l => /tentando de novo/.test(l)).length, 0);
  });
  t('sem a função de clique de verdade, a nova tentativa usa o clique de script (e mesmo assim termina)', async () => {
    const c = cenario([clicaEEspera], { temSessao: () => false });
    c.iniciar(); await c.passos(1); c.t += ac.ESPERA_ABRIR + 1000; await c.passos(2);
    assert(c.logs.some(l => /tentando de novo \(1\/2\)/.test(l))); assert.strictEqual(c.codigos[c.codigos.length - 1].cfg.confiavel, false);
  });
  t('a janela da sessão (outra página da conexão) também é conferida, e é ela que pode receber a senha', async () => {
    const vez = [0, 0];
    const resp = ctx => { const n = vez[ctx.i]++; if (ctx.i === 0) return n === 0 ? { e: 'conectar-clicado' } : { e: 'aguardando-senha' }; return n < 2 ? { e: 'sem-campo' } : { e: 'logon-clicado' }; };
    const c = cenario([resp], { urls: ['https://web.teamviewer.com/', 'https://web.teamviewer.com/session'] });
    c.iniciar(); await c.passos(4);
    assert.deepStrictEqual(c.codigos.slice(0, 2).map(x => x.ctx), [0, 1]);
    const dep = c.codigos.filter(x => x.cfg.verSenha); assert(dep.length >= 2 && dep.every(x => x.cfg.senha === SENHA));
    assert.deepStrictEqual(c.a.estado('conexao-1'), { fim: true, conectou: true, logons: 1 }); assert.strictEqual(c.avisos[c.avisos.length - 1], 'ok');
    const n = c.codigos.length; await c.passos(2); assert.strictEqual(c.codigos.length, n, 'senha enviada uma vez só: nada mais roda');
  });
  t('preenchimento que a página não percebeu: usa a digitação do Electron (ID e senha)', async () => {
    const c = cenario([{ e: 'usar-digitacao', alvo: 'id' }, { e: 'conectar-clicado' }, { e: 'usar-digitacao', alvo: 'senha' }, { e: 'logon-clicado' }]);
    c.iniciar(); await c.passos(5);
    assert.deepStrictEqual(c.digitados, [TVID, SENHA]);
    c.logs.forEach(l => { assert(!l.includes(SENHA)); assert(!l.includes(TVID)); });
  });
  t('dados inválidos não iniciam nada; parar e iniciar de novo recomeça do zero', async () => {
    const c = cenario([{ e: 'logon-clicado' }]);
    assert(!c.a.iniciar('', { tvid: TVID })); assert(!c.a.iniciar('x', { tvid: '123' })); assert(!c.a.iniciar('x', { tvid: '1'.repeat(13) }));
    assert(c.iniciar()); await c.passos(1); assert.strictEqual(c.a.estado('conexao-1').fim, true);
    c.iniciar(); assert.strictEqual(c.a.estado('conexao-1').fim, false, 'recomeçou'); c.a.parar('conexao-1'); assert.strictEqual(c.a.estado('conexao-1'), null);
  });
  // várias conexões na mesma aba principal: uma por vez, cada uma com a sua tentativa (run)
  const multi = ({ janela = () => true } = {}) => {
    const c = { t: 1000, avisos: [], logs: [], codigos: [], ativas: new Set(), simultaneas: 0 };
    const sessoes = new Set();   // conexões cuja janela de sessão já "abriu"
    const a = ac.criar({
      contextos: conId => [{ conId, getURL: () => 'https://web.teamviewer.com/' }], temSessao: id => janela(id, sessoes) && sessoes.has(id),
      agora: () => c.t, setIntervalo: () => 1, limparIntervalo: () => {},
      executar: async (ctx, codigo) => {
        const cfg = cfgDe(codigo); c.codigos.push({ conId: ctx.conId, cfg });
        const r = cfg.verSenha ? { e: 'logon-clicado' } : (cfg.digitarId ? { e: 'conectar-clicado' } : { e: 'aguardando-senha' });
        return JSON.stringify(r);
      },
      digitar: async () => {}, avisar: (conId, estado) => c.avisos.push(conId + ':' + estado), log: l => c.logs.push(l),
    });
    c.a = a; c.sessoes = sessoes;
    c.passo = async (ms = 600) => { c.t += ms; await a.rodada(); };   // uma volta do relógio do programa: passa a vez e roda a conexão ativa
    return c;
  };
  t('várias conexões: só a primeira usa a aba principal; as outras esperam na fila com a posição', async () => {
    const c = multi();
    ['A', 'B', 'C'].forEach(x => assert(c.a.iniciar(x, { tvid: TVID, senha: SENHA })));
    assert.strictEqual(c.a.ativa(), 'A'); assert.strictEqual(c.a.posicao('B'), 1); assert.strictEqual(c.a.posicao('C'), 2); assert.strictEqual(c.a.posicao('A'), 0);
    assert.deepStrictEqual(c.avisos.filter(x => x.endsWith(':fila')), ['B:fila', 'C:fila']);
    await c.passo(); await c.passo(); await c.passo();
    assert(c.codigos.length >= 2 && c.codigos.every(x => x.conId === 'A'), 'B e C não podem tocar na aba principal enquanto A conecta');
  });
  t('a próxima conexão só começa depois que a anterior terminou e a janela da sessão dela abriu', async () => {
    const c = multi();
    ['A', 'B'].forEach(x => c.a.iniciar(x, { tvid: TVID, senha: SENHA }));
    for (let i = 0; i < 4; i++) await c.passo();
    assert.strictEqual(c.a.estado('A').fim, true, 'A enviou a senha'); assert.strictEqual(c.a.ativa(), 'A', 'mas B espera: a sessão de A ainda não abriu');
    await c.passo(); assert.strictEqual(c.a.ativa(), 'A', 'continua esperando a janela');
    assert(!c.codigos.some(x => x.conId === 'B'), 'B não pode ter rodado');
    c.sessoes.add('A');                        // a janela da sessão de A apareceu
    await c.passo(100); assert.strictEqual(c.a.ativa(), null, 'A liberou a vez; B ainda espera a pausa entre conexões'); assert(!c.codigos.some(x => x.conId === 'B'));
    await c.passo(ac.PAUSA_ENTRE);
    assert.strictEqual(c.a.ativa(), 'B'); assert(c.avisos.includes('B:procurando'));
    await c.passo(); assert(c.codigos.some(x => x.conId === 'B'));
  });
  t('espera antes do clique: inteira só na primeira conexão da aba principal; curta nas seguintes; inteira de novo depois de esfriar', async () => {
    const c = multi();
    ['A', 'B', 'C'].forEach(x => c.a.iniciar(x, { tvid: TVID, senha: SENHA }));
    const espera = id => (c.codigos.filter(x => x.conId === id && x.cfg.digitarId)[0] || {}).cfg;
    for (let i = 0; i < 4; i++) await c.passo();
    assert.strictEqual(espera('A').espera, ac.ESPERA_ANTES_CLIQUE, 'a primeira conexão da página recém-carregada espera o tempo inteiro');
    c.sessoes.add('A'); await c.passo(100); await c.passo(ac.PAUSA_ENTRE + 100);
    for (let i = 0; i < 4; i++) await c.passo();
    assert.strictEqual(espera('B').espera, ac.ESPERA_ANTES_CLIQUE_QUENTE, 'a segunda, com a página já "assentada", espera pouco');
    assert(ac.ESPERA_ANTES_CLIQUE_QUENTE < ac.ESPERA_ANTES_CLIQUE && ac.PAUSA_ENTRE <= 1000, 'as esperas próprias ficaram curtas');
    c.sessoes.add('B'); await c.passo(100); c.a.esfriar(); await c.passo(ac.PAUSA_ENTRE + 100);   // a aba principal recarregou antes da vez de C
    for (let i = 0; i < 4; i++) await c.passo();
    assert.strictEqual(espera('C').espera, ac.ESPERA_ANTES_CLIQUE, 'se a aba principal recarregou, volta a esperar o tempo inteiro');
  });
  t('a aba principal só fica "quente" por um tempo depois da última sessão aberta', async () => {
    const c = multi();
    c.a.iniciar('A', { tvid: TVID, senha: SENHA });
    for (let i = 0; i < 4; i++) await c.passo();
    c.sessoes.add('A'); await c.passo(100);
    c.t += ac.TEMPO_QUENTE + 1000;
    c.a.iniciar('B', { tvid: TVID, senha: SENHA }); for (let i = 0; i < 4; i++) await c.passo();
    assert.strictEqual(c.codigos.filter(x => x.conId === 'B' && x.cfg.digitarId)[0].cfg.espera, ac.ESPERA_ANTES_CLIQUE, 'passou o tempo: espera inteira');
  });
  t('se a janela da sessão nunca abrir, a fila não trava: passa para a próxima depois de uma espera', async () => {
    const c = multi();
    ['A', 'B'].forEach(x => c.a.iniciar(x, { tvid: TVID, senha: SENHA }));
    for (let i = 0; i < 4; i++) await c.passo();
    assert.strictEqual(c.a.ativa(), 'A');
    c.t += ac.ESPERA_JANELA + 1000; await c.passo(100); assert.strictEqual(c.a.ativa(), null, 'liberou a vez de A'); await c.passo(ac.PAUSA_ENTRE + 100);
    assert.strictEqual(c.a.ativa(), 'B');
  });
  t('conexão que não conseguiu preencher (parou) libera a vez sem esperar janela', async () => {
    const c = multi();
    ['A', 'B'].forEach(x => c.a.iniciar(x, { tvid: TVID, senha: SENHA }));
    c.t += ac.PRAZO + 1000; await c.a.tick('A');   // passou o prazo de A sem conectar
    assert(c.avisos.includes('A:parou')); await c.passo(ac.PAUSA_ENTRE + 100);
    assert.strictEqual(c.a.ativa(), 'B');
  });
  t('cada conexão usa a sua tentativa (run) e o seu ID; fechar a ativa passa a vez; fechar uma da fila a tira', async () => {
    const c = multi();
    c.a.iniciar('A', { tvid: '111111111', senha: 'a' }); c.a.iniciar('B', { tvid: '222222222', senha: 'b' }); c.a.iniciar('C', { tvid: '333333333', senha: 'c' });
    await c.passo();
    const rodadaA = c.codigos[0].cfg;
    c.a.parar('B'); assert.strictEqual(c.a.posicao('C'), 1, 'C sobe na fila');
    c.a.parar('A'); assert.strictEqual(c.a.ativa(), 'C', 'A saiu: a vez passa para C na hora');
    await c.passo();
    const rodadaC = c.codigos[c.codigos.length - 1].cfg;
    assert.strictEqual(rodadaC.id, '333333333'); assert.notStrictEqual(rodadaC.run, rodadaA.run, 'tentativa nova: a aba principal recomeça o andamento');
    assert.strictEqual(rodadaA.id, '111111111');
    c.a.iniciar('A', { tvid: '111111111', senha: 'a' }); assert.strictEqual(c.a.posicao('A'), 1, 'quem volta entra no fim da fila');
  });
  t('fechar todas: a fila inteira sai de uma vez, sem passar a vez para quem também está saindo', async () => {
    const c = multi();
    ['A', 'B', 'C', 'D'].forEach(x => c.a.iniciar(x, { tvid: TVID, senha: SENHA }));
    await c.passo();
    const antes = c.avisos.length;
    c.a.pararVarias(['A', 'B', 'C', 'D']);
    assert.strictEqual(c.a.ativa(), null); ['A', 'B', 'C', 'D'].forEach(x => { assert.strictEqual(c.a.estado(x), null); assert.strictEqual(c.a.posicao(x), 0); });
    assert(!c.avisos.slice(antes).some(x => /:procurando$/.test(x)), 'nenhuma conexão pode começar durante o fechamento: ' + c.avisos.slice(antes));
    const n = c.codigos.length; await c.passo(10000); await c.passo(10000);
    assert.strictEqual(c.codigos.length, n, 'nada roda na aba principal depois de fechar tudo');
    // fechar só parte: quem sobra assume a vez (as lojas que continuam abertas não ficam paradas)
    ['A', 'B', 'C'].forEach(x => c.a.iniciar(x, { tvid: TVID, senha: SENHA }));
    c.a.pararVarias(['A', 'B']); assert.strictEqual(c.a.ativa(), 'C'); assert.strictEqual(c.a.posicao('C'), 0);
    c.a.pararVarias([]); c.a.pararVarias(['nao-existe']); assert.strictEqual(c.a.ativa(), 'C', 'lista vazia ou desconhecida não mexe em nada');
  });
  t('o TeamViewer recusa ("Não é possível conectar"): termina na hora com a mensagem dele, sem esperar a senha, e a fila segue', async () => {
    const c = { t: 1000, avisos: [], textos: [], logs: [] };
    const msg = 'Não é possível conectar Seu parceiro não está conectado à internet ou o TeamViewer de seu parceiro não está aberto ainda. Peça para que seu parceiro verifique. ' + TVID;
    const a = ac.criar({
      contextos: () => [{ getURL: () => 'https://web.teamviewer.com/Connect?x=1' }], temSessao: () => false, agora: () => c.t, setIntervalo: () => 1, limparIntervalo: () => {},
      executar: async (ctx, codigo) => { const cfg = cfgDe(codigo); return JSON.stringify(cfg.digitarId ? { e: 'conectar-clicado', n: 10, fmt: 'N NNN NNN NNN' } : (cfg.id === '111111111' ? { e: 'recusada', msg } : { e: 'logon-clicado' })); },
      digitar: async () => {}, avisar: (id, e, tx) => { c.avisos.push(id + ':' + e); c.textos.push(tx); }, log: l => c.logs.push(l),
    });
    a.iniciar('A', { tvid: '111111111', senha: SENHA }); a.iniciar('B', { tvid: '222222222', senha: SENHA });
    await a.rodada(); c.t += 600; await a.rodada();          // A clica em Conectar; o TeamViewer mostra o erro
    assert(c.avisos.includes('A:recusada'), c.avisos.join()); assert.strictEqual(a.estado('A').logons, 0);
    const txt = c.textos[c.avisos.indexOf('A:recusada')];
    assert(/Não é possível conectar/.test(txt) && /Reconectar/.test(txt), txt); assert(!txt.includes(TVID), 'o texto da tela não leva números do ID');
    assert(c.logs.some(l => /recusada pelo TeamViewer em \/Connect: Não é possível conectar/.test(l)), c.logs.join(' | '));
    assert(c.logs.some(l => /clicou em Conectar \[campo de ID com 10 dígitos, formato N NNN NNN NNN\] em \/Connect/.test(l)), c.logs.join(' | '));
    c.logs.forEach(l => { assert(!l.includes(TVID)); assert(!l.includes(SENHA)); });
    const tFalha = c.t; c.t += ac.PAUSA_ENTRE + 100; await a.rodada();
    assert.strictEqual(a.ativa(), 'B', 'a próxima conexão começa logo (sem os ' + ac.ESPERA_SEM_SENHA / 1000 + ' s de espera da senha)'); assert(c.t - tFalha < 5000);
    assert(c.avisos.includes('B:procurando'));
  });
  t('nunca duas conexões rodam ao mesmo tempo e nenhuma senha vai para o registro', async () => {
    const c = multi({ janela: () => true });
    ['A', 'B', 'C'].forEach(x => c.a.iniciar(x, { tvid: TVID, senha: SENHA }));
    for (let i = 0; i < 60; i++) { const v = c.a.ativa(); if (v) c.sessoes.add(v); await c.passo(1000); }
    assert.deepStrictEqual([...new Set(c.codigos.map(x => x.conId))], ['A', 'B', 'C'], 'as três foram feitas, na ordem');
    ['A', 'B', 'C'].forEach(x => assert.strictEqual(c.a.estado(x).logons, 1, x + ' enviou a senha uma vez'));
    const ordem = c.codigos.map(x => x.conId); assert.deepStrictEqual(ordem, ordem.slice().sort(), 'sem misturar as conexões');
    c.logs.forEach(l => { assert(!l.includes(SENHA)); assert(!l.includes(TVID)); });
  });
  t('pedido de senha que demora (20 a 30 s no Windows dela): ainda recebe a senha; o registro diz a página, nunca ID ou senha', async () => {
    const urls = ['https://web.teamviewer.com/remote-support', 'https://web.teamviewer.com/Connect?sessao=segredo123'];
    let c = null, n = 0;
    const resp = ctx => { if (ctx.i === 0) return n++ === 0 ? { e: 'conectar-clicado' } : { e: 'aguardando-senha' }; return c.t - 1000 > 45000 ? { e: 'logon-clicado' } : { e: 'sem-campo' }; };
    c = cenario([resp], { urls });
    c.iniciar(); await c.passos(2);
    assert.strictEqual(c.a.estado('conexao-1').logons, 0, 'ainda esperando o pedido de senha');
    c.t += 46000; await c.passos(2);   // 46 s depois do clique: o pedido de senha chegou
    assert.strictEqual(c.a.estado('conexao-1').logons, 1, 'a senha foi enviada mesmo depois de 45 s'); assert.strictEqual(c.avisos[c.avisos.length - 1], 'ok');
    assert(c.logs.some(l => /clicou em Conectar em \/remote-support$/.test(l)) && c.logs.some(l => /senha enviada em \/Connect$/.test(l)), c.logs.join(' | '));
    c.logs.forEach(l => { assert(!l.includes('segredo123')); assert(!l.includes(SENHA)); assert(!l.includes(TVID)); });
  });
  t('o passo que roda na página é uma função autônoma e o código gerado é JavaScript válido', () => {
    const cod = ac.codigoPasso({ id: TVID, digitarId: true, verSenha: false, temSenha: true, senha: '' });
    assert.doesNotThrow(() => new Function('return ' + cod)); assert(cod.length > 2000);
    assert(!/require\(|process\.|module\./.test(ac.PASSO.toString()), 'o passo não pode depender de nada de fora da página');
  });
}

console.log('sessão dentro da aba (embutir.js, com Electron simulado)');
{
  const embutir = require('../embutir');
  let seq = 100;
  class WC { constructor(id) { this.id = id || ++seq; this.morto = false; this.fechou = false; this.focou = false; } isDestroyed() { return this.morto; } close() { this.morto = true; this.fechou = true; } once() {} on() {} focus() { this.focou = true; } }
  class View { constructor(op) { this.op = op; this.webContents = op.webContents || new WC(); this.bounds = null; this.visivel = true; } setBounds(b) { this.bounds = b; } setVisible(v) { this.visivel = v; } }
  const novo = (zoom = 1) => {
    const filhos = [];
    const win = { isDestroyed: () => false, contentView: { addChildView: v => filhos.push(v), removeChildView: v => { const i = filhos.indexOf(v); if (i >= 0) filhos.splice(i, 1); } } };
    const criadas = [];
    const e = embutir.criar({ WebContentsView: View, janela: () => win, zoom: () => zoom, aoCriar: wc => criadas.push(wc) });
    return { e, filhos, criadas };
  };
  t('a janela aberta pela aba vira view da janela principal, escondida até a aba estar na frente', () => {
    const { e, filhos, criadas } = novo();
    e.registrar('A', 7); assert.strictEqual(e.conDe(7), 'A'); assert.strictEqual(e.conDe(8), null);
    assert.deepStrictEqual(e.idsDe('A'), [7]); assert.deepStrictEqual(e.idsDe('B'), []);
    const wc = new WC(55);
    const r = e.novoPopup('A', { webPreferences: { sandbox: true }, webContents: wc });
    assert.strictEqual(r, wc); assert.strictEqual(filhos.length, 1); assert.strictEqual(e.conDe(55), 'A'); assert.deepStrictEqual(criadas, [wc]);
    assert.strictEqual(filhos[0].visivel, false, 'sem aba na frente: escondida');
    e.palco({ conId: 'A', x: 420, y: 340, w: 1500, h: 800 });
    assert.strictEqual(filhos[0].visivel, true); assert.deepStrictEqual(filhos[0].bounds, { x: 420, y: 340, width: 1500, height: 800 });
  });
  t('não repassa webContents indefinido ao Electron (quebra no Electron 31) e usa o fator de zoom', () => {
    const { e, filhos } = novo(1.25);
    e.novoPopup('A', { webPreferences: {} });
    assert(!('webContents' in filhos[0].op), 'chave webContents não pode existir quando indefinida');
    e.palco({ conId: 'A', x: 400, y: 300, w: 1000, h: 600 });
    assert.deepStrictEqual(filhos[0].bounds, { x: 500, y: 375, width: 1250, height: 750 });
  });
  t('cada conexão na sua aba: só a aba da frente mostra a sessão; trocar de aba esconde e volta', () => {
    const { e, filhos } = novo();
    e.novoPopup('A', { webContents: new WC() }); e.novoPopup('B', { webContents: new WC() });
    e.palco({ conId: 'A', x: 0, y: 0, w: 900, h: 500 });
    assert.deepStrictEqual(filhos.map(v => v.visivel), [true, false]);
    e.palco({ conId: 'B', x: 0, y: 0, w: 900, h: 500 });
    assert.deepStrictEqual(filhos.map(v => v.visivel), [false, true]);
    e.palco({ conId: null, x: 0, y: 0, w: 900, h: 500 });   // aba "Conexões"/"Histórico"
    assert.deepStrictEqual(filhos.map(v => v.visivel), [false, false]);
    e.palco({ conId: 'A', x: 0, y: 0, w: 0, h: 0 });        // palco sem tamanho
    assert.strictEqual(filhos[0].visivel, false);
  });
  t('a sessão que acaba de aparecer fica com o teclado (as teclas vão direto para o computador do cliente); ajustes seguintes não roubam o foco', () => {
    const { e, filhos } = novo();
    const wa = new WC(), wb = new WC();
    e.novoPopup('A', { webContents: wa }); e.novoPopup('B', { webContents: wb });
    wa.focou = wb.focou = false;
    e.palco({ conId: 'A', x: 0, y: 0, w: 900, h: 500 });
    assert.strictEqual(wa.focou, true, 'A apareceu e recebeu o teclado'); assert.strictEqual(wb.focou, false);
    wa.focou = false; e.palco({ conId: 'A', x: 0, y: 0, w: 1000, h: 600 }); e.ajustar();
    assert.strictEqual(wa.focou, false, 'só mudou de tamanho: não rouba o foco de novo');
    e.palco({ conId: 'B', x: 0, y: 0, w: 900, h: 500 });
    assert.strictEqual(wb.focou, true, 'trocou de aba: B recebe o teclado');
    wa.focou = false; e.modal(true); e.modal(false);
    assert.strictEqual(wb.focou, true);
  });
  t('janela de diálogo aberta esconde a sessão; ao fechar, ela volta', () => {
    const { e, filhos } = novo();
    e.novoPopup('A', { webContents: new WC() }); e.palco({ conId: 'A', x: 0, y: 0, w: 900, h: 500 });
    e.modal(true); assert.strictEqual(filhos[0].visivel, false);
    e.modal(false); assert.strictEqual(filhos[0].visivel, true);
  });
  t('o programa vai fechar: as sessões somem na hora e não voltam (o TeamViewer não chega a mostrar "A aba principal foi fechada!")', () => {
    const { e, filhos } = novo();
    e.novoPopup('A', { webContents: new WC() }); e.novoPopup('B', { webContents: new WC() });
    e.palco({ conId: 'A', x: 0, y: 0, w: 900, h: 500 });
    assert.deepStrictEqual(filhos.map(v => v.visivel), [true, false]);
    e.esconder(); assert.deepStrictEqual(filhos.map(v => v.visivel), [false, false]);
    e.palco({ conId: 'B', x: 0, y: 0, w: 900, h: 500 }); e.modal(false); e.ajustar();
    assert.deepStrictEqual(filhos.map(v => v.visivel), [false, false], 'nada reaparece depois');
  });
  t('mais de uma janela na mesma aba: só a última aparece; quando ela fecha, a anterior volta', () => {
    const { e, filhos } = novo();
    const w1 = new WC(), w2 = new WC();
    e.novoPopup('A', { webContents: w1 }); e.novoPopup('A', { webContents: w2 });
    e.palco({ conId: 'A', x: 0, y: 0, w: 900, h: 500 });
    assert.deepStrictEqual(filhos.map(v => v.visivel), [false, true]);
    w2.morto = true; e.ajustar();   // o TeamViewer fechou a sessão (window.close)
    assert.strictEqual(filhos.length, 1); assert.strictEqual(filhos[0].visivel, true); assert.strictEqual(e.quantas(), 1);
  });
  t('sessão encerrada pelo TeamViewer: a view sai da janela e a aba volta ao Web Client', () => {
    const { e, filhos } = novo();
    const w = new WC(); e.novoPopup('A', { webContents: w }); e.palco({ conId: 'A', x: 0, y: 0, w: 900, h: 500 });
    w.morto = true; e.ajustar();
    assert.strictEqual(filhos.length, 0); assert.strictEqual(e.quantas(), 0);
  });
  t('recarregar fecha só as janelas da aba e mantém o registro; fechar a aba tira tudo', () => {
    const { e, filhos } = novo();
    const w = new WC(); e.registrar('A', 7); e.novoPopup('A', { webContents: w }); e.novoPopup('B', { webContents: new WC() });
    e.fechar('A', false);
    assert(w.fechou); assert.strictEqual(filhos.length, 1); assert.strictEqual(e.conDe(7), 'A', 'a aba continua registrada'); assert.strictEqual(e.conDe(w.id), null);
    e.fechar('A', true); assert.strictEqual(e.conDe(7), null);
    assert.strictEqual(e.quantas(), 1, 'a outra aba não é afetada');
  });
  t('aba principal única: a janela que ela abre é da conexão da vez; a janela da sessão passa a conexão adiante', () => {
    let vez = 'A';
    const avisos = [];
    const filhos = [], win = { isDestroyed: () => false, contentView: { addChildView: v => filhos.push(v), removeChildView: v => { const i = filhos.indexOf(v); if (i >= 0) filhos.splice(i, 1); } } };
    const e = embutir.criar({ WebContentsView: View, janela: () => win, zoom: () => 1, vez: () => vez, aoMudar: (c, n) => avisos.push(c + '=' + n) });
    assert.strictEqual(e.dono(900), null, 'sem aba principal registrada');
    e.principal(900); assert.strictEqual(e.principalId(), 900);
    assert.strictEqual(e.dono(900), 'A'); vez = 'B'; assert.strictEqual(e.dono(900), 'B'); vez = null; assert.strictEqual(e.dono(900), null);
    assert.deepStrictEqual(e.idsDe('A'), [], 'a aba principal não é "da" conexão nenhuma');
    vez = 'A'; const wa = new WC(); e.novoPopup(e.dono(900), { webContents: wa });
    vez = 'B'; const wb = new WC(); e.novoPopup(e.dono(900), { webContents: wb });
    assert.strictEqual(e.dono(wa.id), 'A'); assert.strictEqual(e.dono(wb.id), 'B', 'cada janela fica com a conexão que a abriu');
    assert.deepStrictEqual(e.idsDe('A'), [wa.id]); assert.deepStrictEqual(e.idsDe('B'), [wb.id]);
    e.palco({ conId: 'A', x: 0, y: 0, w: 800, h: 500 }); assert.deepStrictEqual(filhos.map(v => v.visivel), [true, false]);
    e.palco({ conId: 'B', x: 0, y: 0, w: 800, h: 500 }); assert.deepStrictEqual(filhos.map(v => v.visivel), [false, true]);
    assert.deepStrictEqual(avisos, ['A=1', 'B=1']);
    wa.morto = true; e.ajustar(); assert.deepStrictEqual(avisos, ['A=1', 'B=1', 'A=0'], 'a tela é avisada quando a sessão acaba');
    e.fechar('B', false); assert.deepStrictEqual(avisos.slice(-1), ['B=0']); e.ajustar(); assert.strictEqual(avisos.length, 4, 'não repete o aviso');
    e.principal(null); assert.strictEqual(e.principalId(), null); assert.strictEqual(e.dono(900), null);
  });
  t('conexão manual (sem conexão automática): a aba da frente que ainda não tem sessão é a dona da próxima janela', () => {
    const { e } = novo();
    assert.strictEqual(e.frenteSemSessao(), null);
    e.palco({ conId: 'A', x: 0, y: 0, w: 800, h: 500 }); assert.strictEqual(e.frenteSemSessao(), 'A');
    e.novoPopup('A', { webContents: new WC() }); assert.strictEqual(e.frenteSemSessao(), null, 'A já tem sessão');
    e.palco({ conId: null, x: 0, y: 0, w: 800, h: 500 }); assert.strictEqual(e.frenteSemSessao(), null);
  });
  t('janela principal indisponível ou valores inválidos não derrubam nada', () => {
    const e = embutir.criar({ WebContentsView: View, janela: () => null, zoom: () => 1 });
    assert.throws(() => e.novoPopup('A', { webContents: new WC() }), /indispon/);
    e.palco({ conId: 'A', x: 'a', y: null, w: NaN, h: undefined }); e.modal(true); e.fechar('X'); e.registrar(null, 'x'); e.ajustar();
  });
}

Promise.all(pendentes).then(() => {
  console.log('\n' + ok + ' passaram, ' + falhas + ' falharam');
  process.exit(falhas ? 1 : 0);
});
