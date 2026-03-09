import { randomUUID } from "node:crypto";
import type { AgentCommand, AgentCommandName, CommandArgs } from "@training/contracts";

export type AiProviderKind = "ollama" | "openai" | "openai-compatible" | "anthropic" | "generic";

export interface AiOptions {
  autopilot: boolean;
  provider: AiProviderKind;
  model?: string;
  baseUrl?: string;
  apiKey?: string;
  requestUrl?: string;
  systemPrompt: string;
  maxSteps: number;
  temperature: number;
  headers: Record<string, string>;
}

export interface CliOptions {
  url: string;
  scenarioId?: string;
  robotId?: string;
  json: boolean;
  commands: string[];
  help: boolean;
  ai: AiOptions;
}

export type LocalAction =
  | { kind: "help" }
  | { kind: "quit" }
  | { kind: "subscribe" }
  | { kind: "join"; scenarioId: string }
  | { kind: "toggle-json"; enabled: boolean }
  | { kind: "control"; action: "run" | "pause" | "step" | "reset"; stepCount?: number }
  | { kind: "agent-command"; command: AgentCommand };

export const commandNames = new Set<AgentCommandName>([
  "status",
  "sense",
  "move",
  "pickup",
  "drop",
  "dock",
  "inspect",
  "operate",
  "handoff",
  "wait",
  "abort"
]);

export const parseArgsObject = (parts: string[]): CommandArgs => {
  const args: CommandArgs = {};

  parts.forEach((part) => {
    const [key, value] = part.split("=");
    if (!key || !value) {
      return;
    }
    switch (key) {
      case "targetId":
      case "zoneId":
      case "itemId":
      case "machineId":
      case "robotId":
        args[key] = value;
        break;
      default:
        break;
    }
  });

  return args;
};

const defaultSystemPrompt = `You are controlling a robot in an industrial robotics training simulation.
Choose exactly one safe next command.
Respond ONLY as JSON in this shape:
{"command":"move","args":{"zoneId":"factory-zone"},"reason":"short reason"}
Use only these commands: status, sense, move, pickup, drop, dock, inspect, operate, handoff, wait, abort.
Use exact ids from the provided state. Prefer small, reversible actions over risky jumps.`;

const parseHeader = (value: string): [string, string] | null => {
  const separator = value.indexOf("=");
  if (separator <= 0) {
    return null;
  }

  const key = value.slice(0, separator).trim();
  const headerValue = value.slice(separator + 1).trim();
  if (!key || !headerValue) {
    return null;
  }

  return [key, headerValue];
};

export const parseCliOptions = (argv: string[]): CliOptions => {
  const envProvider = (process.env.AI_PROVIDER as AiProviderKind | undefined) ?? "ollama";
  const options: CliOptions = {
    url: "ws://localhost:8787",
    json: false,
    commands: [],
    help: false,
    ai: {
      autopilot: false,
      provider: envProvider,
      model: process.env.AI_MODEL,
      baseUrl: process.env.AI_BASE_URL,
      apiKey: process.env.AI_API_KEY,
      requestUrl: process.env.AI_REQUEST_URL,
      systemPrompt: process.env.AI_SYSTEM_PROMPT ?? defaultSystemPrompt,
      maxSteps: Number(process.env.AI_MAX_STEPS ?? "12"),
      temperature: Number(process.env.AI_TEMPERATURE ?? "0.2"),
      headers: {},
    }
  };

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    switch (token) {
      case "--url":
        options.url = argv[index + 1] ?? options.url;
        index += 1;
        break;
      case "--scenario":
        options.scenarioId = argv[index + 1];
        index += 1;
        break;
      case "--robot":
        options.robotId = argv[index + 1];
        index += 1;
        break;
      case "--json":
        options.json = true;
        break;
      case "--autopilot":
        options.ai.autopilot = true;
        break;
      case "--provider":
        options.ai.provider = (argv[index + 1] as AiProviderKind | undefined) ?? options.ai.provider;
        index += 1;
        break;
      case "--model":
        options.ai.model = argv[index + 1] ?? options.ai.model;
        index += 1;
        break;
      case "--base-url":
        options.ai.baseUrl = argv[index + 1] ?? options.ai.baseUrl;
        index += 1;
        break;
      case "--api-key":
        options.ai.apiKey = argv[index + 1] ?? options.ai.apiKey;
        index += 1;
        break;
      case "--request-url":
        options.ai.requestUrl = argv[index + 1] ?? options.ai.requestUrl;
        index += 1;
        break;
      case "--system-prompt":
        options.ai.systemPrompt = argv[index + 1] ?? options.ai.systemPrompt;
        index += 1;
        break;
      case "--max-steps": {
        const value = Number(argv[index + 1]);
        if (Number.isFinite(value) && value > 0) {
          options.ai.maxSteps = value;
        }
        index += 1;
        break;
      }
      case "--temperature": {
        const value = Number(argv[index + 1]);
        if (Number.isFinite(value) && value >= 0) {
          options.ai.temperature = value;
        }
        index += 1;
        break;
      }
      case "--header": {
        const header = argv[index + 1] ? parseHeader(argv[index + 1]) : null;
        if (header) {
          options.ai.headers[header[0]] = header[1];
        }
        index += 1;
        break;
      }
      case "--command":
        if (argv[index + 1]) {
          options.commands.push(argv[index + 1]);
          index += 1;
        }
        break;
      case "--help":
      case "-h":
        options.help = true;
        break;
      default:
        break;
    }
  }

  if (!options.ai.baseUrl) {
    if (options.ai.provider === "ollama") {
      options.ai.baseUrl = process.env.OLLAMA_BASE_URL ?? "http://127.0.0.1:11434";
      options.ai.apiKey = options.ai.apiKey ?? process.env.OLLAMA_API_KEY;
      options.ai.model = options.ai.model ?? "llama3.1:8b";
    } else if (options.ai.provider === "openai") {
      options.ai.baseUrl = process.env.OPENAI_BASE_URL ?? "https://api.openai.com";
      options.ai.apiKey = options.ai.apiKey ?? process.env.OPENAI_API_KEY;
    } else if (options.ai.provider === "openai-compatible") {
      options.ai.baseUrl = process.env.OPENAI_COMPAT_BASE_URL ?? process.env.OPENAI_BASE_URL;
      options.ai.apiKey = options.ai.apiKey ?? process.env.OPENAI_COMPAT_API_KEY ?? process.env.OPENAI_API_KEY;
    } else if (options.ai.provider === "anthropic") {
      options.ai.baseUrl = process.env.ANTHROPIC_BASE_URL ?? "https://api.anthropic.com";
      options.ai.apiKey = options.ai.apiKey ?? process.env.ANTHROPIC_API_KEY;
    }
  }

  if (!options.ai.requestUrl && options.ai.provider === "generic") {
    options.ai.requestUrl = process.env.AI_REQUEST_URL;
  }

  return options;
};

export const parseInput = (input: string, robotId: string): LocalAction => {
  const trimmed = input.trim();
  if (!trimmed) {
    return { kind: "help" };
  }

  const [head, ...parts] = trimmed.split(/\s+/);

  if (head === "quit" || head === "exit") {
    return { kind: "quit" };
  }
  if (head === "help") {
    return { kind: "help" };
  }
  if (head === "subscribe") {
    return { kind: "subscribe" };
  }
  if (head === "scenario" && parts[0]) {
    return { kind: "join", scenarioId: parts[0] };
  }
  if (head === "json") {
    return { kind: "toggle-json", enabled: parts[0] !== "off" };
  }
  if (head === "run" || head === "pause" || head === "reset") {
    return { kind: "control", action: head };
  }
  if (head === "step") {
    const stepCount = Number(parts[0] ?? "1");
    return {
      kind: "control",
      action: "step",
      stepCount: Number.isFinite(stepCount) && stepCount > 0 ? stepCount : 1
    };
  }

  if (!commandNames.has(head as AgentCommandName)) {
    throw new Error(`Unknown command '${head}'. Type 'help' to see supported actions.`);
  }

  return {
    kind: "agent-command",
    command: {
      id: randomUUID(),
      robotId,
      name: head as AgentCommandName,
      args: parseArgsObject(parts)
    }
  };
};

export const helpText = `Industrial Robotics Agent CLI

Usage:
  npm run cli -- --scenario warehouse-fulfillment --robot robot-1
  npm run cli -- --scenario campus-mixed-ops --robot robot-2 --json --command "move zoneId=factory-zone"
  npm run cli -- --scenario warehouse-fulfillment --robot robot-1 --autopilot --provider ollama --model llama3.1:8b
  npm run cli -- --scenario campus-mixed-ops --robot robot-1 --autopilot --provider openai --model gpt-5-mini
  npm run cli -- --scenario inspection-sweep --robot robot-3 --autopilot --provider anthropic --model claude-sonnet-4-5

Interactive commands:
  scenario <id>         Load a scenario
  run | pause | step N  Control the simulation clock
  status                Sample robot status
  sense                 Request local sensor packet
  move zoneId=factory   Move to a zone or targetId
  pickup itemId=crate-alpha
  drop zoneId=factory
  dock
  inspect targetId=heat-01
  operate machineId=press-01
  handoff robotId=robot-3
  wait | abort
  json on|off           Toggle JSON line output
  subscribe             Ask the server for a fresh snapshot
  help
  quit

Autopilot flags:
  --autopilot
  --provider ollama|openai|openai-compatible|anthropic|generic
  --model <model-id>
  --base-url <provider-base-url>
  --api-key <token>
  --request-url <custom-endpoint>     # for provider=generic
  --header Name=Value                 # repeatable, mainly for provider=generic
  --system-prompt "custom instructions"
  --max-steps 12
  --temperature 0.2`;
