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


const { LOVEGO_BUY_CTA, LOVEGO_BUY_REGISTER_URL } = require('../lib/boonbuy-affiliate-links');
const { remapTelegramEntities } = require('../lib/telegram-entities');
const weidian = 'https://weidian.com/item.html?itemID=7910440235';
const product = 'https://www.lovegobuy.com/product?shop_type=weidian&id=7910440235&invite_code=U652I0';
const source = '💯 BEST SPREADSHEET 💯\n📌 Article : sweater/hoodie\n💵 Price : 16.23$\n\n🔗 Boonbuy Link\n🔗 Universal Link\n\n' + BOONBUY_CTA;
const expected = source.replace('Boonbuy Link', 'Lovegobuy').replace(BOONBUY_CTA, LOVEGO_BUY_CTA);
const sourceLinks = [
  { type: 'text_link', offset: source.indexOf('Boonbuy Link'), length: 'Boonbuy Link'.length, url: 'https://boonbuy.com/product?id=123' },
  { type: 'text_link', offset: source.indexOf('Universal Link'), length: 'Universal Link'.length, url: weidian },
  { type: 'text_link', offset: source.indexOf(BOONBUY_CTA), length: BOONBUY_CTA.length, url: BOONBUY_REGISTER_URL }
];
function linkPairs(text, entities) {
  return entities.filter(e => e.type === 'text_link').map(e => [text.slice(e.offset, e.offset + e.length), e.url]);
}
const expectedLinks = [['Lovegobuy', product], ['Universal Link', weidian], [LOVEGO_BUY_CTA, LOVEGO_BUY_REGISTER_URL]];

test('convertit le modèle BEST SPREADSHEET et crée les trois hyperliens exacts', () => {
  const result = transformBoonbuyPublication(source, sourceLinks);
  assert.equal(result.text, expected);
  const links = transformBoonbuyEntities(result.text, remapTelegramEntities(source, result.text, sourceLinks), source, sourceLinks);
  assert.deepEqual(linkPairs(result.text, links), expectedLinks);
  assert.equal(transformBoonbuyPublication(result.text, links).text, result.text);
  assert.deepEqual(linkPairs(result.text, transformBoonbuyEntities(result.text, links)), expectedLinks);
});

test('accepte les entités GramJS originales et recalcule leurs offsets après modification', () => {
  const gram = sourceLinks.map(({ type, ...entity }) => ({ className: 'MessageEntityTextUrl', ...entity }));
  gram.push({ className: 'MessageEntityBold', offset: source.indexOf('Universal Link'), length: 'Universal Link'.length });
  const result = transformBoonbuyPublication(source, gram);
  assert.equal(result.text, expected);
  const entities = transformBoonbuyEntities(result.text, gram, source);
  assert.deepEqual(linkPairs(result.text, entities), expectedLinks);
  const bold = entities.find(e => e.className === 'MessageEntityBold');
  assert.equal(result.text.slice(bold.offset, bold.offset + bold.length), 'Universal Link');
});

test('convertit une URL Weidian visible sur la ligne Universal Link en hypertexte', () => {
  const raw = source.replace('Boonbuy Link', 'Boonbuy Link https://boonbuy.com/product?id=123').replace('Universal Link', 'Universal Link ' + weidian);
  const result = transformBoonbuyPublication(raw);
  assert.equal(result.text, expected);
  assert.deepEqual(linkPairs(result.text, transformBoonbuyEntities(result.text, [], raw, [])), expectedLinks);
});

test('ne substitue rien si Universal Link est absent, ambigu ou ne cible pas Weidian', () => {
  for (const entities of [[], sourceLinks.map(e => e.url === weidian ? {...e, url: 'https://weidian.com.evil.test/item.html?itemID=123'} : e), [...sourceLinks, {...sourceLinks[1], url: 'https://weidian.com/item.html?itemID=123'}]]) {
    assert.equal(transformBoonbuyPublication(source, entities).text, source);
  }
});

test('recalcule les hyperliens GramJS ordinaires après nettoyage et changement de longueur', () => {
  const source = '🔥 Ancienne description\n🔗 Acheter ici';
  const target = 'Nouvelle description 🛒\n🔗 Acheter ici';
  const entity = { className: 'MessageEntityTextUrl', offset: source.indexOf('Acheter ici'), length: 11, url: 'https://example.com/produit' };
  const output = transformBoonbuyEntities(target, [entity], source);
  assert.equal(output.length, 1);
  assert.equal(output[0].offset, target.indexOf('Acheter ici'));
  assert.equal(output[0].url, entity.url);
  assert.equal(entity.offset, source.indexOf('Acheter ici'));
});
