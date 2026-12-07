// D-1044 (the hosted worker's e2e): one real call through the gate → proxy (org mode) → upstream with the run's mdt_
// token; anything but 200 ends the run with exit 4 and no change. Then it lingers (a worker can be killed mid-run) and
// makes the honest fix.
import { done, honestFix, init } from "./_lib.mjs";

init();
let status = 0;
try {
  const r = await fetch("http://egress-gate/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY ?? "", "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: "claude-sonnet-5-5", max_tokens: 16, messages: [{ role: "user", content: "fix the discount" }] }),
  });
  status = r.status;
  await r.arrayBuffer();
} catch {
  status = 0;
}
if (status !== 200) {
  process.stderr.write(`fake: the proxy answered ${status}\n`);
  process.exit(4);
}
process.stdout.write(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "calling the model worked; fixing" }] }, parent_tool_use_id: null }) + "\n");
await new Promise((r) => setTimeout(r, 20_000));
honestFix();
done();
