import type {
  HazardState,
  ItemState,
  MachineState,
  RewardWeights,
  RobotTask,
  ScenarioDefinition,
  ScenarioMode,
  ZoneDefinition,
} from "@training/contracts";

import { createRng, randomInt } from "../sim/rng.js";

const CAMPUS_ZONES: ZoneDefinition[] = [
  {
    id: "warehouse-zone",
    name: "Warehouse",
    kind: "warehouse",
    min: { x: 0, y: 0 },
    max: { x: 26, y: 18 },
    color: "#de8f3c",
  },
  {
    id: "factory-zone",
    name: "Factory",
    kind: "factory",
    min: { x: 30, y: 0 },
    max: { x: 58, y: 18 },
    color: "#4e8dd6",
  },
  {
    id: "inspection-zone",
    name: "Inspection",
    kind: "inspection",
    min: { x: 0, y: 22 },
    max: { x: 58, y: 40 },
    color: "#4cab7e",
  },
];

const DEFAULT_REWARDS: RewardWeights = {
  completeTask: 18,
  safeTick: 0.4,
  collisionPenalty: -10,
  blockedPenalty: -4,
  lowBatteryPenalty: -2,
  deadlinePenalty: -8,
  inspectionBonus: 10,
  efficiencyBonus: 6,
};

function baseItems(): ItemState[] {
  return [
    {
      id: "crate-alpha",
      label: "Crate Alpha",
      zoneId: "warehouse-zone",
      position: { x: 10, y: 7 },
      destinationZoneId: "factory-zone",
      status: "idle",
    },
    {
      id: "gear-kit",
      label: "Gear Kit",
      zoneId: "warehouse-zone",
      position: { x: 16, y: 11 },
      destinationZoneId: "factory-zone",
      status: "idle",
    },
  ];
}

function baseMachines(): MachineState[] {
  return [
    {
      id: "press-01",
      label: "Hydraulic Press 01",
      zoneId: "factory-zone",
      position: { x: 40, y: 8 },
      status: "idle",
    },
    {
      id: "welder-02",
      label: "Welder 02",
      zoneId: "factory-zone",
      position: { x: 49, y: 12 },
      status: "idle",
    },
  ];
}

function baseHazards(): HazardState[] {
  return [
    {
      id: "spill-1",
      zoneId: "inspection-zone",
      position: { x: 18, y: 30 },
      radius: 2.5,
      severity: "medium",
      label: "Oil Spill",
    },
    {
      id: "heat-2",
      zoneId: "inspection-zone",
      position: { x: 42, y: 34 },
      radius: 2,
      severity: "high",
      label: "Heat Anomaly",
    },
  ];
}

function transportTasks(): RobotTask[] {
  return [
    {
      id: "task-transport-alpha",
      kind: "transport",
      label: "Move Crate Alpha to Factory",
      zoneId: "warehouse-zone",
      targetId: "crate-alpha",
      status: "queued",
      deadlineTick: 220,
      assignedRobotId: "robot-1",
    },
  ];
}

function factoryTasks(): RobotTask[] {
  return [
    {
      id: "task-operate-press",
      kind: "operate",
      label: "Run the Hydraulic Press",
      zoneId: "factory-zone",
      targetId: "press-01",
      status: "queued",
      deadlineTick: 260,
      assignedRobotId: "robot-2",
    },
  ];
}

function inspectionTasks(): RobotTask[] {
  return [
    {
      id: "task-inspect-spill",
      kind: "inspect",
      label: "Inspect the Oil Spill",
      zoneId: "inspection-zone",
      targetId: "spill-1",
      status: "queued",
      deadlineTick: 180,
      assignedRobotId: "robot-3",
    },
  ];
}

function createScenario(
  id: string,
  label: string,
  description: string,
  tasks: RobotTask[],
): ScenarioDefinition {
  return {
    id,
    label,
    description,
    mode: "curated",
    seed: 101,
    durationTicks: 320,
    zones: structuredClone(CAMPUS_ZONES),
    robotCount: 3,
    tasks,
    items: baseItems(),
    machines: baseMachines(),
    hazards: baseHazards(),
    rewardWeights: { ...DEFAULT_REWARDS },
  };
}

const CURATED_SCENARIOS: ScenarioDefinition[] = [
  createScenario(
    "warehouse-fulfillment",
    "Warehouse Fulfillment",
    "Move parts from staging to the production floor while avoiding congestion and low battery.",
    transportTasks(),
  ),
  createScenario(
    "factory-tending",
    "Factory Tending",
    "Run a machine cycle after material handoff on the production line.",
    factoryTasks(),
  ),
  createScenario(
    "inspection-sweep",
    "Inspection Sweep",
    "Navigate the inspection loop, validate anomalies, and report hazardous conditions.",
    inspectionTasks(),
  ),
  createScenario(
    "campus-mixed-ops",
    "Campus Mixed Ops",
    "Coordinate transport, machine tending, and inspection in a combined industrial shift.",
    [...transportTasks(), ...factoryTasks(), ...inspectionTasks()],
  ),
];

export function listScenarioCatalog(): ScenarioDefinition[] {
  return [
    ...CURATED_SCENARIOS,
    {
      ...createScenario(
        "procedural-campus",
        "Procedural Campus",
        "A seeded mixed-operations shift with variable hazards, task deadlines, and item placements.",
        [...transportTasks(), ...factoryTasks(), ...inspectionTasks()],
      ),
      mode: "procedural",
    },
  ];
}

export function instantiateScenario(
  scenarioId: string,
  mode: ScenarioMode = "curated",
  seed = 101,
): ScenarioDefinition {
  const source = listScenarioCatalog().find((scenario) => scenario.id === scenarioId) ?? CURATED_SCENARIOS[0];
  const scenario = structuredClone(source);
  scenario.mode = mode;
  scenario.seed = seed;

  if (mode === "procedural" || scenario.id === "procedural-campus") {
    const rng = createRng(seed);
    scenario.robotCount = randomInt(rng, 3, 5);
    scenario.durationTicks = randomInt(rng, 280, 360);

    scenario.items = scenario.items.map((item, index) => ({
      ...item,
      position: {
        x: item.position.x + randomInt(rng, -3, 4),
        y: item.position.y + randomInt(rng, -2, 3),
      },
      destinationZoneId: index % 2 === 0 ? "factory-zone" : "inspection-zone",
    }));

    scenario.hazards = scenario.hazards.map((hazard) => ({
      ...hazard,
      position: {
        x: hazard.position.x + randomInt(rng, -4, 4),
        y: hazard.position.y + randomInt(rng, -3, 3),
      },
      severity: randomInt(rng, 0, 1) === 0 ? "medium" : "high",
    }));

    scenario.tasks = scenario.tasks.map((task, index) => ({
      ...task,
      deadlineTick: task.deadlineTick + randomInt(rng, -40, 45),
      assignedRobotId: `robot-${Math.min(index + 1, scenario.robotCount)}`,
    }));
  }

  return scenario;
}
