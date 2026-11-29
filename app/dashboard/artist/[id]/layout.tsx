import type { ReactNode } from "react";

export const dynamicParams = true;

export function generateStaticParams() {
  return [];
}

export default function DashboardArtistIdLayout({ children }: { children: ReactNode }) {
  return children;
}
