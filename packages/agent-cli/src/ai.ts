import { randomUUID } from "node:crypto";

import type { AgentCommand, AgentCommandName, CommandArgs, TickObservation, WorldSnapshot } from "@training/contracts";

import type { AgentClient } from "./client.js";
import { commandNames, type AiOptions, type AiProviderKind } from "./parse.js";

const allowedArgs = new Set<keyof CommandArgs>(["targetId", "zoneId", "itemId", "machineId", "robotId"]);

interface DecisionContext {
  step: number;
  robotId: string;
  snapshot: WorldSnapshot;
  lastObservation?: TickObservation;
}

function stripCodeFences(input: string): string {
  return input.replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
}

function normalizeArgs(raw: unknown): CommandArgs | undefined {
  if (!raw || typeof raw !== "object") {
    return undefined;
  }

  const args: CommandArgs = {};
  for (const [key, value] of Object.entries(raw)) {
    if (allowedArgs.has(key as keyof CommandArgs) && typeof value === "string") {
      args[key as keyof CommandArgs] = value;
    }
  }

  return Object.keys(args).length > 0 ? args : undefined;
}

function parseCommandName(value: unknown): AgentCommandName {
  if (typeof value !== "string" || !commandNames.has(value as AgentCommandName)) {
    throw new Error(`Unsupported AI command '${String(value)}'.`);
  }

  return value as AgentCommandName;
}

function extractJsonObject(input: string): Record<string, unknown> | null {
  const trimmed = stripCodeFences(input);
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    return null;
  }

  try {
    return JSON.parse(trimmed.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function parseModelCommand(robotId: string, raw: string): AgentCommand {
  const parsed = extractJsonObject(raw);
  if (parsed) {
    return {
      id: randomUUID(),
      robotId,
      name: parseCommandName(parsed.command ?? parsed.name),
      args: normalizeArgs(parsed.args),
    };
  }

  const line = stripCodeFences(raw).split(/\r?\n/).find((entry) => entry.trim().length > 0);
  if (!line) {
    throw new Error("AI provider returned an empty command.");
  }

  const [name, ...parts] = line.trim().split(/\s+/);
  const args = normalizeArgs(
    Object.fromEntries(
      parts
        .map((part) => {
          const separator = part.indexOf("=");
          if (separator <= 0) {
            return [];
          }
          return [part.slice(0, separator), part.slice(separator + 1)];
        })
        .filter((entry) => entry.length === 2),
    ),
  );

  return {
    id: randomUUID(),
    robotId,
    name: parseCommandName(name),
    args,
  };
}

function extractText(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }

  if (!value || typeof value !== "object") {
    throw new Error("AI provider response did not contain text.");
  }

  const payload = value as Record<string, unknown>;

  if (typeof payload.output_text === "string" && payload.output_text.length > 0) {
    return payload.output_text;
  }

  if (typeof payload.text === "string" && payload.text.length > 0) {
    return payload.text;
  }

  if (Array.isArray(payload.choices)) {
    const choice = payload.choices[0] as Record<string, unknown> | undefined;
    const message = choice?.message as Record<string, unknown> | undefined;
    if (typeof message?.content === "string" && message.content.length > 0) {
      return message.content;
    }
    if (Array.isArray(message?.content)) {
      const joined = message.content
        .map((item) => (item && typeof item === "object" && typeof (item as { text?: unknown }).text === "string" ? (item as { text: string }).text : ""))
        .join("\n")
        .trim();
      if (joined) {
        return joined;
      }
    }
    if (typeof choice?.text === "string" && choice.text.length > 0) {
      return choice.text;
    }
  }

  if (payload.message && typeof payload.message === "object") {
    const message = payload.message as Record<string, unknown>;
    if (typeof message.content === "string" && message.content.length > 0) {
      return message.content;
    }
  }

  if (Array.isArray(payload.content)) {
    const joined = payload.content
      .map((item) => (item && typeof item === "object" && typeof (item as { text?: unknown }).text === "string" ? (item as { text: string }).text : ""))
      .join("\n")
      .trim();
    if (joined) {
      return joined;
    }
  }

  if (Array.isArray(payload.output)) {
    const joined = payload.output
      .flatMap((item) => {
        if (!item || typeof item !== "object") {
          return [];
        }
        const content = (item as { content?: unknown }).content;
        if (!Array.isArray(content)) {
          return [];
        }
        return content
          .map((part) => (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string" ? (part as { text: string }).text : ""))
          .filter(Boolean);
      })
      .join("\n")
      .trim();
    if (joined) {
      return joined;
    }
  }

  throw new Error("Unable to extract AI text from provider response.");
}

function defaultHeaders(options: AiOptions): Record<string, string> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...options.headers,
  };

  if (options.provider === "anthropic") {
    if (options.apiKey) {
      headers["x-api-key"] = options.apiKey;
    }
    headers["anthropic-version"] = headers["anthropic-version"] ?? "2023-06-01";
  } else if (options.provider !== "ollama" && options.apiKey && !headers.Authorization) {
    headers.Authorization = `Bearer ${options.apiKey}`;
  }

  return headers;
}

function buildPrompt(context: DecisionContext): string {
  const robot = context.snapshot.robots.find((entry) => entry.id === context.robotId);
  const payload = {
    step: context.step,
    scenario: {
      id: context.snapshot.scenarioId,
      label: context.snapshot.scenarioLabel,
      tick: context.snapshot.tick,
      mode: context.snapshot.mode,
      scoreTotal: context.snapshot.scoreTotal,
    },
    robot,
    teammates: context.snapshot.robots.filter((entry) => entry.id !== context.robotId),
    tasks: context.snapshot.tasks,
    items: context.snapshot.items,
    machines: context.snapshot.machines,
    hazards: context.snapshot.hazards,
    zones: context.snapshot.zones,
    lastObservation: context.lastObservation
      ? {
          result: context.lastObservation.result,
          warnings: context.lastObservation.warnings,
          sensor: context.lastObservation.sensor,
        }
      : null,
    outputRequirements: {
      commands: [...commandNames],
      schema: { command: "move", args: { zoneId: "factory-zone" }, reason: "short reason" },
    },
  };

  return JSON.stringify(payload, null, 2);
}

async function requestJson(url: string, init: RequestInit): Promise<unknown> {
  const response = await fetch(url, init);
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`AI request failed (${response.status}): ${text}`);
  }
  return (await response.json()) as unknown;
}

async function generateProviderText(options: AiOptions, context: DecisionContext): Promise<string> {
  const prompt = buildPrompt(context);
  const headers = defaultHeaders(options);

  if (options.provider === "ollama") {
    if (!options.model) {
      throw new Error("Ollama autopilot requires --model or AI_MODEL.");
    }
    const payload = await requestJson(`${options.baseUrl}/api/chat`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: options.model,
        stream: false,
        options: { temperature: options.temperature },
        messages: [
          { role: "system", content: options.systemPrompt },
          { role: "user", content: prompt },
        ],
      }),
    });
    return extractText(payload);
  }

  if (options.provider === "anthropic") {
    if (!options.model) {
      throw new Error("Anthropic autopilot requires --model or AI_MODEL.");
    }
    const payload = await requestJson(`${options.baseUrl}/v1/messages`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: options.model,
        max_tokens: 300,
        temperature: options.temperature,
        system: options.systemPrompt,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    return extractText(payload);
  }

  if (options.provider === "openai") {
    if (!options.model) {
      throw new Error("OpenAI autopilot requires --model or AI_MODEL.");
    }
    const payload = await requestJson(`${options.baseUrl}/v1/responses`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: options.model,
        instructions: options.systemPrompt,
        input: prompt,
        temperature: options.temperature,
      }),
    });
    return extractText(payload);
  }

  if (options.provider === "openai-compatible") {
    if (!options.model) {
      throw new Error("OpenAI-compatible autopilot requires --model or AI_MODEL.");
    }
    const payload = await requestJson(`${options.baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: options.model,
        temperature: options.temperature,
        messages: [
          { role: "system", content: options.systemPrompt },
          { role: "user", content: prompt },
        ],
      }),
    });
    return extractText(payload);
  }

  if (!options.requestUrl) {
    throw new Error("Generic autopilot requires --request-url or AI_REQUEST_URL.");
  }

  const payload = await requestJson(options.requestUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: options.model,
      temperature: options.temperature,
      system: options.systemPrompt,
      input: prompt,
      messages: [
        { role: "system", content: options.systemPrompt },
        { role: "user", content: prompt },
      ],
    }),
  });
  return extractText(payload);
}

function fallbackCommand(robotId: string): AgentCommand {
  return {
    id: randomUUID(),
    robotId,
    name: "wait",
  };
}

export async function runAutopilot(params: {
  client: AgentClient;
  options: AiOptions;
  getRobotId: () => string;
  getSnapshot: () => WorldSnapshot | null;
  onDecision?: (payload: { step: number; raw: string; command: AgentCommand; provider: AiProviderKind }) => void;
}): Promise<void> {
  const { client, options, getRobotId, getSnapshot, onDecision } = params;
  let snapshot = getSnapshot();
  if (!snapshot) {
    throw new Error("Autopilot requires an initial world snapshot before it can choose actions.");
  }

  let lastObservation: TickObservation | undefined;

  for (let step = 0; step < options.maxSteps; step += 1) {
    const robotId = getRobotId();
    const raw = await generateProviderText(options, {
      step,
      robotId,
      snapshot,
      lastObservation,
    });

    let command = fallbackCommand(robotId);
    try {
      command = parseModelCommand(robotId, raw);
    } catch {
      command = fallbackCommand(robotId);
    }

    onDecision?.({ step, raw, command, provider: options.provider });

    client.send({
      type: "command",
      command,
    });

    const observation = await client.waitFor("tick_observation", 30_000);
    lastObservation = observation.observation;
    snapshot = observation.observation.snapshot;

    if (observation.observation.episode.mode === "completed") {
      return;
    }
  }
}
