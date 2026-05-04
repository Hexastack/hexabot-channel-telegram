import { Readable } from 'stream';

import { AttachmentFile } from '@hexabot-ai/api';
import { Injectable } from '@nestjs/common';

import { TelegramResolvedChannelSettings } from '../settings.schema';
import { Telegram } from '../types';

const TELEGRAM_API_BASE_URL = 'https://api.telegram.org';
const TELEGRAM_FILE_BASE_URL = 'https://api.telegram.org/file';

@Injectable()
export class TelegramBotApiService {
  async getMe(
    settings: Pick<TelegramResolvedChannelSettings, 'bot_token'>,
  ): Promise<Telegram.User> {
    return await this.request<Telegram.User>(settings.bot_token, 'getMe');
  }

  async setWebhook(
    settings: Pick<
      TelegramResolvedChannelSettings,
      'bot_token' | 'webhook_secret_token' | 'drop_pending_updates'
    >,
    url: string,
  ): Promise<boolean> {
    return await this.request<boolean>(settings.bot_token, 'setWebhook', {
      url,
      secret_token: settings.webhook_secret_token,
      drop_pending_updates: settings.drop_pending_updates,
      allowed_updates: ['message', 'callback_query'],
    });
  }

  async deleteWebhook(
    settings: Pick<
      TelegramResolvedChannelSettings,
      'bot_token' | 'drop_pending_updates'
    >,
  ): Promise<boolean> {
    return await this.request<boolean>(settings.bot_token, 'deleteWebhook', {
      drop_pending_updates: settings.drop_pending_updates,
    });
  }

  async getWebhookInfo(
    settings: Pick<TelegramResolvedChannelSettings, 'bot_token'>,
  ): Promise<Telegram.WebhookInfo> {
    return await this.request<Telegram.WebhookInfo>(
      settings.bot_token,
      'getWebhookInfo',
    );
  }

  async send(
    settings: Pick<TelegramResolvedChannelSettings, 'bot_token'>,
    method: Telegram.OutboundRequest['method'],
    payload: Record<string, unknown>,
  ): Promise<Telegram.SendMessageResult> {
    return await this.request<Telegram.SendMessageResult>(
      settings.bot_token,
      method,
      payload,
    );
  }

  async sendChatAction(
    settings: Pick<TelegramResolvedChannelSettings, 'bot_token'>,
    payload: {
      chat_id: string;
      action: string;
      message_thread_id?: number;
    },
  ): Promise<boolean> {
    return await this.request<boolean>(
      settings.bot_token,
      'sendChatAction',
      payload,
    );
  }

  async answerCallbackQuery(
    settings: Pick<TelegramResolvedChannelSettings, 'bot_token'>,
    callbackQueryId: string,
  ): Promise<boolean> {
    return await this.request<boolean>(
      settings.bot_token,
      'answerCallbackQuery',
      {
        callback_query_id: callbackQueryId,
      },
    );
  }

  async getFile(
    settings: Pick<TelegramResolvedChannelSettings, 'bot_token'>,
    fileId: string,
  ): Promise<Telegram.BotFile> {
    return await this.request<Telegram.BotFile>(settings.bot_token, 'getFile', {
      file_id: fileId,
    });
  }

  async downloadFile(
    settings: Pick<TelegramResolvedChannelSettings, 'bot_token'>,
    remote: Telegram.RemoteAttachment,
    name?: string,
  ): Promise<AttachmentFile> {
    const file = await this.getFile(settings, remote.fileId);

    if (!file.file_path) {
      throw new Error('Telegram file path is missing');
    }

    const url = `${TELEGRAM_FILE_BASE_URL}/bot${settings.bot_token}/${file.file_path}`;
    const response = await fetch(url);

    if (!response.ok) {
      throw new Error(
        `Telegram file download failed with status ${response.status}`,
      );
    }

    const contentType =
      response.headers.get('content-type') ??
      remote.mimeType ??
      'application/octet-stream';
    const contentLength = Number(
      response.headers.get('content-length') ?? remote.fileSize ?? file.file_size ?? 0,
    );
    const body = response.body;

    return {
      file: body
        ? Readable.fromWeb(body as unknown as Parameters<typeof Readable.fromWeb>[0])
        : Buffer.from(await response.arrayBuffer()),
      name,
      size: Number.isFinite(contentLength) ? contentLength : 0,
      type: contentType.split(';')[0],
    };
  }

  private async request<T>(
    token: string,
    method: string,
    payload?: Record<string, unknown>,
  ): Promise<T> {
    if (!token) {
      throw new Error('Telegram bot token is required');
    }

    const response = await fetch(
      `${TELEGRAM_API_BASE_URL}/bot${token}/${method}`,
      {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
        },
        body: JSON.stringify(payload ?? {}),
      },
    );
    const data = (await response.json()) as Telegram.BotApiResponse<T>;

    if (!response.ok || !data.ok) {
      throw new Error(
        data.description ||
          `Telegram Bot API request failed with status ${response.status}`,
      );
    }

    return data.result as T;
  }
}

export default TelegramBotApiService;

