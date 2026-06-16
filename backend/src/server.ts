import http from "node:http";
import cors from "cors";
import express from "express";
import { loadConfig } from "./config";
import type { ExternalTranscriptInput } from "./types";
import { attachClassroomWebSocket, pushExternalTranscript } from "./websocket";

const config = loadConfig();
const app = express();

app.use(cors());
app.use(express.json());

app.get("/api/health", (_request, response) => {
  response.json({
    ok: true,
    providers: {
      asr: config.asrProvider,
      llm: config.llmProvider,
      search: config.searchProvider
    }
  });
});

app.post("/api/transcript", (request, response) => {
  try {
    const body = request.body as Partial<ExternalTranscriptInput>;
    if (!body || typeof body.text !== "string") {
      response.status(400).json({ ok: false, error: "Request body must include text." });
      return;
    }

    const result = pushExternalTranscript({
      text: body.text,
      type: body.type,
      source: body.source,
      timestamp: body.timestamp
    });

    response.json({
      ok: true,
      clients: result.clients,
      transcript: result.event
    });
  } catch (error) {
    response.status(400).json({
      ok: false,
      error: error instanceof Error ? error.message : "Invalid transcript input."
    });
  }
});

const server = http.createServer(app);
attachClassroomWebSocket(server, config);

server.listen(config.port, "127.0.0.1", () => {
  console.log(`Classroom assistant API listening on http://127.0.0.1:${config.port}`);
  console.log(`WebSocket endpoint ws://127.0.0.1:${config.port}/ws/classroom`);
});
