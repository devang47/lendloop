"use client";

import { useMutation, useQuery } from "convex/react";
import { LoanCard } from "@/components/loan-card";
import { Button, Empty, ErrorText, Loading, PageHeader, useRun } from "@/components/ui";
import { api } from "../../../../convex/_generated/api";

export default function RequestsPage() {
  const loans = useQuery(api.loans.myRequests);
  const cancel = useMutation(api.loans.cancel);
  const { run, pending, error } = useRun();

  return (
    <>
      <PageHeader title="My requests" />
      <ErrorText>{error}</ErrorText>
      {loans === undefined ? (
        <Loading />
      ) : loans.length === 0 ? (
        <Empty>You haven’t asked to borrow anything yet.</Empty>
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
          {loans.map((loan) => (
            <LoanCard key={loan._id} loan={loan} person="Owner">
              {loan.status === "pending" && (
                <Button
                  variant="secondary"
                  disabled={pending}
                  aria-label={`Cancel request for ${loan.toolName}`}
                  onClick={() => run(() => cancel({ loanId: loan._id }))}
                >
                  Cancel request
                </Button>
              )}
            </LoanCard>
          ))}
        </ul>
      )}
    </>
  );
}
