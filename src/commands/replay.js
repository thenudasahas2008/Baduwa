const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { ensureDeferred, requirePlayer, requireSameVoice, safeReply } = require('../utils/interactionHelpers');
const { createActionEmbed } = require('../utils/zyroEmbeds');
const logger = require('../utils/logger');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('replay')
        .setDescription('Restarts the currently playing song from the beginning (0:00).'),
    async execute(interaction) {
        const { client, guild } = interaction;
        await ensureDeferred(interaction, { ephemeral: true });

        try {
            const player = await requirePlayer(interaction);
            if (!player) return;

            const sameVoice = await requireSameVoice(interaction, player);
            if (!sameVoice) return;

            const track = player.queue?.current;
            if (!track) {
                return await safeReply(interaction, {
                    embeds: [createActionEmbed('warning', 'Nothing Playing', 'There is no active song to replay.')],
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (track.info?.isStream) {
                return await safeReply(interaction, {
                    embeds: [createActionEmbed('warning', 'Live Stream', 'Cannot restart a live stream from 0:00.')],
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (typeof player.seek === 'function') {
                await player.seek(0);
            } else if (typeof player.play === 'function') {
                await player.play({ clientTrack: track, position: 0 });
            }

            const guildId = guild?.id || interaction.guildId;
            client.playbackProgressManager?.onPlaybackStateChange?.(guildId);
            if (typeof client.playerController?.updatePlayer === 'function') {
                client.playerController.updatePlayer(guildId, { replace: false, channelId: interaction.channel?.id }).catch(() => {});
            }

            logger.cmd(`/replay "${track.info?.title || 'Unknown'}" in guild ${guildId}`);

            return await safeReply(interaction, {
                embeds: [createActionEmbed(
                    'success',
                    'Track Restarted',
                    `Restarted [**${track.info?.title || 'Current Track'}**](${track.info?.uri || '#'}) from \`0:00\`.`
                )],
                flags: MessageFlags.Ephemeral,
            });
        } catch (error) {
            logger.error('Error executing /replay command:', error?.stack || error);
            return await safeReply(interaction, {
                embeds: [createActionEmbed('error', 'Replay Failed', 'An unexpected error occurred while restarting the track.')],
                flags: MessageFlags.Ephemeral,
            });
        }
    },
};
