import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";
import { QuestionDialog } from "../src/components/QuestionDialog";

test("question dialog shows the pending question and provides answer and reject actions", () => {
  const html = renderToStaticMarkup(createElement(QuestionDialog, {
    agent: {
      id: "agent-1",
      name: "Orion",
      role: "Coding agent",
      state: "attention",
      sessionId: "session-1",
      kind: "agent",
      color: "#c97c5c",
      question: {
        formId: "form-1",
        title: "May I update the deployment?",
        fields: [{
          key: "decision",
          type: "string",
          title: "Choose",
          required: true,
          options: [{ value: "yes", label: "Approve" }, { value: "no", label: "Reject" }],
        }],
      },
    },
    onClose() {},
    async onAnswer() {},
    async onReject() {},
  }));

  assert.match(html, /May I update the deployment\?/);
  assert.match(html, /Choose/);
  assert.match(html, /Approve/);
  assert.match(html, /Send answer/);
  assert.match(html, />Reject</);
});
