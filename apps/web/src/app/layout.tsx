import "./globals.css";
export const metadata = { title: "Lara | Reis Lobo", description: "Plataforma de atendimento e proteção operacional" };
export default function Root({ children }: { children: React.ReactNode }) {
  return <html lang="pt-BR"><body>{children}</body></html>;
}
