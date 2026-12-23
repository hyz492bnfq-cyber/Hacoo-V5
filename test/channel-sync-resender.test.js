'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { copyRecent, republish, messageId, listChats, watchConnections, chatId } = require('../lib/channel-sync-resender');

test('Resender récupère les dernières publications et traite un album comme une publication', async () => {
  const sent = [];
  const client = {
    async getEntity(id) { return { id }; },
    // Telegram renvoie l’historique du plus récent au plus ancien.
    async getMessages() { return [{ id: 6, media: null, message: 'texte' }, { id: 5, groupedId: 9n, media: {}, message: '' }, { id: 4, groupedId: 9n, media: {}, message: 'album' }]; },
    async downloadMedia() { return Buffer.from('media'); },
    async sendFile(destination, value) { sent.push([destination, value.caption, Array.isArray(value.file)]); },
    async sendMessage(destination, value) { sent.push([destination, value.message, false]); }
  };
  const result = await copyRecent(client, '-1001', '-1002', 2);
  assert.equal(result.publications, 2);
  assert.equal(result.copied, 3);
  assert.deepEqual(result.keys, ['-1001:4-5', '-1001:6']);
  assert.equal(messageId({ id: 6 }), 6);
  assert.deepEqual(sent, [[{ id: '-1002' }, 'album', true], [{ id: '-1002' }, 'texte', false]]);
});

test('Resender transforme une seule légende consolidée sans perdre les médias de l’album', async () => {
  const sent = [];
  const client = {
    async getEntity(id) { return { id }; },
    async downloadMedia(message) { return Buffer.from(String(message.id)); },
    async sendFile(destination, value) { sent.push({ destination, ...value }); }
  };
  await republish(client, '-1002', [
    { id: 12, groupedId: 4n, message: 'titre produit', photo: true },
    { id: 13, groupedId: 4n, message: '👉🏼 https://exemple.test', photo: true },
    { id: 14, groupedId: 4n, message: '', photo: true }
  ], text => text ? `M2REPS: ${text}` : text);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].file.length, 3);
  assert.equal(sent[0].caption, 'M2REPS: titre produit\n👉🏼 https://exemple.test');
  assert.deepEqual(sent[0].file.map(file => file.name), ['photo.jpg', 'photo.jpg', 'photo.jpg']);
});

test('Resender ne publie jamais un album incomplet si le téléchargement d’un média échoue', async () => {
  let sendCalls = 0;
  const client = {
    async getEntity(id) { return { id }; },
    async downloadMedia(message) { return message.id === 22 ? Buffer.alloc(0) : Buffer.from('ok'); },
    async sendFile() { sendCalls++; }
  };
  await assert.rejects(
    republish(client, '-1002', [
      { id: 21, groupedId: 5n, message: '', photo: true },
      { id: 22, groupedId: 5n, message: '', photo: true }
    ]),
    /Téléchargement Resender impossible/
  );
  assert.equal(sendCalls, 0);
});
test('Resender distingue les groupes, supergroupes et canaux de diffusion', async () => {
  const chats = await listChats({ async getDialogs() { return [
    { id: 11, isGroup: true, title: 'Groupe classique' },
    { id: 22, isChannel: true, entity: { id: 22, megagroup: true }, title: 'Supergroupe' },
    { id: 33, isChannel: true, entity: { id: 33, megagroup: false }, title: 'Canal de diffusion' }
  ]; } });
  assert.deepEqual(chats, [
    { id: '-11', name: 'Groupe classique', type: 'groupe' },
    { id: '-10022', name: 'Supergroupe', type: 'groupe' },
    { id: '-10033', name: 'Canal de diffusion', type: 'canal' }
  ]);
});

test('Resender regroupe toutes les légendes d’un album dans une seule caption transformée', async () => {
  const sent = [];
  const client = {
    async getEntity(id) { return { id }; },
    async downloadMedia(message) { return Buffer.from(String(message.id)); },
    async sendFile(destination, value) { sent.push({ destination, ...value }); }
  };
  await republish(client, '-1002', [
    { id: 1, groupedId: 7n, message: 'Titre produit\nLien produit A', photo: true },
    { id: 2, groupedId: 7n, message: 'ℹ️ Lien affilié, commission possible. Authenticité à vérifier auprès du vendeur', photo: true },
    { id: 3, groupedId: 7n, message: '🛍️• ʟɪᴇɴ ᴀꜰꜰɪʟɪᴇ́, ᴄᴏᴍᴍɪssɪᴏɴ ᴘᴏssɪʙʟᴇ. ᴀᴜᴛʜᴇɴᴛɪᴄɪᴛᴇ́ ᴀ̀ ᴠᴇ́ʀɪꜰɪᴇʀ ᴀᴜᴘʀᴇ̀s ᴅᴜ ᴠᴇɴᴅᴇᴜʀ⚡️‼️', photo: true }
  ], text => require('../lib/presentation-cleaner').removeRepeatedPublicationLines(text));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].file.length, 3);
  assert.equal(typeof sent[0].caption, 'string');
  assert.match(sent[0].caption, /Titre produit/);
  assert.match(sent[0].caption, /Lien produit A/);
  assert.equal((sent[0].caption.match(/Lien affilié/giu) || []).length, 1);
});

test('Resender garde une seule caption par lot lorsque l’album dépasse dix médias', async () => {
  const sent = [];
  const client = {
    async getEntity(id) { return { id }; },
    async downloadMedia(message) { return Buffer.from(String(message.id)); },
    async sendFile(destination, value) { sent.push(value); }
  };
  await republish(client, '-1002', Array.from({ length: 12 }, (_, index) => ({
    id: index + 1, groupedId: 8n,
    message: index === 0 ? 'Titre album' : '',
    photo: true
  })), text => text);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].file.length, 10);
  assert.equal(sent[0].caption, 'Titre album');
  assert.equal(sent[1].file.length, 2);
  assert.equal(sent[1].caption, '');
});

test('Resender ne fabrique pas de pied de page pour un lot sans légende', async () => {
  const sent = [];
  const client = {
    async getEntity(id) { return { id }; },
    async downloadMedia(message) { return Buffer.from(String(message.id)); },
    async sendFile(destination, value) { sent.push(value); }
  };
  await republish(client, '-1002', [
    { id: 1, groupedId: 9n, message: 'Titre', photo: true },
    { id: 2, groupedId: 9n, message: '', photo: true },
    { id: 3, groupedId: 9n, message: '', photo: true }
  ], text => text ? `${text}\\nPied de page` : 'Pied de page');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].caption, 'Titre\\nPied de page');
});

test('Resender refuse une légende consolidée trop longue avant tout envoi', async () => {
  let sendCalls = 0;
  const client = {
    async getEntity(id) { return { id }; },
    async downloadMedia(message) { return Buffer.from(String(message.id)); },
    async sendFile() { sendCalls++; }
  };
  await assert.rejects(
    republish(client, '-1002', [
      { id: 1, groupedId: 10n, message: 'x'.repeat(1025), photo: true },
      { id: 2, groupedId: 10n, message: '', photo: true }
    ]),
    /1024 caractères/
  );
  assert.equal(sendCalls, 0);
});

test('Resender préserve les hyperliens et la mise en forme dans les légendes fusionnées d’un album', async () => {
  const sent = [];
  const firstEntities = [
    { className: 'MessageEntityBold', offset: 0, length: 5 },
    { className: 'MessageEntityTextUrl', offset: 6, length: 4, url: 'https://exemple.test/produit' }
  ];
  const secondEntities = [
    { className: 'MessageEntityTextUrl', offset: 0, length: 5, url: 'https://exemple.test/promo' }
  ];
  const client = {
    async getEntity(id) { return { id }; },
    async downloadMedia(message) { return Buffer.from(String(message.id)); },
    async sendFile(destination, value) { sent.push({ destination, ...value }); }
  };
  await republish(client, '-1002', [
    { id: 31, groupedId: 12n, message: 'Titre Lien', entities: firstEntities, photo: true },
    { id: 32, groupedId: 12n, message: 'Promo', entities: secondEntities, photo: true }
  ]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].caption, 'Titre Lien\nPromo');
  const parsed = sent[0].parseMode.parse(sent[0].caption);
  assert.equal(parsed[0], sent[0].caption);
  assert.deepEqual(parsed[1], sent[0].formattingEntities);
  assert.deepEqual(sent[0].formattingEntities, [
    firstEntities[0],
    firstEntities[1],
    { ...secondEntities[0], offset: 'Titre Lien'.length + 1 }
  ]);
});

test('Resender conserve les entités du message texte original sans transformation', async () => {
  let sent;
  const entities = [{ className: 'MessageEntityTextUrl', offset: 0, length: 4, url: 'https://exemple.test' }];
  const client = {
    async getEntity(id) { return { id }; },
    async sendMessage(destination, value) { sent = value; }
  };
  await republish(client, '-1002', [{ id: 40, message: 'Voir', entities }]);
  assert.equal(sent.message, 'Voir');
  assert.deepEqual(sent.formattingEntities, entities);
});

test('Resender attend la transformation asynchrone du texte avant la publication', async () => {
  let sent;
  const client = {
    async getEntity(id) { return { id }; },
    async sendMessage(destination, value) { sent = value.message; }
  };
  await republish(client, '-1002', [{ id: 51, message: 'publication source' }], async text => {
    await Promise.resolve();
    return `transformé : ${text}`;
  });
  assert.equal(sent, 'transformé : publication source');
});

test('Resender ignore les publications refusées par le filtre de la connexion lors de la copie historique', async () => {
  const sent = [];
  const client = {
    async getEntity(id) { return { id }; },
    async getMessages() { return [
      { id: 3, message: 'à garder' },
      { id: 2, message: 'à bloquer' },
      { id: 1, message: 'à garder aussi' }
    ]; },
    async sendMessage(destination, value) { sent.push(value.message); }
  };
  const result = await copyRecent(client, '-1001', '-1002', 10, [], null, async group => group[0].message !== 'à bloquer');
  assert.equal(result.publications, 2);
  assert.deepEqual(sent, ['à garder aussi', 'à garder']);
});


test('Resender attend les transformations asynchrones pour les publications simples et les albums', async () => {
  const sent = [];
  const client = {
    async getEntity(id) { return { id }; },
    async downloadMedia(message) { return Buffer.from(String(message.id)); },
    async sendMessage(destination, value) { sent.push({ type: 'text', ...value }); },
    async sendFile(destination, value) { sent.push({ type: 'album', ...value }); }
  };
  const transform = async text => `RÈGLE: ${text}`;

  await republish(client, '-1002', [{ id: 51, message: 'publication texte' }], transform);
  await republish(client, '-1002', [
    { id: 52, groupedId: 13n, message: 'publication album', photo: true },
    { id: 53, groupedId: 13n, message: '', photo: true }
  ], transform);

  assert.equal(sent[0].message, 'RÈGLE: publication texte');
  assert.equal(sent[1].caption, 'RÈGLE: publication album');
});


test('Resender normalise les identifiants Telegram de canaux et de groupes', () => {
  assert.equal(chatId({ peerId: { className: 'PeerChannel', channelId: 778899n } }), '-100778899');
  assert.equal(chatId({ peerId: { className: 'PeerChat', chatId: 4455n } }), '-4455');
  assert.equal(chatId({ chatId: '-100778899' }), '-100778899');
});

test('Resender surveille les messages entrants, sortants et albums sans double-dispatch', async () => {
  const handlers = [];
  const delivered = [];
  watchConnections(
    { addEventHandler(handler) { handlers.push(handler); } },
    () => [{ id: 'sync-1', enabled: true, sourceChatId: '-10055', destinationChatId: '-10066' }],
    async (connection, messages) => delivered.push({ connection: connection.id, ids: messages.map(message => message.id) }),
    error => { throw error; }
  );
  assert.equal(handlers.length, 2);
  const outgoing = { id: 101, peerId: { className: 'PeerChannel', channelId: 55n }, message: 'post', out: true };
  await handlers[0]({ message: outgoing });
  await handlers[0]({ message: outgoing });
  await handlers[0]({ message: { ...outgoing, id: 102, groupedId: 7n } });
  await handlers[1]({ messages: [
    { id: 102, peerId: { className: 'PeerChannel', channelId: 55n }, groupedId: 7n, message: 'album' },
    { id: 103, peerId: { className: 'PeerChannel', channelId: 55n }, groupedId: 7n, message: '' }
  ] });
  await handlers[1]({ messages: [
    { id: 102, peerId: { className: 'PeerChannel', channelId: 55n }, groupedId: 7n, message: 'album' },
    { id: 103, peerId: { className: 'PeerChannel', channelId: 55n }, groupedId: 7n, message: '' }
  ] });
  assert.deepEqual(delivered, [
    { connection: 'sync-1', ids: [101] },
    { connection: 'sync-1', ids: [102, 103] }
  ]);
});

test('Resender exige le droit Publier des messages sur un canal de diffusion', async () => {
  const client = { async getEntity() { return { className: 'Channel', title: 'Destination', broadcast: true, adminRights: { inviteUsers: true } }; } };
  await assert.rejects(republish(client, '-1002', [{ id: 1, message: 'test' }]),
    error => error.code === 'CHAT_ADMIN_REQUIRED' && /Publier des messages/.test(error.message));
});
test('Resender accepte un canal de diffusion si le compte peut publier', async () => {
  const client = { async getEntity() { return { className: 'Channel', title: 'Destination', broadcast: true, adminRights: { postMessages: true } }; },
    async sendMessage() { return { id: 1 }; } };
  await assert.doesNotReject(republish(client, '-1002', [{ id: 1, message: 'test' }]));
});
test('Diagnostic distingue les groupes des canaux de diffusion', async () => {
  const { inspectDestinationPermissions } = require('../lib/channel-sync-resender');
  const client = { async getEntity() { return { className: 'Channel', title: 'Groupe', megagroup: true, bannedRights: {} }; } };
  const result = await inspectDestinationPermissions(client, '-1002');
  assert.equal(result.canPublish, true); assert.equal(result.kind, 'groupe');
});


test('Resender applique les modes indépendamment et prend en compte une nouvelle connexion sans redémarrage', async () => {
  const handlers = [];
  const delivered = [];
  const connections = [
    { id: 'hacoo-base', enabled: true, sourceChatId: '-10055', destinationChatId: '-10066', mode: 'manual' }
  ];
  const watcher = watchConnections(
    { addEventHandler(handler) { handlers.push(handler); } },
    () => connections,
    async (connection) => delivered.push({ id: connection.id, mode: connection.mode })
  );
  const first = { id: 201, peerId: { className: 'PeerChannel', channelId: 55n }, message: 'post', out: false };
  await handlers[0]({ message: first });
  connections.push({ id: 'boonbuy-new', enabled: true, sourceChatId: '-10077', destinationChatId: '-10088', mode: 'automatic' });
  const second = { id: 202, peerId: { className: 'PeerChannel', channelId: 77n }, message: 'nouveau post', out: false };
  await handlers[0]({ message: second });
  assert.deepEqual(delivered, [
    { id: 'hacoo-base', mode: 'manual' },
    { id: 'boonbuy-new', mode: 'automatic' }
  ]);
  assert.equal(watcher.getStats()['hacoo-base'].detectedPosts, 1);
  assert.equal(watcher.getStats()['boonbuy-new'].detectedPosts, 1);
});


test('Resender publie le modèle converti avec les trois vrais hyperliens, texte et album', async () => {
  const { transformBoonbuyPublication, BOONBUY_CTA, LOVEGO_BUY_CTA, LOVEGO_BUY_REGISTER_URL } = require('../lib/boonbuy-affiliate-links');
  const source = '💯 BEST SPREADSHEET 💯\n🔗 Boonbuy Link\n🔗 Universal Link\n\n' + BOONBUY_CTA;
  const weidian = 'https://weidian.com/item.html?itemID=7910440235';
  const entities = [
    { className: 'MessageEntityTextUrl', offset: source.indexOf('Boonbuy Link'), length: 'Boonbuy Link'.length, url: 'https://boonbuy.com/product?id=123' },
    { className: 'MessageEntityTextUrl', offset: source.indexOf('Universal Link'), length: 'Universal Link'.length, url: weidian }
  ];
  const sent = [];
  const client = {
    async getEntity(id) { return { id }; },
    async downloadMedia() { return Buffer.from('ok'); },
    async sendMessage(destination, value) { sent.push({ text: value.message, links: value.formattingEntities }); },
    async sendFile(destination, value) { const [text, links] = value.parseMode.parse(value.caption); sent.push({ text, links }); }
  };
  const transform = (text, maxLength, entities) => transformBoonbuyPublication(text, entities).text;
  await republish(client, '-1002', [{ id: 1, message: source, entities }], transform);
  await republish(client, '-1002', [{ id: 2, message: source, entities, photo: true }, { id: 3, message: '', photo: true }], transform);
  for (const post of sent) {
    assert.equal(post.text, source.replace('Boonbuy Link', 'Lovegobuy').replace(BOONBUY_CTA, LOVEGO_BUY_CTA));
    assert.deepEqual(post.links.map(e => [post.text.slice(e.offset, e.offset + e.length), e.url]), [
      ['Lovegobuy', 'https://www.lovegobuy.com/product?shop_type=weidian&id=7910440235&invite_code=U652I0'],
      ['Universal Link', weidian],
      [LOVEGO_BUY_CTA, LOVEGO_BUY_REGISTER_URL]
    ]);
  }
});

test('Le contrôle périodique récupère les nouveaux messages manqués, sans historique ni doublon', async () => {
  const handlers = [], delivered = [];
  const peerId = { className: 'PeerChannel', channelId: 55n };
  const msg = (id, extra = {}) => ({ id, peerId, message: 'post', ...extra });
  let rows = [msg(100)];
  const connections = [
    { id: 'one', enabled: true, sourceChatId: '-10055', destinationChatId: '-10066' },
    { id: 'two', enabled: true, sourceChatId: '-10055', destinationChatId: '-10077' }
  ];
  const watcher = watchConnections({
    addEventHandler(fn) { handlers.push(fn); },
    async getEntity(id) { return id; },
    async getMessages(_entity, options) {
      return options.minId === undefined ? rows.slice(-1) : rows.filter(row => row.id > options.minId).slice(0, options.limit);
    }
  }, () => connections, async (c, messages) => delivered.push([c.id, messages.map(m => m.id)]));
  await watcher.pollNow();
  assert.deepEqual(delivered, []);
  rows.push(msg(101));
  await watcher.pollNow();
  await handlers[0]({ message: msg(101) });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(delivered, [['one',[101]], ['two',[101]]]);
  rows.push(msg(102, { groupedId: 9n, date: Math.floor(Date.now()/1000) }), msg(103, { groupedId: 9n, date: Math.floor(Date.now()/1000) }));
  await watcher.pollNow();
  assert.equal(delivered.length, 2);
  rows[2].date -= 30; rows[3].date -= 30;
  await watcher.pollNow();
  await handlers[1]({ messages: rows.slice(2) });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(delivered.slice(2), [['one',[102,103]], ['two',[102,103]]]);
  connections.push({id:'new',enabled:true,sourceChatId:'-10055',destinationChatId:'-10088'});
  await watcher.pollNow();
  rows.push(msg(104));
  await watcher.pollNow();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(delivered.slice(4), [['one',[104]],['two',[104]],['new',[104]]]);
  assert.ok(watcher.getStats().new.lastPollAt);
  watcher.stop();
});

test('Une connexion lente ne bloque pas une autre destination de la même source', async () => {
  const handlers = [], sent = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const watcher = watchConnections({addEventHandler(fn){handlers.push(fn);}}, () => [
    {id:'slow',enabled:true,sourceChatId:'-10055',destinationChatId:'-10066'},
    {id:'fast',enabled:true,sourceChatId:'-10055',destinationChatId:'-10077'}
  ], async c => { if(c.id==='slow') await gate; sent.push(c.id); });
  const dispatch = handlers[0]({message:{id:123,peerId:{channelId:55n},message:'test'}});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(sent,['fast']);
  release();
  await dispatch;
  assert.deepEqual(sent,['fast','slow']);
  watcher.stop();
});

test('La résolution du canal de destination actualise le cache Telegram si nécessaire', async () => {
  let refreshed = false, calls = 0;
  const {inspectDestinationPermissions} = require('../lib/channel-sync-resender');
  const result = await inspectDestinationPermissions({
    async getEntity() { if (!refreshed) throw new Error('Could not find the input entity'); return {broadcast:true,creator:true}; },
    async getDialogs() { calls++; refreshed = true; return []; }
  }, '-10042');
  assert.equal(result.canPublish,true);
  assert.equal(calls,1);
});

test('Le parseur GramJS reçoit les vrais liens après modification du texte dans un album', async () => {
  const { Api } = require('telegram');
  const { _parseMessageText } = require('telegram/client/messageParse');
  const source = '🔥 Ancien titre\n🔗 Universal Link';
  const url = 'https://weidian.com/item.html?itemID=7910440235';
  const entity = new Api.MessageEntityTextUrl({ offset: source.indexOf('Universal Link'), length: 14, url });
  const sent = [];
  const client = {
    async getEntity(id) { return { id }; },
    async downloadMedia() { return Buffer.from('ok'); },
    async sendFile(destination, options) {
      // This is the parser used by GramJS _sendAlbum, not formattingEntities.
      const [caption, entities] = await _parseMessageText(this, options.caption, options.parseMode);
      sent.push({ caption, entities });
    }
  };
  await republish(client, '-1002', [
    { id: 1, message: source, entities: [entity], photo: true },
    { id: 2, message: '', photo: true }
  ], text => text.replace('🔥 Ancien titre', 'Nouveau titre long 🛒'));
  assert.equal(sent.length, 1);
  const { caption, entities } = sent[0];
  assert.equal(entities.length, 1);
  assert.ok(entities[0] instanceof Api.MessageEntityTextUrl);
  assert.equal(caption.slice(entities[0].offset, entities[0].offset + entities[0].length), 'Universal Link');
  assert.equal(entities[0].url, url);
});
