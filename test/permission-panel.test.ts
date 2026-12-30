import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";
import { PermissionPanel } from "../src/components/PermissionPanel";

test("agent info panel shows the approval request, resources, and direct decisions", () => {
  const html = renderToStaticMarkup(createElement(PermissionPanel, {
    agent: {
      id: "agent-1",
      name: "Orion",
      role: "Coding agent",
      state: "attention",
      sessionId: "session-1",
      kind: "agent",
      color: "#c97c5c",
      permission: {
        requestId: "request-1",
        action: "edit",
        message: "May I update the deployment config?",
        resources: ["deploy.yaml"],
      },
    },
    async onAnswer() {},
  }));

  assert.match(html, /agent-request-panel permission-panel/);
  assert.doesNotMatch(html, /role="dialog"|aria-modal/);
  assert.match(html, /APPROVAL NEEDED/);
  assert.match(html, /May I update the deployment config\?/);
  assert.match(html, /deploy\.yaml/);
  assert.match(html, /Approve once/);
  assert.match(html, /Reject/);
});
