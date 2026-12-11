// Saúde do token do Instagram: marca quando cai, marca quando volta, e avisa.
// Um token long-lived morre por fora do nosso controle (troca de senha, sessão
// invalidada pela Meta, permissão revogada). Antes disso ficava silencioso: a
// automação seguia "LIVE" sem entregar nada. Aqui a queda vira estado no banco
// (pra UI mostrar o aviso) + um alerta único na transição ok → inválido.
import { setTokenStatus, type Workspace } from "./workspaces";
import { isTokenError } from "./instagram";

/** Manda o alerta pro webhook (n8n/Discord/Slack), se ALERT_WEBHOOK_URL existir. */
async function notify(text: string) {
  console.error("[token-health]", text);
  const url = process.env.ALERT_WEBHOOK_URL;
  if (!url) return;
  try {
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, content: text, source: "meuchat" }),
    });
  } catch (e) {
    console.error("[token-health] falha ao avisar:", e instanceof Error ? e.message : e);
  }
}

/** Token caiu: grava o motivo e avisa uma vez só (na transição). */
export async function markTokenInvalid(ws: Workspace, error: unknown): Promise<void> {
  const msg = error instanceof Error ? error.message : String(error);
  try {
    const { changed } = await setTokenStatus(ws.id, "invalido", msg);
    if (changed) {
      await notify(
        `🔴 MeuChat: o Instagram de @${ws.handle} desconectou e as automações pararam. ` +
          `Motivo: ${msg}. Reconecte em ${process.env.APP_BASE_URL ?? "/"}/configuracoes.`,
      );
    }
  } catch (e) {
    console.error("[token-health] falha ao marcar inválido:", e instanceof Error ? e.message : e);
  }
}

/** Token respondeu: garante o status 'ok' e avisa se estava caído. */
export async function markTokenOk(ws: Workspace): Promise<void> {
  try {
    const { changed } = await setTokenStatus(ws.id, "ok");
    if (changed) await notify(`🟢 MeuChat: o Instagram de @${ws.handle} voltou a responder.`);
  } catch (e) {
    console.error("[token-health] falha ao marcar ok:", e instanceof Error ? e.message : e);
  }
}

/**
 * Atalho pros catch de quem usa a API: só marca queda se o erro for de token
 * (um 400 de "janela de 24h fechada" não é motivo pra dizer que caiu).
 */
export async function noteIgError(ws: Workspace, error: unknown): Promise<void> {
  if (isTokenError(error)) await markTokenInvalid(ws, error);
}
