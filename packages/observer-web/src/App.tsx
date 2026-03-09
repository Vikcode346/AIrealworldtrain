import { useEffect, useMemo, useRef, useState } from "react";

import type {
  ClientMessage,
  EpisodeSummary,
  ServerMessage,
  WorldSnapshot,
} from "@training/contracts";

import { CampusScene } from "./components/CampusScene.js";

declare global {
  interface Window {
    render_game_to_text?: () => string;
    advanceTime?: (ms: number) => void;
  }
}

const DEFAULT_URL = (import.meta.env.VITE_SIM_URL as string | undefined) ?? "ws://localhost:8787";

const SUMMARY_LIMIT = 14;

function buildTextSummary(snapshot: WorldSnapshot | null, logs: string[]): string {
  if (!snapshot) {
    return JSON.stringify({ mode: "disconnected", note: "No simulation snapshot yet." });
  }

  return JSON.stringify(
    {
      mode: snapshot.mode,
      tick: snapshot.tick,
      coordinateSystem: "Top-down campus grid. Origin at top-left. +x is east, +y is south.",
      scenario: snapshot.scenarioLabel,
      scoreTotal: snapshot.scoreTotal,
      robots: snapshot.robots.map((robot) => ({
        id: robot.id,
        role: robot.role,
        x: Number(robot.position.x.toFixed(2)),
        y: Number(robot.position.y.toFixed(2)),
        battery: Number(robot.battery.toFixed(1)),
        taskId: robot.currentTaskId,
        carryingItemId: robot.carryingItemId ?? null,
        faultState: robot.faultState,
      })),
      tasks: snapshot.tasks.map((task) => ({
        id: task.id,
        kind: task.kind,
        status: task.status,
        assignedRobotId: task.assignedRobotId ?? null,
        deadlineTick: task.deadlineTick,
      })),
      hazards: snapshot.hazards.map((hazard) => ({
        id: hazard.id,
        label: hazard.label,
        zoneId: hazard.zoneId,
        severity: hazard.severity,
      })),
      latestLogs: logs.slice(0, 5),
    },
    null,
    2,
  );
}

export function App() {
  const socketRef = useRef<WebSocket | null>(null);
  const [connectionState, setConnectionState] = useState<"connecting" | "open" | "closed">("connecting");
  const [snapshot, setSnapshot] = useState<WorldSnapshot | null>(null);
  const [latestEvents, setLatestEvents] = useState<string[]>([]);
  const [summary, setSummary] = useState<EpisodeSummary | null>(null);
  const [url, setUrl] = useState(DEFAULT_URL);
  const [draftUrl, setDraftUrl] = useState(DEFAULT_URL);
  const [connectionKey, setConnectionKey] = useState(0);

  const sortedRobots = useMemo(
    () => [...(snapshot?.robots ?? [])].sort((left, right) => left.id.localeCompare(right.id)),
    [snapshot],
  );

  const send = (payload: ClientMessage) => {
    socketRef.current?.send(JSON.stringify(payload));
  };

  useEffect(() => {
    setConnectionState("connecting");
    const socket = new WebSocket(url);
    socketRef.current = socket;

    socket.addEventListener("open", () => {
      setConnectionState("open");
      setLatestEvents((previous) => [`[observer] connected to ${url}`, ...previous].slice(0, SUMMARY_LIMIT));
      send({ type: "hello", role: "observer" });
      send({ type: "subscribe" });
    });

    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data)) as ServerMessage;

      if (message.type === "world_snapshot") {
        setSnapshot(message.snapshot);
        setLatestEvents((previous) => [...message.latestEvents.slice().reverse(), ...previous].slice(0, SUMMARY_LIMIT));
      }

      if (message.type === "log_event") {
        setLatestEvents((previous) => [message.event, ...previous].slice(0, SUMMARY_LIMIT));
      }

      if (message.type === "control_ack") {
        setLatestEvents((previous) => [`[control] ${message.mode} at tick ${message.tick}`, ...previous].slice(0, SUMMARY_LIMIT));
      }

      if (message.type === "episode_summary") {
        setSummary(message.summary);
        setLatestEvents((previous) => [`[episode] ${message.summary.reason}`, ...previous].slice(0, SUMMARY_LIMIT));
      }

      if (message.type === "error") {
        setLatestEvents((previous) => [`[error] ${message.error}`, ...previous].slice(0, SUMMARY_LIMIT));
      }
    });

    socket.addEventListener("close", () => {
      setConnectionState("closed");
      setLatestEvents((previous) => [`[observer] disconnected from ${url}`, ...previous].slice(0, SUMMARY_LIMIT));
    });

    return () => {
      socket.close();
    };
  }, [url, connectionKey]);

  useEffect(() => {
    window.render_game_to_text = () => buildTextSummary(snapshot, latestEvents);
    window.advanceTime = (ms: number) => {
      const stepCount = Math.max(1, Math.round(ms / 350));
      send({ type: "control", action: "step", stepCount });
    };

    return () => {
      window.render_game_to_text = undefined;
      window.advanceTime = undefined;
    };
  }, [snapshot, latestEvents]);

  return (
    <main className="app-shell">
      <section className="hero-strip">
        <div>
          <p className="eyebrow">Observer Console</p>
          <h1>Industrial Robotics Training Campus</h1>
          <p className="lede">
            Live 3D oversight for multi-agent warehouse, factory, and inspection runs. Humans observe the robots, their
            tasks, and the reward trace without taking over the mission.
          </p>
        </div>
        <div className="connection-card">
          <label>
            Simulation WebSocket
            <input value={draftUrl} onChange={(event) => setDraftUrl(event.target.value)} />
          </label>
          <button
            type="button"
            onClick={() => {
              setUrl(draftUrl);
              setConnectionKey((value) => value + 1);
            }}
          >
            Connect
          </button>
          <div className={`pill pill-${connectionState}`}>{connectionState}</div>
        </div>
      </section>

      <section className="board-layout">
        <div className="stage-panel">
          <div className="panel-header">
            <div>
              <p className="panel-label">3D Campus</p>
              <h2>{snapshot?.scenarioLabel ?? "Waiting for scenario"}</h2>
            </div>
            <div className="control-row">
              <button type="button" onClick={() => send({ type: "control", action: "run" })}>
                Run
              </button>
              <button type="button" onClick={() => send({ type: "control", action: "pause" })}>
                Pause
              </button>
              <button type="button" onClick={() => send({ type: "control", action: "step", stepCount: 1 })}>
                Step
              </button>
              <button type="button" onClick={() => send({ type: "control", action: "reset" })}>
                Reset
              </button>
            </div>
          </div>
          <div className="canvas-shell">
            <CampusScene snapshot={snapshot} />
          </div>
        </div>

        <aside className="sidebar">
          <section className="info-card">
            <p className="panel-label">Telemetry</p>
            <div className="metric-grid">
              <article>
                <span>Tick</span>
                <strong>{snapshot?.tick ?? 0}</strong>
              </article>
              <article>
                <span>Mode</span>
                <strong>{snapshot?.mode ?? "idle"}</strong>
              </article>
              <article>
                <span>Robots</span>
                <strong>{snapshot?.robots.length ?? 0}</strong>
              </article>
              <article>
                <span>Score</span>
                <strong>{snapshot?.scoreTotal.toFixed(1) ?? "0.0"}</strong>
              </article>
            </div>
          </section>

          <section className="info-card">
            <p className="panel-label">Robots</p>
            <div className="robot-list">
              {sortedRobots.map((robot) => (
                <article key={robot.id} className="robot-card">
                  <div>
                    <strong>{robot.name}</strong>
                    <span>{robot.role}</span>
                  </div>
                  <div>
                    <span>Battery {robot.battery.toFixed(0)}%</span>
                    <span>{robot.currentTaskId ?? "idle"}</span>
                  </div>
                </article>
              ))}
            </div>
          </section>

          <section className="info-card">
            <p className="panel-label">Tasks</p>
            <div className="task-list">
              {snapshot?.tasks.map((task) => (
                <article key={task.id} className={`task-card task-${task.status}`}>
                  <strong>{task.label}</strong>
                  <span>
                    {task.kind} / {task.status}
                  </span>
                  <span>
                    {task.assignedRobotId ?? "unassigned"} / deadline {task.deadlineTick}
                  </span>
                </article>
              )) ?? <p className="empty-copy">No active scenario yet.</p>}
            </div>
          </section>

          <section className="info-card log-card">
            <p className="panel-label">Live Log</p>
            <div className="log-stream">
              {latestEvents.length > 0 ? latestEvents.map((event, index) => <p key={`${event}-${index}`}>{event}</p>) : <p>No events yet.</p>}
            </div>
          </section>

          {summary ? (
            <section className="info-card summary-card">
              <p className="panel-label">Episode Summary</p>
              <strong>{summary.success ? "Success" : "Ended"}</strong>
              <span>{summary.reason}</span>
              <span>Final score {summary.finalScore.toFixed(1)}</span>
            </section>
          ) : null}
        </aside>
      </section>
    </main>
  );
}
