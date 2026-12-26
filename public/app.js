"use strict";

const formats = {
  xml: { label: "XML", mime: "application/xml", accept: ".xml,application/xml,text/xml" },
  json: { label: "JSON", mime: "application/json", accept: ".json,application/json" },
  yaml: { label: "YAML", mime: "application/yaml", accept: ".yaml,.yml,application/yaml,text/yaml" },
};
const maxUploadBytes = 1024 * 1024;

const books = [
  { id: "bk-101", title: "The Last Orbit", author: "Maya Chen", price: "24.99" },
  { id: "bk-102", title: "Field Notes", author: "Daniel Reed", price: "18.50" },
];
const bookFields = ["title", "author", "price"];
const xmlExample = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<catalog currency="USD">',
  ...books.flatMap((book) => [
    '  <book id="' + book.id + '">',
    ...bookFields.map((field) => "    <" + field + ">" + book[field] + "</" + field + ">"),
    "  </book>",
  ]),
  "</catalog>",
].join("\n");

const treeExamples = {
  json: JSON.stringify({
    name: "catalog",
    attributes: { currency: "USD" },
    children: books.map((book) => ({
      name: "book",
      attributes: { id: book.id },
      children: bookFields.map((field) => ({ name: field, children: [book[field]] })),
    })),
  }, null, 2),
  yaml: [
    "name: catalog",
    "attributes:",
    "  currency: USD",
    "children:",
    ...books.flatMap((book) => [
      "  - name: book",
      "    attributes:",
      "      id: " + book.id,
      "    children:",
      ...bookFields.flatMap((field) => [
        "      - name: " + field,
        "        children:",
        "          - " + JSON.stringify(book[field]),
      ]),
    ]),
  ].join("\n"),
};

const compactExamples = {
  json: JSON.stringify({
    catalog: {
      "@currency": "USD",
      book: books.map(({ id, ...details }) => ({ "@id": id, ...details })),
    },
  }, null, 2),
  yaml: [
    "catalog:",
    "  '@currency': USD",
    "  book:",
    ...books.flatMap((book) => [
      "    - '@id': " + JSON.stringify(book.id),
      ...bookFields.map((field) => "      " + field + ": " + JSON.stringify(book[field])),
    ]),
  ].join("\n"),
};

const schemaExample = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">',
  '  <xs:element name="catalog">',
  "    <xs:complexType>",
  "      <xs:sequence>",
  '        <xs:element name="book" maxOccurs="unbounded">',
  "          <xs:complexType>",
  "            <xs:sequence>",
  '              <xs:element name="title" type="xs:string"/>',
  '              <xs:element name="author" type="xs:string"/>',
  '              <xs:element name="price" type="xs:decimal"/>',
  "            </xs:sequence>",
  '            <xs:attribute name="id" type="xs:string" use="required"/>',
  "          </xs:complexType>",
  "        </xs:element>",
  "      </xs:sequence>",
  '      <xs:attribute name="currency" type="xs:string" use="required"/>',
  "    </xs:complexType>",
  "  </xs:element>",
  "</xs:schema>",
].join("\n");

const tokenPatterns = {
  xml: /(?<comment><!--(?:(?!<!--|-->)[\s\S])*-->|<\?(?:(?!<\?|\?>)[\s\S])*\?>|<!\[CDATA\[(?:(?!<!\[CDATA\[|\]\]>)[\s\S])*\]\]>)|(?<tag><\/?[^<>\s/!?]+)|(?<key>(?<![\w.:-])[\w.:-]+(?=\s*=))|(?<string>"[^"<]*"|'[^'<]*')|(?<symbol>\/?>)/g,
  json: /(?<key>(?<!\\)"(?:\\.|[^"\\])*"(?=\s*:))|(?<string>(?<!\\)"(?:\\.|[^"\\])*")|(?<number>\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|(?<symbol>[{},[\]:])/g,
  yaml: /(?<comment>#[^\n]*)|(?<string>(?<!\\)"(?:\\.|[^"\\])*"|'[^']*')|(?<key>(?<![\w.-])[\w.-]+)(?=:[ \t]|:$)|(?<number>\b(?:true|false|null)\b|(?<![\d.-])-?\d+(?:\.\d+)?(?=[ \t]*$))|(?<symbol>:(?=[ \t]|$)|-(?=[ \t]))/gm,
};

const element = (id) => document.getElementById(id);
const form = element("converter");
const guide = element("guide");
const source = element("source");
const output = element("output");
const schema = element("schema");
const schemaPanel = element("schema-panel");
const representation = element("representation");
const representationControl = element("representation-control");
const sourceFile = element("source-file");
const schemaFile = element("schema-file");
const outputEmpty = element("output-empty");
const clearButton = element("clear-button");
const copyButton = element("copy-button");
const downloadButton = element("download-button");
const convertButton = element("convert-button");
const convertText = element("convert-text");
const validateButton = element("validate-button");
const validateText = element("validate-text");
const status = element("status");
const statusText = element("status-text");
const statusIcon = element("status-icon");

let sourceFormat = "xml";
let targetFormat = "json";
let pendingRequest = null;
const drafts = {};

function usesXml() {
  return sourceFormat === "xml" || targetFormat === "xml";
}

function currentExample() {
  if (sourceFormat === "xml") return xmlExample;
  const examples = usesXml() && representation.value === "tree" ? treeExamples : compactExamples;
  return examples[sourceFormat];
}

function connectEditor(input) {
  const highlight = element(input.id + "-highlight");
  const lines = element(input.id + "-lines");
  const count = element(input.id + "-count");
  const editor = input.closest(".editor");

  function syncScroll() {
    highlight.scrollTop = input.scrollTop;
    highlight.scrollLeft = input.scrollLeft;
    lines.parentElement.scrollTop = input.scrollTop;
  }

  input.addEventListener("scroll", syncScroll);

  return {
    update(format) {
      const value = input.value;
      const lineCount = value ? value.split("\n").length : 0;
      count.textContent = lineCount + (lineCount === 1 ? " line" : " lines");

      // Large documents stay editable without building a matching syntax DOM.
      const plain = value.length > 60_000 || lineCount > 2_000;
      editor.classList.toggle("editor-plain", plain);
      if (plain) {
        highlight.replaceChildren();
        lines.textContent = "";
        return;
      }

      const fragment = document.createDocumentFragment();
      let position = 0;
      for (const match of value.matchAll(tokenPatterns[format])) {
        const [token] = match;
        fragment.append(value.slice(position, match.index));
        const tokenElement = document.createElement("span");
        const kind = Object.keys(match.groups).find((key) => match.groups[key] !== undefined);
        tokenElement.className = "syntax-" + kind;
        tokenElement.textContent = token;
        fragment.append(tokenElement);
        position = match.index + token.length;
      }
      fragment.append(value.slice(position) + "\n");
      highlight.replaceChildren(fragment);
      lines.textContent = Array.from({ length: Math.max(1, lineCount) }, (_, index) => index + 1).join("\n");
      syncScroll();
    },
  };
}

const sourceEditor = connectEditor(source);
const outputEditor = connectEditor(output);

function setStatus(state, message) {
  const icons = { ready: "check", success: "check", loading: "zap", error: "alert" };
  status.dataset.state = state;
  statusText.textContent = message;
  statusIcon.setAttribute("href", "#i-" + icons[state]);
}

function markBusy(operation) {
  const busy = Boolean(operation);
  convertButton.disabled = busy;
  validateButton.disabled = busy;
  convertButton.setAttribute("aria-busy", String(operation === "convert"));
  validateButton.setAttribute("aria-busy", String(operation === "validate"));
  convertText.textContent = operation === "convert" ? "Converting…" : "Convert to " + formats[targetFormat].label;
  validateText.textContent = operation === "validate" ? "Validating…" : "Validate XML";
}

function setOutput(value) {
  output.value = value;
  output.scrollTop = 0;
  output.scrollLeft = 0;
  outputEmpty.hidden = Boolean(value);
  if (value) {
    output.removeAttribute("aria-describedby");
  } else {
    output.setAttribute("aria-describedby", "output-empty");
  }
  copyButton.disabled = !value;
  downloadButton.disabled = !value;
  outputEditor.update(targetFormat);
}

function cancelRequest() {
  pendingRequest?.abort();
  pendingRequest = null;
  markBusy(null);
}

function invalidateOutput() {
  cancelRequest();
  setOutput("");
  setStatus("ready", source.value.trim() ? "Ready to convert" : "Enter input to begin");
}

function updateSource() {
  drafts[sourceFormat] = source.value;
  clearButton.disabled = !source.value;
  sourceEditor.update(sourceFormat);
  invalidateOutput();
}

function setSource(value) {
  source.value = value;
  source.scrollTop = 0;
  source.scrollLeft = 0;
  updateSource();
}

function updateSchema() {
  const hasSchema = Boolean(schema.value.trim());
  const schemaState = element("schema-state");
  schemaState.textContent = hasSchema ? "Schema added" : "Optional";
  schemaState.toggleAttribute("data-active", hasSchema);
  element("schema-clear").disabled = !schema.value;
  if (usesXml()) {
    cancelRequest();
    setStatus("ready", hasSchema ? "Schema ready for validation" : "No schema added");
  }
}

function syncDirection() {
  const input = formats[sourceFormat];
  const result = formats[targetFormat];
  const sourceBadge = element("source-format");
  const outputBadge = element("output-format");
  sourceBadge.className = "format format-" + sourceFormat;
  sourceBadge.textContent = input.label;
  outputBadge.className = "format format-" + targetFormat;
  outputBadge.textContent = result.label;
  source.placeholder = "Paste " + input.label + " here or upload a file";
  sourceFile.accept = input.accept;
  representationControl.hidden = !usesXml();
  schemaPanel.hidden = !usesXml();
  element("schema-description").textContent = sourceFormat === "xml"
    ? "Validate the input XML against a schema."
    : "Validate the generated XML against a schema.";
  setSource(drafts[sourceFormat] ?? currentExample());
}

function changeDirection(nextSource, nextTarget, reverse = false) {
  if (nextSource === targetFormat && output.value && (reverse || drafts[nextSource] === undefined)) {
    drafts[nextSource] = output.value;
  }
  sourceFormat = nextSource;
  targetFormat = nextTarget;
  form.elements.direction.value = sourceFormat + ":" + targetFormat;
  syncDirection();
}

async function runRequest(endpoint, payload, operation, onSuccess) {
  const request = new AbortController();
  pendingRequest = request;
  markBusy(operation);
  setStatus("loading", operation === "convert" ? "Converting document…" : "Validating XML…");

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: request.signal,
    });
    if (pendingRequest !== request) return;

    const result = await response.json().catch(() => null);
    if (pendingRequest !== request) return;
    if (!response.ok || !result) {
      throw new Error(result?.error || "The server could not process this document.");
    }
    onSuccess(result);
  } catch (error) {
    if (pendingRequest === request) {
      const message = error instanceof TypeError ? "Could not reach the conversion server. Try again." : error.message;
      setStatus("error", message);
    }
  } finally {
    if (pendingRequest === request) {
      pendingRequest = null;
      markBusy(null);
    }
  }
}

async function convert() {
  if (pendingRequest) return;
  if (!source.value.trim()) {
    setStatus("error", "Enter " + formats[sourceFormat].label + " to convert.");
    source.focus();
    return;
  }

  setOutput("");
  const payload = { sourceFormat, targetFormat, input: source.value, representation: representation.value };
  if (usesXml() && schema.value.trim()) payload.xsd = schema.value;
  await runRequest("/api/convert", payload, "convert", (result) => {
    if (typeof result.output !== "string") throw new Error("The server did not return a converted document.");
    setOutput(result.output);
    setStatus("success", result.validated ? "Conversion complete · XSD validation passed" : "Conversion complete");
  });
}

async function validateXml() {
  if (pendingRequest || !usesXml()) return;
  if (!schema.value.trim()) {
    setStatus("error", "Paste or upload an XSD schema to validate XML.");
    schema.focus();
    return;
  }

  const fromInput = sourceFormat === "xml";
  const xml = fromInput ? source.value : output.value;
  if (!xml.trim()) {
    setStatus("error", fromInput ? "Enter XML to validate." : "Convert your document to XML first.");
    (fromInput ? source : convertButton).focus();
    return;
  }

  await runRequest("/api/validate", { input: xml, xsd: schema.value }, "validate", (result) => {
    if (result.validated !== true) throw new Error("The server did not confirm XSD validation.");
    setStatus("success", fromInput ? "Input XML passes XSD validation" : "Generated XML passes XSD validation");
  });
}

function bindUpload(fileInput, button, applyText) {
  button.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const [file] = fileInput.files;
    fileInput.value = "";
    if (!file) return;
    if (file.size > maxUploadBytes) {
      setStatus("error", "Choose a file no larger than 1 MiB.");
      return;
    }

    const selectedFormat = sourceFormat;
    try {
      const bytes = await file.arrayBuffer();
      const value = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      applyText(value, selectedFormat);
    } catch {
      setStatus("error", "Could not read " + file.name + ". Choose a UTF-8 text file.");
    }
  });
}

form.addEventListener("change", (event) => {
  if (event.target.name !== "direction") return;
  const [nextSource, nextTarget] = event.target.value.split(":");
  changeDirection(nextSource, nextTarget);
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void convert();
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !guide.open) {
    event.preventDefault();
    form.requestSubmit();
  }
});

source.addEventListener("input", updateSource);
schema.addEventListener("input", updateSchema);
representation.addEventListener("change", () => {
  if (source.value === treeExamples[sourceFormat] || source.value === compactExamples[sourceFormat]) {
    setSource(currentExample());
  } else {
    invalidateOutput();
  }
});
element("reverse-button").addEventListener("click", () => changeDirection(targetFormat, sourceFormat, true));
element("guide-button").addEventListener("click", () => guide.showModal());
element("example-button").addEventListener("click", () => setSource(currentExample()));
element("schema-example").addEventListener("click", () => {
  schema.value = schemaExample;
  updateSchema();
});
element("schema-demo").addEventListener("click", () => {
  setSource(currentExample());
  schema.value = schemaExample;
  updateSchema();
  setStatus("ready", "Example document and schema loaded");
});
validateButton.addEventListener("click", () => void validateXml());
element("schema-clear").addEventListener("click", () => {
  schema.value = "";
  updateSchema();
  schema.focus();
});
clearButton.addEventListener("click", () => {
  setSource("");
  source.focus();
});

bindUpload(sourceFile, element("source-upload"), (value, selectedFormat) => {
  if (selectedFormat === sourceFormat) {
    setSource(value);
  } else {
    drafts[selectedFormat] = value;
  }
});
bindUpload(schemaFile, element("schema-upload"), (value) => {
  schema.value = value;
  updateSchema();
});

copyButton.addEventListener("click", async () => {
  try {
    if (!navigator.clipboard) throw new Error("Clipboard unavailable");
    await navigator.clipboard.writeText(output.value);
    setStatus("success", "Output copied to clipboard");
  } catch {
    output.focus();
    output.select();
    if (document.execCommand("copy")) {
      copyButton.focus();
      setStatus("success", "Output copied to clipboard");
    } else {
      setStatus("error", "Automatic copying is unavailable. Copy the selected output with your keyboard.");
    }
  }
});

downloadButton.addEventListener("click", () => {
  const blob = new Blob([output.value], { type: formats[targetFormat].mime + ";charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "converted." + targetFormat;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

syncDirection();
void convert();
