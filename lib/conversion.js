import { SaxesParser } from 'saxes';
import { parseDocument, stringify as stringifyYaml } from 'yaml';

const MAX_DEPTH = 128;
const MAX_ELEMENTS = 10_000;
const ELEMENT_FIELDS = new Set(['name', 'attributes', 'children']);
const XML_ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  '\t': '&#x9;',
  '\n': '&#xA;',
  '\r': '&#xD;',
};

function parseXml(xml) {
  const parser = new SaxesParser({ xmlns: true });
  const stack = [];
  let root;
  let elementCount = 0;

  parser.on('error', (error) => {
    throw new Error(`Invalid XML: ${error.message}`);
  });
  parser.on('doctype', () => {
    throw new Error('XML DOCTYPE declarations are not supported.');
  });
  parser.on('xmldecl', ({ version }) => {
    if (version !== '1.0') throw new Error('Use XML version 1.0.');
  });
  parser.on('opentag', ({ name, attributes }) => {
    if (stack.length >= MAX_DEPTH) {
      throw new Error(`XML cannot be nested more than ${MAX_DEPTH} levels.`);
    }
    elementCount += 1;
    if (elementCount > MAX_ELEMENTS) {
      throw new Error(`XML cannot contain more than ${MAX_ELEMENTS} elements.`);
    }

    const element = { name };
    const entries = Object.entries(attributes);
    if (entries.length > 0) {
      element.attributes = Object.fromEntries(entries.map(([key, attribute]) => [key, attribute.value]));
    }

    const parent = stack.at(-1);
    if (parent) {
      parent.children ??= [];
      parent.children.push(element);
    } else {
      root = element;
    }
    stack.push(element);
  });
  parser.on('closetag', () => stack.pop());

  const appendText = (text) => {
    const element = stack.at(-1);
    if (!element || text.length === 0) return;

    element.children ??= [];
    const previous = element.children.at(-1);
    if (typeof previous === 'string') {
      element.children[element.children.length - 1] = previous + text;
    } else {
      element.children.push(text);
    }
  };
  parser.on('text', appendText);
  parser.on('cdata', appendText);
  parser.write(xml).close();

  return root;
}

function parseStructured(format, input) {
  try {
    if (format === 'json') return JSON.parse(input.replace(/^\uFEFF/u, ''));

    const document = parseDocument(input, {
      schema: 'core',
      merge: false,
      resolveKnownTags: false,
      stringKeys: true,
    });
    const issue = document.errors[0] ?? document.warnings[0];
    if (issue) throw issue;

    return document.toJS({ maxAliasCount: 0 });
  } catch (error) {
    throw new Error(`Invalid ${format.toUpperCase()}: ${error.message}`);
  }
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertSafeName(name, path) {
  // Block markup delimiters before interpolation. Saxes checks the full XML name grammar.
  if (typeof name !== 'string' || !name || /[\u0000-\u0020<>&"'=/?]/u.test(name)) {
    throw new Error(`${path} must be an XML name.`);
  }
}

function serializeElement(element, path = 'Document', depth = 1) {
  if (depth > MAX_DEPTH) throw new Error(`XML cannot be nested more than ${MAX_DEPTH} levels.`);
  if (Object.keys(element).some((key) => !ELEMENT_FIELDS.has(key))) {
    throw new Error(`${path} may contain only name, attributes and children.`);
  }

  const { name, attributes = {}, children = [] } = element;
  assertSafeName(name, `${path}.name`);
  if (!isRecord(attributes)) throw new Error(`${path}.attributes must be an object.`);
  if (!Array.isArray(children)) throw new Error(`${path}.children must be an array.`);

  const attributeMarkup = Object.entries(attributes).map(([key, value]) => {
    assertSafeName(key, `${path} attribute name`);
    if (typeof value !== 'string') throw new Error(`${path} attribute "${key}" must be a string.`);

    const escaped = value.replace(/[&<>"\t\n\r]/gu, (character) => XML_ESCAPES[character]);
    return ` ${key}="${escaped}"`;
  }).join('');

  if (children.length === 0) return `<${name}${attributeMarkup}/>`;

  const content = children.map((child, index) => {
    if (typeof child === 'string') {
      return child.replace(/[&<>\r]/gu, (character) => XML_ESCAPES[character]);
    }

    const childPath = `${path}.children[${index}]`;
    if (!isRecord(child)) throw new Error(`${childPath} must be a string or an element object.`);
    return serializeElement(child, childPath, depth + 1);
  }).join('');

  return `<${name}${attributeMarkup}>${content}</${name}>`;
}

export function convertDocument(sourceFormat, targetFormat, input) {
  const convertingFromXml = sourceFormat === 'xml' && ['json', 'yaml'].includes(targetFormat);
  const convertingToXml = ['json', 'yaml'].includes(sourceFormat) && targetFormat === 'xml';
  if (!convertingFromXml && !convertingToXml) {
    throw new Error('Choose XML to JSON, JSON to XML, XML to YAML, or YAML to XML.');
  }
  if (typeof input !== 'string' || !input.trim()) {
    throw new Error(`Enter ${sourceFormat.toUpperCase()} to convert.`);
  }

  if (convertingFromXml) {
    const document = parseXml(input);
    const output = targetFormat === 'json'
      ? `${JSON.stringify(document, null, 2)}\n`
      : stringifyYaml(document, { lineWidth: 0 });
    return { output, xml: input };
  }

  const document = parseStructured(sourceFormat, input);
  if (!isRecord(document)) throw new Error('Document must be an object with a name.');
  const xml = serializeElement(document);
  parseXml(xml);
  return { output: xml, xml };
}
