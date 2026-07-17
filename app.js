const sampleInput =
  '{\\"inquireOrderId\\":\\"MOCK-INQUIRE-001\\",\\"partRemark\\":\\"示例备注\\",\\"partList\\":[{\\"fitsName\\":\\"测试配件A\\",\\"fitsCode\\":\\"MOCK-FIT-001\\",\\"quality\\":\\"示例品质\\",\\"originalCode\\":\\"MOCK-OE-001\\",\\"price\\":\\"123.45\\",\\"fitsRemark\\":\\"仅用于演示\\",\\"supplierName\\":\\"示例供应商\\",\\"supplierContactName\\":\\"测试联系人\\",\\"supplierPhone\\":\\"00000000000\\",\\"socialCreditCode\\":\\"MOCK-CREDIT-CODE\\"}]}';

// 敏感字段口径：只处理日志里常见的个人联系方式、联系人、证件号和统一社会信用代码。
// 不把所有 *Name 都脱敏，避免误伤 fitsName、supplierName 这类业务名称。
const sensitiveKeyRules = [
  /phone/i,
  /mobile/i,
  /tel/i,
  /contact.*name/i,
  /contact.*person/i,
  /person.*name/i,
  /socialCreditCode/i,
  /credit/i,
  /idCard/i,
  /identity/i
];

const dom = {
  sourceInput: document.querySelector("#sourceInput"),
  output: document.querySelector("#output code"),
  parseStatus: document.querySelector("#parseStatus"),
  inputStats: document.querySelector("#inputStats"),
  maskToggle: document.querySelector("#maskToggle"),
  loadSample: document.querySelector("#loadSample"),
  parseNow: document.querySelector("#parseNow"),
  clearInput: document.querySelector("#clearInput"),
  copyPretty: document.querySelector("#copyPretty"),
  copyCompact: document.querySelector("#copyCompact"),
  copyJsObject: document.querySelector("#copyJsObject"),
  copyTsType: document.querySelector("#copyTsType"),
  toast: document.querySelector("#toast")
};

const state = {
  parsed: null,
  visibleObject: null,
  error: null,
  jsonNodeId: 0,
  toastTimer: null
};

function parseEscapedJson(rawInput) {
  const input = rawInput.trim();

  if (!input) {
    throw new Error("请输入需要解析的 JSON 字符串。");
  }

  const candidates = buildParseCandidates(input);
  const errors = [];

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate.value);
      return normalizeParsedValue(parsed, candidate.label);
    } catch (error) {
      errors.push(`${candidate.label}: ${error.message}`);
    }
  }

  const embedded = parseJsonFromText(input);
  if (embedded) {
    return {
      value: embedded.value,
      strategy: "原始文本 -> 内嵌 JSON"
    };
  }

  throw new Error(`无法解析为 JSON。${errors[0] || "请检查括号、逗号和引号是否完整。"}`);
}

// 解析候选按“低破坏性优先”排列：先尝试原文和标准 JSON 字符串，再处理日志里的反斜杠引号。
function buildParseCandidates(input) {
  const candidates = [];
  const addCandidate = (label, value) => {
    if (typeof value !== "string") return;
    if (candidates.some((candidate) => candidate.value === value)) return;
    candidates.push({ label, value });
  };

  addCandidate("原文", input);

  if (hasWrappedQuote(input)) {
    try {
      addCandidate("外层字符串解码", JSON.parse(input));
    } catch {
      addCandidate("去除外层引号", input.slice(1, -1));
    }
  }

  // 业务日志经常只转义了双引号，包装成 JSON 字符串后交给 JSON.parse 处理更稳。
  try {
    addCandidate("转义字符串解码", JSON.parse(`"${input.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`));
  } catch {
    addCandidate("反斜杠引号还原", input.replace(/\\"/g, '"'));
  }

  addCandidate("反斜杠引号还原", input.replace(/\\"/g, '"'));

  return candidates;
}

function hasWrappedQuote(value) {
  return (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
  );
}

function normalizeParsedValue(parsed, label) {
  if (typeof parsed !== "string") {
    return extractEmbeddedJson(parsed, label) || { value: parsed, strategy: label };
  }

  const nested = parsed.trim();
  if (!nested || (!nested.startsWith("{") && !nested.startsWith("["))) {
    throw new Error("解析结果是普通字符串，不是对象或数组。");
  }

  return {
    value: JSON.parse(nested),
    strategy: `${label} -> 内层 JSON`
  };
}

// 兼容完整日志对象：例如 msg = "接口入参:{\"a\":1}" 时，提取字段中的业务 JSON 作为主要输出。
function extractEmbeddedJson(value, label) {
  const matches = [];

  walk(value, (item, key) => {
    if (typeof item !== "string") return;

    const extracted = parseJsonFromText(item);
    if (!extracted) return;

    matches.push({
      key,
      value: extracted.value,
      length: extracted.source.length
    });
  });

  if (!matches.length) return null;

  matches.sort((left, right) => right.length - left.length);
  const best = matches[0];

  return {
    value: best.value,
    strategy: `${label} -> 字段 ${best.key || "root"} 内嵌 JSON`
  };
}

function parseJsonFromText(text) {
  const trimmed = text.trim();
  const direct = tryParseJsonValue(trimmed);
  if (direct) return direct;

  for (const startIndex of findJsonStartIndexes(text)) {
    const source = sliceBalancedJson(text, startIndex);
    if (!source) continue;

    const parsed = tryParseJsonValue(source);
    if (parsed) return parsed;
  }

  return null;
}

function tryParseJsonValue(source) {
  try {
    const value = JSON.parse(source);
    if (value && typeof value === "object") {
      return { source, value };
    }
  } catch {
    return null;
  }

  return null;
}

function findJsonStartIndexes(text) {
  const indexes = [];

  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === "{" || text[index] === "[") {
      indexes.push(index);
    }
  }

  return indexes;
}

function sliceBalancedJson(text, startIndex) {
  const opener = text[startIndex];
  const closerByOpener = { "{": "}", "[": "]" };
  const stack = [closerByOpener[opener]];
  let inString = false;
  let escaped = false;

  for (let index = startIndex + 1; index < text.length; index += 1) {
    const char = text[index];

    if (escaped) {
      escaped = false;
      continue;
    }

    if (char === "\\") {
      escaped = true;
      continue;
    }

    if (char === '"') {
      inString = !inString;
      continue;
    }

    if (inString) continue;

    if (char === "{" || char === "[") {
      stack.push(closerByOpener[char]);
      continue;
    }

    if (char === stack[stack.length - 1]) {
      stack.pop();
      if (!stack.length) {
        return text.slice(startIndex, index + 1);
      }
    }
  }

  return "";
}

// 递归保留原对象结构，只替换敏感叶子字段，便于输出 JSON 和结构树复用同一份数据。
function maskSensitiveData(value, parentKey = "") {
  if (Array.isArray(value)) {
    return value.map((item) => maskSensitiveData(item, parentKey));
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, maskSensitiveData(item, key)])
    );
  }

  if (typeof value !== "string" || !isSensitiveKey(parentKey)) {
    return value;
  }

  if (/phone|mobile|tel/i.test(parentKey) || /^1[3-9]\d{9}$/.test(value)) {
    return maskPhone(value);
  }

  if (/contact.*name/i.test(parentKey) || /person.*name/i.test(parentKey)) {
    return maskName(value);
  }

  return maskLongText(value);
}

function isSensitiveKey(key) {
  return sensitiveKeyRules.some((rule) => rule.test(key));
}

function maskPhone(value) {
  return value.replace(/^(\d{3})\d{4}(\d{4})$/, "$1****$2");
}

function maskName(value) {
  if (value.length <= 1) return "*";
  return `${value.slice(0, 1)}${"*".repeat(Math.min(value.length - 1, 3))}`;
}

function maskLongText(value) {
  if (value.length <= 6) return "*".repeat(value.length);
  return `${value.slice(0, 4)}${"*".repeat(Math.min(value.length - 6, 12))}${value.slice(-2)}`;
}

function walk(value, visitor, key = "") {
  visitor(value, key);

  if (Array.isArray(value)) {
    value.forEach((item, index) => walk(item, visitor, `${key}[${index}]`));
    return;
  }

  if (value && typeof value === "object") {
    Object.entries(value).forEach(([childKey, item]) => walk(item, visitor, childKey));
  }
}

function renderJsonViewer(value) {
  state.jsonNodeId = 0;
  return `<div class="json-viewer">${renderJsonValue(value, 0, "", false)}</div>`;
}

function renderJsonValue(value, depth, key, trailingComma) {
  if (Array.isArray(value)) {
    return renderJsonBranch(value, depth, key, trailingComma, "[", "]");
  }

  if (value && typeof value === "object") {
    return renderJsonBranch(value, depth, key, trailingComma, "{", "}");
  }

  return renderJsonLeaf(value, depth, key, trailingComma);
}

function renderJsonBranch(value, depth, key, trailingComma, opener, closer) {
  const entries = Array.isArray(value)
    ? value.map((item, index) => [String(index), item])
    : Object.entries(value);
  const id = `json-node-${state.jsonNodeId}`;
  state.jsonNodeId += 1;

  if (!entries.length) {
    return `<div class="json-line" style="--depth:${depth}">${renderJsonKey(key)}<span class="json-brace">${opener}${closer}</span>${renderComma(trailingComma)}</div>`;
  }

  const children = entries
    .map(([childKey, childValue], index) =>
      renderJsonValue(childValue, depth + 1, Array.isArray(value) ? "" : childKey, index < entries.length - 1)
    )
    .join("");

  return [
    `<div class="json-fold" data-json-fold>`,
    `<div class="json-line" style="--depth:${depth}">`,
    `<button class="json-fold-button" type="button" aria-expanded="true" aria-controls="${id}" title="折叠/展开">−</button>`,
    renderJsonKey(key),
    `<span class="json-brace json-open">${opener}</span>`,
    `<span class="json-preview">${opener}...${closer}${trailingComma ? "," : ""}</span>`,
    `</div>`,
    `<div class="json-fold-content" id="${id}">${children}</div>`,
    `<div class="json-line json-close-line" style="--depth:${depth}">`,
    `<span class="json-fold-spacer"></span><span class="json-brace">${closer}</span>${renderComma(trailingComma)}`,
    `</div>`,
    `</div>`
  ].join("");
}

function renderJsonLeaf(value, depth, key, trailingComma) {
  return `<div class="json-line" style="--depth:${depth}"><span class="json-fold-spacer"></span>${renderJsonKey(key)}${renderPrimitiveValue(value)}${renderComma(trailingComma)}</div>`;
}

function renderJsonKey(key) {
  if (!key) return "";
  return `<span class="json-key">${escapeHtml(JSON.stringify(key))}</span><span class="json-colon">: </span>`;
}

function renderPrimitiveValue(value) {
  if (typeof value === "string") {
    return `<span class="json-string">${escapeHtml(JSON.stringify(value))}</span>`;
  }

  if (typeof value === "number") {
    return `<span class="json-number">${value}</span>`;
  }

  if (typeof value === "boolean") {
    return `<span class="json-boolean">${value}</span>`;
  }

  if (value === null) {
    return `<span class="json-null">null</span>`;
  }

  return `<span class="json-null">${escapeHtml(String(value))}</span>`;
}

function renderComma(visible) {
  return visible ? `<span class="json-comma">,</span>` : "";
}

function getTypeLabel(value) {
  if (Array.isArray(value)) return `Array(${value.length})`;
  if (value === null) return "null";
  if (typeof value === "object") return `Object(${Object.keys(value).length})`;
  return typeof value;
}

function renderSuccess(result) {
  state.parsed = result.value;
  state.error = null;
  state.visibleObject = dom.maskToggle.checked ? maskSensitiveData(result.value) : result.value;

  dom.output.innerHTML = renderJsonViewer(state.visibleObject);
  setStatus(`解析成功：${result.strategy}`, "success");

}

function renderError(error) {
  state.parsed = null;
  state.visibleObject = null;
  state.error = error;

  dom.output.textContent = error.message;
  setStatus("解析失败", "error");
}

function setStatus(text, type) {
  dom.parseStatus.textContent = text;
  dom.parseStatus.className = `status ${type}`;
}

function updateInputStats() {
  const length = dom.sourceInput.value.length;
  dom.inputStats.textContent = `${length} 字符`;
}

function parseAndRender() {
  updateInputStats();

  try {
    renderSuccess(parseEscapedJson(dom.sourceInput.value));
  } catch (error) {
    renderError(error);
  }
}

function copyValue(mode) {
  if (!state.visibleObject) {
    showToast("没有可复制的解析结果");
    return;
  }

  const valueByMode = {
    pretty: JSON.stringify(state.visibleObject, null, 2),
    compact: JSON.stringify(state.visibleObject),
    jsObject: toJsObjectLiteral(state.visibleObject),
    tsType: toTypeScriptType(state.visibleObject)
  };

  navigator.clipboard
    .writeText(valueByMode[mode])
    .then(() => showToast("已复制"))
    .catch((error) => showToast(`复制失败：${error.message}`));
}

function toJsObjectLiteral(value) {
  return JSON.stringify(value, null, 2).replace(/"([A-Za-z_$][\w$]*)":/g, "$1:");
}

// TypeScript 导出口径：根节点是对象时生成 interface，数组或标量时生成 type，避免非法声明。
function toTypeScriptType(value, typeName = "ParsedJson") {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return `interface ${typeName} ${inferTsObject(value, 0)}`;
  }

  return `type ${typeName} = ${inferTsType(value, 0)};`;
}

function inferTsObject(value, depth) {
  if (Array.isArray(value)) {
    const sample = value.find((item) => item !== null && item !== undefined);
    return `${inferTsType(sample, depth)}[]`;
  }

  if (!value || typeof value !== "object") {
    return inferTsType(value, depth);
  }

  const indent = "  ".repeat(depth);
  const childIndent = "  ".repeat(depth + 1);
  const lines = Object.entries(value).map(([key, item]) => {
    const property = /^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key);
    return `${childIndent}${property}: ${inferTsType(item, depth + 1)};`;
  });

  return `{\n${lines.join("\n")}\n${indent}}`;
}

function inferTsType(value, depth) {
  if (Array.isArray(value)) {
    const sample = value.find((item) => item !== null && item !== undefined);
    return `${inferTsType(sample, depth)}[]`;
  }
  if (value === null || value === undefined) return "unknown";
  if (typeof value === "object") return inferTsObject(value, depth);
  return typeof value;
}

function showToast(message) {
  window.clearTimeout(state.toastTimer);
  dom.toast.textContent = message;
  dom.toast.classList.add("show");
  state.toastTimer = window.setTimeout(() => dom.toast.classList.remove("show"), 1800);
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

dom.sourceInput.addEventListener("input", parseAndRender);
dom.maskToggle.addEventListener("change", parseAndRender);
dom.parseNow.addEventListener("click", parseAndRender);
dom.loadSample.addEventListener("click", () => {
  dom.sourceInput.value = sampleInput;
  parseAndRender();
});
dom.clearInput.addEventListener("click", () => {
  dom.sourceInput.value = "";
  state.parsed = null;
  state.visibleObject = null;
  dom.output.textContent = "解析成功后会显示格式化 JSON";
  updateInputStats();
  setStatus("等待输入", "idle");
});
dom.copyPretty.addEventListener("click", () => copyValue("pretty"));
dom.copyCompact.addEventListener("click", () => copyValue("compact"));
dom.copyJsObject.addEventListener("click", () => copyValue("jsObject"));
dom.copyTsType.addEventListener("click", () => copyValue("tsType"));
dom.output.addEventListener("click", (event) => {
  const button = event.target.closest(".json-fold-button");
  if (!button) return;

  const fold = button.closest("[data-json-fold]");
  const isCollapsed = fold.classList.toggle("is-collapsed");
  button.textContent = isCollapsed ? "+" : "−";
  button.setAttribute("aria-expanded", String(!isCollapsed));
});

updateInputStats();
