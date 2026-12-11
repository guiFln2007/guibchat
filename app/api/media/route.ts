// Lista as publicações da conta logada (pro seletor de posts do editor)
import { NextResponse } from "next/server";
import { igClient, isTokenError } from "@/lib/instagram";
import { activeWorkspace } from "@/lib/active";
import { workspaceDaChave } from "@/lib/apikey";
import { markTokenInvalid, markTokenOk } from "@/lib/tokenhealth";

/* Leitura também pela chave de API: é daqui que o Studio descobre o id do
 * post a partir do link do reel (casando pelo `permalink`). Só leitura. */
export async function GET(req: Request) {
  const ws = (await workspaceDaChave(req)) ?? (await activeWorkspace());
  if (!ws) return NextResponse.json({ error: "não autenticado" }, { status: 401 });
  try {
    const ig = igClient({ token: ws.token, igUserId: ws.igUserId });
    const media = await ig.getMedia(24);
    if (ws.tokenStatus === "invalido") await markTokenOk(ws);
    return NextResponse.json(media);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (isTokenError(e)) {
      await markTokenInvalid(ws, e);
      return NextResponse.json(
        {
          error: "O Instagram desconectou — reconecte a conta pra voltar a carregar as publicações.",
          detail: msg,
          needsReconnect: true,
        },
        { status: 401 },
      );
    }
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
