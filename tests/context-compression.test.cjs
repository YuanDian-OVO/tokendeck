'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  compressMessagesForFailover,
  contextLengthError,
  measureMessagesChars,
  SUMMARY_HEADER
} = require('../src/core/context-compression.cjs');

test('short or non-text conversations are left unchanged', () => {
  const short = [{ role: 'user', content: 'hello' }];
  const shortResult = compressMessagesForFailover(short);
  assert.equal(shortResult.compressed, false);
  assert.equal(shortResult.messages, short);

  const tools = [
    { role: 'system', content: 'Use the tool.' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'lookup', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'call-1', content: 'a'.repeat(6000) },
    { role: 'user', content: 'continue' }
  ];
  const toolResult = compressMessagesForFailover(tools);
  assert.equal(toolResult.compressed, false);
  assert.equal(toolResult.reason, 'unsupported_message_shape');
  assert.equal(toolResult.messages, tools);
});

test('older plain-text turns become a digest while system and recent messages survive', () => {
  const messages = [{ role: 'system', content: 'ORIGINAL SYSTEM RULES' }];
  for (let index = 0; index < 6; index += 1) {
    messages.push({ role: 'user', content: `QUESTION_${index} ` + 'q'.repeat(600) });
    messages.push({ role: 'assistant', content: `ANSWER_${index} ` + 'r'.repeat(600) });
  }
  messages.push({ role: 'user', content: 'RECENT QUESTION: the launch code is amber.' });
  const original = JSON.parse(JSON.stringify(messages));
  const before = measureMessagesChars(messages);
  const result = compressMessagesForFailover(messages);

  assert.equal(result.compressed, true);
  assert.deepEqual(messages, original);
  assert.ok(result.afterChars < before);
  assert.equal(result.afterChars, measureMessagesChars(result.messages));
  assert.equal(result.messages[0].content, 'ORIGINAL SYSTEM RULES');
  assert.equal(result.messages.at(-1).content, 'RECENT QUESTION: the launch code is amber.');
  const digest = result.messages.find((message) => message.role === 'system' && message.content.startsWith(SUMMARY_HEADER));
  assert.ok(digest);
  assert.match(digest.content, /用户：QUESTION_0/);
  assert.match(digest.content, /助手：ANSWER_0/);
  assert.equal(result.keptRecentMessages, 4);
  assert.ok(result.summarizedMessages > 0);
  assert.ok(result.messages.filter((message) => message.role === 'user').length <= 2);
});

test('context-length classifier is narrow enough to avoid ordinary 400s', () => {
  assert.equal(contextLengthError(400, "This model's maximum context length is 8192 tokens"), true);
  assert.equal(contextLengthError(422, 'Input exceeds the model context window'), true);
  assert.equal(contextLengthError(413, 'request too large: too many tokens'), true);
  assert.equal(contextLengthError(400, 'prompt is too long for this model'), true);
  assert.equal(contextLengthError(400, '上下文长度超过限制'), true);
  assert.equal(contextLengthError(400, 'temperature must be between 0 and 2'), false);
  assert.equal(contextLengthError(401, 'maximum context length'), false);
  assert.equal(contextLengthError(429, 'token limit'), false);
});
