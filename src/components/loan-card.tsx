"use client";

import type { FunctionReturnType } from "convex/server";
import type { ReactNode } from "react";
import { formatRange, localToday, timeAgo } from "@/lib";
import type { api } from "../../convex/_generated/api";
import { Badge, type Tone } from "./ui";

type Loan = FunctionReturnType<typeof api.loans.incoming>[number];
type Activity = Loan["activity"];

const statusTone: Record<Loan["status"], Tone> = {
  pending: "warn",
  approved: "good",
  declined: "neutral",
  cancelled: "neutral",
  returned: "neutral",
};

export function LoanStatus({ status, endDate }: Pick<Loan, "status" | "endDate">) {
  const overdue = status === "approved" && endDate < localToday();
  return (
    <Badge tone={overdue ? "bad" : statusTone[status]}>
      {overdue ? "Overdue" : status[0].toUpperCase() + status.slice(1)}
    </Badge>
  );
}

const kindLabel: Record<Activity[number]["kind"], string> = {
  request_created: "Request email",
  request_approved: "Approval email",
  request_declined: "Decline email",
  request_cancelled: "Cancellation email",
  loan_returned: "Return email",
  overdue_reminder: "Reminder",
};

export function ActivityList({ activity }: { activity: Activity }) {
  return (
    <ul aria-label="Automation activity" className="mt-2 space-y-0.5 text-xs text-muted">
      {activity.map((a) => (
        <li key={a._id} className={a.status === "failed" ? "text-danger" : undefined}>
          {kindLabel[a.kind]}{" "}
          {a.status === "sent" ? `sent ${timeAgo(a.at)}` : a.status === "failed" ? "could not be sent" : "is being sent"}
        </li>
      ))}
    </ul>
  );
}

export function LoanCard({ loan, person, children }: { loan: Loan; person: string; children?: ReactNode }) {
  return (
    <li className="flex flex-wrap items-start gap-3 p-4">
      <div className="min-w-0 flex-1 basis-60">
        <h2 className="font-medium break-words">
          {loan.toolName} <LoanStatus {...loan} />
        </h2>
        <p className="mt-1 text-sm text-muted">
          {formatRange(loan.startDate, loan.endDate)}. {person}: {loan.otherName}
          {loan.otherEmail && (
            <>
              {", "}
              <a href={`mailto:${loan.otherEmail}`} className="text-accent underline underline-offset-2">
                {loan.otherEmail}
              </a>
            </>
          )}
        </p>
        <ActivityList activity={loan.activity} />
      </div>
      {children}
    </li>
  );
}
