const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, downloadMediaMessage } = require('@whiskeysockets/baileys');
const P = require('pino');
const fs = require('fs');
const { exec } = require('child_process');
const path = require('path');

const PREFIX = '.';
const BOT_NAME = 'Aiell Bot';

const MENU_IMAGE = path.join(__dirname, 'assets', 'menu.jpg');
const WELCOME_IMAGE = path.join(__dirname, 'assets', 'welcome.jpg');

let sock;

async function startBot() {
    const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys');
    const { version } = await fetchLatestBaileysVersion();

    sock = makeWASocket({
        version,
        logger: P({ level: 'silent' }),
        printQRInTerminal: true,
        auth: state,
        browser: [BOT_NAME, 'Chrome', '1.0']
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', (update) => {
        const { connection, lastDisconnect } = update;
        if (connection === 'close') {
            const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
            if (shouldReconnect) startBot();
        } else if (connection === 'open') {
            console.log(BOT_NAME + ' terkoneksi');
        }
    });

    sock.ev.on('group-participants.update', async (update) => {
        const { id, participants, action } = update;
        if (action !== 'add') return;

        for (const participant of participants) {
            const num = participant.split('@')[0];
            const caption = 'Welcome @' + num;

            try {
                const welcomeImage = fs.existsSync(WELCOME_IMAGE) ? WELCOME_IMAGE : MENU_IMAGE;
                if (fs.existsSync(welcomeImage)) {
                    await sock.sendMessage(id, {
                        image: fs.readFileSync(welcomeImage),
                        caption: caption,
                        mentions: [participant]
                    });
                } else {
                    await sock.sendMessage(id, {
                        text: caption,
                        mentions: [participant]
                    });
                }
            } catch (e) {
                await sock.sendMessage(id, {
                    text: caption,
                    mentions: [participant]
                });
            }
        }
    });

    sock.ev.on('messages.upsert', async (m) => {
        const msg = m.messages[0];
        if (!msg.message) return;
        if (msg.key.fromMe) return;

        const from = msg.key.remoteJid;
        const text = msg.message.conversation || msg.message.extendedTextMessage?.text || '';

        const quoted = msg.message.extendedTextMessage?.contextInfo?.quotedMessage;
        const quotedMime = quoted?.imageMessage?.mimetype || quoted?.videoMessage?.mimetype;
        const directMime = msg.message.imageMessage?.mimetype || msg.message.videoMessage?.mimetype;
        const hasMedia = !!quotedMime || !!directMime;

        if (text.startsWith(PREFIX)) {
            const cmd = text.slice(1).trim().split(' ')[0].toLowerCase();

            if (cmd === 'menu') {
                const menuText = '-- Menu Aiell Bot --\n' +
                    '- .sticker / .s\n' +
                    '- .gif\n' +
                    '- .rvo [reply foto sekali lihat nanti di convert sama akun yang punya bot]\n' +
                    '      \u24D2 Copyright By Aiell Bot \u00A9\n' +
                    '>  [Fitur nya baru sedikit soal nya masih ngumpulin API]';

                try {
                    if (fs.existsSync(MENU_IMAGE)) {
                        await sock.sendMessage(from, {
                            image: fs.readFileSync(MENU_IMAGE),
                            caption: menuText
                        });
                    } else {
                        await sock.sendMessage(from, { text: menuText });
                    }
                } catch (e) {
                    await sock.sendMessage(from, { text: menuText });
                }
                return;
            }

            if (cmd === 's' || cmd === 'sticker') {
                if (!hasMedia) {
                    await sock.sendMessage(from, { text: 'kirim atau reply foto/video dulu' });
                    return;
                }

                try {
                    const buffer = await downloadMediaMessage(
                        quoted ? {
                            key: {
                                remoteJid: from,
                                id: msg.message.extendedTextMessage.contextInfo.stanzaId,
                                participant: msg.message.extendedTextMessage.contextInfo.participant
                            },
                            message: quoted
                        } : msg,
                        'buffer',
                        {},
                        {
                            logger: P({ level: 'silent' }),
                            reuploadRequest: sock.updateMediaMessage
                        }
                    );

                    const isVideo = !!(quoted?.videoMessage || msg.message.videoMessage);
                    const inputPath = path.join(__dirname, 'tmp_' + Date.now() + (isVideo ? '.mp4' : '.jpg'));
                    const outputPath = path.join(__dirname, 'sticker_' + Date.now() + '.webp');

                    fs.writeFileSync(inputPath, buffer);

                    const cmdConvert = `ffmpeg -y -i "${inputPath}" -vf "scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=white" -c:v libwebp -preset default -loop 0 -vsync 0 -pix_fmt yuva420p -b:v 512k "${outputPath}"`;

                    await new Promise((resolve, reject) => {
                        exec(cmdConvert, (err) => {
                            if (err) reject(err);
                            else resolve();
                        });
                    });

                    const stickerBuffer = fs.readFileSync(outputPath);
                    await sock.sendMessage(from, { sticker: stickerBuffer });

                    fs.unlinkSync(inputPath);
                    fs.unlinkSync(outputPath);
                } catch (e) {
                    await sock.sendMessage(from, { text: 'gagal bikin sticker' });
                }
                return;
            }

            if (cmd === 'gif') {
                if (!hasMedia) {
                    await sock.sendMessage(from, { text: 'kirim atau reply video dulu' });
                    return;
                }

                try {
                    const buffer = await downloadMediaMessage(
                        quoted ? {
                            key: {
                                remoteJid: from,
                                id: msg.message.extendedTextMessage.contextInfo.stanzaId,
                                participant: msg.message.extendedTextMessage.contextInfo.participant
                            },
                            message: quoted
                        } : msg,
                        'buffer',
                        {},
                        {
                            logger: P({ level: 'silent' }),
                            reuploadRequest: sock.updateMediaMessage
                        }
                    );

                    const inputPath = path.join(__dirname, 'tmp_' + Date.now() + '.mp4');
                    const outputPath = path.join(__dirname, 'gif_' + Date.now() + '.gif');

                    fs.writeFileSync(inputPath, buffer);

                    const cmdConvert = `ffmpeg -y -i "${inputPath}" -vf "fps=15,scale=480:-1:flags=lanczos" -loop 0 "${outputPath}"`;

                    await new Promise((resolve, reject) => {
                        exec(cmdConvert, (err) => {
                            if (err) reject(err);
                            else resolve();
                        });
                    });

                    const gifBuffer = fs.readFileSync(outputPath);
                    await sock.sendMessage(from, { video: gifBuffer, gifPlayback: true });

                    fs.unlinkSync(inputPath);
                    fs.unlinkSync(outputPath);
                } catch (e) {
                    await sock.sendMessage(from, { text: 'gagal bikin gif' });
                }
                return;
            }

            if (cmd === 'rvo') {
                if (!hasMedia) {
                    await sock.sendMessage(from, { text: 'reply foto sekali lihat dulu' });
                    return;
                }

                try {
                    const buffer = await downloadMediaMessage(
                        quoted ? {
                            key: {
                                remoteJid: from,
                                id: msg.message.extendedTextMessage.contextInfo.stanzaId,
                                participant: msg.message.extendedTextMessage.contextInfo.participant
                            },
                            message: quoted
                        } : msg,
                        'buffer',
                        {},
                        {
                            logger: P({ level: 'silent' }),
                            reuploadRequest: sock.updateMediaMessage
                        }
                    );

                    const isVideo = !!(quoted?.videoMessage || msg.message.videoMessage);
                    if (isVideo) {
                        await sock.sendMessage(from, { video: buffer, caption: 'ini video nya' });
                    } else {
                        await sock.sendMessage(from, { image: buffer, caption: 'ini foto nya' });
                    }
                } catch (e) {
                    await sock.sendMessage(from, { text: 'gagal convert' });
                }
                return;
            }
        }
    });
}

startBot().catch(() => process.exit(1));
