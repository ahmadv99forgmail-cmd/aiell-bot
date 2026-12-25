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
const AUTH_DIR = path.join(__dirname, 'auth_info_baileys');

let sock;
let pairingRequested = false;
let botActive = false;
let botStarting = false;

process.on('unhandledRejection', (err) => {
    console.error('UNHANDLED:', err);
});
process.on('uncaughtException', (err) => {
    console.error('UNCAUGHT:', err);
});

if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');

    process.stdin.on('data', async (key) => {
        if (key === '\x18') {
            await turnOffBot();
        } else if (key === '\x10') {
            await turnOnBot();
        } else if (key === '\x03') {
            process.exit(0);
        }
    });
}

async function turnOffBot() {
    if (!botActive && !sock) return;

    botActive = false;
    pairingRequested = false;

    try {
        if (sock) {
            try { sock.end(new Error('bot off')); } catch (e) {}
            sock = null;
        }
    } catch (e) {}

    cleanAuth();
    console.log('Bot dimatikan (Ctrl+X). Tekan Ctrl+P untuk menyalakan lagi.');
}

async function turnOnBot() {
    if (botActive || botStarting) return;
    await startBot();
}

function cleanAuth() {
    try {
        if (fs.existsSync(AUTH_DIR)) {
            fs.rmSync(AUTH_DIR, { recursive: true, force: true });
        }
    } catch (e) {}
}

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
        if (!sock) return;
        await sock.sendMessage(from, { text: config.errorText(cmd) });
    } catch (e) {}
}

function runFFmpeg(cmd) {
    return new Promise((resolve, reject) => {
        exec(cmd, (err, stdout, stderr) => {
            if (err) {
                reject(new Error(stderr || err.message));
            } else {
                resolve();
            }
        });
    });
}

async function getProfilePicBuffer(jid) {
    try {
        if (!sock) return null;
        const url = await sock.profilePictureUrl(jid, 'image');
        if (!url) return null;
        const res = await fetch(url);
        if (!res.ok) return null;
        const arrayBuffer = await res.arrayBuffer();
        return Buffer.from(arrayBuffer);
    } catch (e) {
        return null;
    }
}

function getImageSize(basePath) {
    return new Promise((resolve, reject) => {
        const cmd = `ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=s=x:p=0 "${basePath}"`;
        exec(cmd, (err, stdout) => {
            if (err) reject(err);
            else {
                const parts = stdout.trim().split('x');
                resolve({ width: parseInt(parts[0]), height: parseInt(parts[1]) });
            }
        });
    });
}

async function makeWelcomeComposite(basePath, jid, phoneNumber) {
    if (!fs.existsSync(basePath)) return null;

    const outPath = path.join(__dirname, 'welcome_out_' + Date.now() + '.jpg');
    const baseBuffer = fs.readFileSync(basePath);
    const ppBuffer = await getProfilePicBuffer(jid);

    const props = await getImageSize(basePath);
    const w = props.width;
    const h = props.height;

    const welcomeText = 'Welcome @' + phoneNumber;
    const textFilePath = path.join(__dirname, 'wtxt_' + Date.now() + '.txt');
    fs.writeFileSync(textFilePath, welcomeText, 'utf8');

    const fontSize = Math.max(18, Math.round(w * 0.045));
    const borderW = Math.max(2, Math.round(fontSize / 12));
    const textY = Math.round(h * 0.64);
    const textX = Math.round(w * 0.04);

    const fontFile = config.smeme.fontFile.replace(/\\/g, '/').replace(/:/g, '\\:');

    if (!ppBuffer) {
        const cmdConvert = `ffmpeg -y -i "${basePath}" -vf "drawtext=fontfile='${fontFile}':textfile='${textFilePath.replace(/\\/g, '/')}':fontcolor=white:fontsize=${fontSize}:borderw=${borderW}:bordercolor=black:x=${textX}:y=${textY}" -frames:v 1 "${outPath}"`;
        try {
            await runFFmpeg(cmdConvert);
        } catch (e) {
            fs.writeFileSync(outPath, baseBuffer);
        }
        try { fs.unlinkSync(textFilePath); } catch (e) {}
        return outPath;
    }

    const ppPath = path.join(__dirname, 'pp_' + Date.now() + '.jpg');
    fs.writeFileSync(ppPath, ppBuffer);

    const circleSize = Math.round(w * 0.22);
    const cx = Math.round(w * 0.115);
    const cy = Math.round(h * 0.32);

    const x = cx - Math.round(circleSize / 2);
    const y = cy - Math.round(circleSize / 2);

    const cmdConvert = `ffmpeg -y -i "${basePath}" -i "${ppPath}" -filter_complex "[1:v]scale=${circleSize}:${circleSize}:force_original_aspect_ratio=increase,crop=${circleSize}:${circleSize},format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte(hypot(X-${circleSize/2},Y-${circleSize/2}),${circleSize/2}),255,0)'[pp];[0:v][pp]overlay=${x}:${y}[bg];[bg]drawtext=fontfile='${fontFile}':textfile='${textFilePath.replace(/\\/g, '/')}':fontcolor=white:fontsize=${fontSize}:borderw=${borderW}:bordercolor=black:x=${textX}:y=${textY}" -frames:v 1 "${outPath}"`;

    try {
        await runFFmpeg(cmdConvert);
    } catch (e) {
        fs.writeFileSync(outPath, baseBuffer);
    }

    try { fs.unlinkSync(ppPath); } catch (e) {}
    try { fs.unlinkSync(textFilePath); } catch (e) {}

    return outPath;
}

async function makeMenuComposite(basePath, jid) {
    if (!fs.existsSync(basePath)) return null;

    const outPath = path.join(__dirname, 'menu_out_' + Date.now() + '.jpg');
    const baseBuffer = fs.readFileSync(basePath);
    const ppBuffer = await getProfilePicBuffer(jid);

    if (!ppBuffer) {
        fs.writeFileSync(outPath, baseBuffer);
        return outPath;
    }

    const props = await getImageSize(basePath);
    const w = props.width;
    const h = props.height;

    const ppPath = path.join(__dirname, 'pp_' + Date.now() + '.jpg');
    fs.writeFileSync(ppPath, ppBuffer);

    const circleSize = Math.round(w * 0.22);
    const cx = Math.round(w * 0.115);
    const cy = Math.round(h * 0.32);

    const x = cx - Math.round(circleSize / 2);
    const y = cy - Math.round(circleSize / 2);

    const cmdConvert = `ffmpeg -y -i "${basePath}" -i "${ppPath}" -filter_complex "[1:v]scale=${circleSize}:${circleSize}:force_original_aspect_ratio=increase,crop=${circleSize}:${circleSize},format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte(hypot(X-${circleSize/2},Y-${circleSize/2}),${circleSize/2}),255,0)'[pp];[0:v][pp]overlay=${x}:${y}" -frames:v 1 "${outPath}"`;

    try {
        await runFFmpeg(cmdConvert);
    } catch (e) {
        fs.writeFileSync(outPath, baseBuffer);
    }

    try { fs.unlinkSync(ppPath); } catch (e) {}

    return outPath;
}

async function downloadMedia(msg, quoted, from) {
    try {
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
    } catch (e) {
        console.error('DOWNLOAD ERROR:', e.message || e);
        throw e;
    }
}

function logChat(isGroup, from, sender, text) {
    const type = isGroup ? 'GRUP' : 'CHAT';
    console.log('[' + type + '] ' + from + ' | ' + sender + ' | ' + text);
}

async function startBot() {
    if (botStarting || botActive) return;
    botStarting = true;

    const authExists = fs.existsSync(AUTH_DIR);
    let needClean = false;

    if (authExists) {
        try {
            const credsPath = path.join(AUTH_DIR, 'creds.json');
            if (!fs.existsSync(credsPath)) needClean = true;
            else {
                const credsData = JSON.parse(fs.readFileSync(credsPath, 'utf8'));
                if (!credsData.registered) needClean = true;
            }
        } catch (e) {
            needClean = true;
        }
    }

    if (needClean) cleanAuth();

    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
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
            botActive = true;
            botStarting = false;
            process.stdout.write('\x1Bc');
            console.log(BOT_NAME + ' terkoneksi');
        }

        if (connection === 'close') {
            const statusCode = lastDisconnect?.error?.output?.statusCode;
            const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
            pairingRequested = false;
            botActive = false;
            botStarting = false;

            if (statusCode === DisconnectReason.loggedOut) {
                cleanAuth();
                console.log('Session logout, auth dihapus. Jalankan ulang untuk pairing.');
                return;
            }

            if (shouldReconnect && config.reconnect) {
                setTimeout(() => startBot(), 3000);
            } else {
                cleanAuth();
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
                const basePath = fs.existsSync(WELCOME_IMAGE) ? WELCOME_IMAGE : MENU_IMAGE;
                const welcomePath = await makeWelcomeComposite(basePath, participant, num);

                if (welcomePath && fs.existsSync(welcomePath)) {
                    await sock.sendMessage(id, {
                        image: fs.readFileSync(welcomePath),
                        caption: caption,
                        mentions: [participant]
                    });
                    if (config.autoDeleteTemp) {
                        try { fs.unlinkSync(welcomePath); } catch (e) {}
                    }
                } else {
                    await sock.sendMessage(id, { text: caption, mentions: [participant] });
                }
            } catch (e) {
                await sendError(id, 'welcome');
            }
        }
    });

    sock.ev.on('messages.upsert', async (m) => {
        if (m.type !== 'notify') return;

        const msg = m.messages[0];
        if (!msg.message) return;

        const from = msg.key.remoteJid;
        const isGroup = from.endsWith('@g.us');
        const sender = msg.key.participant || msg.key.remoteJid;
        const isSelf = !!msg.key.fromMe;

        const text =
            msg.message.conversation ||
            msg.message.extendedTextMessage?.text ||
            msg.message.imageMessage?.caption ||
            msg.message.videoMessage?.caption ||
            '';

        if (!text) return;

        const usePrefix = text.startsWith(PREFIX);

        if (!isSelf && (isGroup || usePrefix)) {
            logChat(isGroup, from, sender, text);
        }

        if (!usePrefix) return;

        const fullCmd = text.slice(1).trim();
        const cmd = fullCmd.split(' ')[0].toLowerCase();

        if (cmd === 'menu') {
            try {
                const compositePath = await makeMenuComposite(MENU_IMAGE, sender);
                if (compositePath && fs.existsSync(compositePath)) {
                    await sock.sendMessage(from, {
                        image: fs.readFileSync(compositePath),
                        caption: config.menuText
                    });
                    if (config.autoDeleteTemp) {
                        try { fs.unlinkSync(compositePath); } catch (e) {}
                    }
                } else if (fs.existsSync(MENU_IMAGE)) {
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

        const mediaInfo = (() => {
            const target = quoted || msg.message;
            if (!target) return null;
            if (target.imageMessage) return { type: 'image', mime: target.imageMessage.mimetype };
            if (target.videoMessage) return { type: 'video', mime: target.videoMessage.mimetype };
            return null;
        })();

        if (cmd === 's' || cmd === 'sticker') {
            if (!mediaInfo) {
                await sendError(from, cmd);
                return;
            }
            const isVideo = mediaInfo.type === 'video';
            const inputPath = path.join(__dirname, 'tmp_' + Date.now() + (isVideo ? '.mp4' : '.jpg'));
            const outputPath = path.join(__dirname, 'sticker_' + Date.now() + '.webp');

            try {
                const buffer = await downloadMedia(msg, quoted, from);
                if (!buffer || buffer.length < 100) throw new Error('buffer kosong');
                fs.writeFileSync(inputPath, buffer);

                const s = config.sticker.size || 512;
                const filter = isVideo
                    ? `scale=${s}:${s}:force_original_aspect_ratio=decrease,fps=15,format=rgba,pad=${s}:${s}:(ow-iw)/2:(oh-ih)/2:color=black`
                    : `scale=${s}:${s}:force_original_aspect_ratio=decrease,format=rgba,pad=${s}:${s}:(ow-iw)/2:(oh-ih)/2:color=black`;

                const cmdConvert = `ffmpeg -y -i "${inputPath}" -vf "${filter}" -c:v libwebp -preset default -loop 0 -vsync 0 -pix_fmt yuva420p -b:v 512k "${outputPath}"`;
                await runFFmpeg(cmdConvert);
                if (!fs.existsSync(outputPath)) throw new Error('output tidak ada');

                const stickerBuffer = fs.readFileSync(outputPath);
                await sock.sendMessage(from, { sticker: stickerBuffer });

                if (config.autoDeleteTemp) {
                    try { fs.unlinkSync(inputPath); } catch (e) {}
                    try { fs.unlinkSync(outputPath); } catch (e) {}
                }
            } catch (e) {
                console.error('STICKER ERROR:', e.message || e);
                try { if (fs.existsSync(inputPath)) fs.unlinkSync(inputPath); } catch (_) {}
                try { if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath); } catch (_) {}
                await sendError(from, cmd);
            }
            return;
        }

        if (cmd === 'gif') {
            if (!mediaInfo) {
                await sendError(from, cmd);
                return;
            }
            const inputPath = path.join(__dirname, 'tmp_' + Date.now() + '.mp4');
            const outputPath = path.join(__dirname, 'gif_' + Date.now() + '.gif');
            try {
                const buffer = await downloadMedia(msg, quoted, from);
                if (!buffer || buffer.length < 100) throw new Error('buffer kosong');
                fs.writeFileSync(inputPath, buffer);

                const cmdConvert = `ffmpeg -y -i "${inputPath}" -vf "fps=${config.gif.fps},scale=${config.gif.width}:-1:flags=lanczos" -loop 0 "${outputPath}"`;
                await runFFmpeg(cmdConvert);
                if (!fs.existsSync(outputPath)) throw new Error('output tidak ada');

                const gifBuffer = fs.readFileSync(outputPath);
                await sock.sendMessage(from, { video: gifBuffer, gifPlayback: true });

                if (config.autoDeleteTemp) {
                    try { fs.unlinkSync(inputPath); } catch (e) {}
                    try { fs.unlinkSync(outputPath); } catch (e) {}
                }
            } catch (e) {
                console.error('GIF ERROR:', e.message || e);
                try { if (fs.existsSync(inputPath)) fs.unlinkSync(inputPath); } catch (_) {}
                try { if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath); } catch (_) {}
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
                if (!buffer || buffer.length < 100) throw new Error('buffer kosong');
                if (mediaInfo.type === 'video') {
                    await sock.sendMessage(from, { video: buffer });
                } else {
                    await sock.sendMessage(from, { image: buffer });
                }
            } catch (e) {
                console.error('RVO ERROR:', e.message || e);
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

            const inputPath = path.join(__dirname, 'tmp_' + Date.now() + '.jpg');
            const outputPath = path.join(__dirname, 'meme_' + Date.now() + '.jpg');
            const tmpText = path.join(__dirname, 'text_' + Date.now() + '.txt');

            try {
                const buffer = await downloadMedia(msg, quoted, from);
                if (!buffer || buffer.length < 100) throw new Error('buffer kosong');
                fs.writeFileSync(inputPath, buffer);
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
                console.error('SMEME ERROR:', e.message || e);
                try { if (fs.existsSync(tmpText)) fs.unlinkSync(tmpText); } catch (_) {}
                try { if (fs.existsSync(inputPath)) fs.unlinkSync(inputPath); } catch (_) {}
                try { if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath); } catch (_) {}
                await sendError(from, cmd);
            }
            return;
        }
    });
}

startBot().catch((err) => {
    console.error('ERROR START:', err);
    cleanAuth();
});
