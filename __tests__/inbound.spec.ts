import { describe, expect, it, jest } from '@jest/globals';
import { IncomingMessageType } from '@hexabot-ai/types';

import TelegramChannelHandler from '../index.channel';
import {
  TelegramAttachmentMessageInboundEvent,
  TelegramInboundEventDecoder,
} from '../inbound';
import { Telegram } from '../types';

const channelAttrs: Telegram.ChannelAttrs = {
  chatId: '123',
  chatType: 'private',
  firstName: 'Ada',
  botId: '99',
  botUsername: 'hexabot',
};

describe('Telegram inbound decoding', () => {
  it('decodes private text updates through the handler', async () => {
    const handler = createHandler();
    const events = await handler.decode(
      {
        body: {
          update_id: 1,
          message: {
            message_id: 2,
            date: 1700000000,
            chat: { id: 123, type: 'private' },
            from: { id: 7, is_bot: false, first_name: 'Ada' },
            text: 'hello',
          },
        },
      },
      source(),
    );

    expect(events).toHaveLength(1);
    expect(events[0].getMessageType()).toBe(IncomingMessageType.text);
    expect(events[0].getText()).toBe('hello');
  });

  it('strips bot mentions in group messages', async () => {
    const handler = createHandler();
    const events = await handler.decode(
      {
        body: {
          update_id: 1,
          message: {
            message_id: 2,
            date: 1700000000,
            chat: { id: -100, type: 'supergroup', title: 'Ops' },
            from: { id: 7, is_bot: false, first_name: 'Ada' },
            text: '@hexabot deploy status',
          },
        },
      },
      source(),
    );

    expect(events).toHaveLength(1);
    expect(events[0].getText()).toBe('deploy status');
  });

  it('decodes callback query data as postbacks', () => {
    const decoder = new TelegramInboundEventDecoder('telegram');
    const events = decoder.createEvents(
      {
        kind: 'callback_query',
        updateId: '10',
        callbackQuery: {
          id: 'cb-1',
          from: { id: 7, is_bot: false, first_name: 'Ada' },
          message: {
            message_id: 2,
            date: 1700000000,
            chat: { id: 123, type: 'private' },
          },
          data: `${Telegram.POSTBACK_CALLBACK_PREFIX}YES`,
        },
      },
      channelAttrs,
    );

    expect(events).toHaveLength(1);
    expect((events[0] as any).getMessageType()).toBe(
      IncomingMessageType.postback,
    );
    expect((events[0] as any).getPayload()).toBe('YES');
  });

  it('decodes locations', () => {
    const decoder = new TelegramInboundEventDecoder('telegram');
    const events = decoder.createEvents(
      {
        kind: 'message',
        updateId: '10',
        message: {
          message_id: 2,
          date: 1700000000,
          chat: { id: 123, type: 'private' },
          location: { latitude: 36.8, longitude: 10.1 },
        },
      },
      channelAttrs,
    );

    expect((events[0] as any).getMessageType()).toBe(
      IncomingMessageType.location,
    );
    expect((events[0] as any).getPayload()).toEqual({
      type: 'location',
      coordinates: { lat: 36.8, lon: 10.1 },
    });
  });

  it('decodes photo and document attachments', () => {
    const decoder = new TelegramInboundEventDecoder('telegram');
    const photoEvents = decoder.createEvents(
      {
        kind: 'message',
        updateId: '10',
        message: {
          message_id: 2,
          date: 1700000000,
          chat: { id: 123, type: 'private' },
          photo: [
            { file_id: 'small', file_unique_id: 'small-u', file_size: 10 },
            { file_id: 'large', file_unique_id: 'large-u', file_size: 99 },
          ],
        },
      },
      channelAttrs,
    );
    const documentEvents = decoder.createEvents(
      {
        kind: 'message',
        updateId: '11',
        message: {
          message_id: 3,
          date: 1700000000,
          chat: { id: 123, type: 'private' },
          document: {
            file_id: 'doc',
            file_unique_id: 'doc-u',
            file_name: 'report.pdf',
            mime_type: 'application/pdf',
          },
        },
      },
      channelAttrs,
    );

    expect(photoEvents[0]).toBeInstanceOf(TelegramAttachmentMessageInboundEvent);
    expect(
      (photoEvents[0] as TelegramAttachmentMessageInboundEvent).getRemoteAttachments()[0]
        .fileId,
    ).toBe('large');
    expect(documentEvents[0]).toBeInstanceOf(
      TelegramAttachmentMessageInboundEvent,
    );
  });
});

function createHandler() {
  const handler = new TelegramChannelHandler() as any;

  handler.inboundEventDecoder = new TelegramInboundEventDecoder('telegram');
  handler.telegramApi = {
    getMe: jest.fn(async () => ({
      id: '99',
      is_bot: true,
      first_name: 'Hexabot',
      username: 'hexabot',
    })),
  };
  handler.credentialService = {
    findOneValue: jest.fn(async (id: string) =>
      id === 'bot-token-credential' ? '123:abc' : 'secret',
    ),
  };

  return handler;
}

function source() {
  return {
    id: 'source-id',
    channel: 'telegram',
    state: true,
    settings: {
      bot_token: 'bot-token-credential',
      webhook_secret_token: 'secret-credential',
    },
  } as any;
}
