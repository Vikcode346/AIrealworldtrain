# Industrial Robotics Training Game

Local-first multi-agent robotics training environment with:
- `@training/sim-server`: authoritative industrial campus simulation with rewards, scenarios, and replay artifacts
- `@training/agent-cli`: terminal client for AI agents and scripted command runs
- `@training/observer-web`: browser observer with a 3D campus view, controls, and live telemetry
- `@training/contracts`: shared command, observation, scenario, and replay types

This repository is intended to be run locally as a training sandbox for terminal-driven AI agents. The simulation server is authoritative, the web app is an observer, and the CLI is the agent control surface.

## Requirements
- Node.js 20 or newer
- npm 10 or newer
- Optional: [Ollama](https://ollama.com/) for local model-driven autopilot

## Project Layout
- `packages/contracts`: shared runtime types
- `packages/sim-server`: scenario engine, rewards, replay logs, and WebSocket API
- `packages/agent-cli`: interactive/scripted agent client with model-provider autopilot
- `packages/observer-web`: React + Three.js observer UI

## Scenarios
- `warehouse-fulfillment`
- `factory-tending`
- `inspection-sweep`
- `campus-mixed-ops`
- `procedural-campus`

## Local Run
1. Install dependencies with `npm install`
2. Start the simulation server with `npm run dev:server`
3. Start the observer app with `npm run dev:observer`
4. Open `http://localhost:5173`
5. In another terminal, connect an agent:

```bash
npm run cli -- --scenario campus-mixed-ops --robot robot-1 --command "move zoneId=factory-zone"
```

For interactive mode:

```bash
npm run cli -- --scenario warehouse-fulfillment --robot robot-1
```

## AI Provider Autopilot
The CLI can now drive a robot with external AI providers. The built-in providers are:
- local or remote Ollama-compatible chat endpoints
- OpenAI Responses API
- OpenAI-compatible `/v1/chat/completions` APIs
- Anthropic Claude Messages API
- a generic custom HTTP provider

Examples:

```bash
# Local Ollama
npm run cli -- --scenario warehouse-fulfillment --robot robot-1 --autopilot --provider ollama --model llama3.1:8b

# OpenAI / ChatGPT API
OPENAI_API_KEY=your_key npm run cli -- --scenario campus-mixed-ops --robot robot-1 --autopilot --provider openai --model gpt-5-mini

# Claude API
ANTHROPIC_API_KEY=your_key npm run cli -- --scenario inspection-sweep --robot robot-3 --autopilot --provider anthropic --model claude-sonnet-4-5

# Any OpenAI-compatible endpoint
npm run cli -- --scenario warehouse-fulfillment --robot robot-1 --autopilot --provider openai-compatible --base-url https://your-endpoint.example/v1 --api-key your_key --model your-model

# Generic custom API
npm run cli -- --scenario warehouse-fulfillment --robot robot-1 --autopilot --provider generic --request-url https://your-api.example/decide --header Authorization=Bearer_your_key --model your-model
```

Useful env vars:
- `AI_PROVIDER`
- `AI_MODEL`
- `AI_BASE_URL`
- `AI_API_KEY`
- `AI_REQUEST_URL`
- `AI_SYSTEM_PROMPT`
- `AI_MAX_STEPS`
- `AI_TEMPERATURE`

Notes:
- Ollama autopilot defaults to `llama3.1:8b` and `http://127.0.0.1:11434` when `--provider ollama` is selected.
- The game talks to the Ollama HTTP API directly, so a broken `ollama` shell binary does not block local model control if the Ollama daemon is already running.

## Tests
- `npm run test`
- `npm run build`

## Continuous Integration
GitHub Actions runs the build and test suite on pushes and pull requests to `main`.

## Contributing
See `CONTRIBUTING.md` for local setup, validation expectations, and pull request guidance.

## License
MIT. See `LICENSE`.

## Replay Artifacts
Completed runs are written to `runs/` as JSON summaries with reward traces, snapshots, and event logs. The directory is gitignored because it is generated output.
