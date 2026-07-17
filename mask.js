// 敏感字段口径：只处理日志里常见的个人联系方式、联系人、证件号和统一社会信用代码。
// 不把所有 *Name 都脱敏，避免误伤 fitsName、supplierName 这类业务名称。
const sensitiveKeyRules = [
  /phone/i,
  /mobile/i,
  /tel/i,
  /contact.*name/i,
  /^contactNumber$/i,
  /contact.*person/i,
  /person.*name/i,
  /socialCreditCode/i,
  /credit/i,
  /idCard/i,
  /identity/i
];

// 递归保留原对象结构，只替换敏感叶子字段，供格式化输出和复制结果复用。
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

  if (/contact.*name/i.test(parentKey) || /contact.*person/i.test(parentKey) || /person.*name/i.test(parentKey)) {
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
