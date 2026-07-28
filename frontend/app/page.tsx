"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { listClients, type ClientRow } from "@/lib/api";

export default function Home() {
  const router = useRouter();
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [newClient, setNewClient] = useState("");

  useEffect(() => {
    listClients()
      .then(setClients)
      .catch(() => setClients([]))
      .finally(() => setLoading(false));
  }, []);

  const slugify = (name: string) =>
    name
      .toLowerCase()
      .trim()
      .replace(/[áéíóúñü]/g, (c) => ({ á: "a", é: "e", í: "i", ó: "o", ú: "u", ñ: "n", ü: "u" }[c] ?? c))
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");

  const enter = () => {
    const slug = slugify(newClient);
    if (slug) router.push(`/codex/${slug}`);
  };

  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 py-16" style={{ background: "var(--neutral-00)" }}>
      <div className="w-full max-w-lg space-y-10">
        <div className="space-y-3">
          <p className="kicker">Galilei Codex</p>
          <h1>
            El contenido de tu operación,{" "}
            <span style={{ color: "var(--g-brand)" }}>listo para jugar</span>
          </h1>
          <p style={{ color: "var(--text-secondary)" }}>
            Sube manuales, importa menús y convierte todo en temas, preguntas y respuestas con fuentes.
          </p>
        </div>

        <div className="space-y-4">
          <p className="kicker">Clientes</p>

          {loading ? (
            <p className="text-sm" style={{ color: "var(--text-muted)" }}>Cargando…</p>
          ) : clients.length === 0 ? (
            <p className="text-sm" style={{ color: "var(--text-muted)" }}>
              Aún no hay clientes. Escribe el nombre de uno para empezar.
            </p>
          ) : (
            <ul className="space-y-2">
              {clients.map((c) => (
                <li key={c.id}>
                  <button
                    onClick={() => router.push(`/codex/${c.id}`)}
                    className="w-full rounded-xl px-4 py-3 text-left transition-colors"
                    style={{ background: "var(--neutral-01)", border: "1px solid var(--border)" }}
                  >
                    <span className="block text-sm font-medium" style={{ color: "var(--white)" }}>
                      {c.name}
                    </span>
                    <span className="block text-xs mono-num" style={{ color: "var(--text-muted)" }}>
                      {c.source_count} {c.source_count === 1 ? "fuente" : "fuentes"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="flex gap-2">
            <input
              value={newClient}
              onChange={(e) => setNewClient(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && enter()}
              placeholder="Nombre del cliente"
              className="flex-1 rounded-xl px-4 py-3 text-sm outline-none"
              style={{
                background: "var(--neutral-02)",
                border: "1px solid var(--border)",
                color: "var(--text-primary)",
              }}
            />
            <button
              onClick={enter}
              disabled={!newClient.trim()}
              className="rounded-xl px-5 py-3 text-sm font-medium transition-opacity disabled:opacity-40"
              style={{ background: "var(--g-brand)", color: "var(--neutral-00)" }}
            >
              Entrar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
