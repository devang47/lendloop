"use client";

import { useMutation, useQuery } from "convex/react";
import { useState, type ReactNode } from "react";
import { ActivityList, LoanStatus } from "@/components/loan-card";
import { RemoveDialog } from "@/components/remove-dialog";
import { Badge, Button, Empty, ErrorText, Loading, PageHeader, useRun } from "@/components/ui";
import { formatRange, localToday, timeAgo } from "@/lib";
import { api } from "../../../../convex/_generated/api";

export default function AdminPage() {
  const me = useQuery(api.users.me);
  // This only picks what to show. Every query below also checks the role in Convex.
  if (me === undefined) return <Loading />;
  return me?.role === "admin" ? <Dashboard /> : <Empty>This page is for admins.</Empty>;
}

function Dashboard() {
  const problems = useQuery(api.notifications.problems);
  const loans = useQuery(api.loans.listForAdmin);
  const users = useQuery(api.users.listForAdmin);
  const tools = useQuery(api.tools.list, { today: localToday() });
  const retry = useMutation(api.notifications.retry);
  const setTrusted = useMutation(api.users.setTrustedLender);
  const { run, pending, error } = useRun();
  const [removing, setRemoving] = useState<NonNullable<typeof tools>[number] | null>(null);

  if (!problems || !loans || !users || !tools) return <Loading />;
  return (
    <>
      <PageHeader title="Admin" />
      <ErrorText>{error}</ErrorText>

      <Section title="Automation problems" empty="Every email and workflow is working.">
        {[
          ...problems.failed.map((n) => (
            <Row
              key={n._id}
              title={n.kind.replaceAll("_", " ")}
              detail={`${n.lastError}. Tried ${n.attempts} times, first ${timeAgo(n.at)}.`}
            >
              {n.kind === "overdue_reminder" ? (
                <span className="text-sm text-muted">Retried by the next run</span>
              ) : (
                <Button variant="secondary" disabled={pending} onClick={() => run(() => retry({ id: n._id }))}>
                  Send again
                </Button>
              )}
            </Row>
          )),
          ...problems.errors.map((e) => (
            <Row key={e._id} title={e.workflow} detail={`${e.node}: ${e.message}`}>
              <span className="text-sm text-muted">{timeAgo(e.at)}</span>
            </Row>
          )),
        ]}
      </Section>

      <Section title="Loans" empty="No loans yet.">
        {loans.map((loan) => (
          <Row
            key={loan._id}
            title={loan.toolName}
            detail={`${loan.ownerName} to ${loan.borrowerName}, ${formatRange(loan.startDate, loan.endDate)}`}
            extra={<ActivityList activity={loan.activity} />}
          >
            <LoanStatus {...loan} />
          </Row>
        ))}
      </Section>

      <Section title="Listings" empty="No listings yet.">
        {tools.map((tool) => (
          <Row key={tool._id} title={tool.name} detail={`${tool.ownerName}, ${tool.category}`}>
            <Button variant="danger" aria-label={`Delete ${tool.name}`} onClick={() => setRemoving(tool)}>
              Delete
            </Button>
          </Row>
        ))}
      </Section>

      <Section title="Members" empty="No members yet.">
        {users.map((user) => (
          <Row key={user._id} title={user.name} detail={user.role}>
            {user.trustedLender && <Badge tone="good">Trusted Lender</Badge>}
            <Button
              variant="secondary"
              disabled={pending}
              aria-label={`${user.trustedLender ? "Remove trusted status from" : "Mark as Trusted Lender:"} ${user.name}`}
              onClick={() => run(() => setTrusted({ userId: user._id, trusted: !user.trustedLender }))}
            >
              {user.trustedLender ? "Remove trusted status" : "Mark as Trusted Lender"}
            </Button>
          </Row>
        ))}
      </Section>
      {removing && <RemoveDialog tool={removing} onClose={() => setRemoving(null)} />}
    </>
  );
}

function Section({ title, empty, children }: { title: string; empty: string; children: ReactNode[] }) {
  return (
    <section className="mb-10">
      <h2 className="mb-3 font-semibold">{title}</h2>
      {children.length ? (
        <ul className="divide-y divide-line rounded-xl border border-line bg-surface">{children}</ul>
      ) : (
        <p className="text-sm text-muted">{empty}</p>
      )}
    </section>
  );
}

function Row(props: { title: string; detail: string; extra?: ReactNode; children: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-3 p-4">
      <div className="min-w-0 flex-1 basis-60">
        <h3 className="font-medium break-words first-letter:uppercase">{props.title}</h3>
        <p className="text-sm break-words text-muted">{props.detail}</p>
        {props.extra}
      </div>
      {props.children}
    </li>
  );
}
