// Integration tests for the in-site chat contracts:
//  - OWNERSHIP: the customer endpoints load conversations with
//    { _id, user: req.userId } — one customer can never read or post into
//    another customer's thread. Mirrored here exactly like
//    orderIsolation.integration.test.js mirrors the order queries.
//  - one conversation per order, ever (unique sparse index)
//  - support conversation reuse
//  - open-conversation counting for the abuse limits
//
// Throwaway local DB; self-skips when MongoDB is unreachable.
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Conversation from '../models/Conversation.js';
import ChatMessage from '../models/ChatMessage.js';
import {
  postMessage,
  getOrCreateSupportConversation,
  createOrderConversation,
  countOpenConversations,
  cleanMessageBody,
} from '../lib/chat.js';

const TEST_URI =
  process.env.TEST_MONGO_URI_CHAT || 'mongodb://127.0.0.1:27017/lightstore_test_chat';

let connected = false;
try {
  await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 2000 });
  await mongoose.connection.db.dropDatabase();
  await Conversation.syncIndexes();
  connected = true;
} catch {
  // MongoDB unavailable — tests self-skip
}
const skip = !connected && 'MongoDB not reachable — integration tests skipped';

const alice = new mongoose.Types.ObjectId();
const bob = new mongoose.Types.ObjectId();

// Mirrors GET/POST /api/chat/conversations/:id/* exactly
const findOwn = (id, userId) => Conversation.findOne({ _id: id, user: userId });

test('a customer reads their own conversation', { skip }, async () => {
  const conv = await Conversation.create({ user: alice, type: 'support', subject: 'test' });
  assert.ok(await findOwn(conv._id, alice));
});

test("a customer can NEVER load another customer's conversation", { skip }, async () => {
  const conv = await Conversation.create({ user: alice, type: 'support', subject: 'private' });
  assert.equal(await findOwn(conv._id, bob), null);
});

test('one conversation per order, ever — the second create reuses the first', { skip }, async () => {
  const orderId = new mongoose.Types.ObjectId();
  const order = {
    _id: orderId,
    user: alice,
    orderNumber: 'CHT-1',
    amount: 50,
    currency: 'usd',
    serviceSnapshot: { title: 'خدمة تجريبية' },
  };
  const first = await createOrderConversation(order, null);
  assert.ok(first, 'first conversation created');
  const second = await createOrderConversation(order, null);
  assert.ok(second, 'second call returns a conversation');
  assert.equal(String(second._id), String(first._id), 'same conversation reused');
  assert.equal(await Conversation.countDocuments({ order: orderId }), 1);
});

test('the order conversation is seeded with a system message', { skip }, async () => {
  const conv = await Conversation.findOne({ orderNumber: 'CHT-1' });
  const seed = await ChatMessage.findOne({ conversation: conv._id });
  assert.equal(seed.authorType, 'system');
  assert.match(seed.body, /CHT-1/);
});

test('an open support conversation is reused, a closed one is not', { skip }, async () => {
  const a = await getOrCreateSupportConversation(bob);
  assert.equal(a.created, true);
  const b = await getOrCreateSupportConversation(bob);
  assert.equal(b.created, false);
  assert.equal(String(b.conversation._id), String(a.conversation._id));

  await Conversation.updateOne({ _id: a.conversation._id }, { $set: { status: 'closed' } });
  const c = await getOrCreateSupportConversation(bob);
  assert.equal(c.created, true, 'closed conversation does not block a new one');
});

test('posting updates the denormalized list fields', { skip }, async () => {
  const { conversation } = await getOrCreateSupportConversation(alice);
  await postMessage(conversation, {
    authorType: 'customer',
    authorUserId: alice,
    authorName: 'أليس',
    body: cleanMessageBody('مرحبا، عندي استفسار'),
  });
  const fresh = await Conversation.findById(conversation._id);
  assert.equal(fresh.lastMessageBy, 'customer');
  assert.match(fresh.lastMessagePreview, /استفسار/);
});

test('open conversations are counted for the abuse limits', { skip }, async () => {
  const open = await countOpenConversations(alice);
  assert.ok(open >= 1, `alice has ${open} open conversations`);
});

test.after(async () => {
  if (connected) await mongoose.disconnect();
});
