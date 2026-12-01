// D-820: the stage e2e's stand-in for `mandat local`'s control endpoint (test only): an Anthropic key and a voice key are
// "there", so the task box has an agent to send with and the stage's check finds a voice — no key exists anywhere; the
// fake Nova never asks for a session. Everything else: 404.
import http from "node:http";

const port = Number(process.argv[2] ?? 3199);
const token = "Bearer e2e-control-token-not-secret";
http
  .createServer((req, res) => {
    const send = (code, body) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.headers.authorization !== token) return send(401, { error: "unauthorized" });
    if (req.method === "GET" && req.url === "/keys") return send(200, { proxy: "running", providers: ["anthropic", "elevenlabs"] });
    if (req.method === "GET" && req.url === "/accounts") return send(200, { accounts: [] });
    if (req.method === "GET" && req.url === "/health") return send(200, { ok: true });
    return send(404, { error: "not_found" });
  })
  .listen(port, "127.0.0.1");
