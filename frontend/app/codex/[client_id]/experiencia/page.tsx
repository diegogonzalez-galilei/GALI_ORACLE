import { ExperienceApp } from "@/components/experiencia/ExperienceApp";

interface ExperiencePageProps {
  params: Promise<{ client_id: string }>;
}

export default async function ExperiencePage({ params }: ExperiencePageProps) {
  const { client_id } = await params;
  const displayName = client_id
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());

  return <ExperienceApp clientId={client_id} clientDisplayName={displayName} />;
}

export async function generateMetadata({ params }: ExperiencePageProps) {
  const { client_id } = await params;
  return {
    title: `${client_id.replace(/_/g, " ")} — Experiencia`,
  };
}
