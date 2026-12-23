'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CHANNEL_SYNC_RULE_KEYS,
  normalizeChannelSyncRules,
  normalizeChannelSyncRuleSelections,
  buildChannelSyncRuleSettings,
  toModerationMessage
} = require('../lib/channel-sync-rules');

test('La sélection des règles est dédupliquée et limitée aux règles reconnues', () => {
  assert.deepEqual(normalizeChannelSyncRules(['blockLinks', 'blockLinks', 'unknown', 'cleanEmojis']), ['blockLinks', 'cleanEmojis']);
  assert.ok(CHANNEL_SYNC_RULE_KEYS.includes('hacooLinkReplacementEnabled'));
});

test('Une connexion sans règle ne récupère pas les règles globales des autres connexions', () => {
  const data = {
    blockLinks: true, allowPhotos: false, bannedWords: ['interdit'],
    cleanEmojis: true, formatEnabled: true, formatFooterEnabled: true,
    textReplacements: [{ find: 'avant', replace: 'après' }],
    hacooLinkReplacementEnabled: true, allowedDomains: ['exemple.test']
  };
  const defaults = { blockLinks: false, allowPhotos: true };
  const plain = buildChannelSyncRuleSettings(data, defaults, { rules: [] });
  assert.equal(plain.blockLinks, false);
  assert.equal(plain.allowPhotos, true);
  assert.deepEqual(plain.bannedWords, []);
  assert.equal(plain.cleanEmojis, false);
  assert.equal(plain.formatEnabled, false);
  assert.equal(plain.formatFooterEnabled, false);
  assert.deepEqual(plain.textReplacements, []);
  assert.equal(plain.hacooLinkReplacementEnabled, false);
  assert.deepEqual(plain.allowedDomains, []);
  assert.equal(data.blockLinks, true);
  assert.equal(data.formatEnabled, true);
});

test('Une connexion applique uniquement les règles qu’elle a cochées', () => {
  const data = {
    blockLinks: true, allowPhotos: false, bannedWords: ['interdit'],
    cleanEmojis: true, formatEnabled: true, formatFooterEnabled: true,
    textReplacements: [{ find: 'avant', replace: 'après' }],
    hacooLinkReplacementEnabled: true, allowedDomains: ['exemple.test']
  };
  const defaults = { blockLinks: false, allowPhotos: true };
  const settings = buildChannelSyncRuleSettings(data, defaults, { rules: ['blockLinks', 'bannedWords', 'cleanEmojis'] });
  assert.equal(settings.blockLinks, true);
  assert.equal(settings.allowPhotos, true);
  assert.deepEqual(settings.bannedWords, ['interdit']);
  assert.equal(settings.cleanEmojis, true);
  assert.equal(settings.formatEnabled, false);
  assert.deepEqual(settings.textReplacements, []);
  assert.deepEqual(settings.allowedDomains, ['exemple.test']);
});

test('Les messages GramJS sont normalisés pour le filtrage texte, média et transferts', () => {
  assert.equal(toModerationMessage({ message: 'texte' }).text, 'texte');
  assert.ok(toModerationMessage({ media: { photo: {} } }).photo);
  assert.ok(toModerationMessage({ media: { document: { mimeType: 'video/mp4', attributes: [] } } }).video);
  assert.ok(toModerationMessage({ media: { document: { mimeType: 'application/pdf', attributes: [] } } }).document);
  assert.ok(toModerationMessage({ fwdFrom: { fromId: 123 } }).forward_origin);
});

test('Les règles individuelles restent indépendantes, y compris une sélection vide', () => {
  const data = {
    textReplacements: [
      { find: 'A', replace: '1' }, { find: 'B', replace: '2' },
      { find: 'C', replace: '3', enabled: false }
    ],
    bannedWords: ['x', 'y'], blockedPhrases: ['a', 'b'], blockedDomains: ['a.test', 'b.test']
  };
  const rules = ['textReplacements', 'bannedWords', 'blockedPhrases', 'blockedDomains'];
  const first = { rules, ruleSelections: { textReplacements: ['A', 'C'], bannedWords: ['x'], blockedPhrases: [], blockedDomains: ['b.test'] } };
  const second = { rules, ruleSelections: { textReplacements: ['B'], bannedWords: [], blockedPhrases: ['b'], blockedDomains: [] } };
  const one = buildChannelSyncRuleSettings(data, {}, first);
  const two = buildChannelSyncRuleSettings(data, {}, second);
  assert.deepEqual(one.textReplacements, [data.textReplacements[0], data.textReplacements[2]]);
  assert.deepEqual(two.textReplacements, [data.textReplacements[1]]);
  assert.deepEqual(one.bannedWords, ['x']);
  assert.deepEqual(two.bannedWords, []);
  assert.deepEqual(one.blockedPhrases, []);
  assert.deepEqual(two.blockedPhrases, ['b']);
  assert.deepEqual(one.blockedDomains, ['b.test']);
  assert.deepEqual(two.blockedDomains, []);
  assert.equal(one.textReplacements[1].enabled, false);
  assert.equal(data.textReplacements.length, 3);
  assert.deepEqual(buildChannelSyncRuleSettings(data, {}, { rules }).textReplacements, data.textReplacements);
  assert.deepEqual(buildChannelSyncRuleSettings(data, {}, { rules, ruleSelections: { textReplacements: [] } }).textReplacements, []);
  assert.deepEqual(buildChannelSyncRuleSettings(data, {}, { rules: [], ruleSelections: first.ruleSelections }).textReplacements, []);
});

test('Les sélections explicites résistent à la sauvegarde et ne sélectionnent pas les nouvelles règles', () => {
  assert.equal(normalizeChannelSyncRuleSelections(undefined), undefined);
  const selections = normalizeChannelSyncRuleSelections({ textReplacements: ['A','A',12], bannedWords: [], invalid: ['Z'] });
  assert.deepEqual(selections, { textReplacements: ['A'], bannedWords: [] });
  const persisted = JSON.parse(JSON.stringify({ rules: ['textReplacements'], ruleSelections: selections }));
  const data = { textReplacements: [{ find: 'A', replace: 'nouveau' }, { find: 'D', replace: '4' }] };
  assert.deepEqual(buildChannelSyncRuleSettings(data, {}, persisted).textReplacements, [data.textReplacements[0]]);
  assert.deepEqual(buildChannelSyncRuleSettings({ textReplacements: [data.textReplacements[1]] }, {}, persisted).textReplacements, []);
});

test('Le tableau de bord affiche les choix propres au canal et conserve les choix par connexion', () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const html = fs.readFileSync(require('node:path').join(__dirname, '../dashboard.html'), 'utf8');
  const helpers = html.slice(html.indexOf('const SYNC_INDIVIDUAL_KEYS='), html.indexOf('function channelLabel(id)'));
  const handler = html.slice(html.indexOf("$('#syncConnections').addEventListener('change'"), html.indexOf("$('#saveSync').addEventListener"));
  const c1 = { id: 'one', destinationChatId: '10', rules: ['textReplacements'] };
  const c2 = { id: 'two', destinationChatId: '10', rules: ['textReplacements'], ruleSelections: { textReplacements: ['B'] } };
  const syncState = { connections: [c1,c2], availableRules: { '10': { textReplacements: [{ find: 'A', replace: '1' }, { find: 'B', replace: '2' }] }, '20': { textReplacements: [{ find: 'Z', replace: '3' }] } } };
  let listener;
  const parent = { checked: true, dataset: { syncRule: 'textReplacements' } };
  const items = ['A','B'].map(id => ({ checked: true, dataset: { syncRuleItem: 'textReplacements', syncRuleValue: JSON.stringify(id) } }));
  const summary = {};
  const group = {};
  const card = { dataset: { syncConnection: 'one' } };
  const context = vm.createContext({
    syncState, esc: value => String(value).replaceAll('"','&quot;'),
    $: (selector, root) => {
      if (selector === '#syncConnections') return { addEventListener: (_event, callback) => { listener = callback; } };
      if (selector === '[data-sync-rule-summary]') return summary;
      if (selector === '[data-sync-rule]') return parent;
      throw new Error(selector);
    },
    $$: (selector, root) => selector === '[data-sync-rule-group]' ? [group] : selector === '[data-sync-rule-item]' ? items : [],
  });
  vm.runInContext(helpers + handler, context);
  const legacy = vm.runInContext("renderSyncRuleOption(syncState.connections[0], 'textReplacements', 'Remplacements')", context);
  const specific = vm.runInContext("renderSyncRuleOption(syncState.connections[1], 'textReplacements', 'Remplacements')", context);
  assert.match(legacy, /A → 1/); assert.match(legacy, /B → 2/); assert.doesNotMatch(legacy, /Z → 3/);
  assert.equal((legacy.match(/checked/g) || []).length, 3);
  assert.equal((specific.match(/checked/g) || []).length, 2);
  function toggle(item, checked) {
    item.checked = checked;
    listener({ target: { matches: () => false, closest: selector => selector === '[data-sync-connection]' ? card : selector === '[data-sync-rule-group]' ? group : selector === '[data-sync-rule-item]' ? item : null } });
  }
  toggle(items[0], false);
  assert.equal(JSON.stringify(c1.ruleSelections), '{"textReplacements":["B"]}');
  assert.equal(parent.indeterminate, true);
  toggle(items[1], false);
  assert.equal(JSON.stringify(c1.ruleSelections), '{"textReplacements":[]}');
  assert.equal(parent.checked, false);
  assert.equal(JSON.stringify(c2.ruleSelections), '{"textReplacements":["B"]}');
  assert.match(summary.textContent, /\(0\)/);
});
