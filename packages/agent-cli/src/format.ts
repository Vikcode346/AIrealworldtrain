import type { ServerMessage, WorldSnapshot } from "@training/contracts";

const formatSnapshot = (snapshot: WorldSnapshot) => {
  const robotLines = snapshot.robots
    .map((robot) => {
      const pos = `${robot.position.x.toFixed(1)},${robot.position.y.toFixed(1)}`;
      return `${robot.id} ${robot.role} pos=${pos} battery=${robot.battery.toFixed(1)} task=${robot.currentTaskId ?? "-"} score=${robot.score.toFixed(1)}`;
    })
    .join("\n");

  const taskLines = snapshot.tasks
    .map((task) => `${task.id} ${task.kind} ${task.status} assigned=${task.assignedRobotId ?? "-"} target=${task.targetId ?? task.zoneId}`)
    .join("\n");

  return `snapshot ${snapshot.scenarioLabel} tick=${snapshot.tick} mode=${snapshot.mode} score=${snapshot.scoreTotal.toFixed(1)}
robots:
${robotLines}
tasks:
${taskLines}`;
};

export const renderMessage = (message: ServerMessage) => {
  switch (message.type) {
    case "hello_ack":
      return `connected session=${message.session.sessionId} role=${message.session.role}\nscenarios=${message.availableScenarios.map((entry) => entry.id).join(", ")}`;
    case "world_snapshot":
      return formatSnapshot(message.snapshot);
    case "tick_observation":
      return `observation tick=${message.observation.snapshot.tick} accepted=${message.observation.result.accepted} reward=${message.observation.reward.delta}\nmessage=${message.observation.result.message}`;
    case "episode_summary":
      return `summary scenario=${message.summary.scenarioId} success=${message.summary.success} score=${message.summary.finalScore} tick=${message.summary.finalTick}`;
    case "log_event":
      return `log ${message.event}`;
    case "control_ack":
      return `control mode=${message.mode} tick=${message.tick}`;
    case "pong":
      return `pong latencyMs=${message.receivedAt - message.sentAt}`;
    case "error":
      return `error ${message.error}`;
  }
};
