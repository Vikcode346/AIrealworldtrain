import test from "node:test";
import assert from "node:assert/strict";

import { SimulationEngine } from "./engine.js";

test("simulation is deterministic for a fixed seed and command sequence", () => {
  const first = new SimulationEngine("campus-mixed-ops", "procedural", 44);
  const second = new SimulationEngine("campus-mixed-ops", "procedural", 44);

  const sequence = [
    { id: "1", robotId: "robot-1", name: "move", args: { itemId: "crate-alpha" } },
    { id: "2", robotId: "robot-1", name: "pickup", args: { itemId: "crate-alpha" } },
    { id: "3", robotId: "robot-2", name: "move", args: { machineId: "press-01" } },
    { id: "4", robotId: "robot-3", name: "move", args: { targetId: "spill-1" } },
  ] as const;

  for (const command of sequence) {
    first.handleCommand("session-a", command);
    second.handleCommand("session-b", command);
  }

  assert.deepEqual(first.getSnapshot(), second.getSnapshot());
});

test("warehouse transport task completes after delivery into destination zone", () => {
  const engine = new SimulationEngine("warehouse-fulfillment", "curated", 101);
  for (let index = 0; index < 4; index += 1) {
    engine.handleCommand("session-a", { id: `approach-${index}`, robotId: "robot-1", name: "move", args: { itemId: "crate-alpha" } });
  }
  engine.handleCommand("session-a", { id: "pickup", robotId: "robot-1", name: "pickup", args: { itemId: "crate-alpha" } });
  for (let index = 0; index < 20; index += 1) {
    engine.handleCommand("session-a", { id: `deliver-${index}`, robotId: "robot-1", name: "move", args: { zoneId: "factory-zone" } });
  }
  engine.handleCommand("session-a", { id: "drop", robotId: "robot-1", name: "drop" });

  const task = engine.getSnapshot().tasks.find((entry) => entry.id === "task-transport-alpha");
  assert.equal(task?.status, "complete");
});
