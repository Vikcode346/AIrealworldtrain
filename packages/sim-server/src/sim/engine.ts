import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import type {
  AgentCommand,
  CommandArgs,
  CommandResult,
  EpisodeStatus,
  EpisodeSummary,
  HazardState,
  ItemState,
  MachineState,
  RewardEvent,
  RobotState,
  RobotTask,
  ScenarioDefinition,
  ScenarioMode,
  SensorDetection,
  SensorPacket,
  SimulationMode,
  TickObservation,
  Vector2,
  WorldSnapshot,
  ZoneDefinition,
} from "@training/contracts";

import { instantiateScenario, listScenarioCatalog } from "../scenarios/catalog.js";

interface CommandOutcome {
  result: CommandResult;
  rewardDelta: number;
  rewardReason: string;
  warnings: string[];
}

interface StepResult {
  snapshot: WorldSnapshot;
  events: string[];
  summary?: EpisodeSummary;
}

const ROBOT_SPEED = 1.8;
const HOLD_DISTANCE = 1.6;
const AUTO_TICK_MS = 350;

function distance(a: Vector2, b: Vector2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function moveTowards(current: Vector2, target: Vector2, maxStep: number): Vector2 {
  const dx = target.x - current.x;
  const dy = target.y - current.y;
  const len = Math.hypot(dx, dy);
  if (len === 0 || len <= maxStep) {
    return { x: target.x, y: target.y };
  }

  return {
    x: current.x + (dx / len) * maxStep,
    y: current.y + (dy / len) * maxStep,
  };
}

function zoneCenter(zone: ZoneDefinition): Vector2 {
  return {
    x: (zone.min.x + zone.max.x) / 2,
    y: (zone.min.y + zone.max.y) / 2,
  };
}

function cloneTasks(tasks: RobotTask[]): RobotTask[] {
  return tasks.map((task) => ({ ...task }));
}

export class SimulationEngine {
  private currentScenario: ScenarioDefinition;

  private snapshot: WorldSnapshot;

  private mode: SimulationMode = "paused";

  private readonly rewardHistory: RewardEvent[] = [];

  private readonly commandHistory: AgentCommand[] = [];

  private readonly eventLog: string[] = [];

  private readonly navigationTargets = new Map<string, Vector2>();

  private readonly inspectedTargets = new Set<string>();

  constructor(scenarioId = "campus-mixed-ops", mode: ScenarioMode = "curated", seed = 101) {
    this.currentScenario = instantiateScenario(scenarioId, mode, seed);
    this.snapshot = this.createSnapshot(this.currentScenario);
    this.pushEvent(`Loaded scenario ${this.currentScenario.label} with seed ${seed}.`);
  }

  get autoTickMs(): number {
    return AUTO_TICK_MS;
  }

  listScenarios(): ScenarioDefinition[] {
    return listScenarioCatalog();
  }

  getSnapshot(): WorldSnapshot {
    return structuredClone(this.snapshot);
  }

  getRecentEvents(limit = 10): string[] {
    return this.eventLog.slice(-limit);
  }

  getMode(): SimulationMode {
    return this.mode;
  }

  loadScenario(scenarioId: string, scenarioMode: ScenarioMode = "curated", seed = 101): WorldSnapshot {
    this.currentScenario = instantiateScenario(scenarioId, scenarioMode, seed);
    this.mode = "paused";
    this.snapshot = this.createSnapshot(this.currentScenario);
    this.rewardHistory.length = 0;
    this.commandHistory.length = 0;
    this.eventLog.length = 0;
    this.navigationTargets.clear();
    this.inspectedTargets.clear();
    this.pushEvent(`Scenario joined: ${this.currentScenario.label}.`);
    return this.getSnapshot();
  }

  control(action: "run" | "pause" | "step" | "reset", stepCount = 1): StepResult {
    if (action === "pause") {
      this.mode = "paused";
      this.pushEvent("Simulation paused.");
      return { snapshot: this.getSnapshot(), events: this.getRecentEvents(3) };
    }

    if (action === "run") {
      this.mode = "running";
      this.pushEvent("Simulation running.");
      return { snapshot: this.getSnapshot(), events: this.getRecentEvents(3) };
    }

    if (action === "reset") {
      const snapshot = this.loadScenario(this.currentScenario.id, this.currentScenario.mode, this.currentScenario.seed);
      this.pushEvent("Scenario reset.");
      return { snapshot, events: this.getRecentEvents(4) };
    }

    let summary: EpisodeSummary | undefined;
    for (let index = 0; index < stepCount; index += 1) {
      summary = this.stepWithoutCommand();
    }

    return {
      snapshot: this.getSnapshot(),
      events: this.getRecentEvents(4),
      summary,
    };
  }

  handleCommand(sessionId: string, command: AgentCommand): { observation: TickObservation; summary?: EpisodeSummary } {
    this.commandHistory.push(command);
    const robot = this.findRobot(command.robotId);
    const commandOutcome = this.applyCommand(robot, command);
    const reward = this.stepWithCommand(command.robotId, commandOutcome.rewardDelta, commandOutcome.rewardReason, commandOutcome.warnings);
    const sensor = this.buildSensorPacket(robot.id);
    const episode = this.buildEpisodeStatus();
    const observation: TickObservation = {
      command,
      result: commandOutcome.result,
      reward,
      sensor,
      snapshot: this.getSnapshot(),
      warnings: commandOutcome.warnings,
      episode,
    };
    const summary = episode.mode === "completed" ? this.persistEpisode(sessionId, command.robotId) : undefined;
    return { observation, summary };
  }

  buildEpisodeSummary(sessionId: string, robotId?: string): EpisodeSummary {
    const rewards = this.rewardHistory.filter((reward) => (robotId ? reward.robotId === robotId : true));
    const commands = this.commandHistory.filter((command) => (robotId ? command.robotId === robotId : true));
    const finalScore = robotId
      ? this.findRobot(robotId).score
      : this.snapshot.robots.reduce((total, robot) => total + robot.score, 0);

    return {
      sessionId,
      scenarioId: this.snapshot.scenarioId,
      scenarioLabel: this.snapshot.scenarioLabel,
      success: this.snapshot.tasks.every((task) => task.status === "complete"),
      finalTick: this.snapshot.tick,
      finalScore,
      reason: this.buildEpisodeStatus().reason,
      rewards,
      commandHistory: commands,
    };
  }

  private createSnapshot(scenario: ScenarioDefinition): WorldSnapshot {
    const warehouseCenter = zoneCenter(scenario.zones.find((zone) => zone.id === "warehouse-zone") ?? scenario.zones[0]);
    const robots: RobotState[] = Array.from({ length: scenario.robotCount }, (_, index) => ({
      id: `robot-${index + 1}`,
      name: `Robot ${index + 1}`,
      role: index === 0 ? "forklift" : index === 1 ? "assembler" : "inspector",
      position: { x: warehouseCenter.x + index * 2.2, y: warehouseCenter.y + 3 },
      velocity: { x: 0, y: 0 },
      heading: 0,
      battery: 100,
      toolState: "idle",
      faultState: "nominal",
      score: 0,
    }));

    return {
      scenarioId: scenario.id,
      scenarioLabel: scenario.label,
      mode: this.mode,
      tick: 0,
      timeMs: 0,
      robots,
      tasks: cloneTasks(scenario.tasks),
      items: structuredClone(scenario.items),
      machines: structuredClone(scenario.machines),
      hazards: structuredClone(scenario.hazards),
      zones: structuredClone(scenario.zones),
      scoreTotal: 0,
      seed: scenario.seed,
    };
  }

  private findRobot(robotId: string): RobotState {
    const robot = this.snapshot.robots.find((entry) => entry.id === robotId);
    if (!robot) {
      throw new Error(`Unknown robot ${robotId}`);
    }
    return robot;
  }

  private stepWithoutCommand(): EpisodeSummary | undefined {
    const idleReward = this.tick(undefined, 0, "step", []);
    const episode = this.buildEpisodeStatus();
    if (episode.mode === "completed") {
      return this.persistEpisode("observer");
    }
    this.pushEvent(`Stepped simulation to tick ${idleReward.tick}.`);
    return undefined;
  }

  private stepWithCommand(robotId: string, rewardDelta: number, rewardReason: string, warnings: string[]): RewardEvent {
    return this.tick(robotId, rewardDelta, rewardReason, warnings);
  }

  private tick(robotId: string | undefined, baseRewardDelta: number, rewardReason: string, warnings: string[]): RewardEvent {
    this.snapshot.tick += 1;
    this.snapshot.timeMs = this.snapshot.tick * AUTO_TICK_MS;

    this.advanceRobots();
    this.updateMachines();
    this.resolvePassiveHazards();
    this.resolveTaskState();

    const assignedRobot = robotId ? this.findRobot(robotId) : this.snapshot.robots[0];
    const deadlinePenalty = this.applyDeadlinePenalties(assignedRobot.id);
    const delta = baseRewardDelta + deadlinePenalty + this.currentScenario.rewardWeights.safeTick;

    assignedRobot.score = clamp(assignedRobot.score + delta, -500, 5000);
    const reward: RewardEvent = {
      tick: this.snapshot.tick,
      robotId: assignedRobot.id,
      delta,
      reason: rewardReason,
    };

    this.rewardHistory.push(reward);
    this.snapshot.scoreTotal = this.snapshot.robots.reduce((total, robot) => total + robot.score, 0);
    this.snapshot.mode = this.buildEpisodeStatus().mode;

    if (warnings.length > 0) {
      this.pushEvent(`Warnings for ${assignedRobot.id}: ${warnings.join("; ")}`);
    }

    return reward;
  }

  private applyCommand(robot: RobotState, command: AgentCommand): CommandOutcome {
    const warnings: string[] = [];
    let rewardDelta = 0;
    let rewardReason: string = command.name;
    const result: CommandResult = {
      accepted: true,
      message: "ok",
      consumedTick: true,
    };

    switch (command.name) {
      case "status": {
        result.message = `${robot.name} standing by`;
        break;
      }
      case "sense": {
        result.message = `${robot.name} refreshed sensors`;
        break;
      }
      case "move": {
        const target = this.resolveTargetPosition(command.args);
        if (!target) {
          result.accepted = false;
          result.message = "Target not found";
          rewardDelta += this.currentScenario.rewardWeights.blockedPenalty;
          break;
        }
        this.navigationTargets.set(robot.id, target);
        result.message = `Navigating to ${target.x.toFixed(1)},${target.y.toFixed(1)}`;
        break;
      }
      case "pickup": {
        const item = this.findItem(command.args?.itemId ?? command.args?.targetId);
        if (!item) {
          result.accepted = false;
          result.message = "Item not found";
          rewardDelta += this.currentScenario.rewardWeights.blockedPenalty;
          break;
        }
        if (distance(robot.position, item.position) > HOLD_DISTANCE || item.status !== "idle") {
          result.accepted = false;
          result.message = "Item unavailable or out of range";
          warnings.push("Move closer to the item before pickup.");
          rewardDelta += this.currentScenario.rewardWeights.blockedPenalty;
          break;
        }
        item.status = "carried";
        item.assignedRobotId = robot.id;
        robot.carryingItemId = item.id;
        robot.toolState = "holding";
        result.message = `Picked up ${item.label}`;
        this.pushEvent(`${robot.name} picked up ${item.label}.`);
        break;
      }
      case "drop": {
        if (!robot.carryingItemId) {
          result.accepted = false;
          result.message = "Robot is not carrying an item";
          rewardDelta += this.currentScenario.rewardWeights.blockedPenalty;
          break;
        }
        const item = this.findItem(robot.carryingItemId);
        if (!item) {
          result.accepted = false;
          result.message = "Carried item not found";
          break;
        }
        item.status = item.destinationZoneId && this.getZoneForPosition(robot.position)?.id === item.destinationZoneId ? "processed" : "idle";
        item.zoneId = this.getZoneForPosition(robot.position)?.id ?? item.zoneId;
        item.position = { ...robot.position };
        item.assignedRobotId = undefined;
        robot.carryingItemId = undefined;
        robot.toolState = "idle";
        rewardDelta += item.status === "processed" ? this.currentScenario.rewardWeights.completeTask : 0;
        rewardReason = item.status === "processed" ? "delivered item" : rewardReason;
        result.message = `Dropped ${item.label}`;
        this.pushEvent(`${robot.name} dropped ${item.label} in ${item.zoneId}.`);
        break;
      }
      case "dock": {
        const dockZone = this.snapshot.zones.find((zone) => zone.kind === "warehouse");
        if (!dockZone) {
          result.accepted = false;
          result.message = "Dock zone unavailable";
          break;
        }
        const dockTarget = { x: dockZone.min.x + 2, y: dockZone.max.y - 2 };
        this.navigationTargets.set(robot.id, dockTarget);
        if (distance(robot.position, dockTarget) <= HOLD_DISTANCE) {
          robot.battery = 100;
          rewardDelta += this.currentScenario.rewardWeights.efficiencyBonus;
          rewardReason = "recharged";
          result.message = `${robot.name} recharged`;
        } else {
          result.message = `Routing ${robot.name} to dock`;
        }
        break;
      }
      case "inspect": {
        const target = this.findHazard(command.args?.targetId) ?? this.findNearestHazard(robot.position, command.args?.zoneId);
        if (!target || distance(robot.position, target.position) > 4.5) {
          result.accepted = false;
          result.message = "Inspection target out of range";
          rewardDelta += this.currentScenario.rewardWeights.blockedPenalty;
          break;
        }
        this.inspectedTargets.add(target.id);
        robot.toolState = "scanning";
        rewardDelta += this.currentScenario.rewardWeights.inspectionBonus;
        rewardReason = `inspected ${target.label}`;
        result.message = `Inspection recorded for ${target.label}`;
        this.pushEvent(`${robot.name} inspected ${target.label}.`);
        break;
      }
      case "operate": {
        const machine = this.findMachine(command.args?.machineId ?? command.args?.targetId);
        if (!machine || distance(robot.position, machine.position) > 3) {
          result.accepted = false;
          result.message = "Machine out of range";
          rewardDelta += this.currentScenario.rewardWeights.blockedPenalty;
          break;
        }
        machine.status = "busy";
        machine.currentJobId = robot.currentTaskId;
        robot.toolState = "operating";
        rewardDelta += this.currentScenario.rewardWeights.completeTask;
        rewardReason = `operated ${machine.label}`;
        result.message = `Started cycle on ${machine.label}`;
        this.pushEvent(`${robot.name} operated ${machine.label}.`);
        break;
      }
      case "handoff": {
        const targetRobotId = command.args?.robotId ?? command.args?.targetId;
        const peer = targetRobotId ? this.snapshot.robots.find((entry) => entry.id === targetRobotId) : undefined;
        if (!peer || !robot.carryingItemId || distance(robot.position, peer.position) > HOLD_DISTANCE) {
          result.accepted = false;
          result.message = "Handoff unavailable";
          rewardDelta += this.currentScenario.rewardWeights.blockedPenalty;
          break;
        }
        peer.carryingItemId = robot.carryingItemId;
        peer.toolState = "holding";
        robot.carryingItemId = undefined;
        robot.toolState = "idle";
        rewardDelta += this.currentScenario.rewardWeights.efficiencyBonus;
        rewardReason = "successful handoff";
        result.message = `Transferred load to ${peer.name}`;
        this.pushEvent(`${robot.name} handed off cargo to ${peer.name}.`);
        break;
      }
      case "wait": {
        result.message = `${robot.name} holding position`;
        break;
      }
      case "abort": {
        this.navigationTargets.delete(robot.id);
        robot.currentTaskId = undefined;
        robot.toolState = "idle";
        result.message = `${robot.name} aborted the current plan`;
        break;
      }
      default: {
        result.accepted = false;
        result.message = "Unknown command";
      }
    }

    return { result, rewardDelta, rewardReason, warnings };
  }

  private resolveTargetPosition(args?: CommandArgs): Vector2 | undefined {
    if (args?.zoneId) {
      const zone = this.snapshot.zones.find((entry) => entry.id === args.zoneId);
      return zone ? zoneCenter(zone) : undefined;
    }
    if (args?.itemId || args?.targetId) {
      const item = this.findItem(args.itemId ?? args.targetId);
      if (item) {
        return item.position;
      }
    }
    if (args?.machineId || args?.targetId) {
      const machine = this.findMachine(args.machineId ?? args.targetId);
      if (machine) {
        return machine.position;
      }
    }
    if (args?.robotId || args?.targetId) {
      const robot = this.snapshot.robots.find((entry) => entry.id === (args.robotId ?? args.targetId));
      if (robot) {
        return robot.position;
      }
    }
    return undefined;
  }

  private advanceRobots(): void {
    for (const robot of this.snapshot.robots) {
      const target = this.navigationTargets.get(robot.id);
      const previous = { ...robot.position };
      if (target) {
        const next = moveTowards(robot.position, target, ROBOT_SPEED);
        robot.velocity = { x: next.x - robot.position.x, y: next.y - robot.position.y };
        robot.position = next;
        robot.heading = Math.atan2(robot.velocity.y, robot.velocity.x);
        if (distance(robot.position, target) <= 0.25) {
          this.navigationTargets.delete(robot.id);
          this.pushEvent(`${robot.name} reached destination.`);
        }
      } else {
        robot.velocity = { x: 0, y: 0 };
      }

      robot.battery = clamp(robot.battery - (distance(previous, robot.position) > 0 ? 0.7 : 0.2), 0, 100);
      if (robot.battery < 15) {
        robot.faultState = "warning";
      } else if (robot.faultState !== "faulted") {
        robot.faultState = "nominal";
      }

      if (robot.carryingItemId) {
        const item = this.findItem(robot.carryingItemId);
        if (item) {
          item.position = { ...robot.position };
        }
      }
    }
  }

  private updateMachines(): void {
    for (const machine of this.snapshot.machines) {
      if (machine.status === "busy" && this.snapshot.tick % 4 === 0) {
        machine.status = "idle";
        machine.currentJobId = undefined;
      }
    }
  }

  private resolvePassiveHazards(): void {
    for (const robot of this.snapshot.robots) {
      for (const hazard of this.snapshot.hazards) {
        if (distance(robot.position, hazard.position) <= hazard.radius) {
          robot.score += this.currentScenario.rewardWeights.collisionPenalty / 3;
          robot.faultState = "warning";
          this.pushEvent(`${robot.name} entered hazard zone ${hazard.label}.`);
        }
      }
    }

    for (let index = 0; index < this.snapshot.robots.length; index += 1) {
      for (let compare = index + 1; compare < this.snapshot.robots.length; compare += 1) {
        const first = this.snapshot.robots[index];
        const second = this.snapshot.robots[compare];
        if (distance(first.position, second.position) < 1.2) {
          first.score += this.currentScenario.rewardWeights.collisionPenalty;
          second.score += this.currentScenario.rewardWeights.collisionPenalty;
          this.pushEvent(`Collision risk between ${first.name} and ${second.name}.`);
        }
      }
    }
  }

  private resolveTaskState(): void {
    for (const task of this.snapshot.tasks) {
      if (task.status === "complete" || task.status === "failed") {
        continue;
      }

      if (task.assignedRobotId) {
        const robot = this.findRobot(task.assignedRobotId);
        robot.currentTaskId = task.id;
      }

      switch (task.kind) {
        case "transport": {
          const item = this.findItem(task.targetId);
          if (item?.status === "processed") {
            task.status = "complete";
            this.pushEvent(`Task complete: ${task.label}.`);
          } else if (task.status === "queued") {
            task.status = "active";
          }
          break;
        }
        case "operate": {
          const machine = this.findMachine(task.targetId);
          if (machine?.status === "busy") {
            task.status = "complete";
            this.pushEvent(`Task complete: ${task.label}.`);
          } else if (task.status === "queued") {
            task.status = "active";
          }
          break;
        }
        case "inspect": {
          if (task.targetId && this.inspectedTargets.has(task.targetId)) {
            task.status = "complete";
            this.pushEvent(`Task complete: ${task.label}.`);
          } else if (task.status === "queued") {
            task.status = "active";
          }
          break;
        }
        case "dock": {
          const robot = task.assignedRobotId ? this.findRobot(task.assignedRobotId) : undefined;
          if (robot && robot.battery >= 95) {
            task.status = "complete";
          }
          break;
        }
        case "handoff": {
          if (task.status === "queued") {
            task.status = "active";
          }
          break;
        }
      }
    }
  }

  private applyDeadlinePenalties(robotId: string): number {
    let penalty = 0;
    for (const task of this.snapshot.tasks) {
      if (task.status !== "complete" && task.status !== "failed" && this.snapshot.tick > task.deadlineTick) {
        task.status = "failed";
        penalty += this.currentScenario.rewardWeights.deadlinePenalty;
        this.pushEvent(`Deadline missed: ${task.label}.`);
      }
    }

    const robot = this.findRobot(robotId);
    if (robot.battery <= 10) {
      penalty += this.currentScenario.rewardWeights.lowBatteryPenalty;
    }

    return penalty;
  }

  private buildSensorPacket(robotId: string): SensorPacket {
    const robot = this.findRobot(robotId);
    const detections: SensorDetection[] = [];
    const currentZone = this.getZoneForPosition(robot.position);

    for (const item of this.snapshot.items) {
      detections.push({
        id: item.id,
        kind: "item",
        distance: Number(distance(robot.position, item.position).toFixed(2)),
        bearing: Number(Math.atan2(item.position.y - robot.position.y, item.position.x - robot.position.x).toFixed(2)),
        label: item.label,
        state: item.status,
      });
    }

    for (const machine of this.snapshot.machines) {
      detections.push({
        id: machine.id,
        kind: "machine",
        distance: Number(distance(robot.position, machine.position).toFixed(2)),
        bearing: Number(Math.atan2(machine.position.y - robot.position.y, machine.position.x - robot.position.x).toFixed(2)),
        label: machine.label,
        state: machine.status,
      });
    }

    for (const hazard of this.snapshot.hazards) {
      detections.push({
        id: hazard.id,
        kind: "hazard",
        distance: Number(distance(robot.position, hazard.position).toFixed(2)),
        bearing: Number(Math.atan2(hazard.position.y - robot.position.y, hazard.position.x - robot.position.x).toFixed(2)),
        label: hazard.label,
        state: hazard.severity,
      });
    }

    const rangeScan = Array.from({ length: 8 }, (_, index) => ({
      angle: Number((index * (Math.PI / 4)).toFixed(2)),
      distance: Number((4 + ((robot.id.charCodeAt(robot.id.length - 1) + this.snapshot.tick + index) % 8)).toFixed(2)),
    }));

    return {
      robotId,
      tick: this.snapshot.tick,
      detections: detections.slice(0, 12),
      rangeScan,
      battery: robot.battery,
      carryingItemId: robot.carryingItemId,
      toolState: robot.toolState,
      hazardLevel: this.snapshot.hazards.filter((hazard) => distance(robot.position, hazard.position) <= hazard.radius + 2).length,
      currentZoneId: currentZone?.id,
      currentTaskId: robot.currentTaskId,
    };
  }

  private buildEpisodeStatus(): EpisodeStatus {
    const completed = this.snapshot.tasks.every((task) => task.status === "complete");
    const failed = this.snapshot.tasks.some((task) => task.status === "failed");
    const timedOut = this.snapshot.tick >= this.currentScenario.durationTicks;
    const mode = completed || failed || timedOut ? "completed" : this.mode === "running" ? "running" : "paused";

    return {
      mode,
      success: completed && !failed,
      reason: completed ? "All tasks complete" : failed ? "At least one task failed" : timedOut ? "Scenario timed out" : "Scenario in progress",
      tick: this.snapshot.tick,
      remainingTicks: Math.max(this.currentScenario.durationTicks - this.snapshot.tick, 0),
    };
  }

  private persistEpisode(sessionId: string, robotId?: string): EpisodeSummary {
    this.mode = "completed";
    const summary = this.buildEpisodeSummary(sessionId, robotId);
    const runsDir = path.resolve(process.cwd(), "../../runs");
    mkdirSync(runsDir, { recursive: true });

    const fileName = `${this.snapshot.scenarioId}-${this.snapshot.tick}-${Date.now()}.json`;
    writeFileSync(
      path.join(runsDir, fileName),
      JSON.stringify(
        {
          savedAt: new Date().toISOString(),
          summary,
          rewards: this.rewardHistory,
          snapshot: this.snapshot,
          eventLog: this.eventLog,
          seed: this.snapshot.seed,
        },
        null,
        2,
      ),
      "utf8",
    );
    this.pushEvent(`Saved replay artifact ${fileName}.`);
    return summary;
  }

  private pushEvent(event: string): void {
    this.eventLog.push(`[tick ${this.snapshot.tick}] ${event}`);
    if (this.eventLog.length > 120) {
      this.eventLog.splice(0, this.eventLog.length - 120);
    }
  }

  private findItem(itemId?: string): ItemState | undefined {
    if (!itemId) {
      return undefined;
    }
    return this.snapshot.items.find((item) => item.id === itemId);
  }

  private findMachine(machineId?: string): MachineState | undefined {
    if (!machineId) {
      return undefined;
    }
    return this.snapshot.machines.find((machine) => machine.id === machineId);
  }

  private findHazard(hazardId?: string): HazardState | undefined {
    if (!hazardId) {
      return undefined;
    }
    return this.snapshot.hazards.find((hazard) => hazard.id === hazardId);
  }

  private findNearestHazard(position: Vector2, zoneId?: string): HazardState | undefined {
    const hazards = zoneId ? this.snapshot.hazards.filter((hazard) => hazard.zoneId === zoneId) : this.snapshot.hazards;
    return [...hazards].sort((left, right) => distance(position, left.position) - distance(position, right.position))[0];
  }

  private getZoneForPosition(position: Vector2): ZoneDefinition | undefined {
    return this.snapshot.zones.find(
      (zone) =>
        position.x >= zone.min.x &&
        position.x <= zone.max.x &&
        position.y >= zone.min.y &&
        position.y <= zone.max.y,
    );
  }
}
