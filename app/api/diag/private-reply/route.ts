// Diagnóstico: por que a private reply falha. Cruza os comentários reais de um post
// (separando comentário de primeiro nível de resposta dentro de thread) com os logs
// de entrega da automação. Só leitura — não manda DM nem responde comentário.
import { NextRequest, NextResponse } from "next/server";
import { activeWorkspace } from "@/lib/active";
import { getAutomations, getLogs } from "@/lib/store";

const GRAPH = "https://graph.instagram.com/v23.0";

interface RawComment {
  id: string;
  text?: string;
  timestamp?: string;
  username?: string;
  from?: { id?: string; username?: string };
  parent_id?: string;
  replies?: { data?: RawComment[] };
}

export async function GET(req: NextRequest) {
  const ws = await activeWorkspace();
  if (!ws) return NextResponse.json({ error: "não autenticado" }, { status: 401 });

  const automationId = req.nextUrl.searchParams.get("automationId");
  if (!automationId) return NextResponse.json({ error: "automationId obrigatório" }, { status: 400 });

  const automation = (await getAutomations(ws.id)).find((a) => a.id === automationId);
  if (!automation) return NextResponse.json({ error: "automação não encontrada" }, { status: 404 });

  const mediaIds = automation.trigger.postIds ?? [];
  if (!mediaIds.length) {
    return NextResponse.json({ error: "automação sem postIds — informe um post" }, { status: 400 });
  }

  // 1. comentários reais dos posts: primeiro nível + as respostas de cada thread
  const topLevel = new Map<string, RawComment>();
  const nested = new Map<string, RawComment>();
  const erros: string[] = [];

  for (const mediaId of mediaIds) {
    let url =
      `${GRAPH}/${mediaId}/comments` +
      `?fields=id,text,timestamp,username,from,parent_id,replies{id,text,timestamp,username,from}` +
      `&limit=50&access_token=${ws.token}`;
    for (let page = 0; page < 20 && url; page++) {
      const res = await fetch(url);
      const data = await res.json();
      if (!res.ok) {
        erros.push(`${mediaId}: ${data?.error?.message ?? res.statusText}`);
        break;
      }
      for (const c of (data.data ?? []) as RawComment[]) {
        topLevel.set(c.id, c);
        for (const r of c.replies?.data ?? []) nested.set(r.id, { ...r, parent_id: c.id });
      }
      url = data.paging?.next ?? "";
    }
  }

  const userOf = (c: RawComment) => (c.from?.username ?? c.username ?? "").toLowerCase();

  // quem comentou em cada nível (por username, que é o que o log guarda)
  const usersTop = new Set<string>();
  const usersNested = new Set<string>();
  for (const c of topLevel.values()) if (userOf(c)) usersTop.add(userOf(c));
  for (const c of nested.values()) if (userOf(c)) usersNested.add(userOf(c));

  // 2. logs de entrega dessa automação
  const logs = (await getLogs(ws.id)).filter(
    (l) => l.automationId === automationId && l.event === "comment",
  );

  const matriz = {
    falhou_invalid_respostaEmThread: 0,
    falhou_invalid_primeiroNivel: 0,
    falhou_invalid_naoAchado: 0,
    falhou_outro: 0,
    ok_respostaEmThread: 0,
    ok_primeiroNivel: 0,
    ok_naoAchado: 0,
  };
  const exemplos: Record<string, string[]> = {};
  const add = (k: string, v: string) => {
    exemplos[k] = exemplos[k] ?? [];
    if (exemplos[k].length < 5) exemplos[k].push(v);
  };

  for (const l of logs) {
    const u = (l.fromUsername ?? "").toLowerCase();
    const nivel = usersTop.has(u) ? "primeiroNivel" : usersNested.has(u) ? "respostaEmThread" : "naoAchado";
    const falhou = l.ok === false || !!l.error;
    const invalid = /invalid for a private reply/i.test(String(l.error ?? ""));
    if (falhou && invalid) {
      matriz[`falhou_invalid_${nivel}` as keyof typeof matriz]++;
      add(`falhou_invalid_${nivel}`, `@${u} "${l.text}" ${l.timestamp}`);
    } else if (falhou) {
      matriz.falhou_outro++;
      add("falhou_outro", `@${u} ${l.error}`);
    } else {
      matriz[`ok_${nivel}` as keyof typeof matriz]++;
      add(`ok_${nivel}`, `@${u} "${l.text}"`);
    }
  }

  // 3. quantas vezes cada pessoa comentou no post (a Meta aceita 1 private reply
  // por comentário; comentário repetido da mesma pessoa é o suspeito seguinte)
  const porUsuario = new Map<string, RawComment[]>();
  for (const c of topLevel.values()) {
    const u = userOf(c);
    if (!u) continue;
    porUsuario.set(u, [...(porUsuario.get(u) ?? []), c]);
  }

  const falhou = new Set<string>();
  const deuOk = new Set<string>();
  for (const l of logs) {
    const u = (l.fromUsername ?? "").toLowerCase();
    if (!u) continue;
    if (l.ok === false || l.error) falhou.add(u);
    else deuOk.add(u);
  }
  const soFalhou = [...falhou].filter((u) => !deuOk.has(u));

  const conta = (users: string[]) => {
    const r = { um: 0, doisOuMais: 0, semComentario: 0 };
    for (const u of users) {
      const n = porUsuario.get(u)?.length ?? 0;
      if (n === 0) r.semComentario++;
      else if (n === 1) r.um++;
      else r.doisOuMais++;
    }
    return r;
  };

  // idade do comentário no momento em que o motor tentou entregar
  const idades: number[] = [];
  for (const l of logs) {
    const u = (l.fromUsername ?? "").toLowerCase();
    const cs = porUsuario.get(u) ?? [];
    if (!cs.length) continue;
    const t = new Date(l.timestamp).getTime();
    const maisProx = cs
      .map((c) => Math.abs(t - new Date(c.timestamp ?? 0).getTime()))
      .sort((a, b) => a - b)[0];
    if ((l.ok === false || l.error) && maisProx != null) idades.push(Math.round(maisProx / 1000));
  }
  idades.sort((a, b) => a - b);

  return NextResponse.json({
    automacao: automation.name,
    repeticao: {
      comentariosPrimeiroNivel: topLevel.size,
      pessoas: porUsuario.size,
      quemSoFalhou: conta(soFalhou),
      quemDeuOk: conta([...deuOk]),
    },
    atrasoSegundosNasFalhas: {
      n: idades.length,
      min: idades[0],
      mediana: idades[Math.floor(idades.length / 2)],
      max: idades[idades.length - 1],
    },
    mediaIds,
    comentarios: {
      primeiroNivel: topLevel.size,
      respostasEmThread: nested.size,
      usuariosPrimeiroNivel: usersTop.size,
      usuariosEmThread: usersNested.size,
    },
    logsAnalisados: logs.length,
    matriz,
    exemplos,
    errosGraph: erros,
  });
}
