// 渲染内联折叠 JSON，不直接输出纯文本 JSON。
// jsonNodeId 只在单次渲染内自增，保证 aria-controls 指向当前输出里的折叠块。
function renderJsonViewer(value) {
  let jsonNodeId = 0;

  function renderJsonValue(item, depth, key, trailingComma) {
    if (Array.isArray(item)) {
      return renderJsonBranch(item, depth, key, trailingComma, "[", "]");
    }

    if (item && typeof item === "object") {
      return renderJsonBranch(item, depth, key, trailingComma, "{", "}");
    }

    return renderJsonLeaf(item, depth, key, trailingComma);
  }

  // 对象和数组共用分支渲染：数组不展示数字 key，对象展示原字段名。
  function renderJsonBranch(item, depth, key, trailingComma, opener, closer) {
    const entries = Array.isArray(item)
      ? item.map((child, index) => [String(index), child])
      : Object.entries(item);
    const id = `json-node-${jsonNodeId}`;
    jsonNodeId += 1;

    if (!entries.length) {
      return `<div class="json-line" style="--depth:${depth}">${renderJsonKey(key)}<span class="json-brace">${opener}${closer}</span>${renderComma(trailingComma)}</div>`;
    }

    const children = entries
      .map(([childKey, childValue], index) =>
        renderJsonValue(childValue, depth + 1, Array.isArray(item) ? "" : childKey, index < entries.length - 1)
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

  return `<div class="json-viewer">${renderJsonValue(value, 0, "", false)}</div>`;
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

// 类型推断只基于当前值的 shape，不合并数组内多个元素的差异类型。
// 这是复制辅助能力，不作为严格 schema 生成器使用。
function inferTsType(value, depth) {
  if (Array.isArray(value)) {
    const sample = value.find((item) => item !== null && item !== undefined);
    return `${inferTsType(sample, depth)}[]`;
  }
  if (value === null || value === undefined) return "unknown";
  if (typeof value === "object") return inferTsObject(value, depth);
  return typeof value;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
