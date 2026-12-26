# Parseer

Parseer is a Node.js web app for four conversions.

| Input | Output |
| --- | --- |
| XML | JSON |
| JSON | XML |
| XML | YAML |
| YAML | XML |

The browser editor accepts pasted or uploaded documents. You can copy the result or save it to a file. Add an XSD to validate the input XML or the XML generated from JSON or YAML.

## Run locally

Install Node.js 20 or later, then run these commands from the project directory.

```bash
npm ci
npm start
```

Open [Parseer](http://127.0.0.1:3000). Set `PORT` to use a different port, or run `npm run dev` to restart the server automatically when application code changes.

## Document format

JSON and YAML use the same structure. Each element has a `name`, an optional `attributes` object with string values, and an optional `children` array. A child is a text string or another element. The array preserves sibling order, repeated elements, and text interleaved with elements. Use quoted strings in YAML for text or attributes that look like numbers or booleans.

These snippets represent the same document in each format.

```xml
<catalog><book id="b1">Node.js Essentials</book></catalog>
```

```json
{
  "name": "catalog",
  "children": [
    {
      "name": "book",
      "attributes": { "id": "b1" },
      "children": ["Node.js Essentials"]
    }
  ]
}
```

```yaml
name: catalog
children:
  - name: book
    attributes:
      id: b1
    children:
      - Node.js Essentials
```

Namespace prefixes and declarations are carried in element and attribute names. The parser keeps element text, including whitespace and CDATA contents. Conversion omits XML declarations, comments, processing instructions, and CDATA delimiters. Generated XML may use different formatting and entity escaping. Use XML 1.0 and UTF-8 files. YAML input uses the core YAML types and rejects aliases and custom tags.

## XSD validation

Paste or upload a self-contained XSD 1.0 schema. For the catalog example, the following schema requires at least one `book` and an `id` on each book.

```xml
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
  <xs:element name="catalog">
    <xs:complexType>
      <xs:sequence>
        <xs:element name="book" maxOccurs="unbounded">
          <xs:complexType>
            <xs:simpleContent>
              <xs:extension base="xs:string">
                <xs:attribute name="id" type="xs:ID" use="required"/>
              </xs:extension>
            </xs:simpleContent>
          </xs:complexType>
        </xs:element>
      </xs:sequence>
    </xs:complexType>
  </xs:element>
</xs:schema>
```

Each input document and schema can be up to 1 MiB. XML documents can have up to 10,000 elements and 128 nesting levels. The XML parser rejects DTDs. Schema validation accepts a single schema without external schema files.

## HTTP API

Send `POST /api/convert` with a JSON body. The `sourceFormat` and `targetFormat` fields accept `xml`, `json`, and `yaml` according to the table above. The `input` field contains the document as a string. The optional `xsd` field contains the schema as a string.

```bash
curl http://127.0.0.1:3000/api/convert \
  -H 'Content-Type: application/json' \
  --data '{"sourceFormat":"xml","targetFormat":"json","input":"<catalog/>"}'
```

Successful responses have an `output` string and a boolean `validated`. The boolean is `true` when the XML passed XSD validation. Errors return an `error` string and an HTTP status code.
