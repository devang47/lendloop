"use client";

import { UserButton } from "@clerk/nextjs";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "../../convex/_generated/api";
import { ErrorText, Loading } from "./ui";

const links = [
  { href: "/app", label: "All tools" },
  { href: "/app/listings", label: "My listings" },
  { href: "/app/requests", label: "My requests" },
  { href: "/app/incoming", label: "Incoming requests" },
];

export function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { isAuthenticated, isLoading } = useConvexAuth();
  const me = useQuery(api.users.me, isAuthenticated ? {} : "skip");
  const ensure = useMutation(api.users.ensure);
  const [failed, setFailed] = useState(false);

  // Copies the Clerk profile into Convex on each visit, so name and email stay current.
  useEffect(() => {
    if (isAuthenticated) ensure().catch(() => setFailed(true));
  }, [isAuthenticated, ensure]);

  const nav = me?.role === "admin" ? [...links, { href: "/app/admin", label: "Admin" }] : links;

  return (
    <>
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 px-4 pt-3">
          <Link href="/" className="font-semibold text-accent">
            LendLoop
          </Link>
          <div className="ml-auto flex min-h-8 items-center sm:order-last">
            <UserButton />
          </div>
          <nav aria-label="Main" className="-mx-4 flex w-screen overflow-x-auto px-2 sm:mx-0 sm:w-auto sm:px-0">
            {nav.map(({ href, label }) => (
              <Link
                key={href}
                href={href}
                aria-current={pathname === href ? "page" : undefined}
                className="border-b-2 border-transparent px-3 py-3 text-sm whitespace-nowrap text-muted hover:text-ink aria-[current=page]:border-accent aria-[current=page]:font-medium aria-[current=page]:text-ink"
              >
                {label}
              </Link>
            ))}
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-8">
        {me ? (
          children
        ) : failed || (!isLoading && !isAuthenticated) ? (
          <ErrorText>
            We couldn’t load your account. If you’re setting this up, check the Clerk and Convex steps in the README.
          </ErrorText>
        ) : (
          <Loading />
        )}
      </main>
    </>
  );
}
