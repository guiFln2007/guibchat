// Saúde + renovação automática dos tokens de TODAS as contas.
// Protegido por CRON_SECRET. Aceita dois formatos:
//  - query param:  GET /api/cron/refresh-tokens?secret=...   (chamada manual)
//  - header Bearer: Authorization: Bearer <CRON_SECRET>      (Vercel Cron injeta sozinho)
//
// Ordem importa: primeiro CHECA se o token ainda autentica, depois tenta renovar.
// Um token com menos de 24h não pode ser renovado mas está vivo — se a gente
// olhasse só o refresh, isso viraria alarme falso.
import { NextRequest, NextResponse } from "next/server";
import { getWorkspaces, updateToken } from "@/lib/workspaces";
import { checkToken, refreshToken, isTokenError } from "@/lib/instagram";
import { markTokenInvalid, markTokenOk } from "@/lib/tokenhealth";

type Result = {
  handle: string;
  status: "renovado" | "vivo" | "desconectado";
  detail?: string;
};

export async function GET(req: NextRequest) {
  const secret = req.nextUrl.searchParams.get("secret");
  const bearer = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  const provided = secret ?? bearer;
  if (!process.env.CRON_SECRET || provided !== process.env.CRON_SECRET) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const results: Result[] = [];
  for (const ws of await getWorkspaces()) {
    // 1. o token ainda autentica?
    const health = await checkToken({ token: ws.token, igUserId: ws.igUserId });
    if (!health.ok && health.tokenDead) {
      await markTokenInvalid(ws, health.error);
      results.push({ handle: ws.handle, status: "desconectado", detail: health.error });
      continue;
    }
    if (!health.ok) {
      // instabilidade da Meta, não token morto: não mexe no status
      results.push({ handle: ws.handle, status: "vivo", detail: `checagem falhou: ${health.error}` });
      continue;
    }
    await markTokenOk(ws);

    // 2. token vivo → estica a validade pra mais 60 dias
    try {
      await updateToken(ws.id, await refreshToken(ws.token));
      results.push({ handle: ws.handle, status: "renovado" });
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      if (isTokenError(e)) {
        await markTokenInvalid(ws, detail);
        results.push({ handle: ws.handle, status: "desconectado", detail });
      } else {
        // ex.: token novo demais pra renovar — segue válido
        results.push({ handle: ws.handle, status: "vivo", detail });
      }
    }
  }

  const down = results.filter((r) => r.status === "desconectado");
  return NextResponse.json(
    { refreshedAt: new Date().toISOString(), desconectadas: down.length, results },
    { status: down.length ? 207 : 200 },
  );
}
