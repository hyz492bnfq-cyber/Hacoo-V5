'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Api } = require('telegram');
const { HTMLParser } = require('telegram/extensions/html');
const { _parseMessageText } = require('telegram/client/messageParse');

function capturedEntity(text, entity) {
  return text.slice(entity.offset, entity.offset + entity.length);
}

test('updated HTML parser preserves Telegram hyperlinks and UTF-16 formatting', async () => {
  const html = '🎁 <b>Bonjour</b> <a href="https://example.org/product?id=123&amp;invite_code=ABC">Lien 🛒</a> <i>déjà</i>';
  const [text, entities] = await _parseMessageText({}, html, 'html');
  assert.equal(text, '🎁 Bonjour Lien 🛒 déjà');
  const link = entities.find(e => e instanceof Api.MessageEntityTextUrl);
  const bold = entities.find(e => e instanceof Api.MessageEntityBold);
  const italic = entities.find(e => e instanceof Api.MessageEntityItalic);
  assert.equal(entities.length, 3);
  assert.equal(capturedEntity(text, link), 'Lien 🛒');
  assert.equal(link.url, 'https://example.org/product?id=123&invite_code=ABC');
  assert.equal(capturedEntity(text, bold), 'Bonjour');
  assert.equal(capturedEntity(text, italic), 'déjà');
  assert.equal(bold.offset, 3); // Emoji + space, in UTF-16.
});

test('updated parser preserves escaped text, nested styles and Telegram code blocks', () => {
  const [text, entities] = HTMLParser.parse('a &amp; b &lt; c &#x1f381; <b>A<i>B</i>C</b> <spoiler>secret</spoiler> <pre><code class="language-js">let x=1;</code></pre>');
  assert.equal(text, 'a & b < c 🎁 ABC secret let x=1;');
  const bold = entities.find(e => e instanceof Api.MessageEntityBold);
  const italic = entities.find(e => e instanceof Api.MessageEntityItalic);
  const spoiler = entities.find(e => e instanceof Api.MessageEntitySpoiler);
  const code = entities.find(e => e instanceof Api.MessageEntityPre);
  assert.equal(capturedEntity(text, bold), 'ABC');
  assert.equal(capturedEntity(text, italic), 'B');
  assert.equal(capturedEntity(text, spoiler), 'secret');
  assert.equal(capturedEntity(text, code), 'let x=1;');
  assert.equal(code.language, 'js');
});

test('patched transitive packages are installed without downgrading Telegram or sharp', () => {
  const lock = require('../package-lock.json');
  const versions = lock.packages;
  const minimumVersions = [['telegram', [2, 26, 22]], ['sharp', [0, 35, 5]], ['htmlparser2', [11, 0, 0]], ['domutils', [4, 1, 0]], ['semver', [7, 8, 6]]];
  for (const [name, min] of minimumVersions) {
    const matches = Object.entries(versions).filter(([key]) => key.endsWith('/node_modules/' + name) || key === 'node_modules/' + name);
    assert.ok(matches.length > 0, name + ' must be installed');
    for (const [, value] of matches) {
      const actual = value.version.split('.').map(Number);
      assert.ok(actual[0] > min[0] || (actual[0] === min[0] && (actual[1] > min[1] || (actual[1] === min[1] && actual[2] >= min[2]))), name + ' must be at least ' + min.join('.'));
    }
  }
});
