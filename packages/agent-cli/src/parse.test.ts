import test from "node:test";
import assert from "node:assert/strict";
import { parseCliOptions, parseInput } from "./parse.js";

test("parseCliOptions captures repeated commands", () => {
  const options = parseCliOptions([
    "--url",
    "ws://localhost:9999",
    "--scenario",
    "warehouse-pulse",
    "--robot",
    "robot-2",
    "--json",
    "--command",
    "status",
    "--command",
    "move zoneId=factory"
  ]);

  assert.equal(options.url, "ws://localhost:9999");
  assert.equal(options.scenarioId, "warehouse-pulse");
  assert.equal(options.robotId, "robot-2");
  assert.equal(options.json, true);
  assert.deepEqual(options.commands, ["status", "move zoneId=factory"]);
});

test("parseCliOptions captures autopilot provider settings", () => {
  const options = parseCliOptions([
    "--autopilot",
    "--provider",
    "ollama",
    "--model",
    "llama3.2",
    "--base-url",
    "http://localhost:11434",
    "--max-steps",
    "20",
    "--temperature",
    "0.1",
    "--header",
    "Authorization=Bearer test",
  ]);

  assert.equal(options.ai.autopilot, true);
  assert.equal(options.ai.provider, "ollama");
  assert.equal(options.ai.model, "llama3.2");
  assert.equal(options.ai.baseUrl, "http://localhost:11434");
  assert.equal(options.ai.maxSteps, 20);
  assert.equal(options.ai.temperature, 0.1);
  assert.equal(options.ai.headers.Authorization, "Bearer test");
});

test("parseCliOptions defaults local Ollama autopilot to llama3.1:8b", () => {
  const options = parseCliOptions([
    "--autopilot",
    "--provider",
    "ollama",
  ]);

  assert.equal(options.ai.provider, "ollama");
  assert.equal(options.ai.model, "llama3.1:8b");
  assert.equal(options.ai.baseUrl, "http://127.0.0.1:11434");
});

test("parseInput turns move into an agent command", () => {
  const action = parseInput("move zoneId=factory", "robot-3");

  assert.equal(action.kind, "agent-command");
  if (action.kind === "agent-command") {
    assert.equal(action.command.robotId, "robot-3");
    assert.equal(action.command.name, "move");
    assert.equal(action.command.args?.zoneId, "factory");
  }
});
