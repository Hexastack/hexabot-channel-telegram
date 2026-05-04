import {
  ChannelAttachmentService,
  ChannelOutboundMessageEncoder,
  ContentOrmEntity,
  I18nService,
} from '@hexabot-ai/api';
import {
  ActionOptions,
  Button,
  ButtonType,
  ContentElement,
  FileType,
  OutgoingMessageType,
  StdOutgoingAttachmentMessageData,
  StdOutgoingButtonsMessageData,
  StdOutgoingListMessageData,
  StdOutgoingMessageEnvelope,
  StdOutgoingQuickRepliesMessageData,
  StdOutgoingTextMessageData,
} from '@hexabot-ai/types';
import { Injectable, Type } from '@nestjs/common';

import { Telegram } from '../types';

export type TelegramSourceScopedEncodeOptions = ActionOptions & {
  sourceId: string;
};

const TELEGRAM_TEXT_LIMIT = 4096;
const TELEGRAM_CAPTION_LIMIT = 1024;
const TELEGRAM_CALLBACK_DATA_LIMIT_BYTES = 64;
const TELEGRAM_BUTTON_TEXT_LIMIT = 64;
const TELEGRAM_BUTTONS_PER_ROW = 2;
const VIEW_MORE_PAYLOAD = 'VIEW_MORE';

export class TelegramOutboundMessageEncoder extends ChannelOutboundMessageEncoder<
  Telegram.OutboundRequest | Telegram.OutboundRequest[],
  TelegramSourceScopedEncodeOptions
> {
  constructor(
    private readonly i18n: I18nService,
    private readonly channelAttachmentService: ChannelAttachmentService,
  ) {
    super();
  }

  async encode(
    envelope: StdOutgoingMessageEnvelope,
    options: TelegramSourceScopedEncodeOptions,
  ): Promise<Telegram.OutboundRequest | Telegram.OutboundRequest[]> {
    if (!options?.sourceId) {
      throw new Error('Missing sourceId in outbound encode options');
    }

    return await this.dispatchEnvelope(envelope, options, {
      [OutgoingMessageType.text]: ({ data }) => this.encodeTextMessage(data),
      [OutgoingMessageType.quickReply]: ({ data }) =>
        this.encodeQuickRepliesMessage(data),
      [OutgoingMessageType.buttons]: ({ data }) =>
        this.encodeButtonsMessage(data),
      [OutgoingMessageType.attachment]: ({ data }, sourceOptions) =>
        this.encodeAttachmentMessage(data, sourceOptions.sourceId),
      [OutgoingMessageType.list]: ({ data }, sourceOptions) =>
        this.encodeListMessage(data, sourceOptions),
      [OutgoingMessageType.carousel]: ({ data }, sourceOptions) =>
        this.encodeCarouselMessage(data, sourceOptions),
    });
  }

  protected encodeTextMessage(
    message: StdOutgoingTextMessageData,
  ): Telegram.OutboundRequest {
    return {
      method: 'sendMessage',
      payload: {
        text: this.requireText(message.text),
      },
    };
  }

  protected encodeQuickRepliesMessage(
    message: StdOutgoingQuickRepliesMessageData,
  ): Telegram.OutboundRequest {
    return {
      method: 'sendMessage',
      payload: {
        text: this.requireText(message.text),
        reply_markup: this.encodeInlineKeyboard(
          message.quickReplies.map(({ title, payload }) =>
            this.encodeCallbackButton(
              title,
              payload,
              Telegram.QUICK_REPLY_CALLBACK_PREFIX,
            ),
          ),
        ),
      },
    };
  }

  protected encodeButtonsMessage(
    message: StdOutgoingButtonsMessageData,
  ): Telegram.OutboundRequest {
    if (message.buttons.length === 0) {
      throw new Error('Telegram buttons message requires at least one button');
    }

    return {
      method: 'sendMessage',
      payload: {
        text: this.requireText(message.text),
        reply_markup: this.encodeInlineKeyboard(
          message.buttons.map((button) => this.encodeButton(button)),
        ),
      },
    };
  }

  protected async encodeAttachmentMessage(
    message: StdOutgoingAttachmentMessageData,
    sourceId: string,
  ): Promise<Telegram.OutboundRequest> {
    const url = await this.channelAttachmentService.getPublicUrl(
      sourceId,
      message.attachment.payload,
    );
    const payload: Record<string, unknown> = {};

    if (message.quickReplies?.length) {
      payload.reply_markup = this.encodeInlineKeyboard(
        message.quickReplies.map(({ title, payload }) =>
          this.encodeCallbackButton(
            title,
            payload,
            Telegram.QUICK_REPLY_CALLBACK_PREFIX,
          ),
        ),
      );
    }

    switch (message.attachment.type) {
      case FileType.image:
        return {
          method: 'sendPhoto',
          payload: {
            ...payload,
            photo: url,
          },
        };
      case FileType.audio:
        return {
          method: 'sendAudio',
          payload: {
            ...payload,
            audio: url,
          },
        };
      case FileType.video:
        return {
          method: 'sendVideo',
          payload: {
            ...payload,
            video: url,
          },
        };
      case FileType.file:
      case FileType.unknown:
      default:
        return {
          method: 'sendDocument',
          payload: {
            ...payload,
            document: url,
          },
        };
    }
  }

  protected async encodeListMessage(
    message: StdOutgoingListMessageData,
    options: TelegramSourceScopedEncodeOptions,
  ): Promise<Telegram.OutboundRequest[]> {
    const messages = this.encodeContentMessages(message, options);
    const hasMore =
      message.pagination.total -
        message.pagination.skip -
        message.pagination.limit >
      0;

    if (hasMore) {
      messages.push({
        method: 'sendMessage',
        payload: {
          text: this.i18n.t('Options'),
          reply_markup: this.encodeInlineKeyboard([
            this.encodeCallbackButton(
              this.i18n.t('View More'),
              VIEW_MORE_PAYLOAD,
              Telegram.POSTBACK_CALLBACK_PREFIX,
            ),
          ]),
        },
      });
    }

    return messages;
  }

  protected async encodeCarouselMessage(
    message: StdOutgoingListMessageData,
    options: TelegramSourceScopedEncodeOptions,
  ): Promise<Telegram.OutboundRequest[]> {
    return this.encodeContentMessages(message, options);
  }

  private encodeContentMessages(
    message: StdOutgoingListMessageData,
    options: TelegramSourceScopedEncodeOptions,
  ): Telegram.OutboundRequest[] {
    if (!message.elements.length) {
      throw new Error('Telegram list message requires at least one element');
    }

    const fields = options.content?.fields ?? message.options.fields;

    if (!fields?.title) {
      throw new Error('Content options are missing the title field');
    }

    const buttons = options.content?.buttons ?? message.options.buttons ?? [];

    return message.elements.map((item) => ({
      method: 'sendMessage',
      payload: {
        text: this.encodeContentText(item, fields),
        ...(buttons.length > 0
          ? {
              reply_markup: this.encodeInlineKeyboard(
                buttons.map((button, index) =>
                  this.encodeContentButton(button, index, item, fields),
                ),
              ),
            }
          : {}),
      },
    }));
  }

  private encodeContentText(
    item: ContentElement,
    fields: NonNullable<ActionOptions['content']>['fields'],
  ): string {
    const lines = [this.stringifyField(item[fields.title])];

    if (fields.subtitle && item[fields.subtitle] !== undefined) {
      lines.push(this.stringifyField(item[fields.subtitle]));
    }

    return this.requireText(lines.filter(Boolean).join('\n'));
  }

  private encodeContentButton(
    button: Button,
    index: number,
    item: ContentElement,
    fields: NonNullable<ActionOptions['content']>['fields'],
  ): Telegram.InlineKeyboardButton {
    const candidate = { ...button };

    if (
      index === 0 &&
      fields.action_title &&
      item[fields.action_title] !== undefined
    ) {
      candidate.title = this.stringifyField(item[fields.action_title]);
    }

    if (candidate.type === ButtonType.web_url) {
      const urlField = fields.url;
      const url =
        urlField && item[urlField] !== undefined
          ? this.stringifyField(item[urlField])
          : ContentOrmEntity.getUrl(item);

      return this.encodeUrlButton(candidate.title, url);
    }

    const payload =
      fields.action_payload && item[fields.action_payload] !== undefined
        ? `${candidate.title}:${this.stringifyField(item[fields.action_payload])}`
        : `${candidate.title}:${ContentOrmEntity.getPayload(item)}`;

    return this.encodeCallbackButton(
      candidate.title,
      payload,
      Telegram.POSTBACK_CALLBACK_PREFIX,
    );
  }

  private encodeButton(button: Button): Telegram.InlineKeyboardButton {
    if (button.type === ButtonType.web_url) {
      return this.encodeUrlButton(button.title, button.url);
    }

    return this.encodeCallbackButton(
      button.title,
      button.payload,
      Telegram.POSTBACK_CALLBACK_PREFIX,
    );
  }

  private encodeCallbackButton(
    title: string,
    payload: string,
    prefix: string,
  ): Telegram.InlineKeyboardButton {
    const callbackData = `${prefix}${payload}`;

    if (
      Buffer.byteLength(callbackData, 'utf8') >
      TELEGRAM_CALLBACK_DATA_LIMIT_BYTES
    ) {
      throw new Error(
        `Telegram callback data exceeds ${TELEGRAM_CALLBACK_DATA_LIMIT_BYTES} bytes`,
      );
    }

    return {
      text: this.truncateText(title, TELEGRAM_BUTTON_TEXT_LIMIT),
      callback_data: callbackData,
    };
  }

  private encodeUrlButton(
    title: string,
    url: string,
  ): Telegram.InlineKeyboardButton {
    return {
      text: this.truncateText(title, TELEGRAM_BUTTON_TEXT_LIMIT),
      url: this.ensureHttpUrl(url),
    };
  }

  private encodeInlineKeyboard(
    buttons: Telegram.InlineKeyboardButton[],
  ): Telegram.InlineKeyboardMarkup {
    const rows: Telegram.InlineKeyboardButton[][] = [];

    for (let index = 0; index < buttons.length; index += TELEGRAM_BUTTONS_PER_ROW) {
      rows.push(buttons.slice(index, index + TELEGRAM_BUTTONS_PER_ROW));
    }

    return {
      inline_keyboard: rows,
    };
  }

  private requireText(text: string): string {
    if (text.length > TELEGRAM_TEXT_LIMIT) {
      throw new Error(
        `Telegram message text exceeds ${TELEGRAM_TEXT_LIMIT} characters`,
      );
    }

    return text || '\u200B';
  }

  private truncateText(value: string, max: number): string {
    if (value.length <= max) {
      return value;
    }

    return value.slice(0, Math.max(0, max - 1)).trimEnd() || value.slice(0, max);
  }

  private stringifyField(value: unknown): string {
    return value === undefined || value === null ? '' : String(value);
  }

  private ensureHttpUrl(url: string): string {
    return /^https?:\/\//i.test(url) ? url : `https://${url}`;
  }
}

export function createTelegramOutboundMessageEncoder(
  _channelName: string,
): Type<TelegramOutboundMessageEncoder> {
  @Injectable()
  class BoundTelegramOutboundMessageEncoder extends TelegramOutboundMessageEncoder {
    constructor(
      i18n: I18nService,
      channelAttachmentService: ChannelAttachmentService,
    ) {
      super(i18n, channelAttachmentService);
    }
  }

  return BoundTelegramOutboundMessageEncoder;
}

export default TelegramOutboundMessageEncoder;

