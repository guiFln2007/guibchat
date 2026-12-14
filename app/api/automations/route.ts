// CRUD de automações
import { NextRequest, NextResponse } from "next/server";
import {
  getAutomations,
  addAutomation,
  updateAutomation,
  deleteAutomation,
} from "@/lib/store";
import { activeWorkspace } from "@/lib/active";
import { chaveConfere, workspaceDaChave } from "@/lib/apikey";
import { Automation, DmStep } from "@/lib/types";

/* Quem está pedindo: a chave de API (Bearer) ou a sessão do painel.
 *
 * A chave vale só aqui, e só em GET e POST — PATCH e DELETE continuam
 * exigindo sessão, então nada que entra por chave edita, apaga ou liga. */
async function quemPede(req: Request) {
  const porChave = await workspaceDaChave(req);
  if (porChave) return { ws: porChave, viaChave: true as const, chaveOk: true };
  // chave certa mas nenhum workspace resolvido: 401 generico escondia o
  // motivo e custava uma depuracao as cegas
  if (chaveConfere(req)) return { ws: null, viaChave: true as const, chaveOk: true };
  const ws = await activeWorkspace();
  return { ws, viaChave: false as const, chaveOk: false };
}

const semWorkspace = () =>
  NextResponse.json(
    { error: "chave válida, mas nenhum workspace foi resolvido (defina GUIBCHAT_API_WORKSPACE)" },
    { status: 403 },
  );

export async function GET(req: NextRequest) {
  const { ws, chaveOk } = await quemPede(req);
  if (!ws) return chaveOk ? semWorkspace() : NextResponse.json({ error: "não autenticado" }, { status: 401 });
  return NextResponse.json(await getAutomations(ws.id));
}

function sanitizeSteps(steps: unknown): DmStep[] {
  if (!Array.isArray(steps)) return [];
  return steps.map((s, i) => ({
    id: s.id || `s_${i}`,
    kind: s.kind || "custom",
    enabled: !!s.enabled,
    text: s.text || "",
    buttons: Array.isArray(s.buttons)
      ? s.buttons
          .filter((b: { title?: string }) => b?.title?.trim())
          .map((b: { title: string; type?: string; url?: string }) => ({
            title: b.title,
            type: b.type === "url" ? "url" : "next",
            url: b.url || undefined,
          }))
      : [],
  }));
}

export async function POST(req: NextRequest) {
  const { ws, viaChave, chaveOk } = await quemPede(req);
  if (!ws) return chaveOk ? semWorkspace() : NextResponse.json({ error: "não autenticado" }, { status: 401 });
  const b = await req.json();
  if (!b.name) {
    return NextResponse.json({ error: "name é obrigatório" }, { status: 400 });
  }
  const a: Automation = {
    id: `a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: b.name,
    // Quem entra por chave NUNCA liga uma automação: ligar é decisão de quem
    // olha o conflito de keyword, e isso se faz no painel.
    active: viaChave ? false : (b.active ?? false),
    createdAt: new Date().toISOString(),
    trigger: {
      type: b.trigger?.type === "dm" ? "dm" : "comment",
      postIds: Array.isArray(b.trigger?.postIds) && b.trigger.postIds.length > 0 ? b.trigger.postIds : null,
      matchType: ["exact", "any"].includes(b.trigger?.matchType) ? b.trigger.matchType : "contains",
      keywords: Array.isArray(b.trigger?.keywords) ? b.trigger.keywords : [],
    },
    publicReplies: Array.isArray(b.publicReplies) ? b.publicReplies.filter(Boolean) : [],
    steps: sanitizeSteps(b.steps),
    stats: { triggered: 0, dmsSent: 0, commentsReplied: 0, clicks: 0 },
  };
  await addAutomation(ws.id, a);
  return NextResponse.json(a, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const { ws, viaChave, chaveOk } = await quemPede(req);
  if (!ws) return chaveOk ? semWorkspace() : NextResponse.json({ error: "não autenticado" }, { status: 401 });
  const b = await req.json();
  if (!b.id) return NextResponse.json({ error: "id obrigatório" }, { status: 400 });

  /* Pela CHAVE, o PATCH faz uma coisa só: prender a automação a um post.
   *
   * E só em automação DESLIGADA — que é como a chave cria. Assim nada que
   * está entregando agora pode ser mexido de fora do painel, e ligar continua
   * sendo decisão de quem olha o conflito de keyword, no painel. */
  if (viaChave) {
    const postIds = b.trigger?.postIds;
    const soPostIds =
      Object.keys(b).every((k) => k === "id" || k === "trigger") &&
      (b.trigger == null || Object.keys(b.trigger).every((k) => k === "postIds"));
    if (!soPostIds) {
      return NextResponse.json(
        { error: "pela chave só dá pra alterar trigger.postIds" },
        { status: 403 },
      );
    }
    if (postIds != null && (!Array.isArray(postIds) || postIds.some((x) => typeof x !== "string"))) {
      return NextResponse.json({ error: "postIds deve ser null ou lista de ids" }, { status: 400 });
    }
    const atual = (await getAutomations(ws.id)).find((a) => a.id === b.id);
    if (!atual) return NextResponse.json({ error: "automação não encontrada" }, { status: 404 });
    if (atual.active) {
      return NextResponse.json(
        { error: "essa automação está ligada; pela chave só dá pra mexer em automação desligada" },
        { status: 403 },
      );
    }
    const ok = await updateAutomation(ws.id, b.id, {
      trigger: { ...atual.trigger, postIds: postIds ?? null },
    });
    return NextResponse.json({ ok });
  }

  const patch: Partial<Automation> = { ...b };
  if (b.steps) patch.steps = sanitizeSteps(b.steps);
  const ok = await updateAutomation(ws.id, b.id, patch);
  return NextResponse.json({ ok });
}

export async function DELETE(req: NextRequest) {
  const ws = await activeWorkspace();
  if (!ws) return NextResponse.json({ error: "não autenticado" }, { status: 401 });
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id obrigatório" }, { status: 400 });
  await deleteAutomation(ws.id, id);
  return NextResponse.json({ ok: true });
}
