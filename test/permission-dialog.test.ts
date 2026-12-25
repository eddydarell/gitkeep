import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";
import { PermissionDialog } from "../src/components/PermissionDialog";

test("permission dialog shows the request, resources, and direct decisions", () => {
  const html = renderToStaticMarkup(createElement(PermissionDialog, {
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
    onClose() {},
    async onAnswer() {},
  }));

  assert.match(html, /Review request from Orion/);
  assert.match(html, /May I update the deployment config\?/);
  assert.match(html, /deploy\.yaml/);
  assert.match(html, /Approve once/);
  assert.match(html, /Reject/);
});
