"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { categories } from "@/components/tool-form";
import { Badge, Button, Empty, ErrorText, Loading, Modal, PageHeader, useRun } from "@/components/ui";
import { localToday } from "@/lib";
import { api } from "../../../convex/_generated/api";

type Tool = FunctionReturnType<typeof api.tools.list>[number];

export default function BrowsePage() {
  const [category, setCategory] = useState<(typeof categories)[number] | "">("");
  const [requesting, setRequesting] = useState<Tool | null>(null);
  const [notice, setNotice] = useState("");
  const tools = useQuery(api.tools.list, { today: localToday(), category: category || undefined });

  return (
    <>
      <PageHeader title="All tools">
        <label className="flex items-center gap-2 text-sm">
          Category
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as typeof category)}
            className="field mt-0! w-auto!"
          >
            <option value="">All</option>
            {categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
      </PageHeader>
      <p role="status" className="mb-4 text-sm text-accent empty:hidden">
        {notice}
      </p>

      {tools === undefined ? (
        <Loading />
      ) : tools.length === 0 ? (
        <Empty>{category ? `No ${category} listed yet.` : "No tools listed yet. Add yours under My listings."}</Empty>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {tools.map((tool) => (
            <li key={tool._id} className="flex flex-col rounded-xl border border-line bg-surface p-4">
              <div className="flex items-start justify-between gap-2">
                <h2 className="min-w-0 font-medium break-words">{tool.name}</h2>
                <Badge tone={tool.onLoan ? "warn" : "good"}>{tool.onLoan ? "On loan" : "Available"}</Badge>
              </div>
              <p className="mt-1 text-sm text-muted first-letter:uppercase">
                {tool.category}, {tool.condition}
              </p>
              <p className="mt-3 text-sm break-words">{tool.description}</p>
              <div className="mt-auto flex min-h-10 flex-wrap items-center justify-between gap-2 pt-4">
                <span className="text-sm text-muted">
                  {tool.isMine ? "Your listing" : tool.ownerName}{" "}
                  {tool.trustedLender && <Badge tone="good">Trusted Lender</Badge>}
                </span>
                {!tool.isMine && (
                  <Button
                    variant="secondary"
                    aria-label={`Request ${tool.name}`}
                    onClick={() => {
                      setNotice("");
                      setRequesting(tool);
                    }}
                  >
                    Request
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {requesting && (
        <RequestDialog
          tool={requesting}
          onClose={() => setRequesting(null)}
          onSent={() => setNotice(`Request sent for ${requesting.name}. We’ll email you when the owner answers.`)}
        />
      )}
    </>
  );
}

function RequestDialog({ tool, onClose, onSent }: { tool: Tool; onClose: () => void; onSent: () => void }) {
  const today = localToday();
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const request = useMutation(api.loans.request);
  const { run, pending, error } = useRun();

  return (
    <Modal title={`Request ${tool.name}`} onClose={onClose}>
      <form
        className="space-y-4 text-sm"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => request({ toolId: tool._id, startDate, endDate }))) {
            onSent();
            onClose();
          }
        }}
      >
        <div className="grid grid-cols-2 gap-4">
          <label className="block">
            From
            <input
              type="date"
              required
              min={today}
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                if (e.target.value > endDate) setEndDate(e.target.value);
              }}
              className="field"
            />
          </label>
          <label className="block">
            Until
            <input
              type="date"
              required
              min={startDate}
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="field"
            />
          </label>
        </div>
        {tool.onLoan && <p className="text-muted">This tool is out right now, so pick later dates.</p>}
        <p className="text-muted">If the owner approves, you’ll both see each other’s email to arrange the handover.</p>
        <ErrorText>{error}</ErrorText>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            Send request
          </Button>
        </div>
      </form>
    </Modal>
  );
}
