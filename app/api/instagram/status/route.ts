// Saúde do Instagram da conta logada. Bate na API de verdade (endpoint mais
// barato) e atualiza o estado no banco — é o que alimenta o aviso de
// "reconectar" no painel.
import { NextResponse } from "next/server";
import { activeWorkspace } from "@/lib/active";
import { checkToken } from "@/lib/instagram";
import { markTokenInvalid, markTokenOk } from "@/lib/tokenhealth";

export async function GET() {
  const ws = await activeWorkspace();
  if (!ws) return NextResponse.json({ error: "não autenticado" }, { status: 401 });

  const connected = !!ws.token && ws.token !== "PENDENTE" && !ws.igUserId.startsWith("PENDENTE");
  if (!connected) {
    return NextResponse.json({ connected: false, tokenStatus: "invalido", needsReconnect: true });
  }

  const health = await checkToken({ token: ws.token, igUserId: ws.igUserId });
  if (health.ok) {
    await markTokenOk(ws);
    return NextResponse.json({
      connected: true,
      tokenStatus: "ok",
      needsReconnect: false,
      handle: health.username || ws.handle,
      checkedAt: new Date().toISOString(),
    });
  }

  if (health.tokenDead) await markTokenInvalid(ws, health.error);
  return NextResponse.json({
    connected: true,
    tokenStatus: health.tokenDead ? "invalido" : "ok",
    needsReconnect: health.tokenDead,
    handle: ws.handle,
    error: health.error,
    checkedAt: new Date().toISOString(),
  });
}
