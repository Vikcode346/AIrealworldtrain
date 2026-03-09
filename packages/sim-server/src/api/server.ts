import { createServer } from "node:http";
import { randomUUID } from "node:crypto";

import type { ClientMessage, ServerMessage, SessionInfo } from "@training/contracts";
import { WebSocketServer, type WebSocket } from "ws";

import { SimulationEngine } from "../sim/engine.js";

interface RuntimeSession extends SessionInfo {
  socket: WebSocket;
}

export class SimulationServer {
  private readonly engine = new SimulationEngine();

  private readonly sessions = new Map<string, RuntimeSession>();

  private readonly server = createServer((request, response) => {
    if (request.url === "/health") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          ok: true,
          mode: this.engine.getMode(),
          tick: this.engine.getSnapshot().tick,
        }),
      );
      return;
    }

    response.writeHead(404);
    response.end();
  });

  private readonly wss = new WebSocketServer({ server: this.server });

  private interval?: NodeJS.Timeout;

  constructor() {
    this.wss.on("connection", (socket) => {
      let sessionId: string | undefined;

      socket.on("message", (payload) => {
        try {
          const message = JSON.parse(payload.toString()) as ClientMessage;
          sessionId = this.handleMessage(socket, message, sessionId);
        } catch (error) {
          this.send(socket, {
            type: "error",
            error: error instanceof Error ? error.message : "Failed to process request",
          });
        }
      });

      socket.on("close", () => {
        if (sessionId) {
          this.sessions.delete(sessionId);
        }
      });
    });
  }

  listen(port = 8787): void {
    this.server.listen(port, () => {
      // eslint-disable-next-line no-console
      console.log(`Simulation server listening on http://localhost:${port}`);
    });
  }

  private handleMessage(socket: WebSocket, message: ClientMessage, currentSessionId?: string): string {
    switch (message.type) {
      case "hello": {
        const sessionId = currentSessionId ?? randomUUID();
        const assignedRobotId =
          message.role === "agent" ? message.requestedRobotId ?? this.findAvailableRobotId() : undefined;
        const session: RuntimeSession = {
          sessionId,
          role: message.role,
          robotId: assignedRobotId,
          socket,
        };
        const sessionInfo: SessionInfo = {
          sessionId,
          role: message.role,
          robotId: assignedRobotId,
        };
        this.sessions.set(sessionId, session);
        this.send(socket, {
          type: "hello_ack",
          session: sessionInfo,
          availableScenarios: this.engine.listScenarios().map((scenario) => ({
            id: scenario.id,
            label: scenario.label,
            mode: scenario.mode,
            description: scenario.description,
          })),
        });
        this.sendCurrentSnapshot(socket);
        return sessionId;
      }
      case "join_scenario": {
        const snapshot = this.engine.loadScenario(message.scenarioId, message.mode, message.seed);
        this.broadcast({
          type: "world_snapshot",
          snapshot,
          latestEvents: this.engine.getRecentEvents(6),
        });
        return currentSessionId ?? "";
      }
      case "subscribe": {
        this.sendCurrentSnapshot(socket);
        return currentSessionId ?? "";
      }
      case "command": {
        if (!currentSessionId) {
          throw new Error("Session not initialized. Send hello first.");
        }
        const { observation, summary } = this.engine.handleCommand(currentSessionId, message.command);
        this.send(socket, { type: "tick_observation", observation });
        if (summary) {
          this.send(socket, { type: "episode_summary", summary });
        }
        this.broadcastCurrentSnapshot();
        return currentSessionId;
      }
      case "control": {
        const result = this.engine.control(message.action, message.stepCount);
        this.broadcast({
          type: "control_ack",
          mode: this.engine.getMode(),
          tick: result.snapshot.tick,
        });
        this.broadcastCurrentSnapshot();
        if (result.summary) {
          this.broadcast({ type: "episode_summary", summary: result.summary });
          this.stopInterval();
        }
        if (message.action === "run") {
          this.startInterval();
        } else if (message.action === "pause" || message.action === "reset") {
          this.stopInterval();
        }
        return currentSessionId ?? "";
      }
      case "ping": {
        this.send(socket, {
          type: "pong",
          sentAt: message.sentAt,
          receivedAt: Date.now(),
        });
        return currentSessionId ?? "";
      }
    }
  }

  private startInterval(): void {
    this.stopInterval();
    this.interval = setInterval(() => {
      const result = this.engine.control("step", 1);
      this.broadcastCurrentSnapshot();
      if (result.summary) {
        this.broadcast({ type: "episode_summary", summary: result.summary });
        this.stopInterval();
      }
    }, this.engine.autoTickMs);
  }

  private stopInterval(): void {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = undefined;
    }
  }

  private broadcastCurrentSnapshot(): void {
    this.broadcast({
      type: "world_snapshot",
      snapshot: this.engine.getSnapshot(),
      latestEvents: this.engine.getRecentEvents(8),
    });
  }

  private sendCurrentSnapshot(socket: WebSocket): void {
    this.send(socket, {
      type: "world_snapshot",
      snapshot: this.engine.getSnapshot(),
      latestEvents: this.engine.getRecentEvents(8),
    });
  }

  private findAvailableRobotId(): string | undefined {
    const inUse = new Set(
      [...this.sessions.values()]
        .filter((session) => session.role === "agent" && session.robotId)
        .map((session) => session.robotId),
    );

    return this.engine.getSnapshot().robots.find((robot) => !inUse.has(robot.id))?.id;
  }

  private broadcast(message: ServerMessage): void {
    for (const session of this.sessions.values()) {
      this.send(session.socket, message);
    }
  }

  private send(socket: WebSocket, message: ServerMessage): void {
    socket.send(JSON.stringify(message));
  }
}
