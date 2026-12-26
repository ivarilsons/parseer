# Parseer

Parseer is a Node.js web app for converting XML, JSON, and YAML and validating XML against an XSD schema.

| Format | Conversion targets |
| --- | --- |
| XML | JSON and YAML |
| JSON | XML and YAML |
| YAML | XML and JSON |

Paste a document, upload a file, or load an example in the browser. Copy or download the result, or use **Reverse** to move it into the input and reverse the conversion. Add an XSD to check XML during conversion or validate it directly without converting it.

## Run locally

Install Node.js 20 or later, then run these commands from the project directory.

```bash
npm ci
npm start
```

Open [Parseer](http://127.0.0.1:3000). Set `PORT` to use a different port, or run `npm run dev` to restart the server automatically when application code changes.

Run the automated tests with `npm test`.

## XML mapping

The browser uses the compact mapping by default for conversions involving XML. The root element becomes a named key, `@` prefixes attribute names, and arrays represent repeated sibling elements. Use `#text` when an element contains text and attributes. When text and child elements are interleaved or sibling order requires it, `#content` stores them in a single ordered array. Each array entry is a text string or an object with one child name.

This XML and its compact JSON and YAML representations can be used with the XSD example below.

```xml
<catalog currency="USD"><book id="b1"><title>Node.js Essentials</title></book><book id="b2"><title>Practical XML</title></book></catalog>
```

```json
{
  "catalog": {
    "@currency": "USD",
    "book": [
      { "@id": "b1", "title": "Node.js Essentials" },
      { "@id": "b2", "title": "Practical XML" }
    ]
  }
}
```

```yaml
catalog:
  "@currency": USD
  book:
    - "@id": b1
      title: Node.js Essentials
    - "@id": b2
      title: Practical XML
```

When you convert ordinary JSON or YAML to XML, an object with several top-level keys, an array, or a scalar is wrapped in `<root>`. For a top-level array, each entry becomes an `<item>` inside that root. Direct JSON ⇄ YAML conversion uses the original data structure.

Choose the ordered tree mapping to represent each element as an object with a `name`, optional `attributes` containing string values, and optional `children` containing strings and nested element objects in document order. It preserves whitespace within elements, repeated siblings, and text interleaved with markup. For either mapping, namespace prefixes and declarations are carried in element and attribute names. Conversion omits XML declarations, comments, processing instructions, and CDATA delimiters while keeping the CDATA text. Generated XML can use different formatting and entity escaping.

Use XML 1.0 and UTF-8 files. YAML input uses the core YAML types and rejects aliases and custom tags. Quote YAML values such as `"42"` or `"true"` when they should remain strings. For direct JSON ⇄ YAML conversion, represent non-finite values as quoted text.

## XSD validation

Paste or upload a self-contained XSD 1.0 schema. During conversion, Parseer checks the input XML or the XML generated from JSON or YAML. Use **Validate XML** to check the XML input or result on its own. The XSD panel also offers a matching example document and schema. The catalog schema below requires a `currency`, at least one `book`, and an `id` and a `title` for each book.

```xml
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
  <xs:element name="catalog">
    <xs:complexType>
      <xs:sequence>
        <xs:element name="book" maxOccurs="unbounded">
          <xs:complexType>
            <xs:sequence>
              <xs:element name="title" type="xs:string"/>
            </xs:sequence>
            <xs:attribute name="id" type="xs:ID" use="required"/>
          </xs:complexType>
        </xs:element>
      </xs:sequence>
      <xs:attribute name="currency" type="xs:string" use="required"/>
    </xs:complexType>
  </xs:element>
</xs:schema>
```

Each input document and schema can be up to 1 MiB. XML documents can have up to 10,000 elements and 128 nesting levels. The XML parser rejects DTDs. Schema validation accepts a single schema without external schema files.

## HTTP API

Send `POST /api/convert` with a JSON body containing `sourceFormat`, `targetFormat`, and `input`. Use `xml`, `json`, or `yaml` for the format names and pass the document as a string. Set `representation` to `compact` or `tree` for XML conversions. The API defaults to `tree`. Include the optional `xsd` string when either conversion format is XML.

```bash
curl http://127.0.0.1:3000/api/convert \
  -H 'Content-Type: application/json' \
  --data '{"sourceFormat":"xml","targetFormat":"json","representation":"compact","input":"<book id=\"b1\">Practical XML</book>"}'
```

Successful responses have an `output` string and a boolean `validated`. The boolean is `true` when the XML passed XSD validation. Errors return an `error` string and an HTTP status code.

Send `POST /api/validate` with `input` and `xsd` strings to validate XML independently. A valid document returns HTTP 200 with `{"validated":true}`. Invalid requests return HTTP 400, and XML or XSD errors return HTTP 422, with an `error` message in either case.
