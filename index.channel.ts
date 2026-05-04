import { createHash, randomUUID, timingSafeEqual } from 'crypto';

import {
  ChannelCapabilities,
  ChannelHealthContext,
  ChannelInboundEvent,
  CredentialService,
  DEFAULT_CHANNEL_CAPABILITIES,
  ExtensionInject,
  HttpChannelHandler,
  LanguageService,
  MessageInboundEvent,
  SocketRequest,
  SocketResponse,
  SourceService,
  SubscriberCreateDto,
  config,
} from '@hexabot-ai/api';
import type {
  ActionOptions,
  IntegrationHealthItem,
  Source,
  StdOutgoingMessageEnvelope,
} from '@hexabot-ai/types';
import { FileType, OutgoingMessageType, StdEventType } from '@hexabot-ai/types';
import { Inject, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { OnEvent } from '@nestjs/event-emitter';
import { Request, Response } from 'express';

import {
  TelegramInboundEventDecoder,
  createTelegramInboundEventDecoder,
} from './inbound';
import { TelegramAttachmentMessageInboundEvent } from './inbound/events';
import {
  TelegramOutboundMessageEncoder,
  createTelegramOutboundMessageEncoder,
} from './outbound';
import { TelegramBotApiService } from './services';
import {
  TELEGRAM_CHANNEL_NAME,
  TELEGRAM_CHANNEL_SOURCE_SETTINGS_SCHEMA,
  TELEGRAM_CREDENTIAL_SETTING_KEYS,
  TELEGRAM_REQUIRED_SETTING_KEYS,
  TelegramChannelSettings,
  TelegramCredentialSettingKey,
  TelegramResolvedChannelSettings,
  parseTelegramAllowedChatIds,
} from './settings.schema';
import { Telegram } from './types';

type EntityHookPayload<T> = {
  entity?: T;
  databaseEntity?: T;
  payload?: Record<string, unknown>;
};

type BotIdentityCache = {
  tokenFingerprint: string;
  bot: Telegram.User;
};

const MAX_TYPING_DELAY_MS = 10000;

@Injectable()
export default class TelegramChannelHandler extends HttpChannelHandler<
  typeof TELEGRAM_CHANNEL_NAME
> {
  @Inject(SourceService)
  private readonly sourceService!: SourceService;

  @Inject(LanguageService)
  private readonly languageService!: LanguageService;

  @Inject(ModuleRef)
  private readonly credentialsModuleRef!: ModuleRef;

  @ExtensionInject((name) => createTelegramInboundEventDecoder(name))
  private inboundEventDecoder!: TelegramInboundEventDecoder;

  @ExtensionInject((name) => createTelegramOutboundMessageEncoder(name))
  private outboundMessageEncoder!: TelegramOutboundMessageEncoder;

  @ExtensionInject(TelegramBotApiService)
  private telegramApi!: TelegramBotApiService;

  private credentialService?: CredentialService;

  private readonly botIdentityCache = new Map<string, BotIdentityCache>();

  private readonly webhookErrors = new Map<string, string>();

  constructor() {
    super(TELEGRAM_CHANNEL_NAME, TELEGRAM_CHANNEL_SOURCE_SETTINGS_SCHEMA);
  }

  override async onModuleInit(): Promise<void> {
    await super.onModuleInit();
    await this.syncActiveSources();
  }

  getCapabilities(): ChannelCapabilities {
    return {
      ...DEFAULT_CHANNEL_CAPABILITIES,
      typingIndicator: true,
      maxTextLength: 4096,
    };
  }

  override async handle(
    req: Request | SocketRequest,
    res: Response | SocketResponse,
    source: Source,
    workflowId?: string,
  ): Promise<void> {
    if (this.isSocketRequest(req) || this.isSocketResponse(res)) {
      res.status(400).json({ error: 'Telegram webhooks require HTTP transport' });

      return;
    }

    const httpReq = req as Request;
    const httpRes = res as Response;

    if (httpReq.method === 'GET') {
      return this.verifyWebhook(httpReq, httpRes, source);
    }

    try {
      await this.verifySignature(httpReq, httpRes, source);
    } catch (err) {
      this.logger.warn('Telegram webhook signature verification failed', err);
      httpRes.status(401).json({ error: 'Unauthorized' });

      return;
    }

    let events: Array<
      ChannelInboundEvent<
        typeof TELEGRAM_CHANNEL_NAME,
        Telegram.IncomingPayload,
        Telegram.ChannelAttrs
      >
    >;

    try {
      events = (await this.decode(httpReq, source)) as typeof events;
    } catch (err) {
      this.logger.warn('Failed to decode Telegram webhook payload', err);
      httpRes.status(400).json({ error: 'Bad Request' });

      return;
    }

    httpRes.status(200).json({ success: true });

    await this.answerCallbackQueries(events, source.settings);

    for (const event of events) {
      event.setHandler(this);
      event.setSourceContext(source.id, source.settings);

      if (workflowId) {
        event.setWorkflowId(workflowId);
      }

      try {
        const subscriber = await this.resolveSubscriber(event);
        event.setInitiator(subscriber);

        if (event.getEventType() === StdEventType.message) {
          const messageEvent = event as MessageInboundEvent<
            typeof TELEGRAM_CHANNEL_NAME
          >;
          await messageEvent.preprocess();
          await this.channelEventBus.emitMessage(messageEvent);
        } else {
          this.channelEventBus.emitStatusEvent(event);
        }
      } catch (err) {
        this.logger.error('Failed to process Telegram webhook event', err);
      }
    }
  }

  protected async verifyWebhook(
    _req: Request,
    res: Response,
    _source: Source,
  ): Promise<void> {
    res.sendStatus(200);
  }

  protected async verifySignature(
    req: Request,
    _res: Response,
    source: Source,
  ): Promise<void> {
    const settings = await this.parseSettingsWithCredentials(source.settings, [
      'webhook_secret_token',
    ]);

    if (!settings.webhook_secret_token) {
      throw new Error('Telegram webhook secret token is required');
    }

    const signature = this.getHeader(
      req,
      'x-telegram-bot-api-secret-token',
    );

    if (!signature) {
      throw new Error('Missing Telegram webhook secret token header');
    }

    if (!this.safeCompare(signature, settings.webhook_secret_token)) {
      throw new Error('Invalid Telegram webhook secret token');
    }
  }

  protected async decode(req: Request, source: Source) {
    const update = Telegram.updateSchema.parse(req.body);
    const settings = await this.parseSettingsWithCredentials(source.settings, [
      'bot_token',
    ]);
    const bot = await this.resolveBotIdentity(source.id, settings);
    const payload = this.createIncomingPayload(update, settings, bot);

    if (!payload) {
      return [];
    }

    const channelAttrs = this.createChannelAttrs(payload, bot);

    return this.inboundEventDecoder.createEvents(payload, channelAttrs);
  }

  protected async doSendMessage(
    event: MessageInboundEvent<typeof TELEGRAM_CHANNEL_NAME>,
    envelope: StdOutgoingMessageEnvelope,
    options: ActionOptions,
  ): Promise<{ mid: string }> {
    const settings = await this.parseSettingsWithCredentials(
      event.getSourceSettings(),
      ['bot_token'],
    );
    const sourceId = event.getSourceId();

    if (!sourceId) {
      throw new Error('Cannot send Telegram message without source id');
    }

    const channelAttrs = event.getChannelAttrs<Telegram.ChannelAttrs>();
    const chatId = channelAttrs.chatId || event.getSenderForeignId();

    if (!chatId) {
      throw new Error('Cannot send Telegram message without chat id');
    }

    const encoded = await this.outboundMessageEncoder.encode(envelope, {
      ...(options ?? {}),
      sourceId,
    });
    const requests = Array.isArray(encoded) ? encoded : [encoded];

    if (options?.typing) {
      await this.sendTypingIndicator(settings, channelAttrs, envelope, options.typing);
    }

    let lastMessageId: string = randomUUID();

    for (const request of requests) {
      const response = await this.telegramApi.send(settings, request.method, {
        ...request.payload,
        chat_id: chatId,
        ...(channelAttrs.messageThreadId
          ? { message_thread_id: channelAttrs.messageThreadId }
          : {}),
      });

      lastMessageId = String(response.message_id ?? lastMessageId);
    }

    return { mid: lastMessageId };
  }

  async getSubscriberData(
    event: MessageInboundEvent<typeof TELEGRAM_CHANNEL_NAME>,
  ): Promise<SubscriberCreateDto> {
    const sourceId = event.getSourceId();
    const foreignId = event.getSenderForeignId();
    const channelAttrs = event.getChannelAttrs<Telegram.ChannelAttrs>();
    const defaultLanguage = await this.getDefaultLanguageSafe();
    const isPrivateChat = channelAttrs.chatType === 'private';
    const firstName = isPrivateChat
      ? channelAttrs.firstName || channelAttrs.username || 'Telegram'
      : channelAttrs.chatTitle || 'Telegram';
    const lastName = isPrivateChat
      ? channelAttrs.lastName || 'User'
      : channelAttrs.chatType || 'Chat';

    return {
      foreignId,
      firstName,
      lastName,
      assignedTo: null,
      assignedAt: null,
      lastvisit: new Date(),
      retainedFrom: new Date(),
      avatar: null,
      channel: event.getChannelData(),
      language: channelAttrs.languageCode?.slice(0, 2) || defaultLanguage,
      locale: channelAttrs.languageCode ?? '',
      timezone: 0,
      gender: null,
      country: null,
      labels: [],
      source: sourceId ?? '',
    };
  }

  async getMessageAttachments(
    event: MessageInboundEvent<typeof TELEGRAM_CHANNEL_NAME>,
  ) {
    if (!(event instanceof TelegramAttachmentMessageInboundEvent)) {
      return [];
    }

    const settings = await this.parseSettingsWithCredentials(
      event.getSourceSettings(),
      ['bot_token'],
    );

    return await Promise.all(
      event
        .getRemoteAttachments()
        .map((attachment) =>
          this.telegramApi.downloadFile(
            settings,
            attachment,
            this.resolveAttachmentName(attachment),
          ),
        ),
    );
  }

  async getIntegrationHealth(context: ChannelHealthContext) {
    const activeSources = context.sources.filter((source) => source.state);
    const missingSettings = (
      await Promise.all(
        activeSources.map(async (source) => {
          const settings = this.parseSettings(source.settings);

          if (!this.hasCredentialRefs(settings)) {
            return source;
          }

          const resolvedSettings = await this.resolveSettingsCredentials(
            settings,
            TELEGRAM_CREDENTIAL_SETTING_KEYS,
          );

          return this.hasCredentialValues(resolvedSettings) ? null : source;
        }),
      )
    ).filter((source): source is Source => source !== null);
    const erroredSources = activeSources.filter((source) =>
      this.webhookErrors.has(source.id),
    );

    if (
      activeSources.length === 0 ||
      (missingSettings.length === 0 && erroredSources.length === 0)
    ) {
      return {
        ...context.defaultHealth,
        details: {
          ...(context.defaultHealth.details ?? {}),
          requiredSettings: [...TELEGRAM_REQUIRED_SETTING_KEYS],
          webhookErrors: Object.fromEntries(this.webhookErrors.entries()),
        },
      } satisfies Partial<IntegrationHealthItem>;
    }

    return {
      status: 'unhealthy',
      reason:
        missingSettings.length > 0
          ? 'telegram.missing_required_settings'
          : 'telegram.webhook_sync_failed',
      message: `${missingSettings.length + erroredSources.length} active Telegram source${
        missingSettings.length + erroredSources.length === 1 ? '' : 's'
      } require attention.`,
      details: {
        activeSources: activeSources.length,
        missingRequiredSettings: missingSettings.length,
        webhookSyncErrors: erroredSources.length,
        requiredSettings: [...TELEGRAM_REQUIRED_SETTING_KEYS],
        errors: Object.fromEntries(this.webhookErrors.entries()),
      },
    } satisfies Partial<IntegrationHealthItem>;
  }

  @OnEvent('hook:source:postCreate', { async: true })
  @OnEvent('hook:source:postUpdate', { async: true })
  async handleSourceMutated(event: EntityHookPayload<Source>): Promise<void> {
    const source = event.entity;

    if (!source || source.channel !== TELEGRAM_CHANNEL_NAME) {
      return;
    }

    await this.syncSourceWebhook(source);
  }

  private async syncActiveSources(): Promise<void> {
    const sources = await this.sourceService.find({
      where: {
        channel: TELEGRAM_CHANNEL_NAME,
      },
    });

    await Promise.all(sources.map((source) => this.syncSourceWebhook(source)));
  }

  private async syncSourceWebhook(source: Source): Promise<void> {
    const settings = this.parseSettings(source.settings);

    if (!settings.auto_set_webhook) {
      this.webhookErrors.delete(source.id);

      return;
    }

    try {
      const resolvedSettings = await this.resolveSettingsCredentials(settings, [
        'bot_token',
        'webhook_secret_token',
      ]);

      if (!resolvedSettings.bot_token) {
        throw new Error('Missing Telegram bot token value');
      }

      if (source.state) {
        if (!resolvedSettings.webhook_secret_token) {
          throw new Error('Missing Telegram webhook secret token value');
        }

        await this.telegramApi.setWebhook(
          resolvedSettings,
          this.buildWebhookUrl(source.id),
        );
      } else {
        await this.telegramApi.deleteWebhook(resolvedSettings);
      }

      this.webhookErrors.delete(source.id);
    } catch (err) {
      const message = this.errorMessage(err);
      this.webhookErrors.set(source.id, message);
      this.logger.error(
        `Failed to sync Telegram webhook for source ${source.id}`,
        err,
      );
    }
  }

  private createIncomingPayload(
    update: Telegram.Update,
    settings: TelegramResolvedChannelSettings,
    bot: Telegram.User,
  ): Telegram.IncomingPayload | null {
    if (update.message) {
      if (update.message.from?.is_bot) {
        return null;
      }

      if (!this.isMessageAllowed(update.message, settings, bot)) {
        return null;
      }

      return {
        kind: 'message',
        updateId: update.update_id,
        message: update.message,
        text: update.message.text
          ? this.stripBotAddress(update.message.text, bot.username)
          : undefined,
      };
    }

    if (update.callback_query) {
      if (update.callback_query.from.is_bot || !update.callback_query.message) {
        return null;
      }

      if (
        !this.isChatAllowed(update.callback_query.message.chat, settings, true)
      ) {
        return null;
      }

      return {
        kind: 'callback_query',
        updateId: update.update_id,
        callbackQuery: update.callback_query,
      };
    }

    return null;
  }

  private isMessageAllowed(
    message: Telegram.Message,
    settings: TelegramResolvedChannelSettings,
    bot: Telegram.User,
  ): boolean {
    if (!this.isChatAllowed(message.chat, settings, false)) {
      return false;
    }

    if (message.chat.type === 'private') {
      return true;
    }

    if (!this.isGroupChat(message.chat.type)) {
      return false;
    }

    return this.isGroupMessageAddressedToBot(message, bot.username);
  }

  private isChatAllowed(
    chat: Telegram.Chat,
    settings: TelegramResolvedChannelSettings,
    isCallback: boolean,
  ): boolean {
    const allowedChatIds = parseTelegramAllowedChatIds(settings);

    if (allowedChatIds.length > 0 && !allowedChatIds.includes(chat.id)) {
      return false;
    }

    if (chat.type === 'private') {
      return settings.enable_private_chats;
    }

    if (this.isGroupChat(chat.type)) {
      return settings.enable_group_mentions || isCallback;
    }

    return false;
  }

  private isGroupMessageAddressedToBot(
    message: Telegram.Message,
    botUsername: string | undefined,
  ): boolean {
    const text = message.text ?? message.caption ?? '';

    if (!text.trim()) {
      return false;
    }

    if (/^\/[a-zA-Z0-9_]+(?:\s|$)/.test(text)) {
      return true;
    }

    if (!botUsername) {
      return false;
    }

    const escapedUsername = this.escapeRegExp(botUsername);

    return (
      new RegExp(`^/[a-zA-Z0-9_]+@${escapedUsername}(?:\\s|$)`, 'i').test(
        text,
      ) || new RegExp(`(^|\\s)@${escapedUsername}(?=\\b|\\s|$)`, 'i').test(text)
    );
  }

  private stripBotAddress(
    text: string,
    botUsername: string | undefined,
  ): string {
    if (!botUsername) {
      return text.trim();
    }

    const escapedUsername = this.escapeRegExp(botUsername);

    return text
      .replace(
        new RegExp(`^(/[a-zA-Z0-9_]+)@${escapedUsername}(?=\\s|$)`, 'i'),
        '$1',
      )
      .replace(new RegExp(`(^|\\s)@${escapedUsername}(?=\\b|\\s|$)`, 'gi'), ' ')
      .trim();
  }

  private createChannelAttrs(
    payload: Telegram.IncomingPayload,
    bot: Telegram.User,
  ): Telegram.ChannelAttrs {
    const message =
      payload.kind === 'message'
        ? payload.message
        : payload.callbackQuery.message!;
    const from =
      payload.kind === 'message' ? message.from : payload.callbackQuery.from;
    const chat = message.chat;

    return {
      chatId: chat.id,
      chatType: chat.type,
      chatTitle:
        chat.title ??
        [chat.first_name, chat.last_name].filter(Boolean).join(' ') ??
        chat.username,
      messageThreadId: message.message_thread_id,
      fromId: from?.id,
      username: from?.username,
      firstName: from?.first_name ?? chat.first_name,
      lastName: from?.last_name ?? chat.last_name,
      languageCode: from?.language_code,
      botId: bot.id,
      botUsername: bot.username,
    };
  }

  private async answerCallbackQueries(
    events: Array<ChannelInboundEvent<typeof TELEGRAM_CHANNEL_NAME>>,
    settingsInput: unknown,
  ): Promise<void> {
    const callbackIds = events
      .map((event) => event.getRaw<Telegram.IncomingPayload>())
      .filter(
        (payload): payload is Telegram.CallbackPayload =>
          payload.kind === 'callback_query',
      )
      .map((payload) => payload.callbackQuery.id);

    if (callbackIds.length === 0) {
      return;
    }

    const settings = await this.parseSettingsWithCredentials(settingsInput, [
      'bot_token',
    ]);

    await Promise.all(
      callbackIds.map((callbackId) =>
        this.telegramApi.answerCallbackQuery(settings, callbackId).catch((err) => {
          this.logger.warn('Failed to answer Telegram callback query', err);
        }),
      ),
    );
  }

  private async sendTypingIndicator(
    settings: TelegramResolvedChannelSettings,
    channelAttrs: Telegram.ChannelAttrs,
    envelope: StdOutgoingMessageEnvelope,
    typing: boolean | number,
  ): Promise<void> {
    const timeout = this.resolveTypingTimeout(envelope, typing);

    try {
      await this.telegramApi.sendChatAction(settings, {
        chat_id: channelAttrs.chatId,
        action: this.resolveTypingAction(envelope),
        ...(channelAttrs.messageThreadId
          ? { message_thread_id: channelAttrs.messageThreadId }
          : {}),
      });
      await this.sleep(timeout);
    } catch (err) {
      this.logger.error('Failed to send Telegram typing indicator', err);
    }
  }

  private resolveTypingAction(envelope: StdOutgoingMessageEnvelope): string {
    if (envelope.type !== OutgoingMessageType.attachment) {
      return 'typing';
    }

    switch (envelope.data.attachment.type) {
      case FileType.image:
        return 'upload_photo';
      case FileType.video:
        return 'upload_video';
      case FileType.audio:
        return 'upload_voice';
      case FileType.file:
      case FileType.unknown:
      default:
        return 'upload_document';
    }
  }

  private resolveTypingTimeout(
    envelope: StdOutgoingMessageEnvelope,
    typing: boolean | number,
  ): number {
    const autoTimeout =
      envelope.data && 'text' in envelope.data
        ? String(envelope.data.text).length * 10
        : 1000;
    const timeout = typeof typing === 'number' ? typing : autoTimeout;

    return Math.min(timeout, MAX_TYPING_DELAY_MS);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private async resolveBotIdentity(
    sourceId: string,
    settings: TelegramResolvedChannelSettings,
  ): Promise<Telegram.User> {
    const tokenFingerprint = this.fingerprint(settings.bot_token);
    const cached = this.botIdentityCache.get(sourceId);

    if (cached?.tokenFingerprint === tokenFingerprint) {
      return cached.bot;
    }

    const bot = await this.telegramApi.getMe(settings);

    this.botIdentityCache.set(sourceId, {
      tokenFingerprint,
      bot,
    });

    return bot;
  }

  private parseSettings(settings: unknown): TelegramChannelSettings {
    return TELEGRAM_CHANNEL_SOURCE_SETTINGS_SCHEMA.parse(settings ?? {});
  }

  private async parseSettingsWithCredentials(
    settings: unknown,
    credentialKeys: readonly TelegramCredentialSettingKey[],
  ): Promise<TelegramResolvedChannelSettings> {
    return await this.resolveSettingsCredentials(
      this.parseSettings(settings),
      credentialKeys,
    );
  }

  private async resolveSettingsCredentials(
    settings: TelegramChannelSettings,
    credentialKeys: readonly TelegramCredentialSettingKey[],
  ): Promise<TelegramResolvedChannelSettings> {
    const resolvedSettings = { ...settings };

    await Promise.all(
      credentialKeys.map(async (key) => {
        resolvedSettings[key] = await this.resolveCredentialValue(settings[key]);
      }),
    );

    return resolvedSettings;
  }

  private async resolveCredentialValue(credentialId: string): Promise<string> {
    const id = credentialId.trim();

    if (!id) {
      return '';
    }

    const value = await this.getCredentialService().findOneValue(id);

    return value.trim();
  }

  private getCredentialService(): CredentialService {
    if (!this.credentialService) {
      this.credentialService = this.credentialsModuleRef.get(
        CredentialService,
        { strict: false },
      );
    }

    return this.credentialService;
  }

  private hasCredentialRefs(settings: TelegramChannelSettings): boolean {
    return TELEGRAM_CREDENTIAL_SETTING_KEYS.every((key) =>
      Boolean(settings[key].trim()),
    );
  }

  private hasCredentialValues(
    settings: TelegramResolvedChannelSettings,
  ): boolean {
    return TELEGRAM_CREDENTIAL_SETTING_KEYS.every((key) =>
      Boolean(settings[key].trim()),
    );
  }

  private getDefaultLanguageSafe(): Promise<string> {
    return this.languageService
      .getDefaultLanguage()
      .then((language) => language.code)
      .catch(() => '');
  }

  private buildWebhookUrl(sourceId: string): string {
    return `${config.apiBaseUrl.replace(/\/+$/, '')}/webhook/${sourceId}`;
  }

  private getHeader(req: Request, key: string): string | null {
    const value = req.headers[key.toLowerCase()];

    if (Array.isArray(value)) {
      return value[0] ?? null;
    }

    return typeof value === 'string' ? value : null;
  }

  private safeCompare(actual: string, expected: string): boolean {
    const actualBuffer = Buffer.from(actual);
    const expectedBuffer = Buffer.from(expected);

    if (actualBuffer.length !== expectedBuffer.length) {
      return false;
    }

    return timingSafeEqual(actualBuffer, expectedBuffer);
  }

  private isGroupChat(type: string): boolean {
    return type === 'group' || type === 'supergroup';
  }

  private resolveAttachmentName(attachment: Telegram.RemoteAttachment): string {
    if (attachment.fileName) {
      return attachment.fileName;
    }

    return `telegram-${attachment.kind}-${
      attachment.fileUniqueId ?? attachment.fileId
    }`;
  }

  private fingerprint(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  private errorMessage(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
  }

  private escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  private isSocketRequest(req: Request | SocketRequest): req is SocketRequest {
    return (req as SocketRequest).isSocket === true;
  }

  private isSocketResponse(
    res: Response | SocketResponse,
  ): res is SocketResponse {
    return !('sendStatus' in res);
  }
}
