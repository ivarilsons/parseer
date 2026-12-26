import { SaxesParser } from 'saxes';
import { parseDocument, stringify as stringifyYaml } from 'yaml';

const MAX_DEPTH = 128;
const MAX_ELEMENTS = 10_000;
const ELEMENT_FIELDS = new Set(['name', 'attributes', 'children']);
const STRUCTURED_FORMATS = new Set(['json', 'yaml']);
const XML_NON_WHITESPACE = /[^ \t\n\r]/u;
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

function writeStructured(format, document) {
  return format === 'json'
    ? `${JSON.stringify(document, null, 2)}\n`
    : stringifyYaml(document, { lineWidth: 0 });
}

function assertFiniteNumbers(value) {
  const pending = [value];
  while (pending.length > 0) {
    const current = pending.pop();
    if (typeof current === 'number' && !Number.isFinite(current)) {
      throw new Error('Conversion requires finite numbers. Use a quoted string for a non-finite value.');
    }
    if (typeof current === 'object' && current !== null) {
      for (const nested of Object.values(current)) pending.push(nested);
    }
  }
}

function compactElementValue({ attributes, children = [] }, inheritedSpace = false) {
  const preserveSpace = attributes?.['xml:space'] === 'preserve' ||
    (inheritedSpace && attributes?.['xml:space'] !== 'default');
  const attributeEntries = Object.entries(attributes ?? {})
    .map(([name, value]) => [`@${name}`, value]);
  const elements = children.filter((child) => typeof child !== 'string');
  const text = children.filter((child) => typeof child === 'string');

  if (elements.length === 0) {
    if (attributeEntries.length === 0) return text.join('');
    if (text.length > 0) attributeEntries.push(['#text', text.join('')]);
    return Object.fromEntries(attributeEntries);
  }

  const hasMixedText = text.some((value) => preserveSpace || XML_NON_WHITESPACE.test(value));
  const groups = new Map();
  let previousName;
  let interleaved = false;
  for (const element of elements) {
    if (groups.has(element.name)) {
      if (element.name !== previousName) interleaved = true;
      groups.get(element.name).push(element);
    } else {
      groups.set(element.name, [element]);
    }
    previousName = element.name;
  }

  if (hasMixedText || interleaved) {
    const content = (hasMixedText ? children : elements).map((child) => {
      if (typeof child === 'string') return child;
      return { [child.name]: compactElementValue(child, preserveSpace) };
    });
    return Object.fromEntries([...attributeEntries, ['#content', content]]);
  }

  for (const [name, siblings] of groups) {
    const values = siblings.map((child) => compactElementValue(child, preserveSpace));
    attributeEntries.push([name, values.length === 1 ? values[0] : values]);
  }
  return Object.fromEntries(attributeEntries);
}

function compactScalar(value, path) {
  if (typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) {
    return String(value);
  }
  throw new Error(`${path} must be a string, a finite number, or a boolean.`);
}

function expandCompact(document) {
  const rootEntries = isRecord(document) ? Object.entries(document) : [];
  const [first] = rootEntries;
  const hasNamedRoot = rootEntries.length === 1 && !/^[@#]/u.test(first[0]);
  const [rootName, rootValue] = hasNamedRoot ? first : ['root', document];
  let elementCount = 0;

  function expandElement(name, value, depth, path) {
    if (depth > MAX_DEPTH) throw new Error(`XML cannot be nested more than ${MAX_DEPTH} levels.`);
    elementCount += 1;
    if (elementCount > MAX_ELEMENTS) {
      throw new Error(`XML cannot contain more than ${MAX_ELEMENTS} elements.`);
    }

    assertSafeName(name, path);
    const element = { name };
    const child = (key, childValue, childPath) => expandElement(key, childValue, depth + 1, childPath);
    if (value === null) return element;
    if (Array.isArray(value)) {
      element.children = value.map((item, index) => child('item', item, `${path}[${index}]`));
      return element;
    }
    if (!isRecord(value)) {
      element.children = [compactScalar(value, path)];
      return element;
    }

    const entries = Object.entries(value);
    const attributes = [];
    const children = [];
    if (Object.hasOwn(value, '#content') &&
        entries.some(([key]) => key !== '#content' && !key.startsWith('@'))) {
      throw new Error(`${path} cannot combine #content with #text or named children.`);
    }

    for (const [key, entry] of entries) {
      const entryPath = `${path}.${key}`;
      if (key.startsWith('@')) {
        attributes.push([key.slice(1), compactScalar(entry, entryPath)]);
      } else if (key === '#text') {
        if (entry !== null) children.push(compactScalar(entry, entryPath));
      } else if (key === '#content') {
        if (!Array.isArray(entry)) throw new Error(`${entryPath} must be an array.`);
        for (let index = 0; index < entry.length; index += 1) {
          const item = entry[index];
          if (typeof item === 'string') {
            children.push(item);
            continue;
          }
          const itemEntries = isRecord(item) ? Object.entries(item) : [];
          if (itemEntries.length !== 1) {
            throw new Error(`${entryPath}[${index}] must be text or an object with one element name.`);
          }
          const [[itemName, itemValue]] = itemEntries;
          children.push(child(itemName, itemValue, `${entryPath}[${index}].${itemName}`));
        }
      } else if (Array.isArray(entry)) {
        for (let index = 0; index < entry.length; index += 1) {
          children.push(child(key, entry[index], `${entryPath}[${index}]`));
        }
      } else {
        children.push(child(key, entry, entryPath));
      }
    }

    if (attributes.length > 0) element.attributes = Object.fromEntries(attributes);
    if (children.length > 0) element.children = children;
    return element;
  }

  return expandElement(rootName, rootValue, 1, rootName);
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

export function convertDocument(sourceFormat, targetFormat, input, representation = 'tree') {
  const validSource = sourceFormat === 'xml' || STRUCTURED_FORMATS.has(sourceFormat);
  const validTarget = targetFormat === 'xml' || STRUCTURED_FORMATS.has(targetFormat);
  if (!validSource || !validTarget || sourceFormat === targetFormat) {
    throw new Error('Choose two different formats from XML, JSON and YAML.');
  }
  if (representation !== 'tree' && representation !== 'compact') {
    throw new Error('Choose the tree or compact XML representation.');
  }
  if (typeof input !== 'string' || !input.trim()) {
    throw new Error(`Enter ${sourceFormat.toUpperCase()} to convert.`);
  }

  if (sourceFormat === 'xml') {
    const document = parseXml(input);
    const output = representation === 'compact'
      ? { [document.name]: compactElementValue(document) }
      : document;
    return { output: writeStructured(targetFormat, output), xml: input };
  }

  const document = parseStructured(sourceFormat, input);
  if (targetFormat !== 'xml') {
    assertFiniteNumbers(document);
    return { output: writeStructured(targetFormat, document), xml: null };
  }

  const tree = representation === 'compact' ? expandCompact(document) : document;
  if (!isRecord(tree)) throw new Error('Document must be an object with a name.');
  const xml = serializeElement(tree);
  parseXml(xml);
  return { output: xml, xml };
}
