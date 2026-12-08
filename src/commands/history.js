const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require('discord.js');
const { ensureDeferred, requirePlayer, safeReply } = require('../utils/interactionHelpers');
const { COLORS, createActionEmbed, formatDuration } = require('../utils/zyroEmbeds');
const { truncateText } = require('../utils/trackSelectMenu');
const logger = require('../utils/logger');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('history')
        .setDescription('Shows recently played songs from this session.'),
    async execute(interaction) {
        await ensureDeferred(interaction, { ephemeral: true });

        try {
            const player = await requirePlayer(interaction);
            if (!player) return;

            const prev = player.queue?.previous || [];
            if (!prev.length) {
                return await safeReply(interaction, {
                    embeds: [createActionEmbed('info', 'No History Yet', 'No previously played tracks have been recorded in this session yet.')],
                    flags: MessageFlags.Ephemeral,
                });
            }

            const lines = prev.slice(0, 15).map((track, idx) => {
                const title = truncateText(track.info?.title || 'Unknown Title', 45);
                const author = truncateText(track.info?.author || 'Unknown Artist', 22);
                const dur = formatDuration(track.info?.duration || 0);
                const link = track.info?.uri ? `[**${title}**](${track.info.uri})` : `**${title}**`;
                return `\`${String(idx + 1).padStart(2, '0')}.\` ${link} - ${author} \`[${dur}]\``;
            });

            const embed = new EmbedBuilder()
                .setColor(COLORS.PRIMARY)
                .setTitle(`🕒 Recently Played (${prev.length} track${prev.length === 1 ? '' : 's'})`)
                .setDescription(lines.join('\n'))
                .setFooter({ text: 'Use /back or /previous to replay the last track' })
                .setTimestamp();

            logger.cmd(`/history in guild ${interaction.guildId}`);

            return await safeReply(interaction, { embeds: [embed], flags: MessageFlags.Ephemeral });
        } catch (error) {
            logger.error('Error executing /history command:', error?.stack || error);
            return await safeReply(interaction, {
                embeds: [createActionEmbed('error', 'History Error', 'An unexpected error occurred while loading song history.')],
                flags: MessageFlags.Ephemeral,
            });
        }
    },
};
