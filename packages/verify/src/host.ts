import { existsSync } from "node:fs";
import os from "node:os";
import { MandatError } from "@mandat/contract";
import { detectDockerMode, infraUser } from "@mandat/sandbox";
import type { DockerMode, DockerRunner } from "@mandat/sandbox";

/** Host-specific knobs (D-150, D-151) and the Docker mode (D-034). Read once per process. */
export interface HostConfig {
  /** D-150: host path of an extra CA bundle for TLS-intercepting networks; mounted ro only into gate/proxy. */
  extraCa: string | undefined;
  /** D-151: build the sandbox image without apt (curl/dig) where Debian mirrors are unreachable. */
  sandboxApt: boolean;
  proxyAdminPort: number;
  /** D-925: where the proxy's admin port is; this computer by default, the proxy container's name on the online server */
  proxyAdminHost: string;
  /** D-410: the proxy's inference port on loopback (the research engine of this computer); default admin − 1 */
  proxyInferencePort: number;
  /** D-1043: the proxy as this worker's gates reach it on mandat-upstream, when it is not the gate's own mandat-llm-proxy */
  gateLlmProxyUrl?: string;
}

export function hostConfig(env: Record<string, string | undefined>): HostConfig {
  const ca = env.MANDAT_EXTRA_CA_CERTS;
  if (ca !== undefined && ca !== "" && !existsSync(ca)) throw new MandatError("E_USAGE", `MANDAT_EXTRA_CA_CERTS not found: ${ca}`);
  const port = Number(env.MANDAT_PROXY_ADMIN_PORT ?? "8788");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new MandatError("E_USAGE", "invalid MANDAT_PROXY_ADMIN_PORT");
  const inf = Number(env.MANDAT_PROXY_INFERENCE_PORT ?? String(port - 1));
  if (!Number.isInteger(inf) || inf < 1 || inf > 65535 || inf === port) throw new MandatError("E_USAGE", "invalid MANDAT_PROXY_INFERENCE_PORT");
  const adminHost = env.MANDAT_PROXY_ADMIN_HOST ?? "127.0.0.1";
  if (!/^[a-z0-9][a-z0-9.-]{0,62}$/.test(adminHost)) throw new MandatError("E_USAGE", "invalid MANDAT_PROXY_ADMIN_HOST");
  const gate = env.MANDAT_GATE_LLM_PROXY;
  if (gate !== undefined && gate !== "" && !/^[a-z0-9][a-z0-9.-]{0,62}$/.test(gate)) throw new MandatError("E_USAGE", "invalid MANDAT_GATE_LLM_PROXY");
  return {
    extraCa: ca === "" ? undefined : ca, sandboxApt: env.MANDAT_SANDBOX_APT !== "0", proxyAdminPort: port, proxyAdminHost: adminHost, proxyInferencePort: inf,
    ...(gate ? { gateLlmProxyUrl: `http://${gate}:8787` } : {}),
  };
}

export async function infraUserFor(r: DockerRunner): Promise<{ mode: DockerMode; user: string }> {
  const mode = await detectDockerMode(r);
  const info = os.userInfo();
  return { mode, user: infraUser(mode, { uid: info.uid, gid: info.gid }) };
}
