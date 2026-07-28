import { CodexWorkspace } from "@/components/CodexWorkspace";

interface CodexPageProps {
  params: Promise<{ client_id: string }>;
}

export default async function CodexPage({ params }: CodexPageProps) {
  const { client_id } = await params;
  const displayName = client_id
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());

  return <CodexWorkspace clientId={client_id} clientDisplayName={displayName} />;
}

export async function generateMetadata({ params }: CodexPageProps) {
  const { client_id } = await params;
  return {
    title: `${client_id.replace(/_/g, " ")} — Codex`,
  };
}
