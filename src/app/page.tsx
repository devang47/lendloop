import { Show, SignInButton } from "@clerk/nextjs";
import { fetchQuery } from "convex/nextjs";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { api } from "../../convex/_generated/api";

const cta =
  "inline-flex min-h-12 items-center rounded-lg bg-accent px-6 font-medium text-on-accent transition-opacity hover:opacity-90";

export default function Home() {
  return (
    <main>
      <header className="pegboard border-b border-line px-4 py-20 text-center sm:py-28">
        <div className="mx-auto max-w-2xl">
          <p className="font-semibold text-accent">LendLoop</p>
          <h1 className="mt-3 text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
            Borrow what you need. Lend what you don’t.
          </h1>
          <p className="mx-auto mt-4 max-w-md text-muted">
            A shared tool shed for your neighborhood. List what you own, ask for what you don’t.
          </p>
          <div className="mt-8 min-h-12">
            <Suspense>
              <CallToAction />
            </Suspense>
          </div>
        </div>
      </header>

      <section aria-labelledby="available" className="mx-auto max-w-5xl px-4 py-12">
        <h2 id="available" className="text-xl font-semibold">
          Available now
        </h2>
        <Suspense fallback={<p className="mt-4 text-muted">Loading…</p>}>
          <AvailableTools />
        </Suspense>
      </section>
    </main>
  );
}

function CallToAction() {
  return (
    <>
      <Show when="signed-out">
        <SignInButton mode="modal" forceRedirectUrl="/app" signUpForceRedirectUrl="/app">
          <button type="button" className={cta}>
            Sign in to lend or borrow
          </button>
        </SignInButton>
      </Show>
      <Show when="signed-in">
        <Link href="/app" className={cta}>
          Open LendLoop
        </Link>
      </Show>
    </>
  );
}

async function AvailableTools() {
  await connection(); // read the list on every visit instead of at build time
  const tools = await fetchQuery(api.tools.listPublic, { today: new Date().toISOString().slice(0, 10) });

  if (tools.length === 0) {
    return <p className="mt-4 text-muted">Nothing is available right now. Sign in to add a tool.</p>;
  }
  return (
    <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {tools.map((tool, i) => (
        <li key={i} className="rounded-xl border border-line bg-surface p-4">
          <p className="font-medium break-words">{tool.name}</p>
          <p className="text-sm text-muted first-letter:uppercase">{tool.category}</p>
        </li>
      ))}
    </ul>
  );
}
