import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";
import { QuestionPanel } from "../src/components/QuestionPanel";

test("agent info panel shows the question, visible alternatives, and response actions", () => {
  const html = renderToStaticMarkup(createElement(QuestionPanel, {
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
    async onAnswer() {},
    async onReject() {},
  }));

  assert.match(html, /agent-request-panel question-panel/);
  assert.doesNotMatch(html, /role="dialog"|aria-modal/);
  assert.match(html, /May I update the deployment\?/);
  assert.match(html, /Choose/);
  assert.match(html, /Approve/);
  assert.match(html, /value="yes"/);
  assert.match(html, /value="no"/);
  assert.match(html, /type="radio"/);
  assert.match(html, /Send answer/);
  assert.match(html, />Reject</);
});
