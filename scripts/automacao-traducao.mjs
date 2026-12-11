// Automações do reel #2 (mesma oferta rodada no Brasil e nos EUA).
//
//   TRADUÇÃO -> o prompt, em lowticketglobal.vercel.app/traducao
//   AULA     -> o material do passo a passo (/aula) escrito no texto,
//               e o botão indo pra página de vendas do LTG
//
// As duas páginas moram no domínio do LTG de propósito: a /p/ do Conteúdo
// Automático expunha a ferramenta interna.
//
// Por que um script e não curl: mandar JSON com acento e emoji pelo -d do
// curl no Git Bash corrompe o UTF-8. JSON.stringify + fetch do Node manda certo.

const BASE = "https://guibchat.vercel.app";
// [axo/fonte-da-verdade] o login estava escrito aqui no deploy de produção.
// Saiu do git: rode com GUIBCHAT_LOGIN_EMAIL e GUIBCHAT_LOGIN_SENHA no ambiente.
const LOGIN = { username: process.env.GUIBCHAT_LOGIN_EMAIL, password: process.env.GUIBCHAT_LOGIN_SENHA };
const LTG = "https://lowticketglobal.vercel.app";

// A keyword chega como a pessoa digitou e o motor compara sem normalizar
// acento nem caixa, então cada variação precisa estar na lista.
const variacoes = (palavras) =>
  [...new Set(palavras.flatMap((p) => [p, p.toLowerCase(), p.toUpperCase()]))];

const RESPOSTAS = [
  "Olha teu direct, te expliquei tudo lá!",
  "Olha teu direct! 👀",
  "Mandei no privado, confere lá 👀",
];

const SEGUIR = {
  id: "s_follow",
  kind: "follow_gate",
  enabled: true,
  text: "Quase lá! Esse link é especial apenas para os meus seguidores\n\nAssim que você me seguir, vou enviar o link dessa e de diversas outras aulas e ferramentas que utilizo para escalar.",
  buttons: [{ title: "Seguindo", type: "next" }],
};

const AUTOMACOES = [
  {
    name: "TRADUÇÃO — prompt que traduz a oferta pros EUA",
    active: true,
    trigger: {
      type: "comment",
      postIds: null,
      matchType: "contains",
      keywords: variacoes(["Tradução", "Traducao"]),
    },
    publicReplies: RESPOSTAS,
    steps: [
      {
        id: "s_welcome",
        kind: "welcome",
        enabled: true,
        text: "Esse prompt gratuito que você vai receber traduz a sua oferta inteira pros Estados Unidos: a página de vendas, os entregáveis, a área de membros e os criativos.\n\nÉ o mesmo processo que eu uso pra pegar uma oferta já validada aqui e rodar ela na gringa recebendo em dólar.",
        buttons: [{ title: "Como funciona?", type: "next" }],
      },
      SEGUIR,
      {
        id: "s_link",
        kind: "link",
        enabled: true,
        text: "Tá aqui o seu acesso ao prompt que traduz a sua oferta pros Estados Unidos:",
        buttons: [{ title: "ACESSAR PROMPT", type: "url", url: `${LTG}/traducao` }],
      },
    ],
  },
  {
    name: "AULA — passo a passo completo (LTG)",
    active: true,
    trigger: {
      type: "comment",
      postIds: null,
      matchType: "contains",
      keywords: variacoes(["Aula"]),
    },
    publicReplies: RESPOSTAS,
    steps: [
      {
        id: "s_welcome",
        kind: "welcome",
        enabled: true,
        text: "Essa aula gratuita que você vai receber faz parte do meu treinamento chamado LTG.\n\nNele eu te ensino a criar, validar e escalar uma operação de Low Ticket vendendo pra fora do Brasil e recebendo em dólar.",
        buttons: [{ title: "Como funciona?", type: "next" }],
      },
      SEGUIR,
      {
        id: "s_link",
        kind: "link",
        enabled: true,
        // O material vai escrito no texto; o botão fica pra página de vendas.
        text: `Antes do link do treinamento, pega esse material aqui: é o passo a passo inteiro de levar uma oferta que já vende aqui pra gringa, com tudo que muda de um mercado pro outro.\n\n${LTG}/aula\n\nE aqui embaixo é o acesso ao treinamento completo:`,
        buttons: [{ title: "ACESSAR AULA", type: "url", url: LTG }],
      },
    ],
  },
];

const r = await fetch(`${BASE}/api/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(LOGIN),
});
if (!r.ok) {
  console.error("login falhou:", r.status);
  process.exit(1);
}
const cookie = r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
const h = { "Content-Type": "application/json; charset=utf-8", cookie };

// Idempotente: troca as versões anteriores em vez de duplicar.
const atuais = await (await fetch(`${BASE}/api/automations`, { headers: { cookie } })).json();
for (const a of atuais) {
  if (/tradu|passo a passo completo/i.test(a.name)) {
    await fetch(`${BASE}/api/automations?id=${encodeURIComponent(a.id)}`, { method: "DELETE", headers: h });
    console.log("removida a anterior:", a.name);
  }
}

for (const a of AUTOMACOES) {
  const res = await fetch(`${BASE}/api/automations`, { method: "POST", headers: h, body: JSON.stringify(a) });
  const nova = await res.json();
  console.log(`\ncriada: ${nova.name}`);
  console.log(`  keywords: ${JSON.stringify(nova.trigger?.keywords)}`);
  console.log(`  botao:    ${nova.steps?.at(-1)?.buttons?.[0]?.url}`);
}
