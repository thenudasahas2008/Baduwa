const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { MessageFlags } = require('discord.js');

const voiceStateUpdate = require('../src/events/voiceStateUpdate');
const interactionCreate = require('../src/events/interactionCreate');
const cmd247 = require('../src/commands/247');
const cmdAutoplay = require('../src/commands/autoplay');
const cmdPing = require('../src/commands/ping');
const cmdReplay = require('../src/commands/replay');
const cmdSleep = require('../src/commands/sleep');
const cmdHistory = require('../src/commands/history');
const cmdSpeed = require('../src/commands/speed');
const cmdPitch = require('../src/commands/pitch');
const { handleAutoplay, findAutoplayTracks } = require('../src/utils/autoplay');
const { stopPlayer } = require('../src/utils/PlayerActions');
const PlayerController = require('../src/utils/PlayerController');
const AudioPlaybackMonitor = require('../src/utils/audioPlaybackMonitor');
const SleepTimerManager = require('../src/utils/sleepTimerManager');
const guildSettings = require('../src/utils/guildSettings');
const twentyFourSevenManager = require('../src/utils/twentyFourSevenManager');

let passed = 0;
let failed = 0;

async function test(name, fn) {
    try {
        await fn();
        passed++;
        console.log(`  ok  - ${name}`);
    } catch (err) {
        failed++;
        console.error(`  FAIL - ${name}:`, err.stack || err.message);
        process.exitCode = 1;
    }
}

function makeTrack(id, title, author = 'Artist', opts = {}) {
    return {
        info: {
            identifier: id,
            title,
            author,
            sourceName: opts.sourceName || 'youtube',
            duration: opts.duration || 180000,
            uri: `https://youtube.com/watch?v=${id}`,
            isStream: false,
        },
        userData: opts.userData || {},
    };
}

async function run() {
    console.log('\n--- Running User-Requested Fixes & Features Verification ---\n');

    // 1. VC disconnect cleans up without auto-rejoin and disables 24/7 for clean re-activation
    await test('1. Disconnecting bot in 24/7 mode leaves VC without auto-rejoin and resets /247 for re-activation', async () => {
        const guildId = 'g-fix-247-disconnect';
        guildSettings.set247(guildId, true, { voiceChannelId: 'vc-1', textChannelId: 'tc-1' });
        let destroyed = false;
        let connectCalled = false;

        const player = {
            guildId,
            voiceChannelId: 'vc-1',
            playing: true,
            queue: { current: makeTrack('t1', 'Song'), tracks: [] },
            connect: async () => { connectCalled = true; },
            destroy: async () => { destroyed = true; },
        };

        const mockVc = {
            id: 'vc-1',
            name: 'Chill',
            type: 2,
            isVoiceBased: () => true,
            permissionsFor: () => ({ has: () => true }),
        };

        const mockClient = {
            user: { id: 'bot-1' },
            guildSettings,
            is247Enabled: (gid) => guildSettings.is247(gid),
            set247: (gid, en, opts) => guildSettings.set247(gid, en, opts),
            lavalink: {
                getPlayer: (gid) => gid === guildId ? player : null,
                createPlayer: () => player,
            },
            playerController: { deletePlayer: async () => {} },
            activePlayers: new Map([[guildId, { title: 'Song' }]]),
            updatePresence: () => {},
            guilds: {
                cache: new Map([[guildId, {
                    id: guildId,
                    name: 'Test Guild',
                    members: { me: { id: 'bot-1', voice: { channelId: null } } },
                    channels: { cache: new Map([['vc-1', mockVc]]) },
                }]]),
            },
        };

        await voiceStateUpdate.execute(
            { id: 'bot-1', channelId: 'vc-1', guild: mockClient.guilds.cache.get(guildId) },
            { id: 'bot-1', channelId: null, guild: mockClient.guilds.cache.get(guildId) },
            mockClient
        );

        assert.equal(destroyed, true, 'Player must be destroyed on disconnect');
        assert.equal(connectCalled, false, 'Bot must NOT auto-rejoin VC');
        assert.equal(twentyFourSevenManager.isReconnecting(guildId), false, 'No 24/7 recovery scheduled');
        assert.equal(guildSettings.is247(guildId), false, '24/7 must be turned off so re-adding and running /247 activates it');

        // Re-add bot to VC and run /247 again -> activates 24/7!
        let replyEmbed = null;
        const int247 = {
            id: 'int-247-reactivate',
            commandName: '247',
            guildId,
            guild: mockClient.guilds.cache.get(guildId),
            member: { voice: { channel: mockVc, channelId: 'vc-1' } },
            channel: { id: 'tc-1', name: 'general' },
            channelId: 'tc-1',
            client: mockClient,
            deferred: false,
            replied: false,
            deferReply: async () => { int247.deferred = true; },
            editReply: async (p) => { replyEmbed = p.embeds?.[0]; int247.replied = true; return p; },
            reply: async (p) => { replyEmbed = p.embeds?.[0]; int247.replied = true; return p; },
        };

        await cmd247.execute(int247);
        assert.equal(guildSettings.is247(guildId), true, 'Running /247 after re-adding must activate 24/7 mode');
        assert.match(replyEmbed?.data?.title || '', /24\/7 Mode Enabled/i);

        guildSettings.delete(guildId);
    });

    // 2. Code 4014 VOICE_SOCKET_CLOSED never triggers auto-heal rejoin
    await test('2. AudioPlaybackMonitor ignores Discord code 4014 disconnect and does not auto-rejoin', async () => {
        let healCalled = false;
        const monitor = new AudioPlaybackMonitor({
            is247Enabled: () => true,
            guilds: { cache: new Map([['g-4014', { members: { me: { voice: { channelId: 'vc-1' } } } }]]) },
        });
        monitor.autoHealVoiceConnection = async () => { healCalled = true; };

        await monitor.onPlayerSocketClosed({ guildId: 'g-4014', playing: true, node: { id: 'n1' } }, { code: 4014, reason: 'Disconnected' });
        assert.equal(healCalled, false, 'Code 4014 must never trigger voice reconnect');
        monitor.destroy();
    });

    // 3. Autoplay toggle (button & /autoplay) NEVER starts playing random songs when idle
    await test('3. Enabling Autoplay while idle does NOT start playing random songs from stale history', async () => {
        const guildId = 'g-fix-autoplay-idle';
        guildSettings.setAutoplay(guildId, false);
        guildSettings.saveLastTrack(guildId, makeTrack('old-stale', 'Timeless', 'The Weeknd'));

        let searchCalled = false;
        let playCalled = false;
        const player = {
            guildId,
            voiceChannelId: 'vc-1',
            playing: false,
            repeatMode: 'off',
            queue: { current: null, tracks: [], previous: [] },
            setRepeatMode: (m) => { player.repeatMode = m; },
            getData: () => null,
            search: async () => { searchCalled = true; return { tracks: [makeTrack('r1', 'Random Radio')] }; },
            play: async () => { playCalled = true; },
        };

        const autoplayMap = new Map();
        const mockClient = {
            user: { id: 'bot-1' },
            defaultLanguage: 'en',
            languageManager: { get: (l, k) => k },
            guildSettings,
            autoplayEnabled: {
                get: (g) => autoplayMap.has(g) ? autoplayMap.get(g) : guildSettings.isAutoplay(g),
                set: (g, v) => { autoplayMap.set(g, v); guildSettings.setAutoplay(g, v); },
                has: (g) => autoplayMap.has(g),
            },
            lavalink: { getPlayer: () => player },
            lavalinkConnectionManager: { isAvailable: () => true },
            playerController: { updatePlayer: async () => {} },
        };

        // Test /autoplay command while idle
        const cmdInt = {
            id: 'int-autoplay-cmd',
            commandName: 'autoplay',
            guildId,
            guild: { id: guildId, name: 'Test' },
            channel: { id: 'tc-1', name: 'general' },
            user: { id: 'u1', tag: 'Tester#0001' },
            client: mockClient,
            deferred: false,
            replied: false,
            deferReply: async () => { cmdInt.deferred = true; },
            editReply: async (p) => { cmdInt.replied = true; return p; },
            reply: async (p) => { cmdInt.replied = true; return p; },
        };

        await cmdAutoplay.execute(cmdInt);
        assert.equal(mockClient.autoplayEnabled.get(guildId), true, '/autoplay must enable autoplay');
        assert.equal(searchCalled, false, '/autoplay while idle must NOT search for random songs');
        assert.equal(playCalled, false, '/autoplay while idle must NOT start playing');

        // Test dashboard Autoplay button while idle
        const btnInt = {
            id: 'int-autoplay-btn',
            customId: 'player:autoplay',
            guildId,
            guild: { id: guildId, name: 'Test' },
            channel: { id: 'tc-1', name: 'general' },
            member: { voice: { channel: { id: 'vc-1' } }, permissions: 8n },
            user: { id: 'u1', tag: 'Tester#0001' },
            client: mockClient,
            isAutocomplete: () => false,
            isCommand: () => false,
            isButton: () => true,
            isStringSelectMenu: () => false,
            isModalSubmit: () => false,
            deferred: false,
            replied: false,
            reply: async (p) => { btnInt.replied = true; return p; },
            editReply: async (p) => { btnInt.replied = true; return p; },
        };

        // Toggle OFF then back ON via button (second click by another user or past 450ms cooldown)
        await interactionCreate.execute(btnInt);
        assert.equal(mockClient.autoplayEnabled.get(guildId), false);
        btnInt.id = 'int-autoplay-btn-2';
        btnInt.user = { id: 'u2', tag: 'Tester2#0001' };
        btnInt.replied = false;
        await interactionCreate.execute(btnInt);
        assert.equal(mockClient.autoplayEnabled.get(guildId), true);
        assert.equal(searchCalled, false, 'Autoplay button while idle must NOT search for random songs');
        assert.equal(playCalled, false, 'Autoplay button while idle must NOT start playing');

        // Also verify handleAutoplay with no active session seed does NOT use stale saved track
        const started = await handleAutoplay(mockClient, player, 'queueEnd');
        assert.equal(started, false, 'handleAutoplay must not fall back to stale saved lastTrack when session has no seed');
        assert.equal(playCalled, false);

        guildSettings.delete(guildId);
    });

    // 4. Autoplay mood/genre matching after a user-played song finishes
    await test('4. Autoplay picks mood & genre matching track after user song finishes', async () => {
        const seedTrack = makeTrack('seed-sad-lofi', 'Midnight Rain (Sad Lofi Chill)', 'Chill Producer');
        const player = {
            guildId: 'g-mood-match',
            playing: false,
            queue: { current: null, previous: [], tracks: [] },
            async search({ query }) {
                if (query.includes('list=RD')) {
                    return {
                        tracks: [
                            makeTrack('mismatch1', 'Club Party Hype Anthem', 'EDM DJ'),
                            makeTrack('match1', 'Lonely Night Rain (Sad Lofi)', 'Lofi Artist'),
                        ],
                    };
                }
                return { tracks: [] };
            },
        };

        const out = await findAutoplayTracks(player, seedTrack);
        assert.ok(out.length > 0);
        assert.equal(out[0].info.identifier, 'match1', 'Must prioritize mood/genre matching track over party mismatch');
    });

    // 5. /ping works both via interactionCreate (not pre-deferred) and when pre-deferred
    await test('5. /ping executes cleanly through interactionCreate and when already deferred', async () => {
        const mockClient = {
            ws: { ping: 32 },
            activePlayers: new Map(),
            commands: new Map([['ping', cmdPing]]),
            defaultLanguage: 'en',
            languageManager: { get: (l, k) => k },
            lavalinkConnectionManager: { getActiveNode: () => ({ connected: true, heartBeatPing: 19 }) },
        };

        // Case A: via interactionCreate
        let edited = null;
        let replied = null;
        const intA = {
            id: 'ping-int-a',
            commandName: 'ping',
            guildId: 'g-ping',
            guild: { id: 'g-ping', ownerId: 'u1' },
            member: { permissions: 8n },
            user: { id: 'u1', tag: 'Tester#0001' },
            channel: { id: 'tc-1', name: 'general' },
            createdTimestamp: Date.now() - 10,
            client: mockClient,
            isCommand: () => true,
            isAutocomplete: () => false,
            isButton: () => false,
            deferred: false,
            replied: false,
            reply: async (p) => { replied = p; intA.replied = true; return { createdTimestamp: Date.now(), ...p }; },
            editReply: async (p) => { edited = p; return p; },
            deferReply: async () => { intA.deferred = true; },
        };

        await interactionCreate.execute(intA);
        assert.ok(edited?.embeds?.[0]?.data?.title?.includes('Pong'), 'via interactionCreate must deliver Pong embed');

        // Case B: already deferred
        let editedB = null;
        const intB = {
            id: 'ping-int-b',
            createdTimestamp: Date.now() - 10,
            client: mockClient,
            deferred: true,
            replied: false,
            reply: async () => { throw new Error('Must NOT call reply when already deferred'); },
            editReply: async (p) => { editedB = p; intB.replied = true; return p; },
        };
        await cmdPing.execute(intB);
        assert.ok(editedB?.embeds?.[0]?.data?.title?.includes('Pong'), 'Pre-deferred /ping must editReply cleanly');
    });

    // 6. PlayerController fallback send when 50013 happens does not crash or return null
    await test('6. PlayerController fallback channel send succeeds without const reassignment crash', async () => {
        const fallbackChannel = {
            id: 'tc-fallback',
            name: 'fallback',
            type: 0,
            isTextBased: () => true,
            send: async (p) => ({ id: 'msg-fb-1', ...p }),
        };
        const restrictedChannel = {
            id: 'tc-restricted',
            name: 'restricted',
            type: 0,
            isTextBased: () => true,
            send: async () => { const e = new Error('Missing Permissions'); e.code = 50013; throw e; },
        };
        const mockClient = {
            channels: { cache: new Map([['tc-restricted', restrictedChannel], ['tc-fallback', fallbackChannel]]) },
            guilds: { cache: new Map([['g-fb', { id: 'g-fb', systemChannel: fallbackChannel, channels: { cache: new Map([['tc-fallback', fallbackChannel]]) } }]]) },
            guildSettings: { get: () => ({}), getDashboard: () => null, setDashboard: () => {}, updateTextChannelId: () => {} },
            lavalink: { getPlayer: () => null },
            lavalinkConnectionManager: { isAvailable: () => true },
        };
        const pc = new PlayerController(mockClient);
        const msg = await pc.sendReplacementPlayer('g-fb', { channelId: 'tc-restricted', stopped: true });
        assert.equal(msg?.id, 'msg-fb-1', 'Must return fallback message instead of null or throwing');
    });

    // 7. Audio quality config + timescale reset at 1.0x
    await test('7. application.yml enforces max Opus quality & /speed 1.0 resets timescale filter', async () => {
        const yml = fs.readFileSync(path.join(__dirname, '..', 'application.yml'), 'utf8');
        assert.ok(yml.includes('opusEncodingQuality: 10'), 'application.yml must set opusEncodingQuality: 10');
        assert.ok(yml.includes('resamplingQuality: HIGH'), 'application.yml must set resamplingQuality: HIGH');

        let timescaleArg = 'unset';
        const mockPlayer = {
            guildId: 'g-speed',
            filterManager: {
                setTimescale: async (val) => { timescaleArg = val; },
                setSpeed: async () => {},
            },
        };
        const intSpeed = {
            guildId: 'g-speed',
            options: { getNumber: () => 1.0 },
            client: {
                lavalink: { getPlayer: () => mockPlayer },
                lavalinkConnectionManager: { isAvailable: () => true },
            },
            deferred: true,
            replied: false,
            editReply: async (p) => { intSpeed.replied = true; return p; },
        };
        await cmdSpeed.execute(intSpeed);
        assert.equal(timescaleArg, null, 'Setting speed to 1.0 must clear timescale filter for clean Opus passthrough');
    });

    // 8. New features: /replay, /sleep, /history
    await test('8. New commands /replay, /sleep, and /history work end-to-end', async () => {
        const guildId = 'g-new-feats';
        let seekPos = -1;
        const mockPlayer = {
            guildId,
            voiceChannelId: 'vc-1',
            playing: true,
            queue: {
                current: makeTrack('cur-1', 'Current Song', 'Artist 1'),
                previous: [makeTrack('prev-1', 'Old Song', 'Artist 0')],
                tracks: [],
            },
            seek: async (pos) => { seekPos = pos; },
            stopPlaying: async () => {},
            destroy: async () => {},
        };

        const sleepTimers = new SleepTimerManager({});
        const mockClient = {
            defaultLanguage: 'en',
            languageManager: { get: (l, k) => k },
            lavalink: { getPlayer: () => mockPlayer },
            lavalinkConnectionManager: { isAvailable: () => true },
            sleepTimers,
            is247Enabled: () => false,
            playerController: { updatePlayer: async () => {}, showStoppedState: async () => {}, deletePlayer: async () => {} },
        };
        sleepTimers.client = mockClient;

        const baseInt = (overrides = {}) => ({
            guildId,
            guild: { id: guildId },
            member: { voice: { channel: { id: 'vc-1' } } },
            channel: { id: 'tc-1' },
            user: { id: 'u1', tag: 'Tester#0001' },
            client: mockClient,
            deferred: true,
            replied: false,
            _reply: null,
            editReply: async function (p) { this._reply = p; this.replied = true; return p; },
            ...overrides,
        });

        // /replay
        const replayInt = baseInt();
        await cmdReplay.execute(replayInt);
        assert.equal(seekPos, 0, '/replay must seek to 0ms');
        assert.match(replayInt._reply?.embeds?.[0]?.data?.title || '', /Track Restarted/i);

        // /sleep set & cancel
        const sleepSetInt = baseInt({ options: { getInteger: () => 15 } });
        await cmdSleep.execute(sleepSetInt);
        assert.ok(sleepTimers.getTimer(guildId), 'Sleep timer must be registered');
        assert.match(sleepSetInt._reply?.embeds?.[0]?.data?.title || '', /Sleep Timer Set/i);

        const sleepCancelInt = baseInt({ options: { getInteger: () => 0 } });
        await cmdSleep.execute(sleepCancelInt);
        assert.equal(sleepTimers.getTimer(guildId), null, 'Sleep timer must be cancelled');

        // /history
        const historyInt = baseInt();
        await cmdHistory.execute(historyInt);
        assert.ok(historyInt._reply?.embeds?.[0]?.data?.description?.includes('Old Song'), '/history must list previous songs');
    });

    console.log(`\nUser-Requested Fixes & Features: ${passed}/${passed + failed} passed\n`);
    try {
        const { performanceMonitor } = require('../src/utils/performanceMonitor');
        performanceMonitor?.destroy?.();
    } catch (_) {}
    process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
    console.error('Fatal error:', err);
    process.exit(1);
});
