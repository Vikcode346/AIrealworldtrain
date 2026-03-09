export type ZoneKind = "warehouse" | "factory" | "inspection";
export type SessionRole = "agent" | "observer";
export type SimulationMode = "idle" | "running" | "paused" | "completed";
export type ScenarioMode = "curated" | "procedural";

export type AgentCommandName =
  | "status"
  | "sense"
  | "move"
  | "pickup"
  | "drop"
  | "dock"
  | "inspect"
  | "operate"
  | "handoff"
  | "wait"
  | "abort";

export interface Vector2 {
  x: number;
  y: number;
}

export interface ZoneDefinition {
  id: string;
  name: string;
  kind: ZoneKind;
  min: Vector2;
  max: Vector2;
  color: string;
}

export interface ItemState {
  id: string;
  label: string;
  zoneId: string;
  position: Vector2;
  destinationZoneId?: string;
  assignedRobotId?: string;
  status: "idle" | "carried" | "processed" | "flagged";
}

export interface MachineState {
  id: string;
  label: string;
  zoneId: string;
  position: Vector2;
  status: "idle" | "busy" | "faulted";
  currentJobId?: string;
}

export interface HazardState {
  id: string;
  zoneId: string;
  position: Vector2;
  radius: number;
  severity: "low" | "medium" | "high";
  label: string;
}

export interface RobotTask {
  id: string;
  kind: "transport" | "operate" | "inspect" | "dock" | "handoff";
  label: string;
  status: "queued" | "active" | "complete" | "failed";
  targetId?: string;
  zoneId: string;
  deadlineTick: number;
  assignedRobotId?: string;
}

export interface RobotState {
  id: string;
  name: string;
  role: "forklift" | "assembler" | "inspector";
  position: Vector2;
  velocity: Vector2;
  heading: number;
  battery: number;
  carryingItemId?: string;
  toolState: "idle" | "holding" | "operating" | "scanning";
  faultState: "nominal" | "warning" | "faulted";
  currentTaskId?: string;
  reservedZoneId?: string;
  sessionId?: string;
  score: number;
}

export interface RewardWeights {
  completeTask: number;
  safeTick: number;
  collisionPenalty: number;
  blockedPenalty: number;
  lowBatteryPenalty: number;
  deadlinePenalty: number;
  inspectionBonus: number;
  efficiencyBonus: number;
}

export interface ScenarioDefinition {
  id: string;
  label: string;
  mode: ScenarioMode;
  seed: number;
  durationTicks: number;
  description: string;
  zones: ZoneDefinition[];
  robotCount: number;
  tasks: RobotTask[];
  items: ItemState[];
  machines: MachineState[];
  hazards: HazardState[];
  rewardWeights: RewardWeights;
}

export interface SensorDetection {
  id: string;
  kind: "robot" | "item" | "machine" | "hazard" | "zone";
  distance: number;
  bearing: number;
  label: string;
  state?: string;
}

export interface RangeSample {
  angle: number;
  distance: number;
}

export interface SensorPacket {
  robotId: string;
  tick: number;
  detections: SensorDetection[];
  rangeScan: RangeSample[];
  battery: number;
  carryingItemId?: string;
  toolState: RobotState["toolState"];
  hazardLevel: number;
  currentZoneId?: string;
  currentTaskId?: string;
}

export interface CommandArgs {
  targetId?: string;
  zoneId?: string;
  itemId?: string;
  machineId?: string;
  robotId?: string;
}

export interface AgentCommand {
  id: string;
  robotId: string;
  name: AgentCommandName;
  args?: CommandArgs;
}

export interface CommandResult {
  accepted: boolean;
  message: string;
  consumedTick: boolean;
  warnings?: string[];
}

export interface RewardEvent {
  tick: number;
  robotId: string;
  delta: number;
  reason: string;
}

export interface EpisodeStatus {
  mode: SimulationMode;
  success: boolean;
  reason: string;
  tick: number;
  remainingTicks: number;
}

export interface WorldSnapshot {
  scenarioId: string;
  scenarioLabel: string;
  mode: SimulationMode;
  tick: number;
  timeMs: number;
  robots: RobotState[];
  tasks: RobotTask[];
  items: ItemState[];
  machines: MachineState[];
  hazards: HazardState[];
  zones: ZoneDefinition[];
  scoreTotal: number;
  seed: number;
}

export interface TickObservation {
  command: AgentCommand;
  result: CommandResult;
  reward: RewardEvent;
  sensor: SensorPacket;
  snapshot: WorldSnapshot;
  warnings: string[];
  episode: EpisodeStatus;
}

export interface EpisodeSummary {
  sessionId: string;
  scenarioId: string;
  scenarioLabel: string;
  success: boolean;
  finalTick: number;
  finalScore: number;
  reason: string;
  rewards: RewardEvent[];
  commandHistory: AgentCommand[];
}

export interface ReplayArtifact {
  savedAt: string;
  summary: EpisodeSummary;
  rewards: RewardEvent[];
  snapshot: WorldSnapshot;
  eventLog: string[];
  seed: number;
}

export interface SessionInfo {
  sessionId: string;
  role: SessionRole;
  robotId?: string;
}

export type ClientMessage =
  | {
      type: "hello";
      role: SessionRole;
      requestedRobotId?: string;
    }
  | {
      type: "join_scenario";
      scenarioId: string;
      mode?: ScenarioMode;
      seed?: number;
    }
  | {
      type: "command";
      command: AgentCommand;
    }
  | {
      type: "control";
      action: "run" | "pause" | "step" | "reset";
      stepCount?: number;
    }
  | {
      type: "subscribe";
    }
  | {
      type: "ping";
      sentAt: number;
    };

export type ServerMessage =
  | {
      type: "hello_ack";
      session: SessionInfo;
      availableScenarios: Pick<ScenarioDefinition, "id" | "label" | "mode" | "description">[];
    }
  | {
      type: "world_snapshot";
      snapshot: WorldSnapshot;
      latestEvents: string[];
    }
  | {
      type: "tick_observation";
      observation: TickObservation;
    }
  | {
      type: "episode_summary";
      summary: EpisodeSummary;
    }
  | {
      type: "log_event";
      event: string;
    }
  | {
      type: "control_ack";
      mode: SimulationMode;
      tick: number;
    }
  | {
      type: "pong";
      sentAt: number;
      receivedAt: number;
    }
  | {
      type: "error";
      error: string;
    };
