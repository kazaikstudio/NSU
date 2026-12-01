import type { Metadata } from "next";
import Script from "next/script";
import type { CSSProperties } from "react";
import "./globals.css";
import ClientRequestCache from "@/components/ClientRequestCache";
import AudioPlayer from "@/components/AudioPlayer";

const basePath = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/$/, "");

export const metadata: Metadata = {
  title: "Noll Studios - NSU | Creative Studio",
  description:
    "Noll Studios (NSU) official home page.",
  metadataBase: new URL("https://nollstudios.org"),
  icons: {
    icon: [{ url: `${basePath}/NollPage-v3.svg`, type: "image/svg+xml" }],
  },
  openGraph: {
    title: "Noll Studios - NSU | Creative Studio",
    description:
      "Noll Studios (NSU) - Your description here. Discover our work and services.",
    url: "https://nollstudios.org",
    siteName: "Noll Studios (NSU)",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className="h-full antialiased"
      style={{
        "--nsu-light-background": `url("${basePath}/bg/light.jpeg")`,
        "--nsu-dark-background": `url("${basePath}/bg/dark.jpeg")`,
      } as CSSProperties}
      suppressHydrationWarning
    >
      <head>
        <Script
          id="theme-script"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{
            __html: `
              (() => {
                try {
                  const savedTheme = localStorage.getItem('nsu-theme') || localStorage.getItem('theme_mode');
                  document.documentElement.classList.toggle('dark', savedTheme === 'dark');
                } catch {}
              })();
            `,
          }}
        />
      </head>
      <body className="min-h-full flex flex-col">
        <ClientRequestCache />
        <AudioPlayer />
        {children}
      </body>
    </html>
  );
}
