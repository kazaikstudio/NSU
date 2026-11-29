import type { ReactNode } from "react";

export const dynamicParams = true;

export function generateStaticParams() {
  return [];
}

export default function ComedyIdLayout({ children }: { children: ReactNode }) {
  return children;
}
