import { ChatWindow } from "@/components/ChatWindow";

interface OraclePageProps {
  params: Promise<{ client_id: string }>;
}

export default async function OraclePage({ params }: OraclePageProps) {
  const { client_id } = await params;
  const displayName = client_id
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());

  return (
    <div className="flex flex-col" style={{ height: "100dvh", background: "var(--gali-bg)" }}>
      <header
        className="flex items-center gap-3 px-4 py-3 flex-shrink-0"
        style={{ borderBottom: "1px solid var(--gali-border)", background: "var(--gali-bg)" }}
      >
        <div
          className="flex h-9 w-9 items-center justify-center rounded-full flex-shrink-0"
          style={{ background: "var(--gali-green)" }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="#0A0B0C" aria-hidden="true">
            <path d="M12 2l2.6 6.6L21 11l-6.4 2.4L12 20l-2.6-6.6L3 11l6.4-2.4L12 2z" />
          </svg>
        </div>

        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-widest leading-none mb-0.5" style={{ color: "var(--gali-text-muted)" }}>
            GaliOráculo
          </p>
          <h1 className="text-sm font-bold text-white leading-tight truncate">{displayName}</h1>
        </div>

        <div
          className="flex-shrink-0 flex items-center gap-1.5 rounded-full px-3 py-1"
          style={{ background: "var(--gali-surface)", border: "1px solid var(--gali-border)" }}
        >
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: "var(--gali-green)" }} />
          <span className="text-xs font-semibold" style={{ color: "var(--gali-green)" }}>En línea</span>
        </div>
      </header>

      <div className="flex-1 overflow-hidden">
        <ChatWindow clientId={client_id} clientDisplayName={displayName} />
      </div>
    </div>
  );
}

export async function generateMetadata({ params }: OraclePageProps) {
  const { client_id } = await params;
  return {
    title: `${client_id.replace(/_/g, " ")} — Menú`,
  };
}
