import assert from 'node:assert/strict';
import test from 'node:test';
import { convertDocument } from '../lib/conversion.js';

test('compact conversion groups repeated elements and omits indentation', () => {
  const xml = '<catalog>\n  <book id="01">First</book>\n  <book id="02">Second</book>\n</catalog>';
  const { output } = convertDocument('xml', 'json', xml, 'compact');

  assert.deepEqual(JSON.parse(output), {
    catalog: {
      book: [
        { '@id': '01', '#text': 'First' },
        { '@id': '02', '#text': 'Second' },
      ],
    },
  });
});

test('compact XML round trip preserves namespace prefixes and mixed content', () => {
  const original = '<b:note xmlns:b="urn:books">Read <b:title>A &amp; B</b:title> today.</b:note>';
  const { output } = convertDocument('xml', 'json', original, 'compact');

  assert.deepEqual(JSON.parse(output), {
    'b:note': {
      '@xmlns:b': 'urn:books',
      '#content': ['Read ', { 'b:title': 'A & B' }, ' today.'],
    },
  });
  const { xml } = convertDocument('json', 'xml', output, 'compact');
  assert.equal(xml, original);
});

test('compact conversion preserves interleaved repeated siblings', () => {
  const original = '<root><a>1</a><b>2</b><a>3</a></root>';
  const { output } = convertDocument('xml', 'yaml', original, 'compact');
  const { xml } = convertDocument('yaml', 'xml', output, 'compact');

  assert.equal(xml, original);
});

test('compact conversion accepts ordinary objects and wraps top-level arrays', () => {
  const object = convertDocument('json', 'xml', '{"note":{"read":false,"count":2}}', 'compact');
  assert.equal(object.xml, '<note><read>false</read><count>2</count></note>');

  const array = convertDocument('yaml', 'xml', '- first\n- second\n', 'compact');
  assert.equal(array.xml, '<root><item>first</item><item>second</item></root>');
});

test('JSON and YAML convert directly without changing scalar types', () => {
  const document = ['01', 1, false, null, { nested: [true] }];
  const yaml = convertDocument('json', 'yaml', JSON.stringify(document));
  const json = convertDocument('yaml', 'json', yaml.output);

  assert.equal(yaml.xml, null);
  assert.equal(json.xml, null);
  assert.deepEqual(JSON.parse(json.output), document);
});

test('direct conversion rejects non-finite numbers', () => {
  assert.throws(() => convertDocument('yaml', 'json', 'number: .inf'), /finite numbers/);
  assert.throws(() => convertDocument('json', 'yaml', '{"number": 1e999}'), /finite numbers/);
});

test('ordered tree stays the default for existing API callers', () => {
  const original = '<root>\n  <item/>\n</root>';
  const { output } = convertDocument('xml', 'json', original);

  assert.deepEqual(JSON.parse(output), { name: 'root', children: ['\n  ', { name: 'item' }, '\n'] });
  assert.equal(convertDocument('json', 'xml', output).xml, original);
});
