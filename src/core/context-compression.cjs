'use strict';

/**
 * Fast, local, extractive context compression for route failover.
 *
 * There is deliberately no extra model call here: a provider is already
 * failing over, so the fallback body must be ready immediately. Older plain
 * text turns become one system-role digest while system messages and the most
 * recent turns stay verbatim. Tool-call and multimodal message shapes are left
 * untouched because cutting arbitrary JSON in those structures would corrupt
 * the conversation protocol.
 */
const COMPRESSION_DEFAULTS = Object.freeze({
  triggerChars: 4000,
  keepRecentMessages: 4,
  summaryMaxChars: 2800,
  maxTotalChars: 12000,
  perMessageCap: 600,
  recentMessageCap: 1200
});

const SUMMARY_HEADER = '【TokenDeck 本地上下文摘录】模型换线前，较早的消息已被抽取式压缩；这不是完整记录，若有冲突请以最近消息为准。';
const SYSTEM_ROLES = new Set(['system', 'developer']);

function measureMessagesChars(messages) {
  try {
    return JSON.stringify(messages).length;
  } catch {
    return 0;
  }
}

function roleLabel(role) {
  if (role === 'user') return '用户';
  if (role === 'assistant') return '助手';
  return String(role || '消息');
}

function normalizeText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

/** Keep a head and tail excerpt within maxChars, including the omission note. */
function excerptText(value, maxChars) {
  const text = normalizeText(value);
  if (text.length <= maxChars) return text;
  if (maxChars <= 24) return text.slice(0, Math.max(0, maxChars));
  const omitted = text.length - maxChars;
  const marker = ` …[省略约${omitted}字符]… `;
  const available = Math.max(0, maxChars - marker.length);
  const headLength = Math.ceil(available * 0.7);
  const tailLength = Math.max(0, available - headLength);
  return `${text.slice(0, headLength)}${marker}${tailLength ? text.slice(-tailLength) : ''}`;
}

function hasUnsupportedShape(messages) {
  return messages.some((message) => {
    if (!message || typeof message !== 'object') return true;
    if (message.content !== undefined && message.content !== null && typeof message.content !== 'string') {
      return true;
    }
    if (message.tool_calls || message.function_call) return true;
    return message.role === 'tool' || message.role === 'function';
  });
}

function contextLengthError(status, message) {
  const code = Number(status);
  if (![400, 413, 422].includes(code)) return false;
  const text = String(message ?? '').toLowerCase();
  if (!text) return false;
  return [
    /context[_ -]?(?:length|window|limit)/i,
    /context[^\n]{0,40}(?:exceed|too long|limit|maximum|overflow)/i,
    /(?:exceed|over|beyond)[^\n]{0,30}context/i,
    /maximum context/i,
    /too many tokens/i,
    /(?:prompt|input|request)[^\n]{0,25}(?:too long|exceeds?|too large)/i,
    /token limit/i,
    /reduce[^\n]{0,20}tokens/i,
    /上下文[^\n]{0,18}(?:长度|超限|超过|溢出|过长|限制)/i,
    /(?:超出|超过)[^\n]{0,18}上下文/i,
    /(?:输入|提示词|请求)[^\n]{0,18}(?:过长|太长|过大)/i
  ].some((pattern) => pattern.test(text));
}

/**
 * Return a smaller request-ready message list, or the original list with
 * compressed:false. It never mutates its input.
 */
function compressMessagesForFailover(messages, options = {}) {
  const beforeChars = measureMessagesChars(messages);
  const unchanged = (reason) => ({
    compressed: false,
    reason,
    messages,
    beforeChars,
    afterChars: beforeChars
  });
  if (!Array.isArray(messages) || messages.length < 2) return unchanged('too_short');
  if (hasUnsupportedShape(messages)) return unchanged('unsupported_message_shape');

  const triggerChars = Math.max(1, Number(options.triggerChars) || COMPRESSION_DEFAULTS.triggerChars);
  if (beforeChars < triggerChars) return unchanged('below_threshold');

  const nonSystem = [];
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (!SYSTEM_ROLES.has(message.role)) nonSystem.push({ index, message });
  }
  if (nonSystem.length < 2) return unchanged('no_older_history');

  const requestedKeep = Math.max(
    1,
    Math.min(12, Number(options.keepRecentMessages) || COMPRESSION_DEFAULTS.keepRecentMessages)
  );
  const keepRecent = Math.min(requestedKeep, nonSystem.length - 1);
  const split = nonSystem.length - keepRecent;
  const oldEntries = nonSystem.slice(0, split);
  const recentEntries = nonSystem.slice(split);
  const oldIndexes = new Set(oldEntries.map((entry) => entry.index));
  const perMessageCap = Math.max(120, Number(options.perMessageCap) || COMPRESSION_DEFAULTS.perMessageCap);
  const summaryMaxChars = Math.max(
    600,
    Number(options.summaryMaxChars) || COMPRESSION_DEFAULTS.summaryMaxChars
  );
  const recentChars = measureMessagesChars(recentEntries.map((entry) => entry.message));
  const oldChars = measureMessagesChars(oldEntries.map((entry) => entry.message));
  const targetDigestChars = Math.max(
    400,
    Math.min(summaryMaxChars, Math.floor(Math.max(0, oldChars - 120) * 0.35))
  );
  const rawDigest = oldEntries
    .map(({ message }) => `${roleLabel(message.role)}：${excerptText(message.content, perMessageCap) || '（空）'}`)
    .join('\n');
  const digestBudget = Math.max(200, targetDigestChars - SUMMARY_HEADER.length - 2);
  const digest = excerptText(rawDigest, digestBudget);
  const summaryMessage = {
    role: 'system',
    content: `${SUMMARY_HEADER}\n${digest}`
  };

  const overrides = new Map();
  const rebuild = () => {
    const output = [];
    let summaryInserted = false;
    for (let index = 0; index < messages.length; index += 1) {
      if (oldIndexes.has(index)) {
        if (!summaryInserted) output.push(summaryMessage);
        summaryInserted = true;
        continue;
      }
      output.push(overrides.get(index) || messages[index]);
    }
    return output;
  };

  let output = rebuild();
  const maxTotalChars = Math.max(
    triggerChars + 200,
    Number(options.maxTotalChars) || COMPRESSION_DEFAULTS.maxTotalChars
  );
  const recentCap = Math.max(200, Number(options.recentMessageCap) || COMPRESSION_DEFAULTS.recentMessageCap);
  let excerptedRecent = 0;
  if (measureMessagesChars(output) > maxTotalChars) {
    for (const entry of recentEntries.slice(0, -1)) {
      const source = entry.message;
      if (typeof source.content === 'string' && source.content.length > recentCap) {
        overrides.set(entry.index, { ...source, content: excerptText(source.content, recentCap) });
        excerptedRecent += 1;
      }
    }
    output = rebuild();
  }

  if (measureMessagesChars(output) > maxTotalChars) {
    const lastEntry = recentEntries[recentEntries.length - 1];
    const lastMessage = lastEntry.message;
    if (typeof lastMessage.content === 'string') {
      const blank = { ...lastMessage, content: '' };
      overrides.set(lastEntry.index, blank);
      const othersChars = measureMessagesChars(rebuild());
      overrides.delete(lastEntry.index);
      const allowed = Math.max(1000, maxTotalChars - othersChars - 16);
      if (lastMessage.content.length > allowed) {
        overrides.set(lastEntry.index, {
          ...lastMessage,
          content: excerptText(lastMessage.content, allowed)
        });
        excerptedRecent += 1;
      }
    }
    output = rebuild();
  }

  const afterChars = measureMessagesChars(output);
  if (afterChars >= beforeChars) return unchanged('no_reduction');

  return {
    compressed: true,
    messages: output,
    beforeChars,
    afterChars,
    summarizedMessages: oldEntries.length,
    keptRecentMessages: recentEntries.length,
    excerptedRecent
  };
}

module.exports = {
  COMPRESSION_DEFAULTS,
  SUMMARY_HEADER,
  measureMessagesChars,
  excerptText,
  contextLengthError,
  compressMessagesForFailover
};
