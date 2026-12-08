// /ping - bot latency + Lavalink ping + uptime
const { SlashCommandBuilder, InteractionContextType, ApplicationIntegrationType, EmbedBuilder, MessageFlags } = require('discord.js');
const { safeReply } = require('../utils/interactionHelpers');
const { COLORS } = require('../utils/zyroEmbeds');
const logger = require('../utils/logger');

const data = new SlashCommandBuilder()
  .setName('ping')
  .setDescription('Show bot latency, audio node latency, and uptime')
  .setContexts(InteractionContextType.Guild)
  .setIntegrationTypes(ApplicationIntegrationType.GuildInstall);

function fmtUptime(ms) {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${sec}s`;
  return `${m}m ${sec}s`;
}

async function execute(interaction) {
  const client = interaction.client;
  const startMs = Date.now();

  try {
    let sent = null;
    if (!interaction.deferred && !interaction.replied && typeof interaction.reply === 'function') {
      sent = await interaction.reply({ content: '🏓 Pinging...', flags: MessageFlags.Ephemeral, fetchReply: true }).catch(() => null);
    }

    const roundtrip = sent?.createdTimestamp && interaction.createdTimestamp
      ? Math.max(0, sent.createdTimestamp - interaction.createdTimestamp)
      : Math.max(0, Date.now() - (interaction._receivedAt || interaction.createdTimestamp || startMs));

    const ws = (client?.ws?.ping === undefined || client?.ws?.ping < 0)
      ? 'Reconnecting'
      : `${Math.round(client.ws.ping)}ms`;

    const activeNode = client?.lavalinkConnectionManager?.getActiveNode?.()
      || (client?.lavalink?.nodeManager?.nodes ? Array.from(client.lavalink.nodeManager.nodes.values()).find(n => n.connected) : null);
    const nodePing = activeNode
      ? (typeof activeNode.heartBeatPing === 'number' ? `${Math.round(activeNode.heartBeatPing)}ms` : (typeof activeNode.ping === 'number' ? `${Math.round(activeNode.ping)}ms` : 'Connected'))
      : 'Offline';

    const memMb = (process.memoryUsage().rss / 1024 / 1024).toFixed(1);

    const embed = new EmbedBuilder()
      .setColor(COLORS.PRIMARY)
      .setTitle('🏓 Pong! Baduwa Status')
      .addFields([
        { name: '⚡ Interaction', value: `\`${roundtrip}ms\``, inline: true },
        { name: '🌐 Gateway WS', value: `\`${ws}\``, inline: true },
        { name: '🎵 Audio Node', value: `\`${nodePing}\``, inline: true },
        { name: '⏱️ Uptime', value: `\`${fmtUptime(process.uptime() * 1000)}\``, inline: true },
        { name: '💾 Memory', value: `\`${memMb} MB\``, inline: true },
        { name: '🔊 Active Players', value: `\`${client?.activePlayers?.size || 0}\``, inline: true },
      ])
      .setFooter({ text: 'Baduwa Music • Live Telemetry' })
      .setTimestamp();

    if (sent && typeof interaction.editReply === 'function') {
      await interaction.editReply({ content: '', embeds: [embed] });
    } else {
      await safeReply(interaction, { content: '', embeds: [embed], flags: MessageFlags.Ephemeral });
    }
  } catch (error) {
    logger.error('Error executing /ping command:', error?.stack || error);
    await safeReply(interaction, {
      content: '🏓 Pong! Unable to read full latency telemetry right now.',
      flags: MessageFlags.Ephemeral,
    });
  }
}

module.exports = { data, execute };
