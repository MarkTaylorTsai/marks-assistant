// Thin wrapper around the LINE Messaging API client: lazy creation, retries
// on 429/5xx, and text truncation to LINE's 5000-character limit.

const line = require('@line/bot-sdk');
const { truncate } = require('./format');

let client = null;

function getClient() {
  if (client) return client;
  const channelAccessToken = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  if (!channelAccessToken) throw new Error('LINE_CHANNEL_ACCESS_TOKEN is not set');
  client = new line.Client({ channelAccessToken, channelSecret: process.env.LINE_CHANNEL_SECRET });
  return client;
}

async function withRetry(apiCall, maxRetries = 3, baseDelay = 500) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await apiCall();
    } catch (error) {
      const status = error.statusCode || error.response?.status || error.originalError?.response?.status;
      const retryable = status === 429 || status >= 500;
      if (!retryable || attempt >= maxRetries) {
        const details = error.originalError?.response?.data || error.response?.data;
        console.error('❌ LINE API call failed:', { status, message: error.message, details });
        throw error;
      }
      const delay = baseDelay * 2 ** (attempt - 1);
      console.warn(`⚠️ LINE API call failed (attempt ${attempt}/${maxRetries}), retrying in ${delay}ms`);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

function toMessages(messages) {
  const list = Array.isArray(messages) ? messages : [messages];
  return list.map((message) => (typeof message === 'string'
    ? { type: 'text', text: truncate(message) }
    : message));
}

async function reply(replyToken, messages) {
  return withRetry(() => getClient().replyMessage(replyToken, toMessages(messages)));
}

async function push(userId, messages) {
  return withRetry(() => getClient().pushMessage(userId, toMessages(messages)));
}

module.exports = { reply, push, withRetry };
