// Funções puras (sem Electron), usadas pelo programa e pelos testes.

// Endereços do TeamViewer que podem abrir dentro das abas de sessão.
const HOSTS_OK = /(^|\.)(teamviewer\.com|tvwebservices\.org)$/i;
// Endereços de login (Google, Microsoft, Apple) que podem abrir em janela auxiliar quando o TeamViewer pede.
const HOSTS_LOGIN = /(^|\.)(google\.com|gstatic\.com|googleapis\.com|microsoftonline\.com|live\.com|microsoft\.com|apple\.com|recaptcha\.net)$/i;

function hostDe(u) { try { return new URL(u).hostname; } catch (e) { return ''; } }
function ehHttps(u) { try { return new URL(u).protocol === 'https:'; } catch (e) { return false; } }
function urlTeamViewerOk(u) { return ehHttps(u) && HOSTS_OK.test(hostDe(u)); }

// O Web Client pode recusar navegadores "diferentes": tira do identificador o nome do Electron e do programa
// (que pode ter espaço, como "Cliente Acessos/1.0.0"), mantendo o Chrome.
function limparUA(ua) {
  return String(ua || '')
    .replace(/\s+Electron\/[\d.]+/i, '')
    .replace(/(\(KHTML, like Gecko\))\s+.*?\s+(?=Chrome\/)/, '$1 ');
}

// Login que fica guardado: o TeamViewer guarda o login em cookies "de sessão" (sem data de validade), que o navegador embutido
// descarta quando o programa fecha. Esta função monta o cookie equivalente COM validade, para o login sobreviver entre as aberturas.
// Devolve null se o cookie não precisa (já tem validade) ou não é do TeamViewer.
const DIAS_LOGIN = 60;
function cookiePersistente(c, agoraMs, dias = DIAS_LOGIN) {
  if (!c || !c.session || !HOSTS_OK.test(String(c.domain || '').replace(/^\./, ''))) return null;
  const host = String(c.domain).replace(/^\./, '');
  const d = { url: 'https://' + host + (c.path || '/'), name: c.name, value: c.value, path: c.path || '/',
    secure: !!c.secure, httpOnly: !!c.httpOnly, expirationDate: Math.floor(agoraMs / 1000) + dias * 86400 };
  if (!c.hostOnly) d.domain = c.domain;           // cookie "de domínio" (com ponto na frente); host-only não leva domain
  if (c.sameSite) d.sameSite = c.sameSite;
  return d;
}

// A aba principal do Web Client segura as sessões abertas: se ela sair para a página da conta (login ou verificação anti-robô do
// TeamViewer) enquanto há sessões, o TeamViewer encerra todas ("A aba principal foi fechada!"). Em 10/12/2026 16:00 o Web Client mandou a
// aba para account.teamviewer.com 4 s depois de uma sessão abrir e a sessão caiu. Com sessões abertas o programa não deixa essa saída.
const HOSTS_CONTA = /^(account|login)\.teamviewer\.com$/i;
function bloquearSaidaParaConta(url, sessoes) { return Number(sessoes) > 0 && ehHttps(url) && HOSTS_CONTA.test(hostDe(url)); }

module.exports = { HOSTS_OK, HOSTS_LOGIN, hostDe, ehHttps, urlTeamViewerOk, limparUA, cookiePersistente, DIAS_LOGIN, bloquearSaidaParaConta };
