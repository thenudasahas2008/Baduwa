const logger = require('./logger');
const { stopPlayer } = require('./PlayerActions');

class SleepTimerManager {
    constructor(client) {
        this.client = client;
        // guildId -> { timeout: NodeJS.Timeout, endsAt: number, channelId: string, setBy: string }
        this.timers = new Map();
    }

    setTimer(guildId, minutes, { channelId = null, setBy = null } = {}) {
        this.clearGuild(guildId);
        const durationMs = Math.max(1, minutes) * 60 * 1000;
        const endsAt = Date.now() + durationMs;

        const timeout = setTimeout(async () => {
            this.timers.delete(guildId);
            await this.executeSleep(guildId, channelId).catch((err) => {
                logger.debug(`[SLEEP-TIMER] Execution error for guild ${guildId}:`, err?.message || err);
            });
        }, durationMs);

        if (typeof timeout.unref === 'function') {
            timeout.unref();
        }

        this.timers.set(guildId, { timeout, endsAt, channelId, setBy });
        return { endsAt, durationMs };
    }

    getTimer(guildId) {
        return this.timers.get(guildId) || null;
    }

    clearGuild(guildId) {
        const entry = this.timers.get(guildId);
        if (entry) {
            clearTimeout(entry.timeout);
            this.timers.delete(guildId);
            return true;
        }
        return false;
    }

    clearAll() {
        for (const entry of this.timers.values()) {
            clearTimeout(entry.timeout);
        }
        this.timers.clear();
    }

    async executeSleep(guildId, channelId) {
        const client = this.client;
        const player = client?.lavalink?.getPlayer?.(guildId);
        if (!player) return;

        const targetChannelId = channelId || player.textChannelId || player.voiceChannelId;
        await stopPlayer(client, player, { channelId: targetChannelId }).catch(() => {});

        if (!client.is247Enabled?.(guildId)) {
            await Promise.resolve(player.destroy('sleep_timer', true)).catch(() => {});
            await Promise.resolve(client.playerController?.deletePlayer?.(guildId)).catch(() => {});
        }

        if (client.playerController?.sendToPlayerChannel) {
            await client.playerController.sendToPlayerChannel(
                guildId,
                '😴 **Sleep Timer finished!** Playback has been stopped.'
            ).catch(() => {});
        }
        logger.info(`[SLEEP-TIMER] Timer expired and stopped playback for guild ${guildId}`);
    }
}

module.exports = SleepTimerManager;
