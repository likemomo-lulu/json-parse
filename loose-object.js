// 兼容日志里的 JS 对象字面量：未加引号的 key、单引号字符串、尾逗号。
// 只做字符串归一化和 JSON.parse，不执行输入内容。
function tryParseLooseObjectValue(source) {
  if (!source.startsWith("{") && !source.startsWith("[")) {
    return null;
  }

  try {
    const normalized = normalizeLooseObjectLiteral(source);
    const value = JSON.parse(normalized);

    if (value && typeof value === "object") {
      return { source, value };
    }
  } catch {
    return null;
  }

  return null;
}

// loose object 归一化顺序固定：先把单引号字符串变成合法 JSON 字符串，
// 再补 key 引号，最后移除尾逗号，避免后两步误处理字符串内容。
function normalizeLooseObjectLiteral(source) {
  return removeTrailingCommas(quoteUnquotedKeys(convertSingleQuotedStrings(source)));
}

// 只转换单引号字符串，双引号字符串原样保留。
// 这样可以兼容 { name: 'Ada' }，也不会破坏已经合法的 "text" 内容。
function convertSingleQuotedStrings(source) {
  let result = "";
  let index = 0;
  let inDoubleString = false;
  let doubleEscaped = false;

  while (index < source.length) {
    const char = source[index];

    if (inDoubleString) {
      result += char;

      if (doubleEscaped) {
        doubleEscaped = false;
      } else if (char === "\\") {
        doubleEscaped = true;
      } else if (char === '"') {
        inDoubleString = false;
      }

      index += 1;
      continue;
    }

    if (char === '"') {
      inDoubleString = true;
      result += char;
      index += 1;
      continue;
    }

    if (char !== "'") {
      result += char;
      index += 1;
      continue;
    }

    const parsedString = readSingleQuotedString(source, index + 1);
    result += JSON.stringify(parsedString.value);
    index = parsedString.nextIndex;
  }

  return result;
}

// 读取单引号字符串时手动处理转义字符，避免字符串中的 }、,、: 影响外层对象解析。
function readSingleQuotedString(source, startIndex) {
  let value = "";

  for (let index = startIndex; index < source.length; index += 1) {
    const char = source[index];

    if (char === "\\") {
      const escapedValue = readEscapedChar(source, index + 1);
      value += escapedValue.value;
      index = escapedValue.nextIndex - 1;
      continue;
    }

    if (char === "'") {
      return {
        value,
        nextIndex: index + 1
      };
    }

    value += char;
  }

  throw new Error("单引号字符串未闭合");
}

// 支持日志里常见的 JS 字符串转义，尤其是 \uXXXX 和 \xXX，防止中文 unicode 被当成普通文本。
function readEscapedChar(source, startIndex) {
  const char = source[startIndex];

  if (char === undefined) {
    return {
      value: "\\",
      nextIndex: startIndex
    };
  }

  if (char === "u") {
    const hex = source.slice(startIndex + 1, startIndex + 5);
    if (/^[\da-fA-F]{4}$/.test(hex)) {
      return {
        value: String.fromCharCode(parseInt(hex, 16)),
        nextIndex: startIndex + 5
      };
    }
  }

  if (char === "x") {
    const hex = source.slice(startIndex + 1, startIndex + 3);
    if (/^[\da-fA-F]{2}$/.test(hex)) {
      return {
        value: String.fromCharCode(parseInt(hex, 16)),
        nextIndex: startIndex + 3
      };
    }
  }

  return {
    value: decodeEscapedChar(char),
    nextIndex: startIndex + 1
  };
}

function decodeEscapedChar(char) {
  const escapeMap = {
    b: "\b",
    f: "\f",
    n: "\n",
    r: "\r",
    t: "\t",
    v: "\v"
  };

  return escapeMap[char] || char;
}

// 给未加引号的对象 key 补双引号，只在对象开头或逗号后尝试匹配 key。
// 该口径不支持带连字符的裸 key，遇到无法确认的内容会保持原样并交给 JSON.parse 失败。
function quoteUnquotedKeys(source) {
  let result = "";
  let index = 0;
  let inString = false;
  let escaped = false;

  while (index < source.length) {
    const char = source[index];

    if (inString) {
      result += char;

      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }

      index += 1;
      continue;
    }

    if (char === '"') {
      inString = true;
      result += char;
      index += 1;
      continue;
    }

    if (char !== "{" && char !== ",") {
      result += char;
      index += 1;
      continue;
    }

    result += char;
    index += 1;

    const keyMatch = readUnquotedKey(source, index);
    if (!keyMatch) continue;

    result += source.slice(index, keyMatch.keyStart);
    result += JSON.stringify(keyMatch.key);
    result += source.slice(keyMatch.keyEnd, keyMatch.colonIndex + 1);
    index = keyMatch.colonIndex + 1;
  }

  return result;
}

function readUnquotedKey(source, startIndex) {
  let cursor = startIndex;

  while (/\s/.test(source[cursor] || "")) {
    cursor += 1;
  }

  const keyStart = cursor;
  if (!/[A-Za-z_$]/.test(source[cursor] || "")) {
    return null;
  }

  cursor += 1;
  while (/[\w$]/.test(source[cursor] || "")) {
    cursor += 1;
  }

  const keyEnd = cursor;
  while (/\s/.test(source[cursor] || "")) {
    cursor += 1;
  }

  if (source[cursor] !== ":") {
    return null;
  }

  return {
    key: source.slice(keyStart, keyEnd),
    keyStart,
    keyEnd,
    colonIndex: cursor
  };
}

// 移除对象或数组闭合前的尾逗号，例如 { a: 1, } 和 [1, 2,]。
// 字符串内部的逗号不处理，避免改坏用户原始值。
function removeTrailingCommas(source) {
  let result = "";
  let index = 0;
  let inString = false;
  let escaped = false;

  while (index < source.length) {
    const char = source[index];

    if (inString) {
      result += char;

      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }

      index += 1;
      continue;
    }

    if (char === '"') {
      inString = true;
      result += char;
      index += 1;
      continue;
    }

    if (char === ",") {
      let cursor = index + 1;
      while (/\s/.test(source[cursor] || "")) {
        cursor += 1;
      }

      if (source[cursor] === "}" || source[cursor] === "]") {
        index += 1;
        continue;
      }
    }

    result += char;
    index += 1;
  }

  return result;
}
