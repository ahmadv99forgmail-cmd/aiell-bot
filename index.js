const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestWaWebVersion, downloadMediaMessage } = require('@whiskeysockets/baileys');
const P = require('pino');
const fs = require('fs');
const { exec } = require('child_process');
const path = require('path');
const readline = require('readline');
const config = require('./config');

process.stdout.write('\x1Bc');

const PREFIX = config.prefix;
const BOT_NAME = config.botName;
const MENU_IMAGE = path.join(__dirname, config.menuImage);
const WELCOME_IMAGE = path.join(__dirname, config.welcomeImage);

let sock;
let pairingRequested = false;

function askNumber() {
    return new Promise((resolve) => {
        const rl = readline.createInterface({
            input: process.stdin,
            output: process.stdout
        });
        rl.question('Nomor Whatsapp Untuk Di Pairing: ', (answer) => {
            rl.close();
            resolve(answer.trim());
        });
    });
}

async function sendError(from, cmd) {
    try {
        await sock.sendMessage(from, { text: config.errorText(cmd) });
    } catch (e) {}
}

function runFFmpeg(cmd) {
    return new Promise((resolve, reject) => {
        exec(cmd, (err) => {
            if (err) reject(err);
            else resolve();
        });
    });
}

function getMediaInfo(msg, quoted) {
    const target = quoted || msg.message;
    if (!target) return null;

    if (target.imageMessage) {
        return { type: 'image', mime: target.imageMessage.mimetype };
    }
    if (target.videoMessage) {
        return { type: 'video', mime: target.videoMessage.mimetype };
    }
    return null;
}

async function downloadMedia(msg, quoted, from) {
    if (quoted) {
        const ctx = msg.message.extendedTextMessage.contextInfo;
        return await downloadMediaMessage(
            {
                key: {
                    remoteJid: from,
                    id: ctx.stanzaId,
                    participant: ctx.participant
                },
                message: quoted
            },
            'buffer',
            {},
            {
                logger: P({ level: 'silent' }),
                reuploadRequest: sock.updateMediaMessage
            }
        );
    }
    return await downloadMediaMessage(
        msg,
        'buffer',
        {},
        {
            logger: P({ level: 'silent' }),
            reuploadRequest: sock.updateMediaMessage
        }
    );
}

function logChat(isGroup, from, sender, text) {
    const type = isGroup ? 'GRUP' : 'CHAT';
    console.log('[' + type + '] ' + from + ' | ' + sender + ' | ' + text);
}

async function startBot() {
    const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys');
    const { version } = await fetchLatestWaWebVersion();

    sock = makeWASocket({
        version,
        logger: P({ level: 'silent' }),
        printQRInTerminal: false,
        auth: state,
        browser: ['Ubuntu', 'Chrome', '20.0.04']
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect } = update;

        if (connection === 'connecting') {
            if (!sock.authState.creds.registered && !pairingRequested) {
                pairingRequested = true;
                try {
                    const phoneNumber = await askNumber();
                    const pairingCode = await sock.requestPairingCode(phoneNumber);
                    console.log('Pairing Code: ' + pairingCode);
                    console.log('Masukkan kode ini di WhatsApp: Perangkat Tertaut > Tautkan dengan nomor telepon');
                } catch (e) {
                    pairingRequested = false;
                }
            }
        }

        if (connection === 'open') {
            pairingRequested = false;
            process.stdout.write('\x1Bc');
            console.log(BOT_NAME + ' terkoneksi');
        }

        if (connection === 'close') {
            const statusCode = lastDisconnect?.error?.output?.statusCode;
            const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
            pairingRequested = false;
            if (shouldReconnect && config.reconnect) {
                setTimeout(() => startBot(), 3000);
            }
        }
    });

    sock.ev.on('group-participants.update', async (update) => {
        if (!config.welcome.enabled) return;
        const { id, participants, action } = update;
        if (action !== 'add') return;

        for (const participant of participants) {
            const num = participant.split('@')[0];
            const caption = config.welcome.text.replace('{number}', num);

            try {
                const img = fs.existsSync(WELCOME_IMAGE) ? WELCOME_IMAGE : MENU_IMAGE;
                if (fs.existsSync(img)) {
                    await sock.sendMessage(id, {
                        image: fs.readFileSync(img),
                        caption: caption,
                        mentions: [participant]
                    });
                } else {
                    await sock.sendMessage(id, { text: caption, mentions: [participant] });
                }
            } catch (e) {
                await sendError(id, 'welcome');
            }
        }
    });

    sock.ev.on('messages.upsert', async (m) => {
        const msg = m.messages[0];
        if (!msg.message) return;
        if (msg.key.fromMe) return;

        const from = msg.key.remoteJid;
        const isGroup = from.endsWith('@g.us');
        const sender = msg.key.participant || msg.key.remoteJid;
        const text = msg.message.conversation || msg.message.extendedTextMessage?.text || '';

        if (!text) return;

        const usePrefix = text.startsWith(PREFIX);

        if (isGroup || usePrefix) {
            logChat(isGroup, from, sender, text);
        }

        if (!usePrefix) return;

        const fullCmd = text.slice(1).trim();
        const cmd = fullCmd.split(' ')[0].toLowerCase();

        if (cmd === 'menu') {
            try {
                if (fs.existsSync(MENU_IMAGE)) {
                    await sock.sendMessage(from, {
                        image: fs.readFileSync(MENU_IMAGE),
                        caption: config.menuText
                    });
                } else {
                    await sock.sendMessage(from, { text: config.menuText });
                }
            } catch (e) {
                await sendError(from, 'menu');
            }
            return;
        }

        const ctx = msg.message.extendedTextMessage?.contextInfo;
        const quoted = ctx?.quotedMessage;

        const mediaInfo = getMediaInfo(msg, quoted);

        if (cmd === 's' || cmd === 'sticker') {
            if (!mediaInfo) {
                await sendError(from, cmd);
                return;
            }
            try {
                const buffer = await downloadMedia(msg, quoted, from);
                const isVideo = mediaInfo.type === 'video';
                const inputPath = path.join(__dirname, 'tmp_' + Date.now() + (isVideo ? '.mp4' : '.jpg'));
                const outputPath = path.join(__dirname, 'sticker_' + Date.now() + '.webp');

                fs.writeFileSync(inputPath, buffer);

                const s = config.sticker.size;
                const cmdConvert = `ffmpeg -y -i "${inputPath}" -vf "scale=${s}:${s}:force_original_aspect_ratio=decrease,pad=${s}:${s}:(ow-iw)/2:(oh-ih)/2:color=white" -c:v libwebp -preset default -loop 0 -vsync 0 -pix_fmt yuva420p -b:v 512k "${outputPath}"`;

                await runFFmpeg(cmdConvert);

                const stickerBuffer = fs.readFileSync(outputPath);
                await sock.sendMessage(from, { sticker: stickerBuffer });

                if (config.autoDeleteTemp) {
                    try { fs.unlinkSync(inputPath); } catch (e) {}
                    try { fs.unlinkSync(outputPath); } catch (e) {}
                }
            } catch (e) {
                await sendError(from, cmd);
            }
            return;
        }

        if (cmd === 'gif') {
            if (!mediaInfo) {
                await sendError(from, cmd);
                return;
            }
            try {
                const buffer = await downloadMedia(msg, quoted, from);
                const inputPath = path.join(__dirname, 'tmp_' + Date.now() + '.mp4');
                const outputPath = path.join(__dirname, 'gif_' + Date.now() + '.gif');

                fs.writeFileSync(inputPath, buffer);

                const cmdConvert = `ffmpeg -y -i "${inputPath}" -vf "fps=${config.gif.fps},scale=${config.gif.width}:-1:flags=lanczos" -loop 0 "${outputPath}"`;

                await runFFmpeg(cmdConvert);

                const gifBuffer = fs.readFileSync(outputPath);
                await sock.sendMessage(from, { video: gifBuffer, gifPlayback: true });

                if (config.autoDeleteTemp) {
                    try { fs.unlinkSync(inputPath); } catch (e) {}
                    try { fs.unlinkSync(outputPath); } catch (e) {}
                }
            } catch (e) {
                await sendError(from, cmd);
            }
            return;
        }

        if (cmd === 'rvo') {
            if (!mediaInfo) {
                await sendError(from, cmd);
                return;
            }
            try {
                const buffer = await downloadMedia(msg, quoted, from);
                if (mediaInfo.type === 'video') {
                    await sock.sendMessage(from, { video: buffer });
                } else {
                    await sock.sendMessage(from, { image: buffer });
                }
            } catch (e) {
                await sendError(from, cmd);
            }
            return;
        }

        if (cmd === 'smeme') {
            if (!mediaInfo || mediaInfo.type !== 'image') {
                await sendError(from, cmd);
                return;
            }

            let memeText = fullCmd.slice(cmd.length).trim();
            if (!memeText) {
                await sendError(from, cmd);
                return;
            }

            memeText = memeText.replace(/\\n/g, '\n');

            try {
                const buffer = await downloadMedia(msg, quoted, from);
                const inputPath = path.join(__dirname, 'tmp_' + Date.now() + '.jpg');
                const outputPath = path.join(__dirname, 'meme_' + Date.now() + '.jpg');

                fs.writeFileSync(inputPath, buffer);

                const tmpText = path.join(__dirname, 'text_' + Date.now() + '.txt');
                fs.writeFileSync(tmpText, memeText, 'utf8');

                const fontFile = config.smeme.fontFile.replace(/\\/g, '/').replace(/:/g, '\\:');
                let success = false;

                for (const fsPx of config.smeme.fontSizeSteps) {
                    const borderW = Math.max(config.smeme.borderWidth, Math.round(fsPx / 14));
                    const cmdConvert = `ffmpeg -y -i "${inputPath}" -vf "drawtext=fontfile='${fontFile}':textfile='${tmpText.replace(/\\/g, '/')}':fontcolor=${config.smeme.fontColor}:fontsize=${fsPx}:borderw=${borderW}:bordercolor=${config.smeme.borderColor}:x=(w-text_w)/2:y=h-text_h-${config.smeme.marginBottom}:line_spacing=${config.smeme.lineSpacing}" "${outputPath}"`;

                    try {
                        await runFFmpeg(cmdConvert);
                        success = true;
                        break;
                    } catch (e) {
                        success = false;
                    }
                }

                try { fs.unlinkSync(tmpText); } catch (e) {}

                if (!success) {
                    await sendError(from, cmd);
                    try { fs.unlinkSync(inputPath); } catch (e) {}
                    return;
                }

                const memeBuffer = fs.readFileSync(outputPath);
                await sock.sendMessage(from, { image: memeBuffer });

                if (config.autoDeleteTemp) {
                    try { fs.unlinkSync(inputPath); } catch (e) {}
                    try { fs.unlinkSync(outputPath); } catch (e) {}
                }
            } catch (e) {
                await sendError(from, cmd);
            }
            return;
        }
    });
}

startBot().catch(() => process.exit(1));
