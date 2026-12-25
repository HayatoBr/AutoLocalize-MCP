/**
 * Entrada do worker thread: roda uma tool exportada por um módulo de `src/` e
 * devolve o resultado por mensagem. `spawnSync` dentro do worker bloqueia só
 * esta thread, nunca o servidor MCP (que continua respondendo stdio).
 */
import { parentPort, workerData } from "node:worker_threads";

try {
  const mod = await import(workerData.moduleUrl);
  const fn = mod[workerData.exportName];
  if (typeof fn !== "function") throw new Error(`Export não encontrado: ${workerData.exportName}`);
  const result = await fn(...(workerData.args || []));
  parentPort.postMessage({ ok: true, result });
} catch (e) {
  parentPort.postMessage({
    ok: false,
    error: {
      message: String(e?.message || e),
      name: String(e?.name || "Error"),
      code: e?.code === undefined ? "" : String(e.code),
    },
  });
}
