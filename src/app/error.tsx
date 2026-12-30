"use client";

import { Button } from "@/components/ui";

export default function ErrorPage() {
  return (
    <main className="mx-auto max-w-md px-4 py-24 text-center">
      <h1 className="text-xl font-semibold">This page couldn’t load</h1>
      <p className="mt-2 mb-6 text-muted">The server may be unreachable. Reload to try again.</p>
      <Button onClick={() => window.location.reload()}>Reload</Button>
    </main>
  );
}
