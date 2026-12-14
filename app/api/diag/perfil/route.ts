// Diagnóstico: o que a Meta sabe sobre o destinatário. Cruza quem falhou com
// quem segue a conta e com quem já tem conversa aberta. Só leitura.
import { NextRequest, NextResponse } from "next/server";
import { activeWorkspace } from "@/lib/active";
import { getAutomations, getLogs, getInbox } from "@/lib/store";

const GRAPH = "https://graph.instagram.com/v23.0";

export async function GET(req: NextRequest) {
  const ws = await activeWorkspace();
  if (!ws) return NextResponse.json({ error: "não autenticado" }, { status: 401 });

  const automationId = req.nextUrl.searchParams.get("automationId")!;
  const limite = Number(req.nextUrl.searchParams.get("limite") ?? 12);
  const a = (await getAutomations(ws.id)).find((x) => x.id === automationId);
  if (!a) return NextResponse.json({ error: "automação não encontrada" }, { status: 404 });

  const logs = (await getLogs(ws.id)).filter(
    (l) => l.automationId === automationId && l.event === "comment" && l.fromId,
  );

  // separa por resultado, mantendo só a primeira aparição de cada pessoa
  const vistos = new Set<string>();
  const falhas: typeof logs = [];
  const sucessos: typeof logs = [];
  for (const l of logs) {
    if (vistos.has(l.fromId!)) continue;
    vistos.add(l.fromId!);
    const ruim = l.ok === false || !!l.error;
    if (ruim && falhas.length < limite) falhas.push(l);
    if (!ruim && sucessos.length < limite) sucessos.push(l);
  }

  // conversas já existentes (inbox do app)
  const inbox = await getInbox(ws.id);
  const comConversa = new Set(
    inbox.filter((m) => m.via === "dm" || m.direction === "in").map((m) => m.contactId),
  );

  const token = ws.token;
  async function perfil(fromId: string) {
    const r = await fetch(
      `${GRAPH}/${fromId}?fields=username,is_user_follow_business,is_business_follow_user,is_verified_user&access_token=${token}`,
    );
    const b = await r.json();
    return r.ok
      ? {
          segue: b.is_user_follow_business,
          seguidoPorMim: b.is_business_follow_user,
          verificado: b.is_verified_user,
        }
      : { erroPerfil: `${r.status} ${b?.error?.message ?? ""}`.trim() };
  }

  const linha = async (l: (typeof logs)[number], resultado: string) => ({
    resultado,
    user: l.fromUsername,
    ...(await perfil(l.fromId!)),
    mandouDmAntes: comConversa.has(l.fromId!),
  });

  const res = [
    ...(await Promise.all(falhas.map((l) => linha(l, "falhou")))),
    ...(await Promise.all(sucessos.map((l) => linha(l, "entregou")))),
  ];

  const resumo = (quais: string) => {
    const g = res.filter((r) => r.resultado === quais);
    return {
      n: g.length,
      segue: g.filter((r) => r.segue === true).length,
      naoSegue: g.filter((r) => r.segue === false).length,
      indefinido: g.filter((r) => r.segue === undefined).length,
      comErroDePerfil: g.filter((r) => "erroPerfil" in r).length,
      jaTinhaConversa: g.filter((r) => r.mandouDmAntes).length,
    };
  };

  return NextResponse.json({
    automacao: a.name,
    resumo: { falhou: resumo("falhou"), entregou: resumo("entregou") },
    detalhe: res,
  });
}
