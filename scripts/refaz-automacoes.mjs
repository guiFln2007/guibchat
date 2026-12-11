// Refaz as duas automações do reel das atividades infantis.
//
// Por que um script e não curl: mandar JSON com acento e emoji pelo -d do
// curl no Git Bash corrompe o UTF-8 (vira "J� t� na DM"). Aqui o
// JSON.stringify + fetch do Node manda o corpo certo.
//
// As copys seguem o padrão das automações que ele já tem: a welcome explica o
// que é a coisa e amarra no treinamento, o follow_gate é a frase fixa dele, e
// o link abre com "Tá aqui o seu acesso a..." com botão em caixa alta.

const BASE = "https://guibchat.vercel.app";
// [axo/fonte-da-verdade] o login estava escrito aqui no deploy de produção.
// Saiu do git: rode com GUIBCHAT_LOGIN_EMAIL e GUIBCHAT_LOGIN_SENHA no ambiente.
const LOGIN = { username: process.env.GUIBCHAT_LOGIN_EMAIL, password: process.env.GUIBCHAT_LOGIN_SENHA };

// Keyword no Instagram chega como a pessoa digitou. O motor compara sem
// normalizar acento nem caixa, então cada variação precisa estar na lista.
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
    name: "DÓLAR — prompt do pack de atividades",
    active: true,
    trigger: {
      type: "comment",
      postIds: null,
      matchType: "contains",
      keywords: variacoes(["Dólar", "Dolar"]),
    },
    publicReplies: RESPOSTAS,
    steps: [
      {
        id: "s_welcome",
        kind: "welcome",
        enabled: true,
        text: "Esse prompt gratuito que você vai receber monta o produto inteiro pra você: a capa, o entregável em PDF, a página de vendas e o criativo.\n\nÉ a mesma estrutura que eu uso pra vender pra fora e receber em dólar.",
        buttons: [{ title: "Como funciona?", type: "next" }],
      },
      SEGUIR,
      {
        id: "s_link",
        kind: "link",
        enabled: true,
        text: "Tá aqui o seu acesso ao prompt que gera o produto completo:",
        buttons: [
          {
            title: "ACESSAR PROMPT",
            type: "url",
            url: "https://conteudo-automatico.vercel.app/p/dolar",
          },
        ],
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
        text: "Tá aqui o seu acesso à aula gratuita do meu treinamento LTG:",
        buttons: [
          { title: "ACESSAR AULA", type: "url", url: "https://lowticketglobal.vercel.app" },
        ],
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

// Tira as versões com o texto corrompido antes de recriar.
const atuais = await (await fetch(`${BASE}/api/automations`, { headers: { cookie } })).json();
for (const a of atuais) {
  if (/prompt do pack|passo a passo completo/i.test(a.name)) {
    await fetch(`${BASE}/api/automations?id=${encodeURIComponent(a.id)}`, { method: "DELETE", headers: h });
    console.log("removida a versão quebrada:", a.id);
  }
}

for (const a of AUTOMACOES) {
  const res = await fetch(`${BASE}/api/automations`, { method: "POST", headers: h, body: JSON.stringify(a) });
  const nova = await res.json();
  console.log(`criada: ${nova.name} | keywords: ${JSON.stringify(nova.trigger?.keywords)}`);
}
