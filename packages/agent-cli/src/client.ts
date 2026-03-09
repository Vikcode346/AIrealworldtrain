import { EventEmitter } from "node:events";
import WebSocket from "ws";
import type { ClientMessage, ServerMessage } from "@training/contracts";

export interface AgentClientEvents {
  message: [ServerMessage];
  error: [Error];
  close: [];
}

export class AgentClient extends EventEmitter {
  private socket?: WebSocket;

  async connect(url: string) {
    await new Promise<void>((resolve, reject) => {
      const socket = new WebSocket(url);
      this.socket = socket;

      socket.once("open", () => resolve());
      socket.once("error", (error) => reject(error));
      socket.on("message", (raw) => {
        try {
          const payload = JSON.parse(String(raw)) as ServerMessage;
          this.emit("message", payload);
        } catch (error) {
          this.emit("error", error instanceof Error ? error : new Error("Invalid server payload."));
        }
      });
      socket.on("error", (error) => {
        this.emit("error", error instanceof Error ? error : new Error("WebSocket error."));
      });
      socket.on("close", () => {
        this.emit("close");
      });
    });
  }

  send(message: ClientMessage) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      throw new Error("Socket is not connected.");
    }
    this.socket.send(JSON.stringify(message));
  }

  close() {
    this.socket?.close();
  }

  waitFor<T extends ServerMessage["type"]>(type: T, timeoutMs = 5_000) {
    return new Promise<Extract<ServerMessage, { type: T }>>((resolve, reject) => {
      const timeout = setTimeout(() => {
        cleanup();
        reject(new Error(`Timed out waiting for '${type}'.`));
      }, timeoutMs);

      const onMessage = (message: ServerMessage) => {
        if (message.type === type) {
          cleanup();
          resolve(message as Extract<ServerMessage, { type: T }>);
        }
        if (message.type === "error") {
          cleanup();
          reject(new Error(message.error));
        }
      };

      const onError = (error: Error) => {
        cleanup();
        reject(error);
      };

      const cleanup = () => {
        clearTimeout(timeout);
        this.off("message", onMessage);
        this.off("error", onError);
      };

      this.on("message", onMessage);
      this.on("error", onError);
    });
  }
}
