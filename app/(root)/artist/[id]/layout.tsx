import type { ReactNode } from "react";

export const dynamicParams = true;

export function generateStaticParams() {
  return [];
}

export default function ArtistIdLayout({ children }: { children: ReactNode }) {
  return children;
}
