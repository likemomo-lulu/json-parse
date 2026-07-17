const sampleInput =
  '{\\"inquireOrderId\\":\\"MOCK-INQUIRE-001\\",\\"partRemark\\":\\"示例备注\\",\\"partList\\":[{\\"fitsName\\":\\"测试配件A\\",\\"fitsCode\\":\\"MOCK-FIT-001\\",\\"quality\\":\\"示例品质\\",\\"originalCode\\":\\"MOCK-OE-001\\",\\"price\\":\\"123.45\\",\\"fitsRemark\\":\\"仅用于演示\\",\\"supplierName\\":\\"示例供应商\\",\\"supplierContactName\\":\\"测试联系人\\",\\"supplierPhone\\":\\"00000000000\\",\\"socialCreditCode\\":\\"MOCK-CREDIT-CODE\\"}]}';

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
  toastTimer: null
};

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

function showToast(message) {
  window.clearTimeout(state.toastTimer);
  dom.toast.textContent = message;
  dom.toast.classList.add("show");
  state.toastTimer = window.setTimeout(() => dom.toast.classList.remove("show"), 1800);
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
