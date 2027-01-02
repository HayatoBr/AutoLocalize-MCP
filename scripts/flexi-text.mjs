/**
 * Texto do Flexi: decode/encode (UTF-8/GBK), extração de registros de `.idres`
 * e de atributos visíveis de XML/ini, e aplicação de traduções por offset.
 *
 * Os offsets são em caracteres do texto decodificado do arquivo original; o
 * build sempre reextrai os registros do pacote original antes de aplicar, então
 * os offsets são estáveis.
 */
export const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/;
export const CJK_PUNCT_RE = /[\u3000-\u303f\uff00-\uffef]/;

/**
 * Decodifica o arquivo: UTF-8 estrito; se falhar, decide pelo cabeçalho XML
 * (`encoding="gbk"` -> GBK; `encoding="utf-8"` com bytes quebrados -> UTF-8
 * tolerante, para não ler UTF-8 como GBK e virar mojibake).
 */
export function decodeText(buf) {
  let bom = false;
  let data = buf;
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    bom = true;
    data = buf.subarray(3);
  }
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(data), encoding: "utf-8", bom };
  } catch {
    const head = data.subarray(0, 300).toString("latin1");
    const decl = head.match(/<\?xml[^>]*encoding\s*=\s*["']([^"']+)["']/i);
    const declared = decl ? decl[1].toLowerCase() : "";
    if (declared.startsWith("gb")) {
      try {
        return { text: new TextDecoder("gb18030").decode(data), encoding: "gbk", bom };
      } catch { /* segue */ }
    }
    // Sem GBK declarado: mede bytes inválidos como UTF-8. Arquivo quase-UTF-8
    // (ex.: form_jingmai.xml) tem <1% inválidos -> UTF-8 tolerante; GBK puro
    // tem muitos bytes inválidos -> GBK.
    let invalid = 0;
    for (let i = 0; i < data.length;) {
      const b = data[i];
      if (b < 0x80) { i++; continue; }
      let need = 0;
      if (b >= 0xc2 && b <= 0xdf) need = 1;
      else if (b >= 0xe0 && b <= 0xef) need = 2;
      else if (b >= 0xf0 && b <= 0xf4) need = 3;
      let ok = need > 0 && i + need < data.length;
      if (ok) for (let k = 1; k <= need; k++) if ((data[i + k] & 0xc0) !== 0x80) { ok = false; break; }
      if (ok) { i += need + 1; } else { invalid++; i++; }
    }
    if (data.length && invalid / data.length < 0.01) {
      return { text: new TextDecoder("utf-8").decode(data), encoding: "utf-8", bom, lossy: true };
    }
    try {
      return { text: new TextDecoder("gb18030").decode(data), encoding: "gbk", bom };
    } catch {
      return { text: data.toString("latin1"), encoding: "latin1", bom };
    }
  }
}

export function encodeText(text, encoding, bom = false) {
  if (encoding === "utf-8") {
    const body = Buffer.from(text, "utf8");
    return bom ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]) : body;
  }
  throw new Error(`encoding não suportado na escrita: ${encoding} (converta o XML para UTF-8 antes)`);
}

/** Troca a declaração de encoding do XML (GBK -> UTF-8) ao converter o arquivo. */
export function switchXmlDeclarationToUtf8(text) {
  return String(text).replace(/(<\?xml[^>]*encoding\s*=\s*["'])([^"']+)(["'])/i, "$1utf-8$3");
}

export function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, b) => {
    if (b[0] === "#") {
      const code = b[1] === "x" || b[1] === "X" ? parseInt(b.slice(2), 16) : parseInt(b.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[b] ?? m;
  });
}

export function escapeXml(s, attr = false) {
  const out = String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return attr ? out.replace(/"/g, "&quot;") : out;
}

/** `.idres`: linhas `chave=valor`, comentários `//`, primeira linha às vezes é aviso. */
export function extractIdres(text) {
  const records = [];
  let pos = 0;
  let lineNo = 0;
  while (pos <= text.length) {
    let end = text.indexOf("\n", pos);
    if (end < 0) end = text.length;
    let lineEnd = end;
    if (lineEnd > pos && text[lineEnd - 1] === "\r") lineEnd--;
    const line = text.slice(pos, lineEnd);
    lineNo++;
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith("//") && !trimmed.startsWith(";")) {
      const eq = line.indexOf("=");
      if (eq > 0) {
        const key = line.slice(0, eq);
        const value = line.slice(eq + 1);
        if (key.trim() && value.trim() && CJK_RE.test(value)) {
          const lead = value.length - value.replace(/^\s+/, "").length;
          const trail = value.length - value.replace(/\s+$/, "").length;
          const start = pos + eq + 1 + lead;
          const endOff = lineEnd - trail;
          records.push({
            table: "", id: key.trim(), field: "text", node: `L${lineNo}`, kind: "idres",
            source: text.slice(start, endOff), start, end: endOff,
          });
        }
      }
    }
    if (end >= text.length) break;
    pos = end + 1;
  }
  return records;
}

/**
 * Regras de atributos exibidos (allowlist por caminho do arquivo dentro de
 * `01_client/`). Fora disso o CJK é comentário/nota de editor (struct, ai,
 * guide, descrições de coluna etc.) e não entra na tradução.
 */
export const XML_RULES = [
  { re: /^res\/skin\/.*\.xml$/i, attrs: ["prop@Text", "prop@HtmlText"] },
  { re: /^res\/share\/npc_menu\/.*\.xml$/i, attrs: ["menu@Name", "property@Desc"] },
  { re: /^res\/share\/modifypack\/.*\.xml$/i, attrs: ["property@Name", "property@name"] },
  { re: /^res\/share\/jingmai\/.*\.xml$/i, attrs: ["property@Name", "property@Desc", "property@desc"] },
  { re: /^res\/share\/talenttree\/.*\.xml$/i, attrs: ["data@Name", "data@Desc", "property@Name"] },
  { re: /^res\/share\/rule\/newschool\/.*\.xml$/i, attrs: ["data@Name", "data@Desc", "property@Name", "property@Desc", "property@MainSkill", "property@Mgr"] },
  { re: /^res\/share\/rule\/(?!mount|condition|newschool).*\.xml$/i, attrs: ["property@Name", "property@Desc", "data@Name"] },
  { re: /^res\/share\/quest\/.*\.xml$/i, attrs: ["property@name"] },
  { re: /^res\/share\/skill\/keyboard_transfer\.xml$/i, attrs: ["property@ShowName"] },
  { re: /^res\/share\/skill\/buff\/.*\.xml$/i, attrs: ["property@Name", "property@Desc"] },
  { re: /^res\/share\/skill\/char\/.*\.xml$/i, attrs: ["property@Name"] },
  { re: /^res\/share\/scene\/clone_scene\/.*\.xml$/i, attrs: ["property@Name"] },
  { re: /^res\/share\/item\/.*\.xml$/i, attrs: ["property@Name", "property@name"] },
  { re: /^res\/ini\/face\/.*\.xml$/i, attrs: ["facepart@desc", "funcindex@desc", "partindex@desc", "roleindex@des", "item@Name", "item@Desc"] },
  { re: /^res\/ini\/roleskin\/face\/.*\.xml$/i, attrs: ["facepart@desc", "funcindex@desc", "partindex@desc", "roleindex@des"] },
  { re: /^res\/ini\/title\/.*\.xml$/i, attrs: ["property@Name", "property@Desc", "property@desc"] },
  { re: /^res\/ini\/map\/.*\.xml$/i, attrs: ["roleinfo@desc", "roleinfo@Name", "mapguanxi@Name", "mapatk@Name", "mapinfo@ChineseName"] },
  { re: /^res\/ini\/mainhall_active\/.*\.xml$/i, attrs: ["property@Name", "property@Desc", "property@desc"] },
  { re: /^res\/ini\/gui[^/]*\/.*\.xml$/i, attrs: ["item@Text", "prop@Text", "prop@HtmlText"] },
];

export function xmlDisplayAttrs(relFile, tagLower, attrName) {
  const key = `${tagLower}@${attrName}`;
  for (const rule of XML_RULES) if (rule.re.test(relFile)) return rule.attrs.includes(key);
  return false;
}

/** Atributos que servem de Id do elemento/dono do texto (para leitura/QA). */
const ID_ATTRS = ["ID", "Id", "id", "NpcID", "TalkId", "npcid", "talkid", "index", "Index", "name", "Name", "key", "Key", "RoleIndex", "PartIndex"];

/** Extrai atributos (e texto de elemento) visíveis de um XML conforme XML_RULES. */
export function extractXml(text, relFile) {
  const records = [];
  // Comentários: troca por espaços preservando offsets.
  const masked = text.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\r\n]/g, " "));
  const stack = [];
  const counters = new Map();
  let lineNo = 1;
  let lastPos = 0;
  const tagRe = /<(\/?)([A-Za-z_][\w:.-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
  let m;
  const lineOf = (off) => {
    for (let i = lastPos; i < off; i++) if (text.charCodeAt(i) === 10) lineNo++;
    lastPos = Math.max(lastPos, off);
    return lineNo;
  };
  let lastClose = 0;
  let openFrame = null;
  while ((m = tagRe.exec(masked))) {
    const closing = m[1] === "/";
    const tag = m[2];
    const tagLower = tag.toLowerCase();
    // Texto solto de elemento não é exibido nestes XMLs de dados (é comentário
    // de editor); só atributos da allowlist entram.
    if (closing) {
      const idx = stack.map((f) => f.tagLower).lastIndexOf(tagLower);
      if (idx >= 0) stack.length = idx;
      openFrame = null;
      lastClose = m.index + m[0].length;
      continue;
    }
    const selfClosing = /\/\s*$/.test(m[0]);
    const attrsText = m[3] || "";
    const attrsStart = m.index + 1 + tag.length;
    const attrs = [];
    const aRe = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let a;
    while ((a = aRe.exec(attrsText))) {
      const value = a[2] !== undefined ? a[2] : a[3];
      const quotePos = a[0].length - value.length - 2;
      const start = attrsStart + a.index + quotePos + 1;
      attrs.push({ name: a[1], value, start, end: start + value.length });
    }
    // Id do elemento: primeiro atributo de ID_ATTRS ou tag#n
    let ownId = "";
    for (const idName of ID_ATTRS) {
      const hit = attrs.find((x) => x.name === idName);
      if (hit && hit.value.trim()) { ownId = `${tag}:${decodeEntities(hit.value.trim())}`; break; }
    }
    const parent = stack.length ? stack[stack.length - 1] : null;
    if (!ownId) {
      const ckey = `${parent?.id || ""}/${tag}`;
      const n = counters.get(ckey) || 0;
      counters.set(ckey, n + 1);
      ownId = `${parent?.id || ""}/${tag}#${n}`;
    } else if (parent?.id) {
      ownId = `${parent.id}/${ownId}`;
    }
    for (const at of attrs) {
      if (at.name.toLowerCase() === "id") continue;
      if (!xmlDisplayAttrs(relFile, tagLower, at.name)) continue;
      if (!CJK_RE.test(at.value)) continue;
      records.push({
        id: ownId, field: at.name, node: `L${lineOf(at.start)}`, kind: "xml",
        source: decodeEntities(at.value), start: at.start, end: at.end,
      });
    }
    if (!selfClosing) {
      const frame = { tagLower, id: ownId, contentStart: m.index + m[0].length };
      stack.push(frame);
      openFrame = frame;
    } else if (openFrame) {
      openFrame = null;
    }
    void lastClose;
  }
  return records;
}

/** Atributos comuns de ini: linhas `chave=valor` fora de comentários (`;`/`#`). */
export function extractIni(text, relFile) {
  // Nenhum ini desta instalação tem valor exibido com CJK (fight_word só em
  // comentários); mantido para varredura/cobertura.
  void relFile;
  const records = [];
  let pos = 0;
  let lineNo = 0;
  while (pos <= text.length) {
    let end = text.indexOf("\n", pos);
    if (end < 0) end = text.length;
    const lineEnd = end > pos && text[end - 1] === "\r" ? end - 1 : end;
    const line = text.slice(pos, lineEnd);
    lineNo++;
    const t = line.trim();
    if (t && !/^[;#[\-]/.test(t)) {
      const eq = line.indexOf("=");
      if (eq > 0) {
        const value = line.slice(eq + 1);
        if (CJK_RE.test(value)) {
          const lead = value.length - value.replace(/^\s+/, "").length;
          const trail = value.length - value.replace(/\s+$/, "").length;
          const start = pos + eq + 1 + lead;
          const endOff = lineEnd - trail;
          records.push({
            table: "", id: line.slice(0, eq).trim(), field: "value", node: `L${lineNo}`, kind: "ini",
            source: text.slice(start, endOff), start, end: endOff,
          });
        }
      }
    }
    if (end >= text.length) break;
    pos = end + 1;
  }
  return records;
}

/** Aplica substituições (por offsets) em ordem reversa; devolve texto novo + relatório. */
export function applyOffsets(text, replacements, { xmlAttr = false, kind = "" } = {}) {
  const sorted = [...replacements].sort((a, b) => b.start - a.start);
  let out = text;
  let updated = 0;
  for (const r of sorted) {
    if (r.end < r.start || r.end > text.length) continue;
    const enc = kind === "xml" || xmlAttr ? escapeXml(r.translation, r.field !== "#text") : r.translation;
    out = out.slice(0, r.start) + enc + out.slice(r.end);
    updated++;
  }
  return { text: out, updated };
}
