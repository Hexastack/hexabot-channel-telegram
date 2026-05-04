import { describe, expect, it } from '@jest/globals';

import {
  TELEGRAM_CHANNEL_SOURCE_SETTINGS_SCHEMA,
  parseTelegramAllowedChatIds,
} from '../settings.schema';

describe('Telegram settings schema', () => {
  it('applies source defaults', () => {
    const settings = TELEGRAM_CHANNEL_SOURCE_SETTINGS_SCHEMA.parse({});

    expect(settings).toMatchObject({
      bot_token: '',
      webhook_secret_token: '',
      allowed_chat_ids: '',
      enable_private_chats: true,
      enable_group_mentions: true,
      auto_set_webhook: false,
      drop_pending_updates: false,
      thread_inactivity_hours: 24,
    });
  });

  it('parses comma-separated allowed chat ids', () => {
    expect(
      parseTelegramAllowedChatIds({
        allowed_chat_ids: '123, -456, @public_channel,',
      }),
    ).toEqual(['123', '-456', '@public_channel']);
  });
});
