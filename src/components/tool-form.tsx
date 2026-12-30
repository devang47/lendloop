"use client";

import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import { category, condition } from "../../convex/schema";
import { Button, ErrorText, Modal, useRun } from "./ui";

export const categories = category.members.map((m) => m.value);
const conditions = condition.members.map((m) => m.value);
export type MyTool = FunctionReturnType<typeof api.tools.mine>[number];

export function ToolForm({ tool, onClose }: { tool?: MyTool; onClose: () => void }) {
  const create = useMutation(api.tools.create);
  const update = useMutation(api.tools.update);
  const { run, pending, error } = useRun();

  async function submit(form: FormData) {
    const input = {
      name: String(form.get("name")),
      category: form.get("category") as (typeof categories)[number],
      condition: form.get("condition") as (typeof conditions)[number],
      description: String(form.get("description")),
    };
    if (await run(() => (tool ? update({ toolId: tool._id, ...input }) : create(input)))) onClose();
  }

  return (
    <Modal title={tool ? "Edit listing" : "List a tool"} onClose={onClose}>
      <form
        className="space-y-4 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(new FormData(e.currentTarget));
        }}
      >
        <label className="block">
          Name
          <input name="name" required minLength={2} maxLength={80} defaultValue={tool?.name} className="field" />
        </label>
        <div className="grid grid-cols-2 gap-4">
          <label className="block">
            Category
            <select name="category" defaultValue={tool?.category} className="field">
              {categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <label className="block">
            Condition
            <select name="condition" defaultValue={tool?.condition ?? "good"} className="field">
              {conditions.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
        </div>
        <label className="block">
          Short description
          <textarea name="description" rows={3} maxLength={500} defaultValue={tool?.description} className="field" />
        </label>
        <ErrorText>{error}</ErrorText>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {tool ? "Save changes" : "List tool"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
