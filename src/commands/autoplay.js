const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { schedulePlayerUpdate } = require('../utils/playerLifecycle');
const { createActionEmbed } = require('../utils/zyroEmbeds');
const { ensureDeferred, safeReply } = require('../utils/interactionHelpers');
const guildSettings = require('../utils/guildSettings');
const logger = require('../utils/logger');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('autoplay')
        .setDescription('Toggle autoplay mode to automatically play a matching song after your track finishes.'),
    async execute(interaction) {
        const { client } = interaction;

        await ensureDeferred(interaction, { ephemeral: true });

        try {
            const guildId = interaction.guild?.id || interaction.guildId;
            if (!guildId) {
                return await safeReply(interaction, {
                    content: 'This command can only be used in a Discord server.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            const player = client.lavalink?.getPlayer?.(guildId) || null;
            const channelName = interaction.channel?.name || interaction.channelId || 'unknown-channel';
            const guildName = interaction.guild?.name || guildId || 'unknown-guild';
            const userTag = interaction.user?.tag || interaction.user?.id || 'unknown-user';
            logger.cmd(`/autoplay by ${userTag} in #${channelName} (Guild: ${guildName})`);

            const currentState = client.autoplayEnabled?.has(guildId)
                ? client.autoplayEnabled.get(guildId)
                : guildSettings.isAutoplay(guildId);
            const newState = !currentState;
            client.autoplayEnabled?.set(guildId, newState);
            guildSettings.setAutoplay(guildId, newState);

            // When enabling autoplay, reset loop mode on active player if set
            if (player) {
                if (newState && player.repeatMode !== 'off') {
                    player.setRepeatMode('off');
                }
                schedulePlayerUpdate(client, guildId, 50, { replace: false, channelId: interaction.channel?.id });
            }

            const autoEmbed = createActionEmbed(
                'info',
                newState ? 'Autoplay Enabled' : 'Autoplay Disabled',
                newState
                    ? 'Autoplay is now ON. Once you play a song and it finishes, Baduwa will automatically queue a matching track next.'
                    : 'Autoplay has been turned off.'
            );

            return safeReply(interaction, {
                embeds: [autoEmbed],
                flags: MessageFlags.Ephemeral,
            });
        } catch (error) {
            if (error.code === 10062) {
                logger.warn(`Interaction expired before reply could be delivered (/autoplay, guild: ${interaction.guildId || 'DM'})`);
                return;
            }
            logger.error('Error executing /autoplay command:', error);
            const errorEmbed = createActionEmbed('error', 'Error Toggling Autoplay', 'An unexpected error occurred while toggling autoplay.');
            return safeReply(interaction, { embeds: [errorEmbed], flags: MessageFlags.Ephemeral });
        }
    },
};
