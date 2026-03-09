import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import type { EpisodeSummary, ServerMessage, WorldSnapshot } from "@training/contracts";
import { runAutopilot } from "./ai.js";
import { AgentClient } from "./client.js";
import { renderMessage } from "./format.js";
import { helpText, parseCliOptions, parseInput } from "./parse.js";

const options = parseCliOptions(process.argv.slice(2));

if (options.help) {
  console.log(helpText);
  process.exit(0);
}

let jsonMode = options.json;
let activeRobotId = options.robotId ?? "robot-1";
let latestSnapshot: WorldSnapshot | null = null;
let latestSummary: EpisodeSummary | null = null;
const client = new AgentClient();

const print = (message: unknown) => {
  if (jsonMode) {
    console.log(JSON.stringify(message));
  } else {
    if (typeof message === "object" && message && "type" in message) {
      console.log(renderMessage(message as ServerMessage));
      return;
    }
    console.log(message);
  }
};

const sendHello = () =>
  client.send({
    type: "hello",
    role: "agent",
    requestedRobotId: activeRobotId
  });

const joinScenario = async (scenarioId: string) => {
  client.send({
    type: "join_scenario",
    scenarioId
  });
  const snapshotMessage = await client.waitFor("world_snapshot");
  latestSnapshot = snapshotMessage.snapshot;
  print(snapshotMessage);
};

const executeInput = async (line: string) => {
  const action = parseInput(line, activeRobotId);
  switch (action.kind) {
    case "help":
      console.log(helpText);
      return false;
    case "quit":
      client.close();
      return true;
    case "subscribe":
      client.send({ type: "subscribe" });
      return false;
    case "join":
      await joinScenario(action.scenarioId);
      return false;
    case "toggle-json":
      jsonMode = action.enabled;
      console.log(`json=${jsonMode}`);
      return false;
    case "control":
      client.send({
        type: "control",
        action: action.action,
        stepCount: action.stepCount
      });
      print(await client.waitFor("control_ack"));
      return false;
    case "agent-command":
      client.send({
        type: "command",
        command: action.command
      });
      print(await client.waitFor("tick_observation"));
      return false;
  }
};

const runScripted = async () => {
  for (const command of options.commands) {
    const shouldExit = await executeInput(command);
    if (shouldExit) {
      return;
    }
  }
  client.close();
};

const runInteractive = async () => {
  console.log(helpText);
  const prompt = createInterface({ input, output });
  try {
    while (true) {
      const line = await prompt.question(`${activeRobotId}> `);
      try {
        const shouldExit = await executeInput(line);
        if (shouldExit) {
          break;
        }
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
      }
    }
  } finally {
    prompt.close();
  }
};

const main = async () => {
  await client.connect(options.url);

  client.on("message", (message) => {
    if (message.type === "hello_ack") {
      if (message.session.robotId) {
        activeRobotId = message.session.robotId;
      }
      print(message);
      return;
    }

    if (message.type === "world_snapshot") {
      latestSnapshot = message.snapshot;
      print(message);
      return;
    }

    if (message.type === "episode_summary") {
      latestSummary = message.summary;
      print(message);
      return;
    }

    if (message.type === "log_event") {
      print(message);
    }
  });

  client.on("error", (error) => {
    console.error(error.message);
  });

  client.on("close", () => {
    process.exit(0);
  });

  sendHello();
  await client.waitFor("hello_ack");
  client.send({ type: "subscribe" });

  if (options.scenarioId) {
    await joinScenario(options.scenarioId);
  }

  if (options.ai.autopilot) {
    await runAutopilot({
      client,
      options: options.ai,
      getRobotId: () => activeRobotId,
      getSnapshot: () => latestSnapshot,
      onDecision: ({ step, raw, command, provider }) => {
        print({
          type: "ai_decision",
          step,
          provider,
          raw,
          command,
        });
      },
    });

    if (latestSummary) {
      print(latestSummary);
    }
    client.close();
    return;
  }

  if (options.commands.length > 0) {
    await runScripted();
    return;
  }

  await runInteractive();
};

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
