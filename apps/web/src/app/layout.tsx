import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "DevScout — vagas de TI júnior e estágio sem caça manual",
    template: "%s · DevScout",
  },
  description:
    "Coletor automático de vagas de TI para nível júnior e estágio: filtramos seniores, consultorias e spam, e entregamos só o que faz sentido para você.",
  openGraph: {
    title: "DevScout",
    description:
      "Vagas de TI júnior e estágio, filtradas automaticamente e atualizadas de hora em hora.",
    type: "website",
    locale: "pt_BR",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="pt-BR"
      className={`${GeistSans.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
