"use client";

import { useMutation, useQuery } from "convex/react";
import { LoanCard } from "@/components/loan-card";
import { Button, Empty, ErrorText, Loading, PageHeader, useRun } from "@/components/ui";
import { api } from "../../../../convex/_generated/api";

export default function IncomingPage() {
  const loans = useQuery(api.loans.incoming);
  const respond = useMutation(api.loans.respond);
  const markReturned = useMutation(api.loans.markReturned);
  const { run, pending, error } = useRun();

  return (
    <>
      <PageHeader title="Incoming requests" />
      <ErrorText>{error}</ErrorText>
      {loans === undefined ? (
        <Loading />
      ) : loans.length === 0 ? (
        <Empty>No one has asked for your tools yet.</Empty>
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
          {loans.map((loan) => (
            <LoanCard key={loan._id} loan={loan} person="Borrower">
              {loan.status === "pending" && (
                <div className="flex gap-2">
                  <Button
                    disabled={pending}
                    aria-label={`Approve ${loan.otherName} for ${loan.toolName}`}
                    onClick={() => run(() => respond({ loanId: loan._id, approve: true }))}
                  >
                    Approve
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={pending}
                    aria-label={`Decline ${loan.otherName} for ${loan.toolName}`}
                    onClick={() => run(() => respond({ loanId: loan._id, approve: false }))}
                  >
                    Decline
                  </Button>
                </div>
              )}
              {loan.status === "approved" && (
                <Button
                  variant="secondary"
                  disabled={pending}
                  aria-label={`Mark ${loan.toolName} as returned`}
                  onClick={() => run(() => markReturned({ loanId: loan._id }))}
                >
                  Mark as returned
                </Button>
              )}
            </LoanCard>
          ))}
        </ul>
      )}
    </>
  );
}
