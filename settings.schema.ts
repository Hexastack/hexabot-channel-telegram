import z from 'zod';

export const TELEGRAM_CHANNEL_NAME = 'telegram' as const;

const credentialSetting = (title: string, description: string) =>
  z.string().default('').meta({
    title,
    description,
    'ui:widget': 'AutoCompleteWidget',
    'ui:options': {
      entity: 'Credential',
      valueKey: 'id',
      labelKey: 'name',
      enableEntityAddButton: true,
    },
  });

const commaSeparatedValues = (value: string): string[] =>
  value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

export const TELEGRAM_CHANNEL_SOURCE_SETTINGS_SCHEMA = z
  .strictObject({
    bot_token: credentialSetting(
      'Bot token credential',
      'Credential containing the Telegram bot token created with BotFather.',
    ),
    webhook_secret_token: credentialSetting(
      'Webhook secret token credential',
      'Credential containing the secret token Telegram sends in X-Telegram-Bot-Api-Secret-Token.',
    ),
    allowed_chat_ids: z.string().default('').meta({
      title: 'Allowed chat IDs',
      description:
        'Optional comma-separated Telegram chat IDs. When set, updates from other chats are ignored.',
      'ui:widget': 'textarea',
    }),
    enable_private_chats: z.boolean().default(true).meta({
      title: 'Enable private chats',
      description: 'Allow one-to-one Telegram conversations with the bot.',
    }),
    enable_group_mentions: z.boolean().default(true).meta({
      title: 'Enable group mentions',
      description:
        'Allow group and supergroup messages that target the bot with a command or mention.',
    }),
    auto_set_webhook: z.boolean().default(false).meta({
      title: 'Auto set webhook',
      description:
        'Automatically configure the Telegram webhook from the Hexabot API public URL when the source is active.',
    }),
    drop_pending_updates: z.boolean().default(false).meta({
      title: 'Drop pending updates',
      description:
        'Ask Telegram to discard pending updates when auto-setting the webhook.',
    }),
    thread_inactivity_hours: z.int().nonnegative().default(24).meta({
      title: 'Thread inactivity (hours)',
      description:
        'Automatically start a new thread when the last message is older than this threshold.',
    }),
  })
  .meta({
    title: 'Telegram Channel',
  });

export type TelegramChannelSettings = z.infer<
  typeof TELEGRAM_CHANNEL_SOURCE_SETTINGS_SCHEMA
>;

export const TELEGRAM_CREDENTIAL_SETTING_KEYS = [
  'bot_token',
  'webhook_secret_token',
] as const;

export type TelegramCredentialSettingKey =
  (typeof TELEGRAM_CREDENTIAL_SETTING_KEYS)[number];

export const TELEGRAM_REQUIRED_SETTING_KEYS = [
  ...TELEGRAM_CREDENTIAL_SETTING_KEYS,
] as const;

export type TelegramResolvedChannelSettings = TelegramChannelSettings;

export const parseTelegramAllowedChatIds = (
  settings: Pick<TelegramChannelSettings, 'allowed_chat_ids'>,
): string[] => commaSeparatedValues(settings.allowed_chat_ids);

