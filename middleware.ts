// Porteiro do dashboard: exige sessão válida em tudo, menos rotas públicas.
// Roda no edge — usa só lib/session (Web Crypto), nunca node:crypto.
import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, verifySession } from "@/lib/session";

// Rotas públicas (sem login): webhook da Meta, política de privacidade, a própria tela de login.
const PUBLIC_PREFIXES = ["/api/webhook", "/privacy", "/login", "/api/login", "/api/cron"];

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + "/"))) {
    return NextResponse.next();
  }

  const wsId = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);
  if (wsId) return NextResponse.next();

  /* Chave de API: só as automações, e só pra DEIXAR CHEGAR na rota.
   *
   * Quem confere a chave de verdade é `lib/apikey.ts`, em tempo constante e
   * no runtime Node — aqui é edge e não tem node:crypto. Sem chave válida a
   * rota devolve 401 do mesmo jeito; o que o middleware faz é não cortar o
   * pedido antes dela. PATCH e DELETE continuam exigindo sessão, porque
   * aquele handler confere a chave por dentro e só aceita mexer em postIds
   * de automação desligada. */
  if (
    (pathname === "/api/automations" || pathname === "/api/media") &&
    req.headers.get("authorization")?.startsWith("Bearer ")
  ) {
    return NextResponse.next();
  }

  // API → 401 JSON; páginas → redireciona pro login
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "não autenticado" }, { status: 401 });
  }
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  return NextResponse.redirect(url);
}

export const config = {
  // tudo, exceto assets estáticos do Next e arquivos com extensão
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\..*).*)"],
};
