import test from "node:test";
import assert from "node:assert/strict";

import { parseModelCommand } from "./ai.js";

test("parseModelCommand accepts JSON command payloads", () => {
  const command = parseModelCommand(
    "robot-1",
    '{"command":"move","args":{"zoneId":"factory-zone"},"reason":"head to the job"}',
  );

  assert.equal(command.robotId, "robot-1");
  assert.equal(command.name, "move");
  assert.equal(command.args?.zoneId, "factory-zone");
});

test("parseModelCommand accepts plain command lines", () => {
  const command = parseModelCommand("robot-2", "inspect targetId=spill-1");

  assert.equal(command.name, "inspect");
  assert.equal(command.args?.targetId, "spill-1");
});
