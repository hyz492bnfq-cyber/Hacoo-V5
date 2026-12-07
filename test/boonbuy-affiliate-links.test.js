'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  BOONBUY_CTA,
  BOONBUY_REGISTER_URL,
  replaceInviteValue,
  transformBoonbuyPublication,
  transformBoonbuyEntities
} = require('../lib/boonbuy-affiliate-links');

test('remplace uniquement la valeur SASHIMI après le signe égal', () => {
  assert.equal(replaceInviteValue('https://boonbuy.com/register?inviteCode=SASHIMI&src=telegram'), 'https://boonbuy.com/register?inviteCode=IEQE8XJJY&src=telegram');
  assert.equal(replaceInviteValue('https://example.com/?x=SASHIMI'), 'https://example.com/?x=IEQE8XJJY');
  assert.equal(replaceInviteValue('https://example.com/SASHIMI'), 'https://example.com/SASHIMI');
});

test('ajoute une seule ligne coupon cliquable aux publications Boonbuy', () => {
  const input = '💯 BEST SPREADSHEET 💯\n📌 Article : chaussures\n🔗 Boonbuy Link\nhttps://boonbuy.com/register?inviteCode=SASHIMI';
  const result = transformBoonbuyPublication(input);
  assert.equal(result.text, input.replace('inviteCode=SASHIMI', 'inviteCode=IEQE8XJJY') + '\n\n' + BOONBUY_CTA);
  assert.equal(result.hasBoonbuyLink, true);
  assert.equal(transformBoonbuyPublication(result.text).text, result.text, 'ne duplique pas la ligne lors d une seconde transformation');
});

test('rend la phrase coupon cliquable et conserve les autres entités', () => {
  const text = 'Boonbuy\n' + BOONBUY_CTA;
  const source = [{ type: 'text_link', offset: 0, length: 7, url: 'https://boonbuy.com/register?inviteCode=SASHIMI' }];
  const entities = transformBoonbuyEntities(text, source);
  assert.equal(entities[0].url, 'https://boonbuy.com/register?inviteCode=IEQE8XJJY');
  const cta = entities.find(entity => entity.offset === text.lastIndexOf(BOONBUY_CTA));
  assert.deepEqual(cta, {
    type: 'text_link',
    offset: text.lastIndexOf(BOONBUY_CTA),
    length: BOONBUY_CTA.length,
    url: BOONBUY_REGISTER_URL
  });
});

test('ne modifie pas une publication sans lien Boonbuy', () => {
  const input = 'Une publication ordinaire avec https://example.com/?ref=SASHIMI';
  const result = transformBoonbuyPublication(input);
  assert.equal(result.text, 'Une publication ordinaire avec https://example.com/?ref=IEQE8XJJY');
  assert.equal(result.hasBoonbuyLink, false);
  assert.equal(result.text.includes(BOONBUY_CTA), false);
});

test('remplace aussi les URL cachées non-Boonbuy sans changer leur libellé', () => {
  const text = 'Ouvrir la fiche';
  const entities = transformBoonbuyEntities(text, [
    { type: 'text_link', offset: 0, length: text.length, url: 'https://example.com/product?id=SASHIMI' }
  ]);
  assert.equal(entities[0].url, 'https://example.com/product?id=IEQE8XJJY');
  assert.equal(entities[0].offset, 0);
  assert.equal(entities[0].length, text.length);
});

test('recrée les entités URL visibles avec les offsets du texte final', () => {
  const text = 'Lien https://example.com/?ref=IEQE8XJJY puis fin';
  const entities = transformBoonbuyEntities(text, [{ type: 'url', offset: 5, length: 30 }]);
  const visible = entities.find(entity => entity.type === 'url');
  assert.equal(visible.offset, 5);
  assert.equal(text.slice(visible.offset, visible.offset + visible.length), 'https://example.com/?ref=IEQE8XJJY');
});
