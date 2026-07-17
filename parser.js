// 解析入口返回统一结构：value 是最终展示/复制的对象，strategy 用于告诉用户本次命中的解析路径。
// 解析顺序按“标准 JSON 优先、日志兜底提取”执行，避免对合法 JSON 做过度修正。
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

// JSON.parse 的结果可能还是字符串，例如 "{\"a\":1}" 被解成 '{"a":1}'。
// 这里继续解析内层结构，并兼容内层是 loose object 的日志片段。
function normalizeParsedValue(parsed, label) {
  if (typeof parsed !== "string") {
    return extractEmbeddedJson(parsed, label) || { value: parsed, strategy: label };
  }

  const nested = parsed.trim();
  if (!nested || (!nested.startsWith("{") && !nested.startsWith("["))) {
    throw new Error("解析结果是普通字符串，不是对象或数组。");
  }

  const parsedNested = tryParseStructuredValue(nested);
  if (parsedNested) {
    return {
      value: parsedNested.value,
      strategy: `${label} -> 内层 JSON`
    };
  }

  return {
    value: JSON.parse(nested),
    strategy: `${label} -> 内层 JSON`
  };
}

// 兼容完整日志对象：例如 msg = "接口入参:{\"a\":1}" 时，提取字段中的业务 JSON 作为主要输出。
function extractEmbeddedJson(value, label) {
  const matches = [];

  walkObject(value, (item, key) => {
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

// 从任意文本中提取第一个最可信的对象/数组片段。
// 支持标准 JSON 和 loose object，适用于 "prefix response body { a: 'x' }" 这类日志字段。
function parseJsonFromText(text) {
  const trimmed = text.trim();
  const direct = tryParseStructuredValue(trimmed);
  if (direct) return direct;

  const matches = [];
  for (const startIndex of findJsonStartIndexes(text)) {
    const source = sliceBalancedJson(text, startIndex);
    if (!source) continue;

    const parsed = tryParseStructuredValue(source);
    if (parsed) {
      matches.push({
        ...parsed,
        startIndex,
        endIndex: startIndex + source.length,
        score: scoreEmbeddedJsonCandidate(text, startIndex)
      });
    }
  }

  return selectBestParsedCandidate(matches);
}

// 多个对象片段同时存在时，按日志语义和位置打分选择。
// 例如 "prefix {a:1} response body {target:'yes'}" 应优先输出 response body 后的业务对象。
function selectBestParsedCandidate(matches) {
  if (!matches.length) return null;

  matches.forEach((match) => {
    const containerCount = matches.filter(
      (candidate) => candidate.startIndex < match.startIndex && candidate.endIndex >= match.endIndex
    ).length;
    match.score -= containerCount * 80;
  });

  matches.sort((left, right) => {
    if (right.score !== left.score) return right.score - left.score;
    if (right.source.length !== left.source.length) return right.source.length - left.source.length;
    return left.startIndex - right.startIndex;
  });

  return matches[0];
}

// 打分口径偏业务日志：response body > request body > 中文入参 > 普通 body。
// 只读取候选左侧一小段上下文，避免后文内容误导当前对象归属。
function scoreEmbeddedJsonCandidate(text, startIndex) {
  const context = text.slice(Math.max(0, startIndex - 100), startIndex).toLowerCase();
  let score = 0;

  if (/response\s*body/.test(context)) score += 120;
  if (/request\s*body/.test(context)) score += 100;
  if (/接口入参|请求入参|入参/.test(context)) score += 90;
  if (/\bbody\b/.test(context)) score += 40;
  if (/[:：,，]\s*$/.test(context)) score += 10;

  return score;
}

function tryParseStructuredValue(source) {
  return tryParseJsonValue(source) || tryParseLooseObjectValue(source);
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

// 从指定 { 或 [ 开始截取括号平衡的片段。
// 必须识别单双引号字符串，否则字符串里的 } 或 ] 会被误判成对象结束。
function sliceBalancedJson(text, startIndex) {
  const opener = text[startIndex];
  const closerByOpener = { "{": "}", "[": "]" };
  const stack = [closerByOpener[opener]];
  let quoteChar = "";
  let escaped = false;

  for (let index = startIndex + 1; index < text.length; index += 1) {
    const char = text[index];

    if (quoteChar) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === quoteChar) {
        quoteChar = "";
      }
      continue;
    }

    if (char === '"' || char === "'") {
      quoteChar = char;
      continue;
    }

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

// 遍历完整对象树，给日志字段提取和后续扩展复用；key 保留当前叶子字段名。
function walkObject(value, visitor, key = "") {
  visitor(value, key);

  if (Array.isArray(value)) {
    value.forEach((item, index) => walkObject(item, visitor, `${key}[${index}]`));
    return;
  }

  if (value && typeof value === "object") {
    Object.entries(value).forEach(([childKey, item]) => walkObject(item, visitor, childKey));
  }
}
