'use client';

import { useEffect } from 'react';

export default function NotFound() {
  useEffect(() => {
    const match = window.location.pathname.match(/^(.*?)(\/dashboard\/artist|\/artist)\/([^/]+)\/?$/);
    if (match) {
      const basePath = match[1];
      const route = match[2];
      const id = decodeURIComponent(match[3]);
      window.location.replace(`${basePath}${route}/?id=${encodeURIComponent(id)}`);
    }
  }, []);

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-6 text-white">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-8 text-center">
        <h1 className="text-2xl font-semibold">Page not found</h1>
        <p className="mt-2 text-sm text-slate-400">The page you are looking for does not exist.</p>
      </div>
    </main>
  );
}
