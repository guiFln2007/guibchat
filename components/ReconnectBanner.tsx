"use client";

// Aviso global de Instagram desconectado. Antes, um token morto só aparecia
// como um erro vermelho dentro do editor — a automação seguia marcada "LIVE"
// e nada era entregue. Agora a checagem é feita ao entrar no painel e o
// caminho pra resolver (refazer o OAuth) fica a um clique.
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

interface Status {
  needsReconnect: boolean;
  handle?: string;
  error?: string;
}

export default function ReconnectBanner() {
  const path = usePathname();
  const [status, setStatus] = useState<Status | null>(null);

  useEffect(() => {
    if (path === "/login") return;
    let cancelled = false;
    fetch("/api/instagram/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => !cancelled && d && setStatus(d))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [path]);

  if (path === "/login" || !status?.needsReconnect) return null;

  return (
    <div className="bg-red-950/60 border-b border-red-800 px-6 py-3 flex flex-wrap items-center gap-3">
      <span className="text-lg leading-none">⚠️</span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-red-200">
          Instagram desconectado{status.handle ? ` (@${status.handle})` : ""} — suas automações
          não estão entregando nada.
        </p>
        <p className="text-xs text-red-300/80 mt-0.5">
          {status.error
            ? "A Meta invalidou a sessão (normalmente por troca de senha). Reconecte pra voltar a rodar."
            : "Reconecte a conta pra voltar a rodar."}
        </p>
      </div>
      <a
        href="/api/instagram/connect"
        className="shrink-0 bg-white text-red-950 px-4 py-2 rounded-lg text-sm font-bold hover:bg-red-100 transition"
      >
        Reconectar Instagram
      </a>
    </div>
  );
}
