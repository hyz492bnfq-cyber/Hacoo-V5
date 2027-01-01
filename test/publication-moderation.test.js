'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { moderationReason, textModerationReason, assertPublicationTextAllowed, PublicationRuleError, stripHashtags, plannedPublicationReason } = require('../lib/publication-moderation');
const { toModerationMessage, buildChannelSyncRuleSettings } = require('../lib/channel-sync-rules');
const { republish, copyRecent, Api } = require('../lib/channel-sync-resender');

test('Hashtags après emoji, ponctuation, lettres, caractères Unicode ou invisibles', () => {
  for (const text of ['🔥#promo', '(#promo)', 'article#promo', '✨#été', '#你好', '＃promo', '#\u200bpromo', '#e\u0301']) {
    assert.equal(moderationReason({ text }, { hashtags: true }), 'Hashtag interdit', text);
    assert.equal(moderationReason({ photo: [{}], caption: text }, { hashtags: true }), 'Hashtag interdit', text);
    assert.equal(moderationReason({ text }, { hashtags: false }), null);
  }
  assert.equal(moderationReason({ text: 'URL https://example.test/a#promo' }, { hashtags: true }), null);
  assert.equal(moderationReason({ text: 'https://example.test🔥#promo' }, { hashtags: true }), 'Hashtag interdit');
  assert.equal(stripHashtags('🔥#promo https://exemple.test/#ancre (#été)'), '🔥 https://exemple.test/#ancre ()');
  assert.equal(stripHashtags('exemple.test/#ancre'), 'exemple.test/#ancre');
});

test('Entités Telegram Bot API et GramJS, dont celles des légendes et boutons', () => {
  const entity = { type: 'text_link', offset: 2, length: 4, url: 'https://blocked.test/item' };
  const botMessage = { photo: [{}], caption: '🔥Voir', caption_entities: [entity] };
  assert.equal(moderationReason(botMessage, { blockLinks: true }), 'Lien interdit');
  const msg = toModerationMessage({ message: '🔥Voir', media: { photo: {} }, entities: [new Api.MessageEntityTextUrl({ offset: 2, length: 4, url: entity.url })] });
  assert.equal(moderationReason(msg, { blockedDomains: ['blocked.test'] }), 'Domaine interdit : blocked.test');
  assert.equal(moderationReason(toModerationMessage({ message: 'test', entities: [new Api.MessageEntityHashtag({offset: 0, length: 4})] }), { hashtags: true }), 'Hashtag interdit');
  assert.equal(moderationReason({text:'Voir', reply_markup:{inline_keyboard:[[{text:'Voir',url:entity.url}]]}}, {blockLinks:true}), 'Lien interdit');
  assert.equal(moderationReason(toModerationMessage({message:'Voir', replyMarkup:{rows:[{buttons:[{url:entity.url}]}]}}), {blockLinks:true}), 'Lien interdit');
  assert.equal(moderationReason({ text: 'Alice', entities: [{type: 'text_mention', offset: 0, length: 5, user: {id: 1}}] }, { blockMentions: true }), 'Mention interdite');
  assert.equal(moderationReason({ text: 'https://example.test/@alice' }, { blockMentions: true }), null);
});

test('Liste blanche vérifiée pour chaque URL et chaque nom de domaine réel', () => {
  const settings = { blockLinks: true, allowedDomains: ['allowed.test'] };
  for (const text of ['https://allowed.test https://evil.test', 'https://evil.test/?next=allowed.test', 'https://allowed.test@evil.test', 'https://allowed.test.evil.test', 'allowed.test evil.test', 'https://evil.test/#allowed.test']) {
    assert.equal(moderationReason({ text }, settings), 'Lien interdit', text);
  }
  assert.equal(moderationReason({text:'https://sub.allowed.test/a'},settings), null);
  assert.equal(moderationReason({text:'https://allowed.test https://blocked.test'}, {blockedDomains:['blocked.test'],allowedDomains:['allowed.test']}), 'Domaine interdit : blocked.test');
  assert.equal(moderationReason({text:'https://good.blocked.test'}, {blockedDomains:['blocked.test'],allowedDomains:['good.blocked.test']}), null);
  assert.equal(moderationReason({text:'https://other.test/?ref=blocked.test'}, {blockedDomains:['blocked.test']}), null);
  assert.equal(moderationReason({text:'evil.test'}, {blockLinks:true}), 'Lien interdit');
  assert.equal(moderationReason({text:'Photo.jpg'}, {blockLinks:true}), null);
});

test('Autres restrictions: médias, transferts, tirets, mots et expressions accentués', () => {
  assert.equal(moderationReason({text:'texte'}, {allowText:false}), 'Messages texte désactivés');
  assert.equal(moderationReason({photo:[{}],caption:'texte'}, {allowText:false}), null);
  assert.equal(moderationReason(toModerationMessage({ media: { photo: {} } }), {allowPhotos:false}), 'Photos désactivées');
  assert.equal(moderationReason(toModerationMessage({ media: { document: { mimeType:'video/mp4' } } }), {allowVideos:false}), 'Vidéos désactivées');
  assert.equal(moderationReason({document:{},caption:'texte'}, {allowDocuments:false}), 'Documents désactivés');
  assert.equal(moderationReason({text:'texte',forward_date:123}, {blockForwarded:true}), 'Message transféré');
  assert.equal(moderationReason({text:'avant\n - après'}, {dashLines:true}), 'Ligne commençant par un tiret');
  assert.equal(moderationReason({text:'PＲＯＭＯＴＩＯＮ'}, {bannedWords:['promotion']}), 'Expression interdite : promotion');
  assert.equal(moderationReason({text:'Offre, RÉSERVÉE'}, {blockedPhrases:['offre réservée']}), 'Expression interdite : offre réservée');
  assert.equal(moderationReason({text:'promotionnel'}, {bannedWords:['promotion']}), null);
});

test('Les règles des connexions restent indépendantes, une sélection vide reste vide', () => {
  const profile = { hashtags:true, blockLinks:true, allowedDomains:['allowed.test'] };
  const defaults = { hashtags:false, blockLinks:false };
  const msg = toModerationMessage({message:'🔥#promo'});
  assert.equal(moderationReason(msg, buildChannelSyncRuleSettings(profile, defaults, {rules:['hashtags']})), 'Hashtag interdit');
  assert.equal(moderationReason(msg, buildChannelSyncRuleSettings(profile, defaults, {rules:[]})), null);
});

test('Une transformation interdite est rejetée avant le premier envoi de tout album', async () => {
  let sends = 0;
  const client = { getEntity: async id => ({id}), downloadMedia: async () => Buffer.from('ok'), sendMessage: async () => {sends++}, sendFile: async () => {sends++} };
  const check = payload => assertPublicationTextAllowed(payload, {hashtags:true, blockedDomains:['evil.test']});
  await assert.rejects(republish(client, '-1002', [{id:1,message:'OK'}], text => text + '🔥#promo', check), PublicationRuleError);
  const album = Array.from({length:12}, (_,i) => ({id:i+1,media:{},message:i===10?'dernier':'OK'}));
  await assert.rejects(republish(client, '-1002', album, text => text.includes('dernier') ? '#promo' : text, check), PublicationRuleError);
  assert.equal(sends, 0);
  await republish(client, '-1002', [{id:2,message:'OK'}], undefined, check);
  assert.equal(sends, 1);
});

test('La prévalidation des publications planifiées contrôle les légendes secondaires et le type', () => {
  assert.equal(plannedPublicationReason({text:'OK',media:[{type:'photo'},{type:'photo',caption:'🔥#promo'}]}, {hashtags:true}), 'Hashtag interdit');
  assert.equal(plannedPublicationReason({text:'OK',media:[{type:'video'}]}, {allowVideos:false}), 'Vidéos désactivées');
  assert.equal(plannedPublicationReason({text:'OK',media:[{type:'photo'}]}, {allowText:false}), null);
  assert.equal(plannedPublicationReason({text:'OK',media:[{type:'sticker'}]}, {allowText:false}), 'Messages texte désactivés');
});

test('Le planificateur bloque les règles actuelles de la destination sans appeler Telegram', async t => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { processDueSchedules } = require('../lib/publication-scheduler');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'moderation-sched-'));
  t.after(() => fs.rmSync(root,{recursive:true,force:true}));
  fs.mkdirSync(path.join(root,'workspace'));
  const file = path.join(root,'workspace','scheduled-publications.json');
  const row = {id:'x',targetChannel:'-1002',status:'scheduled',scheduledAt:new Date(Date.now()-10000).toISOString(),text:'🔥#promo',media:[]};
  fs.writeFileSync(file, JSON.stringify([row]));
  let calls = 0;
  await processDueSchedules({ rootDir:root, data:{}, allowedChannels:['-1002'], bot:{api:{sendMessage:async()=>{calls++;}}}, settingsForChannel: id => ({hashtags:id==='-1002'}) });
  assert.equal(calls,0);
  assert.equal(JSON.parse(fs.readFileSync(file))[0].status,'blocked');
  assert.equal(JSON.parse(fs.readFileSync(file))[0].lastError,'Hashtag interdit');
});

test('Les statuts bloqués en récurrent ne produisent ni envoi ni rafale de relances', async t => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { createRecurringStore } = require('../lib/recurring-messages');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'moderation-recurring-'));
  t.after(() => fs.rmSync(root,{recursive:true,force:true}));
  let now=Date.now(), calls=0;
  const store=createRecurringStore(path.join(root,'rules.json'),()=>now);
  store.create({text:'🔥#promo',intervalMinutes:6,targetChannels:['-1002']},['-1002']);
  now+=360000;
  const options={bot:{api:{sendMessage:async()=>{calls++;return{message_id:1}}}},channelState:()=> 'ready',validate:row=>plannedPublicationReason(row,{hashtags:true})};
  await store.processDue(options); await store.processDue(options);
  assert.equal(calls,0);
  assert.equal(store.list()[0].status,'blocked');
  assert.equal(store.list()[0].lastError,'Hashtag interdit');
});

test('Identifiants Telegram égaux dans deux canaux ne partagent pas les suppressions', () => {
  const {interceptedMessagesWereRemoved}=require('../lib/manual-publication');
  const key=m=>m.chat.id+':'+m.message_id;
  const removed=new Set(['-1001:10']);
  assert.equal(interceptedMessagesWereRemoved([{chat:{id:'-1001'},message_id:10}],removed,key),true);
  assert.equal(interceptedMessagesWereRemoved([{chat:{id:'-1002'},message_id:10}],removed,key),false);
});
