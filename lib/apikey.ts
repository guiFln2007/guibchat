// Autenticação por chave de API, só pras rotas de automação.
//
// Por que existe: o LTG Studio precisa criar automação por código. Antes isso
// dependia de logar com usuário e senha e carregar o cookie de sessão — e a
// senha vivia em texto puro num script. Com a chave, nenhuma senha circula e
// o acesso é estreito de propósito.
//
// O que a chave PODE fazer: listar (GET) e criar (POST) automação.
// O que ela NÃO pode: login, trocar senha, editar, apagar, ou ligar uma
// automação — quem entra por chave cria sempre `active: false` (ver a rota).
//
// Server-only: usa node:crypto e a env var. Nunca importar no middleware.
import { timingSafeEqual } from "crypto";
import { getWorkspaces, type Workspace } from "./workspaces";

/** Compara em tempo constante, sem vazar o tamanho pela saída antecipada. */
function iguais(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  if (x.length !== y.length) {
    // ainda compara, pra o tempo não denunciar o tamanho certo
    timingSafeEqual(x, x);
    return false;
  }
  return timingSafeEqual(x, y);
}

/** A chave mandada no `Authorization: Bearer <chave>`, se houver. */
export function chaveDoPedido(req: Request): string | null {
  const h = req.headers.get("authorization") ?? "";
  const m = h.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : null;
}

/**
 * Workspace liberado pela chave de API, ou null.
 *
 * A chave vale pra UM workspace só: o indicado por GUIBCHAT_API_WORKSPACE ou,
 * sem ele, o workspace dono (`owner`). Assim a chave não vira passe geral se
 * um dia houver mais de uma conta aqui dentro.
 */
/** A chave bate com a env var? (independente de achar workspace) */
export function chaveConfere(req: Request): boolean {
  const esperada = process.env.GUIBCHAT_API_KEY;
  if (!esperada) return false;
  const enviada = chaveDoPedido(req);
  return !!enviada && iguais(enviada, esperada);
}

/**
 * Workspace liberado pela chave de API, ou null.
 *
 * A chave vale pra UM workspace so, nesta ordem: o indicado por
 * GUIBCHAT_API_WORKSPACE, senao o dono (`owner`), senao -- quando so existe
 * uma conta aqui dentro -- essa unica. A ultima regra existe porque o
 * registro dele nao tem a marca `owner` e sem ela a chave recusava tudo.
 */
export async function workspaceDaChave(req: Request): Promise<Workspace | null> {
  if (!chaveConfere(req)) return null;

  const todos = await getWorkspaces();
  const alvo = process.env.GUIBCHAT_API_WORKSPACE;
  if (alvo) return todos.find((w) => w.id === alvo) ?? null;
  return todos.find((w) => w.owner) ?? (todos.length === 1 ? todos[0] : null);
}
