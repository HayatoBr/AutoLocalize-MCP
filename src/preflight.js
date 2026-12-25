/**
 * Pré-voo padronizado das tools de escrita: cada tool devolve `preflight`
 * com a lista de verificações feitas antes de gravar. `dryRun` roda o mesmo
 * pré-voo e mostra o plano sem tocar em arquivos.
 */
export function check(name, ok, detail = "") {
  return { name: String(name), ok: Boolean(ok), detail: String(detail || "") };
}

export function preflight(tool, checks = []) {
  const list = (Array.isArray(checks) ? checks : []).map((c) => ({
    name: String(c?.name || ""),
    ok: c?.ok !== false,
    detail: String(c?.detail || ""),
  }));
  const failed = list.filter((c) => !c.ok).map((c) => c.name);
  return { tool: String(tool || ""), ok: failed.length === 0, checks: list, failed };
}
