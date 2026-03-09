import { SimulationServer } from "./api/server.js";

const port = Number(process.env.SIM_SERVER_PORT ?? 8787);
const server = new SimulationServer();

server.listen(port);
