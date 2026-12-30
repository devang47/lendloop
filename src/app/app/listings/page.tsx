"use client";

import { useQuery } from "convex/react";
import { useState } from "react";
import { RemoveDialog } from "@/components/remove-dialog";
import { ToolForm, type MyTool } from "@/components/tool-form";
import { Badge, Button, Empty, Loading, PageHeader } from "@/components/ui";
import { localToday } from "@/lib";
import { api } from "../../../../convex/_generated/api";

export default function ListingsPage() {
  const tools = useQuery(api.tools.mine, { today: localToday() });
  const [editing, setEditing] = useState<MyTool | "new" | null>(null);
  const [deleting, setDeleting] = useState<MyTool | null>(null);

  return (
    <>
      <PageHeader title="My listings">
        <Button onClick={() => setEditing("new")}>List a tool</Button>
      </PageHeader>
      {tools === undefined ? (
        <Loading />
      ) : tools.length === 0 ? (
        <Empty>You haven’t listed any tools yet.</Empty>
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
          {tools.map((tool) => (
            <li key={tool._id} className="flex flex-wrap items-center gap-3 p-4">
              <div className="min-w-0 flex-1 basis-60">
                <h2 className="font-medium break-words">
                  {tool.name}{" "}
                  <Badge tone={tool.onLoan ? "warn" : "good"}>{tool.onLoan ? "On loan" : "Available"}</Badge>
                </h2>
                <p className="text-sm text-muted first-letter:uppercase">
                  {tool.category}, {tool.condition}
                </p>
              </div>
              <Button variant="secondary" aria-label={`Edit ${tool.name}`} onClick={() => setEditing(tool)}>
                Edit
              </Button>
              <Button variant="danger" aria-label={`Delete ${tool.name}`} onClick={() => setDeleting(tool)}>
                Delete
              </Button>
            </li>
          ))}
        </ul>
      )}
      {editing && <ToolForm tool={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} />}
      {deleting && <RemoveDialog tool={deleting} onClose={() => setDeleting(null)} />}
    </>
  );
}
