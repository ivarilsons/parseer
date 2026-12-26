import { ParseOption, XmlDocument, XsdValidator } from 'libxml2-wasm';

const schemaNamespace = { xs: 'http://www.w3.org/2001/XMLSchema' };
const externalSchemaDirectives = '//xs:include | //xs:import | //xs:redefine | //xs:override';
const parseOptions = {
  encoding: 'utf-8',
  option: ParseOption.XML_PARSE_NO_XXE | ParseOption.XML_PARSE_NONET |
    ParseOption.XML_PARSE_NO_SYS_CATALOG,
};

function describeError(error) {
  const detail = error.details?.find(({ level }) => level >= 2);
  const message = (detail?.message || error.message).trim().slice(0, 400);
  const location = detail?.line > 0 ? ` at line ${detail.line}` : '';
  return message ? `${location}. ${message}` : `${location}.`;
}

function parseDocument(source, format) {
  let document;
  try {
    document = XmlDocument.fromString(source, parseOptions);
  } catch (error) {
    throw new Error(`Invalid ${format}${describeError(error)}`, { cause: error });
  }

  if (document.dtd) {
    document.dispose();
    throw new Error(`DOCTYPE declarations are disabled in ${format}.`);
  }
  return document;
}

export async function validateXml(xmlText, xsdText) {
  const xml = parseDocument(xmlText, 'XML');
  let schema;
  let validator;

  try {
    schema = parseDocument(xsdText, 'XSD');
    // A supplied schema must be self-contained.
    if (schema.get(externalSchemaDirectives, schemaNamespace)) {
      throw new Error('Use a self-contained XSD without include, import, redefine, or override directives.');
    }

    try {
      validator = XsdValidator.fromDoc(schema);
    } catch (error) {
      throw new Error(`Invalid XSD${describeError(error)}`, { cause: error });
    }

    try {
      validator.validate(xml);
    } catch (error) {
      throw new Error(`XML does not match the XSD${describeError(error)}`, { cause: error });
    }
  } finally {
    validator?.dispose();
    schema?.dispose();
    xml.dispose();
  }
}
