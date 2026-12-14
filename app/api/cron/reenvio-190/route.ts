/* eslint-disable @typescript-eslint/no-explicit-any */
// USO ÚNICO (14/12/2026): reenviar o fluxo pra quem comentou enquanto o token do
// Instagram estava caído (erro 190, de 2026-12-12T17:08Z a 2026-12-14T19:50Z).
//
// Esta rota NÃO vai pro deploy do guibchat.vercel.app: roda num deploy de produção
// separado (--skip-domain), protegido pela Vercel e por uma chave cujo hash está aqui.
// Ações:
//   GET  ?acao=dados                  → contas, automações, falhas 190, sucessos e mídias
//   GET  ?acao=comentarios&ws=&media= → comentários do post dentro da janela
//   POST ?acao=enviar (1 comentário)  → confere tudo de novo e dispara o fluxo
import { NextRequest, NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";
import { supabase } from "@/lib/supabase";
import { getWorkspaces, getWorkspace } from "@/lib/workspaces";
import { getAutomations, bumpStats, addLog, alreadyProcessed, upsertContact, addInboxMessage } from "@/lib/store";
import { igClient, isPrivateReplyBlocked } from "@/lib/instagram";
import type { Automation } from "@/lib/types";

export const maxDuration = 60;

const HASH = "136bed12d2788624959a9d77797066a0d02dfdfe0a6d78bbed3933c545737dd2";
const INICIO = "2026-12-12T17:00:00Z";
const FIM = "2026-12-14T19:55:00Z";
const GRAPH = "https://graph.instagram.com/v23.0";
const SETE_DIAS = 6.9 * 24 * 3600 * 1000;
const MARCA = "reenvio: token caído 12–14/12 (erro 190)";

function autorizado(req: NextRequest) {
  const c = req.headers.get("x-reenvio-chave") ?? "";
  const a = Buffer.from(createHash("sha256").update(c).digest("hex"));
  const b = Buffer.from(HASH);
  return a.length === b.length && timingSafeEqual(a, b);
}

const err190 = (e: string | null) => !!e && /(^|\D)190(\D|$)|OAuthException|Error validating access token|Session has (expired|been invalidated)/i.test(e);

export async function GET(req: NextRequest) {
  if (!autorizado(req)) return NextResponse.json({ error: "não" }, { status: 401 });
  const acao = req.nextUrl.searchParams.get("acao");

  if (acao === "dados") {
    const wss = await getWorkspaces();
    const out = [];
    for (const ws of wss) {
      const autos = await getAutomations(ws.id);
      const pega = async (filtro: (q: any) => any) => {
        const linhas: any[] = [];
        for (let off = 0; ; off += 1000) {
          const { data, error } = await filtro(
            supabase.from("logs").select("*").eq("workspace_id", ws.id).gte("timestamp", INICIO),
          ).order("timestamp", { ascending: true }).range(off, off + 999);
          if (error) throw new Error(error.message);
          linhas.push(...(data ?? []));
          if (!data || data.length < 1000) break;
        }
        return linhas;
      };
      const falhas = (await pega((q) => q.eq("event", "comment").eq("ok", false).lte("timestamp", FIM)))
        .filter((l) => err190(l.error));
      const sucessos = await pega((q) => q.eq("ok", true));
      let midias: unknown[] = [];
      let erroMidia: string | undefined;
      try {
        let url = `${GRAPH}/me/media?fields=id,caption,timestamp,permalink,comments_count&limit=50`;
        for (let p = 0; p < 4 && url; p++) {
          const r = await fetch(url, { headers: { Authorization: `Bearer ${ws.token}` } });
          const d = await r.json();
          if (!r.ok) throw new Error(d?.error?.message ?? String(r.status));
          midias.push(...(d.data ?? []));
          url = d.paging?.next ?? "";
        }
      } catch (e) { erroMidia = e instanceof Error ? e.message : String(e); }
      out.push({
        ws: { id: ws.id, name: ws.name, handle: (ws as any).handle, igUserId: ws.igUserId, tokenStatus: ws.tokenStatus },
        automacoes: autos.map((a) => ({ id: a.id, name: a.name, active: a.active, trigger: a.trigger,
          passos: a.steps.map((s) => ({ kind: s.kind, enabled: s.enabled })), respostas: a.publicReplies.length })),
        falhas, sucessos: sucessos.map((l) => ({ id: l.id, timestamp: l.timestamp, automation_id: l.automation_id,
          event: l.event, from_id: l.from_id, actions: l.actions })),
        midias, erroMidia,
      });
    }
    return NextResponse.json(out);
  }

  if (acao === "comentarios") {
    const ws = await getWorkspace(req.nextUrl.searchParams.get("ws") ?? "");
    const media = req.nextUrl.searchParams.get("media") ?? "";
    if (!ws || !/^\d+$/.test(media)) return NextResponse.json({ error: "ws/media" }, { status: 400 });
    const lista: any[] = [];
    let url = `${GRAPH}/${media}/comments?fields=id,text,timestamp,username,from&limit=50`;
    let paginas = 0;
    for (; paginas < 120 && url; paginas++) {
      const r = await fetch(url, { headers: { Authorization: `Bearer ${ws.token}` } });
      const d = await r.json();
      if (!r.ok) return NextResponse.json({ error: d?.error?.message ?? r.status, parcial: lista.length }, { status: 502 });
      lista.push(...(d.data ?? []));
      url = d.paging?.next ?? "";
    }
    const dentro = lista.filter((c) => c.timestamp >= "2026-12-12T16:30:00" && c.timestamp <= "2026-12-14T20:30:00");
    return NextResponse.json({ total: lista.length, paginas, completo: !url, comentarios: dentro });
  }
  return NextResponse.json({ error: "acao?" }, { status: 400 });
}

function sorteia<T>(arr: T[]) { const v = arr.filter(Boolean); return v[Math.floor(Math.random() * v.length)]; }
const respostasDmBloqueada = (kw: string) => [
  `Teu direct tá fechado pra quem não te segue e não consegui te mandar. Me escreve "${kw}" lá no direct que eu te envio na hora!`,
  `Não consegui te chamar no direct, é a config de mensagens da tua conta. Me manda "${kw}" no direct que eu te mando tudo!`,
  `Teu direct ainda não aceita mensagem minha. Me escreve "${kw}" lá e eu te envio na hora!`,
];

export async function POST(req: NextRequest) {
  if (!autorizado(req)) return NextResponse.json({ error: "não" }, { status: 401 });
  const b = await req.json();
  const { wsId, commentId, fromId, logId, automationId } = b as Record<string, string>;
  const pula = (motivo: string) => NextResponse.json({ status: "pulado", motivo });

  const ws = await getWorkspace(wsId);
  if (!ws) return pula("conta não existe");
  if (ws.tokenStatus !== "ok") return pula("token da conta não está ok");

  // a falha original existe, é 190 e está na janela
  const { data: orig } = await supabase.from("logs").select("*").eq("id", logId).eq("workspace_id", ws.id).maybeSingle();
  if (!orig || orig.ok || !err190(orig.error) || orig.event !== "comment") return pula("log original não confere");
  if (orig.from_id !== fromId || orig.automation_id !== automationId) return pula("log não é dessa pessoa/automação");
  if (orig.timestamp < INICIO || orig.timestamp > FIM) return pula("fora da janela do token caído");

  // o comentário é dessa pessoa, com o mesmo texto, e tem menos de 7 dias
  const rc = await fetch(`${GRAPH}/${commentId}?fields=id,text,timestamp,from`, { headers: { Authorization: `Bearer ${ws.token}` } });
  const c = await rc.json();
  if (!rc.ok) return pula(`comentário não encontrado: ${c?.error?.message ?? rc.status}`);
  if (c.from?.id !== fromId) return pula("comentário é de outra pessoa");
  if ((c.text ?? "").trim() !== (orig.text ?? "").trim()) return pula("texto do comentário não bate com o log");
  if (Date.now() - Date.parse(c.timestamp) > SETE_DIAS) return pula("comentário com mais de 7 dias");

  // a mesma automação já entregou pra essa pessoa depois da falha
  const { data: depois } = await supabase.from("logs").select("id")
    .eq("workspace_id", ws.id).eq("automation_id", automationId).eq("from_id", fromId)
    .eq("ok", true).gt("timestamp", orig.timestamp).limit(1);
  if (depois && depois.length) return pula("já recebeu dessa automação depois (log ok)");

  const a: Automation | undefined = (await getAutomations(ws.id)).find((x) => x.id === automationId);
  if (!a) return pula("automação não existe mais");
  if (!a.active) return pula("automação está desligada");

  // uma vez por pessoa+automação e uma vez por comentário (atômico, chave própria)
  if (await alreadyProcessed(`${ws.id}:reenvio190_p_${a.id}_${fromId}`)) return pula("já reenviado pra essa pessoa nessa automação");
  if (await alreadyProcessed(`${ws.id}:reenvio190_c_${commentId}`)) return pula("comentário já reenviado");

  const ig = igClient({ token: ws.token, igUserId: ws.igUserId });
  const kw = orig.matched_keyword ?? a.trigger.keywords[0] ?? "";
  const actions: string[] = [MARCA];
  let ok = true;
  let error: string | undefined;
  let dmBloqueada = false;

  try {
    const cands = a.steps.map((s, i) => ({ s, i })).filter(({ s }) => s.enabled && s.text?.trim());
    let first = cands[0];
    if (first && first.s.kind === "follow_gate" && (await ig.checkUserFollows(fromId)) === true) {
      first = cands[1];
      actions.push("já segue → follow-gate pulado ⏭️");
    }
    if (first) {
      try {
        await ig.privateReplyToComment(commentId, first.s.text, first.s.buttons, `auto:${a.id}:${first.i}`);
      } catch (e) {
        if (!isPrivateReplyBlocked(e)) throw e;
        dmBloqueada = true;
        try {
          await ig.sendDm(fromId, first.s.text, first.s.buttons, `auto:${a.id}:${first.i}`);
          dmBloqueada = false;
          actions.push("conversa nova recusada → entregue pela janela de 24h");
        } catch {
          actions.push("direct bloqueado pela config de mensagens da pessoa 🚫");
          throw e;
        }
      }
      actions.push(`dm_passo_${first.i + 1} (${first.s.kind})`);
      await bumpStats(ws.id, a.id, "dmsSent");
      await addInboxMessage(ws.id, { id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, contactId: fromId,
        contactUsername: orig.from_username ?? undefined, direction: "out", text: first.s.text,
        timestamp: new Date().toISOString(), via: "bot" });
    }
  } catch (e) {
    ok = false;
    error = e instanceof Error ? e.message : String(e);
  }

  try {
    const reply = sorteia(dmBloqueada ? respostasDmBloqueada(kw) : a.publicReplies);
    if (reply) {
      await ig.replyToComment(commentId, reply);
      actions.push("comentario_respondido");
      await bumpStats(ws.id, a.id, "commentsReplied");
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    error = error ? `${error} | resposta pública: ${msg}` : `resposta pública: ${msg}`;
    ok = false;
  }

  await upsertContact(ws.id, { id: fromId, username: orig.from_username ?? undefined, source: "comment" });
  await addLog(ws.id, {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, timestamp: new Date().toISOString(),
    automationId: a.id, automationName: a.name, event: "comment", fromUsername: orig.from_username ?? undefined,
    fromId, matchedKeyword: kw, text: orig.text ?? "", actions, ok, error,
  });
  return NextResponse.json({ status: ok ? "enviado" : "falhou", actions, error });
}
