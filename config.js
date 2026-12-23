module.exports = {
    botName: 'Aiell Bot',
    prefix: '.',
    customPairingCode: 'AIELLBOT',

    menuImage: 'assets/menu.jpg',
    welcomeImage: 'assets/welcome.jpg',

    menuText:
        '-- Menu Aiell Bot --\n' +
        '- .sticker / .s\n' +
        '- .gif\n' +
        '- .rvo [reply foto sekali lihat nanti di convert sama akun yang punya bot]\n' +
        '- .smeme [kirim/reply foto + teks, pakai \\n buat enter]\n' +
        '      \u24D2 Copyright By Aiell Bot \u00A9\n' +
        '>  [Fitur nya baru sedikit soal nya masih ngumpulin API]',

    sticker: {
        size: 512,
        quality: 80
    },

    gif: {
        fps: 15,
        width: 480
    },

    smeme: {
        fontFile: 'C:/Windows/Fonts/impact.ttf',
        fontColor: 'white',
        borderColor: 'black',
        borderWidth: 3,
        lineSpacing: 4,
        fontSizeSteps: [42, 38, 34, 30, 26, 22, 18],
        marginBottom: 15
    },

    welcome: {
        enabled: true,
        text: 'Welcome @{number}'
    },

    autoDeleteTemp: true,
    reconnect: true,

    errorText: (cmd) => 'gagal memproses ' + cmd + '\n\n\u24D2 copyright by aiell bot'
};
