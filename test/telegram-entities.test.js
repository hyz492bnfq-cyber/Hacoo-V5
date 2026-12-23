'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sanitizeTelegramEntities, remapTelegramEntities, isUtf16Boundary } = require('../lib/telegram-entities');
const { transformBoonbuyEntities } = require('../lib/boonbuy-affiliate-links');

const link = (offset, length, url = 'https://example.com/product') => ({ type: 'text_link', offset, length, url });

test('rejects UTF-16 offsets starting or ending inside an emoji', () => {
  const caption = 'A😀B';
  assert.equal(isUtf16Boundary(caption, 2), false);
  assert.deepEqual(sanitizeTelegramEntities(caption, [
    link(2, 1), link(1, 1), link(0, 2), link(1, 2), link(3, 1), link(-1, 1), link(3, 2), link(0, 0), null, link(0.5, 1)
  ]), [link(1, 2), link(3, 1)]);
});

test('repositions hidden URL and formatting after prefix and cleaning', () => {
  const source = '🔥  Produit\nAcheter ici';
  const final = '🛍️ Produit\n\nAcheter ici';
  const original = [link(source.indexOf('Acheter ici'), 'Acheter ici'.length), { type: 'bold', offset: source.indexOf('Produit'), length: 7 }];
  const output = remapTelegramEntities(source, final, original);
  assert.deepEqual(output, [link(final.indexOf('Acheter ici'), 11), { type: 'bold', offset: final.indexOf('Produit'), length: 7 }]);
  assert.equal(original[0].offset, source.indexOf('Acheter ici'));
});

test('consolidation uses each photo caption independently, including emojis and hidden links', () => {
  const one = '🔥 Produit';
  const two = '🎁 Voir le produit';
  const final = '🛍️ Produit\n🎁 Voir le produit\nhttps://example.com';
  const mapped = [
    ...remapTelegramEntities(one, final, [{ type: 'bold', offset: one.indexOf('Produit'), length: 7 }]),
    ...remapTelegramEntities(two, final, [link(two.indexOf('Voir le produit'), 15)])
  ];
  const entities = sanitizeTelegramEntities(final, transformBoonbuyEntities(final, mapped));
  assert.equal(final.slice(entities[0].offset, entities[0].offset + entities[0].length), 'Produit');
  assert.equal(final.slice(entities[1].offset, entities[1].offset + entities[1].length), 'Voir le produit');
  assert.ok(entities.some(entity => entity.type === 'url' && final.slice(entity.offset, entity.offset + entity.length) === 'https://example.com'));
});

test('never applies a stale hidden link to a removed or repeated ambiguous label', () => {
  assert.deepEqual(remapTelegramEntities('🛒 Acheter', '🎁 Coupon', [link(3, 7)]), []);
  assert.deepEqual(remapTelegramEntities('A Acheter', 'Acheter / Acheter', [link(2, 7)]), []);
  assert.deepEqual(remapTelegramEntities('Acheter Acheter', 'Acheter', [link(0, 7)]), []);
  assert.deepEqual(remapTelegramEntities('Acheter Acheter', '🔥 Acheter Acheter', [link(8, 7)]), [link(11, 7)]);
});

test('deduplicates equivalent spans and drops conflicting hidden links', () => {
  const a = link(0, 7);
  assert.deepEqual(sanitizeTelegramEntities('Acheter', [a, { ...a }]), [a]);
  assert.deepEqual(sanitizeTelegramEntities('Acheter', [a, link(0, 7, 'https://example.org')]), []);
});

test('unchanged text keeps original valid offsets and never modifies input entities', () => {
  const caption = '🧑‍💻 Test';
  const entity = Object.freeze(link(caption.indexOf('Test'), 4));
  assert.deepEqual(remapTelegramEntities(caption, caption, [entity]), [entity]);
});

test('stress: thousands of offsets never split a UTF-16 pair', () => {
  const text = '🎁🛒🧑‍💻👩🏽‍🚀abc'.repeat(25);
  for (let offset = 0; offset < text.length; offset++) {
    for (let length = 1; length <= 10; length++) {
      for (const entity of sanitizeTelegramEntities(text, [link(offset, length)])) {
        assert.ok(isUtf16Boundary(text, entity.offset));
        assert.ok(isUtf16Boundary(text, entity.offset + entity.length));
      }
    }
  }
});

test('keeps GramJS entity prototypes and distinguishes repeated labels by line', () => {
  class MessageEntityTextUrl {
    constructor(offset, url) { Object.assign(this, {offset, length: 4, url}); }
  }
  const source = 'Titre\nA Lien\nB Lien';
  const target = '🔥 Nouveau titre\nA Lien\nB Lien';
  const first = new MessageEntityTextUrl(source.indexOf('Lien'), 'https://example.com/a');
  const second = new MessageEntityTextUrl(source.lastIndexOf('Lien'), 'https://example.com/b');
  const result = remapTelegramEntities(source, target, [first, second]);
  assert.equal(result.length, 2);
  assert.ok(result.every(entity => entity instanceof MessageEntityTextUrl));
  assert.deepEqual(result.map(e => [e.offset, e.url]), [[target.indexOf('Lien'), first.url], [target.lastIndexOf('Lien'), second.url]]);
});
