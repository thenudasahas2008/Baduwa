const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { ensureDeferred, requirePlayer, safeReply } = require('../utils/interactionHelpers');
const { createActionEmbed } = require('../utils/zyroEmbeds');
const logger = require('../utils/logger');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('sleep')
        .setDescription('Sets a sleep timer to automatically stop music after a number of minutes (0 to cancel).')
        .addIntegerOption(option =>
            option.setName('minutes')
                .setDescription('Minutes until playback stops (1-240), or 0 to cancel.')
                .setRequired(false)
                .setMinValue(0)
                .setMaxValue(240)),
    async execute(interaction) {
        const { client, guild } = interaction;
        await ensureDeferred(interaction, { ephemeral: true });

        try {
            const guildId = guild?.id || interaction.guildId;
            if (!guildId) {
                return await safeReply(interaction, {
                    content: 'This command can only be used in a Discord server.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            const minutes = interaction.options.getInteger('minutes');

            if (minutes === null || minutes === undefined) {
                const existing = client.sleepTimers?.getTimer?.(guildId);
                if (!existing) {
                    return await safeReply(interaction, {
                        embeds: [createActionEmbed('info', 'Sleep Timer', 'No sleep timer is currently active.\nUse `/sleep minutes: 30` to set one.')],
                        flags: MessageFlags.Ephemeral,
                    });
                }
                const remainingMin = Math.max(1, Math.ceil((existing.endsAt - Date.now()) / 60000));
                return await safeReply(interaction, {
                    embeds: [createActionEmbed('info', 'Sleep Timer Active', `Music will stop in approximately **${remainingMin} minute(s)** (<t:${Math.floor(existing.endsAt / 1000)}:R>).\nUse \`/sleep minutes: 0\` to cancel.`)],
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (minutes === 0) {
                const cleared = client.sleepTimers?.clearGuild?.(guildId);
                return await safeReply(interaction, {
                    embeds: [createActionEmbed(
                        cleared ? 'success' : 'info',
                        cleared ? 'Sleep Timer Cancelled' : 'No Sleep Timer',
                        cleared ? 'The active sleep timer has been cancelled.' : 'No sleep timer was running.'
                    )],
                    flags: MessageFlags.Ephemeral,
                });
            }

            const player = await requirePlayer(interaction);
            if (!player) return;

            if (!client.sleepTimers) {
                return await safeReply(interaction, {
                    embeds: [createActionEmbed('error', 'Unavailable', 'Sleep timer service is not initialized.')],
                    flags: MessageFlags.Ephemeral,
                });
            }

            const { endsAt } = client.sleepTimers.setTimer(guildId, minutes, {
                channelId: interaction.channel?.id,
                setBy: interaction.user?.id,
            });

            logger.cmd(`/sleep ${minutes}m by ${interaction.user?.tag || interaction.user?.id} in guild ${guildId}`);

            return await safeReply(interaction, {
                embeds: [createActionEmbed(
                    'success',
                    'Sleep Timer Set',
                    `😴 Playback will automatically stop in **${minutes} minute${minutes === 1 ? '' : 's'}** (<t:${Math.floor(endsAt / 1000)}:R>).`
                )],
                flags: MessageFlags.Ephemeral,
            });
        } catch (error) {
            logger.error('Error executing /sleep command:', error?.stack || error);
            return await safeReply(interaction, {
                embeds: [createActionEmbed('error', 'Sleep Timer Error', 'An unexpected error occurred while configuring the sleep timer.')],
                flags: MessageFlags.Ephemeral,
            });
        }
    },
};
