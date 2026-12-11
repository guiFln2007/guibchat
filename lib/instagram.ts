// Cliente da Instagram API (API with Instagram Login), por conta.
// Cada workspace tem seu token + IG User ID, então o cliente é criado por conta:
//   const ig = igClient({ token, igUserId });  ig.sendDm(...)
// Docs: https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/

import { StepButton, IgMedia } from "./types";

const GRAPH = "https://graph.instagram.com/v23.0";

export interface IgCreds {
  token: string;
  igUserId: string;
}

/** Monta payload de mensagem com botões (postback "next" ou web_url) */
function buildMessage(text: string, buttons: StepButton[], payloadPrefix: string) {
  const valid = buttons.filter((b) => b.title?.trim());
  if (valid.length === 0) return { text };
  return {
    attachment: {
      type: "template",
      payload: {
        template_type: "button",
        text,
        buttons: valid.slice(0, 3).map((b, i) =>
          b.type === "url"
            ? { type: "web_url", url: b.url, title: b.title.slice(0, 20) }
            : { type: "postback", title: b.title.slice(0, 20), payload: `${payloadPrefix}:${i}` },
        ),
      },
    },
  };
}

/** Erro da API do Instagram com os campos que a Meta devolve (status, code, subcode). */
export class IgApiError extends Error {
  status: number;
  code?: number;
  subcode?: number;
  constructor(status: number, message: string, code?: number, subcode?: number) {
    const detalhe = [code, subcode].filter((v) => v != null).join("/");
    super(`IG API ${status}${detalhe ? ` (${detalhe})` : ""}: ${message}`);
    this.name = "IgApiError";
    this.status = status;
    this.code = code;
    this.subcode = subcode;
  }
}

/**
 * O erro é "token morto"? (senha trocada, sessão invalidada pela Meta, permissão
 * revogada, token expirado). Nesses casos não adianta tentar de novo: só
 * reconectando o Instagram pelo OAuth.
 */
export function isTokenError(e: unknown): boolean {
  if (!(e instanceof IgApiError)) return false;
  if (e.code === 190 || e.code === 102 || e.code === 463 || e.code === 467) return true;
  if (e.status === 401) return true;
  return /access token|session has been invalidated|session is invalid|logged out/i.test(e.message);
}

/**
 * O erro é passageiro? A Meta devolve "Service temporarily unavailable" (code 2) e
 * 500/503 em picos, principalmente ao abrir conversa nova por private reply. Medido
 * em 18/11/2026 nos logs: comentário de quem já tinha DM aberta nunca falhava (0 de 41),
 * e primeiro comentário de um usuário falhava 46% das vezes (144 de 314). Nesses casos
 * uma segunda tentativa resolve; não confundir com token morto, que não adianta repetir.
 */
export function isTransientError(e: unknown): boolean {
  if (!(e instanceof IgApiError)) return false;
  if (isTokenError(e)) return false;
  if (e.code === 2 || e.code === 1) return true;
  if (e.status === 500 || e.status === 502 || e.status === 503 || e.status === 504) return true;
  return /temporarily unavailable|please try again|unknown error|timed out/i.test(e.message);
}

/**
 * A Meta recusou abrir conversa nova por esse comentário (code 100, subcode 2534025,
 * "The comment is invalid for a private reply"). Medido em 20/11/2026: é decisão por
 * destinatário, não instabilidade — o mesmo comentário recusou 15 de 15 tentativas,
 * enquanto outros comentários do mesmo post, no mesmo minuto, foram aceitos. Também
 * não muda com o formato da mensagem (texto puro, botão ou quick reply recusam igual).
 * O que sobra, por eliminação, é a configuração de mensagens de quem comentou: ela não
 * aceita conversa nova de quem não segue. Repetir não resolve; só a pessoa escrever
 * primeiro (o que abre a janela de 24h) resolve.
 */
export function isPrivateReplyBlocked(e: unknown): boolean {
  if (!(e instanceof IgApiError)) return false;
  return e.code === 100 && e.subcode === 2534025;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function igClient({ token, igUserId }: IgCreds) {
  /** Tentativas por chamada (1 original + 2 repetições), com espera crescente. */
  const TENTATIVAS = 3;
  const ESPERA_MS = [400, 1200];

  async function igFetch(path: string, init?: RequestInit) {
    let ultimo: unknown;
    for (let i = 0; i < TENTATIVAS; i++) {
      try {
        const res = await fetch(`${GRAPH}${path}`, {
          ...init,
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            ...(init?.headers ?? {}),
          },
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          const err = body?.error ?? {};
          throw new IgApiError(res.status, err.message ?? res.statusText, err.code, err.error_subcode);
        }
        return body;
      } catch (e) {
        ultimo = e;
        // só repete o que é passageiro, e só se ainda sobra tentativa
        if (i === TENTATIVAS - 1 || !isTransientError(e)) throw e;
        await sleep(ESPERA_MS[i] ?? 1200);
      }
    }
    throw ultimo;
  }

  return {
    igUserId,
    token,

    /** Perfil da conta logada — usado como health check do token */
    async getProfile(): Promise<{ user_id?: string; username?: string }> {
      return igFetch(`/me?fields=user_id,username`);
    },

    /** Lista as mídias da conta (pro seletor de posts do editor) */
    async getMedia(limit = 24): Promise<IgMedia[]> {
      const r = await igFetch(
        `/me/media?fields=id,caption,media_type,media_url,thumbnail_url,permalink,timestamp&limit=${limit}`,
      );
      return r.data ?? [];
    },

    /** Responde publicamente a um comentário */
    async replyToComment(commentId: string, message: string) {
      return igFetch(`/${commentId}/replies`, {
        method: "POST",
        body: JSON.stringify({ message }),
      });
    },

    /** DM privada em resposta a um comentário (Private Reply — janela de 7 dias) */
    async privateReplyToComment(
      commentId: string,
      text: string,
      buttons: StepButton[] = [],
      payloadPrefix = "",
    ) {
      return igFetch(`/${igUserId}/messages`, {
        method: "POST",
        body: JSON.stringify({
          recipient: { comment_id: commentId },
          message: buildMessage(text, buttons, payloadPrefix),
        }),
      });
    },

    /** DM pra um usuário (janela de 24h) */
    async sendDm(recipientId: string, text: string, buttons: StepButton[] = [], payloadPrefix = "") {
      return igFetch(`/${igUserId}/messages`, {
        method: "POST",
        body: JSON.stringify({
          recipient: { id: recipientId },
          message: buildMessage(text, buttons, payloadPrefix),
        }),
      });
    },

    /**
     * Verifica se o usuário segue a conta (campo is_user_follow_business).
     * Retorna true/false, ou null se a API não informar (aí não bloqueamos a entrega).
     */
    async checkUserFollows(userId: string): Promise<boolean | null> {
      try {
        const r = await igFetch(`/${userId}?fields=username,is_user_follow_business`);
        if (typeof r.is_user_follow_business === "boolean") return r.is_user_follow_business;
        return null;
      } catch (e) {
        console.error("[follow-check] falhou:", e instanceof Error ? e.message : e);
        return null;
      }
    },
  };
}

export type IgClient = ReturnType<typeof igClient>;

// ===== OAuth (Instagram Login) — fluxo de "Conectar Instagram" =====

const IG_OAUTH_SCOPES =
  "instagram_business_basic,instagram_business_manage_messages,instagram_business_manage_comments";

/** Monta a URL de autorização da Meta pra onde o botão "Conectar Instagram" leva. */
export function instagramAuthUrl(redirectUri: string, state: string): string {
  const p = new URLSearchParams({
    client_id: process.env.INSTAGRAM_APP_ID!,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: IG_OAUTH_SCOPES,
    state,
    force_authentication: "1",
  });
  return `https://www.instagram.com/oauth/authorize?${p.toString()}`;
}

/**
 * Troca o `code` do callback por: token long-lived + IG User ID + @username.
 * 1) code → token curto · 2) token curto → token longo (60 dias) · 3) perfil.
 */
export async function exchangeInstagramCode(
  code: string,
  redirectUri: string,
): Promise<{ token: string; igUserId: string; username: string }> {
  const clientId = process.env.INSTAGRAM_APP_ID!;
  const secret = process.env.INSTAGRAM_APP_SECRET!;

  // 1. token curto
  const form = new URLSearchParams({
    client_id: clientId,
    client_secret: secret,
    grant_type: "authorization_code",
    redirect_uri: redirectUri,
    code: code.replace(/#_$/, ""),
  });
  const r1 = await fetch("https://api.instagram.com/oauth/access_token", { method: "POST", body: form });
  const d1 = await r1.json().catch(() => ({}));
  if (!r1.ok || !d1.access_token) throw new Error(d1?.error_message ?? "falha ao trocar o código");

  // 2. token longo (60 dias)
  const r2 = await fetch(
    `https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=${secret}&access_token=${d1.access_token}`,
  );
  const d2 = await r2.json().catch(() => ({}));
  if (!r2.ok || !d2.access_token) throw new Error(d2?.error?.message ?? "falha ao gerar token long-lived");

  // 3. perfil (IG User ID + username)
  const r3 = await fetch(`${GRAPH}/me?fields=user_id,username&access_token=${d2.access_token}`);
  const d3 = await r3.json().catch(() => ({}));
  if (!r3.ok) throw new Error(d3?.error?.message ?? "falha ao ler o perfil");

  return {
    token: d2.access_token as string,
    igUserId: String(d3.user_id ?? d3.id),
    username: d3.username ?? "",
  };
}

/** Renova um token long-lived (validade volta pra 60 dias). Devolve o novo token ou lança. */
export async function refreshToken(token: string): Promise<string> {
  const res = await fetch(
    `https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${token}`,
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    const err = body?.error ?? {};
    throw new IgApiError(
      res.status,
      err.message ?? "falha ao renovar token",
      err.code,
      err.error_subcode,
    );
  }
  return body.access_token as string;
}

/**
 * Checa se o token ainda vale, batendo no endpoint mais barato da API (/me).
 * Diferente do refresh, isso responde a pergunta certa: "esse token ainda
 * autentica?" — um token de menos de 24h não pode ser renovado mas é válido.
 */
export async function checkToken(
  creds: IgCreds,
): Promise<{ ok: true; username: string } | { ok: false; error: string; tokenDead: boolean }> {
  try {
    const r = await igClient(creds).getProfile();
    return { ok: true, username: r.username ?? "" };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : String(e),
      tokenDead: isTokenError(e),
    };
  }
}
