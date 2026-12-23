module.exports = {
    botName: 'Aiell Bot',
    prefix: '.',
    ownerNumber: '6281234567890',
    customPairingCode: 'AIELLBOT',
    menuImage: 'assets/menu.jpg',
    welcomeImage: 'assets/welcome.jpg',
    menuText:
        '-- Menu Aiell Bot --\n' +
        '- .sticker / .s\n' +
        '- .gif\n' +
        '- .rvo [reply foto sekali lihat nanti di convert sama akun yang punya bot]\n' +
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
    welcome: {
        enabled: true,
        text: 'Welcome @{number}'
    },
    autoDeleteTemp: true,
    reconnect: true
};
