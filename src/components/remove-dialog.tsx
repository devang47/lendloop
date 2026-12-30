"use client";

import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { Button, ErrorText, Modal, useRun } from "./ui";

export function RemoveDialog({ tool, onClose }: { tool: { _id: Id<"tools">; name: string }; onClose: () => void }) {
  const remove = useMutation(api.tools.remove);
  const { run, pending, error } = useRun();
  return (
    <Modal title={`Delete ${tool.name}?`} onClose={onClose}>
      <p className="mb-4 text-sm text-muted">
        Open requests will be declined. If the tool is on loan, the owner can still mark it as returned.
      </p>
      <ErrorText>{error}</ErrorText>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Keep it
        </Button>
        <Button
          variant="danger"
          disabled={pending}
          onClick={async () => {
            if (await run(() => remove({ toolId: tool._id }))) onClose();
          }}
        >
          Delete listing
        </Button>
      </div>
    </Modal>
  );
}
