/**
 * Executor não bloqueante para tools longas.
 *
 * As tools síncronas (usadas pelos testes e por chamadas diretas) continuam
 * iguais. O servidor MCP chama `runToolInWorker`, que executa a mesma função
 * dentro de um `worker_threads.Worker`: um `spawnSync` de 30 min fica preso no
 * worker e o event loop principal segue livre para outras chamadas MCP.
 */
import { Worker } from "node:worker_threads";

export function runToolInWorker(moduleFile, exportName, args = []) {
  const moduleUrl = new URL(`./${moduleFile}`, import.meta.url);
  const workerUrl = new URL("./worker-entry.js", import.meta.url);
  return new Promise((resolve, reject) => {
    let settled = false;
    const worker = new Worker(workerUrl, {
      workerData: { moduleUrl: moduleUrl.href, exportName, args: Array.isArray(args) ? args : [args] },
    });
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      worker.removeAllListeners();
      worker.terminate().catch(() => {});
      fn(value);
    };
    worker.once("message", (msg) => {
      if (msg && msg.ok) return finish(resolve, msg.result);
      const err = new Error(String(msg?.error?.message || `Falha em ${exportName}`));
      if (msg?.error?.name) err.name = msg.error.name;
      if (msg?.error?.code) err.code = msg.error.code;
      finish(reject, err);
    });
    worker.once("error", (e) => finish(reject, e));
    worker.once("exit", (code) => {
      if (!settled) finish(reject, new Error(`Worker encerrou sem resposta (código ${code}) em ${exportName}.`));
    });
  });
}
