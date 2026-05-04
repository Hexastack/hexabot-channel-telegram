import { describe, expect, it, jest } from '@jest/globals';
import {
  ButtonType,
  FileType,
  OutgoingMessageType,
} from '@hexabot-ai/types';

import { TelegramOutboundMessageEncoder } from '../outbound';
import { Telegram } from '../types';

describe('Telegram outbound encoding', () => {
  it('encodes text messages', async () => {
    const encoder = createEncoder();
    const encoded = await encoder.encode(
      {
        type: OutgoingMessageType.text,
        data: { text: 'Hello' },
      },
      { sourceId: 'source-id' } as any,
    );

    expect(encoded).toEqual({
      method: 'sendMessage',
      payload: { text: 'Hello' },
    });
  });

  it('encodes quick replies as callback buttons', async () => {
    const encoder = createEncoder();
    const encoded = (await encoder.encode(
      {
        type: OutgoingMessageType.quickReply,
        data: {
          text: 'Pick one',
          quickReplies: [{ title: 'Yes', payload: 'YES' }],
        },
      },
      { sourceId: 'source-id' } as any,
    )) as Telegram.OutboundRequest;

    expect(encoded.payload.reply_markup).toEqual({
      inline_keyboard: [
        [
          {
            text: 'Yes',
            callback_data: `${Telegram.QUICK_REPLY_CALLBACK_PREFIX}YES`,
          },
        ],
      ],
    });
  });

  it('encodes URL buttons', async () => {
    const encoder = createEncoder();
    const encoded = (await encoder.encode(
      {
        type: OutgoingMessageType.buttons,
        data: {
          text: 'Open',
          buttons: [
            { type: ButtonType.web_url, title: 'Docs', url: 'example.com' },
          ],
        },
      },
      { sourceId: 'source-id' } as any,
    )) as Telegram.OutboundRequest;

    expect(encoded.payload.reply_markup).toEqual({
      inline_keyboard: [[{ text: 'Docs', url: 'https://example.com' }]],
    });
  });

  it('encodes attachments by public URL', async () => {
    const encoder = createEncoder();
    const encoded = await encoder.encode(
      {
        type: OutgoingMessageType.attachment,
        data: {
          attachment: {
            type: FileType.image,
            payload: { id: 'att-1' },
          },
        },
      },
      { sourceId: 'source-id' } as any,
    );

    expect(encoded).toEqual({
      method: 'sendPhoto',
      payload: { photo: 'https://files.example/att-1' },
    });
  });

  it('encodes list pagination with a view more button', async () => {
    const encoder = createEncoder();
    const encoded = (await encoder.encode(
      {
        type: OutgoingMessageType.list,
        data: {
          options: {
            fields: {
              title: 'title',
              subtitle: 'subtitle',
            },
            buttons: [
              { type: ButtonType.postback, title: 'Select', payload: 'SELECT' },
            ],
          },
          elements: [{ id: '1', title: 'Item 1', subtitle: 'First' }],
          pagination: { total: 2, skip: 0, limit: 1 },
        },
      } as any,
      { sourceId: 'source-id' } as any,
    )) as Telegram.OutboundRequest[];

    expect(encoded).toHaveLength(2);
    expect(encoded[0].payload.text).toBe('Item 1\nFirst');
    expect(encoded[1].payload.reply_markup).toEqual({
      inline_keyboard: [
        [
          {
            text: 'View More',
            callback_data: `${Telegram.POSTBACK_CALLBACK_PREFIX}VIEW_MORE`,
          },
        ],
      ],
    });
  });
});

function createEncoder() {
  return new TelegramOutboundMessageEncoder(
    {
      t: (key: string) => key,
    } as any,
    {
      getPublicUrl: jest.fn(
        async (_sourceId: string, attachment: { id?: string }) =>
          `https://files.example/${attachment.id}`,
      ),
    } as any,
  );
}
